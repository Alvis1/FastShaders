import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { contributingOutputs, defaultOutput, materialPartsMirrorPlanAcross, mirrorPlanKey, moduleSettingsOutput } from '@/utils/outputMaterials';
import { useAppStore } from '@/store/useAppStore';
import { t } from '@/i18n';
import { fillTemplate } from '@/utils/fillTemplate';
import { followShaderClock } from '@/utils/appClock';
import { rememberBunnyText } from '@/utils/builtinModelText';
import { ScrollArrow, useScrollArrows } from '@/components/Layout/ScrollArrows';
import { evalLog } from '@/eval/telemetry';
import { getNodeValues } from '@/types';
import type { AppNode, AppEdge } from '@/types';
import { usePersistedState } from '@/hooks/usePersistedState';
import {
  GEOMETRY_ROTATIONS,
  MARCH_WINDOW_GEOMETRY,
  LIGHT_PRESETS,
  RENDER_MODE_MESSAGE,
  SANDBOX_CSP,
  SHADER_CLOCK_MESSAGE,
  STAGE_MESSAGE,
  isPreviewStage,
  nextPreviewStage,
  SHADER_SWAP_MESSAGE,
  buildGeoAttr,
  buildPreviewShaderModule,
  buildTeapotAttr,
  decoderAssetUrl,
  flyPose,
  flySettings,
  getBunnyModelUrl,
  isModelGeometry,
  isTeapotGeometry,
  tslToPreviewHTML,
} from '@/engine/tslToPreviewHTML';
import { UNDO_KEY_EVENT, UNDO_KEY_MESSAGE } from '@/engine/undoKeyForward';
import type { CameraPosition, FlyPose, FlySettings, GeometryType, LightingMode, PreviewOptions, PreviewStage } from '@/engine/tslToPreviewHTML';
import {
  SUBDIVISION_DEFAULT,
  SUBDIVISION_STEPS,
  subdivisionAt,
  subdivisionIndex,
  validateSubdivision,
} from './subdivisionSteps';
import { shownGeometry, validateGeometry } from './previewGeometryPref';
import { BOOT_MESH_WAIT_MS, shouldWaitForBootMesh } from './bootMeshWait';
import { VR_RAW_CODE_CONFIRM_KEY, previewCodeIsGraphCodegen } from './vrPopupTrust';
import { holdsDocument, useColdRebuildKey, useDebounced, useSettledPreview } from './useSettledPreview';
import { cameraTarget, cameraTooClose, finiteVec3 } from './finiteVec3';
import { moduleIsTimeVarying, previewRendersContinuously } from './previewRenderMode';
import {
  assetFeedBytes,
  createQuietRebuild,
  moduleImageTextureBytes,
  overBudget,
  type RetainedTally,
} from './previewMemoryBudget';
import {
  createPreviewMesh,
  detectMeshKind,
  isBinaryKind,
  isSplatKind,
  preReadModelGate,
  MESH_DROP_HINT_KEY,
} from '@/utils/previewMesh';
import {
  meshRefusalMessage,
  decoderLoadMessage,
  splatHeadsetMessage,
  splatShDroppedMessage,
  MESH_KTX2_FALLBACK_KEY,
  MESH_KTX2_MISSING_KEY,
  MESH_CACHE_FULL_KEY,
} from '@/utils/previewMeshMessage';
import { loadDecoderPayload, type DecoderPayload } from '@/utils/meshDecoders';
import { PREVIEW_MODEL_FILE_EVENT, previewModelDropOf } from '@/utils/previewModelDrop';
import { GLB_IMPORT_KEYS } from '@/utils/glbImportCopy';
import { useGlbImport } from './useGlbImport';
import { useSplatGraphAsk } from './useSplatGraphAsk';
import { asksToClearForSplat } from '@/utils/splatGraphStart';
import { marchWindowRadius } from '@/utils/sdfPartition';
import { sinkModelIssue } from '@/utils/sinkModelFit';
import { litSplatCount } from '@/utils/splatLight';
import { sinkModelIssueText } from '@/utils/sinkModelCopy';
import { sanitizeMeshInventory, sanitizeSplatReport } from '@/utils/meshInventory';
import { MESH_HIGHLIGHT_EVENT, sanitizeHighlightNames, type MeshHighlightDetail } from '@/utils/meshHighlight';
import {
  bootGeometryWasCustom,
  loadPreviewMeshFromCache,
  MESH_CACHE_FULL_EVENT,
  meshCacheFullIdOf,
} from '@/utils/previewMeshCache';
import { connectedUniformNamesKey, ALL_UNIFORMS } from '@/utils/connectedUniforms';
import { evaluateEdgeSource, getTargetEdges, getUnwrappedEdges } from '@/engine/cpuEvaluator';
import { isSoundUniformName } from '@/utils/soundAnalysis';
import {
  GALEA_NODE_TYPE,
  galeaDocKey,
  galeaWiredMask,
  isGaleaUniformName,
  readGaleaDocKey,
  readGaleaSettings,
} from '@/utils/galeaOutputs';
import { useGaleaPump } from './useGaleaPump';
import { readSoundSettings } from '@/utils/soundSettings';
import { useSoundPump } from './useSoundPump';
import { SoundControl } from './SoundControl';
import { applyUniformDefaults, planUniformDefaults } from '@/utils/uniformDefaults';
import { safeJsonReviver } from '@/utils/safeJson';
import { graphToCode } from '@/engine/graphToCode';
import { collectImageAssets, inlineImageAssetsFromNodes } from '@/engine/imageAssets';
import { PREVIEW_ASSETS_MESSAGE, planPreviewAssetFeed } from '@/engine/previewAssetFeed';
import { postBakeAndWait, registerPreviewBaker } from './previewBake';
import type { BakeContext } from '@/utils/bakePlan';
import { NODE_REGISTRY } from '@/registry/nodeRegistry';
import { isZipFile } from '@/engine/projectImport';
import { requestShaderImport } from '@/utils/shaderDropRequest';
import { displayImageFileName } from '@/utils/imageNode';
import { isImageChannelHandle } from '@/utils/imageChannels';
import { platformWebGL2Reason } from '@/utils/feedbackReport';
import { PaletteColorPicker } from '@/components/inputs/PaletteColorPicker';
import { fullscreenElement } from '@/components/inputs/colorPickerModel';
import { DragNumberInput } from '@/components/NodeEditor/inputs/DragNumberInput';
import { SettingButton } from '@/components/inputs/SettingButton';
import { AnimClipMenu } from './AnimClipMenu';
import { FlySettingsMenu } from './FlySettingsMenu';
import { useLongPress } from '@/hooks/useLongPress';
import {
  extractUniforms, isOverridden, overriddenUniforms,
  clearUniformValue, clearUniformValues, seedBounds, fallbackBounds,
  sanitizeUniformValues, sanitizeUniformBounds,
  type UniformInfo, type UniformBounds,
} from '@/utils/uniformOverride';
import './ShaderPreview.css';

// The uniform-value rules live in a pure module so they are node-testable:
// this file has no test coverage (the vitest env is `node`, no jsdom), and the
// precedence between a tuned preview value and the graph's authored number is
// exactly the kind of thing that must not be decided in an untested .tsx.
/** Safari still exposes fullscreen only under the webkit-prefixed names. */
type FsElement = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };
type FsDocument = Document & { webkitExitFullscreen?: () => Promise<void> | void };

/**
 * A uniform slider's min or max: the ROLLING SWITCH every number field is
 * (DragNumberInput; owner, 2026-12-04), in its SMALL chrome size. A drag moves
 * the bound a whole 1 per step, as the arrows and a focused field's wheel do
 * (the number input's `step="any"` stepped by 1); a click types it (a dot
 * whatever the locale, `.` or `,`), written once on Enter or blur. A bound is
 * a preview preference, not graph state: no history (`history="none"`).
 */
function BoundInput({
  value,
  onCommit,
  title,
  className,
}: {
  value: number;
  onCommit: (n: number) => void;
  title: string;
  className?: string;
}) {
  return (
    <DragNumberInput
      small
      history="none"
      className={className}
      title={title}
      value={value}
      step={1}
      onChange={onCommit}
    />
  );
}

// validateGeometry + shownGeometry live in previewGeometryPref.ts: the stored
// preference is kept VERBATIM and the no-mesh fallback is DERIVED at render,
// because the mesh is restored asynchronously and writing the downgrade back
// destroyed the preference for good. See that module's header.

/** Middle-ellipsis so a long dropped-file name can't blow out the controls bar. */
function truncateMiddle(s: string, max: number): string {
  if (s.length <= max) return s;
  const half = Math.floor((max - 1) / 2);
  return `${s.slice(0, half)}…${s.slice(s.length - half)}`;
}

function validateLighting(v: string | null): LightingMode {
  // 'env' is only honoured while an env map is actually wired — the
  // effLighting derivation in the component falls back to studio otherwise,
  // so a persisted 'env' can't boot into a lightless void.
  if (v === 'studio' || v === 'moon' || v === 'laboratory' || v === 'none' || v === 'env') return v;
  return 'studio';
}

// bgColor is concatenated into the preview iframe HTML (`background="color:
// ${bgColor}"`). An imported project file controls it via fs:previewBgColor,
// so — like geometry/lighting above — it must be validated before use or a
// payload like `red"></a-scene><img src=x onerror=…>` would inject markup.
// Accept only hex, rgb()/rgba() with numeric content, or a bare CSS color
// keyword (letters only — no spaces/quotes/brackets to break out with).
const DEFAULT_BG_COLOR = '#808080';

/**
 * Whether AUTO mode can only ever yield WebGL2 here — derived from
 * PARENT-observable facts (no `navigator.gpu`, or the platform rule shared
 * with the feedback report), NEVER from the iframe's `fs:backend` report:
 * that report comes from the sandboxed document, which runs the loaded
 * shader (adversarial by project rule) and could forge it to pin the
 * WGSL/GLSL toggle inert with a false "WebGPU is not available" tooltip —
 * disabling exactly the diagnostic a user would reach for on a suspicious
 * shader. The report drives the button's LABEL only, the same display-only
 * trust `fs:anim` gets. Module-scope: none of these inputs change within a
 * session. (The one case the parent can't see — gpu exposed but the
 * pre-flight's adapter request failing — degrades to an unlocked toggle
 * whose "force" click is a harmless no-op, which is honest UX rather than
 * a forgeable lock.)
 */
const AUTO_IS_WEBGL2 = typeof navigator !== 'undefined'
  && (!('gpu' in navigator)
    || platformWebGL2Reason(
      navigator.userAgent || '',
      navigator.platform || '',
      navigator.maxTouchPoints || 0,
    ) !== null);
function isValidCssColor(v: string): boolean {
  // The length first: the value can come from a file, and a pattern that may
  // split a run of spaces two ways took seconds on 60,000 of them, per render.
  return v.length <= 64 && (
    /^#[0-9a-fA-F]{3,8}$/.test(v) ||
    /^rgba?\([\d.,\s%]+\)$/.test(v) ||
    /^[a-zA-Z]{3,20}$/.test(v));
}
/** `fs:previewStage`: one of the three backdrops, else none (the 3D view as
 *  it was before backdrops existed). A viewing preference, never in a project
 *  file, and removed by the study clean slate. */
function validateStage(v: string | null): PreviewStage {
  return isPreviewStage(v) ? v : 'none';
}

/** What the background button says: what is on, and what a click brings. */
const STAGE_TITLES: Record<PreviewStage, string> = {
  none: 'Background: plain colour. Click for a checker room',
  room: 'Background: checker room around the object, with its X, Y and Z axes. Click for a grid in metres',
  grid: 'Background: grid in metres through the object’s centre, with its X, Y and Z axes. Click for the plain colour',
};

/** The background button's list, in its click order (`nextPreviewStage`). */
const STAGE_OPTIONS: readonly { value: PreviewStage; label: string }[] = [
  { value: 'none', label: 'Plain colour' },
  { value: 'room', label: 'Checker room' },
  { value: 'grid', label: 'Grid' },
];

/** The background button's icon: what is shown NOW. 16 px, stroked in the
 *  button's own text colour, so it follows the theme. */
function StageIcon({ stage }: { stage: PreviewStage }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true">
      {stage === 'room' && (
        <>
          <rect x="5" y="4" width="6" height="6" />
          <path d="M1.5 1.5 5 4M14.5 1.5 11 4M1.5 14.5 5 10M14.5 14.5 11 10" />
          <path d="M6.5 10.8 5.6 14.5M9.5 10.8 10.4 14.5M3.6 12.3H12.4" strokeWidth="0.8" />
        </>
      )}
      {stage === 'grid' && (
        <>
          <path d="M4 7.5H12L15 14H1Z" />
          <path d="M8 7.5V14M6 7.5 4.6 14M10 7.5 11.4 14M2.8 10.2H13.2M2 12H14" strokeWidth="0.8" />
          <path d="M8 6V1.5M8 1.5 6.8 2.9M8 1.5 9.2 2.9" />
        </>
      )}
      {stage === 'none' && (
        <>
          <rect x="1.5" y="2.5" width="13" height="11" />
          <path d="M3 12 13 4" strokeWidth="0.8" />
        </>
      )}
    </svg>
  );
}

function validateBgColor(v: string | null): string {
  if (v && isValidCssColor(v)) return v;
  return DEFAULT_BG_COLOR;
}


/**
 * How long the generated TSL must hold still before the preview iframe is
 * rebuilt. Long enough to swallow a pointermove stream from a value scrub,
 * short enough to still feel like live editing on a deliberate edit.
 */
const PREVIEW_REBUILD_DEBOUNCE_MS = 200;

/** Failsafe: never leave the "Compiling…" overlay up longer than this. */
const COMPILE_OVERLAY_TIMEOUT_MS = 12000;

/** How long a preview drop notice stays up (it also has a ✕). Matches the
 *  canvas import one-liner. It was 6 s, which a model-too-large sentence with
 *  advice in it could not be read in. */
const DROP_NOTICE_MS = 12000;


/**
 * Master switch for the shader HOT-SWAP path (see the previewHtml memo's
 * dep classification, and SHADER_HOT_SWAP_SCRIPT in tslToPreviewHTML.ts).
 *
 * Flip it to `false` and the module text rejoins the cold rebuild key, i.e.
 * every shader edit swaps `srcDoc` exactly as it did before this existed.
 * That is the fallback the whole design is built to be able to fall back TO:
 * the hot path can only ever be an optimisation over a document rebuild, so
 * one constant has to be able to take it away.
 */
const HOT_SWAP_ENABLED = true;

/**
 * How long a hot swap may go un-acked before the "Updating shader…" pill
 * appears. A landed swap acks in tens of milliseconds, so in the ordinary case
 * nothing is drawn at all — the delay is what keeps a live picture from
 * strobing a status pill on every debounced keystroke, while still refusing to
 * stay silent when a swap really is slow or lost.
 */
const HOT_SWAP_PILL_DELAY_MS = 500;

/**
 * How long an un-acked hot swap has before the parent gives up and rebuilds
 * the document for real.
 *
 * This timer is the ONLY thing standing between a lost `fs:shader` message and
 * the worst failure this feature can produce: the previous picture left on
 * screen, looking perfectly correct, while the code panel shows something else.
 * So it must never be cleared by anything short of the gen-tagged ack (see the
 * message handler) — an untagged fs:preview-error, which the overlay's
 * console.error mirror fires for all sorts of unrelated noise, is not proof
 * that the swap landed.
 */
const HOT_SWAP_ACK_TIMEOUT_MS = 6000;

/**
 * Minimum gap between two `fs:previewRotation` writes — see `persistRotation`.
 * The stage reports a moved turntable every 200 ms, forever, so this is the
 * only thing bounding a spinning preview's localStorage traffic.
 */
const ROTATION_PERSIST_MS = 2000;

/**
 * How long a SLIDER's localStorage write waits for the drag to settle
 * (`usePersistedState`'s `debounceMs`). Both call sites are range inputs, which
 * fire `input` per frame: without this, `fs:previewSubdivision` and a whole
 * `JSON.stringify` of `fs:previewUniformValues` went to disk ~60×/s for the
 * length of every scrub. The VALUE stays live in state, so the preview, the
 * sliders and the uniform push are unchanged — only the write is deferred.
 *
 * Deliberately short: `exportShader.ts` reads both keys back out of
 * localStorage when it builds the project block, so an export inside the window
 * would embed the previous number. The timer starts at the last pointer MOVE,
 * before the release, and reaching the toolbar costs far more than this.
 */
const SLIDER_PERSIST_MS = 300;

function loadVec3(key: string, reject?: (p: CameraPosition) => boolean): CameraPosition | null {
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      // Finite, not merely numbers: a stored `{"x":1e999}` parses to Infinity,
      // and the turntable's mod360 turns that into NaN (finiteVec3.ts).
      const p = finiteVec3(JSON.parse(raw, safeJsonReviver));
      if (p) {
        if (reject?.(p)) {
          try { localStorage.removeItem(key); } catch { /* */ }
          return null;
        }
        return p;
      }
    }
  } catch { /* */ }
  return null;
}

function loadCameraPos(): CameraPosition | null {
  // Reject origin-ish values — a prior bug saved (0,0,0) every frame by
  // reading the camera-entity wrapper instead of the camera itself.
  // Restoring that would place the camera inside the mesh.
  return loadVec3('fs:previewCameraPos', cameraTooClose);
}

function loadRotation(): CameraPosition | null {
  return loadVec3('fs:previewRotation');
}

/** Where the fly-through camera was left (`fs:previewFlyPose`), validated like
 *  every stored camera value: a `.fastshader` cannot write it, but a stale or
 *  hand-edited one is still never coerced. Junk is removed. */
function loadFlyPose(): FlyPose | null {
  adoptLegacyFlyKeys();
  try {
    const raw = localStorage.getItem(FLY_POSE_KEY);
    if (!raw) return null;
    const pose = flyPose(JSON.parse(raw, safeJsonReviver));
    if (!pose) localStorage.removeItem(FLY_POSE_KEY);
    return pose;
  } catch {
    return null;
  }
}
const FLY_POSE_KEY = 'fs:previewFlyPose';
/** The two keys' names until 2026-11-21, when the mode was renamed from FPV
 *  to Fly. Read ONCE: a value is moved to its new key only when that key is
 *  empty (it is then validated on read like any stored value), and the old
 *  key is always removed. The study clean slate removes both names. */
const LEGACY_FLY_KEYS: ReadonlyArray<readonly [string, string]> = [
  ['fs:previewFpv', 'fs:previewFly'],
  ['fs:previewFpvPose', 'fs:previewFlyPose'],
];
let legacyFlyKeysAdopted = false;
function adoptLegacyFlyKeys(): void {
  if (legacyFlyKeysAdopted) return;
  legacyFlyKeysAdopted = true;
  try {
    for (const [legacy, key] of LEGACY_FLY_KEYS) {
      const old = localStorage.getItem(legacy);
      if (old === null) continue;
      if (localStorage.getItem(key) === null) localStorage.setItem(key, old);
      localStorage.removeItem(legacy);
    }
  } catch { /* storage unavailable: nothing to adopt */ }
}
/** The fly-through's speed and field of view (`fs:previewFlySettings`, the Fly
 *  button's right-click menu): a viewing preference, clamped on read by
 *  `flySettings` (junk fields take their defaults), never in a project file;
 *  removed by the study clean slate with the other Fly keys. */
const FLY_SETTINGS_KEY = 'fs:previewFlySettings';
function loadFlySettings(): FlySettings {
  try {
    const raw = localStorage.getItem(FLY_SETTINGS_KEY);
    return flySettings(raw ? JSON.parse(raw, safeJsonReviver) : null);
  } catch {
    return flySettings(null);
  }
}
/** Fly mode on/off — `'true'` exactly, anything else is off. A study's clean
 *  slate removes it with the pose (EvalGate), so no participant inherits it. */
const FLY_ON_KEY = 'fs:previewFly';
function loadFlyOn(): boolean {
  adoptLegacyFlyKeys();
  try { return isTrueFlag(localStorage.getItem(FLY_ON_KEY)); } catch { return false; }
}

/** A stored on/off flag that defaults to OFF (turntable, FPS readout, in-place). */
const isTrueFlag = (v: string | null): boolean => v === 'true';

/** Placeholder until the first stats report (~250 ms) so the chip is never blank. */
const STATS_PLACEHOLDER = '— FPS · — ms';

/**
 * What the iframe's `gltf-anim` component reports about the loaded model. Null
 * whenever the current preview has no playable clip — a primitive, an OBJ, or a
 * glTF that ships geometry only — which is also what hides the whole animation
 * cluster and its timeline.
 */
interface AnimInfo {
  /** Clip length in seconds. Always > 0 — a zero-length clip reports has:false. */
  duration: number;
  /**
   * Whether the clip HAS root translation to remove. A spinning turbine or a
   * morph-only blink has none, so the in-place toggle is disabled rather than
   * left as a button that silently does nothing.
   */
  canInPlace: boolean;
  name: string;
  /** Index of the clip currently playing, within `clips`. */
  clip: number;
  /** Every clip in the file. Picked from the play button's context menu. */
  clips: string[];
}

// Animation playback defaults to ON: a dropped model that carries an animation
// and then sits perfectly still reads as the file being broken, not as the
// preview being paused. In-place defaults to OFF — the authored motion is what
// the file says, and pinning it is the opt-in.
function validateAnimPlaying(v: string | null): boolean {
  return v !== 'false';
}

// Both maps are adversarial: projectImport writes them straight out of an
// imported project block. The bounds map was a bare CAST while its sibling had
// a per-entry whitelist — `{min:'abc'}` makes the slider's step NaN and
// `{min:5,max:0}` leaves a control that cannot move.
function validateUniformBounds(raw: string | null): Record<string, UniformBounds> {
  return raw ? sanitizeUniformBounds(JSON.parse(raw, safeJsonReviver)) : {};
}

function validateUniformValues(raw: string | null): Record<string, number | string> {
  return raw ? sanitizeUniformValues(JSON.parse(raw, safeJsonReviver)) : {};
}

/**
 * Module-level OBJ text cache: each model is fetched at most once per session
 * (teapot ~256KB, bunny ~3.1MB). The PARENT does this fetch because it runs
 * in the app's real origin where CORS never applies — the sandboxed preview
 * iframe's opaque origin turns the same request into a CORS fetch that
 * generic hosts reject (the deploy-only teapot/bunny failure). The text is
 * fed to the iframe via postMessage (fs:obj-model). A failed fetch is
 * evicted so a transient network error can retry on the next iframe load.
 */
const objTextCache = new Map<'bunny', Promise<string>>();
function fetchObjText(geometry: 'bunny'): Promise<string> {
  let p = objTextCache.get(geometry);
  if (!p) {
    p = fetch(getBunnyModelUrl()).then(async (r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status} fetching model`);
      const text = await r.text();
      // EXPORT's "Export with model" button writes the bunny from this
      // text, synchronously (engine/builtinModelObj.ts).
      rememberBunnyText(text);
      return text;
    });
    p.catch(() => objTextCache.delete(geometry));
    objTextCache.set(geometry, p);
  }
  return p;
}

/**
 * The Sound node's analyser settings, as a VALUE-stable string — plus, via the
 * empty string, whether the graph contains a Sound node at all.
 *
 * It took a `registryType` while there were two live-audio nodes declaring the
 * same `smoothing`/`gain` sockets. The Audio Input node was folded into the
 * Sound node on 2026-09-08 (`registry/legacyNodeTypes.ts` migrates the type),
 * so there is one kind to ask about and the parameter would only be a way to
 * ask for a node that cannot exist.
 *
 * See the call site for why this returns a joined string rather than an object,
 * and why absent keys are spelled `NaN` rather than `''`.
 */
/**
 * The first Galea node's stored settings and its wired outputs as ONE
 * value-comparable string, or '' when the graph holds none — a narrow
 * selector, so a drag re-renders nothing. First in array order, the singleton
 * rule's own choice (`findSingletonNode`). The wired mask is the LAST part.
 */
function galeaSettingsKey(s: { nodes: AppNode[]; edges: AppEdge[] }): string {
  const n = s.nodes.find((x) => x.data.registryType === GALEA_NODE_TYPE);
  if (!n) return '';
  return `${galeaDocKey(readGaleaSettings(getNodeValues(n)))}|${galeaWiredMask(s.edges, n.id)}`;
}

function liveAudioSettingsKey(s: { nodes: AppNode[]; edges: AppEdge[] }): string {
  const n = s.nodes.find((x) => x.data.registryType === 'soundNode');
  if (!n) return '';
  const v = getNodeValues(n);
  // `smoothing` is an exposed socket, but unlike `gain` it cannot be resolved
  // in the shader: it sets the AnalyserNode's smoothingTimeConstant, which
  // lives on the CPU in the audio thread. So a wired edge is resolved by
  // EVALUATING its upstream chain on the CPU — the same evaluator that drives
  // the node-card previews. That means it follows constants, sliders and
  // arithmetic, and reads 0 for GPU-only sources (uv, position) which have no
  // CPU value; the alternative was a socket that silently did nothing.
  // Guarded on the edge existing, so a graph that doesn't wire it pays one
  // lookup rather than a graph walk on every store notify.
  //
  // getTargetEdges, NOT raw s.edges: with the smoothing feeder inside a
  // COLLAPSED group the raw scan sees a boundary edge whose source is the
  // GROUP id, and evaluateNodeOutput on a group node returns nothing — the
  // wire silently stops setting smoothingTimeConstant the moment its frame is
  // collapsed. getTargetEdges reports the real producer. The `source !== n.id`
  // self-edge guard stays (a node feeding its own smoothing would recurse).
  let smoothing: string | number | undefined = v.smoothing;
  const se = getTargetEdges(s.nodes, s.edges, n.id).find(
    (x) => x.targetHandle === 'smoothing' && x.source !== n.id,
  );
  if (se) {
    // Per-SOCKET: a wire from an HSL node's Lightness must set
    // smoothingTimeConstant from L, not from channel 0's Hue.
    const out = evaluateEdgeSource(se, s.nodes, s.edges, 0);
    if (out && out.length > 0 && Number.isFinite(out[0])) smoothing = out[0];
  }
  return `${smoothing ?? NaN}|${v.gain ?? NaN}`;
}

export function ShaderPreview() {
  /**
   * The generated TSL SETTLED, together with the nodes it was generated from
   * (settledPreview.ts tells the race, the rule and the measurements), and the
   * ONLY form this panel renders from: it is the module the iframe is actually
   * running, so the Uniforms overlay describes the shader on screen.
   * Trailing-debounced, and the first code after a whole-graph replacement
   * settles at once. Fed by a store SUBSCRIPTION, not a selector: the raw
   * `previewCode` moves per pointermove during a value scrub, and a selector
   * re-rendered this whole panel at that rate only for the debounce to discard
   * it. The one reader of the raw value, `handleOpenVR`, takes it at the
   * gesture. `settlePendingPreview` is the cold rebuild's (`useColdRebuildKey`).
   */
  const { settled: settledPreview, settlePending: settlePendingPreview } = useSettledPreview({
    getState: useAppStore.getState,
    subscribe: useAppStore.subscribe,
    delayMs: PREVIEW_REBUILD_DEBOUNCE_MS,
    events: window,
  });
  const debouncedPreviewCode = settledPreview.code;
  /**
   * The settled pair for the three CLOSURES that plan an asset feed from its
   * nodes (the document memo, the hot swap, the load-time replay), each
   * reading it when it RUNS: those nodes are the ONE source the feed plans from
   * (the previewModule comment says why never the live store). Read through
   * this ref and never named by a closure: every closure created in one render
   * shares ONE context holding each variable any of them names, so a closure
   * naming the nodes made every callback of that render keep them, and a
   * memoized one (`handleOpenVR`, …) kept a replaced graph's images reachable
   * long after the history had let go (a heap probe, 2026-10-09: 51.9 MB
   * against 21.9 MB). Written during render (a ref mirror refreshed on every
   * render), so the document memo reads this render's pair.
   */
  const settledRef = useRef(settledPreview);
  settledRef.current = settledPreview;
  const shaderName = useAppStore((s) => s.shaderName);
  const language = useAppStore((s) => s.language);
  const previewMesh = useAppStore((s) => s.previewMesh);
  const setPreviewMesh = useAppStore((s) => s.setPreviewMesh);
  // The top bar's WGSL/GLSL toggle (session-only store flag — see useAppStore).
  const forceWebGL2 = useAppStore((s) => s.previewForceWebGL2);
  const setPreviewForceWebGL2 = useAppStore((s) => s.setPreviewForceWebGL2);
  /**
   * Which renderer the CURRENT preview document reported at boot
   * (`fs:backend`, posted from the pre-flight's boot()). LABEL-ONLY — the
   * report is untrusted (see AUTO_IS_WEBGL2) and a forced document's own
   * accurate 'webgl2' report would otherwise mislock the toggle for the
   * whole rebuild window after unforcing. Last-known-wins across rebuilds:
   * the fresh document re-reports at scene boot, and keeping the stale value
   * in the gap stops the label flickering on every shader edit. Null only
   * before the very first report.
   */
  const [activeBackend, setActiveBackend] = useState<'webgpu' | 'webgl2' | null>(null);
  // Locked = auto mode already yields WebGL2, so the toggle has nothing to
  // switch (Safari / no navigator.gpu) — derived from AUTO_IS_WEBGL2, never
  // from the report. Locked rather than hidden: a control that vanishes
  // per-browser reads as a regression, one that explains itself on hover
  // doesn't. aria-disabled, not disabled — WebKit skips the native tooltip
  // on a genuinely disabled control (the WorkFolder rule).
  const backendLocked = !forceWebGL2 && AUTO_IS_WEBGL2;
  // The label folds AUTO_IS_WEBGL2 in too, so Safari reads GLSL from the
  // first frame instead of flashing a WGSL prediction until the report.
  const backendIsGlsl = forceWebGL2 || AUTO_IS_WEBGL2 || activeBackend === 'webgl2';

  // Material settings from the output node. Narrow selector: a position/
  // selection-only store notify replaces the node OBJECT but keeps its .data
  // (and thus materialSettings) reference — Object.is bails, so this panel
  // no longer re-renders on every drag pointermove the way the old
  // whole-array nodes/edges subscriptions made it.
  //
  // `moduleSettingsOutput`, not `findDefaultOutput`: these four keys are
  // written at MODULE level, so they belong to the untargeted Output when one
  // exists (D1) — a targeted Output's Transparent/Side must not be applied to
  // every mesh the module touches.
  const rawMaterialSettings = useAppStore((s) =>
    (moduleSettingsOutput(s.nodes)?.data as
      { materialSettings?: PreviewOptions['materialSettings'] } | undefined)?.materialSettings,
  );
  // A Raymarch Output with its Field OR Density wired REPLACES the Output in
  // emission (`drivingMarchOutput`). While it drives: the material is
  // double-sided (the march starts at the camera on a back face, so zooming
  // inside the window still shows the shape), the preview renders through the
  // node's own WINDOW SPHERE (MARCH_WINDOW_GEOMETRY = 'marchSphere', radius =
  // the node's Window setting) — the dropdown's first entry while it drives.
  // The dropdown is NOT parked: the march runs in object space from each
  // front-face fragment, so any other model is a window too (the field seen
  // through that surface), and picking one is the user's call (`marchModel`).
  // Folded to a boolean so a position-only notify cannot re-render this panel.
  // The driving Raymarch Output's Window radius, or null when nothing drives —
  // a NUMBER, so a position-only notify cannot re-render this panel.
  //
  // getUnwrappedEdges is the ctx-memoized form of unwrapCollapsedGroupEdges
  // (PreviewLink and EdgeInfoCard read it the same way): same array, but O(1)
  // once the shared per-graph ctx exists — which the ShaderNode selectors in
  // this very notification round build anyway. The raw builder walks the whole
  // graph and allocates two Sets and two arrays per call the moment any group
  // is collapsed, and this selector runs on EVERY store notification. Read-only
  // here — it is the ctx's own array.
  const marchWindow = useAppStore((s) => marchWindowRadius(s.nodes, getUnwrappedEdges(s.nodes, s.edges)));
  const sdfDrives = marchWindow !== null;
  const materialSettings = useMemo(
    () => (sdfDrives ? { ...rawMaterialSettings, side: 'double' as const } : rawMaterialSettings),
    [rawMaterialSettings, sdfDrives],
  );

  // Connected property-uniform names, folded to a primitive key so only a real
  // membership change re-renders; the O(N+E) scan runs once per store notify
  // for this single component. The rule itself — including the emitted-vs-
  // stored name collision handling — lives in utils/connectedUniforms (pure,
  // tested). `nodeVarNames` comes from the same graphToCode pass that produced
  // `previewCode`, so the names it yields describe the same module.
  const connectedPropNamesKey = useAppStore((s) =>
    connectedUniformNamesKey(s.nodes, s.edges, s.nodeVarNames),
  );

  // All preview prefs re-read on `fs:project-imported` — a project file
  // carries them, and the overlay + iframe srcDoc inputs must pick up the
  // imported values without a page reload.
  const [geometry, setGeometry] = usePersistedState('fs:previewGeometry', validateGeometry, { reloadOnProjectImport: true });
  // The stored preference is kept verbatim; what the pane SHOWS is derived
  // ONCE, for the document, the `<select>` and the Subd gate alike, so picker
  // and viewport cannot disagree — see previewGeometryPref.ts.
  const geometryShown = shownGeometry(geometry, previewMesh !== null);
  // While a Raymarch Output drives: the model picked to march through instead
  // of its window sphere, null = the window. SESSION-ONLY — every session (and
  // every graph that starts driving) opens on the window the node was tuned
  // for; a pick also becomes the ordinary Model choice, so it stays when the
  // march stops.
  const [marchModel, setMarchModel] = useState<GeometryType | null>(null);
  const marchShown: GeometryType =
    marchModel === null ? MARCH_WINDOW_GEOMETRY : shownGeometry(marchModel, previewMesh !== null);
  // What the iframe actually renders: the shown choice, or — while a Raymarch
  // Output drives — its window sphere or the model picked in its place.
  const previewGeometry: GeometryType = marchWindow !== null ? marchShown : geometryShown;
  // Does the output node that DRIVES the shader fit the object on screen
  // (utils/sinkModelFit.ts — a material on a splat, a march through a splat, a
  // march over a model's per-mesh Outputs, a Splat Output with no splat)? A
  // string selector over the same unwrapped edges, so a position-only notify
  // re-renders nothing; the common case returns before building anything.
  const splatLoaded = previewMesh !== null && isSplatKind(previewMesh.kind);
  const sinkIssue = useAppStore((s) =>
    sinkModelIssue(s.nodes, getUnwrappedEdges(s.nodes, s.edges), { geometry: previewGeometry, splatLoaded }),
  );
  // Tell the node editor whether the loaded model is what is SHOWN, so
  // import-built index sections sleep on a primitive (session-only; emission
  // never reads it — see shownPreviewMesh).
  const setPreviewShowsModel = useAppStore((s) => s.setPreviewShowsModel);
  useEffect(() => setPreviewShowsModel(previewGeometry === 'custom'), [previewGeometry, setPreviewShowsModel]);
  const [playing, setPlaying] = usePersistedState('fs:previewPlaying', isTrueFlag, { reloadOnProjectImport: true });
  const [lighting, setLighting] = usePersistedState('fs:previewLighting', validateLighting, { reloadOnProjectImport: true });

  // The env-lighting entry in the Light dropdown exists only while an
  // environment map is wired to the Output node's `env` socket. The selector
  // returns a cheap STRING (the image's honest display name, '' when unwired,
  // 'Environment' for a non-image env source such as a constant colour, and
  // for an image wired from an Alpha/R/G/B socket, which graphToCode emits as
  // a scalar `vec3(imageN.a)` ambient rather than IBL) so a
  // position-only graph notify bails on Object.is instead of re-rendering the
  // whole preview — the SoundNode/edgeValueLabel subscription pattern.
  const envMapName = useAppStore((s) => {
    // The DEFAULT output. An env map wired to a TARGETED one lights only that
    // mesh, so naming the Light dropdown after it would misdescribe the scene
    // — which is exactly what `defaultOutput` answers (null when every Output
    // names a mesh, so the entry simply does not appear).
    const out = defaultOutput(s.nodes);
    // getTargetEdges, NOT raw s.edges: a feeder inside a COLLAPSED group is
    // reached through a rewritten boundary edge whose source is the group id,
    // so a raw scan finds an edge whose `source` node has no registry def and
    // reports the generic 'Environment' (or nothing) instead of the image's
    // name. Same fix as OutputNode's edge-value labels.
    const edge = out
      ? getTargetEdges(s.nodes, s.edges, out.id).find((e) => e.targetHandle === 'env')
      : undefined;
    if (!edge) return '';
    const src = s.nodes.find((n) => n.id === edge.source);
    if (!src) return '';
    if (src.data.registryType !== 'imageNode' || isImageChannelHandle(edge.sourceHandle)) return 'Environment';
    const v = getNodeValues(src);
    return displayImageFileName(v.fileName, v.imageB64) || 'Environment';
  });

  // 'env' with no map attached would bake the EMPTY light rig — a black
  // void. Render/post/bake from the effective mode, and normalize the stored
  // pref once the map is gone so the dropdown never points at a missing
  // option.
  const effLighting: LightingMode = lighting === 'env' && !envMapName ? 'studio' : lighting;
  useEffect(() => {
    if (lighting === 'env' && !envMapName) setLighting('studio');
  }, [lighting, envMapName, setLighting]);
  // debounceMs: the Subd control is a range input — see SLIDER_PERSIST_MS.
  const [subdivision, setSubdivision] = usePersistedState('fs:previewSubdivision', validateSubdivision, { reloadOnProjectImport: true, debounceMs: SLIDER_PERSIST_MS });
  const [bgColor, setBgColor] = usePersistedState('fs:previewBgColor', validateBgColor, { reloadOnProjectImport: true });
  // The backdrop: a viewing preference only, so no project import moves it.
  const [stage, setStage] = usePersistedState('fs:previewStage', validateStage);

  // Restore the previous session's dropped mesh from the IndexedDB cache. The
  // stored 'custom' survives the async read (previewGeometryPref.ts), so the
  // `setGeometry('custom')` below is normally a no-op: it re-selects the model
  // only for a path that moved the preference while the bytes stayed cached.
  // A zip import or a drop can land first (both are synchronous); either wins.
  //
  // It also SETTLES the boot hold (bootMeshWait.ts) on EVERY exit path — a
  // read that finds nothing or fails included — or the document would be held
  // back for a mesh that is never coming.
  const [bootMeshSettled, setBootMeshSettled] = useState(false);
  useEffect(() => {
    if (useAppStore.getState().previewMesh) { setBootMeshSettled(true); return; }
    let cancelled = false;
    // The cap (see BOOT_MESH_WAIT_MS): a blocked or absent IndexedDB resolves
    // only on `idbSafe`'s own 5 s timeout, and an empty pane for that long is
    // worse than the throwaway document this avoids.
    const cap = window.setTimeout(() => { if (!cancelled) setBootMeshSettled(true); }, BOOT_MESH_WAIT_MS);
    void loadPreviewMeshFromCache()
      .then((mesh) => {
        if (cancelled || !mesh) return;
        if (useAppStore.getState().previewMesh) return;
        // persist:false — these bytes came straight OUT of the cache.
        useAppStore.getState().setPreviewMesh(mesh, { persist: false });
        if (bootGeometryWasCustom()) setGeometry('custom');
      })
      // `finally`, not a second `then`: `loadPreviewMeshFromCache` resolves on
      // every failure path by contract, but a throw ANYWHERE above (a store
      // write, setGeometry) must still release the hold.
      .finally(() => {
        if (cancelled) return;
        window.clearTimeout(cap);
        setBootMeshSettled(true);
      });
    return () => { cancelled = true; window.clearTimeout(cap); };
  }, [setGeometry]);

  /**
   * Hold the FIRST document back while that read is in flight, so a boot with
   * a dropped model builds ONE document and it is already the model's — rather
   * than attaching a sphere document and rewriting `srcdoc` on it mid-load.
   * The whole rule, and the bug it closes, is in bootMeshWait.ts.
   *
   * Derived per render, never captured: a drop landing during the hold ends it
   * through `previewMesh` without waiting for the cap. The gates read
   * `waitingForBootMesh` (below `coldDocKey`), which also holds the first
   * document while its cold key is being adopted (`holdsDocument`).
   */
  const bootMeshHeld = shouldWaitForBootMesh(
    bootGeometryWasCustom(),
    previewMesh !== null,
    bootMeshSettled,
  );

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  // Horizontal overflow of the top control bar — see the bar's own comment.
  const ctlRef = useRef<HTMLDivElement>(null);
  const ctlArrows = useScrollArrows(ctlRef);
  // Wheel over the bar scrolls it sideways: it is one line tall, so a vertical
  // wheel there has nothing else it could mean, and a trackpad's horizontal
  // component is added on top rather than replaced (a two-finger sideways
  // swipe must not be cancelled out by the deltaY mapping). Non-passive, so
  // preventDefault can stop the gesture from also scrolling an ancestor.
  useEffect(() => {
    const el = ctlRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return; // leave browser/page zoom alone
      const dx = e.deltaX + e.deltaY;
      if (dx === 0) return;
      // Only claim the gesture when there is somewhere to go, or the bar
      // swallows a wheel that should have reached the page.
      const max = el.scrollWidth - el.clientWidth;
      if (max <= 0) return;
      const next = Math.max(0, Math.min(max, el.scrollLeft + dx));
      if (next === el.scrollLeft) return;
      e.preventDefault();
      el.scrollLeft = next;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);
  const rootRef = useRef<HTMLDivElement>(null);

  // Fullscreen toggle for the whole preview pane (controls + canvas + property
  // sliders stay visible). The iframe already carries `allow="fullscreen *"`,
  // but nothing ever *triggered* fullscreen — A-Frame's own vr-mode-ui button
  // is disabled for the editor preview, so there was no affordance at all. We
  // fullscreen the parent-owned root element (not the sandboxed iframe), so no
  // Permissions-Policy delegation is involved; Safari needs the webkit-prefixed
  // request/exit/element APIs, hence the fallbacks below.
  const [isFullscreen, setIsFullscreen] = useState(false);
  useEffect(() => {
    const onChange = () => setIsFullscreen(fullscreenElement() === rootRef.current);
    document.addEventListener('fullscreenchange', onChange);
    document.addEventListener('webkitfullscreenchange', onChange);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      document.removeEventListener('webkitfullscreenchange', onChange);
    };
  }, []);
  const handleToggleFullscreen = useCallback(() => {
    const el = rootRef.current as FsElement | null;
    if (fullscreenElement()) {
      (document.exitFullscreen ?? (document as FsDocument).webkitExitFullscreen)?.call(document);
    } else if (el) {
      (el.requestFullscreen ?? el.webkitRequestFullscreen)?.call(el);
    }
  }, []);

  // ── Model animation ────────────────────────────────────────────────────
  // A-Frame core has no animation-mixer, so an animated glTF used to load as a
  // static rest-pose mesh. The iframe's `gltf-anim` component owns the mixer
  // and this half owns the controls: a play/pause + in-place pill and the
  // scrubber between the two existing clusters.
  const [animInfo, setAnimInfo] = useState<AnimInfo | null>(null);
  const [animPlaying, setAnimPlaying] = usePersistedState('fs:previewAnimPlaying', validateAnimPlaying);
  const [animInPlace, setAnimInPlace] = usePersistedState('fs:previewAnimInPlace', isTrueFlag);

  /**
   * FPS / frame-time readout over the viewport's top-right corner. The iframe
   * owns the render loop and therefore the measurement (`fs-stats`); this half
   * only asks for it and paints the number — the same split podest uses.
   *
   * The readout is written IMPERATIVELY into a ref'd node rather than held in
   * state: reports land ~4x/s and routing them through React would re-render
   * this whole panel at that rate, the same reason the scrubber thumb and the
   * mic meter are hand-written.
   */
  const [showStats, setShowStats] = usePersistedState('fs:previewStats', isTrueFlag);
  const statsRef = useRef<HTMLDivElement>(null);
  const showStatsRef = useRef(showStats);
  /**
   * The last `continuous` posted as `fs:render-mode` (previewRenderMode.ts),
   * for the mount-once message handler's replay on fs:preview-ready. Starts
   * true, the side a fresh document is already on.
   */
  const renderContinuousRef = useRef(true);
  /**
   * The `fs:geometry` message the stage should be showing (the geometry
   * effect's last one), for the same replay on fs:preview-ready; null while a
   * model is on either side of the change, which is a cold rebuild's to bake.
   *
   * Geometry is the ONE document input read off the GRAPH (a driving SDF
   * Output's window sphere and its Window radius), and the stored graph is
   * seeded by App's mount effect, AFTER the first document was baked from an
   * empty store and BEFORE its iframe exists: that post went nowhere, nothing
   * sent it again, and every reload drew the march through the plain radius-1
   * sphere until something rebuilt the document (measured 2026-12-11: Window
   * 20, stage radius 1 after each reload). A post made while a fresh document
   * is still booting is lost the same way, since the bridge listens only once
   * its scene exists.
   */
  const geometryMessageRef = useRef<Record<string, unknown> | null>(null);

  const timelineRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  /**
   * Last time the iframe reported, in seconds. Survives an iframe REBUILD (a
   * shader edit swaps srcDoc, so the model reloads and the mixer restarts at
   * 0) — without it, editing a node while an animation runs would snap the
   * model back to frame 0 on every keystroke's debounce.
   */
  const animTimeRef = useRef(0);
  /** Mirror of the two toggles for the mount-once message handler. */
  const animStateRef = useRef({ playing: animPlaying, inPlace: animInPlace });
  const animInfoRef = useRef<AnimInfo | null>(null);
  /** True while the user is dragging the scrubber — incoming times are ignored. */
  const scrubbingRef = useRef(false);
  useEffect(() => { animInfoRef.current = animInfo; }, [animInfo]);

  /**
   * Which clip to play. Held in a REF, not persisted: an index means nothing
   * across models (clip 3 of a walk cycle is clip 3 of nothing in the next
   * file), so it survives a shader-edit rebuild — where the same model
   * reloads — and resets with the playhead when a document is built for
   * another `geometryRebuildKey`.
   * The rendered value comes from `animInfo.clip`, i.e. from what the stage
   * says it is actually playing, so the tick can never point at a clip the
   * component clamped away.
   */
  const animClipRef = useRef(0);
  const [clipMenuOpen, setClipMenuOpen] = useState(false);
  /**
   * Stable identity on purpose: AnimClipMenu keys its dismiss effect on
   * `onClose`, and that effect registers FOUR document listeners (keydown,
   * pointerdown, and the two fullscreenchange spellings). Passed as an inline
   * arrow it was a fresh function every render of this panel, so every
   * re-render while the menu is open tore all four down and re-added them —
   * the standard way such an effect quietly degrades into a per-render
   * subscription.
   */
  const closeClipMenu = useCallback(() => setClipMenuOpen(false), []);
  const animPillRef = useRef<HTMLDivElement>(null);
  const animClipsBtnRef = useRef<HTMLButtonElement>(null);
  /** When a long-press opened the menu — the synthesized-contextmenu window. */
  const clipMenuTouchTsRef = useRef(0);
  // Touch/pen counterpart to the right-click, the Toolbar EXPORT precedent.
  // Bound to the whole PILL, not the ▶: a near-miss on a 28px target is the
  // common case, and a gesture that silently does nothing an inch away from
  // where it works reads as the feature being broken. The ☰ button is
  // excluded (podest's twin has the same guard): it already opens on tap, so
  // a long-press starting on it would open at 500ms and the button's own
  // toggle click on finger-lift would immediately close it again.
  useLongPress(animPillRef, (target) => {
    if (animClipsBtnRef.current?.contains(target)) return;
    clipMenuTouchTsRef.current = performance.now();
    setClipMenuOpen(true);
  }, { disabled: !animInfo });

  /**
   * Move the scrubber. IMPERATIVE on purpose: the iframe reports ~30×/s while
   * playing, and routing that through React state would re-render this
   * panel at frame rate — the same reason the mic meter and the on-node live
   * edge values are written by hand.
   *
   * The thumb's width is read from the element rather than duplicated here, so
   * the CSS stays the single source of truth for it: the travel is inset by
   * half a thumb at each end, which is exactly the span the line is drawn over.
   */
  const paintThumb = useCallback((time: number) => {
    const thumb = thumbRef.current;
    const dur = animInfoRef.current?.duration ?? 0;
    if (!thumb || dur <= 0) return;
    const w = thumb.offsetWidth || 20;
    const f = Math.max(0, Math.min(1, time / dur));
    thumb.style.left = `calc(${w / 2}px + ${f} * (100% - ${w}px))`;
  }, []);

  /** Pointer x → clip time, over the same inset span paintThumb writes into. */
  const timeFromPointer = useCallback((clientX: number): number => {
    const track = timelineRef.current;
    const dur = animInfoRef.current?.duration ?? 0;
    if (!track || dur <= 0) return 0;
    const w = thumbRef.current?.offsetWidth || 20;
    const rect = track.getBoundingClientRect();
    const usable = rect.width - w;
    if (usable <= 0) return 0;
    const f = Math.max(0, Math.min(1, (clientX - rect.left - w / 2) / usable));
    return f * dur;
  }, []);

  const seekAnim = useCallback((time: number) => {
    animTimeRef.current = time;
    paintThumb(time);
    iframeRef.current?.contentWindow?.postMessage({ type: 'fs:anim-seek', time }, '*');
  }, [paintThumb]);

  // Push the toggles into the running document. Deliberately NOT gated on
  // animInfo: the component's message listener is installed at `init`, i.e.
  // before the model finishes loading, so an early post is stored in the
  // component's schema and is already correct when the clip binds — which is
  // what keeps a paused preview from playing one frame after every rebuild.
  useEffect(() => {
    animStateRef.current = { playing: animPlaying, inPlace: animInPlace };
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'fs:anim-set', playing: animPlaying, inPlace: animInPlace },
      '*',
    );
  }, [animPlaying, animInPlace]);

  /** Pick a clip. The stage re-reports, which is what resizes the scrubber. */
  const selectClip = useCallback((index: number) => {
    animClipRef.current = index;
    animTimeRef.current = 0;
    iframeRef.current?.contentWindow?.postMessage({ type: 'fs:anim-set', clip: index }, '*');
  }, []);

  // Defer the iframe's srcDoc until the container element has non-zero
  // dimensions. Without this gate, on first page load the iframe boots
  // before the flex layout has resolved — A-Frame's WebGPU renderer then
  // initializes with a 0×0 canvas, dawn rejects the framebuffer texture
  // ("texture size … is empty"), and the renderer is left in a broken
  // state that paints the mesh solid red. Removing-and-adding an edge
  // appeared to "fix it" only because that triggered a previewCode change
  // → srcDoc rewrite → iframe rebuild, which happened to land after
  // layout had settled.
  const [containerReady, setContainerReady] = useState(false);

  // A-Frame's own loading screen is disabled, so between a fresh srcDoc and the
  // first painted frame — a WebGPU pre-flight, a ~1.65 MB bundle fetch/parse and a
  // shader compile, i.e. seconds — the pane was simply blank, which is
  // indistinguishable from a crash. Cleared by fs:preview-ready (success) or
  // fs:preview-error (failure), with a timeout below so it can never stick.
  const [compiling, setCompiling] = useState(true);

  // The iframe's own red `#error` text is `pointer-events: none` (so an orbit
  // drag over it still reaches the canvas underneath) and lives in a
  // sandboxed, opaque-origin document the parent cannot read the DOM of — so
  // it can never be selected or copied in place. `fs:preview-error` already
  // carries the same string across postMessage; mirroring it here gives the
  // user a real, selectable, copyable DOM node. Cleared on `fs:preview-ready`
  // (the shader applied) and on a cold rebuild (a fresh document starts with
  // no error of its own).
  const [previewErrorMessage, setPreviewErrorMessage] = useState<string | null>(null);
  const [errorCopied, setErrorCopied] = useState(false);
  const handleCopyError = useCallback(async () => {
    if (!previewErrorMessage) return;
    try {
      await navigator.clipboard.writeText(previewErrorMessage);
      setErrorCopied(true);
      window.setTimeout(() => setErrorCopied(false), 1500);
    } catch {
      // Clipboard API can fail in insecure contexts; the text is still
      // selectable by hand, so this fails silently like Toolbar's handleCopy.
    }
  }, [previewErrorMessage]);

  // ── Shader hot-swap bookkeeping ────────────────────────────────────────
  /**
   * Monotonic id of the swap currently in flight. Every `fs:shader` post
   * carries it and the iframe echoes it back; only an ack carrying THIS
   * number is treated as proof the swap landed (see HOT_SWAP_ACK_TIMEOUT_MS).
   * A ref, not state, because the mount-once message handler must read it.
   */
  const hotGenRef = useRef(0);
  const hotPillTimerRef = useRef<number | null>(null);
  const hotAckTimerRef = useRef<number | null>(null);
  /**
   * The module the LIVE document is actually RUNNING: the one it was built
   * with until a swap lands, then whatever was last posted. The swap's no-op
   * bail compares against THIS, never against `bakedModule` — a document is
   * baked once and then swapped many times, so "equal to what it was baked
   * with" does not mean "on screen". The boot document is baked while the
   * graph is still the empty red-sentinel shader and the real graph arrives by
   * swap, so NEW (whose module is that same sentinel) was skipped as already
   * there and the preview kept the previous shader (2026-09-11); any edit that
   * returned to the boot shader, an undo included, did the same.
   */
  const runningModuleRef = useRef<string | null>(null);
  /**
   * The image-asset keys the LIVE document already holds (engine/
   * previewAssetFeed.ts): seeded with the boot list on every rebuild and on the
   * fresh document's load event, advanced by every `postShaderSwap`. A key is
   * posted to a document once; the resolver skips a repeat anyway, so a reset
   * that re-sends is safe where a stale "sent" that skips is not.
   */
  const sentAssetKeysRef = useRef<Set<string>>(new Set());
  /**
   * Bumped to force a real `srcDoc` rebuild — by the ack watchdog when a swap
   * goes unanswered, by the retained-memory budget at a quiet moment, and
   * available to anything else that ever needs the cold path. It folds into
   * `coldInputsKey` (and so into the document's key) and into nothing else.
   */
  const [coldGen, setColdGen] = useState(0);
  /** A swap has been in flight longer than HOT_SWAP_PILL_DELAY_MS. */
  const [hotSwapSlow, setHotSwapSlow] = useState(false);

  /**
   * Stop waiting on the in-flight swap. `useCallback([])` so its identity is
   * stable for the life of the component — the mount-once message handler
   * closes over it.
   */
  const clearHotSwapWait = useCallback(() => {
    if (hotPillTimerRef.current !== null) {
      window.clearTimeout(hotPillTimerRef.current);
      hotPillTimerRef.current = null;
    }
    if (hotAckTimerRef.current !== null) {
      window.clearTimeout(hotAckTimerRef.current);
      hotAckTimerRef.current = null;
    }
    setHotSwapSlow(false);
  }, []);
  useEffect(() => clearHotSwapWait, [clearHotSwapWait]);

  /**
   * The ack watchdog's body, ONE stable function: `postShaderSwap` arms it,
   * and the `fs:backend` branch of the message handler re-arms it (see there).
   * Escalate: `coldGen` folds into the document's cold key, so this rebuilds
   * for real. The rebuild first settles any edit the debounce still holds
   * (`useColdRebuildKey`), so the rebuilt document shows the newest code,
   * including the edit the swap failed to deliver.
   */
  const escalateUnackedSwap = useCallback(() => {
    hotAckTimerRef.current = null;
    setHotSwapSlow(false);
    setColdGen((g) => g + 1);
  }, []);

  // ── Retained-memory budget (previewMemoryBudget.ts) ────────────────────
  /**
   * What the LIVE document holds beyond what a fresh one would: every hot swap
   * imports a module whose pictures and textures stay alive until the document
   * is thrown away. Reset wherever `sentAssetKeysRef` is re-seeded (a rebuild,
   * the fresh document's load). Charged by every swap and every geometry post
   * that makes the stage re-apply the shader.
   */
  const retainedRef = useRef<RetainedTally>({ bytes: 0, swaps: 0 });
  /**
   * The texture bytes of ONE import of the module the live document runs.
   * A swap or a re-apply leaves exactly that behind (the outgoing instance's
   * pictures and textures stay alive with it), so that, never the incoming
   * module, is what each one charges. Charging the incoming one counted the
   * module a fresh document would hold anyway: the first document is baked
   * from the EMPTY previewCode and gets its real module by swap, so a project
   * whose one module is over budget rebuilt 2 s after every boot and after
   * every graph replacement (an Open, a GLB "Mesh with Materials") for nothing
   * (review 2026-10-11).
   */
  const runningTextureBytesRef = useRef(0);
  /** The same for the module the document was BAKED with: what a load leaves it running. */
  const bakedTextureBytesRef = useRef(0);
  /** The last edit, swap, re-apply, key, wheel, pointer or orbit move. */
  const lastActivityRef = useRef(0);
  /** When the pointer went down in this window; null while it is up. */
  const pointerDownAtRef = useRef<number | null>(null);

  /**
   * Past the budget, rebuild the document at the next QUIET moment: no pointer
   * held, no swap waiting for its ack, 2 s since the last activity
   * (`createQuietRebuild`). The rebuild is the manual handle `coldGen`, so it
   * keeps what every cold rebuild keeps (the camera and turntable angle are
   * restore targets, the tuned uniforms are pushed again on fs:preview-ready)
   * and needs no message of its own. Each tick asks the tally again, so a
   * rebuild that happened meanwhile (it resets the tally) stops the timer.
   * One instance for the life of the panel, reading only refs and a setter.
   */
  const [quietRebuild] = useState(() => createQuietRebuild({
    over: () => overBudget(retainedRef.current),
    inputs: () => ({
      lastActivityAt: lastActivityRef.current,
      pointerDownAt: pointerDownAtRef.current,
      ackPending: hotAckTimerRef.current !== null,
    }),
    rebuild: () => setColdGen((g) => g + 1),
  }));
  useEffect(() => () => quietRebuild.cancel(), [quietRebuild]);

  /** Charge one module import (a swap, or a re-apply) to the live document. */
  const chargeRetained = useCallback((bytes: number) => {
    const tally = retainedRef.current;
    tally.bytes += bytes;
    tally.swaps += 1;
    lastActivityRef.current = performance.now();
    if (overBudget(tally)) quietRebuild.arm();
  }, [quietRebuild]);

  // What "quiet" reads from this window: a held pointer, and the last input.
  // Capture phase, so a handler that stops propagation cannot hide a press.
  // Input inside the preview iframe never reaches here; its orbit reports
  // (fs:camera) and the stage's fs:activity count instead (the message handler).
  useEffect(() => {
    const press = () => {
      const now = performance.now();
      pointerDownAtRef.current = now;
      lastActivityRef.current = now;
    };
    const release = () => {
      pointerDownAtRef.current = null;
      lastActivityRef.current = performance.now();
    };
    const touch = () => { lastActivityRef.current = performance.now(); };
    const blur = () => { pointerDownAtRef.current = null; };
    const passive = { capture: true, passive: true } as const;
    window.addEventListener('pointerdown', press, passive);
    window.addEventListener('pointerup', release, passive);
    window.addEventListener('pointercancel', release, passive);
    window.addEventListener('keydown', touch, passive);
    window.addEventListener('wheel', touch, passive);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('pointerdown', press, passive);
      window.removeEventListener('pointerup', release, passive);
      window.removeEventListener('pointercancel', release, passive);
      window.removeEventListener('keydown', touch, passive);
      window.removeEventListener('wheel', touch, passive);
      window.removeEventListener('blur', blur);
    };
  }, []);

  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    if (el.clientWidth > 0 && el.clientHeight > 0) {
      setContainerReady(true);
      return;
    }
    const obs = new ResizeObserver((entries) => {
      for (const e of entries) {
        if (e.contentRect.width > 0 && e.contentRect.height > 0) {
          setContainerReady(true);
          obs.disconnect();
          return;
        }
      }
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // Latest camera position reported by the iframe. Stored in a ref (not state)
  // so live position updates from inside the iframe don't retrigger the
  // useMemo that rebuilds the iframe — that would create an infinite loop.
  // The memo reads `current` at rebuild time and embeds it as the restore
  // target for the next iframe instance.
  // The model key the CURRENT document was built for, readable from the
  // message handler (which mounts once, with [] deps, so it cannot close over
  // it). Kept in sync with geometryRebuildKey below.
  const modelKeyRef = useRef<string>('');
  // Which model keys have already had their KTX2 transcode report shown. Every
  // shader edit rebuilds the document, and each fresh one reports again — the
  // fact is about the MODEL, so it is said once per model.
  const ktx2ReportedRef = useRef<Set<string>>(new Set());
  // The same once-per-model rule for a Gaussian splat's info lines, keyed by
  // mesh id: which splat meshes have had their fs:model-splat report acted on,
  // and which have already been shown the headset advisory (at drop time when
  // the header states the count, else from that report).
  const splatReportedRef = useRef<Set<number>>(new Set());
  const splatAdvisedRef = useRef<Set<number>>(new Set());
  const cameraPosRef = useRef<CameraPosition | null>(loadCameraPos());
  /**
   * The orbit target that goes WITH `cameraPosRef` (a pan moves it), baked
   * beside it into the next document. Session-only — never stored — so a
   * reload faces the origin as it always did; what it buys is that a cold
   * rebuild nobody asked for (the retained-memory budget's) keeps the pan.
   */
  const cameraTargetRef = useRef<CameraPosition | null>(null);
  const rotationRef = useRef<CameraPosition | null>(loadRotation());
  /**
   * Fly mode and where the flyer is. BOTH are stored, so a
   * reload comes back flying from the same spot (owner, 2026-11-09), and
   * switching Fly mode off and on resumes it too. Both are read through refs when
   * a document is built (`initialFly`), like the camera above, so the first
   * document and every cold rebuild keep flying without joining the deps.
   */
  const [flyOn, setFlyOn] = useState(loadFlyOn);
  const flyOnRef = useRef(flyOn);
  const flyPoseRef = useRef<FlyPose | null>(loadFlyPose());
  /** Speed and field of view (the Fly button's menu). Read through the ref
   *  when a document is built, like the pose, so a change hot-updates the live
   *  stage (`fs:fly-settings`) and never rebuilds it. */
  const [flyTuning, setFlyTuningState] = useState<FlySettings>(loadFlySettings);
  const flyTuningRef = useRef(flyTuning);
  const [flyMenuOpen, setFlyMenuOpen] = useState(false);
  const closeFlyMenu = useCallback(() => setFlyMenuOpen(false), []);
  const flyBtnRef = useRef<HTMLButtonElement>(null);
  /** When a long-press opened the menu — the synthesized-contextmenu window. */
  const flyMenuTouchTsRef = useRef(0);
  /** A long-press opened the menu: the click its finger lift may still fire
   *  must not toggle Fly mode. Cleared by the next press, whatever happens. */
  const flyLongPressedRef = useRef(false);
  useLongPress(flyBtnRef, () => {
    flyMenuTouchTsRef.current = performance.now();
    flyLongPressedRef.current = true;
    setFlyMenuOpen(true);
  });

  /**
   * Persist the turntable angle at most once every ROTATION_PERSIST_MS.
   *
   * The stage polls its spin parent every 200 ms and posts `fs:rotation`
   * whenever the angle moved (tslToPreviewHTML). While PLAYING the turntable
   * covers 360° in 12 s, i.e. ~6° per poll, so that comparison ALWAYS finds a
   * change — and the handler below wrote localStorage five times a second for
   * as long as the preview spun: in the code panel, with the pane at its 41 px
   * minimum, behind another window, forever. Play persists, so once switched
   * on every later session boots doing it.
   *
   * What the app actually reads is `rotationRef.current`, set eagerly by the
   * caller and consumed by the next rebuild and by the VR popup; the stored
   * copy only has to survive a RELOAD. Sampling a 12 s loop every couple of
   * seconds loses at most a fraction of a turn of a spin that resumes anyway,
   * and the trailing write means the angle the user finally STOPS on is always
   * the one persisted.
   *
   * Leading+trailing THROTTLE, not the trailing debounce `fs:viewport` uses: a
   * debounce never settles under a continuous stream, so a spinning preview
   * would persist nothing at all. The sibling `fs:camera` write needs none —
   * it only fires while the user is orbiting.
   */
  const rotationWriteRef = useRef<{ at: number; timer: ReturnType<typeof setTimeout> | null }>({
    at: 0,
    timer: null,
  });
  const persistRotation = useCallback(() => {
    const st = rotationWriteRef.current;
    if (st.timer) return;
    const write = () => {
      st.at = Date.now();
      st.timer = null;
      const rot = rotationRef.current;
      if (!rot) return;
      try { localStorage.setItem('fs:previewRotation', JSON.stringify(rot)); } catch { /* */ }
    };
    const due = ROTATION_PERSIST_MS - (Date.now() - st.at);
    if (due <= 0) write();
    else st.timer = setTimeout(write, due);
  }, []);
  useEffect(() => () => {
    const st = rotationWriteRef.current;
    if (st.timer) clearTimeout(st.timer);
  }, []);

  // ── Model / file drop surface ──────────────────────────────────────────
  // Two regions feed the same handler (podest's exact pattern): the parent-
  // owned chrome (controls bar, overlays) via the root element's drag props,
  // and the sandboxed iframe — which swallows drag events over the whole 3D
  // view, so the generated document forwards them over postMessage
  // (fs:preview-drag signal + fs:preview-drop File objects; see the forwarder
  // in tslToPreviewHTML.ts). The veil shows while EITHER region reports an
  // active drag, with a safety timeout so an aborted drag (Esc / drop outside
  // the window — no reliable leave event) can never strand it; a live drag
  // keeps re-arming the timeout via the dragover heartbeat.
  const [dropVeil, setDropVeil] = useState(false);
  // `tone`: refusals and the storage-full line are errors; the KTX2-fallback
  // line reports a successful load, so it is a neutral status.
  const [dropNotice, setDropNotice] = useState<{ text: string; tone: 'error' | 'info' } | null>(null);
  const dragDepthRef = useRef(0);
  const iframeDragRef = useRef(false);
  const veilTimerRef = useRef<number | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  const refreshDropVeil = useCallback(() => {
    const show = dragDepthRef.current > 0 || iframeDragRef.current;
    setDropVeil(show);
    if (veilTimerRef.current !== null) {
      window.clearTimeout(veilTimerRef.current);
      veilTimerRef.current = null;
    }
    if (show) {
      veilTimerRef.current = window.setTimeout(() => {
        dragDepthRef.current = 0;
        iframeDragRef.current = false;
        setDropVeil(false);
        veilTimerRef.current = null;
      }, 1500);
    }
  }, []);

  /** Transient parent-owned notice (invalid drop, unreadable file, …). */
  const showDropNotice = useCallback((msg: string, tone: 'error' | 'info' = 'error') => {
    setDropNotice({ text: msg, tone });
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => {
      setDropNotice(null);
      noticeTimerRef.current = null;
    }, DROP_NOTICE_MS);
  }, []);

  /** The notice's ✕ — it goes now rather than when its timer runs out. */
  const dismissDropNotice = useCallback(() => {
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }
    setDropNotice(null);
  }, []);

  useEffect(() => () => {
    if (veilTimerRef.current !== null) window.clearTimeout(veilTimerRef.current);
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
  }, []);

  // A splat dropped on a graph with no Splat Output asks whether to clear the
  // graph first (useSplatGraphAsk, utils/splatGraphStart.ts).
  const splatAsk = useSplatGraphAsk(rootRef);

  /**
   * Today's model drop, over bytes already read: the ONE constructor, the
   * translated refusal, the geometry switch and the KTX2 info line. The GLB
   * import's "Model only" answer comes back here, and so does every model the
   * dialog is not offered for. `askSplat` (a standalone drop outside a study
   * session) lets a VALID splat wait for the clear-the-graph question — asked
   * only after the constructor accepted it, so a refused file never asks.
   */
  const applyModelBytes = useCallback((fileName: string, bytes: Uint8Array<ArrayBuffer>, askSplat = false) => {
    // createPreviewMesh sanitizes the name at the store boundary — every
    // consumer (zip export entry, README text, option label) reads the
    // stored value, never the raw file name.
    const result = createPreviewMesh(fileName, bytes);
    if ('error' in result) {
      // Refusals are structured (`MeshRefusal`) so they translate WITH their
      // size / name / compression filled in, in the reader's language.
      showDropNotice(meshRefusalMessage(result.refusal, language));
      return;
    }
    const show = () => {
      setPreviewMesh(result.mesh);
      setGeometry('custom');
      if (result.ktx2Fallback) showDropNotice(t(MESH_KTX2_FALLBACK_KEY, language), 'info');
      // A splat whose header states its count gets the headset advisory NOW; a
      // gzip .spz (count null until the sandbox inflates it) gets it from the
      // fs:model-splat report instead, which also says whether it was shown.
      const headset = splatHeadsetMessage(result.mesh.splat, language);
      if (headset) {
        splatAdvisedRef.current.add(result.mesh.id);
        showDropNotice(headset, 'info');
      }
    };
    if (askSplat && isSplatKind(result.mesh.kind) && asksToClearForSplat(useAppStore.getState().nodes)) {
      if (!splatAsk.offer(result.mesh.name, show)) showDropNotice(t(GLB_IMPORT_KEYS.busy, language));
      return;
    }
    show();
  }, [setPreviewMesh, setGeometry, showDropNotice, splatAsk, language]);

  // The GLB import flow (useGlbImport): the dialog, the build, the commit.
  const glbFlow = useGlbImport({ applyModelBytes, showDropNotice, anchorRef: rootRef });

  const loadMeshFile = useCallback(async (file: File, opts?: { offerBuild?: boolean; source?: 'dom' | 'iframe' }) => {
    try {
      const kind = detectMeshKind(file.name);
      // Whether this drop may be OFFERED as a shader (the GLB import dialog):
      // in a study session too since 2026-11-10; never for a model dropped WITH a shader
      // (it pairs with the shader just imported), and only for a glTF.
      // `offerBuild: false` = the import dialog is not opened at all — build
      // AND restore (a stored shader never beats a shader dropped with it).
      // `source` reaches the dialog: a forwarded ('iframe') drop's Restore asks.
      const offer = opts?.offerBuild !== false && (kind === 'glb' || kind === 'gltf');
      // EVERY model drop is refused while either model dialog is open — an
      // .obj or a paired model is not offerable, but it would still swap the
      // mesh under the dialog that is asking about another one.
      if (glbFlow.busy() || splatAsk.busy()) {
        showDropNotice(t(GLB_IMPORT_KEYS.busy, language));
        return;
      }
      // Size gate BEFORE the read — a hostile/oversized drop must not force a
      // multi-hundred-MB arrayBuffer allocation just to be rejected. The gate
      // (utils/gltfCompression.ts) is the ONE place that decides how large a
      // model may be before it is read: only an OFFERED `.glb` gets the larger
      // build-path cap, so its textures are extracted before the stripped copy
      // meets the 64 MiB model gate inside createPreviewMesh (modelDropGate.test.ts
      // pins the call).
      const preRead = preReadModelGate(detectMeshKind(file.name), file.size, offer);
      if (preRead) {
        showDropNotice(meshRefusalMessage(preRead, language));
        return;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (offer && (kind === 'glb' || kind === 'gltf') && glbFlow.offer(file.name, bytes, kind, opts?.source ?? 'dom') !== 'declined') return;
      // A splat dropped on its own may ask to clear the graph; one paired
      // with a shader belongs to that shader and never asks.
      applyModelBytes(file.name, bytes, opts?.offerBuild !== false);
    } catch (e) {
      showDropNotice(`${t('Could not read the model file', language)}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }, [applyModelBytes, glbFlow, splatAsk, showDropNotice, language]);

  // One dispatch for every preview drop, wherever it landed. A model file
  // becomes the custom preview mesh; a shader .js/.zip routes through the
  // SAME shared project-import path the canvas and code-panel drops use
  // (there is no event-bubbling fallback — forwarded iframe drops arrive as
  // postMessage, so this surface must handle or reject everything itself).
  const handleDroppedFiles = useCallback((files: File[], source: 'dom' | 'iframe' = 'dom') => {
    const model = files.find((f) => detectMeshKind(f.name) !== null);
    const zip = files.find((f) => isZipFile(f));
    const script = zip ? null : files.find((f) => /\.(js|mjs|tsl|txt)$/i.test(f.name)) ?? null;

    // A model dialog is open (the GLB import, or the splat's clear-the-graph
    // question): it is asking about ONE model and "the current shader", so
    // neither may change under it — a model or a shader dropped now is
    // refused with the busy notice, before the iframe confirm.
    if ((glbFlow.busy() || splatAsk.busy()) && (model || zip || script)) {
      showDropNotice(t(GLB_IMPORT_KEYS.busy, language));
      return;
    }

    // SECURITY: an iframe-forwarded drop is only as trustworthy as the
    // sandbox that forwarded it — adversarial shader code can forge
    // fs:preview-drop with a File it constructed itself. A shader import
    // REPLACES the whole project, so iframe-originated .js/.zip needs an
    // explicit user click; a model file only swaps the session preview mesh
    // (low blast radius) and stays immediate. Parent-chrome drops are real
    // DOM events and skip the prompt.
    let shaderFile = zip ?? script;
    if (shaderFile && source === 'iframe') {
      // The Open/Add dialog follows, and Add replaces nothing — so the
      // warning names what comes NEXT instead of a replacement the user may
      // not choose.
      const ask = 'Accept the shader file dropped on the preview? You then choose whether to open it or add it.';
      const ok = window.confirm(`${t(ask, language)}\n(${shaderFile.name})`);
      if (!ok) shaderFile = null;
    }

    // A dropped shader ASKS first — Open or Add (utils/shaderDropRequest.ts).
    // The dialog owns the import and every message about it from here, and
    // calls back when it settles so a model dropped WITH the shader still
    // follows it; a CANCELLED drop is dropped whole, model included.
    if (shaderFile) {
      requestShaderImport(shaderFile, source, (outcome) => {
        // A model dropped WITH a shader pairs with it: never offered as a shader.
        if (outcome !== 'cancelled' && model) void loadMeshFile(model, { offerBuild: false });
      });
      return;
    }
    if (model) void loadMeshFile(model, { source });
    if (!model && !zip && !script) {
      showDropNotice(t(MESH_DROP_HINT_KEY, language));
    }
  }, [loadMeshFile, glbFlow, splatAsk, showDropNotice, language]);

  // Ref mirror so the mount-once message handler below sees the latest
  // dispatch without re-binding (same pattern as uniformValuesRef).
  const handleDroppedFilesRef = useRef(handleDroppedFiles);
  useEffect(() => { handleDroppedFilesRef.current = handleDroppedFiles; }, [handleDroppedFiles]);

  // A model dropped on the NODE CANVAS takes the same path as one dropped
  // here (utils/previewModelDrop.ts): one validation, one notice, one
  // geometry switch. It is a real DOM drop in this document, never a forwarded
  // iframe message, so it needs no confirm.
  useEffect(() => {
    const onModelFile = (ev: Event) => {
      const d = previewModelDropOf(ev);
      // A model that arrived beside a shader (the canvas's project branch)
      // pairs with it and is never offered as a shader.
      if (d) void loadMeshFile(d.file, { offerBuild: !d.pairedWithShader });
    };
    window.addEventListener(PREVIEW_MODEL_FILE_EVENT, onModelFile);
    return () => window.removeEventListener(PREVIEW_MODEL_FILE_EVENT, onModelFile);
  }, [loadMeshFile]);

  // The IndexedDB cache hit the quota saving the model on screen: say it will
  // not come back after a reload. Only for the mesh still loaded — a later
  // drop has superseded the write, and its own save will speak for itself.
  useEffect(() => {
    const onFull = (ev: Event) => {
      const id = meshCacheFullIdOf(ev);
      if (id === null || useAppStore.getState().previewMesh?.id !== id) return;
      showDropNotice(t(MESH_CACHE_FULL_KEY, language));
    };
    window.addEventListener(MESH_CACHE_FULL_EVENT, onFull);
    return () => window.removeEventListener(MESH_CACHE_FULL_EVENT, onFull);
  }, [showDropNotice, language]);

  // NO "mesh cleared → setGeometry('sphere')" effect: the fallback is DERIVED
  // (`geometryShown`) — see previewGeometryPref.ts, pinned by its test.

  /**
   * The Sound node's analyser settings, selected as a VALUE-stable string, plus
   * (via the empty string) whether the graph contains a Sound node at all.
   *
   * Not the values object: `getNodeValues` falls back to a fresh `{}` when a
   * node has no stored values, so an object-returning selector would mint a new
   * identity on every `s.nodes` change — i.e. re-render this whole panel
   * on every drag pointermove, the exact trap connectedPropNamesKey documents.
   * A joined string compares by value, so Object.is bails until a setting
   * really changes.
   *
   * Absent keys are joined as the literal `NaN`, NOT `''`: readSoundSettings
   * coerces with Number(), and `Number('') === 0` — an empty sentinel would
   * silently turn a missing `smoothing` into 0 (no smoothing at all) instead of
   * the 0.8 default. `Number('NaN')` is NaN, which the clamp maps to the
   * default as intended.
   *
   * KNOWN LIMITATION: there is ONE analyser, so a second Sound node has its
   * settings ignored; `find` makes that deterministic (first in node order)
   * rather than arbitrary. It is why the node is a singleton on the canvas
   * (`components/NodeEditor/singletonNodes.ts`) — but the singleton rule only
   * governs the ADD surfaces, so a graph can still arrive holding two: a file
   * saved when Microphone and Audio Input were separate nodes migrates both
   * onto `soundNode`. Then the first one's smoothing wins and the second's is
   * inert, which is the honest outcome for a machine with one pair of ears.
   */
  const micSettingsKey = useAppStore(liveAudioSettingsKey);
  const hasSoundNode = micSettingsKey !== '';
  const micSettings = useMemo(() => {
    const [smoothing, gain] = micSettingsKey.split('|');
    return readSoundSettings({ smoothing, gain });
  }, [micSettingsKey]);

  // The Galea node's settings, by the same narrow-selector rule. The key holds
  // only strings the enum decoder produced, so parsing it back is exact.
  const galeaKey = useAppStore(galeaSettingsKey);
  const hasGaleaNode = galeaKey !== '';
  const galeaSettings = useMemo(() => readGaleaDocKey(galeaKey.slice(0, galeaKey.lastIndexOf('|'))), [galeaKey]);
  const galeaWired = Number(galeaKey.slice(galeaKey.lastIndexOf('|') + 1)) || 0;

  const allUniforms = useMemo(() => extractUniforms(debouncedPreviewCode), [debouncedPreviewCode]);

  /**
   * The live-audio uniforms the CURRENT shader actually reads — the pump's
   * targets, and the names every other uniform surface below must NOT touch.
   *
   * One list, because there is one capture session: the two lists this replaced
   * existed to route each uniform to its own session by variable base, and the
   * Sound node absorbed the second one on 2026-09-08.
   *
   * Gated on the graph really containing a Sound node, because an emitted
   * `const sound1_bass = uniform(0);` and a user property that happens to be
   * NAMED `sound1_bass` are textually identical — nothing in the code can tell
   * them apart. Without the gate, such a property would vanish from the
   * Uniforms overlay in a graph with no Sound node in it at all. (With one
   * present the collision cannot arise: graphToCode claims each
   * `<var>_<channel>` as a claimName alias, so a property is renamed instead.)
   */
  const soundUniformNames = useMemo(
    () =>
      hasSoundNode
        ? allUniforms.filter((u) => isSoundUniformName(u.name)).map((u) => u.name)
        : [],
    [allUniforms, hasSoundNode],
  );

  /**
   * The Galea node's uniforms in the CURRENT shader: the Galea pump's targets,
   * split off exactly as Sound's are and for the same reasons (below). Gated on
   * the graph really holding a Galea node, since an emitted
   * `const galea1_alpha = uniform(0);` and a user property of that name are
   * the same text.
   */
  const galeaUniformNames = useMemo(
    () =>
      hasGaleaNode
        ? allUniforms.filter((u) => isGaleaUniformName(u.name)).map((u) => u.name)
        : [],
    [allUniforms, hasGaleaNode],
  );

  /**
   * Every uniform the shader has, minus the Sound and Galea nodes'. Connection-agnostic
   * ON PURPOSE — this is the list the override bookkeeping works from, so a
   * value tuned on a property that is currently hidden from the overlay still
   * counts as an override rather than lurking unflagged.
   *
   * NOTE the scope of "connection-agnostic" changed: graphToCode no longer
   * emits a `uniform(...)` for a property whose output feeds nothing, so an
   * ORPHANED property is absent from `allUniforms` and cannot be seen here at
   * all. That is deliberate and self-correcting — an unemitted uniform is also
   * not pushed at `fs:preview-ready`, so its stale value is inert for exactly
   * as long as it is invisible, and the badge appears the moment the wire lands
   * and the uniform returns. What this list still covers is the case it was
   * really written for: a property that IS wired but is filtered out of the
   * visible rows.
   */
  const nonMicUniforms = useMemo(() => {
    // Sound uniforms are split off BEFORE anything else looks at this list, and
    // that one move is what keeps every other uniform surface correct:
    //   - the overlay doesn't render four sliders the pump overwrites 60×/s;
    //   - handleReset can't push them, and therefore can't write mic-derived
    //     values into the `usePersistedState` uniformValues (i.e. to DISK),
    //     which would contradict "nothing is recorded";
    //   - "Set as default" can't try to bake a live value into a graph node
    //     that has no `value` to bake it into.
    // It also covers the ALL_UNIFORMS branch below, where a graph with no
    // property nodes would otherwise fall through to "show everything".
    // The Galea node's are split off with them: a pump drives those too.
    const liveNames = new Set([...soundUniformNames, ...galeaUniformNames]);
    return allUniforms.filter((u) => !liveNames.has(u.name));
  }, [allUniforms, soundUniformNames, galeaUniformNames]);

  // The overlay ROWS: only properties whose node has at least one outgoing edge
  // (i.e. is connected). BOTH property kinds must be scanned: with only
  // property_float here, the presence of one float property made the connected-
  // names set float-only and silently filtered every colour picker out.
  const uniforms = useMemo(() => {
    // If no property nodes exist (e.g. direct-assignment mode), show all.
    if (connectedPropNamesKey === ALL_UNIFORMS) return nonMicUniforms;
    const connectedNames = new Set(connectedPropNamesKey.split(' ').filter(Boolean));
    return nonMicUniforms.filter((u) => connectedNames.has(u.name));
  }, [nonMicUniforms, connectedPropNamesKey]);

  const mic = useSoundPump({ iframeRef, soundUniformNames, settings: micSettings });
  // The Galea pump: posts the stream's values, and can never start a stream
  // (the node's arm light is the one path — useGaleaPump.ts).
  const galea = useGaleaPump({ iframeRef, galeaUniformNames, hasGaleaNode, settings: galeaSettings, wired: galeaWired });
  // For the message handler below, which must not re-bind on a graph edit.
  const hasGaleaNodeRef = useRef(hasGaleaNode);
  useEffect(() => { hasGaleaNodeRef.current = hasGaleaNode; }, [hasGaleaNode]);

  // Per-uniform min/max — persisted across reloads, keyed by uniform name
  const [showUniforms, setShowUniforms] = useState(true);
  const [uniformBounds, setUniformBounds] = usePersistedState('fs:previewUniformBounds', validateUniformBounds, { serialize: JSON.stringify, reloadOnProjectImport: true });

  /**
   * Live slider values — overlay-local (don't write back to the graph, so
   * tweaking a slider doesn't trigger a graph re-sync and tear the iframe
   * down) but persisted so a refresh, an unrelated rebuild, or a delete + undo
   * of a property node preserves user tuning.
   *
   * NOTHING IS SEEDED any more. This map used to be filled from the authored
   * default the first time a uniform was SEEN, which armed the whole trap for
   * a user who had never opened this overlay: from then on the entry existed,
   * so the fs:preview-ready re-push below decided the value, and editing the
   * number on the node had no visible effect. An entry now exists only because
   * the user tuned a slider or imported a file — so "no entry" means "the graph
   * decides", and absence is already handled everywhere (the row falls back to
   * u.defaultValue, the re-push only iterates stored names, and
   * planUniformDefaults skips an undefined value).
   *
   * Still deliberately NOT pruned: a name that leaves the shader keeps its
   * value, so delete + undo — and re-adding a property with the same name and
   * the same number — restores the user's tuning.
   */
  // debounceMs: every overlay row is a range input, and this map is the
  // expensive one — a whole JSON.stringify of it per frame of every scrub. The
  // map itself is untouched, so the fs:uniform push, the override badges and
  // "Set as default" all still read the live value. See SLIDER_PERSIST_MS.
  const [uniformValues, setUniformValues] = usePersistedState('fs:previewUniformValues', validateUniformValues, { serialize: JSON.stringify, reloadOnProjectImport: true, debounceMs: SLIDER_PERSIST_MS });

  /**
   * Uniforms the preview is running at something OTHER than the graph's number
   * — DERIVED (`stored ≠ authored`), never remembered. A persisted baseline
   * would need a second key and a migration, and it would still be wrong:
   * "the literal for this NAME moved" is not "the user edited this number",
   * since which of two same-named properties owns the bare identifier follows
   * the nodes ARRAY order and a group drag can fake it.
   */
  const overrides = useMemo(
    () => overriddenUniforms(nonMicUniforms, uniformValues),
    [nonMicUniforms, uniformValues],
  );
  const overrideCount = Object.keys(overrides).length;

  // Refs for the message handler so it doesn't need to re-bind on every change
  const uniformValuesRef = useRef(uniformValues);
  /**
   * Every uniform the shader has (mic excluded), by name — the message
   * handler's and the revert button's view of the world.
   *
   * Built from nonMicUniforms, not from the connection-filtered `uniforms`:
   * the old kinds map covered only connected rows, so the fs:preview-ready
   * guard below short-circuited for every other name and could post a stored
   * '#rrggbb' at a float uniform. It is also what gives a DISCONNECTED
   * property's revert a default value to revert to.
   */
  const uniformInfoRef = useRef<Map<string, UniformInfo>>(new Map());
  /**
   * Fallback slider bounds, seeded per uniform from the value the row displays
   * and kept only while they still CONTAIN it (see fallbackBounds). They must
   * NOT be re-derived from the live value on each render: a range input whose
   * max tracks 2× its own value re-renders the thumb at a fixed 50% of a range
   * that moves with it, so every drag event reads the pointer against
   * goalposts the previous event just shifted — the value compounds
   * exponentially in BOTH drag directions and the displayed max climbs with
   * it. Containment is the safe middle: a value the slider emitted is inside
   * its own range by construction, so a drag can never re-seed; only a revert,
   * a Reset or a node edit can. Stored user bounds (uniformBounds) always win;
   * these only fill the gap until a bound field is edited.
   */
  const seededBoundsRef = useRef<Record<string, UniformBounds>>({});
  useEffect(() => {
    uniformInfoRef.current = new Map(nonMicUniforms.map((u) => [u.name, u]));
  }, [nonMicUniforms]);
  useEffect(() => { uniformValuesRef.current = uniformValues; }, [uniformValues]);

  // Single message handler for all iframe → parent traffic:
  // - fs:preview-ready: push all current uniform values to the freshly built iframe
  // - fs:camera: snapshot the latest camera position so it can be restored on next rebuild
  useEffect(() => {
    const handler = (e: MessageEvent) => {
      // Only accept messages from our own preview iframe — any other window
      // posting fs:* messages must not be allowed to mutate persisted state.
      // The iframe is sandboxed (allow-scripts only, no allow-same-origin),
      // so e.origin will be "null"; identity is verified via e.source instead.
      if (e.source !== iframeRef.current?.contentWindow) return;
      const data = e.data as {
        type?: string; x?: number; y?: number; z?: number; fps?: number; ms?: number;
        on?: boolean; files?: unknown;
        has?: boolean; duration?: number; canInPlace?: boolean;
        name?: unknown; clip?: number; clips?: unknown; time?: number;
        backend?: unknown; geometry?: unknown; meshes?: unknown; hot?: unknown;
        fallbacks?: unknown; missing?: unknown; count?: unknown; shDropped?: unknown;
        message?: unknown;
      } | null;
      if (!data || typeof data.type !== 'string') return;
      // A gen-tagged reply is the ONLY acknowledgement of a hot shader swap.
      // Untagged fs:preview-ready / fs:preview-error still mean what they
      // always meant (the boot handshake, and the error overlay's
      // console.error mirror, which fires for plenty of unrelated noise) — and
      // must NOT clear the watchdog, or a stray console.error would silently
      // buy a lost swap another six seconds of the previous picture. A stale
      // gen (a superseded swap answering late) is dropped for the same reason.
      if (typeof data.hot === 'number') {
        if (data.hot !== hotGenRef.current) return;
        clearHotSwapWait();
      }
      if (data.type === UNDO_KEY_MESSAGE) {
        // Cmd/Ctrl+Z pressed inside the 3D view (engine/undoKeyForward.ts).
        // Forgeable, so only while the frame really HOLDS the focus — a key
        // can only have been pressed there then — and the window too.
        if (document.activeElement !== iframeRef.current || !document.hasFocus()) return;
        window.dispatchEvent(new CustomEvent(UNDO_KEY_EVENT, { detail: { redo: (data as { redo?: unknown }).redo === true } }));
        return;
      }
      if (data.type === SHADER_CLOCK_MESSAGE) {
        // When the shader's `time` was 0 (SHADER_CLOCK_SCRIPT): every editor
        // card's clock follows it, so a noise card, a sin card and the Time
        // hand show the mesh's own `time`. Forgeable; followShaderClock takes
        // only a plausible finite number, and it moves nothing but what the
        // cards draw.
        followShaderClock((data as { zero?: unknown }).zero);
        return;
      }
      if (data.type === 'fs:model-meshes') {
        // What named sub-meshes the loaded model actually put in the scene.
        // Forgeable like every stage message — the document runs the loaded
        // shader — so it is validated before it is believed, and the KEY is
        // what makes a late report from a torn-down document (every shader
        // edit mints a fresh one) identifiable as stale rather than plausible.
        const inv = sanitizeMeshInventory(data.geometry, data.meshes);
        if (!inv || inv.key !== modelKeyRef.current) return;
        // A splat rides beside the meshes, never among them — it is not a
        // part target (see meshInventory.ts).
        useAppStore.getState().setPreviewMeshInventory({
          key: inv.key,
          meshes: inv.meshes,
          ...(inv.splat ? { splat: inv.splat } : {}),
        });
        return;
      }
      if (data.type === 'fs:model-splat') {
        // What the sandbox built from the splat mesh on screen: its splat count
        // (the only count a gzip .spz has) and the spherical-harmonic degree the
        // runtime dropped. Forgeable, so validated against the CURRENT mesh id
        // and document key, and display-only: the cost bar's figure and two
        // info lines, never a price or an emission input.
        const store = useAppStore.getState();
        const mesh = store.previewMesh;
        const facts = sanitizeSplatReport(data, modelKeyRef.current, mesh && isSplatKind(mesh.kind) ? mesh.id : null);
        if (!facts || !mesh) return;
        const prev = store.previewSplatFacts;
        if (!prev || prev.meshId !== facts.meshId || prev.count !== facts.count || prev.shDropped !== facts.shDropped) {
          store.setPreviewSplatFacts(facts);
        }
        // Every cold rebuild re-reports; the lines are about the MESH, so they
        // are said once per mesh id.
        if (splatReportedRef.current.has(facts.meshId)) return;
        splatReportedRef.current.add(facts.meshId);
        const lang = store.language;
        // The header's count when it states one, else the sandbox's.
        const headset = splatHeadsetMessage({ count: mesh.splat?.count ?? facts.count }, lang);
        const sh = splatShDroppedMessage(facts.shDropped, lang);
        const advised = splatAdvisedRef.current.has(facts.meshId);
        splatAdvisedRef.current.add(facts.meshId);
        // ONE line: showDropNotice REPLACES the notice, so a dropped-SH line
        // arriving while the drop-time advisory is still up re-states it rather
        // than wiping it unseen (the fs:model-ktx2 rule above).
        if (sh || (headset && !advised)) showDropNotice([headset, sh].filter(Boolean).join(' '), 'info');
        return;
      }
      if (data.type === 'fs:model-ktx2') {
        // How the loader's KTX2 plugin fared on THIS model: how many textures
        // fell back to their PNG/JPEG image, and how many had none and are
        // missing. Forgeable like every stage message — it only ever raises an
        // info line — but still keyed to the model this document was built for,
        // so a late report from a torn-down document cannot speak for the one
        // on screen. Shown once per mesh, since every shader edit rebuilds the
        // document and would otherwise repeat the line on each one.
        const key = modelKeyRef.current;
        if (data.geometry !== key || ktx2ReportedRef.current.has(key)) return;
        ktx2ReportedRef.current.add(key);
        const count = (v: unknown) => Math.min(Math.max(Number(v) | 0, 0), 1024);
        // This effect binds ONCE (deps []), so the language is read live
        // rather than closed over — a mount-time copy would write the line in
        // whichever language the app booted in.
        const lang = useAppStore.getState().language;
        // ONE line, assembled before it is shown: `showDropNotice` REPLACES
        // the notice and re-arms its single timer, so a second call from this
        // same handler would drop the first sentence unseen — and the key is
        // already marked reported, so no later document could say it either.
        // A model can report both counts at once (the loader's plugin counts
        // a texture with a fallback source apart from one without).
        const lines: string[] = [];
        if (count(data.fallbacks) > 0) lines.push(t(MESH_KTX2_FALLBACK_KEY, lang));
        if (count(data.missing) > 0) lines.push(t(MESH_KTX2_MISSING_KEY, lang));
        if (lines.length > 0) showDropNotice(lines.join(' '), 'info');
        return;
      }
      if (data.type === 'fs:backend') {
        // Boot-time renderer report for the WGSL/GLSL toggle. Untrusted like
        // every stage message — only the two known literals are accepted.
        if (data.backend === 'webgpu' || data.backend === 'webgl2') setActiveBackend(data.backend);
        // The swap watchdog's countdown starts again HERE. The receiver holds
        // a swap posted before the scene exists and applies it only when boot()
        // runs, and boot() posts this report right after. The FIRST document's
        // real module always arrives by swap (it is baked from the empty
        // previewCode), and so does an edit cut while a rebuilt one boots, so
        // a countdown armed at the post or the load replay had already spent
        // the whole boot. Under SwiftShader the boot took 3.5-
        // 4.7 s and the apply about 4 s more, so the 6 s watchdog fired
        // mid-apply and built the document twice: first good frame ~15 s
        // instead of ~7.5 s (review 2026-10-11, 4/4). Restarted, the countdown
        // measures the apply alone, and a genuinely lost swap still escalates
        // 6 s after boot. It is only ever RESTARTED, never cleared: the
        // gen-tagged ack above stays the one proof that a swap landed.
        if (hotAckTimerRef.current !== null) {
          window.clearTimeout(hotAckTimerRef.current);
          hotAckTimerRef.current = window.setTimeout(escalateUnackedSwap, HOT_SWAP_ACK_TIMEOUT_MS);
        }
        return;
      }
      if (data.type === 'fs:anim') {
        // The model finished loading and reported its clips (or the lack of
        // them). A zero/absent duration is treated as "no animation" — a clip
        // with no length has nothing to play and would divide the scrubber by
        // zero.
        const dur = typeof data.duration === 'number' && isFinite(data.duration) ? data.duration : 0;
        if (!data.has || dur <= 0) {
          setAnimInfo(null);
          return;
        }
        // The stage is sandboxed adversarial code, so this report is untrusted:
        // cap the clip count and every string length (podest applies the same
        // caps), and substitute a placeholder IN PLACE for a non-string entry
        // rather than compacting the array — compaction would shift every later
        // index, so the menu's active mark and onPick(i) would stop matching
        // the stage's real clip indices.
        const clips = Array.isArray(data.clips)
          ? data.clips.slice(0, 200).map((c) => (typeof c === 'string' ? c.slice(0, 120) : ''))
          : [];
        // The stage's own index, clamped by it. Used for DISPLAY only — which
        // row the picker ticks — and deliberately NOT written back into
        // animClipRef: a freshly built document reports its schema default of
        // 0, so adopting it would throw away the user's chosen clip on every
        // shader edit. The ref stays the request; the report is the answer.
        const clip = (typeof data.clip === 'number' && isFinite(data.clip) ? data.clip : 0) | 0;
        setAnimInfo({
          duration: dur,
          canInPlace: !!data.canInPlace,
          name: typeof data.name === 'string' ? data.name.slice(0, 120) : '',
          clip,
          clips,
        });
        // Restore this parent's state into the freshly built document: the
        // toggles AND the playhead, so a shader edit mid-animation resumes
        // where it was instead of snapping to frame 0.
        iframeRef.current?.contentWindow?.postMessage({
          type: 'fs:anim-set',
          // `clip` leads: the component re-derives duration/canInPlace and
          // rebinds at 0 on a clip change, so the time must follow it.
          clip: animClipRef.current,
          playing: animStateRef.current.playing,
          inPlace: animStateRef.current.inPlace,
          // Deliberately UNCLAMPED: `dur` here is the fresh document's
          // schema-default clip 0, not the clip this message selects, so a
          // Math.min against it truncated the remembered playhead of a longer
          // clip and flashed a wrong pose on every shader edit. The stage's
          // own seek() clamps against the post-swap duration.
          time: animTimeRef.current,
        }, '*');
        return;
      }
      if (data.type === 'fs:anim-time') {
        if (typeof data.time !== 'number' || !isFinite(data.time)) return;
        animTimeRef.current = data.time;
        // While the user drags, the pointer owns the thumb — a report landing
        // mid-gesture would fight it back to the playhead.
        if (!scrubbingRef.current) paintThumb(data.time);
        return;
      }
      if (data.type === 'fs:activity') {
        // Eval telemetry only (no-op otherwise): input INSIDE the preview is
        // invisible to the parent's own capture-phase listeners, so without
        // this a participant studying the shader for minutes reads as idle
        // and gets timed out of active time. Throttled in the stage; the
        // payload is a bare presence signal, never what was done.
        evalLog('activity', { source: 'preview' });
        // The same presence holds off the memory budget's quiet rebuild.
        lastActivityRef.current = performance.now();
        return;
      }
      if (data.type === 'fs:stats') {
        // Frame-rate report from the stage's render loop (~4x/s while on).
        // Written straight to the DOM — see the showStats declaration for why
        // this must not go through state. The numbers come from the sandboxed
        // iframe, so they are coerced and bounded before they reach textContent
        // (podest's paintStats does the same); textContent only, never HTML.
        const el = statsRef.current;
        if (!el || !showStatsRef.current) return;
        const f = typeof data.fps === 'number' && isFinite(data.fps)
          ? Math.min(9999, Math.max(0, data.fps)) : 0;
        const ms = typeof data.ms === 'number' && isFinite(data.ms)
          ? Math.min(9999, Math.max(0, data.ms)) : 0;
        el.textContent = `${Math.round(f)} FPS · ${ms.toFixed(1)} ms`;
        return;
      }
      if (data.type === 'fs:preview-drag') {
        // Drag entered/left the iframe region — mirror the drop veil.
        iframeDragRef.current = !!data.on;
        refreshDropVeil();
        return;
      }
      if (data.type === 'fs:preview-drop') {
        // Files dropped ON the iframe, forwarded as structured-cloned File
        // objects. Zero both drag signals (an iframe drop produces no parent
        // dragleave) and accept only real Files — a forged message from
        // adversarial shader code can't smuggle anything else into the loader.
        dragDepthRef.current = 0;
        iframeDragRef.current = false;
        refreshDropVeil();
        const dropped = Array.isArray(data.files)
          ? data.files.filter((f): f is File => f instanceof File)
          : [];
        if (dropped.length) handleDroppedFilesRef.current(dropped, 'iframe');
        return;
      }
      if (data.type === 'fs:preview-error') {
        // The shader failed: no fs:preview-ready is coming. Drop the overlay so
        // the iframe's error message is readable.
        setCompiling(false);
        // Capped at the overlay's own 2000 characters (tslToPreviewHTML's
        // error overlay, `.slice(0, 2000)`). The hot-swap receiver posts a
        // compile error raw, and any module can post this message itself: one
        // 50M-character message froze the editor for ~2.8 s laying out the
        // text node (M4 Max; review 2026-10-11). A real error is posted last by
        // the overlay, already capped, so it reads the same.
        if (typeof data.message === 'string') setPreviewErrorMessage(data.message.slice(0, 2000));
        return;
      }
      if (data.type === 'fs:preview-ready') {
        setCompiling(false);
        // A fresh success clears whatever error the last apply left showing —
        // same condition the iframe's own __fsClearError uses.
        setPreviewErrorMessage(null);
        // THREE senders, one meaning ("a shader just bound, with its schema's
        // defaults"): the boot handshake (untagged), a hot swap's ack (tagged
        // with its gen, checked above), and the stage after a geometry change
        // made it RE-APPLY the shader (untagged: the teapot's new tessellation,
        // or a move to or from the teapot). A re-apply rebuilds the uniform map
        // from the schema, so without the re-push below one Subd step put a
        // tuned value back to its default in the frame while the overlay still
        // showed the tuning (review 2026-10-11). An untagged ready never touches
        // the swap watchdog: only the gen guard above may clear it.
        const win = iframeRef.current?.contentWindow;
        if (!win) return;
        // Re-arm the stats reporter. Every shader edit swaps srcDoc, so the
        // fresh component boots OFF — without this replay the readout would go
        // dead on the first edit after switching it on and never come back,
        // which reads as the toggle being broken. podest replays the same
        // message from applyStateToStage for the same reason.
        if (showStatsRef.current) win.postMessage({ type: 'fs:stats-on', on: true }, '*');
        // The render mode, for the same reason: a fresh document draws every
        // frame until told otherwise (previewRenderMode.ts).
        win.postMessage({ type: RENDER_MODE_MESSAGE, continuous: renderContinuousRef.current }, '*');
        // The geometry, because the document may have been baked before the
        // graph that decides it was there (`geometryMessageRef`). The stage
        // drops a message equal to what it shows (`__lastGeometryKey`, seeded
        // from the baked state), so this is a no-op on every ready but the
        // one that follows a missed post, and it re-applies no shader unless
        // the mesh itself is replaced (previewGeometryApply.test.ts).
        if (geometryMessageRef.current) win.postMessage(geometryMessageRef.current, '*');
        // Uniforms aren't baked into the iframe HTML — shaderloader
        // initialises them from the module schema, so the user's
        // current slider values need to be pushed every time a fresh
        // shader binds. The other hot-update channels (bg-color,
        // lighting, playing) ARE baked in via useMemo from stored
        // preferences, so re-pushing them here would just redo work the
        // iframe already did at boot. (An UNGUARDED geometry re-push once
        // raced the shader application and left a red material after a
        // refresh; the stage's key and its mesh check are what make the
        // replay above safe.)
        for (const [name, value] of Object.entries(uniformValuesRef.current)) {
          // Values persist by NAME across shader edits, so a name can come
          // back as a different KIND (float property deleted, colour property
          // re-added under the same name). A '#hex' string parseFloats to NaN
          // on a float uniform and a number is garbage to a THREE.Color —
          // push only kind-consistent values and let the schema default stand
          // otherwise.
          //
          // Names this shader doesn't have at all are now skipped outright.
          // The guard used to be `if (kind && …)` over a map built from the
          // CONNECTED rows only, and `kind` was undefined for exactly those
          // names — so the type check short-circuited and a leftover '#rrggbb'
          // could be posted at whatever float uniform later claimed the name.
          // Dropping them is behaviour-identical for the iframe, which already
          // ignores a name it has no uniform for.
          const info = uniformInfoRef.current.get(name);
          if (!info) continue;
          if (typeof value !== (info.kind === 'color' ? 'string' : 'number')) continue;
          // A pump is the only thing that may write a live uniform (the
          // Sound node's, the Galea node's). uniformValues should never contain one (they
          // are filtered out of `uniforms` before anything can store them), but
          // this map is `usePersistedState` with reloadOnProjectImport — an
          // imported project writes it — so an attacker-supplied
          // fs:previewUniformValues could otherwise pin one at a fixed value
          // after every rebuild. Defence in depth, one line; deliberately the
          // BROAD predicate, so it cannot fall behind the split above. Galea's
          // is gated on the graph really holding the node, as its split is: a
          // user property that merely carries such a name stays an ordinary
          // uniform, tuned value and all.
          if (isSoundUniformName(name) || (hasGaleaNodeRef.current && isGaleaUniformName(name))) continue;
          win.postMessage({ type: 'fs:uniform', name, value }, '*');
        }
      } else if (data.type === 'fs:fly-pose') {
        // Forgeable like fs:camera: five finite numbers inside the fly radius.
        // Only while Fly mode is on — a report the user did not cause is dropped.
        const pose = flyOnRef.current ? flyPose(data) : null;
        if (pose) {
          lastActivityRef.current = performance.now();
          flyPoseRef.current = pose;
          try { localStorage.setItem(FLY_POSE_KEY, JSON.stringify(pose)); } catch { /* */ }
        }
      } else if (data.type === 'fs:camera') {
        // Forgeable (the document runs the loaded shader): finite numbers only,
        // and never inside radius 1, which the orbit controls' minDistance of 2
        // cannot reach, the same rule the stored copy obeys on reload.
        const pos = finiteVec3(data);
        // The user is orbiting: hold off the memory budget's quiet rebuild.
        // Stamped BEFORE the radius rule: the orbit controls PAN (enablePan is
        // on), so a real drag can carry the camera inside radius 1 of the
        // origin. Such a report is not stored, but it is still a pointer held
        // inside the frame, which this window cannot see, and a rebuild in the
        // middle of it would snap the view away under the cursor.
        if (pos) lastActivityRef.current = performance.now();
        if (pos && !cameraTooClose(pos)) {
          cameraPosRef.current = pos;
          // Its pair: kept or dropped together, never a target from another view.
          cameraTargetRef.current = cameraTarget(data);
          try { localStorage.setItem('fs:previewCameraPos', JSON.stringify(pos)); } catch { /* */ }
        }
      } else if (data.type === 'fs:rotation') {
        // Finite only: a forged NaN here was baked into the next cold rebuild
        // as `rotation="NaN 0 0"`, and the model vanished until Play or a
        // reload (finiteVec3.ts).
        const rot = finiteVec3(data);
        if (rot) {
          // The ref is updated on EVERY report — it is what the next rebuild
          // and the VR popup read, and it costs nothing. Only the storage
          // write is throttled (see persistRotation): while the turntable
          // spins these arrive five times a second and never stop.
          rotationRef.current = rot;
          persistRotation();
        }
      }
    };
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, []);

  // Forward a "show me this mesh" hint to the sandboxed document. Fire and
  // forget by design: with no model loaded, the pane collapsed, or the iframe
  // mid-rebuild there is simply nothing to light up, and a hover hint that
  // reports its own failure would be worse than one that quietly does nothing.
  useEffect(() => {
    const onHighlight = (e: Event) => {
      const detail = (e as CustomEvent<MeshHighlightDetail>).detail;
      const win = iframeRef.current?.contentWindow;
      if (!win) return;
      const name = typeof detail?.name === 'string' ? detail.name : null;
      // The list form (an index section's meshes) rides beside the single
      // name; the sandbox script prefers it when it is non-empty.
      const names = sanitizeHighlightNames(detail?.names);
      win.postMessage({ type: 'fs:highlight-mesh', name, names }, '*');
    };
    window.addEventListener(MESH_HIGHLIGHT_EVENT, onHighlight);
    return () => window.removeEventListener(MESH_HIGHLIGHT_EVENT, onHighlight);
  }, []);

  // Reset the iframe to defaults: camera home, studio lighting, default
  // subdivision, and every property uniform back to its shader-defined value.
  // Min/max bounds and bg color are user preferences, not part of the reset.
  /**
   * Switch Fly mode on or off in the live document, resuming the stored pose (or,
   * with none, starting from the orbit view). The frame gets FOCUS so the keys
   * reach it at once — left on this button, W/A/S/D would land on the node
   * canvas instead (A selects every node).
   */
  const toggleFly = useCallback(() => {
    const on = !flyOnRef.current;
    flyOnRef.current = on;
    setFlyOn(on);
    try { localStorage.setItem(FLY_ON_KEY, String(on)); } catch { /* */ }
    const frame = iframeRef.current;
    frame?.contentWindow?.postMessage({ type: 'fs:fly', on, pose: on ? flyPoseRef.current : null, ...flyTuningRef.current }, '*');
    if (on) {
      try { frame?.focus(); } catch { /* */ }
    }
  }, []);

  /** A speed / field-of-view change from the Fly menu: stored, and posted to the
   *  live stage, which applies the fov at once while flying (or on take-off). */
  const setFlyTuning = useCallback((next: FlySettings) => {
    const tuned = flySettings(next);
    flyTuningRef.current = tuned;
    setFlyTuningState(tuned);
    try { localStorage.setItem(FLY_SETTINGS_KEY, JSON.stringify(tuned)); } catch { /* */ }
    iframeRef.current?.contentWindow?.postMessage({ type: 'fs:fly-settings', ...tuned }, '*');
  }, []);

  const handleReset = useCallback(() => {
    // Camera: clear the saved view AND tell the live iframe to snap home now
    cameraPosRef.current = null;
    cameraTargetRef.current = null;
    rotationRef.current = null;
    try { localStorage.removeItem('fs:previewCameraPos'); } catch { /* */ }
    try { localStorage.removeItem('fs:previewRotation'); } catch { /* */ }
    // The fly-through's saved spot too: the stage puts a flying camera home
    // (facing the object) on the same message, and reports that pose back.
    flyPoseRef.current = null;
    try { localStorage.removeItem(FLY_POSE_KEY); } catch { /* */ }
    const win = iframeRef.current?.contentWindow;
    win?.postMessage({ type: 'fs:reset-camera' }, '*');

    // Lighting + subdivision back to defaults, playback paused. If these are
    // already at the default the setState is a no-op and no iframe rebuild
    // happens — that's fine because we still push uniform values via
    // postMessage below.
    setLighting('studio');
    setSubdivision(SUBDIVISION_DEFAULT);
    setPlaying(false);

    // Property uniforms back to their shader defaults: push them to the iframe
    // immediately (the rebuild path's fs:preview-ready handler is a safety net
    // for the case where lighting/subdivision did trigger a rebuild), then
    // FORGET the tuning rather than storing the defaults as if the user had
    // chosen them — writing them back re-armed the "stored value wins over the
    // node's number" trap for every uniform in the shader, which is the exact
    // opposite of what a button labelled Reset promises. Deleting also stops
    // this being the one place that PRUNES a map documented as never pruned:
    // the old whole-map replace wiped remembered values for every uniform
    // belonging to some other shader.
    const names = nonMicUniforms.map((u) => u.name);
    for (const u of nonMicUniforms) {
      win?.postMessage({ type: 'fs:uniform', name: u.name, value: u.defaultValue }, '*');
    }
    setUniformValues((prev) => clearUniformValues(prev, names));
  }, [nonMicUniforms]);

  // Slider drag / colour pick → live uniform update via postMessage
  const handleUniformChange = useCallback((name: string, value: number | string) => {
    setUniformValues((prev) => ({ ...prev, [name]: value }));
    iframeRef.current?.contentWindow?.postMessage({ type: 'fs:uniform', name, value }, '*');
  }, []);

  /**
   * Adopt the graph's number for one uniform — the escape hatch from a tuning
   * that has outlived its usefulness, reachable from the overlay row's chip.
   */
  const revertUniform = useCallback((name: string) => {
    const info = uniformInfoRef.current.get(name);
    if (!info || info.unparsed) return;
    setUniformValues((prev) => clearUniformValue(prev, name));
    delete seededBoundsRef.current[name];
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'fs:uniform', name, value: info.defaultValue }, '*');
  }, []);

  /**
   * An edit to a property node's NUMBER is the one act that outranks a value
   * tuned in this overlay. Without it the preview persisted tuning by name and
   * re-pushed it after every rebuild, so the node said one thing and the shader
   * ran another, forever — and on a binary channel like Discard that reads as
   * the app being broken.
   *
   * It arrives as an event rather than a store subscription so the panel
   * doesn't re-render on every pointermove (the same reason
   * connectedPropNamesKey and the imperative getState() reads exist), and the
   * store dispatches it from `updateNodeData`, the authoring chokepoint —
   * import, undo/redo, the code→graph sync and "Set as default" all go through
   * setNodes and correctly stay silent.
   *
   * Bounded by uniformInfoRef: it can only ever touch a name the CURRENT
   * shader has, which excludes the Sound node's uniforms structurally while
   * still working for a user property that happens to be called `sound1_bass` in
   * a graph with no Sound node in it. The hot fs:uniform post is what makes a
   * node scrub drive the preview at pointer rate instead of waiting out the
   * 200ms rebuild debounce.
   */
  useEffect(() => {
    const onAuthored = (e: Event) => {
      const d = (e as CustomEvent).detail as { name?: unknown; value?: unknown } | null;
      if (!d || typeof d.name !== 'string') return;
      const info = uniformInfoRef.current.get(d.name);
      if (!info) return;
      if (typeof d.value !== (info.kind === 'color' ? 'string' : 'number')) return;
      const name = d.name;
      // Idempotent: only the first frame of a scrub has anything to delete, so
      // frames 2..N get the same object back, React bails out of the setState
      // and localStorage is never rewritten per pointermove.
      setUniformValues((prev) => clearUniformValue(prev, name));
      // Drop the frozen fallback bounds too — the row is about to display a
      // number that may sit far outside a range seeded from the old one.
      delete seededBoundsRef.current[name];
      iframeRef.current?.contentWindow?.postMessage(
        { type: 'fs:uniform', name, value: d.value as number | string }, '*');
    };
    window.addEventListener('fs:uniform-authored', onAuthored);
    return () => window.removeEventListener('fs:uniform-authored', onAuthored);
  }, [setUniformValues]);

  /**
   * "Set as default" — bake the tuned uniform values into the graph, so they
   * become the shader's authored defaults (and thus the defaults in the
   * generated code, the A-Frame tab, and the exported module's `schema`).
   *
   * Deliberately NOT a per-slider write: uniformValues stays overlay-local so
   * scrubbing doesn't tear the iframe down (see the note on the state above).
   * This one click is where the user opts INTO that rebuild.
   */
  const handleSetDefaults = useCallback(() => {
    const store = useAppStore.getState();
    // Read nodes imperatively — subscribing to s.nodes here would re-render
    // the whole panel on every drag pointermove (see connectedPropNamesKey).
    //
    // varNames comes from a FRESH graphToCode rather than store.nodeVarNames:
    // that map is only refreshed on the graph→code path, so after a code-panel
    // Apply (which ends in setNodes(..., 'code')) it is stale, and a stale
    // name would write a tuned value into the wrong node.
    const { varNames } = graphToCode(store.nodes, store.edges, NODE_REGISTRY);
    const plan = planUniformDefaults(store.nodes, varNames, uniforms, uniformValuesRef.current);
    // No clearing of uniformValues here on purpose: the bake moves the authored
    // default, so the now-redundant stored value stops being an override BY
    // DERIVATION and the chip goes out on its own. Clearing in the handler
    // would be wrong three ways — it would sit BELOW this early return, so a
    // re-bake of an already-baked value (planUniformDefaults skips anything
    // already equal to 9 significant digits) would strand a chip next to a
    // dead button; it would paint an intermediate render at a third value,
    // since the graph→code pass is a passive effect and previewCode can't
    // update in the same commit; and it would make undo of "Set as default"
    // lose the tuning it just baked.
    if (plan.size === 0) return;
    store.pushHistory(); // setNodes doesn't push on its own
    store.setNodes(applyUniformDefaults(store.nodes, plan), 'graph');
  }, [uniforms]);

  const handleBoundsChange = useCallback((name: string, key: 'min' | 'max', value: number) => {
    setUniformBounds((prev) => {
      // Baseline for the not-yet-edited bound = the SAME frozen seed the
      // slider row displays, so editing one bound never jumps the other.
      //
      // The third-order fallback must use the DISPLAYED value: with nothing
      // seeded into uniformValues any more, `uniformValuesRef.current[name]` is
      // undefined for every untuned uniform and seedBounds(undefined) collapses
      // to 0..1 — the fixed fallback that snapped dropped presets broken.
      const current =
        prev[name]
        ?? seededBoundsRef.current[name]
        ?? seedBounds(uniformValuesRef.current[name] ?? uniformInfoRef.current.get(name)?.defaultValue);
      return { ...prev, [name]: { ...current, [key]: value } };
    });
  }, []);

  // Project-file import (CodeEditor → dispatch `fs:project-imported`):
  // localStorage has already been overwritten with the imported preview prefs
  // by the time this fires. The usePersistedState hooks re-read their own
  // keys; the camera/rotation refs — seeded once at mount — are re-read here.
  useEffect(() => {
    const handler = () => {
      cameraPosRef.current = loadCameraPos();
      // The imported view carries no target: face the origin, as on a reload.
      cameraTargetRef.current = null;
      rotationRef.current = loadRotation();
    };
    window.addEventListener('fs:project-imported', handler);
    return () => window.removeEventListener('fs:project-imported', handler);
  }, []);

  // Model-backed geometries (built-in OBJs + a dropped mesh) ignore the
  // subdivision slider entirely. Folding the value to a constant in the dep
  // list (instead of the live state) means dragging the slider while a model
  // is selected doesn't rebuild the iframe to produce identical HTML.
  const effectiveSubdivision = isModelGeometry(previewGeometry) ? 0 : subdivision;

  // …and at the moment a WIRE makes the pairing wrong, the canvas — where the
  // wire was just made — says so once too. Only a GRAPH-caused change: when
  // the shown model changed in the same step, the user is looking at the pane,
  // whose notice already says it — and so when a Splat Output's "React to
  // light" changed in it (unticked, or undone), since that is the setting the
  // Normal notice asks for: telling the user to tick the box they just
  // unticked is noise (utils/splatLight.ts `litSplatCount`). Never over a note
  // that is still up (an import report would be replaced).
  const shownModelKey = `${previewGeometry}|${previewMesh?.id ?? ''}`;
  const litSplats = useAppStore((s) => litSplatCount(s.nodes));
  const lastFitRef = useRef({ issue: sinkIssue, shownModelKey, litSplats });
  useEffect(() => {
    const prev = lastFitRef.current;
    lastFitRef.current = { issue: sinkIssue, shownModelKey, litSplats };
    if (sinkIssue === null || sinkIssue === prev.issue || shownModelKey !== prev.shownModelKey || litSplats !== prev.litSplats) return;
    const store = useAppStore.getState();
    if (store.importNote) return;
    store.showImportNote([{ kind: 'sink-model', issue: sinkIssue, name: store.previewMesh?.name ?? '' }]);
  }, [sinkIssue, shownModelKey, litSplats]);

  // What the pane renders, for contextual EXPORT (engine/exportModel.ts) and the embed tabs:
  // the raw slider value, since the teapot's resolution IS the subdivision.
  const setPreviewShape = useAppStore((s) => s.setPreviewShape);
  useEffect(() => {
    setPreviewShape({ geometry: previewGeometry, subdivision, marchWindow: marchWindow ?? 1 });
  }, [previewGeometry, subdivision, marchWindow, setPreviewShape]);

  // The iframe's document. It travels as `srcDoc` (the `sandbox` attribute's
  // comment says why not a blob URL); what rebuilds it and what is hot-swapped
  // is classified above `coldDocKey` — see docs/dev/preview-and-runtime.md.

  /**
   * The module's SECOND debounced input, the material settings:
   * `updateSettings` mints a BRAND-NEW settings object per call
   * (`{ ...settings, ...patch }` in ShaderSettingsMenu), and the Alpha Clip
   * threshold is an `<input type="range">` whose onChange fires per
   * pointermove. The default material's settings reach the module only through
   * `buildShaderModule`'s option, never through `previewCode`, so
   * `debouncedPreviewCode` could not cover them.
   *
   * Debounced as a KEY, not as the object: the module memo below reads the
   * LIVE `materialSettings` whenever it recomputes and lists only this settled
   * key in its deps, so nothing has to be reconstructed out of JSON. A cold
   * rebuild FLUSHES it together with the code (`settleColdRebuild` below):
   * before that, a cold key inside 200 ms of a settings edit baked the
   * PREVIOUS Transparent / Side / Alpha clip / Flat / displacement mode into
   * the fresh document until the swap corrected it. The key is stringified
   * from a small flat object; `updateSettings` spreads, so an existing key
   * keeps its position and only a real change moves the string.
   */
  const materialSettingsKey = useMemo(
    () => JSON.stringify(materialSettings ?? null),
    [materialSettings],
  );
  const [debouncedMaterialSettingsKey, settleMaterialSettings] =
    useDebounced(materialSettingsKey, PREVIEW_REBUILD_DEBOUNCE_MS);

  // Dropped meshes key on their id so re-dropping a file (same name, new
  // bytes) still forces a fresh document — the feed only ever applies to the
  // document built for exactly that mesh instance.
  const geometryRebuildKey = isModelGeometry(previewGeometry)
    ? (previewGeometry === 'custom' ? `custom:${previewMesh?.id ?? 0}` : previewGeometry)
    : '__primitive__';
  // Track it for the message handler, and drop a now-stale inventory the
  // moment the model changes rather than waiting for the new document to
  // report: a picker showing the previous model's meshes is worse than one
  // showing none, because only the second is obviously "not ready yet".
  useEffect(() => {
    modelKeyRef.current = geometryRebuildKey;
    const store = useAppStore.getState();
    if (store.previewMeshInventory && store.previewMeshInventory.key !== geometryRebuildKey) {
      store.setPreviewMeshInventory(null);
    }
  }, [geometryRebuildKey]);

  /**
   * The ES MODULE the preview runs — the HOT half of the preview.
   *
   * Everything that changes only this string is delivered to the LIVE document
   * over `fs:shader` (SHADER_HOT_SWAP_SCRIPT) instead of rebuilding it, which
   * is what lets the camera, the spin phase, the animation playhead, the tuned
   * uniforms and `time` itself survive an edit.
   *
   * `materialSettings` is read LIVE while only its debounced KEY is in the dep
   * list (the Alpha Clip slider mints a new settings object per pointermove);
   * a cold rebuild flushes that key first, so the document it bakes carries
   * the current settings.
   *
   * Image payloads ride the generated code as short `fs-asset:` placeholders
   * (engine/imageAssets.ts) and are NOT expanded into this module: the module
   * text stays placeholder-only on the parent side, and the sandboxed
   * document resolves the placeholders itself, from payloads that cross ONCE
   * per key per document (engine/previewAssetFeed.ts — the boot list baked in
   * the document memo below, later keys posted by `postShaderSwap` right
   * before the `fs:shader` they belong to). A scrub therefore posts the small
   * placeholder module, not megabytes of `data:` URLs per edit.
   *
   * Both sites plan those payloads from `moduleNodes`, the nodes THIS module
   * was generated from (settled with its code as one value, settledPreview.ts,
   * and read through `settledRef`), and never from the live store. A key is
   * `<node id>-<payload hash>`, so it exists only on the nodes its code came
   * from, and the live nodes run ahead of a debounced module: a cold rebuild
   * inside the debounce (Mesh with Materials swaps the model in the same tick
   * it replaces the graph) baked the PREVIOUS module with a boot list planned
   * from nodes that no longer held its key, and the document ran
   * `img.src = "fs-asset:…"`, which is
   * ERR_UNKNOWN_URL_SCHEME plus ~100 ms of the 1x1 black fallback on the new
   * model (2026-10-08). The payload hash in the key proves an image change
   * always changes the code; it never proved the code had caught up with the
   * nodes. Still no `s.nodes` selector: the pair is cut inside the store
   * subscription and committed only when the code moves, so a drag frame
   * re-renders nothing. The XR popup still inlines (`inlineImageAssetsFromNodes`
   * at the gesture, code and nodes read together): a top-level document has no
   * parent to feed it.
   */
  // The Output's loader-0.6 MIRROR plan — the index sections' GLTFLoader mesh
  // names ride node data, not the code (materialPartsContract R7), so they are
  // a real dep of the module. Two-step: a cheap string key per notify, the plan
  // rebuilt from getState() only when the key moves.
  const mirrorKey = useAppStore((s) => mirrorPlanKey(materialPartsMirrorPlanAcross(contributingOutputs(s.nodes))));
  const previewModule = useMemo(
    () => buildPreviewShaderModule(
      debouncedPreviewCode,
      materialSettings,
      materialPartsMirrorPlanAcross(contributingOutputs(useAppStore.getState().nodes)),
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [debouncedPreviewCode, debouncedMaterialSettingsKey, mirrorKey],
  );

  /**
   * WHAT REBUILDS THE DOCUMENT AND WHAT DOES NOT — the classification this
   * whole feature rests on. Getting it wrong yields a stale picture that looks
   * right, which is worse than any crash, so every input to the document is
   * listed here and labelled.
   *
   * HOT (delivered to the live document, never rebuilds it):
   *   · debouncedPreviewCode        → the module text            → fs:shader
   *   · moduleNodes (settled WITH the code) → its image payloads
   *                                   → fs:image-assets, just before that fs:shader
   *   · debouncedMaterialSettingsKey→ the module text (it is a
   *                                   buildShaderModule option)  → fs:shader
   *   · previewGeometry (primitives + marchSphere) → fs:geometry
   *   · effectiveSubdivision                       → fs:geometry
   *   · marchWindow (the a-sphere radius)          → fs:geometry
   *   · bgColor                                    → fs:bg-color
   *   · stage                                      → fs:stage
   *   · effLighting                                → fs:lighting
   *   · playing                                    → fs:playing
   *   · uniform values                             → fs:uniform
   *   · renderContinuous (the module reads time, the turntable, a playing
   *     clip, a shown splat, the FPS readout, an armed Sound capture)
   *                                                → fs:render-mode, replayed
   *                                                  on every fs:preview-ready
   *
   * COLD (must bake into a fresh document — folded into `coldInputsKey`):
   *   · geometryRebuildKey — obj-model/gltf-model plumbing, the GLTF_ANIM
   *     script's presence, the model feed's expected key and the mesh
   *     inventory key are all decided at emit time; and swapping a live scene
   *     across the OBJ↔primitive boundary is what crashes the r184 WebGPU
   *     renderer in getAttributes.
   *   · forceWebGL2 — the backend is chosen by the pre-flight BEFORE the scene
   *     exists. There is no runtime move that changes it.
   *   · coldGen — the ack watchdog's escalation, the retained-memory budget's
   *     quiet-moment rebuild (previewMemoryBudget.ts), and the manual handle.
   *   · previewModule, but ONLY while HOT_SWAP_ENABLED is off — that is the
   *     switch that returns this to its pre-hot-swap behaviour.
   *
   * READ AT MEMO TIME, deliberately not deps (each has its own channel above,
   * or is a restore target rather than an input):
   *   · previewGeometry / marchWindow / playing / bgColor / stage / language /
   *     effLighting / effectiveSubdivision / previewMesh — hot, and listing them would
   *     rebuild the document to emit HTML the running one already matches.
   *   · moduleNodes (through `settledRef`) — the nodes previewModule was
   *     generated from, for the boot asset list; it only ever moves together
   *     with the code it belongs to.
   *   · cameraPosRef / rotationRef — restore targets, read at rebuild time;
   *     listing them would rebuild on every reported camera move, forever.
   *
   * `coldInputsKey` folds the COLD list into one string. Nothing is keyed on
   * it directly: the document is keyed on `coldDocKey`, that string ADOPTED by
   * `useColdRebuildKey` only after `settleColdRebuild` has committed both of
   * the module's debounced inputs (the newest pair the debounce has cut, still
   * held or committed by its timer but not yet rendered, and the material
   * settings' key), and only once every effect of the commit that moved it has
   * run. So EVERY cold rebuild — by any input above or a future one — bakes
   * the newest code there is, including the code a graph edit in that same
   * commit produced (the graph→code pass is one of those effects): a Raymarch
   * Output starting or stopping to drive while a model is shown moves
   * `geometryRebuildKey` in the very render of the edit. (An edit, then a
   * Model switch or the WGSL/GLSL toggle inside the 200 ms, rebuilt with the
   * PREVIOUS module: the old picture on the new document for up to ~100 ms,
   * measured 2026-10-09.) Code cut in a LATER commit reaches the fresh
   * document by swap, like any edit. `coldDocKey` is the document memo's ONLY
   * dependency and the iframe's `key`, so the
   * classification above is enforceable: previewRebuild.test.ts fails if a dep
   * appears that this comment does not name, or if anything but
   * `useColdRebuildKey` reads `coldInputsKey`.
   */
  const coldInputsKey = `${geometryRebuildKey}|${forceWebGL2 ? 1 : 0}|${coldGen}`
    + (HOT_SWAP_ENABLED ? '' : `|${previewModule}`);
  const settleColdRebuild = useCallback(() => {
    settlePendingPreview();
    settleMaterialSettings();
  }, [settlePendingPreview, settleMaterialSettings]);
  const [coldDocKey, coldRebuildPending] = useColdRebuildKey(coldInputsKey, settleColdRebuild);
  // The document hold the iframe and both effects below gate on: the boot
  // mesh read, and, before any document is up (`runningModuleRef` is seeded by
  // the first attach and never null again), a pending cold rebuild, so a boot
  // with a dropped model still builds ONE document (`holdsDocument`).
  const waitingForBootMesh = holdsDocument(bootMeshHeld, coldRebuildPending, runningModuleRef.current !== null);

  /**
   * The document, plus the module it was BAKED with.
   *
   * Returning both from one memo is what makes the hot-swap effect below
   * correct without a ref written during render: when a cold rebuild and a
   * code edit land in the same render, `bakedModule === previewModule` and the
   * effect knows the new document already carries the change; when only the
   * code moved, `bakedModule` is the previous one and the effect posts.
   */
  const [previewHtml, bakedModule, bootAssetKeys] = useMemo(() => {
    // The payloads the boot module references, from the nodes it was generated
    // from (see previewModule), baked so the resolver maps them before the boot
    // blob is minted; `boot.sent` seeds what the hot channel must not re-send.
    const moduleNodes = settledRef.current.nodes;
    const boot = planPreviewAssetFeed(new Set(), collectImageAssets(moduleNodes), previewModule);
    const options: PreviewOptions = {
      geometry: previewGeometry,
      marchWindow: marchWindow ?? 1,
      animate: playing,
      materialSettings,
      bgColor,
      // The XR popup has no backdrop; this is the pane's document only.
      stage,
      lighting: effLighting,
      subdivision: effectiveSubdivision,
      customModel: previewGeometry === 'custom' && previewMesh
        ? { kind: previewMesh.kind, id: previewMesh.id }
        : null,
      // Backend is decided at document boot, so the toggle joins the rebuild
      // deps below (unlike bg/lighting/subdivision, which hot-update).
      forceWebGL2,
      // Read from the ref at memo time so the user's current camera angle
      // survives setting changes (subdivision, lighting, etc.) without
      // joining the dep list (which would cause an infinite rebuild loop).
      initialCameraPosition: cameraPosRef.current,
      initialCameraTarget: cameraTargetRef.current,
      initialRotation: rotationRef.current,
      initialFly: flyOnRef.current ? { pose: flyPoseRef.current, settings: flyTuningRef.current } : null,
      // The exact bytes the hot channel will post, so the document's baked
      // module and the channel's idempotency seed cannot differ (see
      // PreviewOptions.shaderModule). It is built from the same code passed
      // below, so the option only saves the work — it cannot change the result.
      shaderModule: previewModule,
      imageAssets: boot.entries,
    };
    return [tslToPreviewHTML(debouncedPreviewCode, options), previewModule, boot.sent] as const;
    // `marchWindow` is deliberately NOT a dep, even though the options above
    // read it: it is the driving Raymarch Output's Window radius, edited by a
    // DragNumberInput that fires per pointermove, so listing it reloaded the
    // whole document once per frame of a scrub. It is redundant twice over.
    // The a-sphere's radius is already hot-swapped by the fs:geometry effect
    // below (whose deps DO include it — `marchSphere` is a primitive, so that
    // effect runs), and graphToCode emits the same number as
    // `const win = float(…)` inside the march, so a radius change reaches
    // `previewModule` anyway — on the debounce, as it should. The null↔number
    // transitions used to rebuild the document, because they flip `sdfDrives`
    // and so change `materialSettings` (side: 'double'); that now travels down
    // the hot channel like any other module change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coldDocKey]);

  // A new srcDoc means a full document reload, so raise the overlay again. Only
  // rebuilds go through here — the postMessage hot-update channels below mutate
  // the live scene and must NOT flash it.
  useEffect(() => {
    // `waitingForBootMesh` is a GATE **and a dep**: while the hold is on there
    // is no document to seed, and when it lifts nothing else in this list has
    // to move — so without the dep the document that finally attaches would
    // run with the refs never seeded for it.
    if (!containerReady || waitingForBootMesh) return;
    // The fresh document runs the module it was baked with. Declared ABOVE the
    // hot-swap effect, so in a render that both rebuilds and edits, the swap's
    // bail already sees the new document's module and posts nothing.
    runningModuleRef.current = bakedModule;
    // …and holds exactly the boot assets (engine/previewAssetFeed.ts).
    sentAssetKeysRef.current = new Set(bootAssetKeys);
    // …and nothing a swap left behind: the memory budget starts again, and a
    // quiet rebuild still waiting finds the tally under budget and stops
    // (previewMemoryBudget.ts).
    retainedRef.current = { bytes: 0, swaps: 0 };
    // What the first swap or re-apply will leave behind: the baked module's
    // textures, from the nodes it was generated from (this render's pair, as
    // the memo read it — no render runs between a commit and its effects).
    bakedTextureBytesRef.current = moduleImageTextureBytes(settledRef.current.nodes, bakedModule);
    runningTextureBytesRef.current = bakedTextureBytesRef.current;
    // A rebuild supersedes anything the hot channel was still waiting on: the
    // document that would have acked is being thrown away.
    clearHotSwapWait();
    hotGenRef.current += 1;
    setCompiling(true);
    // A fresh document starts with no error of its own — don't show the
    // outgoing document's message over the incoming one's blank slate.
    setPreviewErrorMessage(null);
    const id = setTimeout(() => setCompiling(false), COMPILE_OVERLAY_TIMEOUT_MS);
    return () => clearTimeout(id);
  }, [previewHtml, bakedModule, bootAssetKeys, containerReady, waitingForBootMesh, clearHotSwapWait]);

  /**
   * Send a module to the LIVE document and start waiting for its ack.
   *
   * Two timers. The pill only appears if the swap is still unanswered after
   * HOT_SWAP_PILL_DELAY_MS, so the ordinary tens-of-milliseconds case draws
   * nothing at all. The watchdog is the real safety net: no gen-tagged ack
   * within HOT_SWAP_ACK_TIMEOUT_MS and we stop trusting the live document and
   * rebuild it, rather than leave the previous picture standing under new code.
   *
   * Stable identity (it touches only refs and setters), because the iframe's
   * load handler calls it too — see the replay there.
   *
   * `codeNodes` are the nodes `code` was generated from (the settled pair's,
   * `moduleNodes` at both call sites): its `fs-asset:` keys live on them.
   */
  const postShaderSwap = useCallback((code: string, codeNodes: AppNode[]) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    clearHotSwapWait();
    const gen = ++hotGenRef.current;
    // The payloads this module references that the document has not received
    // go FIRST (postMessage is FIFO per target), so the resolver knows every
    // key by the time the swap mints its blob. Planned from `codeNodes`, never
    // the live store, which may already hold the NEXT graph — see the
    // previewModule comment.
    const feed = planPreviewAssetFeed(sentAssetKeysRef.current, collectImageAssets(codeNodes), code);
    if (feed.entries.length > 0) win.postMessage({ type: PREVIEW_ASSETS_MESSAGE, entries: feed.entries }, '*');
    sentAssetKeysRef.current = feed.sent;
    win.postMessage({ type: SHADER_SWAP_MESSAGE, code, gen }, '*');
    runningModuleRef.current = code;
    // What this import leaves in the live document for good: the OUTGOING
    // module's textures (one per distinct picture x texture spec), and the
    // Blob of every payload just posted (previewMemoryBudget.ts). The incoming
    // module is what a fresh document would hold too, so it is only recorded,
    // for the next swap or re-apply to charge.
    chargeRetained(runningTextureBytesRef.current + assetFeedBytes(feed.entries));
    runningTextureBytesRef.current = moduleImageTextureBytes(codeNodes, code);

    hotPillTimerRef.current = window.setTimeout(() => {
      hotPillTimerRef.current = null;
      setHotSwapSlow(true);
    }, HOT_SWAP_PILL_DELAY_MS);
    hotAckTimerRef.current = window.setTimeout(escalateUnackedSwap, HOT_SWAP_ACK_TIMEOUT_MS);
  }, [clearHotSwapWait, escalateUnackedSwap, chargeRetained]);

  /**
   * THE HOT SWAP: an edit goes to the LIVE document instead of building a new
   * one, which is what lets the camera, the spin phase, the animation
   * playhead, the tuned uniforms and `time` survive it.
   *
   * The bail compares against the module the live document is RUNNING
   * (`runningModuleRef`), never `bakedModule`; that one line also covers first
   * mount, a cold rebuild and StrictMode's double fire — previewRebuild.test.ts.
   */
  useEffect(() => {
    if (!HOT_SWAP_ENABLED) return;
    // Same gate as the rebuild effect, and for a sharper reason: during the
    // boot hold the iframe is still `about:blank`, so a swap would post into
    // nothing, advance `runningModuleRef` past a module no document is
    // running, and arm the ack watchdog against a document that cannot ack.
    if (!containerReady || waitingForBootMesh) return;
    if (previewModule === runningModuleRef.current) return;
    // This render's pair: no render runs between a commit and its effects.
    const moduleNodes = settledRef.current.nodes;
    postShaderSwap(previewModule, moduleNodes);
    return clearHotSwapWait;
    // The settled pair is deliberately NOT a dep: every dep above SUPERSEDES
    // the swap in flight, and the nodes alone do not: two codes can build the
    // SAME module (buildShaderModule re-assembles what it parses), and a
    // re-run for the nodes would run the cleanup, cancelling the in-flight
    // swap's ack watchdog, then bail without arming a new one.
  }, [previewModule, bakedModule, containerReady, waitingForBootMesh, postShaderSwap, clearHotSwapWait]);

  /**
   * Ask the stage to start or stop measuring, and mirror the flag into the ref
   * the (mount-once) message handler reads.
   *
   * Blanking on the way OUT is what stops a stale number sitting frozen over
   * the viewport: reports stop arriving the moment the stage is told to stop,
   * so whatever was on screen would otherwise stay there, indistinguishable
   * from a real reading — and on the way back in it would flash that old value
   * for the ~250 ms before the first fresh report. Same reasoning as podest's
   * applyStats.
   */
  useEffect(() => {
    showStatsRef.current = showStats;
    if (statsRef.current) statsRef.current.textContent = showStats ? STATS_PLACEHOLDER : '';
    iframeRef.current?.contentWindow?.postMessage({ type: 'fs:stats-on', on: showStats }, '*');
  }, [showStats]);

  /**
   * Render on demand (previewRenderMode.ts): may the stage stop drawing every
   * frame? Continuous while ANY of these can move the picture with no event:
   * the module reads time, the turntable spins, a clip plays, a splat is shown
   * (its sort runs per frame), the FPS readout measures, or a Sound capture or
   * a Galea stream is armed. A HOT channel: posted on change and replayed on every
   * fs:preview-ready, never part of the cold key. The module text is
   * `previewModule`, the module the live document runs or is about to.
   */
  const moduleAnimates = useMemo(() => moduleIsTimeVarying(previewModule), [previewModule]);
  const renderContinuous = previewRendersContinuously({
    moduleAnimates,
    turntable: playing,
    clipPlaying: animInfo !== null && animPlaying,
    splatShown: previewGeometry === 'custom' && splatLoaded,
    stats: showStats,
    soundArmed: mic.status === 'on' || mic.status === 'starting',
    galeaArmed: galea.armed,
  });
  useEffect(() => {
    renderContinuousRef.current = renderContinuous;
    iframeRef.current?.contentWindow?.postMessage({ type: RENDER_MODE_MESSAGE, continuous: renderContinuous }, '*');
  }, [renderContinuous]);

  // BAKE TO TEXTURE (previewBake.ts): this pane is the one baker. The context
  // is read through a ref, so registering once is enough; the image payloads
  // a bake module names are posted first, through the same feed a swap uses
  // and charged to the same budget, since they stay in the document.
  const bakeContextRef = useRef<BakeContext>({ geometry: previewGeometry, splatShown: false });
  bakeContextRef.current = { geometry: previewGeometry, splatShown: previewGeometry === 'custom' && splatLoaded };
  const bakeIdRef = useRef(0);
  useEffect(() => registerPreviewBaker({
    context: () => bakeContextRef.current,
    bake: (req) => {
      const win = iframeRef.current?.contentWindow;
      if (!win) return Promise.resolve({ ok: false, error: 'no-preview' });
      // The nodes the bake module was generated from — never the live store.
      const codeNodes = req.nodes;
      const feed = planPreviewAssetFeed(sentAssetKeysRef.current, collectImageAssets(codeNodes), req.code);
      if (feed.entries.length > 0) {
        win.postMessage({ type: PREVIEW_ASSETS_MESSAGE, entries: feed.entries }, '*');
        chargeRetained(assetFeedBytes(feed.entries));
      }
      sentAssetKeysRef.current = feed.sent;
      return postBakeAndWait(win, ++bakeIdRef.current, {
        code: req.code,
        size: req.size,
        layout: req.layout,
        filter: req.filter,
      });
    },
  }), [chargeRetained]);

  // A rebuild throws the old document away, and what describes it goes too:
  // the animation controls (the new document re-announces via fs:anim, or has
  // no clips — a model→sphere switch must not leave a timeline scrubbing a
  // document with no mixer), the clip menu (its list may differ) and the stats
  // numbers (the re-arm rides fs:preview-ready).
  useEffect(() => {
    setAnimInfo(null);
    setClipMenuOpen(false);
    if (showStatsRef.current && statsRef.current) statsRef.current.textContent = STATS_PLACEHOLDER;
  }, [previewHtml]);

  // The remembered playhead is only meaningful for the model it was measured
  // on, so it resets when the MODEL changes — not when the shader does, which
  // is the whole point of remembering it. Decided when a document is BUILT for
  // another model, never on the live `geometryRebuildKey`: the cold key is
  // adopted a commit after it moves (useColdRebuildKey), a task later when the
  // move is not a discrete event (an async drop or import), and until then the
  // OUTGOING document is still attached and still reporting its own playhead.
  // A reset on the live key let those reports back in, so the next model
  // started at the previous one's time (a scripted drop over a playing clip,
  // 5 of 7 runs, review 2026-10-10). In the render that builds a document,
  // `geometryRebuildKey` names the model it was built for.
  const playheadModelRef = useRef(geometryRebuildKey);
  useEffect(() => {
    if (playheadModelRef.current === geometryRebuildKey) return;
    playheadModelRef.current = geometryRebuildKey;
    animTimeRef.current = 0;
    animClipRef.current = 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewHtml]);

  // Hot-update channels: push appearance changes to the running iframe
  // instead of triggering an iframe rebuild. Idempotency is enforced on
  // the *iframe* side (each handler compares the payload to a last-
  // applied key seeded from the baked-in HTML state) rather than here,
  // because React StrictMode double-fires mount effects in dev — any
  // parent-side "skip first run" guard gets bypassed on the second fire,
  // so the iframe must be the safe one. See BRIDGE_SCRIPT_TEMPLATE in
  // tslToPreviewHTML.ts for the receivers.
  useEffect(() => {
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'fs:bg-color', color: bgColor },
      '*',
    );
  }, [bgColor]);

  // The backdrop. A document still in `none` ignores a `none`, so the mount
  // post costs it nothing (STAGE_SCRIPT).
  useEffect(() => {
    iframeRef.current?.contentWindow?.postMessage({ type: STAGE_MESSAGE, mode: stage }, '*');
  }, [stage]);

  useEffect(() => {
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'fs:lighting', lights: LIGHT_PRESETS[effLighting] ?? LIGHT_PRESETS.studio },
      '*',
    );
  }, [effLighting]);

  useEffect(() => {
    // from/to are computed in the parent so the iframe doesn't need to
    // know the plane-vs-other axis convention.
    const rawRot = rotationRef.current ?? { x: 0, y: 0, z: 0 };
    const mod360 = (v: number) => ((v % 360) + 360) % 360;
    const r = { x: mod360(rawRot.x), y: mod360(rawRot.y), z: mod360(rawRot.z) };
    const isPlane = previewGeometry === 'plane';
    const from = `${r.x} ${r.y} ${r.z}`;
    const to = isPlane
      ? `${r.x} ${r.y} ${r.z + 360}`
      : `${r.x} ${r.y + 360} ${r.z}`;
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'fs:playing', playing, from, to },
      '*',
    );
  }, [playing, previewGeometry]);

  // Live PRIMITIVE geometry + subdivision hot-swap. Any change that stays
  // entirely within primitives (sphere↔cube↔plane, or just a subdivision tweak)
  // is posted to the running iframe — the rebuild key (above) deliberately does
  // NOT rebuild for these. We skip only when a model (built-in OBJ or dropped
  // mesh) is involved on EITHER side: that crosses/triggers a rebuild which
  // bakes the new geometry, and posting a model swap to the live r184 WebGPU
  // scene is what crashes it. Both sides of the guard matter — a custom→sphere
  // switch with only the current-side checked would post a primitive attr into
  // the live model document.
  const prevGeometryRef = useRef(previewGeometry);
  /** The teapot attribute last posted: the stage drops a repeat of it. */
  const lastTeapotAttrRef = useRef<string | null>(null);
  useEffect(() => {
    const prev = prevGeometryRef.current;
    const prevWasModel = isModelGeometry(prev);
    prevGeometryRef.current = previewGeometry;
    if (isModelGeometry(previewGeometry) || prevWasModel) {
      // Nothing to replay either: the rebuild bakes this geometry, and a
      // primitive must never reach the model document still attached.
      geometryMessageRef.current = null;
      return;
    }
    const win = iframeRef.current?.contentWindow;
    // Recorded even when no document can hear it (the boot seed lands before
    // the iframe exists): the ready handler posts it then (`geometryMessageRef`).
    const post = (message: Record<string, unknown>) => {
      geometryMessageRef.current = message;
      win?.postMessage(message, '*');
    };
    // A post that makes the stage RE-APPLY the shader imports the running
    // module once more, with its pictures, and the instance it replaces stays
    // behind (previewMemoryBudget.ts): a new tessellation re-emits
    // model-loaded, and a move to or from the teapot replaces the mesh. A
    // primitive change keeps its mesh, so it does not. Nothing was posted
    // without a window, so nothing is charged.
    const chargeReapply = () => {
      if (win) chargeRetained(runningTextureBytesRef.current);
    };
    // The teapot hot-swaps like a primitive — it is tessellated in the
    // document (teapot-mesh), so a slider tick is a re-tessellation in place,
    // not a model rebuild. buildGeoAttr would have answered a SPHERE for it.
    if (isTeapotGeometry(previewGeometry)) {
      const teapot = buildTeapotAttr(effectiveSubdivision);
      post({
        type: 'fs:geometry',
        isObj: false,
        teapot,
        rotation: GEOMETRY_ROTATIONS.teapot,
      });
      if (!isTeapotGeometry(prev) || teapot !== lastTeapotAttrRef.current) chargeReapply();
      if (win) lastTeapotAttrRef.current = teapot;
      return;
    }
    if (isTeapotGeometry(prev)) chargeReapply();
    post({
      type: 'fs:geometry',
      isObj: false,
      geometry: buildGeoAttr(
        previewGeometry as 'sphere' | 'cube' | 'plane' | 'marchSphere',
        effectiveSubdivision,
        marchWindow ?? 1,
      ),
      rotation: GEOMETRY_ROTATIONS[previewGeometry] ?? '45 45 0',
    });
  }, [previewGeometry, effectiveSubdivision, marchWindow, chargeRetained]);

  // OBJ model feed (see objTextCache above). By the iframe's load event its
  // top-level fs:obj-model listener is guaranteed installed (all preview
  // scripts are synchronous), so post-after-load can't lose the message —
  // same pattern as the fs:preview-ready→uniforms handshake. Runs on EVERY
  // load, so each geometry-rebuild iframe instance gets its model. The
  // message carries the geometry name and the iframe only accepts the model
  // it was built for, so a slow fetch resolving after a rapid teapot→bunny
  // switch can't apply a stale mesh to the newer document.
  const handleIframeLoad = useCallback(() => {
    // Re-post a swap the FRESH document may never have heard. The hot-swap
    // receiver only starts listening when its <script> parses, and that sits
    // below the ~1.65 MB bundle's blocking script tags — so a module change
    // landing between the srcDoc swap and the end of that parse is simply
    // dropped, and the user would stare at the previous shader until the ack
    // watchdog gave up seconds later. By `load` the listener is guaranteed
    // installed (the same guarantee the model feed relies on). Idempotent: if
    // the post DID land, the receiver recognises its own bytes and acks
    // without re-applying. It goes BEFORE the model below, so a model's first
    // shaded frame already runs the module the panel holds.
    //
    // Replayed when the module moved past the baked one, AND whenever a swap
    // is still waiting for its ack: a post that carried the BAKED module back
    // (an edit and its undo inside the boot window) was lost just the same,
    // and nothing else answers its wait, so the "Compiling shader…" pill stood
    // over a correct picture until the watchdog rebuilt the document for
    // nothing. The replay draws a real gen-tagged ack instead.
    //
    // The asset feed is re-seeded with the boot list FIRST: a feed posted
    // between the srcDoc swap and this load may have gone to the previous
    // document or to this one before its resolver parsed, while the ref
    // already counted it as sent. Re-sending a key the resolver did receive is
    // a no-op there (it keeps the first URL); skipping one it did not would
    // leave that image black for the life of the document.
    sentAssetKeysRef.current = new Set(bootAssetKeys);
    // The memory budget likewise: a swap posted before this load never reached
    // the receiver, so the fresh document holds its boot module alone.
    retainedRef.current = { bytes: 0, swaps: 0 };
    runningTextureBytesRef.current = bakedTextureBytesRef.current;
    if (HOT_SWAP_ENABLED && (previewModule !== bakedModule || hotAckTimerRef.current !== null)) {
      const moduleNodes = settledRef.current.nodes;
      postShaderSwap(previewModule, moduleNodes);
    }
    if (!isModelGeometry(previewGeometry)) return;
    if (previewGeometry === 'custom') {
      // Dropped mesh: no fetch — post the stored payload. The exact
      // Uint8Array VIEW is posted (never `.buffer`, whose extent can differ)
      // and structured-cloned, so the store's copy stays live for the zip
      // export and every later rebuild. This copy happens once per iframe
      // rebuild (debounced 200ms), which is the price of a fresh document —
      // text formats are pre-decoded at load time (PreviewMesh.text).
      const mesh = previewMesh;
      if (!mesh || !iframeRef.current?.contentWindow) return;
      const key = `custom:${mesh.id}`;
      // A compressed model needs decoder bytes in the same message (the sandbox
      // cannot fetch them — see utils/meshDecoders.ts), and that fetch can
      // outlive this document and this mesh. So the window and the store's mesh
      // are re-read at post time, never captured here.
      const liveWindow = () => {
        const w = iframeRef.current?.contentWindow;
        return w && useAppStore.getState().previewMesh?.id === mesh.id ? w : null;
      };
      // No transfer list: the decoder memo keeps its buffers, and structured
      // clone copies them into the message.
      const post = (decoders?: DecoderPayload) => {
        const w = liveWindow();
        if (!w) return;
        const extra = decoders ? { decoders } : {};
        // Per kind, by the ONE table (MODEL_FEED_KINDS, which `isBinaryKind`
        // is pinned equal to): BYTES for a glb and every splat kind — a splat
        // is never TextDecoded — and the pre-decoded TEXT for obj / gltf.
        if (isBinaryKind(mesh.kind)) {
          w.postMessage({ type: 'fs:obj-model', geometry: key, kind: mesh.kind, bytes: mesh.bytes, ...extra }, '*');
        } else {
          w.postMessage({ type: 'fs:obj-model', geometry: key, kind: mesh.kind, text: mesh.text ?? '', ...extra }, '*');
        }
      };
      const needs = mesh.decoders;
      if (needs) {
        // A MESH decoder (Draco, meshopt) that cannot be fetched ends in the
        // overlay's sticky error, never in a model the sandbox waits on: the
        // PARSE cannot finish without it.
        //
        // The KTX2 transcoder is not like that — it decodes TEXTURES, so a
        // model needing only it parses fine and the loader's own plugin falls
        // back to each texture's PNG/JPEG source. Suppressing it would hide a
        // model that renders (and that DID render before the transcoder was
        // wired in), so the missing transcoder is an info line and the model
        // goes — podest's parent does the same (showError then send(null)).
        loadDecoderPayload(needs, decoderAssetUrl).then(post, (err: unknown) => {
          if (!needs.draco && !needs.meshopt) {
            if (!liveWindow()) return;
            showDropNotice(decoderLoadMessage(err, needs, language), 'info');
            post();
            return;
          }
          liveWindow()?.postMessage(
            { type: 'fs:obj-model-error', geometry: key, message: decoderLoadMessage(err, needs, language) },
            '*',
          );
        });
      } else {
        post();
      }
      return;
    }
    // Only the bunny is still a model FILE (the teapot tessellates in-document).
    const geo = previewGeometry as 'bunny';
    fetchObjText(geo).then(
      (text) => {
        iframeRef.current?.contentWindow?.postMessage(
          { type: 'fs:obj-model', geometry: geo, text },
          '*',
        );
      },
      (err: unknown) => {
        // Surface through the iframe's error overlay instead of failing
        // silently — the parent has no error surface of its own here.
        iframeRef.current?.contentWindow?.postMessage(
          {
            type: 'fs:obj-model-error',
            geometry: geo,
            message: err instanceof Error ? err.message : String(err),
          },
          '*',
        );
      },
    );
  }, [previewGeometry, previewMesh, previewModule, bakedModule, bootAssetKeys, postShaderSwap, language, showDropNotice]);

  // Immersive VR entry. Immersive WebXR can never start from the sandboxed
  // preview iframe — see the corrected rationale on PreviewOptions.xr in
  // tslToPreviewHTML.ts (it is NOT the Permissions-Policy layer; that one
  // `allow="xr-spatial-tracking *"` would pass) — so it starts from a
  // top-level page. An about:blank popup inherits this window's REAL origin,
  // so the local bundle URLs load, the OBJ models fetch same-origin (plain
  // obj-model url() — no message feed), and WebXR is permitted.
  // SECURITY: the popup runs `previewCode` at top level in the app's REAL
  // origin. That is usually the graph's own codegen (the validated emission
  // the preview and the exports run), but after an Apply or a bare-script
  // import it is the raw text the user applied or opened. So: (1) the popup's
  // handle on this window is cut BEFORE anything is written (podest's popup
  // does the same) — code there cannot script the live editor; (2) code the
  // graph did not generate (vrPopupTrust.ts recomputes, at the click, the
  // connected-only codegen the sync engine writes) runs only after a confirm
  // that says it leaves the sandbox and can read this site's saved data —
  // declining closes the window with nothing written and nothing minted. It
  // still has the origin's storage — that is what the confirm is for; see
  // docs/dev/preview-and-runtime.md.
  // Blob URL for the custom mesh in the XR popup. The popup is same-origin,
  // so a parent-minted URL loads directly there. Never revoked while the
  // popup is OPEN — it may still be reading it, and revoking under a live
  // loader is the worse failure — so the URL is released at exactly two
  // moments where nothing can be reading it: the next mint, and the popup's
  // own `pagehide`. That second one closes the real gap in "bounded: one
  // URL": the Blob constructor SNAPSHOT-COPIES the bytes, so until then a
  // closed popup still cost a second full copy of the mesh (up to the 64 MB
  // MESH_MAX_BYTES cap) for the rest of the session, surviving a geometry
  // change, a different model, and a project import. Best effort by design —
  // if `pagehide` never fires we are exactly back to revoke-on-next-mint.
  const vrModelUrlRef = useRef<string | null>(null);
  const handleOpenVR = useCallback(() => {
    const w = window.open('', '_blank');
    if (!w) {
      window.alert(t('The browser blocked the VR window. Allow popups for this site and try again.', useAppStore.getState().language));
      return;
    }
    // First, before a byte reaches the popup (see SECURITY above).
    try { w.opener = null; } catch { /* a browser that refuses the write keeps the default */ }
    // The code is read at the gesture, like the nodes its images come from —
    // ONE read, so the code the gate vouches for is the code that runs.
    const store = useAppStore.getState();
    const previewCode = store.previewCode;
    // Code the graph did not generate asks first, and asks IN THE POPUP: that
    // is the tab the user is now looking at, and a dialog raised by this one —
    // now in the background — would wait unseen until they came back to it
    // (on a headset, in another window entirely). The window was opened first,
    // synchronously in the click, because a popup opened after the dialog's
    // pause risks the blocker (podest's reasoning). A declined, failed or
    // suppressed dialog closes it with nothing written and nothing minted.
    if (!previewCodeIsGraphCodegen(previewCode, store.nodes, store.edges, store.nodePreview)) {
      let ok = false;
      try { ok = w.confirm(t(VR_RAW_CODE_CONFIRM_KEY, store.language)); } catch { /* no dialog: declined */ }
      if (!ok || w.closed) {
        try { w.close(); } catch { /* already gone */ }
        return;
      }
    }
    // The popup renders what the PANE renders: `previewGeometry`, not the
    // persisted Model choice. While a Raymarch Output drives, that choice is
    // parked and the march window (a sphere of the node's Window radius) is
    // the geometry — passing `geometry` here projected the black hole onto
    // the parked teapot in VR (2026-09-03). The custom-mesh blob is minted
    // only when the popup will actually load it.
    let customModel: PreviewOptions['customModel'] = null;
    if (previewGeometry === 'custom' && previewMesh) {
      if (vrModelUrlRef.current) {
        try { URL.revokeObjectURL(vrModelUrlRef.current); } catch { /* */ }
      }
      const blob = previewMesh.kind === 'glb'
        ? new Blob([previewMesh.bytes], { type: 'model/gltf-binary' })
        : new Blob([previewMesh.bytes]);
      vrModelUrlRef.current = URL.createObjectURL(blob);
      customModel = { kind: previewMesh.kind, id: previewMesh.id, url: vrModelUrlRef.current };
    }
    const html = tslToPreviewHTML(inlineImageAssetsFromNodes(previewCode, store.nodes), {
      geometry: previewGeometry,
      marchWindow: marchWindow ?? 1,
      animate: playing,
      materialSettings,
      bgColor,
      lighting: effLighting,
      subdivision: effectiveSubdivision,
      customModel,
      initialCameraPosition: cameraPosRef.current,
      initialCameraTarget: cameraTargetRef.current,
      initialRotation: rotationRef.current,
      xr: true,
      title: shaderName,
      // The popup renders what the pane renders, mirrors included (R7): read
      // at the gesture, like the code it is built from.
      materialPartsMirror: materialPartsMirrorPlanAcross(contributingOutputs(store.nodes)),
    });
    w.document.write(html);
    w.document.close();
    // Release the mesh copy once the popup is gone. `document.write` into an
    // about:blank popup reuses the same Window, so a listener added after
    // close() survives; a closed window definitively is not loading anything,
    // which is what makes this safe where a `load`-timed revoke would not be
    // (A-Frame fetches the model asynchronously, well after `load`). The url
    // is captured per gesture and compared before clearing the ref, so a
    // later mint's URL can never be revoked by an older popup's pagehide.
    const mintedUrl = customModel ? vrModelUrlRef.current : null;
    if (mintedUrl) {
      w.addEventListener('pagehide', () => {
        try { URL.revokeObjectURL(mintedUrl); } catch { /* */ }
        if (vrModelUrlRef.current === mintedUrl) vrModelUrlRef.current = null;
      }, { once: true });
    }
  }, [previewGeometry, marchWindow, previewMesh, playing, materialSettings, bgColor, effLighting, effectiveSubdivision, shaderName]);

  // The pane's standing notice while the driving output does not fit the
  // model on screen — it would otherwise look like the shader does nothing.
  // LOADED and SHOWN are separate facts: the Model menu is local state, so
  // picking Sphere parks a loaded splat without clearing it, and then the
  // advice is to pick it, not to drop a file.
  const modelNotice = sinkIssue === null ? null : sinkModelIssueText(sinkIssue, previewMesh?.name ?? '', language);

  return (
    <div
      className="shader-preview"
      ref={rootRef}
      // Parent-side half of the drop surface (controls bar + overlays; the
      // iframe forwards its own region — see the fs:preview-drag handler).
      // Gated on the Files type so internal drags (palette tiles, node drags)
      // pass through untouched.
      onDragEnter={(e) => {
        if (!e.dataTransfer?.types?.includes('Files')) return;
        e.preventDefault();
        dragDepthRef.current++;
        refreshDropVeil();
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer?.types?.includes('Files')) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        refreshDropVeil();
      }}
      onDragLeave={(e) => {
        if (!e.dataTransfer?.types?.includes('Files')) return;
        e.preventDefault();
        if (--dragDepthRef.current < 0) dragDepthRef.current = 0;
        refreshDropVeil();
      }}
      onDrop={(e) => {
        if (!e.dataTransfer?.types?.includes('Files')) return;
        e.preventDefault();
        dragDepthRef.current = 0;
        iframeDragRef.current = false;
        refreshDropVeil();
        const files = Array.from(e.dataTransfer.files ?? []);
        if (files.length) handleDroppedFiles(files);
      }}
    >
      {/* The control bar SCROLLS rather than wrapping or clipping: the pane is
          user-resizable down to a couple of hundred px, and at that width the
          Light/Model/Subd controls and the WGSL/FPS/Properties group cannot all
          fit. Same treatment as the asset browser's two rows, through the same
          implementation (components/Layout/ScrollArrows.tsx) — including the
          wheel-to-horizontal mapping, since the bar is one line tall and a
          vertical wheel over it has nothing else to mean. */}
      <div className="shader-preview__ctl-wrap">
        {ctlArrows.canLeft && <ScrollArrow direction="left" invert onClick={() => ctlArrows.scrollBy(-1)} />}
      <div className="shader-preview__controls" ref={ctlRef}>
        <label className="shader-preview__ctl">
          <span className="shader-preview__ctl-label">{t('Light', language)}</span>
          <select
            className="shader-preview__geo-select"
            value={effLighting}
            onChange={(e) => setLighting(e.target.value as LightingMode)}
            title={t('Lighting mode', language)}
            aria-label={t('Lighting mode', language)}
          >
            <option value="studio">{t('Studio', language)}</option>
            <option value="moon">{t('Moon', language)}</option>
            <option value="laboratory">{t('Laboratory', language)}</option>
            <option value="none">{t('No light', language)}</option>
            {envMapName !== '' && (
              // Named after the attached environment image (extension
              // stripped) — selecting it turns the analytic lights off so the
              // map alone lights the model (material.envNode IBL). A channel
              // socket's scalar ambient reads as the generic 'Environment'.
              <option value="env">
                {envMapName === 'Environment'
                  ? t('Environment', language)
                  : truncateMiddle(envMapName.replace(/\.[^.]*$/, ''), 18)}
              </option>
            )}
          </select>
        </label>
        <label className="shader-preview__ctl">
          <span className="shader-preview__ctl-label">{t('Model', language)}</span>
          <select
            className="shader-preview__geo-select"
            // The SHOWN geometry, never the raw preference: a stored 'custom'
            // whose mesh has not arrived (or never will) has no option to
            // select, so the control would silently display its first entry
            // while claiming another — the picker must say what the viewport
            // is doing.
            value={sdfDrives ? marchShown : geometryShown}
            onChange={(e) => {
              const picked = e.target.value as GeometryType;
              if (sdfDrives) {
                // The window is not a Model choice of its own: it exists only
                // while the march drives, so it is never persisted.
                if (picked === MARCH_WINDOW_GEOMETRY) { setMarchModel(null); return; }
                setMarchModel(picked);
              }
              setGeometry(picked);
            }}
            title={sdfDrives
              // The node this names is the RAYMARCH Output (the SDF Output and the
              // Volume Output were folded into it), its window is a SPHERE
              // (MARCH_WINDOW_GEOMETRY = 'marchSphere', not a bounding box), and it
              // drives on Field OR Density (MARCH_PRIMARY_SOCKETS).
              ? t('An SDF Output is driving the shader. “SDF group” renders it through the node’s own window sphere; pick a model to march through that model’s surface instead.', language)
              : t('Preview geometry — drag the model to orbit, scroll to zoom; drop a 3D model (.obj / .glb / .gltf) or a Gaussian splat (.splat / .spz / .ply / .ksplat) on the preview to shade it', language)}
            aria-label={t('Preview geometry', language)}
          >
            {sdfDrives && <option value={MARCH_WINDOW_GEOMETRY}>{t('SDF group', language)}</option>}
            <option value="sphere">{t('Sphere', language)}</option>
            <option value="cube">{t('Cube', language)}</option>
            <option value="plane">{t('Plane', language)}</option>
            <option value="teapot">{t('Utah Teapot', language)}</option>
            <option value="bunny">{t('Stanford Bunny', language)}</option>
            {previewMesh && (
              <option value="custom">{`${t('Model:', language)} ${truncateMiddle(previewMesh.name, 24)}`}</option>
            )}
          </select>
        </label>
        {/* Removes the DROPPED model (a splat scene too): the store, its
            inventory and its IndexedDB copy — exactly what NEW does to it — so
            a reload does not bring it back. A 'custom' pick falls back to the
            sphere through shownGeometry. Not undoable, like NEW: the mesh never
            rides history; the tooltip says how to get it back. */}
        {previewMesh && (
          <button
            type="button"
            className="shader-preview__props-btn shader-preview__model-remove"
            onClick={() => setPreviewMesh(null)}
            title={fillTemplate(t('Remove {name} from the preview. Drop the file again to bring it back.', language), {
              name: `“${truncateMiddle(previewMesh.name, 48)}”`,
            })}
            aria-label={t('Remove the dropped model', language)}
          >
            ✕
          </button>
        )}
        {!isModelGeometry(previewGeometry) && previewGeometry !== MARCH_WINDOW_GEOMETRY && (
          <label className="shader-preview__subdivision" title={t('Mesh subdivision', language)}>
            <span className="shader-preview__ctl-label">{t('Subd', language)}</span>
            {/* The slider's value is the STOP INDEX, not the segment count, so
                the power-of-two ladder is drawn as equal sections and one notch
                always means one doubling. `aria-valuetext` carries the real
                number, or a screen reader would announce the index. */}
            <input
              type="range"
              min={0}
              max={SUBDIVISION_STEPS.length - 1}
              step={1}
              value={subdivisionIndex(subdivision)}
              onChange={(e) => setSubdivision(subdivisionAt(parseInt(e.target.value, 10)))}
              aria-valuetext={String(subdivision)}
              aria-label={t('Mesh subdivision', language)}
              style={{ '--fs-subd-stops': SUBDIVISION_STEPS.length } as React.CSSProperties}
              className="shader-preview__subdivision-slider"
            />
            <span className="shader-preview__subdivision-value">{subdivision}</span>
          </label>
        )}
        {/* Right-hand toggles. The group carries the auto margin, NOT the
            buttons: two `margin-left: auto` siblings SHARE the slack rather
            than stacking, so the pair would drift apart across the bar. */}
        <div className="shader-preview__ctl-right">
          {/* WGSL/GLSL backend toggle. The label is the backend the CURRENT
              document reported (a prediction only until the first report
              lands); active styling marks the FORCED state, so auto-GLSL on
              Safari reads as a fact, not a setting. A right-click lists the
              two settings (SettingButton; owner, 2026-11-26). */}
          <SettingButton
            options={[
              { value: false, label: t('Automatic: WebGPU (WGSL)', language) },
              { value: true, label: 'WebGL2 (GLSL)' },
            ]}
            value={forceWebGL2}
            onSelect={setPreviewForceWebGL2}
            menuLabel={t('Backend', language)}
            className={`shader-preview__props-btn${forceWebGL2 ? ' shader-preview__props-btn--active' : ''}`}
            locked={backendLocked}
            aria-pressed={forceWebGL2}
            // Stable accessible name: the visible WGSL/GLSL text flips with
            // state, and a flipping name beside aria-pressed reads as a
            // contradiction in a screen reader ("GLSL, not pressed" while
            // GLSL is exactly what runs). aria-label overrides text content
            // in the accessible-name computation; the title stays the
            // description.
            aria-label={t('Force the WebGL2 (GLSL) backend', language)}
            title={backendLocked
              ? t('WebGPU is not available in this browser — the preview always renders through WebGL2 (GLSL).', language)
              : `${forceWebGL2
                ? t('Forced to the WebGL2 (GLSL) backend — what the VR popup and Safari run. Click to return to WebGPU (WGSL).', language)
                : t('Rendering through WebGPU (WGSL). Click to force the WebGL2 (GLSL) backend — what the VR popup and Safari run — to check for backend-dependent differences.', language)} ${t('Right-click: all options.', language)}`}
          >
            {backendIsGlsl ? 'GLSL' : 'WGSL'}
          </SettingButton>
          {/* Lit while on, and a right-click lists Off and On. */}
          <SettingButton
            options={[
              { value: false, label: t('Off', language) },
              { value: true, label: t('On', language) },
            ]}
            value={showStats}
            onSelect={setShowStats}
            menuLabel={t('FPS', language)}
            className={`shader-preview__props-btn${showStats ? ' shader-preview__props-btn--active' : ''}`}
            title={`${t('Frames per second and the time between presented frames, over the top-right corner. The period includes vsync, so it reads the display refresh rate until the shader actually misses frames.', language)} ${t('Right-click: all options.', language)}`}
            aria-pressed={showStats}
          >
            {t('FPS', language)}
          </SettingButton>
          {uniforms.length > 0 && (
            <button
              type="button"
              // The dot must survive a collapse: the overlay is collapsible, and
              // with it shut an override would have no affordance anywhere.
              className={`shader-preview__props-btn${showUniforms ? ' shader-preview__props-btn--active' : ''}${overrideCount ? ' shader-preview__props-btn--override' : ''}`}
              onClick={() => setShowUniforms((v) => !v)}
              title={showUniforms ? t('Hide properties', language) : t('Show properties', language)}
            >
              {t('Properties', language)}
            </button>
          )}
        </div>
      </div>
        {ctlArrows.canRight && <ScrollArrow direction="right" invert onClick={() => ctlArrows.scrollBy(1)} />}
      </div>
      <div className={`shader-preview__body${showStats ? ' shader-preview__body--stats' : ''}`} ref={bodyRef}>
        {/* One pill, two causes. `compiling` is a real document rebuild (a
            blank pane for seconds while the bundle boots). `hotSwapSlow` is a
            shader swap into the LIVE document that has not been acknowledged
            yet — drawn only after HOT_SWAP_PILL_DELAY_MS, so a normal edit
            shows nothing at all and only a slow or lost one speaks up.
            Deliberately the SAME sentence for both: the user is being told the
            shader is being rebuilt, which is true either way, and inventing a
            second string would ship untranslated English in a Latvian-first
            app. A hot swap that FAILS to compile needs no pill of its own —
            the loader puts the mesh back on its stored grey original and the
            error notice below is what the user reads. */}
        {(compiling || hotSwapSlow) && (
          <div className="shader-preview__compiling" role="status" aria-live="polite">
            <span className="shader-preview__compiling-dot" />
            {t('Compiling shader…', language)}
          </div>
        )}
        {/* Mirrors the iframe's own red `#error` text (tslToPreviewHTML.ts) as
            a real, selectable DOM node in the parent — the iframe's copy is
            `pointer-events: none` (an orbit drag must still reach the canvas
            through it) inside a sandboxed, opaque-origin document the parent
            can't read, so neither selection nor copy is possible there. This
            box sits above the iframe (z-index) with an opaque background, so
            it visually REPLACES the iframe's red text rather than doubling
            it. */}
        {previewErrorMessage && (
          <div className="shader-preview__error-notice" role="alert">
            <span className="shader-preview__error-notice-text">{previewErrorMessage}</span>
            <button
              type="button"
              className="shader-preview__error-notice-copy"
              onClick={handleCopyError}
              title={t(errorCopied ? 'Copied' : 'Copy', language)}
              aria-label={t(errorCopied ? 'Copied' : 'Copy', language)}
            >
              {errorCopied ? '✓' : t('Copy', language)}
            </button>
          </div>
        )}
        {dropVeil && (
          <div className="shader-preview__drop-veil">
            {t(MESH_DROP_HINT_KEY, language)}
          </div>
        )}
        {dropNotice && (
          <div
            className={'shader-preview__drop-notice' + (dropNotice.tone === 'info' ? ' shader-preview__drop-notice--info' : '')}
            role={dropNotice.tone === 'info' ? 'status' : 'alert'}
          >
            <span className="shader-preview__drop-notice-text">{dropNotice.text}</span>
            <button
              type="button"
              className="shader-preview__drop-notice-close"
              onClick={dismissDropNotice}
              title={t('Dismiss', language)}
              aria-label={t('Dismiss', language)}
            >✕</button>
          </div>
        )}
        {/* A STATE notice, not an event: it stays while the condition holds
            (a Splat Output drives, no splat is shown) and yields to the
            transient notice, which uses the same corner. Click-through like
            it, with no ✕ — dismissing a fact that is still true would only
            hide why the pane looks unshaded. */}
        {modelNotice && !dropNotice && (
          <div className="shader-preview__drop-notice shader-preview__drop-notice--info" role="status">
            <span className="shader-preview__drop-notice-text">{modelNotice}</span>
          </div>
        )}
        {/* Always MOUNTED while enabled (never conditionally rendered on the
            number), so the mount-once message handler can write into it via
            the ref without waiting for a React commit. */}
        {showStats && (
          <div className="shader-preview__stats" ref={statsRef} aria-live="off">
            {STATS_PLACEHOLDER}
          </div>
        )}
        <iframe
          // A cold rebuild REPLACES this element: a fresh navigation, never a
          // `srcdoc` rewrite on a still-loading iframe (a mesh that lands after
          // the boot hold's cap) — bootMeshWait.ts, pinned by its test.
          key={coldDocKey}
          ref={iframeRef}
          className="shader-preview__iframe"
          // Held back twice: until the pane has real dimensions (a 0×0 WebGPU
          // boot paints the mesh solid red), and — only on a boot that expects
          // a dropped model — until the cache read has settled, so this iframe
          // is never handed a document that is about to be replaced
          // mid-navigation (bootMeshWait.ts). The second hold also covers a
          // cold rebuild still being adopted before the FIRST document is up
          // (`holdsDocument`): the mesh landing lifts the read's hold a commit
          // before its own document is baked.
          srcDoc={containerReady && !waitingForBootMesh ? previewHtml : undefined}
          onLoad={handleIframeLoad}
          title={t('Shader Preview', language)}
          // User-pasted TSL becomes an ES module that runs inside this iframe.
          // Without sandboxing the iframe inherits the FastShaders origin and
          // would expose parent localStorage / cookies / same-origin fetch to
          // adversarial shader code. allow-scripts is the only flag granted;
          // omitting allow-same-origin puts the iframe in a unique opaque
          // origin so user code can't reach parent storage. We use srcDoc
          // (not src=blobUrl) because a parent-origin blob URL can't be
          // navigated into a foreign-origin sandboxed frame ("Not allowed to
          // load local resource: blob:...") — srcdoc has no origin of its
          // own, so the content runs in the iframe's sandbox-issued opaque
          // origin from the start, and the shader blob URL it mints there is
          // same-origin to itself, which the loader's fetch+import needs.
          // Nothing in the document fetches from the network: the vendored
          // bundles are classic <script src> loads (no CORS involved), and
          // models, decoders and images arrive as posted bytes it turns into
          // blob: URLs — which is what lets its own policy (SANDBOX_CSP, the
          // meta right after its charset) refuse every network fetch.
          sandbox="allow-scripts"
          // The EMBEDDER's half of that policy. A meta policy does not survive
          // the frame navigating ITSELF to another document. `csp` is CSP
          // Embedded Enforcement, which only Chromium implements (Chrome,
          // Edge, WebView2): every document this frame loads must carry the
          // policy — a srcdoc, blob: or data: one has it enforced, an http(s)
          // one that does not opt in is refused. WebKit and Gecko ignore the
          // attribute, so it cannot break WKWebView; there the web build's
          // page-level frame-src is the embedder's control, in the macOS
          // desktop app the shell's navigation allow-list (src-tauri/src/
          // main.rs), and dev in those engines has none
          // (docs/dev/preview-and-runtime.md). Not in React's iframe types;
          // React passes it through as is.
          {...{ csp: SANDBOX_CSP }}
          // Permissions Policy — both default to "denied" on sandboxed
          // frames; without these the browser's fullscreen overlay and any
          // A-Frame enter-VR button fail silently. The explicit `*` matters:
          // a bare feature name means the 'src' allowlist, which can never
          // match this srcdoc iframe's sandbox-issued OPAQUE origin — Safari
          // then reports "Fullscreen API is disabled by permissions policy".
          // fullscreen still needs a user gesture to take effect (the click
          // counts), so `*` doesn't open new attack surface beyond what
          // sandbox already permits. xr-spatial-tracking is the WebXR
          // feature flag; A-Frame probes for it on init regardless of
          // vr-mode-ui state. allowFullScreen is the legacy attribute some
          // WebKit paths still consult.
          allow="fullscreen *; xr-spatial-tracking *"
          allowFullScreen
        />
        {/* The bottom row, as ONE flex bar spanning the 3D view rather than two
            independently-anchored boxes. That is what lets the timeline stretch
            between the animation pill and the display cluster without measuring
            either of them — the two ends keep hugging their edges because the
            element between them takes the slack.

            The bar covers the full width, so it MUST NOT eat orbit drags in the
            gaps: it is pointer-events:none and its children opt back in. */}
        <div className="shader-preview__bottom-bar">
          {/* Bottom-LEFT playback/view cluster — floats over the 3D view (so it
              stays available in fullscreen): play/pause, background color, reset.
              The two "escape this pane" actions live in their own box at the
              bottom-right (below), so a mis-aimed click on the everyday controls
              can't throw the app into fullscreen or open a VR window. */}
          <div className="shader-preview__bottom-controls">
            {/* Only while the shader actually reads one of the Sound node's
                uniforms — the control must never advertise capture for a graph
                that doesn't listen.
                Leading position keeps it away from the destructive Reset ✕ that
                ends this cluster. */}
            {soundUniformNames.length > 0 && (
              <SoundControl
                status={mic.status}
                onArm={mic.arm}
                onDisarm={mic.disarm}
                meterRef={mic.meterRef}
                language={language}
              />
            )}
            <button
              className="shader-preview__play-btn"
              onClick={() => setPlaying((p) => !p)}
              title={playing ? t('Pause rotation', language) : t('Play rotation', language)}
              aria-label={playing ? t('Pause rotation', language) : t('Play rotation', language)}
            >
              {playing ? '⏸' : '▶'}
            </button>
            {/* Fly: fly through the scene instead of orbiting it. Right-click
                (long-press on touch) opens its speed / field-of-view menu. */}
            <button
              type="button"
              ref={flyBtnRef}
              className={`shader-preview__fly-btn${flyOn ? ' shader-preview__fly-btn--active' : ''}`}
              onPointerDown={() => { flyLongPressedRef.current = false; }}
              onClick={() => {
                // The finger lift that ends a long-press may also be a click:
                // that gesture opened the menu, it must not toggle Fly mode.
                if (flyLongPressedRef.current) { flyLongPressedRef.current = false; return; }
                toggleFly();
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                // Android/Quest Chromium synthesizes a contextmenu as the
                // long-press fires — the toggle would close what it just opened.
                if (performance.now() - flyMenuTouchTsRef.current < 700) return;
                setFlyMenuOpen((v) => !v);
              }}
              aria-pressed={flyOn}
              aria-haspopup="dialog"
              aria-expanded={flyMenuOpen}
              title={t('Fly through: W A S D or the arrow keys move, Q / E down / up, Shift faster, drag to look around. The position is remembered; Reset (✕) puts it back. Right-click: speed and field of view.', language)}
              aria-label={t('Fly through', language)}
            >
              {t('Fly', language)}
            </button>
            <FlySettingsMenu
              anchor={flyBtnRef.current}
              open={flyMenuOpen}
              settings={flyTuning}
              onChange={setFlyTuning}
              onClose={closeFlyMenu}
              language={language}
            />
            {/* `history="none"`: the scene backdrop is a PREVIEW PREFERENCE
                (`usePersistedState('fs:previewBgColor')`) — it never touches the
                graph, so bracketing would push an undo entry that restores
                nothing and wipe the redo stack on every pick. The popover follows
                this pane into fullscreen on its own (`pickPortalHost`). */}
            <PaletteColorPicker
              className="shader-preview__bg-color"
              history="none"
              value={bgColor}
              onPick={setBgColor}
              title={t('Background color', language)}
            />
            {/* The backdrop: room → grid → none, the icon showing what is on
                now; a right-click lists the three. A viewing preference, so
                it never touches the graph. */}
            <SettingButton
              options={STAGE_OPTIONS.map((o) => ({ value: o.value, label: t(o.label, language) }))}
              value={stage}
              onSelect={setStage}
              onClick={() => setStage(nextPreviewStage(stage))}
              menuLabel={t('Background', language)}
              className={`shader-preview__stage-btn${stage !== 'none' ? ' shader-preview__stage-btn--active' : ''}`}
              title={`${t(STAGE_TITLES[stage], language)}. ${t('Right-click: all options.', language)}`}
              aria-label={t(STAGE_TITLES[stage], language)}
            >
              <StageIcon stage={stage} />
            </SettingButton>
            <button
              type="button"
              className="shader-preview__reset-btn"
              onClick={handleReset}
              title={t('Reset camera, lighting, subdivision, and property values to defaults', language)}
              aria-label={t('Reset', language)}
            >
              {'✕'}
            </button>
          </div>
          {/* The model's OWN animation, in its own box beside the view cluster —
              deliberately not folded in with the ▶ next door, which spins the
              turntable. Two different things called play; two different boxes.
              Present only while the loaded model actually carries a clip. */}
          {animInfo && (
            <div
              className="shader-preview__anim-controls"
              ref={animPillRef}
              // Right-click anywhere on the PILL, not just on the ▶. The
              // handler used to sit on the play button alone and be suppressed
              // below two clips, so a near-miss OR a single-clip file both fell
              // through to the browser's own menu — indistinguishable from the
              // feature not working. The ☰ button beside it is the primary,
              // visible path; this is the shortcut.
              onContextMenu={(e) => {
                e.preventDefault();
                // On Android/Quest Chromium a touch long-press ALSO synthesizes
                // a native contextmenu right as the 500ms timer fires — without
                // this window the toggle would close the menu the same gesture
                // just opened (an order-dependent flash).
                if (performance.now() - clipMenuTouchTsRef.current < 700) return;
                setClipMenuOpen((v) => !v);
              }}
            >
              <button
                type="button"
                className="shader-preview__anim-play"
                onClick={() => setAnimPlaying((p) => !p)}
                title={
                  `${animPlaying ? t('Pause model animation', language) : t('Play model animation', language)}` +
                  `${animInfo.name ? ` — ${animInfo.name}` : ''}` +
                  `${animInfo.clips.length > 1 ? ` (${animInfo.clip + 1}/${animInfo.clips.length})` : ''}`
                }
                aria-label={animPlaying ? t('Pause model animation', language) : t('Play model animation', language)}
              >
                {animPlaying ? '⏸' : '▶'}
              </button>
              {/* Toggle, not a pair of buttons: "off" is the same control
                  unlit. Disabled when the clip has no root translation to
                  remove — a live button that does nothing reads as broken. */}
              <button
                type="button"
                className={`shader-preview__anim-inplace${animInPlace && animInfo.canInPlace ? ' shader-preview__anim-inplace--active' : ''}`}
                onClick={() => setAnimInPlace((v) => !v)}
                disabled={!animInfo.canInPlace}
                aria-pressed={animInPlace && animInfo.canInPlace}
                title={
                  animInfo.canInPlace
                    ? (animInPlace
                        ? t('Playing in place — click to restore the animation’s own movement', language)
                        : t('Play in place: hold the model still and drop the animation’s root movement', language))
                    : t('This animation has no root movement to remove', language)
                }
              >
                ◎
              </button>
              {/* The clip list, as a plain visible button. Rendered whenever
                  there is an animation at all — NOT only for multi-clip files:
                  a control that appears on some models and not others is the
                  same "it doesn't work" failure the right-click gate caused,
                  and on a single-clip file the menu still answers a real
                  question (what is this clip called). */}
              <button
                type="button"
                ref={animClipsBtnRef}
                className={`shader-preview__anim-clips-btn${clipMenuOpen ? ' shader-preview__anim-clips-btn--active' : ''}`}
                onClick={() => setClipMenuOpen((v) => !v)}
                aria-haspopup="menu"
                aria-expanded={clipMenuOpen}
                title={`${t('Animation clips', language)} (${animInfo.clips.length})`}
                aria-label={t('Animation clips', language)}
              >
                ☰
              </button>
              <AnimClipMenu
                anchor={animClipsBtnRef.current}
                dismissExempt={animPillRef.current}
                open={clipMenuOpen}
                clips={animInfo.clips}
                active={animInfo.clip}
                onPick={selectClip}
                onClose={closeClipMenu}
                language={language}
              />
            </div>
          )}
          {/* The scrubber. Stretches between the animation pill and the display
              cluster; when there is no animation it isn't rendered at all and
              the display cluster's `margin-left: auto` keeps the right edge. */}
          {animInfo && (
            <div
              className="shader-preview__timeline"
              ref={timelineRef}
              role="slider"
              tabIndex={0}
              aria-label={t('Animation timeline', language)}
              aria-valuemin={0}
              aria-valuemax={animInfo.duration}
              aria-valuenow={animTimeRef.current}
              onPointerDown={(e) => {
                // Capture on the TRACK, never on the thumb: the thumb is moved
                // by an imperative style write on every report, and a pointer
                // captured by an element the gesture keeps repositioning is the
                // classic way to lose a drag halfway across. Throw-safe like
                // the release below — a pointer can be inactive by dispatch
                // time (fast pen lift), and the seek must still run.
                try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* already gone */ }
                scrubbingRef.current = true;
                seekAnim(timeFromPointer(e.clientX));
              }}
              onPointerMove={(e) => {
                if (!scrubbingRef.current) return;
                seekAnim(timeFromPointer(e.clientX));
              }}
              onPointerUp={(e) => {
                scrubbingRef.current = false;
                try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* already gone */ }
              }}
              onPointerCancel={() => { scrubbingRef.current = false; }}
              onKeyDown={(e) => {
                // Arrow keys step 1/50th of the clip; Home/End jump the ends.
                const dur = animInfo.duration;
                const step = dur / 50;
                let next: number | null = null;
                if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = animTimeRef.current + step;
                else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = animTimeRef.current - step;
                else if (e.key === 'Home') next = 0;
                else if (e.key === 'End') next = dur;
                if (next === null) return;
                e.preventDefault();
                seekAnim(Math.max(0, Math.min(dur, next)));
              }}
            >
              <div className="shader-preview__timeline-line" />
              <div className="shader-preview__timeline-thumb" ref={thumbRef} />
            </div>
          )}
          {/* Bottom-RIGHT display cluster: the two ways to hand the shader a
              bigger screen. Fullscreen and VR are the same idea one step apart
              (fill this display / fill your headset), and the XR page's own gate
              button already collapses to Fullscreen where WebXR is absent. */}
          <div className="shader-preview__display-controls">
            {/* Hidden on desktop: the Tauri app has the LAN "VR" bench flow in
                the toolbar, and window.open in its webview isn't this feature's
                target. */}
            {!__FS_DESKTOP__ && (
              <button
                type="button"
                className="shader-preview__vr-btn"
                onClick={handleOpenVR}
                title={t('Open this shader in a new window and enter immersive VR, with a frame-time / FPS readout in view (WebXR requires a top-level page)', language)}
              >
                VR
              </button>
            )}
            <button
              type="button"
              className="shader-preview__fs-btn"
              onClick={handleToggleFullscreen}
              title={isFullscreen ? t('Exit fullscreen', language) : t('Fullscreen preview', language)}
              aria-label={isFullscreen ? t('Exit fullscreen', language) : t('Fullscreen preview', language)}
            >
              {/* Distinct exit glyph — never '✕', which would twin with the red
                  Reset ✕ in the cluster next door while fullscreen. */}
              {isFullscreen ? '⤡' : '⛶'}
            </button>
          </div>
        </div>
        {uniforms.length > 0 && showUniforms && (
          <div className="shader-preview__uniforms">
            {/* '*' means the graph has no property nodes at all (hand-written
                TSL), so there is nothing in the graph to write back to. */}
            {connectedPropNamesKey !== ALL_UNIFORMS && (
              <button
                type="button"
                // Highlighted while anything is overridden: this is the one
                // path that makes a tuned value durable and agreed-on across
                // the node card, the A-Frame tab and the exported .js.
                className={`shader-preview__uniforms-default-btn${overrideCount ? ' shader-preview__uniforms-default-btn--active' : ''}`}
                onClick={handleSetDefaults}
                title={t('Bake the values below into the graph as the shader’s defaults. Recompiles the preview. Slider min/max stay a preview setting — the graph has no field for them.', language)}
              >
                {t('Set as default', language)}{overrideCount ? ` (${overrideCount})` : ''}
              </button>
            )}
            {uniforms.map((u) => {
              const raw = uniformValues[u.name] ?? u.defaultValue;
              const over = isOverridden(u, uniformValues[u.name]);
              // The GRAPH's number rides the revert button's tooltip while the
              // row's own value carries the PREVIEW's, so each surfaces the one
              // the other hides — without it a tuned value simply won, silently,
              // and the number on the property node looked broken.
              const graphText =
                u.kind === 'color' ? String(u.defaultValue) : Number(u.defaultValue).toFixed(3);
              // Rendered on EVERY row, not just overridden ones: a control that
              // appears and disappears reflows the whole row (the slider track
              // would resize under the pointer mid-drag) and gives the user no
              // stable target to aim at. Disabled is the resting state; the red
              // fill is what says "this row is not showing the graph".
              const revertBtn = (
                <button
                  type="button"
                  className={`shader-preview__uniform-revert${over ? ' shader-preview__uniform-revert--active' : ''}`}
                  onClick={() => revertUniform(u.name)}
                  disabled={!over || u.unparsed}
                  aria-label={t('Reset to graph value', language)}
                  title={
                    over
                      ? `${t('Preview is running your tuned value, not the graph’s', language)} (${t('graph', language)} ${graphText}). ${t('Click to use the graph value.', language)}`
                      : `${t('Matches the graph value', language)} (${graphText})`
                  }
                >
                  ↺
                </button>
              );
              // Colour uniform: a swatch picker row — bounds/slider are
              // meaningless for a colour, so the row is just name + picker.
              // Branching BEFORE any bounds computation matters: every colour
              // row used to install a junk {0,1} seed entry, and the property
              // name field commits per keystroke, so renaming one walked a
              // fresh entry in for every prefix.
              if (u.kind === 'color') {
                const hex = typeof raw === 'string' ? raw : String(u.defaultValue);
                return (
                  <div key={u.name} className="shader-preview__uniform-row">
                    <div className="shader-preview__uniform-header">
                      <span className="shader-preview__uniform-name" title={u.name}>{u.name}</span>
                      <span className={`shader-preview__uniform-value${over ? ' shader-preview__uniform-value--override' : ''}`}>{hex}</span>
                    </div>
                    <div className="shader-preview__uniform-controls">
                      {/* `history="none"`: a live uniform is NOT graph state.
                          `handleUniformChange` sets overlay-local state and
                          posts `fs:uniform` into the iframe; the value persists
                          BY NAME in `fs:previewUniformValues`, and "Set as
                          default" is the separate, explicit write-back that
                          bakes it into the property nodes. Bracketing here
                          would push an undo entry that restores nothing and
                          clear the redo stack on every drag of a colour.

                          Exactly ONE grid child, like the input it replaces:
                          the popover is a portal, so it is not a child of this
                          row at all. The controls row is
                          `32px 1fr 32px auto` and this button keeps
                          `grid-column: 1 / -2`, leaving the last track for the
                          revert button — a fifth child here would wrap. */}
                      <PaletteColorPicker
                        className="shader-preview__uniform-color"
                        history="none"
                        value={hex}
                        onPick={(next) => handleUniformChange(u.name, next)}
                      />
                      {/* A colour row has no min/max, so "right of the max"
                          resolves to the end of the controls row — the same
                          screen position the float rows put it in. */}
                      {revertBtn}
                    </div>
                  </div>
                );
              }
              const value = typeof raw === 'number' ? raw : Number(u.defaultValue) || 0;
              // Frozen fallback bounds are kept only while they still CONTAIN
              // the displayed value: the ↺ revert, Reset and a node edit all
              // move that value without touching the authored default, and a
              // stale seed would print the true number against a track that
              // cannot reach it — the first touch would then clamp the number
              // away and store the clamp.
              const bounds =
                uniformBounds[u.name]
                ?? (seededBoundsRef.current[u.name] =
                      fallbackBounds(seededBoundsRef.current[u.name], value));
              const span = bounds.max - bounds.min;
              const step = span > 0 ? span / 200 : 0.01;
              return (
                <div key={u.name} className="shader-preview__uniform-row">
                  <div className="shader-preview__uniform-header">
                    <span className="shader-preview__uniform-name" title={u.name}>{u.name}</span>
                    <span className={`shader-preview__uniform-value${over ? ' shader-preview__uniform-value--override' : ''}`}>{value.toFixed(3)}</span>
                  </div>
                  <div className="shader-preview__uniform-controls">
                    <BoundInput
                      className="shader-preview__uniform-bound"
                      value={bounds.min}
                      onCommit={(n) => handleBoundsChange(u.name, 'min', n)}
                      title={t('Min', language)}
                    />
                    <input
                      type="range"
                      className="shader-preview__uniform-slider"
                      min={bounds.min}
                      max={bounds.max}
                      step={step}
                      value={value}
                      onChange={(e) => handleUniformChange(u.name, parseFloat(e.target.value))}
                    />
                    <BoundInput
                      className="shader-preview__uniform-bound"
                      value={bounds.max}
                      onCommit={(n) => handleBoundsChange(u.name, 'max', n)}
                      title={t('Max', language)}
                    />
                    {revertBtn}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
      {/* The GLB import dialog (useGlbImport) and the splat's clear-the-graph
          question (useSplatGraphAsk) — portalled, so they render nothing here
          until a model is offered. */}
      {glbFlow.modal}
      {splatAsk.modal}
    </div>
  );
}
