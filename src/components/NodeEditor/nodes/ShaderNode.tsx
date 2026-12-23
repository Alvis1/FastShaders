import { memo, useCallback, useEffect, useMemo, type CSSProperties, type ReactNode } from 'react';
import { Position, useStore, type NodeProps } from '@xyflow/react';
import { useRemeasureNode } from './useRemeasureNode';
import type { AppEdge, ShaderFlowNode, PortDefinition, NodeCategory, NodeDefinition } from '@/types';
import { NODE_REGISTRY, effectiveInputs, growsOperands } from '@/registry/nodeRegistry';
import { appendGrowthExhausted } from '@/utils/appendCapacity';
import { useAppStore } from '@/store/useAppStore';
// After the store on purpose: the store's own chain (telemetry) already loads
// evalMode, so this import adds no new module-initialisation order.
import { useHistoryBracket } from '@/hooks/useHistoryBracket';
import { portLabel, t } from '@/i18n';
import { CAT_HEX } from '@/utils/colorUtils';
import { Points } from '@/components/Points/Points';
import { useCostChrome, useLiveNodeCost, useRemeasureOnScale } from './useCostChrome';
import { TypedHandle } from '../handles/TypedHandle';
import { DragNumberInput } from '../inputs/DragNumberInput';
import { NodeTitle } from './NodeTitle';
import { useHeaderTip } from './headerTip';
// Imported BEFORE './ShaderNode.css' so the bundler emits PaletteColorPicker.css
// first: `.shader-node__input-color` and `.palette-swatch` have equal
// specificity, and the on-node size must win. (The size override below is also
// written under `.shader-node__left` so it does not depend on that ordering.)
import { PaletteColorPicker } from '@/components/inputs/PaletteColorPicker';
import { NodeGlyph, hasNodeGlyph, usesOperatorLayout, nodeJustify, nodeScale, nodeBox, nodeSockets, outputSocketKey, nodeTextScale, nodeArtStyle } from './glyphs/NodeGlyph';
import { evaluateNodeOutput, evaluateEdgeSource, evaluateEdgeRange, getDrawnTargetEdges, getEdgeOutputShape, getTargetEdges, getTimeUpstreamSet, getFieldUpstreamSet } from '@/engine/cpuEvaluator';
import { intLiteral } from '@/engine/intPromotion';
import { edgeRangeText, rangeSpan } from '@/utils/edgeValueText';
import { LiveEdgeValue } from './LiveEdgeValue';
import { makeConnectionRevealSelector, REVEAL_TEMP_OPACITY } from './connectionReveal';
import { RevealSockets } from './RevealSockets';
import { edgePortOffset, edgePortRailHeight, usesEdgePorts } from './edgePorts';
import { effectiveNodeDef } from '@/utils/exposedPorts';
import { displayImageFileName, validImageDataUrl } from '@/utils/imageNode';
import { getColormap, colormapGradientCss } from '@/utils/colormaps';
import { ColorRampStrip } from './ColorRampArt';
import { CurvesArt } from './CurvesArt';
import { parseFormula, hasCustomFormula } from '@/utils/dataRangeFormula';
import { modeOf } from '@/engine/moduleHelpers';
import { unknownRefSlots } from '@/engine/unknownExpression';
import './ShaderNode.css';
import { NODE_BORDER_WIDTH } from './nodeFrame';
import { plainStr, valueNum, valueStr } from '@/utils/valueCoerce';

/** Channel count flowing out of one output SOCKET (1–4) — same formula
 *  TypedEdge uses: the larger of live evaluation length and static shape
 *  inference, both measured for the socket the edge leaves. Per-socket, not
 *  per-node: a node with an `out` port reports that port's width for every
 *  handle otherwise, so an RGB-to-HSL Lightness wire would draw a 3-line
 *  ribbon. */
export function channelCount(
  nodeId: string,
  sourceHandle: string | null | undefined,
  nodes: Parameters<typeof evaluateNodeOutput>[1],
  edges: Parameters<typeof evaluateNodeOutput>[2],
): number {
  const edge = { source: nodeId, sourceHandle };
  const out = evaluateEdgeSource(edge, nodes, edges, 0);
  const evalLen = out?.length ?? 0;
  const shapeLen = getEdgeOutputShape(edge, nodes, edges);
  return Math.min(Math.max(evalLen, shapeLen, 1), 4);
}

/** Node-body stack: px down per extra output channel layer. */
const STACK_STEP_Y = 3;

/** How a label is formatted. `compact` is for a FIXED-width value cell — the
 *  Output, Splat Output and SDF Output rows — whose ~4 characters cannot hold
 *  decimals (utils/edgeValueText `edgeRangeText`). */
export interface EdgeLabelOptions {
  compact?: boolean;
}

/** What a connected input's label shows at rest, and how LiveEdgeValue ticks
 *  it. Every flag rides the cheap-string change keys (`edgeLabelFlags`). */
export interface EdgeValueLabel {
  /** The resting text, evaluated at t = 0. */
  text: string;
  /** A POINT value — the blue "live value" colour. Never set on an interval,
   *  ticking or not. */
  live: boolean;
  /** Time is upstream: the label re-evaluates on the shared app clock. */
  animated: boolean;
  /** The source is fed by a sampled FIELD: the label — and every tick —
   *  prints the interval (`liveEdgeRangeText`), never a probe point. */
  range: boolean;
  /** Formatted for a fixed-width cell; the ticks keep the same format. */
  compact: boolean;
}

/**
 * Label for the value(s) arriving on a connected input edge.
 * - one channel → the number
 * - many channels → `min…max` range
 * - a sampled FIELD upstream, or an unevaluable one (texture etc.) → the
 *   inferred `min…max` interval
 * - nothing derivable (camera/world-space chains) → `…`
 * Returns the text plus the flags `EdgeValueLabel` documents: whether it is a
 * point value (`live`), whether it should ANIMATE (render it through
 * LiveEdgeValue, which re-evaluates on the shared app clock — a time-driven
 * chain's probe at t=0 is a frozen arbitrary sample, sin(0) = 0 read as a dead
 * wire), and whether those ticks are an interval (`range`).
 * (Formatting rules live in utils/edgeValueText — single values keep
 * decimals, true ranges always print two ends rounded outward, whole numbers
 * only in a `compact` cell; precise figures are the EdgeInfoCard's job.)
 */
export function edgeValueLabel(
  sourceId: string,
  nodes: Parameters<typeof evaluateNodeOutput>[1],
  edges: Parameters<typeof evaluateNodeOutput>[2],
  /** The socket the edge LEAVES. A multi-output node (RGB to HSL's h/s/l,
   *  Split's x/y/z/w) evaluates to its whole vector, so without this the
   *  label prints channel 0 for every socket — a Saturation wire would show
   *  Hue in live blue. */
  sourceHandle?: string | null,
  opts: EdgeLabelOptions = {},
): EdgeValueLabel {
  const compact = opts.compact === true;
  // A FIELD's "live" value is one arbitrary probe point — cpuEvaluator samples
  // a fixed UV, and an unwired noise node lands on an integer lattice where
  // Perlin is exactly 0, which on a card reads as a dead wire. The interval is
  // both the honest answer for a field and the only on-canvas tell of a noise
  // node's range mode (`-1…1` vs `0…1`). A field fed by Time still TICKS —
  // UV + Time is [t, t + 1], not "0…1" forever, and UV × sin(Time) breathes —
  // but what ticks is its INTERVAL (`range` → liveEdgeRangeText), never a
  // probe point: a ticking probe would still be one arbitrary sample.
  //
  // It asks about the whole upstream CHAIN, not just the source node's own
  // category — the probe point survives every operator below it, so a `mul`
  // fed by a `0…1` gradient and a `-1…1` noise reported a flat `0` between two
  // inputs that each read as a range. It is decided BEFORE any per-socket
  // projection: the interval is the honest answer for every one of a field's
  // sockets.
  const range = getFieldUpstreamSet(nodes, edges).has(sourceId);
  // Time-driven (on the UNWRAPPED graph, so a Time feeder inside a collapsed
  // frame still counts — the MathPreviewNode xKey pairing) → the label ticks,
  // a field or not. Via the ctx-memoized SET, never the per-node
  // `hasTimeUpstream`: this runs inside `edgeKey` below, i.e. once per
  // connected edge per card per store notify, and the per-node form rebuilt
  // two whole-graph Maps every time.
  const animated = getTimeUpstreamSet(nodes, edges).has(sourceId);
  const edge = { source: sourceId, sourceHandle };
  const out = range ? null : evaluateEdgeSource(edge, nodes, edges, 0);
  if (out && out.length >= 1 && out.every((v) => Number.isFinite(v))) {
    return { text: edgeRangeText(Math.min(...out), Math.max(...out), compact), live: true, animated, range, compact };
  }
  // The range is PROJECTED, never re-derived — the signed-noise convention
  // depends on the interval the evaluator produced. An inverted or non-finite
  // channel leaves nothing honest to print (`rangeSpan`).
  const span = rangeSpan(evaluateEdgeRange(edge, nodes, edges, 0));
  if (span) {
    return { text: edgeRangeText(span[0], span[1], compact), live: false, animated, range, compact };
  }
  // Connected, but neither eval nor range inference knows the value — show an
  // ellipsis so the socket still reads as carrying *something*. Still animated
  // when time-driven: the tick evaluates at REAL times, where the chain may
  // produce a perfectly good number — a POINT, so blue, unless the source is a
  // field (whose ticks are intervals, never blue).
  return { text: '…', live: animated && !range, animated, range, compact };
}

/**
 * A label's flags as a fixed-width digit string — the part of every
 * cheap-string change key that folds a label (ShaderNode's `edgeKey`,
 * `wiredLabelsKey`, ClockNode's `speedEdgeKey`). ONE spelling, so a key cannot
 * half-learn a new flag: an edit can flip a wire between point and interval
 * mode (`range`) while `text`, `live` and `animated` all stay the same, and a
 * key without it would leave LiveEdgeValue ticking the wrong path forever.
 */
export function edgeLabelFlags(l: EdgeValueLabel): string {
  return `${l.live ? 1 : 0}${l.animated ? 1 : 0}${l.range ? 1 : 0}${l.compact ? 1 : 0}`;
}

/** One connected input's label plus the socket the wire LEFT — the pair
 *  LiveEdgeValue needs to keep re-evaluating the same channel its first
 *  render showed. */
export type WiredLabel = EdgeValueLabel & {
  sourceId: string;
  sourceHandle: string | null;
};

/**
 * The change key behind `useWiredLabels`: one slice per wired input, from the
 * target handle, the SOURCE node, the socket the wire left, the label text and
 * its flags. Pure, so the suite can pin what it folds (the hook itself needs a
 * React render, which the `node` env has none of).
 *
 * The source is folded because re-wiring an input from one node to ANOTHER
 * whose t = 0 text happens to match (two `0`s, two `0…1` fields) leaves
 * handle, socket, text and flags identical — Object.is bailed and the label
 * kept ticking the OLD source forever.
 */
export function wiredLabelsKey(
  targetEdges: readonly Pick<AppEdge, 'source' | 'sourceHandle' | 'targetHandle'>[],
  nodes: Parameters<typeof evaluateNodeOutput>[1],
  edges: Parameters<typeof evaluateNodeOutput>[2],
  opts: EdgeLabelOptions = {},
): string {
  let key = '';
  for (const e of targetEdges) {
    if (typeof e.targetHandle !== 'string') continue;
    const l = edgeValueLabel(e.source, nodes, edges, e.sourceHandle, opts);
    key += `${e.targetHandle}\u0000${e.source}\u0000${e.sourceHandle ?? ''}\u0000${l.text}\u0000${edgeLabelFlags(l)}\u0001`;
  }
  return key;
}

/**
 * "What is arriving on each wired input of node `id`", keyed by targetHandle.
 *
 * The two-step store subscription every FIXED-LAYOUT node needs, in ONE place.
 * SoundNode, OutputNode and RaymarchOutputNode each carried a
 * byte-identical copy of it, and four copies are exactly the shape the drift
 * rule warns about: a cheap-string key that folds the SOURCE but not the
 * SOCKET leaves source/target/targetHandle identical when a wire is moved
 * between two outputs of the same node (RGB to HSL's h/s/l, Split's x/y/z/w),
 * so Object.is bails and the surface shows the old channel forever. One
 * implementation cannot half-learn a new key component; four can.
 *
 * Step 1 subscribes to a cheap primitive STRING: a position-only graph notify
 * folds to an identical key and zustand's Object.is bails before any
 * re-render (returning the Map directly would mint a fresh identity on every
 * notify, i.e. a re-render per pointermove of any drag anywhere). Step 2
 * rebuilds the Map from getState(), only when that key actually changed.
 *
 * Both steps walk `getTargetEdges`, NOT raw `s.edges`: it returns UNWRAPPED
 * edges, so a feeder inside a COLLAPSED group reports its real producer. The
 * raw boundary edge's source is the GROUP id, which has no registry def, so
 * `edgeValueLabel` would degrade every affected row to a grey ellipsis the
 * moment the group collapses.
 *
 * The separators are unicode ESCAPES, never raw control bytes: a raw NUL
 * makes the whole FILE binary to grep/rg/sed, so repo-wide searches skip it
 * silently (sourceControlBytes.test.ts). A plain space would not do either —
 * an edge label can itself be a range like `0 … 1`.
 *
 * The key (`wiredLabelsKey`) folds the SOURCE as well as the socket — a
 * re-wire to another node with the same t = 0 text must restart the tick on
 * the new source. ShaderNode's own `edgeKey` stays separate all the same: it
 * additionally folds the channel COUNT (it drives the multi-channel card
 * stack), so it is a different key, not a copy of this one.
 *
 * `opts.compact` is constant per call site — the Output, Splat Output and SDF
 * Output pass it for their fixed-width value cells.
 */
export function useWiredLabels(id: string, opts: EdgeLabelOptions = {}): Map<string, WiredLabel> {
  const compact = opts.compact === true;
  const edgeKey = useAppStore((s) =>
    wiredLabelsKey(getTargetEdges(s.nodes, s.edges, id), s.nodes, s.edges, { compact }),
  );
  return useMemo(() => {
    const { nodes, edges } = useAppStore.getState();
    const m = new Map<string, WiredLabel>();
    for (const e of getTargetEdges(nodes, edges, id)) {
      // A socket shows its FIRST wire — the one codegen and the evaluator read.
      if (typeof e.targetHandle !== 'string' || m.has(e.targetHandle)) continue;
      m.set(e.targetHandle, {
        ...edgeValueLabel(e.source, nodes, edges, e.sourceHandle, { compact }),
        sourceId: e.source,
        sourceHandle: e.sourceHandle ?? null,
      });
    }
    return m;
    // edgeKey is the change signal; nodes/edges are read imperatively above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, edgeKey, compact]);
}

export interface PortRow {
  input: PortDefinition | null;
  output: PortDefinition | null;
  settingKey: string | null;
  settingType: 'number' | 'color' | 'vec3' | 'vec2' | null;
  /** For vec3/vec2 rows, the base key (without _x/_y/_z suffix) */
  vecBaseKey?: string;
}

/**
 * Build the visual row layout for a ShaderNode.
 *
 * Rows pair up input ports (left side) with output ports (right side).
 * Inline settings (numbers, colors) are attached to their port row.
 *
 * Special handling:
 * - Keys ending in `_x/_y/_z` are grouped into compact vec3 rows
 * - Keys ending in `_x/_y` (no `_z`) are grouped into vec2 rows
 * - Non-port settings (vec3/vec2/color not backed by an input port) are
 *   appended as extra rows after the input port rows
 * - Property nodes hide the `name` key (shown in the header instead)
 */
/**
 * The node types whose OUTPUT sockets are labelled ON THE CARD — the recorded
 * exceptions to NODE_DESIGN_REQUIREMENTS #8 ("output sockets show no
 * text/label").
 *
 * It is EMPTY, and that is the contract, not an oversight. One exception
 * survives and it is not expressible here:
 *  - 8a, the Data node: each column carries its CSV header. It has no entry
 *    here because it is recognised by its per-instance `dynamicOutputs`, and
 *    its labels are USER DATA — printed verbatim, never translated. They are
 *    the only thing telling N identical float sockets apart, so they stay.
 *  - 8b, the Image node: held this set from 2026-09-11 to 2026-09-19. Its
 *    Color / R / G / B / Alpha sockets now ride the card's border with no text
 *    (nodes/edgePorts.ts) and name themselves the way every other node's
 *    sockets do — hover, a touch tap, or the double-click label pin. Removing
 *    the text RESTORED rule #8 rather than bending it, so do not re-add it
 *    here: the request was explicitly to take the names off the card
 *    ("leave that for the double click tooltip").
 *
 * Kept as an empty set rather than deleted because it is the NEGATIVE guard:
 * `imageEdgePorts.test.ts` fails the moment any type joins it, which is the
 * one cheap way to notice a third node quietly growing on-card port text.
 * (That file replaced `imageOutputRows.test.ts`, which pinned the labels.)
 */
export const LABELLED_OUTPUT_TYPES: ReadonlySet<string> = new Set<string>();

/**
 * The label a row prints beside its OUTPUT socket, or null — THE predicate
 * ShaderNode and the NodeVisual replica both call, so the rule holds by
 * construction on every surface: null for every node #8 does not list.
 * `dynamicOutputs` is the Data node's CSV header (verbatim); a type in
 * {@link LABELLED_OUTPUT_TYPES} gets its registry label translated.
 */
export function outputRowLabel(
  type: string | undefined,
  output: PortDefinition,
  dynamicOutputs: boolean,
  language: Parameters<typeof portLabel>[1],
): string | null {
  if (dynamicOutputs) return output.label;
  if (type && LABELLED_OUTPUT_TYPES.has(type)) return portLabel(output.label, language);
  return null;
}

/**
 * The empty slot's hover text. It names the settings menu's Texture row
 * (menus/TexturePicker.tsx) because that is the ONE control that fills THIS
 * node — dropping a file on the canvas makes a NEW node, so the hint does not
 * suggest it. The row's label is the same `'Texture'` key, so the two read as
 * one thing in either language (imagePicker.test.ts pins that).
 * A study session shows the same hint (since 2026-11-10 it has the picker too).
 */
export const IMAGE_EMPTY_HINT = 'No image yet. Right-click the node and choose one under “Texture”.';
/** The plain statement, for a surface with no settings menu to name. */
export const IMAGE_EMPTY_HINT_PLAIN = 'No image in this node.';

/**
 * THE one element drawn where an Image node's thumbnail goes when it has no
 * valid payload: a node added empty from the palette, one whose payload a
 * restore path stripped, and every NodeVisual surface (a replica never carries
 * a payload). Inert — the hint is its `title`, not a control: a `<button>` on
 * the card would become a keyboard tab stop on every tile (the Sound-picker
 * lesson). NOT pointer-events: none, or that title is dead (TooltipLayer finds
 * its host through elementFromPoint).
 *
 * `hint` overrides the text for a surface that has no settings menu to name:
 * NodeVisual passes IMAGE_EMPTY_HINT_PLAIN, because the Node Designer stage
 * draws the replica hit-testable and a right-click there opens only the
 * browser's own menu.
 */
export function ImageThumbEmpty({
  language,
  hint = IMAGE_EMPTY_HINT,
}: {
  language: Parameters<typeof t>[1];
  hint?: string;
}) {
  return (
    <div className="shader-node__image-empty" title={t(hint, language)}>
      {t('No image', language)}
    </div>
  );
}

/**
 * The Image node's file name and picture, INSIDE the port region — the
 * sockets are centred on this region, so the thing they belong to has to be in
 * it. (On every other node the region holds the rows, which is the same
 * relationship.) ONE renderer for the canvas node (ShaderNode) and every
 * replica (NodeVisual — the intro window's stage passes a real payload; a tile
 * carries none and gets the empty slot).
 *
 * The filename's EXTENSION is the stored payload's, not the dropped file's: a
 * re-encode routinely leaves a `.png` name on WebP or JPEG bytes and the card
 * must not assert a format the node doesn't hold. The title keeps the name as
 * dropped.
 */
export function ImageCardPicture({
  values,
  language,
  onLoad,
  emptyHint,
}: {
  values: Record<string, unknown> | undefined;
  language: Parameters<typeof t>[1];
  /** The canvas re-measures its sockets once the picture has its height. */
  onLoad?: () => void;
  emptyHint?: string;
}) {
  // Validated URL only: the payload is adversarial (utils/imageNode.ts).
  const url = useMemo(() => validImageDataUrl(values?.imageB64), [values?.imageB64]);
  /** Does the card draw the picture mirrored? See the thumbnail. */
  const flipThumbX = valueNum(values?.flipX ?? 0) >= 0.5;
  const flipThumbY = valueNum(values?.flipY ?? 0) >= 0.5;
  // Nearest filtering is shown too: the browser would otherwise smooth a small
  // stored image (an 8 px rung) into a blur the shader never draws.
  const nearestThumb = values?.filter === 'nearest';
  return (
    <>
      {/* `plainStr`, not `String()`: a tampered `{"fileName":{"toString":1}}`
          out of a shared `.fastshader` throws on coercion, in a render body,
          which takes the whole app down (utils/valueCoerce.ts). */}
      {plainStr(values?.fileName) ? (
        <div className="shader-node__file-name" title={plainStr(values?.fileName)}>
          {displayImageFileName(values?.fileName, values?.imageB64)}
        </div>
      ) : null}
      {/* Sized by CSS, no shadow/hover of its own, so it never fights the
          socket-static or stack-shadow rules. */}
      {url ? (
        <img
          className="shader-node__image-thumb"
          src={url}
          alt=""
          draggable={false}
          // The belt to imageGeomKey's braces: the sockets are centred on
          // this region, so the picture settling at its real height moves
          // every one of them. The key covers the cases we can predict
          // from the stored values; this covers the decode itself.
          onLoad={onLoad}
          // Drop-time power-of-two snapping changes the stored pixel aspect
          // (1920×1080 → 2048×1024). That is invisible on the mesh — uv()
          // maps any texture across [0,1] — so the CARD must not be the one
          // place that shows a stretched picture. When the pre-snap
          // dimensions are recorded, the thumbnail is drawn at THEM.
          style={{
            ...(valueNum(values?.srcWidth) > 0 && valueNum(values?.srcHeight) > 0
              ? { aspectRatio: `${valueNum(values?.srcWidth)} / ${valueNum(values?.srcHeight)}`, objectFit: 'fill' as const }
              : null),
            // Flip X / Flip Y are shown, not just stored — a checkbox in a
            // menu you have to close to see the result of is a guess. The
            // rule is graphToCode's (`readImagePlacement`: `mirrorX: flipX`):
            // both unchecked samples the picture as stored, and each ticked
            // box mirrors it on that axis, on the card and on the mesh
            // alike. `transform` is safe on this element — the card's own
            // hover lift is a `scale:` on `.node-base`, not on the image.
            ...(flipThumbX || flipThumbY
              ? { transform: `scale(${flipThumbX ? -1 : 1}, ${flipThumbY ? -1 : 1})` }
              : null),
            ...(nearestThumb ? { imageRendering: 'pixelated' as const } : null),
          }}
        />
      ) : (
        /* No valid payload (added empty, or stripped on restore): the ONE
           empty slot, the same element every NodeVisual surface draws. */
        <ImageThumbEmpty language={language} hint={emptyHint} />
      )}
    </>
  );
}

/**
 * The rows of the ROWS layout that still DRAW something.
 *
 * A designer socket override detaches a socket — and the value that follows it —
 * from its row, placing it against the region's centre instead. So a row whose
 * input is moved renders an empty left half, and a row carrying the moved `out`
 * renders an empty right half. When BOTH are empty the row is a bare 14px
 * strip, and because `.shader-node__region` carries the authored height EXACTLY,
 * that strip has nowhere to go but past the card's own bottom border.
 *
 * MEASURED across the registry: 26 node types hung 5–39px of empty row outside
 * their frame, on the canvas AND on every asset tile (`cameraNear` worst at
 * 39px). It is pre-existing — 0.3.24 renders identically — and it happens with
 * nothing connected at all, so the multi-channel case that makes it obvious is
 * not the cause: the offset stack layers merely give the spill something to
 * show up against.
 *
 * Filtering here rather than growing the region is what keeps every authored
 * design intact — the region's height is untouched, so the 25 affected types
 * whose sockets are placed against its centre do not move a pixel.
 *
 * Shared so ShaderNode and its NodeVisual replica cannot drift; the two
 * predicates mirror the JSX in both, and `rowPorts.test.ts` pins them.
 */
export function visiblePortRows(
  rows: readonly PortRow[],
  sockets: Record<string, number | undefined>,
  outputs: readonly PortDefinition[],
): PortRow[] {
  return rows.filter(
    (row) =>
      (!!row.input && sockets[row.input.id] == null) ||
      (!!row.output && sockets[outputSocketKey(outputs, row.output)] == null),
  );
}

/**
 * Does a row's number box hold a WHOLE number — step by 1, commit
 * `Math.round`? An int-typed input port, or a portless value row (buildRows'
 * settings branch) on a node whose one output is an int: the Int node's own
 * value. three rounds an int constant anyway (`int(2.4)` is used as 2 in a
 * vector context), so a box stepping by 0.1 stored fractions the shader never
 * ran. Only what a NEW edit stores changes; emission reads the stored value as
 * it always did. Shared with the NodeVisual replica, like `visiblePortRows`.
 */
export function rowHoldsInt(
  def: { outputs: readonly PortDefinition[] },
  row: Pick<PortRow, 'input'>,
): boolean {
  if (row.input) return row.input.dataType === 'int';
  return def.outputs.length === 1 && def.outputs[0].dataType === 'int';
}

/**
 * ONE input port's value cell — the small box that sits beside a socket and
 * shows either what is ARRIVING on the wire or what the port is SET to.
 *
 * Three branches, in this order, and the order is the whole point:
 *
 *   1. CONNECTED → the edge's value. The stored number is dead once a wire
 *      overrides it, so offering an editable box there would be a lie.
 *   2. a `color` port → the swatch. A number box printed NaN for a hex and
 *      scrubbed a colour as a float.
 *   3. anything else → the number box.
 *
 * Rule 2 lives HERE rather than at the call sites because it has been
 * forgotten twice: the operator branch and the rows layout's detached-socket
 * loop each drew Data Stripes / Data Viz's exposed ramp ends as number boxes,
 * on the canvas, beside asset tiles that got it right (measured 2026-09-03).
 * Four loops carried a copy of the branch — two here and two in the NodeVisual
 * replica, which imports this the way it already imports `visiblePortRows`, so
 * the canvas and every preview surface cannot disagree about what a port shows.
 *
 * `edge` and `swatch` stay the CALLER's elements, because the two surfaces
 * genuinely differ there: the live node animates the arriving value
 * (LiveEdgeValue) and opens the real history-bracketing colour picker, while
 * the replica paints a static preview state and — off the Node Designer's
 * stage — an inert span. Only the number box is identical, so only it is
 * rendered here — `inert` on a replica off that stage, as its colour swatch is
 * (the card's pointer-events: none stops the pointer, never the keyboard).
 *
 * Renders NOTHING when there is nothing to show (connected, no derivable
 * label), so a wired port never leaves an empty positioned strip behind —
 * and nothing for an UNCONNECTED `hideValue` port, whose socket alone says
 * "wire me" (Blender's hide_value; NODE_DESIGN_REQUIREMENTS #12).
 */
export function PortValueCell({
  justify,
  top,
  dataType,
  connected,
  edge,
  swatch,
  value,
  onNumber,
  hideValue,
  inert = false,
}: {
  /** Designer justification — the `--center`/`--left`/`--right` class suffix. */
  justify: string;
  /** Offset down the body: a px string, a `calc()`, or a plain number. */
  top: string | number;
  dataType: PortDefinition['dataType'];
  connected: boolean;
  /** Shown while connected; null when no value can be derived. */
  edge: ReactNode;
  /** Shown for an UNWIRED `color` port. */
  swatch: ReactNode;
  /** The unwired number, already resolved stored → registry default. */
  value: number;
  /** Commit for the number box — the int rounding happens here, once. */
  onNumber: (v: number) => void;
  /** The port's `hideValue` flag: unconnected, the cell shows nothing. */
  hideValue?: boolean;
  /** A replica's number box (DragNumberInput's `inert`): drawn, takes nothing. */
  inert?: boolean;
}) {
  if (!connected && hideValue) return null;
  const isInt = dataType === 'int';
  const content = connected
    ? edge
    : dataType === 'color'
      ? swatch
      : (
        <DragNumberInput
          compact
          inert={inert}
          step={isInt ? 1 : undefined}
          value={value}
          onChange={(v) => onNumber(isInt ? intLiteral(v) : v)}
        />
      );
  if (!content) return null;
  return (
    <div className={`shader-node__op-val shader-node__op-val--${justify}`} style={{ top }}>
      {content}
    </div>
  );
}

export function buildRows(
  def: { type?: string; inputs: PortDefinition[]; outputs: PortDefinition[]; defaultValues?: Record<string, string | number> },
  outputsOverride?: PortDefinition[],
): PortRow[] {
  const rows: PortRow[] = [];
  // Data nodes carry a per-instance output list (one per CSV column); every
  // other node uses its registry-defined outputs.
  const outs = outputsOverride ?? def.outputs;
  const allDefaults = def.defaultValues ?? {};
  const defaults = def.type === 'property_float' || def.type === 'property_color'
    ? Object.fromEntries(Object.entries(allDefaults).filter(([k]) => k !== 'name'))
    : def.type === 'slider'
      ? Object.fromEntries(Object.entries(allDefaults).filter(([k]) => k !== 'min' && k !== 'max'))
      : allDefaults;

  if (def.inputs.length === 0 && Object.keys(defaults).length > 0) {
    // No input ports but has settings (float, color, property_float, vec3, vec2)
    const keys = Object.keys(defaults);
    // Group _x/_y/_z keys into vec rows
    const consumed = new Set<string>();
    const orderedKeys: { key: string; type: 'number' | 'color' | 'vec3' | 'vec2'; baseKey?: string }[] = [];

    for (const key of keys) {
      if (consumed.has(key)) continue;
      if (key.endsWith('_x')) {
        const base = key.slice(0, -2);
        if (keys.includes(`${base}_z`)) {
          consumed.add(key);
          consumed.add(`${base}_y`);
          consumed.add(`${base}_z`);
          orderedKeys.push({ key, type: 'vec3', baseKey: base });
        } else if (keys.includes(`${base}_y`)) {
          consumed.add(key);
          consumed.add(`${base}_y`);
          orderedKeys.push({ key, type: 'vec2', baseKey: base });
        } else {
          orderedKeys.push({ key, type: 'number' });
        }
      } else if (key.endsWith('_y') || key.endsWith('_z')) {
        // Skip — already consumed by a vec group
        if (!consumed.has(key)) orderedKeys.push({ key, type: 'number' });
      } else {
        orderedKeys.push({
          key,
          type: String(defaults[key]).startsWith('#') ? 'color' : 'number',
        });
      }
    }

    const maxLen = Math.max(orderedKeys.length, outs.length);
    for (let i = 0; i < maxLen; i++) {
      const entry = orderedKeys[i];
      rows.push({
        input: null,
        output: outs[i] ?? null,
        settingKey: entry?.key ?? null,
        settingType: entry?.type ?? null,
        vecBaseKey: entry?.baseKey,
      });
    }
  } else {
    // Collect non-port settings (vec3/vec2/color keys not in inputs)
    const portIds = new Set(def.inputs.map(inp => inp.id));
    const extraSettings: { key: string; type: 'number' | 'color' | 'vec3' | 'vec2'; baseKey?: string }[] = [];
    const consumed = new Set<string>();
    const allKeys = Object.keys(defaults);

    for (const key of allKeys) {
      if (consumed.has(key) || portIds.has(key)) continue;
      if (key.endsWith('_x')) {
        const base = key.slice(0, -2);
        if (!portIds.has(base)) {
          if (allKeys.includes(`${base}_z`)) {
            consumed.add(key); consumed.add(`${base}_y`); consumed.add(`${base}_z`);
            extraSettings.push({ key, type: 'vec3', baseKey: base });
          } else if (allKeys.includes(`${base}_y`)) {
            consumed.add(key); consumed.add(`${base}_y`);
            extraSettings.push({ key, type: 'vec2', baseKey: base });
          }
        }
      } else if (key.endsWith('_y') || key.endsWith('_z')) {
        // skip consumed
      } else if (!portIds.has(key)) {
        extraSettings.push({
          key,
          type: String(defaults[key]).startsWith('#') ? 'color' : 'number',
        });
      }
    }

    const maxLen = Math.max(def.inputs.length + extraSettings.length, outs.length);
    for (let i = 0; i < maxLen; i++) {
      if (i < def.inputs.length) {
        const inp = def.inputs[i];
        const key = inp.id in defaults ? inp.id : null;
        rows.push({
          input: inp,
          output: outs[i] ?? null,
          settingKey: key,
          settingType: key ? (String(defaults[key]).startsWith('#') ? 'color' : 'number') : null,
        });
      } else {
        const extra = extraSettings[i - def.inputs.length];
        rows.push({
          input: null,
          output: outs[i] ?? null,
          settingKey: extra?.key ?? null,
          settingType: extra?.type ?? null,
          vecBaseKey: extra?.baseKey,
        });
      }
    }
  }

  // Guarantee at least one row for output-only nodes (e.g. positionGeometry)
  if (rows.length === 0 && outs.length > 0) {
    for (const out of outs) {
      rows.push({ input: null, output: out, settingKey: null, settingType: null });
    }
  }

  return rows;
}

/**
 * Data Range's custom-formula marker: this node computes something its method
 * name no longer describes, which is the surprising state and therefore the one
 * that gets marked (the `×speed` / `±1` precedent).
 *
 * Its meaning is deliberately EXACT, because a marker that overstates what it
 * knows is worse than none. `ƒ` means "carries a formula the grammar accepts";
 * `ƒ!` means "carries one the grammar REJECTS", which is always wrong wherever
 * it is opened. It does NOT claim the shader is running the formula: the other
 * rejection class (`non-finite` — a divisor that folds to zero) depends on the
 * wired column's statistics, and reaching those from a node component costs a
 * whole-graph subscription per node. That case is reported in the generated
 * code instead, as a comment graphToCode writes beside the fallback chain —
 * visible in the code panel, the A-Frame tab and the downloaded `.js`.
 *
 * Its own component so the parse happens once per render, and memoized on the
 * string because ShaderNode re-renders on every graph notify while the formula
 * changes only when someone edits it.
 */
const FormulaChip = memo(function FormulaChip({ formula }: { formula: string }) {
  const ok = useMemo(() => parseFormula(formula).ok, [formula]);
  return (
    <span
      className={`shader-node__formula-chip${ok ? '' : ' shader-node__formula-chip--bad'}`}
      title={formula}
    >
      {ok ? 'ƒ' : 'ƒ!'}
    </span>
  );
});

/**
 * An `unknown` node's input sockets are per INSTANCE: one per bound reference
 * (`values.refs`, engine/unknownExpression.ts), labelled with the identifier
 * its stored text reads. Drawn from `refs`, not from the edges, so an unwired
 * reference keeps a socket a wire can land on again. Only the CARD gets them:
 * the registry def keeps `inputs: []`, so the engine's shape inference never
 * moves.
 */
export function unknownCardDef(def: NodeDefinition, refs: string): NodeDefinition {
  const slots = unknownRefSlots({ refs });
  if (slots.length === 0) return def;
  return {
    ...def,
    inputs: slots.map((s): PortDefinition => ({ id: s.handle, label: s.name, dataType: 'any', hideValue: true })),
  };
}

export const ShaderNode = memo(function ShaderNode({
  id,
  data,
  selected,
}: NodeProps<ShaderFlowNode>) {
  const registryDef = NODE_REGISTRY.get(data.registryType);
  // Keyed on the refs STRING, so the def keeps its identity across renders and
  // every memo below it holds.
  const unknownRefs = data.registryType === 'unknown' ? plainStr(data.values?.refs) : '';
  const def = useMemo(
    () => (registryDef && unknownRefs ? unknownCardDef(registryDef, unknownRefs) : registryDef),
    [registryDef, unknownRefs],
  );
  // Early return above the hooks is safe: flowTypes.ts remounts the card when
  // its node's registryType changes.
  if (!def) return null;

  const updateNodeData = useAppStore((s) => s.updateNodeData);
  const varName = useAppStore((s) => s.nodeVarNames[id]);
  // The header string, computed once for BOTH layouts: a property node labels
  // itself with the name the user typed, everything else with the generated
  // var name. Also the `title` — the header clamps at two lines (NodeBase.css),
  // so a long name must stay readable on hover.
  const headerText =
    (data.registryType === 'property_float' || data.registryType === 'property_color') && data.values?.name
      ? valueStr(data.values.name)
      : varName ?? data.label;
  const language = useAppStore((s) => s.language);
  const headerTip = useHeaderTip(def);
  // A wire being dragged within snapping distance of this node — one shared
  // signal (see connectionReveal.ts) that drives every proximity behavior:
  // rows-layout nodes force their input name-tooltips visible (floated left
  // of each socket) so the user can read their target while aiming (operator
  // cards opt out — generic a/b labels are noise); chainable arithmetic
  // mounts its NEXT operand socket; the Image node additionally mounts its
  // hidden param sockets.
  const near = useStore(
    useMemo(() => makeConnectionRevealSelector(id, def.inputs.length > 0), [id, def]),
  );
  // A socket-growing node (variadic arithmetic, append) exposes its NEXT
  // operand socket only while an output wire is dragged within reach; at rest
  // the node stays at its wired socket count — no persistent empty slot
  // cluttering it.
  const revealGrowth = near && growsOperands(def);
  // Image node: an approaching wire reveals ALL param sockets (named by their
  // forced tooltips) so any parameter can be wired without a menu round-trip;
  // landing the connection makes the exposure permanent (onConnect), releasing
  // elsewhere hides them again.
  const revealHidden = near && data.registryType === 'imageNode';
  /**
   * EDGE PORTS (nodes/edgePorts.ts) — the Image node. Its sockets ride the
   * port region's border, spread evenly and centred on the picture, carrying
   * no text; the rows they replace drew nothing but their own labels (the
   * tile/offset numbers are context-menu-only), so there is nothing left for a
   * row to hold. Read this early: the handle re-measure key below depends on
   * it, and that runs long before the rows branch.
   */
  const edgePorts = usesEdgePorts(data.registryType);
  // Image node thumbnail: render ONLY the validated data: URL — the stored
  // value comes from adversarial graph JSON and must never reach <img src>
  // raw (a remote URL there is a tracking beacon).
  const catHex = CAT_HEX[def.category as NodeCategory] ?? CAT_HEX.unknown;

  // ── Edge-derived render inputs, without a whole-array subscription ──────
  // The store's nodes/edges arrays get a NEW identity on every drag
  // pointermove, so subscribing to them re-rendered every card on the canvas
  // 60×/s (memo() bypassed). Instead, fold everything edge-derived this card
  // renders — connected sockets, per-input value labels, channel widths —
  // into ONE primitive string via the shared evaluator ctx (cheap cache hits
  // per graph version): position-only notifies produce an identical string
  // and Object.is bails before any re-render. The heavy structures are then
  // rebuilt from getState() only when the key actually changes.
  const edgeKey = useAppStore((s) => {
    let key = '';
    for (const e of getTargetEdges(s.nodes, s.edges, id)) {
      const th = typeof e.targetHandle === 'string' ? e.targetHandle : '';
      const sh = typeof e.sourceHandle === 'string' ? e.sourceHandle : '';
      const label = th ? edgeValueLabel(e.source, s.nodes, s.edges, e.sourceHandle) : null;
      const ch = channelCount(e.source, e.sourceHandle, s.nodes, s.edges);
      // Every label FLAG rides the key too (`edgeLabelFlags`): wiring Time into
      // an EXISTING upstream chain can leave text/live unchanged (sin(0) is 0
      // either way), and a stale `animated` would keep the label frozen after
      // it became time-driven; an edit can likewise flip a wire between point
      // and interval mode (`range`) while every other part stays put.
      // `sh` likewise: re-wiring from one socket of a source to ANOTHER (HSL's
      // h → s) leaves source, target and targetHandle identical, so without it
      // Object.is bails and the card keeps showing the old channel forever.
      key += `${e.source}\u0000${sh}\u0000${th}\u0000${label ? label.text : ''}\u0000${label ? edgeLabelFlags(label) : ''}\u0000${ch}\u0001`;
    }
    // The sockets wires are DRAWN into, when that differs from the folded
    // list above (a wire from an unfed Branch or a broken Portal Out): they
    // decide which operand sockets mount (`mountedHandleList` below).
    const folded = getTargetEdges(s.nodes, s.edges, id);
    const drawn = getDrawnTargetEdges(s.nodes, s.edges, id);
    if (drawn !== folded) {
      key += '\u0002';
      for (const e of drawn) key += `${typeof e.targetHandle === 'string' ? e.targetHandle : ''}\u0001`;
    }
    return key;
  });
  const graphInfo = useMemo(() => {
    const { nodes: allNodes, edges: allEdges } = useAppStore.getState();
    const targetEdges = getTargetEdges(allNodes, allEdges, id);
    const connectedInputs = new Set<string | null | undefined>();
    const connectedHandleList: string[] = [];
    const labelByHandle = new Map<string, WiredLabel>();
    const inputChannels = new Map<string, number>();
    const bySource = new Map<string, number>();
    let widest = 1;
    for (const e of targetEdges) {
      connectedInputs.add(e.targetHandle);
      // Keyed by source AND socket: two edges from the same node's different
      // sockets carry different widths (HSL's vec3 `out` vs its float `h`).
      const srcKey = `${e.source}|${e.sourceHandle ?? ''}`;
      let c = bySource.get(srcKey);
      if (c === undefined) {
        c = channelCount(e.source, e.sourceHandle, allNodes, allEdges);
        bySource.set(srcKey, c);
      }
      if (typeof e.targetHandle === 'string') {
        connectedHandleList.push(e.targetHandle);
        // A socket shows its FIRST wire — the one codegen and the evaluator read.
        if (!labelByHandle.has(e.targetHandle)) {
          labelByHandle.set(e.targetHandle, {
            ...edgeValueLabel(e.source, allNodes, allEdges, e.sourceHandle),
            sourceId: e.source,
            sourceHandle: e.sourceHandle ?? null,
          });
          inputChannels.set(e.targetHandle, c);
        }
      }
      widest = Math.max(widest, c);
    }
    // Every socket a wire is DRAWN into, for MOUNTING operand sockets: the
    // folded list above drops a wire from an unfed Branch or a broken Portal
    // Out (the shader reads that socket unwired, and so do the labels), but an
    // unmounted socket leaves that wire in the store drawing nothing.
    const drawnEdges = getDrawnTargetEdges(allNodes, allEdges, id);
    const mountedHandleList =
      drawnEdges === targetEdges
        ? connectedHandleList
        : drawnEdges.flatMap((e) => (typeof e.targetHandle === 'string' ? [e.targetHandle] : []));
    return {
      connectedInputs,
      connectedHandleList,
      mountedHandleList,
      labelByHandle,
      inputChannels,
      inChannels: Math.min(widest, 4),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, edgeKey]);

  // The live, device-aware price — the memoized selector's rationale is on
  // useLiveNodeCost (useCostChrome.ts), shared with every card that prints one.
  const cost = useLiveNodeCost(id, data);
  const { costColor, headerTextColor, costTextColor, costScale, points } = useCostChrome(cost);
  useRemeasureOnScale(id, costScale);
  // Per-node box override (designer): minimum width. Frame style (corner
  // radius, border thickness) is fixed app-wide — only the color varies (category).
  const box = nodeBox(data.registryType);
  // The cost scale lives on an outer wrapper so the multi-channel stack layers
  // (siblings of the card, painted below it) scale together with the card.
  const wrapStyle = {
    position: 'relative',
    width: 'fit-content',
    transform: `scale(${costScale})`,
    transformOrigin: 'top left',
    // Category color for the selection outline (card + stacked-node frame).
  } as CSSProperties;
  const nodeStyle: CSSProperties = {
    background: 'var(--node-bg)',
    border: `${NODE_BORDER_WIDTH} solid ${catHex}`,
  };
  // Exact width override applied below, once we know whether a chainable node
  // has grown into list mode (which needs a comfortable width, not the compact
  // designer one).
  // Per-node text scale: multiplies header/value/edge-label font sizes via a
  // CSS variable (layout metrics like the 14px header stay fixed).
  const textScale = nodeTextScale(data.registryType);
  if (textScale !== 1) (nodeStyle as Record<string, string | number>)['--node-text-scale'] = textScale;
  const headerStyle: CSSProperties = { background: costColor };
  // Image node: param sockets follow the SAME opt-in exposedPorts rules as
  // the noise nodes — hidden until exposed via Node Settings (or auto-exposed
  // when an edge arrives). The rows layout otherwise ignores exposedPorts,
  // so filter the registry inputs here. Hidden inputs never mount as rows —
  // while a dragged wire is nearby (revealHidden) they render dimmed in the
  // edge-port rail instead, so the card layout never changes.
  const exposedInputs = useMemo(
    () => new Set(data.exposedPorts ?? []),
    [data.exposedPorts],
  );
  // THE shared filter (utils/exposedPorts.ts): Data Stripes / Data Viz hide
  // their unexposed ramp ends, the Image node its unexposed params and its
  // context-menu-only defaultValues. Every preview surface draws from the same
  // function (NodeVisual, with nothing exposed), so a palette tile cannot show
  // a socket or a row the dropped node lacks.
  const effDef = useMemo(() => effectiveNodeDef(def, exposedInputs), [def, exposedInputs]);
  const rows = useMemo(() => buildRows(effDef, data.dynamicOutputs), [effDef, data.dynamicOutputs]);

  // Connected input sockets + the chainable growth list — derived once per
  // edgeKey change (see graphInfo above).
  const connectedInputs = graphInfo.connectedInputs;
  const connectedHandleList = graphInfo.connectedHandleList;
  const mountedHandleList = graphInfo.mountedHandleList;

  // A socket-growing node (variadic arithmetic, append) grows/shrinks its input
  // sockets as operands are wired. Whenever that count changes, React Flow must
  // re-measure the handles — their vertical anchors shift and a freshly added
  // socket has no measured bounds yet — or existing edges snap to stale
  // positions.
  const updateNodeInternals = useRemeasureNode();
  const valuedHandleList = useMemo(() => Object.keys(data.values ?? {}), [data.values]);
  // `append` concatenates into a fixed-width vector, so its growth ceiling is
  // CHANNELS, not sockets: one wired vec3 already spends three of the four, and
  // the emitter trims whatever overflows. Without this the affordance kept
  // offering a socket a wire could land on and never reach the shader. The
  // arithmetic folds are unaffected — they consume every operand they take.
  const growSockets =
    revealGrowth &&
    !appendGrowthExhausted(def, connectedHandleList, valuedHandleList, (portId) =>
      graphInfo.inputChannels.get(portId),
    );
  // `effDef`, not `def`: the operator layout must honour the same opt-in
  // socket filter the rows layout does, or Data Stripes / Data Viz (glyph
  // nodes, so operator-laid-out) show their two ramp-colour sockets on a
  // FRESH node while the palette tile and the Node Designer hide them — the
  // very drift effectiveRampDef exists to prevent. Measured 2026-09-03 before
  // the fix: a dropped Data Stripes carried signal + lowColor + highColor.
  const opSocketCount = growsOperands(effDef)
    ? effectiveInputs(effDef, mountedHandleList, growSockets, valuedHandleList).length
    : effDef.inputs.length;
  // The Image node's opt-in sockets re-measure on any exposed-set change (the
  // count alone can stay equal while the handle ids differ) — same idiom as
  // PreviewNode's exposedKey. The reveal flag is part of the key: revealed
  // sockets mount mid-drag and must enter React Flow's bounds map to be
  // snappable.
  // The exposed set is part of the key: soundNode keeps all its inputs in
  // effDef, so without this React Flow would never re-measure when a socket
  // is ticked on or off and the new handle would report a stale position.
  // An EDGE-PORT node adds the thing its sockets are centred ON. Their
  // positions are offsets from the port region's centre, so the region
  // CHANGING HEIGHT moves every one of them — swapping the picture (a pick, a
  // resolution change, Revert) or going from the 48px empty slot to a 120px
  // photo does exactly that. React Flow measures handles once per
  // `updateNodeInternals`, so without this the edges keep drawing to where the
  // sockets used to be and a reload "fixes" it: the documented failure mode.
  // The stored dimensions are the cheap stand-in for the rendered height (the
  // thumbnail is drawn at them when they exist), plus the payload's length and
  // tail — `textureSourcesKey`'s trick, and the same reason it is not a hash.
  // Every read goes through `plainStr` (utils/valueCoerce.ts): these entries
  // are untrusted, `String()` on a tampered one THROWS inside this render body
  // and takes the whole app down, and the strict variant also refuses the
  // quieter variant — a huge array coerces without throwing and would build a
  // multi-megabyte key twice a frame.
  const geomPayload = plainStr(data.values?.imageB64);
  const imageGeomKey = edgePorts
    ? `|I${geomPayload.length}:${geomPayload.slice(-16)}` +
      `:${plainStr(data.values?.srcWidth)}x${plainStr(data.values?.srcHeight)}` +
      `:${plainStr(data.values?.width)}x${plainStr(data.values?.height)}` +
      `:${plainStr(data.values?.fileName).length}`
    : '';
  const exposedKey =
    effDef.inputs.map((inp) => inp.id).join('|') +
    '#' + [...exposedInputs].sort().join(',') +
    (revealHidden ? '|R' : '') +
    imageGeomKey;
  useEffect(() => {
    updateNodeInternals(id);
  }, [id, opSocketCount, exposedKey, updateNodeInternals]);

  // A socket-growing node with 3+ operands renders as a vertical socket list
  // (the compact glyph-centered look only fits two). It keeps the SAME authored
  // width as the 2-op node — growth is vertical only, never wider.
  const chainListMode = growsOperands(def) && opSocketCount > 2;
  if (box.width) {
    // The authored width is the PREFERRED width, and `min-content` is the
    // floor: the node keeps its designed width whenever the content fits, and
    // widens only when something genuinely cannot — in practice a long
    // generated varName in the header, which no longer breaks mid-word (see
    // .node-base__title). Previously this pinned `minWidth` to the authored
    // width too, so an over-long title had nowhere to go but a third, fourth
    // and fifth row.
    //
    // Spelled as `width: min-content; min-width: <authored>` rather than the
    // equivalent `width: <authored>; min-width: min-content`: both resolve to
    // max(authored, min-content), but WebKit drops an intrinsic `min-width`
    // when it sizes the PARENT, so the fit-content wrapper — the box the
    // multi-channel stack layers fill and React Flow measures — stayed at the
    // bare authored width while the card grew past it. Measured 2026-10-08 in
    // WebKit: 25 of 69 cards (canvas + tiles) wider than their wrapper, a
    // stacked oneMinus1 drawing its layers 4px short; 0 after, and no card
    // changed size in Chrome or WebKit.
    nodeStyle.width = 'min-content';
    nodeStyle.minWidth = box.width;
  }

  // Multi-channel stacked-cards effect: the node stacks only when multi-channel
  // data ARRIVES on its inputs — the widest channel count across connected input
  // edges (mirrors TypedEdge's count). N channels read as N total cards: the
  // card itself plus N−1 offset layers. Source/constructor nodes (no
  // multi-channel input) never stack. Sockets stay single — consistency rule.
  // Channels arriving per connected input handle, and the widest across all of
  // them. Built in one pass: channelCount() runs a full upstream CPU eval, so
  // each distinct source is evaluated at most once (a node can have several
  // edges from one source, and every socket tooltip wants this number).
  const { inChannels, inputChannels } = graphInfo;

  /** Offset card layers behind the node body (channels − 1, so N-ch = N cards).
   *  z-index staggers downward (−1, −2, −3): deeper layers paint FIRST, so each
   *  shallower layer only covers the top of the one beneath and every layer's
   *  bottom strip stays visible. (Equal z would paint in DOM order and erase
   *  all but the deepest strip.) */
  const stackLayerCount = inChannels - 1;
  // While stacked, the card drops its own shadow so no shadow falls BETWEEN
  // cards — the DEEPEST layer casts the single group shadow instead. That is
  // also what makes selection work on a stack: selection is an elevation change
  // (2px -> 8px, see tokens.css), and putting it on the deepest layer lifts the
  // whole stack as one object. Banding the top card instead — which is what the
  // retired .node-base__stack-frame did with a ring — highlighted a part of a
  // thing the user selected whole.
  if (stackLayerCount > 0) nodeStyle.boxShadow = 'none';
  const stackLayers = stackLayerCount > 0
    ? [...Array(stackLayerCount).keys()].map((k) => (
        <div
          key={`stack-${k}`}
          className="node-base__stack"
          style={{
            transform: `translateY(${(k + 1) * STACK_STEP_Y}px)`,
            zIndex: -(k + 1),
            borderColor: catHex,
            // Reads the shared lift variable (NodeBase.css) rather than
            // branching on `selected` here, so the deepest layer follows HOVER
            // too — the wrapper publishes one value for both states and the
            // whole stack rises together.
            ...(k === stackLayerCount - 1
              ? { boxShadow: 'var(--fs-node-lift, var(--shadow-node))' }
              : null),
          }}
        />
      ))
    : null;

  const cardClass =
    `node-base${selected ? ' node-base--selected' : ''}` +
    `${stackLayerCount > 0 ? ' node-base--stacked' : ''}`;

  // The Slider's range input fires a change per pointermove FRAME, and every
  // one reaches updateNodeData -> pushHistory -> a full-graph structuredClone,
  // so the burst is bracketed into ONE undo entry (historyBracketing.test.ts).
  // Deliberately NOT inside handleChange: that writer also backs the
  // DragNumberInput rows and the colour picker, which bracket their own
  // gestures, and a second bracket there would open a 600 ms coalescing window
  // on a single arrow-button click.
  const { bracket, closeBracket } = useHistoryBracket();

  const handleChange = useCallback(
    (key: string, raw: string | number) => {
      // Through the string for numbers too, so -0 and NaN store as they always did.
      const text = String(raw);
      const num = parseFloat(text);
      const value = isNaN(num) ? text : num;
      updateNodeData(id, { values: { ...data.values, [key]: value } } as Partial<ShaderFlowNode['data']>);
    },
    [id, data.values, updateNodeData],
  );

  /**
   * The swatch an UNWIRED colour port shows. One helper for the three places a
   * colour reaches this node — an operator operand, a rows-layout setting, and
   * a designer-detached operand — so the seed chain (stored value → registry
   * default → red) and the picker's own contract cannot drift between them.
   *
   * The app-wide picker (palettes + recents + a native custom escape hatch).
   * `history="bracket"`: this hex reaches the graph through handleChange ->
   * updateNodeData, which pushHistory's unconditionally, and the picker owns
   * the coalescing bracket for the per-frame stream its custom input still
   * produces (these rows used to bracket by hand).
   */
  const colorSwatch = (key: string) => (
    <PaletteColorPicker
      className="shader-node__input-color"
      history="bracket"
      value={valueStr(data.values[key] ?? def.defaultValues?.[key] ?? '#ff0000')}
      onPick={(hex) => handleChange(key, hex)}
    />
  );

  // Operator layout for 2-input socket-growing / glyph nodes (usesOperatorLayout
  // — glyph OR grows; `append` is the glyphless member, and gating this on the
  // glyph alone is what kept it two sockets wide forever). COMPACT (the default,
  // and the only mode for non-growing ops): the glyph sits BETWEEN the two inputs — `a`
  // above, `b` below — output centered on the right. A chainable arithmetic node
  // with 3+ operands switches to LIST mode: a vertical socket column (no glyph),
  // each row a value beside its socket, output vertically centered, body growing
  // with the operand count. See `chainListMode` above.
  if (usesOperatorLayout(def)) {
    // Chainable arithmetic grows past the two static ports: `effectiveInputs`
    // appends one empty grow-socket (the editable identity box) below the last
    // operand — but ONLY while `growSockets` is set (a wire is being dragged
    // near this node, and — for `append` — the vector still has a free
    // channel; see utils/appendCapacity). At rest it returns just the wired operands, so a fully
    // wired a+b stays the compact 2-op look instead of sprouting a dangling
    // socket. Non-chainable 2-input glyph nodes get their static [a, b] back.
    const ins = effectiveInputs(effDef, mountedHandleList, growSockets, valuedHandleList);
    const N = ins.length;
    const identity = def.chainIdentity ?? 0;
    const scale = nodeScale(data.registryType);
    const glyphPx = Math.round(34 * scale);
    // COMPACT (N=2): the classic glyph-between-two-inputs operator look — glyph
    // centered, values centered/designer-justified, designer socket overrides
    // honored. LIST (N≥3, chainable only): a vertical socket list — no glyph,
    // sockets evenly stacked, values left of their sockets, output centered, and
    // the body GROWS with N (the fixed designer height becomes a floor, not a
    // cap, so operands never spill past the card border).
    // List-mode rows sit 20% tighter than the classic 2-op spacing.
    const PITCH = chainListMode ? 19.2 : 25;
    const BODY_H = chainListMode
      ? Math.max((N - 1) * PITCH + 26, box.height ?? 52)
      : (box.height ?? Math.max(52, glyphPx + 10));
    // Value justification: centered in both modes (designer override may move
    // it on compact nodes) — numbers always sit in the middle of the node.
    const justify = chainListMode ? 'center' : nodeJustify(data.registryType);
    // Socket positions are px offsets from the body CENTER. Compact honors the
    // designer overrides (a −12 / b +12 / out 0); list ignores them and evenly
    // spaces every socket, output dead-center.
    const sockets = chainListMode ? {} : nodeSockets(data.registryType);
    const DEF_OFF_2 = [-12.5, 12.5];
    const offOf = (portId: string, i: number) =>
      sockets[portId] ?? (chainListMode ? -((N - 1) * PITCH) / 2 + i * PITCH : (DEF_OFF_2[i] ?? 0));
    const outOff = chainListMode ? 0 : (sockets['out'] ?? 0);
    return (
      <div style={wrapStyle}>
        {stackLayers}
        <div
          className={cardClass}
          style={nodeStyle}
        >
        {cost > 0 && <span className="node-base__cost-badge" style={{ color: costTextColor }}><Points value={points} /></span>}

        <div className="node-base__header" style={headerStyle} {...headerTip}>
          <NodeTitle text={headerText} style={{ color: headerTextColor }} bare={headerTip !== null} />
        </div>

        <div className="shader-node__op" style={{ height: BODY_H, ...(box.width ? { minWidth: 0 } : null) }}>
          {/* Operator glyph only in the compact 2-operand look; the vertical
              list identifies the op by its header name instead. */}
          {!chainListMode && hasNodeGlyph(data.registryType) && (
            <div className="shader-node__op-glyph">
              <NodeGlyph type={data.registryType} size={34} />
            </div>
          )}
          {ins.map((inp, i) => {
            const connected = connectedInputs.has(inp.id);
            const info = connected ? graphInfo.labelByHandle.get(inp.id) ?? null : null;
            // PortValueCell owns the three-way branch (wire → colour swatch →
            // number box); this loop only supplies the two surface-specific
            // halves. The unwired number is the operator's IDENTITY (0 add/sub,
            // 1 mul/div) — fill it, by typing or wiring, and the next operand
            // slot appears below. Values center via the --center class in both
            // compact and list mode.
            return (
              <PortValueCell
                key={`v-${inp.id}`}
                justify={justify}
                top={`${BODY_H / 2 + offOf(inp.id, i)}px`}
                dataType={inp.dataType}
                connected={connected}
                edge={info && <LiveEdgeValue className="shader-node__edge-val" {...info} />}
                swatch={colorSwatch(inp.id)}
                value={valueNum(data.values[inp.id] ?? def.defaultValues?.[inp.id] ?? identity)}
                onNumber={(v) => handleChange(inp.id, v)}
                hideValue={inp.hideValue === true}
              />
            );
          })}
          {/* Handles anchor to the body (not the node top) so a wrapped,
              taller header never shifts socket positions. */}
          {/* No forced proximity tooltips here: operator cards (arithmetic,
              dot/cross/distance) have generic a/b operands whose floating
              labels are pure noise — the glyph-between-sockets look already
              says where to connect. Hover tooltips still work. */}
          {ins.map((inp, i) => (
            <TypedHandle
              key={`h-${inp.id}`}
              type="target"
              position={Position.Left}
              id={inp.id}
              dataType={inp.dataType}
              label={inp.label}
              style={{ top: `${BODY_H / 2 + offOf(inp.id, i)}px` }}
            />
          ))}
          {def.outputs[0] && (
            <TypedHandle
              type="source"
              position={Position.Right}
              id={def.outputs[0].id}
              dataType={def.outputs[0].dataType}
              label={def.outputs[0].label}
              style={{ top: `${BODY_H / 2 + outOff}px` }}
            />
          )}
        </div>
        </div>
      </div>
    );
  }

  // Rows layout: designer-moved sockets (sockets[id] for an input,
  // sockets['out'] for the first output, sockets[id] for a later one —
  // `outputSocketKey`) detach from their rows and position from the
  // below-header region's center — the same center-relative convention the
  // operator layout uses. A detached input's value widget follows its socket
  // (op-val styling). Without an override, sockets stay row-anchored (classic
  // behavior).
  const sockOv = nodeSockets(data.registryType);
  const rowsJustify = nodeJustify(data.registryType);
  const calcTop = (off: number) => `calc(50% ${off < 0 ? '-' : '+'} ${Math.abs(off)}px)`;
  /** Rows that still draw something — see {@link visiblePortRows}. An
   *  edge-port node has none: emptying the list rather than branching around
   *  the body is one expression, and `.node-base__body` collapses to nothing. */
  const visibleRows = edgePorts ? [] : visiblePortRows(rows, sockOv, def.outputs);
  /**
   * A row's right half: its output socket, preceded by the socket's label
   * where NODE_DESIGN_REQUIREMENTS #8 records an exception (8a, the Data
   * node's CSV columns — {@link outputRowLabel}). ONE condition covers it, so
   * a label never sits beside a socket the designer moved out of its row.
   */
  const rowOutput = (output: PortDefinition | null) => {
    // A designer-moved output (the first, or any later one) leaves its row;
    // the detached loop below draws it region-relative.
    if (!output || sockOv[outputSocketKey(def.outputs, output)] != null) return null;
    const outLabel = outputRowLabel(data.registryType, output, !!data.dynamicOutputs, language);
    return (
      <>
        {outLabel != null && <span className="shader-node__out-label">{outLabel}</span>}
        <TypedHandle
          type="source"
          position={Position.Right}
          id={output.id}
          dataType={output.dataType}
          label={output.label}
        />
      </>
    );
  };

  return (
    <div style={wrapStyle}>
      {stackLayers}
      <div
        className={cardClass}
        style={nodeStyle}
      >
      {/* Cost badge above node */}
      {cost > 0 && <span className="node-base__cost-badge" style={{ color: costTextColor }}><Points value={points} /></span>}

      {/* Header — colored by performance impact (cost) */}
      <div className="node-base__header" style={headerStyle} {...headerTip}>
        <NodeTitle text={headerText} style={{ color: headerTextColor }} bare={headerTip !== null} />
      </div>

      {/* Data node: source filename under the header (wraps if long).
          The Image node draws its own filename INSIDE the port region below
          (`imageBody`), because its sockets are centred on that region and the
          picture has to be part of what they are centred on. */}
      {data.registryType === 'dataNode' && data.values?.fileName && (
        <div className="shader-node__file-name" title={valueStr(data.values.fileName)}>
          {valueStr(data.values.fileName)}
        </div>
      )}
      {/* Colormap node: the ramp it is currently set to. Reads the same
          gradient helper the settings menu and the picker use, so the card,
          the preview and the baked LUT can never show three different maps.
          The ramp is this node's ART, so the designer's dx/dy/scale apply to
          it (nodeArtStyle) — a purely visual transform that never moves
          sockets or rows. */}
      {data.registryType === 'colormap' && (
        <div
          className="shader-node__colormap-strip"
          style={{
            background: colormapGradientCss(
              getColormap(data.values?.map),
              valueNum(data.values?.reverse ?? 0) >= 0.5,
              Math.floor(valueNum(data.values?.levels ?? 0)),
            ),
            ...nodeArtStyle(data.registryType),
          }}
        />
      )}
      {/* Color Ramp: its real ramp, the colormap strip's twin (ColorRampArt —
          one renderer for canvas, NodeVisual and the editor). RAW values on
          purpose: the reader is total on `unknown` and never coerces. */}
      {data.registryType === 'colorRamp' && (
        <ColorRampStrip stops={data.values?.stops} interp={data.values?.interp} style={nodeArtStyle(data.registryType)} />
      )}
      {/* RGB Curves: its real curves (CurvesArt — one renderer for canvas,
          NodeVisual and the editor), RAW values like the ramp strip above. */}
      {data.registryType === 'rgbCurves' && (
        <CurvesArt
          curveC={data.values?.curveC}
          curveR={data.values?.curveR}
          curveG={data.values?.curveG}
          curveB={data.values?.curveB}
          extend={data.values?.extend}
          style={nodeArtStyle(data.registryType)}
        />
      )}

      {/* Data Range carrying a user-authored formula. The SURPRISING state is
          the one that gets marked (the ClockNode `×speed` and noise `±1`
          precedent): a formula makes this node compute something the method
          name no longer describes, and a REJECTED formula is worse — the
          shader silently falls back to the method's own chain, so a shared
          `.fastshader` would render differently for the recipient with nothing
          on screen saying why. `ƒ!` is that missing signal; the tooltip carries
          the formula itself.

          Deliberately NOT mirrored into NodeVisual: `formula` is not a
          `defaultValues` key, so the replica (asset tiles, the node-editor
          overview, the designer stage) can never be handed one — mirroring it
          there would be unreachable code, not parity. */}
      {data.registryType === 'dataRange' && hasCustomFormula(data.values?.formula) && (
        <FormulaChip formula={data.values.formula as string} />
      )}
      {/* The MODE of a multi-mode node (engine/moduleHelpers.ts), always
          shown: the header carries the var name and the rows the operands,
          so without the chip a Combine set to subtract is indistinguishable
          from one set to union. Its title is the full label; the settings
          menu is where it changes. */}
      {def?.modes && (
        <span className="shader-node__mode-chip" title={def.modes.labels[modeOf(def, data.values)] ?? modeOf(def, data.values)}>
          {def.modes.symbols?.[modeOf(def, data.values)] ?? modeOf(def, data.values)}
        </span>
      )}

      {/* Below-header region: glyph + rows. Wrapping both lets a designer-moved
          output socket position absolutely against this region's center (same
          center-relative convention as the operator layout). A designer height
          is EXACT here too — shorter than content shrinks the node and the
          glyph/rows simply overflow (overflow stays visible; dx/dy places art). */}
      {/* Carries the class NodeVisual's mirror of this div already had — the
          Node Designer queries `.shader-node__region` to place its gesture
          overlays, and a hook that exists on only one half of a pair the spec
          says to change together is how the two drift. No CSS targets it. */}
      <div
        className={`shader-node__region${edgePorts ? ' shader-node__edge-region' : ''}`}
        style={{
          position: 'relative',
          // The FLOOR that keeps a column of edge ports inside the body when
          // the node's own content is shorter than the column — an Image node
          // showing the 48px empty slot. A real picture is taller and the
          // floor does nothing. An authored designer height still wins: it is
          // EXACT in both layouts (NODE_DESIGN_REQUIREMENTS, "Height").
          ...(edgePorts ? { minHeight: edgePortRailHeight(def.inputs.length, def.outputs.length) } : null),
          ...(box.height ? { height: box.height } : null),
        }}
      >
      {/* Glyph icon for the node, above the port rows. Values are never drawn on
          top of it — they live in the rows below, aligned with their sockets. */}
      {hasNodeGlyph(data.registryType) && (
        <div className="shader-node__glyph">
          <NodeGlyph type={data.registryType} size={30} />
        </div>
      )}

      {/* Image node: filename + picture, INSIDE the port region — the sockets
          are centred on this region, so the thing they belong to has to be in
          it. (On every other node the region holds the rows, which is the same
          relationship.) The filename's EXTENSION is the stored payload's, not
          the dropped file's: a re-encode routinely leaves a `.png` name on WebP
          or JPEG bytes and the card must not assert a format the node doesn't
          hold. The title keeps the name as dropped. */}
      {data.registryType === 'imageNode' && (
        <ImageCardPicture values={data.values} language={language} onLoad={() => updateNodeInternals(id)} />
      )}

      {/* EDGE PORTS — every socket of an edge-port node, both edges, placed
          from the region centre in the SAME px units an authored designer
          offset uses, so `sockOv[id]` simply replaces the computed one.

          Indexed against the node's FULL port lists, never the drawn subset:
          exposing a parameter, or a drag-reveal mounting the hidden ones,
          must not slide a socket that was already on screen out from under
          the wire aiming at it. A hidden parameter renders here too while a
          wire hunts nearby (the RevealSockets job, done in place so the two
          cannot land on top of each other), dimmed and with its name forced
          visible — landing the connection makes the exposure permanent. */}
      {edgePorts && (
        <>
          {def.inputs.map((inp, i) => {
            const exposed = exposedInputs.has(inp.id);
            if (!exposed && !revealHidden) return null;
            const off = sockOv[inp.id] ?? edgePortOffset(i, def.inputs.length);
            return (
              <TypedHandle
                key={`ep-in-${inp.id}`}
                type="target"
                position={Position.Left}
                id={inp.id}
                dataType={inp.dataType}
                label={inp.label}
                reveal={near}
                channels={inputChannels.get(inp.id)}
                style={{ top: calcTop(off), ...(exposed ? null : { opacity: REVEAL_TEMP_OPACITY }) }}
              />
            );
          })}
          {def.outputs.map((out, i) => (
            <TypedHandle
              key={`ep-out-${out.id}`}
              type="source"
              position={Position.Right}
              id={out.id}
              dataType={out.dataType}
              label={out.label}
              style={{ top: calcTop(sockOv[outputSocketKey(def.outputs, out)] ?? edgePortOffset(i, def.outputs.length)) }}
            />
          ))}
        </>
      )}

      {/* Port rows */}
      <div className="node-base__body">
        {visibleRows.map((row, i) => {
          const inputConnected = row.input ? connectedInputs.has(row.input.id) : false;
          const showInlineValue = row.input && !inputConnected && !row.settingKey && row.input.hideValue !== true;
          // Designer-moved input: its socket + value render detached (below),
          // so this row's left side stays empty.
          const inputMoved = row.input ? sockOv[row.input.id] != null : false;

          if (inputMoved) {
            return (
              <div key={i} className="node-base__row shader-node__row">
                <div className="shader-node__left" />
                <div className="shader-node__right">{rowOutput(row.output)}</div>
              </div>
            );
          }

          return (
            <div key={i} className="node-base__row shader-node__row">
              {/* Left side: input handle + label + value */}
              <div className="shader-node__left">
                {row.input && (
                  <TypedHandle
                    type="target"
                    position={Position.Left}
                    id={row.input.id}
                    dataType={row.input.dataType}
                    label={row.input.label}
                    reveal={near}
                    channels={inputChannels.get(row.input.id)}
                    // An unknown node's socket names an identifier in its
                    // code (unknownCardDef): never a port name to translate.
                    verbatimLabel={data.registryType === 'unknown'}
                  />
                )}
                {/* No text beside an INPUT socket: `.shader-node__in-label` is
                    retired (imageEdgePorts.test.ts). */}
                {/* Connected input → show the value(s) on the edge next to its socket */}
                {row.input && inputConnected && (() => {
                  const info = graphInfo.labelByHandle.get(row.input!.id) ?? null;
                  // reserveWidth: in a row the label sizes the node, so a
                  // ticking value must not resize it (LiveEdgeValue).
                  return info ? (
                    <LiveEdgeValue className="shader-node__edge-val" reserveWidth {...info} />
                  ) : null;
                })()}
                {/* Slider range input */}
                {data.registryType === 'slider' && row.settingKey === 'value' && (
                  <input
                    type="range"
                    className="shader-node__slider nodrag"
                    min={valueNum(data.values.min ?? def.defaultValues?.min ?? 0)}
                    max={valueNum(data.values.max ?? def.defaultValues?.max ?? 1)}
                    step={0.01}
                    value={valueNum(data.values.value ?? def.defaultValues?.value ?? 0.5)}
                    // bracket() FIRST: beginInteraction snapshots the state
                    // BEFORE the first mutation, so undo lands on the
                    // pre-scrub value (same order as DragNumberInput's own
                    // open-before-onChange and ColorNode's picker).
                    onChange={(e) => { bracket(); handleChange('value', e.target.value); }}
                    // Prompt closes. The hook's 600 ms idle timer is the
                    // GUARANTEE the bracket cannot be left open; these end the
                    // entry sooner. Not onPointerDown — a click on the track is
                    // a real change. NB while a bracket is open an unpaired
                    // close from a sibling DragNumberInput click-to-edit
                    // (min/max sit right beside this slider) would steal its
                    // depth and the flood would return until the idle timer
                    // re-arms — DragNumberInput now owns its own close.
                    onPointerUp={closeBracket}
                    onPointerCancel={closeBracket}
                    onKeyUp={closeBracket}
                    onBlur={closeBracket}
                    title={String(valueNum(data.values.value ?? 0.5).toFixed(2))}
                  />
                )}
                {/* Inline setting from defaultValues — a whole number on an
                    int port AND on the Int node's own value row (rowHoldsInt). */}
                {row.settingKey && row.settingType === 'number' && !inputConnected && !(data.registryType === 'slider' && row.settingKey === 'value') && (
                  <DragNumberInput
                    compact
                    step={rowHoldsInt(def, row) ? 1 : undefined}
                    value={valueNum(data.values[row.settingKey] ?? def.defaultValues?.[row.settingKey] ?? 0)}
                    onChange={(v) => handleChange(row.settingKey!, rowHoldsInt(def, row) ? intLiteral(v) : v)}
                  />
                )}
                {/* The same swatch a colour OPERAND gets — see colorSwatch. */}
                {row.settingKey && row.settingType === 'color' && colorSwatch(row.settingKey)}
                {(row.settingType === 'vec3' || row.settingType === 'vec2') && row.vecBaseKey && (
                  <span className="shader-node__vec-group">
                    {(row.settingType === 'vec3' ? ['x', 'y', 'z'] : ['x', 'y']).map((axis) => {
                      const k = `${row.vecBaseKey}_${axis}`;
                      return (
                        <DragNumberInput
                          key={axis}
                          compact
                          value={valueNum(data.values[k] ?? def.defaultValues?.[k] ?? 0)}
                          onChange={(v) => handleChange(k, v)}
                        />
                      );
                    })}
                  </span>
                )}
                {/* Inline value for unconnected ports without defaultValues */}
                {showInlineValue && (
                  <DragNumberInput
                    compact
                    step={row.input?.dataType === 'int' ? 1 : undefined}
                    value={valueNum(data.values[row.input!.id] ?? 0)}
                    onChange={(v) => handleChange(row.input!.id, row.input?.dataType === 'int' ? intLiteral(v) : v)}
                  />
                )}
              </div>

              {/* Right side: the output socket (an output moves out of its row
                  when a designer socket override exists), labelled only for
                  the #8 exception — Data columns. */}
              <div className="shader-node__right">{rowOutput(row.output)}</div>
            </div>
          );
        })}
      </div>
      {/* Detached input sockets + their values (value follows its socket).
          `effDef`, not `def`: this loop bypassed the opt-in socket filter the
          rows above honour, so Data Stripes / Data Viz — whose designer moved
          every socket — drew their two hidden ramp-colour ports on a FRESH
          canvas node (as number boxes printing NaN for a hex) while the
          palette tile and the Node Designer hid them. Measured 2026-09-03. */}
      {effDef.inputs.map((inp) => {
        const off = sockOv[inp.id];
        // An edge-port node placed every socket above, designer override
        // included — reaching here too would mount the same handle twice.
        if (edgePorts || off == null) return null;
        const top = calcTop(off);
        const connected = connectedInputs.has(inp.id);
        const info = connected ? graphInfo.labelByHandle.get(inp.id) ?? null : null;
        return (
          <div key={`mv-${inp.id}`} style={{ display: 'contents' }}>
            {/* Same cell as the operator layout: an exposed ramp end is a
                COLOUR and gets the swatch, never a number box. */}
            <PortValueCell
              justify={rowsJustify}
              top={top}
              dataType={inp.dataType}
              connected={connected}
              edge={info && <LiveEdgeValue className="shader-node__edge-val" {...info} />}
              swatch={colorSwatch(inp.id)}
              value={valueNum(data.values[inp.id] ?? def.defaultValues?.[inp.id] ?? 0)}
              onNumber={(v) => handleChange(inp.id, v)}
              hideValue={inp.hideValue === true}
            />
            <TypedHandle
              type="target"
              position={Position.Left}
              id={inp.id}
              dataType={inp.dataType}
              label={inp.label}
              reveal={near}
              style={{ top }}
            />
          </div>
        );
      })}
      {/* Detached output sockets — every output the design moved, the first
          ('out') or a later one (keyed by its id). An edge-port node placed
          them all in the rail above. */}
      {!edgePorts && def.outputs.map((out) => {
        const off = sockOv[outputSocketKey(def.outputs, out)];
        if (off == null) return null;
        return (
          <TypedHandle
            key={`mo-${out.id}`}
            type="source"
            position={Position.Right}
            id={out.id}
            dataType={out.dataType}
            label={out.label}
            style={{ top: calcTop(off) }}
          />
        );
      })}
      </div>
      {/* Drag-reveal for a ROWS-layout node: hidden sockets float on the card's
          left edge. Unreachable today — the Image node, the only reveal client,
          reveals IN its own rail — and kept as a per-node opt-in
          (imageEdgePorts.test.ts pins the `!edgePorts` guard). */}
      {revealHidden && !edgePorts && (
        <RevealSockets
          ports={def.inputs.filter((inp) => !exposedInputs.has(inp.id))}
        />
      )}
      </div>
    </div>
  );
});
