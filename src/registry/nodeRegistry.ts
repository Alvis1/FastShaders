import type { NodeDefinition, NodeCategory, PortDefinition } from '@/types';
import { nodeSearchLV, nodeLabelLV } from '@/i18n';
import { foldSearchText } from '@/utils/searchFold';
import { SOUND_DEFAULT_VALUES } from '@/utils/soundSettings';
import { GALEA_NODE_TYPE, GALEA_OUTPUTS, GALEA_OUTPUT_LABELS } from '@/utils/galeaOutputs';
import { isEvalMode } from '@/eval/evalArm';
import { HIDDEN_NODE_TYPES, STUDY_WITHHELD_NODE_TYPES } from './editorVisibility';
import { withheldNodeTypes } from './optionalCategories';

const definitions: NodeDefinition[] = [
  // ===== INPUT NODES =====
  {
    type: 'positionGeometry',
    label: 'Position',
    category: 'input',
    tslFunction: 'positionGeometry',
    tslImportModule: 'three/tsl',
    inputs: [],
    outputs: [{ id: 'out', label: 'Position', dataType: 'vec3' }],
    description: 'Raw vertex position attribute, in local (object) space. Never rewritten by the vertex stage, so it stays a stable coordinate painted onto a deforming surface.',
  },
  {
    type: 'positionLocal',
    label: 'Position (local)',
    category: 'input',
    tslFunction: 'positionLocal',
    tslImportModule: 'three/tsl',
    inputs: [],
    outputs: [{ id: 'out', label: 'Position', dataType: 'vec3' }],
    description:
      'Local-space vertex position AFTER the vertex stage has written to it — displacement, skinning, morph targets, instancing. Identical to Position on an undeformed, undisplaced mesh. Also: positionLocal, varying',
  },
  {
    type: 'positionWorld',
    label: 'Position (world)',
    category: 'input',
    tslFunction: 'positionWorld',
    tslImportModule: 'three/tsl',
    inputs: [],
    outputs: [{ id: 'out', label: 'Position', dataType: 'vec3' }],
    description: 'Fragment position in world space. Pair with cameraPosition + distance for camera-distance effects.',
  },
  {
    type: 'positionView',
    label: 'Position (view)',
    category: 'input',
    tslFunction: 'positionView',
    tslImportModule: 'three/tsl',
    inputs: [],
    outputs: [{ id: 'out', label: 'Position', dataType: 'vec3' }],
    description: 'Fragment position in view (camera) space. The .z component is signed depth from the camera (negative in front).',
  },
  {
    type: 'positionWorldDirection',
    label: 'Outward Dir (world)',
    category: 'input',
    tslFunction: 'positionWorldDirection',
    tslImportModule: 'three/tsl',
    inputs: [],
    outputs: [{ id: 'out', label: 'Direction', dataType: 'vec3' }],
    // NB: three's positionWorldDirection is the LOCAL POSITION carried into
    // world space — no camera term involved. It was labelled "View Dir (world)"
    // and sat beside the GENUINE view vector below, so the pair read as one
    // concept in two spaces; the Latvian label ("Pasaules virziens") never
    // agreed with the English one. Old queries survive via the Also: tail.
    //
    // Second NB, and the reason the description no longer says "rotated":
    // three r184 emits the TRANSPOSE here. Position.js:72 spells it
    // `positionLocal.transformDirection(modelWorldMatrix)` — VECTOR-first —
    // and MathNode's TRANSFORM_DIRECTION then builds `vec4(dir, 0) * M`, a
    // row-vector product, i.e. `Mᵀ·dir`. MEASURED in the compiled GLSL:
    //   v_positionWorldDirection = normalize((vec4(positionLocal, 0.0) * M).xyz)
    // versus positionWorld's matrix-first `M * vec4(positionLocal, 1.0)`.
    // The vector-first spelling is deliberate and CORRECT at every other call
    // site (normalWorld, tangentWorld, reflectVector) because those convert
    // view->world and genuinely want the inverse of cameraViewMatrix; this is
    // the only one whose matrix is the MODEL matrix, where the forward
    // transform is what is wanted. For a pure rotation the emitted value is
    // therefore R⁻¹·p, the local direction COUNTER-rotated. Invisible inside
    // three (its only consumers render at the origin under an identity world
    // matrix) but live here: every preview geometry but `plane` carries a
    // resting tilt (GEOMETRY_ROTATIONS; none while a backdrop is drawn), so
    // M·v and Mᵀ·v diverge by 38.7°-58.8° on the default sphere before the
    // turntable even starts. Since the preview object sits at the world
    // origin, the correct outward direction there is
    // `normalize(positionWorld)`, not this node. Upstream defect —
    // documented, not worked around.
    description:
      'The local position carried into world space by the model matrix, as a unit direction — points from the LOCAL origin out through the surface (sky/equirect-style lookups). Non-uniform scale skews it. Also: view dir, world direction, outward, equirect',
  },
  {
    type: 'positionViewDirection',
    label: 'View Dir (view)',
    category: 'input',
    tslFunction: 'positionViewDirection',
    tslImportModule: 'three/tsl',
    inputs: [],
    outputs: [{ id: 'out', label: 'Direction', dataType: 'vec3' }],
    description:
      'Normalized view-space direction from the fragment toward the camera. Compare it only with other view-space directions: dotted with a world or object normal it mixes spaces, and the result turns with the model.',
  },
  {
    type: 'cameraPosition',
    label: 'Camera Position',
    category: 'input',
    tslFunction: 'cameraPosition',
    tslImportModule: 'three/tsl',
    inputs: [],
    outputs: [{ id: 'out', label: 'Position', dataType: 'vec3' }],
    description: 'World-space camera position. Use distance(positionWorld, cameraPosition) for camera-distance effects.',
  },
  {
    type: 'cameraNear',
    label: 'Camera Near',
    category: 'input',
    tslFunction: 'cameraNear',
    tslImportModule: 'three/tsl',
    inputs: [],
    outputs: [{ id: 'out', label: 'Near', dataType: 'float' }],
    description: 'Active camera near-plane distance.',
  },
  {
    type: 'cameraFar',
    label: 'Camera Far',
    category: 'input',
    tslFunction: 'cameraFar',
    tslImportModule: 'three/tsl',
    inputs: [],
    outputs: [{ id: 'out', label: 'Far', dataType: 'float' }],
    description: 'Active camera far-plane distance.',
  },
  {
    type: 'normalLocal',
    label: 'Normal',
    category: 'input',
    tslFunction: 'normalLocal',
    tslImportModule: 'three/tsl',
    inputs: [],
    outputs: [{ id: 'out', label: 'Normal', dataType: 'vec3' }],
    description: 'Direction the surface faces. On a Gaussian splat it points at the camera until React to light is on.',
  },
  {
    // The world-space counterpart of normalLocal. Needed because the preview
    // entity carries a resting tilt AND an animated spin, so an object-space
    // normal dotted against a world-space direction (a view vector, world up)
    // measures against a rotated frame: the result turns with the model. Every
    // fresnel preset was wrong for exactly that reason.
    //
    // In the fragment stage this resolves through the material's SHADED normal
    // (three's normalView → builder.context.setupNormal()), so it reflects any
    // normal map wired into the Output node — desirable for a fresnel, but a
    // coupling normalLocal does not have. For DISPLACEMENT stay on normalLocal,
    // which matches object-space Position.
    type: 'normalWorld',
    label: 'Normal (world)',
    category: 'input',
    tslFunction: 'normalWorld',
    tslImportModule: 'three/tsl',
    inputs: [],
    outputs: [{ id: 'out', label: 'Normal', dataType: 'vec3' }],
    description:
      'Surface normal in world space — where the face points after the model\'s own rotation is applied. Compare against world-space directions such as a view vector; the plain Normal node is object space and turns with the model. On a Gaussian splat it points at the camera until React to light is on.',
  },
  // Blender's Fresnel (Cycles svm_node_fresnel + fresnel_dielectric_cos) and Layer Weight's Facing at Blend 0.5,
  // from ONE fsFresnel call returning vec2 (x = Fresnel, y = Facing): the outputs are SWIZZLES of that call
  // (graphToCode resolveEdgeRef / codeToGraph OWN_MEMBER_TO_HANDLE), the toHsl pattern, and `out` stays
  // outputs[0]. The helper takes the normal AND the world position as ARGUMENTS (engine/moduleHelpers.ts), so a
  // Splat Output Fn binds both to the splat (`n`, `pw`); unwired, the call spells the bare globals, which the
  // parse reads back as "unwired". `normal` has no defaultValues entry and no value box (hideValue): its
  // unwired meaning is the surface normal, which no number can say. Helper parameter is `eta`: `ior` is a
  // three/tsl export. Tested against a transcription of Cycles in engine/fresnelNode.test.ts.
  {
    type: 'fresnel',
    label: 'Fresnel',
    category: 'input',
    tslFunction: 'fsFresnel',
    tslImportModule: '',
    inputs: [
      { id: 'ior', label: 'IOR', dataType: 'float' },
      { id: 'normal', label: 'Normal', dataType: 'vec3', hideValue: true },
    ],
    outputs: [
      { id: 'out', label: 'Fresnel', dataType: 'float' },
      { id: 'facing', label: 'Facing', dataType: 'float' },
    ],
    defaultValues: { ior: 1.5 },
    description:
      'How strongly a surface reflects at the angle you see it from, computed exactly as Blender’s Fresnel: low where the surface faces you, rising to 1 at the silhouette. IOR picks the material — 1.33 water, 1.5 glass; higher reflects more even head-on. Facing is 0 where the surface faces you and 1 edge-on, the classic rim mask. An unconnected Normal uses the surface’s own normal in world space, including a normal map on the material. Also: rim, edge glow, layer weight, reflectance, glancing angle, silhouette, ior, schlick, blender',
    construction: 'c = |N·V|, η = clamp(IOR, 1e-5, 1e4) (1/η on back faces), g = √(η² − 1 + c²); Fresnel = ½·((g − c)/(g + c))²·(1 + ((c(g + c) − 1)/(c(g − c) + 1))²), or 1 when η² − 1 + c² ≤ 0; Facing = 1 − c',
  },
  {
    type: 'tangentLocal',
    label: 'Tangent',
    category: 'input',
    tslFunction: 'tangentLocal',
    tslImportModule: 'three/tsl',
    inputs: [],
    outputs: [{ id: 'out', label: 'Tangent', dataType: 'vec3' }],
    description:
      'The geometry\'s tangent attribute in local space — zero on meshes without tangent data (including the built-in preview shapes).',
  },
  {
    // Reads the mesh's own COLOR_0 vertex-colour attribute — the one thing in
    // this registry that can carry AUTHORED per-mesh / per-face data.
    //
    // Why it is shaped like this, and not like positionGeometry beside it:
    // `vertexColor` is a FUNCTION in three/tsl (`(index = 0) => new
    // VertexColorNode(index)`), not a node OBJECT. The bare-reference branch in
    // graphToCode is gated on `!def.defaultValues`, so a def without one would
    // emit `const vertexColor1 = vertexColor;` — a bare function reference that
    // does NOT throw, compiles to vec4(0,0,0,0) (black) in the preview AND the
    // export, and turns any downstream method chain into a module-killing
    // `vertexColor1.mul is not a function`. Declaring `index` moves it onto the
    // generic `inputs.length === 0 && defaultValues` branch, which emits
    // `vertexColor(0)` and round-trips byte-identically through codeToGraph.
    // `index` must therefore STAY, and stay FIRST (the positional key-order
    // contract). Do NOT promote it to a real input port: a wired
    // `vertexColor(<node>)` silently evaluates `node > 0` as false and reads
    // `color`, ignoring the wire.
    //
    // Output is vec4 unconditionally — VertexColorNode is `super(null, 'vec4')`
    // whatever the file's itemSize — so the Output node's alpha-widen rule
    // fires and a wire to Color emits `vec3(vertexColor1)`. Declaring vec3 here
    // would skip that widen and hand the attribute's `w` straight to alpha.
    //
    // Absent attribute renders WHITE, not black and not an error: the node
    // overrides generate() and emits a `vec4(1,1,1,1)` const, never reaching
    // AttributeNode's "not found on geometry" warning. Every built-in preview
    // shape lands there — see the description.
    type: 'vertexColor',
    label: 'Vertex Color',
    category: 'input',
    tslFunction: 'vertexColor',
    tslImportModule: 'three/tsl',
    inputs: [],
    outputs: [{ id: 'out', label: 'Color', dataType: 'vec4' }],
    defaultValues: { index: 0 },
    description:
      'Colour painted onto the model\'s own vertices and stored in the file. The built-in shapes carry none and show plain white; a dropped .glb keeps its data, a dropped .obj loses it. On a Gaussian splat it is the colour each splat was captured with — the Splat Output already multiplies Color by it, so a Color built from it needs Replace own colour. Index picks the colour set. Also: vertex colour, COLOR_0, vertex attribute, mesh id, face id, painted, baked, splat colour, own colour',
  },
  {
    type: 'time',
    label: 'Time',
    category: 'input',
    tslFunction: 'time',
    tslImportModule: 'three/tsl',
    inputs: [],
    outputs: [{ id: 'out', label: 'Time', dataType: 'float' }],
    // `speed` is a MODIFIER, not a constructor argument: graphToCode has a
    // dedicated `def.type === 'time'` branch (the generic defaultValues branch
    // would emit the invalid `time(1)` — `time` is a uniform node object, not
    // a callable), and codeToGraph collapses `time.mul(k)` back into it.
    defaultValues: { speed: 1 },
    // Keep UI-instruction wording out of the prose: `description` doubles as the
    // search corpus, and "speed multiplier" made every `mul`/`multip` query
    // surface this node. Search aliases belong in the `Also:` tail.
    description:
      'Elapsed time in seconds — wire it in to animate values; right-click to set its speed, or expose speed as an input socket. Also: clock, animation, speed',
  },
  {
    type: 'soundNode',
    // The node is "Sound"; the TYPE stays `soundNode` because it is the key
    // inside every saved .fastshader and what codeToGraph/loadGraph match on —
    // renaming it would orphan existing graphs for a cosmetic gain. Same for
    // the emitted `sound<n>_*` uniform base (soundAnalysis.SOUND_VAR_BASE).
    label: 'Sound',
    category: 'input',
    // Emitted BY HAND (four `uniform(0)` lines, one per channel), so the
    // tslFunction is empty. Like `dataNode` — and UNLIKE the dataviz family —
    // it claims its variable base through a dedicated branch with ALIASES
    // rather than a CUSTOM_EMISSION_BASENAMES entry, because it emits
    // `<var>_<channel>` identifiers rather than a single `<var>`; see the
    // alias claim in graphToCode. An empty tslFunction also self-excludes it
    // from TSL_FUNCTION_TO_DEF, which is what keeps it one-way through
    // codeToGraph.
    tslFunction: '',
    tslImportModule: '',
    // Declared as REAL inputs, not just defaultValues keys: ShaderNode builds
    // sockets from `def.inputs`, so a param that lives only in defaultValues
    // can be ticked "expose as input socket" and still render nothing. That is
    // the imageNode pattern (uv/tileX/…); the noise nodes and Time get away
    // with defaultValues-only because they render through PreviewNode/ClockNode,
    // which have their own socket handling. Both keep a defaultValues entry too,
    // so an UNexposed param still shows its inline number widget.
    inputs: [
      { id: 'smoothing', label: 'Smoothing', dataType: 'float' },
      { id: 'gain', label: 'Gain', dataType: 'float' },
    ],
    outputs: [
      { id: 'level', label: 'Level', dataType: 'float' },
      { id: 'bass', label: 'Bass', dataType: 'float' },
      { id: 'mid', label: 'Mid', dataType: 'float' },
      { id: 'treble', label: 'Treble', dataType: 'float' },
    ],
    // Analyser settings. Both follow the opt-in exposedPorts rules (hidden
    // until ticked, auto-exposed when an edge lands, wired edge overrides the
    // stored number). They resolve very differently though: `gain` is applied
    // SHADER-side by codegen, while `smoothing` configures an AnalyserNode on
    // the CPU and so is resolved by evaluating its upstream chain on the CPU —
    // see the Sound bullets in CLAUDE.md.
    defaultValues: SOUND_DEFAULT_VALUES,
    description:
      'Live sound loudness and three frequency bands, 0–1 each — from a microphone, another input device, or the audio already playing on this machine. Pick the source in the node settings. The values only move while capture is armed; a downloaded shader holds them at 0 unless the embedding page drives them. Also: audio, microphone, mic, system audio, music, speaker, tab, desktop, loopback, reactive, spectrum, fft',
  },
  {
    // A LITERAL, like every def: the Designer's description/label splices read
    // this file's text (descriptionSplice.ts), and `galeaOutputs.test.ts` holds
    // it to GALEA_NODE_TYPE.
    type: 'galeaNode',
    label: 'Galea',
    category: 'input',
    // Emitted BY HAND like the Sound node: one `uniform(0)` per CONSUMED
    // output (`galea1_alpha`), names claimed through an alias branch in
    // graphToCode. The empty tslFunction keeps it one-way through codeToGraph.
    tslFunction: '',
    tslImportModule: '',
    inputs: [],
    // All 22 outputs are declared; the card draws the CHOSEN ones (plus any
    // that carry a wire) — `values.outputs`, read by `readGaleaShown`.
    outputs: GALEA_OUTPUTS.map((id): PortDefinition => ({ id, label: GALEA_OUTPUT_LABELS[id], dataType: 'float' })),
    // Deliberately NO `defaultValues`: on a card that places its own sockets
    // that map is the socket list, and on a zero-input node its key order is a
    // positional emission contract. Every setting lives in `values` only and
    // its ABSENT key is the default (utils/galeaOutputs.ts decodes them).
    description:
      'Biosignals from an OpenBCI Galea headset, 0–1 each — brain-wave bands, muscle tension, eye movement and blinks, skin conductance, heartbeat and head movement. They only change while the node is connected, which needs the FastShaders desktop app. Also: EEG, EMG, EOG, EDA, PPG, heart rate, pulse, brain, biosignal, biofeedback, OpenBCI, headset',
  },
  {
    type: 'screenUV',
    label: 'Screen UV',
    category: 'input',
    tslFunction: 'screenUV',
    tslImportModule: 'three/tsl',
    inputs: [],
    outputs: [{ id: 'out', label: 'UV', dataType: 'vec2' }],
    description: 'Viewport coordinates (0–1 across the screen), independent of the geometry.',
  },
  {
    type: 'uv',
    label: 'UV',
    category: 'input',
    tslFunction: 'uv',
    tslImportModule: 'three/tsl',
    inputs: [
      { id: 'channel', label: 'Channel', dataType: 'int' },
      { id: 'tilingU', label: 'U', dataType: 'float' },
      { id: 'tilingV', label: 'V', dataType: 'float' },
      { id: 'rotation', label: 'Rotation (°)', dataType: 'float' },
    ],
    outputs: [{ id: 'out', label: 'UV', dataType: 'vec2' }],
    defaultValues: { channel: 0, tilingU: 1.0, tilingV: 1.0, rotation: 0.0 },
    description: 'Texture coordinates with tiling and rotation. Defaults to geometry UV. Rotation is in degrees: 90 turns whatever the UV feeds a quarter turn counter-clockwise, about its centre. On a Gaussian splat, UV is projected onto the splats from the front. Also: texcoord, texture coordinate',
  },
  // The Image (Texture) node. Usually created by dropping an image file onto
  // the canvas (that path is not an add surface and is never gated); since GLB
  // Phase 4 it is also an ordinary palette/Add-node entry that lands EMPTY.
  // Category `input`, not `texture`: `texture` is an OPTIONAL category (off by
  // default), and a def there would be unofferable until the user found that
  // switch.
  // It lives INSIDE this literal (not a separate const) because the Node
  // Designer's label/description splice locators scan only `definitions`.
  //
  // The payload (a compressed data: URL) lives on `data.values.imageB64` (see
  // `src/utils/imageNode.ts` for the validation/limit rules). The optional `uv`
  // input overrides the sampling coordinate, falling back to `uv()`, and has no
  // defaultValues entry on purpose (an inline number would be a dead widget —
  // codegen falls back to uv()). The tile/offset params are OPT-IN sockets:
  // only their ids in the node's `exposedPorts` draw (`effectiveNodeDef`,
  // utils/exposedPorts.ts — shared by ShaderNode and every NodeVisual
  // surface); a wired edge overrides the stored value.
  //
  // OUTPUTS: `out` (Color, vec3) stays outputs[0] — every `outputs[0]` reader
  // (splice, a dropped wire, Alt+click Preview, the `?? 'out'` defaults, the
  // designer's `sockets['out']` key) and every saved edge mean it. R, G, B and
  // Alpha are always mounted float SWIZZLES of the same ONE sample; their ids
  // must equal utils/imageChannels.ts's IMAGE_CHANNEL_COMPONENTS keys, in that
  // order (pinned), and none may collide with an input id — TypedEdge's
  // disconnect selector matches `data-handleid` without a source/target class.
  //
  // The order after `out` is R, G, B, Alpha — the order the channels are
  // written in every format the user already knows (RGBA, #rrggbbaa, an ORM
  // map's r/g/b). It was Alpha-second until 2026-09-19; the move is SAFE
  // because emission is handle-keyed throughout (graphToCode reads
  // `IMAGE_CHANNEL_COMPONENTS.get(edge.sourceHandle)` and never walks
  // `def.outputs`), edge ids are built from handle STRINGS, and the node is
  // one-way through codeToGraph — so no emitted byte and no saved `.fastshader`
  // moves. What DOES move is the on-node socket order, which is the point.
  //
  // They carry NO text on the card: the node uses the edge-port layout
  // (nodes/edgePorts.ts) and the names live in the socket's own tooltip —
  // hover, a touch tap, or the double-click label pin. That is
  // NODE_DESIGN_REQUIREMENTS #8 ("output sockets show no text/label"), which
  // this node was the 8b exception to between 2026-09-11 and 2026-09-19.
  {
    type: 'imageNode',
    label: 'Image',
    category: 'input',
    tslFunction: '',
    tslImportModule: '',
    inputs: [
      { id: 'uv', label: 'UV', dataType: 'vec2' },
      { id: 'tileX', label: 'Tile X', dataType: 'float' },
      { id: 'tileY', label: 'Tile Y', dataType: 'float' },
      { id: 'offsetX', label: 'Offset X', dataType: 'float' },
      { id: 'offsetY', label: 'Offset Y', dataType: 'float' },
      // A 3D direction sampled through equirectUV — the image as a SKY. When
      // wired it replaces the UV path entirely (tile/offset/flip are UV notions).
      // LAST, so the splice-on-drop pick order of the UV params is unchanged.
      { id: 'dir', label: 'Direction (equirect)', dataType: 'vec3' },
    ],
    outputs: [
      { id: 'out', label: 'Color', dataType: 'vec3' },
      { id: 'r', label: 'R', dataType: 'float' },
      { id: 'g', label: 'G', dataType: 'float' },
      { id: 'b', label: 'B', dataType: 'float' },
      { id: 'alpha', label: 'Alpha', dataType: 'float' },
    ],
    defaultValues: { tileX: 1, tileY: 1, offsetX: 0, offsetY: 0 },
    description:
      'An image sampled as a texture: its color (RGB), plus R, G, B and Alpha as separate outputs; optional UV, tile, offset and direction inputs. Also: texture, sampler, picture, bitmap',
  },
  {
    type: 'property_float',
    label: 'Property (float)',
    category: 'input',
    tslFunction: 'uniform',
    tslImportModule: 'three/tsl',
    inputs: [],
    outputs: [{ id: 'out', label: 'Value', dataType: 'float' }],
    defaultValues: { value: 1.0, name: 'property1' },
    description:
      'Named float uniform — appears as an adjustable property slider in the preview and the exported shader. Also: uniform, parameter',
  },
  {
    // The Colour node's uniform counterpart — what a Color converts INTO.
    // Renders as a ColorNode too (rectangular variant), with its `name` drawn
    // inside the swatch; the type stays distinct because codegen emits
    // `uniform(color(...))` for it and a plain `color(...)` for the constant.
    type: 'property_color',
    label: 'Property (color)',
    category: 'input',
    tslFunction: 'uniform',
    tslImportModule: 'three/tsl',
    inputs: [],
    outputs: [{ id: 'out', label: 'Color', dataType: 'color' }],
    defaultValues: { hex: '#ff0000', name: 'color1' },
    description:
      'Named colour uniform (a vec3) — appears as an adjustable property in the preview and the exported shader. Also: uniform, parameter, swatch, rgb',
  },
  {
    type: 'slider',
    label: 'Slider',
    category: 'input',
    tslFunction: 'float',
    tslImportModule: 'three/tsl',
    inputs: [],
    outputs: [{ id: 'out', label: 'Value', dataType: 'float' }],
    defaultValues: { value: 0.5, min: 0.0, max: 1.0 },
    description: 'Adjustable float slider with configurable range. Also: range',
  },

  // ===== TYPE CONSTRUCTORS =====
  {
    type: 'float',
    label: 'Float',
    category: 'type',
    tslFunction: 'float',
    tslImportModule: 'three/tsl',
    inputs: [],
    outputs: [{ id: 'out', label: 'Value', dataType: 'float' }],
    defaultValues: { value: 0.0 },
    description: 'Constant float value. Also: number, value',
  },
  {
    type: 'int',
    label: 'Int',
    category: 'type',
    tslFunction: 'int',
    tslImportModule: 'three/tsl',
    inputs: [],
    outputs: [{ id: 'out', label: 'Value', dataType: 'int' }],
    defaultValues: { value: 0 },
    description: 'Constant integer value. Also: whole number',
  },
  {
    type: 'vec2',
    label: 'Vec2',
    category: 'type',
    tslFunction: 'vec2',
    tslImportModule: 'three/tsl',
    inputs: [
      { id: 'x', label: 'X', dataType: 'float' },
      { id: 'y', label: 'Y', dataType: 'float' },
    ],
    outputs: [{ id: 'out', label: 'Output', dataType: 'vec2' }],
    description: 'Build a 2-component vector from X and Y.',
  },
  {
    type: 'vec3',
    label: 'Vec3',
    category: 'type',
    tslFunction: 'vec3',
    tslImportModule: 'three/tsl',
    inputs: [
      { id: 'x', label: 'X', dataType: 'float' },
      { id: 'y', label: 'Y', dataType: 'float' },
      { id: 'z', label: 'Z', dataType: 'float' },
    ],
    outputs: [{ id: 'out', label: 'Output', dataType: 'vec3' }],
    description: 'Build a 3-component vector from X, Y and Z.',
  },
  {
    type: 'vec4',
    label: 'Vec4',
    category: 'type',
    tslFunction: 'vec4',
    tslImportModule: 'three/tsl',
    inputs: [
      { id: 'x', label: 'X', dataType: 'float' },
      { id: 'y', label: 'Y', dataType: 'float' },
      { id: 'z', label: 'Z', dataType: 'float' },
      { id: 'w', label: 'W', dataType: 'float' },
    ],
    outputs: [{ id: 'out', label: 'Output', dataType: 'vec4' }],
    description: 'Build a 4-component vector from X, Y, Z and W.',
  },
  {
    type: 'color',
    label: 'Color',
    category: 'type',
    tslFunction: 'color',
    tslImportModule: 'three/tsl',
    inputs: [],
    outputs: [{ id: 'out', label: 'Color', dataType: 'color' }],
    defaultValues: { hex: '#ff0000' },
    description: 'Constant RGB color from a color picker. Also: rgb, swatch',
  },

  // ===== ARITHMETIC =====
  {
    type: 'add',
    label: 'Add',
    category: 'arithmetic',
    tslFunction: 'add',
    tslImportModule: 'three/tsl',
    inputs: [
      { id: 'a', label: 'A', dataType: 'any' },
      { id: 'b', label: 'B', dataType: 'any' },
    ],
    outputs: [{ id: 'out', label: 'Result', dataType: 'any' }],
    chainable: true,
    chainIdentity: 0,
    description: 'Sum inputs. Also: plus, sum',
  },
  {
    type: 'sub',
    label: 'Subtract',
    category: 'arithmetic',
    tslFunction: 'sub',
    tslImportModule: 'three/tsl',
    inputs: [
      { id: 'a', label: 'A', dataType: 'any' },
      { id: 'b', label: 'B', dataType: 'any' },
    ],
    outputs: [{ id: 'out', label: 'Result', dataType: 'any' }],
    chainable: true,
    chainIdentity: 0,
    description: 'Subtract B from A. Also: minus, difference',
  },
  {
    type: 'mul',
    label: 'Multiply',
    category: 'arithmetic',
    tslFunction: 'mul',
    tslImportModule: 'three/tsl',
    inputs: [
      { id: 'a', label: 'A', dataType: 'any' },
      { id: 'b', label: 'B', dataType: 'any' },
    ],
    outputs: [{ id: 'out', label: 'Result', dataType: 'any' }],
    chainable: true,
    chainIdentity: 1,
    description:
      'Multiply inputs. Also: times, product, scale',
  },
  {
    type: 'div',
    label: 'Divide',
    category: 'arithmetic',
    tslFunction: 'div',
    tslImportModule: 'three/tsl',
    inputs: [
      { id: 'a', label: 'A', dataType: 'any' },
      { id: 'b', label: 'B', dataType: 'any' },
    ],
    outputs: [{ id: 'out', label: 'Result', dataType: 'any' }],
    chainable: true,
    chainIdentity: 1,
    description: 'Divide A by B. Also: quotient, ratio',
  },

  // ===== MATH (unary) =====
  ...([
    ['sin', 'Sine', 'Sine wave of the input (radians) — oscillates between -1 and 1. Also: oscillate'],
    ['cos', 'Cosine', 'Cosine wave of the input (radians) — Sine shifted a quarter period, starts at 1.'],
    ['abs', 'Abs', 'Absolute value — flips negative values positive.'],
    ['sqrt', 'Sqrt', 'Square root of the input.'],
    ['exp', 'Exp', 'Natural exponential e^x — a rapid growth curve.'],
    // log2(0) is -Infinity, and a HARD compile error under WGSL/Tint — so an
    // unwired Log2 killed the whole shader on the WebGPU path. cpuEvaluator has
    // always used 1 here (log2(1) = 0); the registry simply never matched it.
    ['log2', 'Log2', 'Base-2 logarithm of the input.', { x: 1 }],
    ['floor', 'Floor', 'Round down to the nearest whole number — makes staircase steps.'],
    ['round', 'Round', 'Round to the nearest whole number.'],
    ['fract', 'Fract', 'Fractional part of the input — a repeating 0–1 ramp, the basis of tiling. Also: repeat'],
    // The optional 4th element is defaultValues. It exists so a unary whose
    // domain excludes 0 can declare its identity WITHOUT being lifted out into
    // its own def — registry ORDER is the documented tie-break for add-menu
    // result ranking, so moving one would reorder search results.
  ] as [string, string, string, Record<string, number>?][]).map(([fn, label, description, defaultValues]) => ({
    type: fn,
    label,
    category: 'math' as NodeCategory,
    tslFunction: fn,
    tslImportModule: 'three/tsl',
    inputs: [{ id: 'x', label: 'X', dataType: 'any' as const }],
    outputs: [{ id: 'out', label: 'Result', dataType: 'any' as const }],
    ...(defaultValues ? { defaultValues } : {}),
    description,
  })),
  {
    type: 'oneMinus',
    label: 'Invert (oneMinus)',
    category: 'math',
    tslFunction: 'oneMinus',
    tslImportModule: 'three/tsl',
    inputs: [{ id: 'x', label: 'X', dataType: 'any' }],
    outputs: [{ id: 'out', label: 'Result', dataType: 'any' }],
    description: 'Invert a 0–1 value: returns 1 - x. Also: invert, complement, negate',
  },

  // ===== MATH (binary/ternary) =====
  {
    type: 'pow',
    label: 'Power',
    category: 'math',
    tslFunction: 'pow',
    tslImportModule: 'three/tsl',
    inputs: [
      { id: 'base', label: 'Base', dataType: 'any' },
      { id: 'exp', label: 'Exponent', dataType: 'float' },
    ],
    outputs: [{ id: 'out', label: 'Result', dataType: 'any' }],
    // Unwired operands must be the IDENTITY, not 0: pow(0, exp) = 0 and
    // pow(base, 0) = 1 both discard the input. pow(base, 1) = base and
    // pow(1, exp) = 1 keep an unwired node inert. Matches the CPU evaluator.
    defaultValues: { base: 1, exp: 1 },
    description:
      'Raise Base to Exponent — bends a 0–1 ramp (exponent above 1 darkens, below 1 brightens). Also: gamma, curve',
  },
  {
    type: 'mod',
    label: 'Mod',
    category: 'math',
    tslFunction: 'mod',
    tslImportModule: 'three/tsl',
    inputs: [
      { id: 'x', label: 'X', dataType: 'any' },
      { id: 'y', label: 'Y', dataType: 'any' },
    ],
    outputs: [{ id: 'out', label: 'Result', dataType: 'any' }],
    // y defaults to 1, never 0 — an unwired divisor would emit mod(x, 0) (NaN).
    // Matches the CPU evaluator's fallback.
    defaultValues: { x: 0, y: 1 },
    description: 'Remainder of X / Y — wraps X into the range [0, Y). Also: modulo, wrap',
  },
  {
    type: 'clamp',
    label: 'Clamp',
    category: 'math',
    tslFunction: 'clamp',
    tslImportModule: 'three/tsl',
    inputs: [
      { id: 'x', label: 'Value', dataType: 'any' },
      { id: 'min', label: 'Min', dataType: 'any' },
      { id: 'max', label: 'Max', dataType: 'any' },
    ],
    outputs: [{ id: 'out', label: 'Result', dataType: 'any' }],
    // An unwired bound must be the IDENTITY, not 0 — the same rule min/max/pow/
    // mod already carry. Without these, codegen's unwired-port fallback emitted
    // `clamp(x, 0, 0)`: the output is CONSTANT 0, so a freshly dropped Clamp
    // silently destroyed the signal, while the CPU evaluator previewed max = 1
    // (cpuEvaluator's `case 'clamp'`) — node and shader disagreed. 0…1 is also
    // the saturate range the description promises. `x` needs no entry: its
    // unwired fallback is already 0 on both sides.
    defaultValues: { min: 0, max: 1 },
    description: 'Limit a value to the Min–Max range. Also: constrain, saturate',
  },
  {
    type: 'min',
    label: 'Min',
    category: 'math',
    tslFunction: 'min',
    tslImportModule: 'three/tsl',
    inputs: [
      { id: 'a', label: 'A', dataType: 'any' },
      { id: 'b', label: 'B', dataType: 'any' },
    ],
    outputs: [{ id: 'out', label: 'Result', dataType: 'any' }],
    // An unwired operand must be the IDENTITY, not the annihilator: min(a, 0) = 0
    // for every a ≥ 0 (i.e. almost all shader values), which silently zeroes the
    // input. 1 is the identity over the usual [0, 1] domain (min(a, 1) = a). BOTH
    // operands need it — codegen falls back to this for any unwired port, so an
    // 'a'-only default would emit min(0, b) and disagree with the CPU preview.
    defaultValues: { a: 1, b: 1 },
    description: 'Compares two values and returns the smaller one. Also: minimum, less',
  },
  {
    type: 'max',
    label: 'Max',
    category: 'math',
    tslFunction: 'max',
    tslImportModule: 'three/tsl',
    inputs: [
      { id: 'a', label: 'A', dataType: 'any' },
      { id: 'b', label: 'B', dataType: 'any' },
    ],
    outputs: [{ id: 'out', label: 'Result', dataType: 'any' }],
    // 0 is already sensible for max — max(a, 0) is a ReLU that passes non-negative
    // values through; made explicit so the default shows/seeds like min's.
    defaultValues: { b: 0 },
    description: 'Compares two values and returns the larger one. Also: maximum, larger',
  },

  // ===== INTERPOLATION =====
  {
    type: 'mix',
    label: 'Mix',
    category: 'interpolation',
    tslFunction: 'mix',
    tslImportModule: 'three/tsl',
    inputs: [
      { id: 'a', label: 'A', dataType: 'any' },
      { id: 'b', label: 'B', dataType: 'any' },
      { id: 't', label: 'Factor', dataType: 'float' },
    ],
    outputs: [{ id: 'out', label: 'Result', dataType: 'any' }],
    // Unwired this emitted `mix(0, 0, 0)` — a constant 0 — while the node's own
    // card reported 0.5. Worse, with only B wired it emitted `mix(0, B, 0)`,
    // which DISCARDS the wired signal. Unlike min/pow/mod there is no single
    // identity here (t=0 is A's, t=1 is B's), so one operand has to lose: 0/1
    // at t=0.5 is the assignment under which every socket does something when
    // wired alone (t alone → mix(0,1,t) = t, the canonical factor→value idiom).
    // It also matches cpuEvaluator's own fallbacks exactly, so card and shader
    // agree by construction. Consequence to accept: an A-only Mix now renders
    // (A+1)/2 rather than A — but that is not a regression from a correct
    // state, because the card was ALREADY reporting (A+1)/2 while the shader
    // rendered A.
    defaultValues: { a: 0, b: 1, t: 0.5 },
    description: 'Blend from A to B by Factor (0 gives A, 1 gives B). Also: lerp, blend, interpolate',
  },
  {
    type: 'smoothstep',
    label: 'Smoothstep',
    category: 'interpolation',
    tslFunction: 'smoothstep',
    tslImportModule: 'three/tsl',
    inputs: [
      { id: 'edge0', label: 'Edge 0', dataType: 'float' },
      { id: 'edge1', label: 'Edge 1', dataType: 'float' },
      { id: 'x', label: 'X', dataType: 'float' },
    ],
    outputs: [{ id: 'out', label: 'Result', dataType: 'float' }],
    // `smoothstep(0, 0, x)` — what the unwired edges used to emit — is a HARD
    // compile error under WGSL/Tint ("low equal to high"), so the whole module
    // failed to build on the WebGPU preview path; GLSL merely leaves it
    // undefined, which measured as a hard binary step, i.e. the antialiased
    // ramp this node exists for is destroyed either way. 0→1 is the canonical
    // soft threshold and is what cpuEvaluator already assumes for the edges.
    // `x` deliberately gets NO entry (clamp's rule): the signal port is the one
    // you always wire, and its unwired fallback is 0 on both sides.
    defaultValues: { edge0: 0, edge1: 1 },
    description: 'Smooth 0→1 transition as X moves from Edge 0 to Edge 1 — a soft, anti-aliased threshold.',
  },
  {
    type: 'remap',
    label: 'Remap',
    category: 'interpolation',
    tslFunction: 'remap',
    tslImportModule: 'three/tsl',
    inputs: [
      { id: 'x', label: 'Value', dataType: 'float' },
      { id: 'inLow', label: 'In Low', dataType: 'float' },
      { id: 'inHigh', label: 'In High', dataType: 'float' },
      { id: 'outLow', label: 'Out Low', dataType: 'float' },
      { id: 'outHigh', label: 'Out High', dataType: 'float' },
    ],
    outputs: [{ id: 'out', label: 'Result', dataType: 'float' }],
    // Unwired ports must describe a USABLE range, not fall through codegen's
    // bare '0' placeholder — that emitted `remap(x, 0, 0, 0, 0)`, whose
    // `(x - inLow) / (inHigh - inLow)` divides by zero, so a freshly dropped
    // Remap output NaN rather than merely being wrong. 0…1 → 0…1 makes it the
    // IDENTITY when nothing is set (the rule min/max/pow/mod/clamp follow), and
    // matches cpuEvaluator's own fallbacks exactly, so the node's on-card value
    // agrees with what renders. Every existing graph passes its bounds
    // explicitly (the tests/corpus/ shaders and every built-in preset that
    // remaps do), so their emission is unchanged.
    defaultValues: { x: 0, inLow: 0, inHigh: 1, outLow: 0, outHigh: 1 },
    description: 'Rescale a value from the In Low–In High range to Out Low–Out High. Also: map range',
  },
  {
    type: 'select',
    label: 'Select',
    category: 'interpolation',
    tslFunction: 'select',
    tslImportModule: 'three/tsl',
    inputs: [
      { id: 'condition', label: 'Condition', dataType: 'float' },
      { id: 'a', label: 'True', dataType: 'any' },
      { id: 'b', label: 'False', dataType: 'any' },
    ],
    outputs: [{ id: 'out', label: 'Result', dataType: 'any' }],
    description:
      'Output the True or False input depending on Condition — a per-pixel if/else. Also: ternary, switch, branch',
  },

  // ===== LOGIC (comparisons feed select() / Output.discard) =====
  {
    type: 'greaterThan',
    label: 'Greater Than',
    category: 'logic',
    tslFunction: 'greaterThan',
    tslImportModule: 'three/tsl',
    inputs: [
      { id: 'a', label: 'A', dataType: 'any' },
      { id: 'b', label: 'B', dataType: 'any' },
    ],
    outputs: [{ id: 'out', label: 'A > B', dataType: 'any' }],
    description: 'Per-channel a > b. Feeds Select.condition or Output.discard.',
  },
  {
    type: 'lessThan',
    label: 'Less Than',
    category: 'logic',
    tslFunction: 'lessThan',
    tslImportModule: 'three/tsl',
    inputs: [
      { id: 'a', label: 'A', dataType: 'any' },
      { id: 'b', label: 'B', dataType: 'any' },
    ],
    outputs: [{ id: 'out', label: 'A < B', dataType: 'any' }],
    description: 'Per-channel a < b. Feeds Select.condition or Output.discard.',
  },
  {
    type: 'equal',
    label: 'Equal',
    category: 'logic',
    tslFunction: 'equal',
    tslImportModule: 'three/tsl',
    inputs: [
      { id: 'a', label: 'A', dataType: 'any' },
      { id: 'b', label: 'B', dataType: 'any' },
    ],
    outputs: [{ id: 'out', label: 'A == B', dataType: 'any' }],
    description: 'Per-channel a == b. Feeds Select.condition or Output.discard.',
  },

  // ===== VECTOR OPERATIONS =====
  {
    type: 'normalize',
    label: 'Normalize',
    category: 'vector',
    tslFunction: 'normalize',
    tslImportModule: 'three/tsl',
    inputs: [{ id: 'v', label: 'Vector', dataType: 'vec3' }],
    outputs: [{ id: 'out', label: 'Result', dataType: 'vec3' }],
    // Unwired, `normalize(vec3(0))` has no direction — and WebGPU rejects the
    // constant zero vector outright, so a freshly dropped Normalize took the
    // whole module down. The evaluator falls back to the same 1.
    defaultValues: { v: 1 },
    description: 'Rescale a vector to length 1, keeping its direction. Also: unit vector',
  },
  {
    type: 'length',
    label: 'Length',
    category: 'vector',
    tslFunction: 'length',
    tslImportModule: 'three/tsl',
    inputs: [{ id: 'v', label: 'Vector', dataType: 'vec3' }],
    outputs: [{ id: 'out', label: 'Result', dataType: 'float' }],
    description: 'Length (magnitude) of a vector. Also: magnitude',
  },
  {
    type: 'distance',
    label: 'Distance',
    category: 'vector',
    tslFunction: 'distance',
    tslImportModule: 'three/tsl',
    inputs: [
      { id: 'a', label: 'A', dataType: 'vec3' },
      { id: 'b', label: 'B', dataType: 'vec3' },
    ],
    outputs: [{ id: 'out', label: 'Result', dataType: 'float' }],
    description: 'Straight-line distance between two points.',
  },
  {
    type: 'dot',
    label: 'Dot Product',
    category: 'vector',
    tslFunction: 'dot',
    tslImportModule: 'three/tsl',
    inputs: [
      { id: 'a', label: 'A', dataType: 'vec3' },
      { id: 'b', label: 'B', dataType: 'vec3' },
    ],
    outputs: [{ id: 'out', label: 'Result', dataType: 'float' }],
    description: 'Dot product of A and B — how aligned two vectors are (the basis of lighting falloff).',
  },
  {
    type: 'cross',
    label: 'Cross Product',
    category: 'vector',
    tslFunction: 'cross',
    tslImportModule: 'three/tsl',
    inputs: [
      { id: 'a', label: 'A', dataType: 'vec3' },
      { id: 'b', label: 'B', dataType: 'vec3' },
    ],
    outputs: [{ id: 'out', label: 'Result', dataType: 'vec3' }],
    description: 'Cross product — a vector perpendicular to both A and B.',
  },
  // Bump mapping (Blender's Bump node): a module-helper Fn (engine/moduleHelpers.ts,
  // heightToNormal). The result is a VIEW-space normal for the Output's Normal channel;
  // it reads screen derivatives, so it means nothing in Displacement (a vertex stage
  // has none). Height is in the scene's units, so Strength defaults to 0.1 (a ±1 noise
  // at 1 lays every normal nearly flat); 0 is the surface's own normal.
  {
    type: 'heightToNormal',
    label: 'Height to Normal',
    category: 'vector',
    tslFunction: 'heightToNormal',
    tslImportModule: '',
    inputs: [
      { id: 'height', label: 'Height', dataType: 'float' },
      { id: 'strength', label: 'Strength', dataType: 'float' },
    ],
    outputs: [{ id: 'out', label: 'Normal', dataType: 'vec3' }],
    defaultValues: { height: 0, strength: 0.1 },
    description:
      'Make a surface look bumpy without moving it: turns a height (a noise, a texture) into the normal the raised surface would have. Wire it into the Output node’s Normal socket. Strength scales the bumps; 0 leaves the surface smooth. Also: bump, bump map, normal map, normal from height, height map, relief, emboss, blender',
    construction: 'N′ = normalize(|det|·N − sign(det)·(∂h/∂x·R1 + ∂h/∂y·R2)), h = Height × Strength, with R1 = ∂P/∂y × N, R2 = N × ∂P/∂x, det = ∂P/∂x · R1 (Mikkelsen 2010, in view space)',
  },

  // ===== SPLIT =====
  {
    type: 'split',
    label: 'Split',
    category: 'vector',
    tslFunction: 'split',
    tslImportModule: '',
    inputs: [{ id: 'v', label: 'Vector', dataType: 'any' }],
    outputs: [
      { id: 'x', label: 'X', dataType: 'float' },
      { id: 'y', label: 'Y', dataType: 'float' },
      { id: 'z', label: 'Z', dataType: 'float' },
      { id: 'w', label: 'W', dataType: 'float' },
    ],
    description: 'Split vector into components. Also: Separate',
  },

  // ===== APPEND =====
  {
    type: 'append',
    label: 'Append',
    category: 'vector',
    tslFunction: 'append',
    tslImportModule: '',
    inputs: [
      { id: 'a', label: 'A', dataType: 'any' },
      { id: 'b', label: 'B', dataType: 'any' },
    ],
    outputs: [{ id: 'out', label: 'Output', dataType: 'any' }],
    // Grows sockets like the arithmetic ops, but `variadic` NOT `chainable`:
    // append builds a vector, it doesn't fold. (chainable would price it as
    // N−1 operations and fold absent operands through an identity — neither
    // applies to a constructor.)
    //
    // Growing here requires ShaderNode/NodeVisual to enter the operator branch
    // on `usesOperatorLayout` — glyph OR grows — and NOT on `hasNodeGlyph`
    // alone: this node is DELIBERATELY glyphless (glyphCoverage.test.ts's
    // exempt list), and while the gate tested the glyph it fell into the rows
    // layout, which never calls effectiveInputs. That made this comment
    // aspirational for the whole of the node's life — everything below the
    // renderer grew, the canvas showed two sockets.
    //
    // Capped at 4 operands because there is no vec5. Note the real limit is on
    // CHANNELS, not sockets — 4 floats fill a vec4, but so do 2 vec2s — so the
    // socket-side cap lives in utils/appendCapacity.ts (which withholds the
    // trailing GROW slot once the vector is full) and the emitter, not this
    // count, is what guarantees the constructor never overflows.
    // See buildAppendConstructor in graphToCode.
    variadic: true,
    maxOperands: 4,
    description: 'Combine values into a vector. Also: Combine, Join',
  },

  // ===== DISTANCE FIELDS (category: sdf) =====
  // Signed distance functions: negative inside, zero on the boundary, positive
  // outside. NOT three/tsl exports — each is a module-scope helper Fn from
  // engine/moduleHelpers.ts (the hsl/toHsl pattern: emitted when used, skipped
  // by codeToGraph by name), so `tslImportModule` stays ''. Inigo Quilez's
  // canonical forms; cpuEvaluator carries the same maths for the on-node labels.
  // The 2D ones take a CENTRED position — wire `uv` through `sub(0.5)` — and
  // the box extents are HALF-sizes, as in the reference formulas.
  {
    type: 'sdCircle',
    label: 'Circle (SDF)',
    category: 'sdf',
    tslFunction: 'sdCircle',
    tslImportModule: '',
    inputs: [
      { id: 'p', label: 'Position', dataType: 'any' },
      { id: 'r', label: 'Radius', dataType: 'float' },
    ],
    outputs: [{ id: 'out', label: 'Distance', dataType: 'float' }],
    defaultValues: { r: 0.5 },
    description: 'Signed distance to the edge of a circle (2D position) or a sphere (3D) — negative inside, zero on the edge, positive outside. Feed it to Smoothstep for a shape mask. Also: sphere, sdf, distance field, shape, disc',
  },
  {
    // ONE Box for 2D and 3D: the helper is picked by the wired position's
    // WIDTH at emission (`sdBox2` for a vec2, `sdBox3` for a vec3 — see
    // engine/moduleHelpers.ts), so Half depth is read only for a vec3
    // position. Rounding inflates the corners by that radius (0 = sharp).
    type: 'sdBox',
    label: 'Box (SDF)',
    category: 'sdf',
    tslFunction: 'sdBox3',
    tslImportModule: '',
    inputs: [
      { id: 'p', label: 'Position', dataType: 'any' },
      // One vec3 socket for the half-extents. The 2D/3D dispatch now changes
      // only WHICH COMPONENTS the helper reads, not the call's arity — the flat
      // case simply ignores `.z`, where before it had a Half depth socket that
      // meant nothing.
      { id: 'b', label: 'Half size', dataType: 'vec3' },
      { id: 'round', label: 'Rounding', dataType: 'float' },
    ],
    outputs: [{ id: 'out', label: 'Distance', dataType: 'float' }],
    defaultValues: { b: 0.5, round: 0 },
    description: 'Signed distance to a box centred on the origin, given its half extents — a rectangle for a 2D position (the Z of Half size is ignored), a cuboid for a 3D one; negative inside. Rounding softens the corners by that radius. Also: rectangle, square, cube, cuboid, rounded box, sdf, shape',
  },
  {
    type: 'sdTorus',
    label: 'Torus (SDF)',
    category: 'sdf',
    tslFunction: 'sdTorus',
    tslImportModule: '',
    inputs: [
      { id: 'p', label: 'Position', dataType: 'vec3' },
      { id: 'ringR', label: 'Ring radius', dataType: 'float' },
      { id: 'tubeR', label: 'Tube radius', dataType: 'float' },
    ],
    outputs: [{ id: 'out', label: 'Distance', dataType: 'float' }],
    defaultValues: { ringR: 0.5, tubeR: 0.15 },
    description: 'Signed distance to the surface of a torus lying flat around the Y axis — a ring of the given radius with a tube of the given thickness. Also: ring, donut, sdf, shape',
  },
  {
    // ONE boolean node with a MODE (values.mode — never defaultValues, which
    // is the socket list): union / subtract / intersect / xor, each HARD at
    // k = 0 and smooth for k > 0, where k is the fillet thickness in distance
    // units (IQ's normalised quadratic smin). One helper per mode is emitted
    // (engine/moduleHelpers.ts) and the parser stamps the mode back from the
    // name. Subtract is a MINUS b (a = shape, b = cutter); xor ignores k.
    type: 'sdCombine',
    label: 'Combine (SDF)',
    category: 'sdf',
    tslFunction: 'sdUnion',
    tslImportModule: '',
    inputs: [
      { id: 'a', label: 'Shape A', dataType: 'float' },
      { id: 'b', label: 'Shape B', dataType: 'float' },
      { id: 'k', label: 'Smoothness', dataType: 'float' },
    ],
    outputs: [{ id: 'out', label: 'Distance', dataType: 'float' }],
    defaultValues: { k: 0 },
    modes: {
      values: ['union', 'subtract', 'intersect', 'xor'],
      default: 'union',
      labels: { union: 'Union', subtract: 'Subtract (A minus B)', intersect: 'Intersect', xor: 'Exclusive (xor)' },
      symbols: { union: '\u222A', subtract: '\u2212', intersect: '\u2229', xor: '\u2295' },
    },
    description: 'Combine two distance fields: union merges them, subtract carves B out of A, intersect keeps only where both are, xor keeps where exactly one is. Smoothness above 0 blends the seam into a fillet of that width. Choose the mode in the node settings. Also: smin, boolean, blend, merge, difference, carve, cut, intersection, sdf',
  },

  {
    type: 'sdCylinder',
    label: 'Cylinder SDF',
    category: 'sdf',
    tslFunction: 'sdCylinder',
    tslImportModule: '',
    inputs: [
      { id: 'p', label: 'Position', dataType: 'vec3' },
      { id: 'r', label: 'Radius', dataType: 'float' },
      { id: 'h', label: 'Half height', dataType: 'float' },
      { id: 'round', label: 'Rounding', dataType: 'float' },
    ],
    outputs: [{ id: 'out', label: 'Distance', dataType: 'float' }],
    defaultValues: { r: 0.3, h: 0.5, round: 0 },
    description: 'Signed distance to a capped cylinder standing along the Y axis — Radius across, Half height up and down; Rounding softens its rims. Turn or move it with a Transform upstream. Also: tube, can, pillar, rod, sdf, shape',
  },
  {
    type: 'sdCapsule',
    label: 'Capsule (SDF)',
    category: 'sdf',
    tslFunction: 'sdCapsule',
    tslImportModule: '',
    inputs: [
      { id: 'p', label: 'Position', dataType: 'vec3' },
      { id: 'r', label: 'Radius', dataType: 'float' },
      { id: 'h', label: 'Half length', dataType: 'float' },
    ],
    outputs: [{ id: 'out', label: 'Distance', dataType: 'float' }],
    defaultValues: { r: 0.2, h: 0.3 },
    description: 'Signed distance to a capsule along the Y axis: a segment of the given Half length inflated by Radius, so its ends are hemispheres. Also: pill, stick, bone, segment, line, sdf, shape',
  },
  {
    type: 'sdCone',
    label: 'Cone (SDF)',
    category: 'sdf',
    tslFunction: 'sdCone',
    tslImportModule: '',
    inputs: [
      { id: 'p', label: 'Position', dataType: 'vec3' },
      { id: 'r1', label: 'Bottom radius', dataType: 'float' },
      { id: 'r2', label: 'Top radius', dataType: 'float' },
      { id: 'h', label: 'Half height', dataType: 'float' },
    ],
    outputs: [{ id: 'out', label: 'Distance', dataType: 'float' }],
    defaultValues: { r1: 0.4, r2: 0.1, h: 0.4 },
    description: 'Signed distance to a capped cone along the Y axis, from Bottom radius at −Half height to Top radius at +Half height; a Top radius of 0 is a point, equal radii make a cylinder. Also: frustum, funnel, spike, sdf, shape',
  },
  {
    type: 'sdPlane',
    label: 'Plane (SDF)',
    category: 'sdf',
    tslFunction: 'sdPlane',
    tslImportModule: '',
    inputs: [
      { id: 'p', label: 'Position', dataType: 'vec3' },
      // One vec3 socket, like the other SDF groups. Its default is the one
      // that could NOT be expressed as a broadcast scalar — a normal must point
      // somewhere, and (0,1,0) is not uniform — so the DEGENERATE case carries
      // it: an unwired socket emits the bare 0, and the helper reads a
      // zero-length normal as "up". That keeps an unwired Plane the floor it
      // has always been, and as a bonus a wired zero vector no longer
      // normalizes to NaN.
      { id: 'n', label: 'Normal', dataType: 'vec3' },
      { id: 'h', label: 'Offset', dataType: 'float' },
    ],
    outputs: [{ id: 'out', label: 'Distance', dataType: 'float' }],
    defaultValues: { n: 0, h: 0 },
    description: 'Signed distance to an infinite flat surface: everything on the far side of the Normal is inside. Offset slides it along the Normal. The ground for a scene, or a cutter for a Combine in subtract mode. Also: half-space, floor, ground, slab, cut, sdf',
  },
  {
    type: 'sdOctahedron',
    label: 'Octahedron (SDF)',
    category: 'sdf',
    tslFunction: 'sdOctahedron',
    tslImportModule: '',
    inputs: [
      { id: 'p', label: 'Position', dataType: 'vec3' },
      { id: 's', label: 'Size', dataType: 'float' },
    ],
    outputs: [{ id: 'out', label: 'Distance', dataType: 'float' }],
    defaultValues: { s: 0.5 },
    description: 'Signed distance to an eight-faced diamond with its points on the axes at the given Size. Also: diamond, gem, crystal, bipyramid, sdf, shape',
  },
  {
    type: 'sdStar',
    label: 'Star (SDF)',
    category: 'sdf',
    tslFunction: 'sdStar',
    tslImportModule: '',
    inputs: [
      { id: 'p', label: 'Position', dataType: 'vec2' },
      { id: 'r', label: 'Radius', dataType: 'float' },
      { id: 'n', label: 'Points', dataType: 'float' },
      { id: 'm', label: 'Sharpness', dataType: 'float' },
    ],
    outputs: [{ id: 'out', label: 'Distance', dataType: 'float' }],
    defaultValues: { r: 0.4, n: 5, m: 3 },
    description: 'Signed distance to a regular star with the given number of Points in a 2D position; Sharpness equal to Points gives a regular polygon, smaller values pull the inner corners inward. Also: polygon, pentagon, hexagon, pentagram, ngon, sdf, shape',
  },
  {
    type: 'sdfTransform',
    label: 'Transform (SDF)',
    category: 'sdf',
    tslFunction: 'sdfTransform',
    tslImportModule: '',
    inputs: [
      { id: 'p', label: 'Position', dataType: 'vec3' },
      // One vec3 socket per GROUP (2026-09-09, owner request), where each was
      // three float sockets. Wire a Vec3 node; an unwired port emits the
      // registry default BROADCAST — `vec3(0)` for Move and Turn, `vec3(1)` for
      // Scale — which is exactly the identity each group had before.
      { id: 't', label: 'Move', dataType: 'vec3' },
      { id: 'r', label: 'Turn°', dataType: 'vec3' },
      // NON-UNIFORM since the same change. It divides the position per axis, so
      // the field it returns is a BOUND rather than a true distance whenever the
      // three components differ — multiply back with Modify: scale using the
      // SMALLEST component, and expect to lower the Raymarch node's Step scale
      // on a strongly anisotropic shape.
      { id: 's', label: 'Scale', dataType: 'vec3' },
    ],
    outputs: [{ id: 'out', label: 'Position', dataType: 'vec3' }],
    defaultValues: { t: 0, r: 0, s: 1 },
    description: 'Move, turn and scale the space a shape is built in: wire it between the position and the shape, and the shape moves by Move, turns by the angles in degrees (X, then Y, then Z) and grows by Scale. After scaling, multiply the distance by the same Scale with a Modify node so it stays a true distance. Also: translate, rotate, position, orient, place, sdf',
  },
  {
    type: 'sdfRepeat',
    label: 'Repeat (SDF)',
    category: 'sdf',
    tslFunction: 'sdfRepeat',
    tslImportModule: '',
    inputs: [
      { id: 'p', label: 'Position', dataType: 'vec3' },
      // One vec3 socket per group, as on Transform. Spacing 0 on an axis still
      // leaves that axis alone and Limit 0 is still endless, per component.
      { id: 's', label: 'Spacing', dataType: 'vec3' },
      { id: 'l', label: 'Limit', dataType: 'vec3' },
    ],
    outputs: [{ id: 'out', label: 'Position', dataType: 'vec3' }],
    defaultValues: { s: 1, l: 0 },
    description: 'Tile the space so one shape appears on a grid: a copy every Spacing along each axis, a Spacing of 0 leaving that axis alone. A Limit caps the copies to that many on each side of the centre; 0 means endless. Also: tile, array, grid, lattice, instances, copies, sdf',
  },
  {
    type: 'sdfRepeatPolar',
    label: 'Repeat around (SDF)',
    category: 'sdf',
    tslFunction: 'sdfRepeatPolar',
    tslImportModule: '',
    inputs: [
      { id: 'p', label: 'Position', dataType: 'vec3' },
      { id: 'n', label: 'Count', dataType: 'float' },
    ],
    outputs: [{ id: 'out', label: 'Position', dataType: 'vec3' }],
    defaultValues: { n: 6 },
    description: 'Copy one shape Count times around the Y axis, evenly spaced like petals. Each copy sees the same slice of space, so a shape that is not symmetric shows a seam between slices. Also: radial, circular array, polar, petals, spokes, sdf',
  },
  {
    type: 'sdfMirror',
    label: 'Mirror (SDF)',
    category: 'sdf',
    tslFunction: 'sdfMirror',
    tslImportModule: '',
    inputs: [
      { id: 'p', label: 'Position', dataType: 'vec3' },
      // One vec3 socket of 0..1 fold weights. NB the unwired DEFAULT changed
      // with it, from (1,0,0) to (1,1,1): a scalar can only broadcast
      // uniformly, and unlike Plane there is no degenerate value to hang the
      // old default on — 0 is a meaningful weight (fold nothing), so it cannot
      // double as a sentinel. Mirroring all three axes was chosen over
      // mirroring none because a freshly dropped node that visibly does
      // nothing reads as broken.
      { id: 'm', label: 'Mirror', dataType: 'vec3' },
    ],
    outputs: [{ id: 'out', label: 'Position', dataType: 'vec3' }],
    defaultValues: { m: 1 },
    description: 'Reflect the space across the origin on each axis set to 1, so one shape built on the positive side appears on both — a value between 0 and 1 blends the fold. Also: symmetry, reflect, flip, fold, sdf',
  },
  {
    type: 'sdfModify',
    label: 'Modify (SDF)',
    category: 'sdf',
    tslFunction: 'sdRound',
    tslImportModule: '',
    inputs: [
      { id: 'd', label: 'Distance', dataType: 'float' },
      { id: 'amount', label: 'Amount', dataType: 'float' },
    ],
    outputs: [{ id: 'out', label: 'Distance', dataType: 'float' }],
    defaultValues: { amount: 0.05 },
    modes: {
      values: ['round', 'shell', 'scale'],
      default: 'round',
      labels: { round: 'Round (inflate)', shell: 'Shell (hollow)', scale: 'Scale distance' },
      symbols: { round: '\u25CB', shell: '\u25CE', scale: '\u00D7' },
    },
    description: 'Adjust a finished distance: inflate the shape by Amount so its edges soften, hollow it into a shell of that wall thickness, or multiply the distance by Amount after a scaled Transform. Choose the mode in the node settings. Also: inflate, hollow, onion, offset, thicken, sdf',
  },
  {
    type: 'sdfDeform',
    label: 'Deform (SDF)',
    category: 'sdf',
    tslFunction: 'sdfTwist',
    tslImportModule: '',
    inputs: [
      { id: 'p', label: 'Position', dataType: 'vec3' },
      { id: 'amount', label: 'Amount', dataType: 'float' },
      // One vec3 socket, as on Transform/Repeat. Used by the ELONGATE mode
      // only; twist and bend take `amount` alone (helperCallPorts decides which
      // arguments each variant is called with).
      { id: 'h', label: 'Stretch', dataType: 'vec3' },
    ],
    outputs: [{ id: 'out', label: 'Position', dataType: 'vec3' }],
    defaultValues: { amount: 1, h: 0 },
    modes: {
      values: ['twist', 'bend', 'elongate'],
      default: 'twist',
      labels: { twist: 'Twist (about Y)', bend: 'Bend (about Z)', elongate: 'Elongate' },
      symbols: { twist: '\u21BB', bend: '\u2312', elongate: '\u2194' },
    },
    description: 'Warp the space a shape is built in: twist it around the Y axis by Amount radians per unit of height, bend it around Z by Amount per unit of X, or elongate — stretch the middle of the shape by the Stretch amounts, keeping its ends. Deformed distances are only approximate, so lower the Step scale on the SDF Output if the surface shows holes. Choose the mode in the node settings. Also: warp, stretch, curve, spiral, sdf',
  },
  {
    type: 'sdfExtrude',
    label: 'Extrude (SDF)',
    category: 'sdf',
    tslFunction: 'sdfExtrude',
    tslImportModule: '',
    inputs: [
      { id: 'd', label: 'Distance 2D', dataType: 'float' },
      { id: 'p', label: 'Position', dataType: 'vec3' },
      { id: 'h', label: 'Half depth', dataType: 'float' },
    ],
    outputs: [{ id: 'out', label: 'Distance', dataType: 'float' }],
    defaultValues: { h: 0.2 },
    description: 'Turn a flat 2D shape into a solid: the shape built from the X and Y of the position is pushed along Z to the given Half depth on both sides. Also: prism, thickness, depth, 2d to 3d, sdf',
  },
  {
    type: 'sdfRevolve',
    label: 'Revolve (SDF)',
    category: 'sdf',
    tslFunction: 'sdfRevolve',
    tslImportModule: '',
    inputs: [
      { id: 'p', label: 'Position', dataType: 'vec3' },
      { id: 'o', label: 'Offset', dataType: 'float' },
    ],
    outputs: [{ id: 'out', label: 'Profile', dataType: 'vec2' }],
    defaultValues: { o: 0.5 },
    description: 'Spin a flat profile around the Y axis: feed the 2D position it gives to any 2D shape and that shape becomes a ring, a vase or a lathe piece, Offset pushing the profile out from the axis. Also: lathe, spin, revolution, vase, rotational, 2d to 3d, sdf',
  },
  {
    type: 'sdfMask',
    label: 'Shape mask (SDF)',
    category: 'sdf',
    tslFunction: 'sdfMask',
    tslImportModule: '',
    inputs: [
      { id: 'd', label: 'Distance', dataType: 'float' },
      { id: 'w', label: 'Edge width', dataType: 'float' },
    ],
    outputs: [{ id: 'out', label: 'Mask', dataType: 'float' }],
    defaultValues: { w: 0.02 },
    description: 'Turn a distance into a 0–1 coverage: 1 inside the shape, 0 outside, with a ramp of Edge width across the boundary. Feed it to a Mix to paint a shape onto a surface, or to Color by shape on a raymarched surface. Also: fill, inside, coverage, cutout, stencil, alpha, sdf',
  },

  {
    // THE raymarcher — surface and volume in one node. Wire Field and it
    // sphere-traces to a hit (gradient normal, shaded by the scene lights
    // through Color/Emissive); wire Density and it integrates a translucent
    // volume (front-to-back, Glow accumulated where Density is high); wire
    // both and the volume stops at the surface. The ray can BEND toward the
    // origin (Bend ÷ r², gravitational lensing) and is absorbed inside
    // Horizon; whatever is left is filled from Background, a chain over
    // `Ray Direction` evaluated with the ray's FINAL direction, so a sky
    // sampled by it is lensed. Window is the radius of the sphere the preview
    // renders through — set it large and the camera is INSIDE it, so the sky
    // fills the view; Field radius is where fine stepping starts, outside it
    // the ray jumps straight to that bubble. See the Raymarch Output convention.
    type: 'raymarchOutput',
    label: 'SDF Output',
    // OUTPUT, not sdf: it is a sink — the thing a graph ends at — and the
    // Distance fields family it grew up in is an OPTIONAL category that is off
    // by default, which left the only marching sink unreachable unless you had
    // already found the switch that reveals it.
    category: 'output',
    tslFunction: '',
    tslImportModule: '',
    inputs: [
      { id: 'field', label: 'Field', dataType: 'float' },
      { id: 'color', label: 'Color', dataType: 'color' },
      { id: 'emissive', label: 'Emissive', dataType: 'color' },
      { id: 'density', label: 'Density', dataType: 'float' },
      { id: 'glow', label: 'Glow', dataType: 'color' },
      { id: 'background', label: 'Background', dataType: 'color' },
      { id: 'steps', label: 'Steps', dataType: 'float' },
      { id: 'stepSize', label: 'Step size', dataType: 'float' },
      { id: 'epsilon', label: 'Epsilon', dataType: 'float' },
      { id: 'bend', label: 'Bend', dataType: 'float' },
      { id: 'horizon', label: 'Horizon', dataType: 'float' },
      { id: 'window', label: 'Window', dataType: 'float' },
      { id: 'fieldRadius', label: 'Field radius', dataType: 'float' },
      { id: 'lightX', label: 'Light X', dataType: 'float' },
      { id: 'lightY', label: 'Light Y', dataType: 'float' },
      { id: 'lightZ', label: 'Light Z', dataType: 'float' },
      { id: 'lightColor', label: 'Light colour', dataType: 'color' },
      { id: 'ambient', label: 'Ambient', dataType: 'color' },
      { id: 'ao', label: 'Occlusion', dataType: 'float' },
      { id: 'shadow', label: 'Shadow softness', dataType: 'float' },
      { id: 'stepScale', label: 'Step scale', dataType: 'float' },
    ],
    outputs: [],
    defaultValues: { steps: 64, stepSize: 0.03, epsilon: 0.002, bend: 0, horizon: 0, window: 1, fieldRadius: 1, lightX: 0.6, lightY: 0.8, lightZ: 0.5, ao: 0, shadow: 0, stepScale: 1 },
    description: 'Render a distance field as a solid, a density field as a translucent volume, or both, by marching rays through them. The preview mesh becomes a window onto the result; Bend pulls rays toward the origin like gravity, Horizon swallows them, Background fills what the ray never hit, and a large Window puts the camera inside the sky. Also: raymarch output, raymarch, ray marching, sphere tracing, volumetric, gas, fog, cloud, lensing, black hole, sdf',
  },
  {
    // THE Gaussian-splat sink. Its program is not a material: graphToCode
    // emits up to four Fns of `(p, pw, n, c)` — shade → vec4(rgb, opacity),
    // shape → vec4(move, cut), size → float, feather → float (size and
    // feather only when their chain depends on the splat) — returned as
    // `{ splat: { shade, shape, size, feather, invert } }`, and loader 0.8
    // calls them ONCE PER SPLAT inside the splat renderer's own vertex stage
    // (utils/sdfPartition.ts, SPLAT_SCOPES). `p` is the splat's centre, `n`
    // the direction toward the camera (a splat has no normal), `c` its own
    // colour. Cut is a SIGN test — above zero removes, so a distance field
    // wired to it keeps its inside — never a Discard: a removed splat's quad
    // collapses off screen and costs no raster.
    //
    // `values.color` (#rrggbb; absent = the splat's own colour),
    // `values.invert` and `values.lit` (only the literal `true` counts) live
    // in values ONLY, never in defaultValues — on a ShaderNode-rendered def
    // that map is the socket list, and an absent key must keep meaning
    // "untouched".
    //
    // LIT ("React to light", utils/splatLight.ts): the return gains
    // `lit: true`, so loader 0.8 passes each splat's own SURFACE NORMAL as `n`
    // (the thinnest axis of its covariance, facing the camera — Blender 5.3's
    // convention), and the shade Fn multiplies the colour by a world-space key
    // light from the five Light sockets, which come LAST so a drop-connect
    // still lands on Color. Their direction defaults are in defaultValues (the
    // Raymarch Output's); the two colours default to an emitted grey literal.
    //
    // Always offered on the Output tab (owner decision D2), not a companion
    // of the Distance-fields switch.
    type: 'splatOutput',
    label: 'Splat Output',
    category: 'output',
    tslFunction: '',
    tslImportModule: '',
    inputs: [
      { id: 'color', label: 'Color', dataType: 'color' },
      { id: 'opacity', label: 'Opacity', dataType: 'float' },
      { id: 'cut', label: 'Cut', dataType: 'float' },
      { id: 'feather', label: 'Feather', dataType: 'float' },
      { id: 'move', label: 'Move', dataType: 'vec3' },
      { id: 'size', label: 'Size', dataType: 'float' },
      { id: 'lightX', label: 'Light X', dataType: 'float' },
      { id: 'lightY', label: 'Light Y', dataType: 'float' },
      { id: 'lightZ', label: 'Light Z', dataType: 'float' },
      { id: 'lightColor', label: 'Light colour', dataType: 'color' },
      { id: 'ambient', label: 'Ambient', dataType: 'color' },
    ],
    outputs: [],
    defaultValues: { opacity: 1, feather: 0, size: 1, lightX: 0.6, lightY: 0.8, lightZ: 0.5 },
    description: 'Shade a dropped Gaussian splat model (.splat, .spz, .ply, .ksplat) one splat at a time: tint it, fade it, remove every splat where Cut is above zero (a distance field wired to Cut keeps its inside; Feather softens that edge and Invert keeps the outside instead), move splats by small smooth offsets, or scale them. Every socket is read once per splat, at its centre. Color multiplies the colour each splat was captured with (or replaces it, if set to); UV is projected onto the splats from the front, so patterns and pictures land on them as from a projector. A normal faces the camera unless React to light is on, which lights each splat by a key light, using its flattest axis as its surface normal. Also: gaussian splat, point cloud, 3dgs, cut, clip, tint, relight, lit, diffuse',
  },
  {
    // The direction a fragment's view ray travels, world space, unit length —
    // `normalize(positionWorld − cameraPosition)`. Inside the Raymarch Output's
    // Background chain it is the ray's FINAL direction after bending, which is
    // what makes an equirect image sampled by it a lensed sky. Emitted as a
    // module helper (engine/moduleHelpers.ts) so codeToGraph reads the call
    // back as this node rather than as four separate ones.
    type: 'rayDirection',
    label: 'Ray Direction',
    category: 'input',
    tslFunction: 'rayDirection',
    tslImportModule: '',
    inputs: [],
    outputs: [{ id: 'out', label: 'Direction', dataType: 'vec3' }],
    description: 'The direction this pixel\'s view ray travels, world space, unit length. Feed an Image node\'s Direction socket to sample a sky; inside the SDF Output\'s Background it is the bent ray, so the sky is lensed. Also: view ray, eye ray, look direction, sky',
  },

  // ===== NOISE =====
  // All noise nodes share the same `pos` (defaults to positionGeometry) +
  // `scale` (uniform multiplier applied to pos) parameter convention; the
  // graphToCode emitter handles them via `def.category === 'noise'`.
  {
    type: 'perlin',
    label: 'Perlin Noise',
    category: 'noise',
    tslFunction: 'mx_noise_float',
    tslImportModule: 'three/tsl',
    inputs: [],
    outputs: [{ id: 'out', label: 'Value', dataType: 'float' }],
    defaultValues: { pos: 'positionGeometry', scale: 1.0 },
    description: 'MaterialX Perlin-style noise (scalar). New nodes output 0…1; Node Settings switches to the raw signed range.',
  },
  {
    type: 'perlinVec3',
    label: 'Perlin Noise (vec3)',
    category: 'noise',
    tslFunction: 'mx_noise_vec3',
    tslImportModule: 'three/tsl',
    inputs: [],
    outputs: [{ id: 'out', label: 'Value', dataType: 'vec3' }],
    defaultValues: { pos: 'positionGeometry', scale: 1.0 },
    description: 'MaterialX Perlin-style noise (3-channel). New nodes output 0…1 per channel; Node Settings switches to the raw signed range.',
  },
  {
    type: 'fbm',
    label: 'fBm',
    category: 'noise',
    tslFunction: 'mx_fractal_noise_float',
    tslImportModule: 'three/tsl',
    inputs: [],
    outputs: [{ id: 'out', label: 'Value', dataType: 'float' }],
    defaultValues: { pos: 'positionGeometry', scale: 1.0 },
    description: 'Fractal Brownian motion (multi-octave Perlin). New nodes output approximately 0…1; Node Settings switches to the raw signed range.',
  },
  {
    type: 'fbmVec3',
    label: 'fBm (vec3)',
    category: 'noise',
    tslFunction: 'mx_fractal_noise_vec3',
    tslImportModule: 'three/tsl',
    inputs: [],
    outputs: [{ id: 'out', label: 'Value', dataType: 'vec3' }],
    defaultValues: { pos: 'positionGeometry', scale: 1.0 },
    description: 'Fractal Brownian motion (3-channel). New nodes output approximately 0…1 per channel; Node Settings switches to the raw signed range.',
  },
  {
    type: 'cellNoise',
    label: 'Cell Noise',
    category: 'noise',
    tslFunction: 'mx_cell_noise_float',
    tslImportModule: 'three/tsl',
    inputs: [],
    outputs: [{ id: 'out', label: 'Value', dataType: 'float' }],
    defaultValues: { pos: 'positionGeometry', scale: 1.0 },
    description: 'Flat per-cell random value (scalar, range [0, 1])',
  },
  {
    type: 'voronoi',
    label: 'Voronoi',
    category: 'noise',
    tslFunction: 'mx_worley_noise_float',
    tslImportModule: 'three/tsl',
    inputs: [],
    outputs: [{ id: 'out', label: 'Value', dataType: 'float' }],
    defaultValues: { pos: 'positionGeometry', scale: 1.0 },
    description: 'Worley/Voronoi cellular noise (F1 distance, scalar)',
  },
  {
    type: 'voronoiVec2',
    label: 'Voronoi (F1/F2)',
    category: 'noise',
    tslFunction: 'mx_worley_noise_vec2',
    tslImportModule: 'three/tsl',
    inputs: [],
    outputs: [{ id: 'out', label: 'F1/F2', dataType: 'vec2' }],
    defaultValues: { pos: 'positionGeometry', scale: 1.0 },
    description: 'Worley/Voronoi cellular noise (first two distances)',
  },
  {
    type: 'voronoiVec3',
    label: 'Voronoi (F1/F2/F3)',
    category: 'noise',
    tslFunction: 'mx_worley_noise_vec3',
    tslImportModule: 'three/tsl',
    inputs: [],
    outputs: [{ id: 'out', label: 'F1/F2/F3', dataType: 'vec3' }],
    defaultValues: { pos: 'positionGeometry', scale: 1.0 },
    description: 'Worley/Voronoi cellular noise (first three distances)',
  },

  // ===== COLOR CONVERSIONS (category: type) =====
  // Representation converters — they live in the Types category beside the
  // `color` constructor (the old standalone `color` category was retired).
  {
    type: 'hsl',
    label: 'HSL to RGB',
    category: 'type',
    tslFunction: 'hsl',
    tslImportModule: '',
    inputs: [
      { id: 'h', label: 'Hue', dataType: 'float' },
      { id: 's', label: 'Saturation', dataType: 'float' },
      { id: 'l', label: 'Lightness', dataType: 'float' },
    ],
    outputs: [{ id: 'out', label: 'Color', dataType: 'vec3' }],
    // The worst annihilator in the registry: unwired it emitted `hsl(0, 0, 0)`
    // = BLACK while its own card showed pure RED (the evaluator's [1, 0, 0]).
    // Saturation 0 and Lightness 0 each force black independently, so wiring a
    // ramp into Hue — literally what this node's description promises — still
    // rendered black at every hue. These are the evaluator's own numbers, so
    // card and shader now agree by construction.
    defaultValues: { h: 0, s: 1, l: 0.5 },
    description: 'Build an RGB color from Hue, Saturation and Lightness — easy rainbow ramps via Hue.',
  },
  {
    type: 'toHsl',
    label: 'RGB to HSL',
    category: 'type',
    tslFunction: 'toHsl',
    tslImportModule: '',
    inputs: [{ id: 'rgb', label: 'RGB', dataType: 'vec3' }],
    // The three components are addressable individually — the usual reason to
    // reach for this node is one of them (hue-shift, desaturate, read
    // lightness). They are SWIZZLES of one emitted call, never three calls:
    // `resolveEdgeRef` maps h/s/l → `.x/.y/.z` of the node's own var and
    // `resolveMemberExpr` maps them back, so the cost stays one conversion
    // (three separate calls measured ~2.5× the GLSL — three inlines the Fn).
    //
    // `out` STAYS outputs[0] and is deliberately not replaced. It is the
    // defensive default the whole codebase assumes (`?? 'out'`,
    // `outputs.find(id === 'out') ?? outputs[0]`, the designer's socket key,
    // drop-on-edge splice), and there is no migration path for a removed
    // handle: `applyProjectToStore` runs none of loadGraph's migrations, and
    // codeToGraph re-creates `'out'` on every Apply — so a shared `.js` would
    // keep a dead handle forever. React Flow renders such an edge as NOTHING
    // while keeping it in the store, i.e. it fails silently.
    //
    // float (not `any`) is load-bearing: it makes the Output-channel
    // scalar→vec3 widening fire, so h → Color emits `vec3(toHsl1.x)` instead
    // of splatting hue into alpha. The English labels are exact — `portLabel`
    // keys Latvian off them and lv.json already carries all three from the
    // sibling `hsl` node's inputs.
    outputs: [
      { id: 'out', label: 'HSL', dataType: 'vec3' },
      { id: 'h', label: 'Hue', dataType: 'float' },
      { id: 's', label: 'Saturation', dataType: 'float' },
      { id: 'l', label: 'Lightness', dataType: 'float' },
    ],
    description: 'Convert an RGB color into Hue/Saturation/Lightness components.',
  },
  // Blender's Brightness/Contrast, maths and defaults verbatim (Cycles
  // `svm_brightness_contrast`, kernel/svm/color_util.h): a = 1 + contrast,
  // b = brightness − contrast·0.5, out = max(a·color + b, 0) per channel.
  // Contrast pivots on mid-grey 0.5, and only the BOTTOM is clamped — a bright
  // input may leave 0…1, as it does in Blender. Not a three/tsl export, so it
  // ships a module-scope helper (engine/moduleHelpers.ts).
  //
  // `color` is vec3 and its unwired default is a BARE NUMBER the helper
  // broadcasts (`vec3(color)`), Blender's white; that same `vec3()` drops a
  // wired vec4's alpha, which is right here — alpha comes only from the
  // Output's opacity channel. Brightness 0 / Contrast 0 is the identity.
  {
    type: 'brightContrast',
    label: 'Brightness/Contrast',
    category: 'type',
    tslFunction: 'brightContrast',
    tslImportModule: '',
    inputs: [
      { id: 'color', label: 'Color', dataType: 'vec3' },
      { id: 'bright', label: 'Brightness', dataType: 'float' },
      { id: 'contrast', label: 'Contrast', dataType: 'float' },
    ],
    outputs: [{ id: 'out', label: 'Color', dataType: 'vec3' }],
    defaultValues: { color: 1, bright: 0, contrast: 0 },
    description:
      'Brighten or darken a color and push its contrast, exactly as in Blender: Brightness shifts every channel, Contrast stretches it around mid-grey 0.5, and anything below 0 is cut to 0. Also: bright contrast exposure lift levels adjust grade blender',
    // The formula, not the helper's TSL: the helper is the code panel's to
    // show, and this line is what a user tuning the two numbers needs.
    // brightContrast.test.ts pins every operation in it against the emitted
    // helper and the CPU evaluator.
    construction: 'out = max(color * (1 + contrast) + bright - contrast * 0.5, 0)',
  },
  // Blender's Color Ramp (ShaderNodeValToRGB; BKE_colorband_evaluate, all five interpolations, stops in LINEAR
  // light). ONE fsColorRamp call bakes the ramp into a 257-texel HalfFloat RGBA table at module load (cached by
  // content, so equal ramps share a texture) and returns the sample; Color/Alpha are its .rgb/.a. The ramp
  // rides in the call as a canonical string RE-FORMATTED from the parse (utils/colorRamp.ts), so it round-trips
  // through the code panel and stored text never reaches the module. Ramp data lives in values.stops /
  // values.interp — never defaultValues (on a ShaderNode that map is the row list); ABSENT = black→white Linear.
  {
    type: 'colorRamp',
    label: 'Color Ramp',
    category: 'type',
    tslFunction: 'fsColorRamp',
    tslImportModule: '',
    inputs: [{ id: 'fac', label: 'Factor', dataType: 'float' }],
    outputs: [
      { id: 'out', label: 'Color', dataType: 'vec3' },
      { id: 'alpha', label: 'Alpha', dataType: 'float' },
    ],
    defaultValues: { fac: 0.5 },
    description:
      'Turn a 0–1 factor into a colour and an alpha through a gradient of up to 32 stops, blended Linear, Constant, Ease, B-Spline or Cardinal in linear light — exactly as Blender bakes it. Outside the first and last stop the end colours hold. Also: colour ramp, color ramp, colorramp, gradient, stops, colour band, color band, colorband, valtorgb, lut, fac, blender',
    construction: 'Color, Alpha = the stops at Factor, blended in linear light (held at the first and last stop outside them), baked into a 257-texel table',
  },
  // Blender's RGB Curves (node_shader_curves.cc + curves_combined_rgb): the C curve bends all three channels, then R,
  // G and B bend their own, each continued past 0…1 along its end slope (Extrapolated, Blender's default) or held
  // (Horizontal), then Factor mixes back toward the input. Curves are Blender's auto-handle Béziers baked by
  // curvemap_make_table into ONE 257-texel HalfFloat RGBA table (r,g,b = R,G,B, a = C — Blender's band layout) at
  // module load by fsRgbCurves; identity curves (not Horizontal) emit no texture at all. Curves ride in the call as
  // canonical strings re-formatted from the parse (utils/rgbCurves.ts); values.curveC/R/G/B and values.extend,
  // ABSENT = identity / Extrapolated — never defaultValues. Color first: a splice lands on the FIRST free input.
  {
    type: 'rgbCurves',
    label: 'RGB Curves',
    category: 'type',
    tslFunction: 'fsRgbCurves',
    tslImportModule: '',
    inputs: [
      { id: 'color', label: 'Color', dataType: 'vec3' },
      { id: 'fac', label: 'Factor', dataType: 'float' },
    ],
    outputs: [{ id: 'out', label: 'Color', dataType: 'vec3' }],
    defaultValues: { color: 1, fac: 1 },
    description:
      'Reshape the tones of a colour with editable curves, exactly as in Blender: the C curve bends all three channels, then R, G and B each bend their own, and Factor blends the result back toward the input. Past 0–1 a curve continues along its end slope, or holds its end value. Also: rgb curves, tone curve, colour correction, color correction, grade, grading, highlights, shadows, levels, blender',
    construction: 'out = mix(color, R/G/B(C(color)) per channel, Factor); past 0…1 a curve continues along its end slope (Extrapolated) or holds its end value (Horizontal)',
  },

  // ===== DATA VISUALIZATION =====
  // Renders a 1-D data signal (wire a Data node column into `signal`) as
  // density-modulated stripes plus a sequential color ramp. The stripe density
  // is driven by a CPU-precomputed cumulative-phase texture (baked in
  // graphToCode from the upstream Data column), so the bars never tear; the
  // derivative-AA + moiré fade live in the emitted TSL. tslFunction is empty —
  // graphToCode emits this node specially (no `three/tsl` import by name).
  {
    type: 'stripes',
    label: 'Data Stripes',
    category: 'dataviz',
    tslFunction: '',
    tslImportModule: '',
    // The two ramp ends are REAL inputs, not just defaultValues keys, so they
    // can be wired: ShaderNode builds sockets from `def.inputs`, so a param
    // living only in defaultValues can be ticked "expose as input socket" and
    // still render nothing (the documented soundNode/imageNode trap). They KEEP
    // their defaultValues entries too, so an unexposed node still shows its
    // inline swatch and emits byte-identically.
    inputs: [
      { id: 'signal', label: 'Signal', dataType: 'float' },
      { id: 'lowColor', label: 'Low Color', dataType: 'color' },
      { id: 'highColor', label: 'High Color', dataType: 'color' },
    ],
    outputs: [{ id: 'out', label: 'Color', dataType: 'vec3' }],
    defaultValues: {
      baseFrequency: 80,
      density: 1.5,
      lowColor: '#1b2a4a',
      highColor: '#ffd24d',
    },
    description:
      'Visualize a Data node column as density-modulated stripes + color ramp. Wire a Data output into Signal.',
  },
  // Data Viz: distributes a single Data column along one axis (or radially) as a
  // continuous colour ramp with a full tone curve — scale/offset, low/high input
  // cutoffs, midpoint (gamma) and contrast. No stripes: colour alone reads the
  // value. tslFunction is empty — graphToCode emits it specially (bakes a
  // HalfFloat value texture from the upstream Data column). The tone controls +
  // radial options live in the right-click DataVizSettingsMenu, not inline.
  {
    type: 'dataviz',
    label: 'Data Viz',
    category: 'dataviz',
    tslFunction: '',
    tslImportModule: '',
    // Ramp ends are wireable, exactly as on Data Stripes — same two swatches,
    // same emission — see that node's comment for why they must be real inputs.
    inputs: [
      { id: 'signal', label: 'Signal', dataType: 'float' },
      { id: 'lowColor', label: 'Low Color', dataType: 'color' },
      { id: 'highColor', label: 'High Color', dataType: 'color' },
    ],
    // Two outputs: the colour ramp (vec3) and the raw tone-mapped scalar
    // (float, 0–1). Wire Value → the Output node's Displacement so height is
    // driven by the DATA, independent of the colour choice.
    outputs: [
      { id: 'out', label: 'Color', dataType: 'vec3' },
      { id: 'value', label: 'Value', dataType: 'float' },
    ],
    defaultValues: {
      lowColor: '#1b2a4a',
      highColor: '#ffd24d',
    },
    // The Also: tail keeps the node findable by its own socket's name and its
    // displacement use — the trimmed prose used to carry both words, and input
    // socket labels are never part of the search corpus.
    description:
      'Map a Data node column to a colour ramp along one axis (or radially), with scale, offset, cutoffs, midpoint and contrast. Also: signal, displacement, height.',
  },
  // Colormap: scalar → colour through a scientific lookup table (viridis and
  // friends). The map choice, reverse flag and discrete-level count live in
  // `values` + the ColormapSettingsMenu, NOT in defaultValues — a non-hex string
  // there is read as a tslRef PORT by both the generic settings menu and the
  // card's row builder. tslFunction is empty: graphToCode bakes a 256-texel LUT
  // and emits the fetch, like the other dataviz nodes (and, like them, this node
  // is one-way through codeToGraph).
  {
    type: 'colormap',
    label: 'Colormap',
    category: 'dataviz',
    tslFunction: '',
    tslImportModule: '',
    inputs: [{ id: 'value', label: 'Value', dataType: 'float' }],
    outputs: [{ id: 'out', label: 'Color', dataType: 'vec3' }],
    description:
      'Colour a 0–1 value through a perceptually uniform scientific colormap (viridis, cividis, batlow, cool-warm, isoluminant…). Also: colourmap colour map palette ramp lut heatmap viridis magma inferno plasma turbo.',
  },
  // Data Range: raw data units → 0–1, honestly. Wired straight from a Data
  // column it reads that column's statistics at code-gen (min/max, percentiles,
  // mean/σ) and bakes them as literals; anywhere else it falls back to the
  // manual domain. Emitted specially (a mode-dependent ALU chain), so no
  // tslFunction.
  //
  // NOT called `normalize` — the vector category already owns that type (unit
  // vector), and NODE_REGISTRY is keyed by type, so the duplicate silently
  // replaced it.
  {
    type: 'dataRange',
    label: 'Data Range',
    category: 'dataviz',
    tslFunction: '',
    tslImportModule: '',
    inputs: [{ id: 'value', label: 'Value', dataType: 'float' }],
    outputs: [{ id: 'out', label: '0…1', dataType: 'float' }],
    description:
      'Map and filter raw data values using formulas. Also: normalize normalise rescale remap domain scaling percentile logarithmic zscore.',
  },
  // Isolines: antialiased contour lines at regular value intervals. Same
  // continuous-phase + derivative-AA construction as Data Stripes (never take a
  // derivative of fract()), including the sub-pixel fade so dense contours grey
  // out instead of shimmering. Parameters ARE numeric defaultValues, so they get
  // inline widgets, the generic settings menu and opt-in exposed sockets.
  {
    type: 'isolines',
    label: 'Isolines',
    category: 'dataviz',
    tslFunction: '',
    tslImportModule: '',
    inputs: [{ id: 'value', label: 'Value', dataType: 'float' }],
    outputs: [{ id: 'out', label: 'Lines', dataType: 'float' }],
    defaultValues: {
      levels: 10,
      width: 1.5,
      offset: 0,
    },
    description:
      'Draw antialiased contour lines wherever a value crosses a regular interval — the way a reader gets exact numbers off a curved 3D surface. Also: isoline contour contours iso level lines topographic.',
  },

  // Wireframe: an antialiased lattice, in either of two modes.
  //
  // GRID (default) draws on the surface PARAMETER — patch-aligned lines on the
  // teapot's atlas, lat/long on a sphere. EDGES draws the model's real triangle
  // edges, which needs a per-corner barycentric attribute the loader injects on
  // request (`barycentric: true` in the emitted module) — there is no way to
  // recover triangle corners from an indexed mesh in either backend, so the
  // geometry has to carry them.
  //
  // Both modes run the SAME construction — continuous phase, derivative
  // half-width, sub-pixel average fade — which is what buys a line thickness
  // that stays constant in PIXELS. No derivative node exists in this registry,
  // so nothing a user can wire by hand reaches the same result.
  //
  // `density` is a real INPUT (so the card shows an editable, WIRED-able number
  // rather than the dead box an input with no default renders) and `width` is
  // settings-only. The mode is a plain `values.edges` flag, deliberately NOT
  // the registry `modes` mechanism: that one is for module-helper variants and
  // `sdfModes.test.ts` requires every moded def to round-trip byte-identically
  // through codeToGraph, which this hand-emitted node cannot do.
  {
    type: 'wireframe',
    label: 'Wireframe',
    category: 'dataviz',
    tslFunction: '',
    tslImportModule: '',
    inputs: [{ id: 'density', label: 'Density', dataType: 'float' }],
    outputs: [{ id: 'out', label: 'Lines', dataType: 'float' }],
    defaultValues: {
      density: 10,
      width: 1.5,
    },
    description:
      'Draw an antialiased lattice over a surface, or the model’s real triangle edges, at a line thickness that stays constant in pixels however far away or steeply angled the surface is. Also: wireframe mesh cage lattice topology quads edges skeleton.',
    // ONE line, and a literal fusion of the lines the emitter writes. Both modes
    // share it exactly — they differ only in what `d` is, which is why the
    // comment names both rather than the block carrying two variants.
    construction:
      'd.smoothstep(0.0, fw.mul(width).mul(0.5)).oneMinus()'
      + '   // grid: d = 0.5 - |fract(uv * density) - 0.5|,  edges: d = bary'
      + ',  fw = |dFdx(d)| + |dFdy(d)|',
  },

  // ===== OUTPUT =====
  {
    type: 'output',
    label: 'Output',
    category: 'output',
    tslFunction: 'output',
    tslImportModule: '',
    // Socket order IS the on-node arrangement (the Output node renders
    // def.inputs in order, sectioned by PIXEL_PORTS/VERTEX_PORTS), and the
    // ShaderSettingsMenu toggle list follows the same sequence — keep all
    // three aligned. `position` (Displacement) sits last because it renders
    // in its own Vertex Shader section.
    inputs: [
      { id: 'color', label: 'Color', dataType: 'color' },
      { id: 'emissive', label: 'Emissive', dataType: 'color' },
      { id: 'roughness', label: 'Roughness', dataType: 'float' },
      { id: 'metalness', label: 'Metalness', dataType: 'float' },
      { id: 'opacity', label: 'Opacity', dataType: 'float' },
      {
        id: 'discard',
        label: 'Discard',
        dataType: 'float',
        description:
          'Culls the pixel wherever this is non-zero — a truthiness test, not a 0/1 switch, so 0.2 discards too. Feed it a Greater Than / Less Than node for a clean threshold.',
      },
      { id: 'normal', label: 'Normal', dataType: 'vec3' },
      { id: 'env', label: 'Environment', dataType: 'color' },
      { id: 'position', label: 'Displacement', dataType: 'vec3' },
    ],
    outputs: [],
    description:
      'The material output — color, emissive, roughness, metalness, opacity, discard, normal, environment and displacement channels. Wire an Image node into Environment to light the material with an equirectangular environment map (image-based lighting: reflections follow Roughness/Metalness).',
  },
];

// Internal-only node for preserving unrecognized TSL functions during round-tripping.
// Not included in allDefinitions (hidden from content browser / search).
const unknownNodeDef: NodeDefinition = {
  type: 'unknown',
  label: 'Unknown',
  category: 'unknown',
  tslFunction: '',
  tslImportModule: '',
  inputs: [],
  outputs: [{ id: 'out', label: 'Output', dataType: 'any' }],
  description: 'Unknown/unsupported TSL function (preserved for round-tripping)',
};

// Created exclusively by dropping a CSV onto the canvas — never dragged blank
// from the palette (it would carry no data), so it's excluded from
// allDefinitions like `unknown`. Its real outputs are per-instance
// `dynamicOutputs` (one float per CSV column); the single placeholder here is
// what graphToCode/shape-inference fall back to. Each output samples its
// column's DataTexture at uv.x.
const dataNodeDef: NodeDefinition = {
  type: 'dataNode',
  label: 'Data',
  category: 'input',
  tslFunction: '',
  tslImportModule: '',
  inputs: [],
  outputs: [{ id: 'col0', label: 'Column', dataType: 'float' }],
  description: 'A dropped CSV dataset; one float output per column, sampled at uv.x.',
};

const allDefinitions: NodeDefinition[] = [...definitions];

export const NODE_REGISTRY = new Map<string, NodeDefinition>(
  [...allDefinitions, unknownNodeDef, dataNodeDef].map(d => [d.type, d])
);

/**
 * TSL call name → the def that parses it. Last writer wins, so any def sharing
 * a tslFunction with an earlier one must be excluded here:
 *  - `slider` shares `float` with the Float node.
 *  - `property_color` shares `uniform` with `property_float`. property_float
 *    OWNS the bare `uniform(N)` form; a colour uniform is `uniform(color(...))`
 *    and codeToGraph detects it from the ARGUMENT, not this map. Without the
 *    exclusion every existing `uniform(1.0)` parsed back as a colour node.
 */
export const TSL_FUNCTION_TO_DEF = new Map<string, NodeDefinition>(
  allDefinitions
    .filter((d) => d.tslFunction && d.type !== 'slider' && d.type !== 'property_color')
    .map((d) => [d.tslFunction, d]),
);

/** Positional operand-port id for a chainable node: 0→'a' … 25→'z', then 'arg26'+. */
export function chainPortId(i: number): string {
  return i < 26 ? String.fromCharCode(97 + i) : `arg${i}`;
}

/** Inverse of chainPortId; returns -1 for handles that aren't operand ports. */
export function chainPortIndex(handle: string): number {
  if (handle.length === 1 && handle >= 'a' && handle <= 'z') return handle.charCodeAt(0) - 97;
  const m = /^arg(\d+)$/.exec(handle);
  return m ? Number(m[1]) : -1;
}

/**
 * Hard cap on a chainable node's operand sockets. Generous for any real shader,
 * but bounds allocation/iteration against adversarial `.fastshader` input (a
 * hand-edited edge like `targetHandle: "arg99999999"` must not blow up the
 * operand list, the emitted call string, or the per-frame CPU fold).
 */
export const MAX_CHAIN_OPERANDS = 64;

/**
 * Does this node grow operand sockets as they're wired?
 *
 * True for the arithmetic folds (`chainable`) AND for `append`, which grows
 * sockets without folding. Use this for socket/layout questions; test
 * `chainable` directly for fold semantics (identity fallback, N−1 pricing).
 */
export function growsOperands(def: NodeDefinition | undefined): boolean {
  return !!def && (def.chainable === true || def.variadic === true);
}

/**
 * Effective input ports for a node instance. `chainable` (variadic arithmetic)
 * nodes grow past their two registry ports: as each trailing operand is wired,
 * one more socket is exposed below it. `connectedHandles` is the set of this
 * node's connected target-handle ids.
 *
 * With `includeTrailingEmpty` (default) one extra *empty* socket is exposed
 * below the last WIRED operand — the grow affordance used for rendering. A new
 * row therefore appears only when a socket gets an actual edge: typing a value
 * into the trailing box keeps its row but never spawns the next one. Pass
 * `false` for codegen/eval, which only want operands that carry a value (no
 * dangling empty socket). Non-chainable nodes always return their static ports.
 *
 * `valuedHandles` are keys that carry a stored inline value. An *extension*
 * operand (c, d, … — never the base a/b) that holds a value keeps its row and
 * is emitted, so imported code with literal operands like `add(x, 2, 3)`
 * round-trips instead of dropping the extras — but it earns no trailing slot
 * of its own. The count is clamped to MAX_CHAIN_OPERANDS.
 */
export function effectiveInputs(
  def: NodeDefinition,
  connectedHandles: Iterable<string>,
  includeTrailingEmpty = true,
  valuedHandles: Iterable<string> = [],
): PortDefinition[] {
  if (!growsOperands(def)) return def.inputs;
  let connectedMax = -1;
  for (const h of connectedHandles) {
    const i = chainPortIndex(h);
    if (i > connectedMax) connectedMax = i;
  }
  let valuedMax = -1;
  for (const h of valuedHandles) {
    const i = chainPortIndex(h);
    // Only extension operands count — a stored value on the base a/b ports
    // (edited inline) must not sprout another socket.
    if (i >= def.inputs.length && i > valuedMax) valuedMax = i;
  }
  // The trailing empty slot follows the last CONNECTED operand only; valued
  // operands keep their own row but never open a new one.
  const count = Math.min(
    def.maxOperands ?? MAX_CHAIN_OPERANDS,
    MAX_CHAIN_OPERANDS,
    Math.max(
      def.inputs.length,
      connectedMax + 1 + (includeTrailingEmpty ? 1 : 0),
      valuedMax + 1,
    ),
  );
  const ports: PortDefinition[] = [];
  for (let i = 0; i < count; i++) {
    ports.push(
      def.inputs[i] ??
        { id: chainPortId(i), label: chainPortId(i).toUpperCase(), dataType: 'any' },
    );
  }
  return ports;
}

/**
 * Human-facing description for tooltips: the registry text minus the trailing
 * "Also: …" list, which exists only to feed search with aliases.
 */
export function displayDescription(def: NodeDefinition): string | undefined {
  const text = def.description?.split(/\s*Also:/)[0].trim();
  return text || undefined;
}

/** No-match sentinel for `nodeMatchRank` — anything below this ranks as a hit. */
export const NO_MATCH = Number.POSITIVE_INFINITY;

/**
 * How well `def` matches a search query — LOWER IS BETTER, `NO_MATCH` for no
 * match at all.
 *
 * Both sides go through `foldSearchText` (lower-case, diacritics dropped), so
 * "krasa" is an exact-name hit on Color's Latvian label "Krāsa". The query is
 * folded HERE as well as by `searchNodes`: folding is idempotent, and a caller
 * that hands in a merely lower-cased "krāsa" must still match the folded names.
 *
 * A node's NAME must always outrank its prose. Without this, results came out
 * in raw registry order, so a node that merely *mentions* the query in its
 * description could sit above the node actually called that: searching
 * "multip" put Time (whose description mentions a speed multiplier) above
 * Multiply, and "color" put Property (color) above Color.
 *
 * The `Also:` tail of a description is a deliberate alias list (see
 * `displayDescription`, which strips it from the UI), so it ranks above prose
 * but below a real name.
 */
export function nodeMatchRank(def: NodeDefinition, query: string): number {
  const q = foldSearchText(query);
  const names = [foldSearchText(def.label), foldSearchText(def.type), foldSearchText(def.tslFunction)];
  // The Latvian label is a name too — a Latvian user typing it deserves the
  // same rank an English user gets for the English label.
  const lvLabel = foldSearchText(nodeLabelLV(def.type));
  if (lvLabel) names.push(lvLabel);

  if (names.some((n) => n === q)) return 0;
  if (names.some((n) => n.startsWith(q))) return 1;
  if (names.some((n) => n.includes(q))) return 2;

  const [prose = '', aliases = ''] = foldSearchText(def.description ?? '').split(/\s*also:/);
  if (aliases.includes(q)) return 3;
  if (prose.includes(q)) return 4;
  // Latvian description last, mirroring the English prose tier.
  if (foldSearchText(nodeSearchLV(def.type)).includes(q)) return 5;
  return NO_MATCH;
}

/**
 * Search + rank in one pass. Ties keep registry order (Array#sort is stable),
 * so equally-good matches stay in their curated sequence.
 *
 * Searches the EDITOR set, so a node hidden by `editorVisibility.json` cannot be
 * typed back into existence from the Add-node menu's search box — and, when the
 * caller passes the categories the user has switched OFF (`hidden`, from
 * `registry/optionalCategories.ts`), neither can a distance-field node: an add
 * surface passes that set on EVERY call (optionalCategories.test.ts greps for
 * it), while the ranking tests omit it and rank the whole editor set.
 */
export function searchNodes(query: string, hidden?: ReadonlySet<NodeCategory>): NodeDefinition[] {
  const defs = getEditorDefinitions(hidden);
  const q = foldSearchText(query.trim());
  if (!q) return defs;
  return defs
    .map((d) => ({ d, rank: nodeMatchRank(d, q) }))
    .filter((e) => e.rank !== NO_MATCH)
    .sort((a, b) => a.rank - b.rank)
    .map((e) => e.d);
}

/**
 * EVERY definition the app knows — including ones hidden from the editor.
 *
 * This is the documentation/tooling view: node-editor.html (which is where a
 * hidden node is switched back on), the Node Designer's designable set, and the
 * drift tests all need the complete list. Anything that offers the user a node
 * to ADD must call {@link getEditorDefinitions} instead.
 */
export function getAllDefinitions(): NodeDefinition[] {
  return allDefinitions;
}

/**
 * `getAllDefinitions()` minus whatever `editorVisibility.json` hides and, in a
 * study session, `STUDY_WITHHELD_NODE_TYPES` (the Galea node, by the owner's
 * decision of 2026-12-10; docs/dev/eval-mode.md). Computed ONCE, not per call:
 * the hidden set is fixed at module init (a source file, plus the eval arm
 * flag, which a redirector sets before the app boots), and every consumer
 * memoizes on this array's identity, so a fresh `filter()` per call would
 * quietly make those `useMemo`s recompute — and would give the accessor two
 * different identities within one render. `allDefinitions` itself is reused
 * when nothing is hidden.
 */
const offeredHidden: ReadonlySet<string> = isEvalMode()
  ? new Set([...HIDDEN_NODE_TYPES, ...STUDY_WITHHELD_NODE_TYPES])
  : HIDDEN_NODE_TYPES;
const editorDefinitions: NodeDefinition[] =
  offeredHidden.size === 0
    ? allDefinitions
    : allDefinitions.filter((d) => !offeredHidden.has(d.type));

/**
 * `getEditorDefinitions(hidden)` memo: one array per distinct hidden-category
 * set, keyed by the sorted member list. The identity rule above holds here
 * too — a consumer that memoizes on the returned array must see the SAME array
 * for the same set, even though it builds a fresh `Set` per render.
 */
const narrowedEditorDefinitions = new Map<string, NodeDefinition[]>();

/**
 * The definitions the editor offers as things to add (see `editorVisibility.ts`
 * for why hiding is an add-surface filter and never a registry one).
 *
 * With `hidden` — the optional categories the user has NOT switched on
 * (`registry/optionalCategories.ts`) — the same list minus every definition in
 * those categories AND minus their COMPANIONS (`withheldNodeTypes`: the
 * Raymarch Output and Ray Direction go with Distance fields although they
 * live in `output` and `input`). Without it, the file's answer alone; that is
 * what the ranking and findability tests read, so switching a category off
 * cannot redden them, and it is why an ADD SURFACE must always pass the set.
 */
export function getEditorDefinitions(hidden?: ReadonlySet<NodeCategory>): NodeDefinition[] {
  if (!hidden || hidden.size === 0) return editorDefinitions;
  const key = [...hidden].sort().join('|');
  let list = narrowedEditorDefinitions.get(key);
  if (!list) {
    const withheld = withheldNodeTypes(hidden);
    list = editorDefinitions.filter((d) => !hidden.has(d.category) && !withheld.has(d.type));
    narrowedEditorDefinitions.set(key, list);
  }
  return list;
}

/**
 * True when `category` had addable nodes and every one of them is now hidden —
 * i.e. a content-browser tab for it would open to "Nothing here yet.".
 *
 * The "had any" half is what keeps this off the ASSET tabs: Presets and Textures
 * render built-in graphs rather than registry defs, so "no visible defs" is
 * their normal state, not an emptied one. `output` is excluded because the
 * palette never offers it in the first place.
 */
export function categoryEmptiedByHiding(category: NodeCategory): boolean {
  if (editorDefinitions === allDefinitions) return false;
  const addable = (d: NodeDefinition) => d.category === category && d.type !== 'output';
  return allDefinitions.some(addable) && !editorDefinitions.some(addable);
}

/** Map a registry definition to its React Flow node type string. */
export type FlowNodeType = 'shader' | 'color' | 'preview' | 'mathPreview' | 'clock' | 'sound' | 'galea' | 'output' | 'raymarchOutput' | 'splatOutput';

export function getFlowNodeType(def: NodeDefinition): FlowNodeType {
  if (def.type === 'output') return 'output';
  // The raymarching output wears the Output node's chrome (RaymarchOutputNode.tsx),
  // not the generic rows — same header, sections, labelled rows, value cells.
  if (def.type === 'raymarchOutput') return 'raymarchOutput';
  // So does the Gaussian-splat sink (SplatOutputNode.tsx): a generic ShaderNode
  // would draw its Color and Move as number boxes and give it no preview socket.
  if (def.type === 'splatOutput') return 'splatOutput';
  if (def.type === 'time') return 'clock';
  // Places every socket itself (see SoundNode.tsx) — ShaderNode's row layout
  // cannot express its arrangement.
  if (def.type === 'soundNode') return 'sound';
  // So does the Galea node (GaleaNode.tsx): no inputs, a socket column whose
  // length follows the outputs the node has chosen to show.
  if (def.type === GALEA_NODE_TYPE) return 'galea';
  // Both swatch nodes render as ColorNode: the constant is a circle, the named
  // uniform a rounded rectangle (ColorNode branches on registryType). The
  // uniform's `name` goes INSIDE the swatch, the way the constant already
  // shows its varName — which is what made the standard card unnecessary.
  if (def.type === 'color' || def.type === 'property_color') return 'color';
  if (def.category === 'noise') return 'preview';
  if (def.type === 'sin' || def.type === 'cos') return 'mathPreview';
  return 'shader';
}
