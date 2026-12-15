/**
 * Generates a self-contained A-Frame HTML page that renders a TSL shader
 * using the a-frame-shaderloader component. Used for the in-app preview iframe.
 *
 * Loads the IIFE bundle (A-Frame 1.8.0 + Three.js r184 WebGPU) and the shaderloader
 * from local files served via Vite's public directory. The editor's TSL code
 * is converted into a shaderloader-compatible ES module, served as a blob URL,
 * and applied via the shaderloader's `shader` component.
 */

import { buildShaderModule, type MaterialPartsMirrorEntry } from './tslCodeProcessor';
import { LOADER_FILE, SPLAT_RUNTIME_FILE } from './tslToShaderModule';
import { TEAPOT_RES_MAX, TEAPOT_RES_MIN, TEAPOT_SCRIPT } from './teapotGeometry.ts';
import { PREVIEW_ASSET_RESOLVER_SCRIPT, type PreviewAssetEntry } from './previewAssetFeed';
import type { MaterialSettings } from '@/types';
import type { PreviewMeshKind } from '@/utils/previewMesh';
import { isSplatKind, type SplatKind } from '@/utils/splatSniff';
import { SPLAT_MODEL_SIZE as SPLAT_MODEL_SIZE_NUMBER } from '@/utils/splatFrame';
import { DECODER_DIR, DECODER_FILES, MAX_DECODER_FILE_BYTES, type DecoderFile } from '@/utils/meshDecoders';
import { UNDO_KEY_SCRIPT } from './undoKeyForward';

// 'env' = environment-map lighting: NO analytic lights — the material's own
// envNode (an image wired to the Output node's Environment socket) is the
// light source (IBL). The option is offered in the Light dropdown only while
// an env map is attached; ShaderPreview falls back to 'studio' otherwise.
// 'none' = NO light at all, always offered: what is left on screen is what the
// shader makes without any — emission, and an environment map's own light.
export type LightingMode = 'studio' | 'moon' | 'laboratory' | 'none' | 'env';

export type GeometryType = 'sphere' | 'cube' | 'plane' | 'teapot' | 'bunny' | 'custom' | 'marchSphere';

/**
 * The window a driving Raymarch Output renders through: a sphere whose radius
 * is the node's Window setting (`marchWindowRadius`). A sphere has no box
 * edges to betray the window, the loop exits at |p| > window·1.05, and a LARGE
 * window puts the camera inside it — the material is double-sided and the
 * march starts at the camera on a back face — so the sky fills the view.
 * DERIVED: the preview substitutes it whenever a Raymarch Output drives and it
 * is never written to `fs:previewGeometry`; the Model dropdown keeps the
 * user's choice for when the plain Output drives again.
 */
export const MARCH_WINDOW_GEOMETRY: GeometryType = 'marchSphere';

/** Geometry types backed by a BUILT-IN OBJ model file (public/models/). */
const OBJ_GEOMETRIES: ReadonlySet<GeometryType> = new Set(['bunny']);

/**
 * The Utah teapot is neither a model file nor an A-Frame primitive: it is
 * tessellated IN the preview document by the `teapot-mesh` component
 * (`TEAPOT_SCRIPT`) at the slider's resolution, so it hot-swaps like a
 * primitive, shows the subdivision slider, and needs no model feed.
 */
export function isTeapotGeometry(geometry: GeometryType): boolean {
  return geometry === 'teapot';
}

function isObjGeometry(geometry: GeometryType): boolean {
  return OBJ_GEOMETRIES.has(geometry);
}

/**
 * True for every model-file-backed geometry — the built-in OBJs plus the
 * user's dropped mesh (`custom`). These share the non-primitive plumbing:
 * no subdivision slider, mesh delivered via the postMessage model feed, and
 * geometry changes force an iframe rebuild instead of a live hot-swap.
 */
export function isModelGeometry(geometry: GeometryType): boolean {
  return isObjGeometry(geometry) || geometry === 'custom';
}

/**
 * The message type of the shader HOT-SWAP channel (parent → sandboxed preview).
 * Exported so the parent and `SHADER_HOT_SWAP_SCRIPT` name it once.
 */
export const SHADER_SWAP_MESSAGE = 'fs:shader';

/**
 * How the model feed (`fs:obj-model`, parent → sandboxed preview) carries each
 * model kind across the sandbox boundary: its BYTES (a structured-cloned
 * Uint8Array view — the glb and every Gaussian-splat kind, which are never
 * TextDecoded) or its pre-decoded TEXT (obj, gltf).
 *
 * ONE table for both halves. The parent posts by `isBinaryKind` (previewMesh.ts
 * — tslToPreviewHTML.test.ts pins the two equal for every model kind), and a
 * splat document's feed carries this very object as `FEED_KINDS`. The obj /
 * glb / gltf documents keep their original three-kind lines byte for byte —
 * the same answers, pinned against this table — so no document that shows no
 * splat changed when the splat kinds arrived.
 */
export const MODEL_FEED_KINDS: Readonly<Record<PreviewMeshKind, 'bytes' | 'text'>> = Object.freeze({
  glb: 'bytes',
  gltf: 'text',
  obj: 'text',
  splat: 'bytes',
  spz: 'bytes',
  ply: 'bytes',
  ksplat: 'bytes',
});

/**
 * The normalisation size the `splat-model` component bakes a splat scene to —
 * the same 1.6 `fit-bounds` bakes a built-in mesh to (a dropped MESH keeps its
 * own size, `keepScale`), so SDF cutters and position-driven presets keep
 * their units on a splat (the component normalises the SOURCE
 * arrays; `fit-bounds` returns early on a GaussianSplat). The number lives in
 * utils/splatFrame.ts, which the Splat Output's UV projection reads too.
 */
const SPLAT_MODEL_SIZE = String(SPLAT_MODEL_SIZE_NUMBER);

/**
 * Build the ES module the preview document runs, for a given TSL body and
 * material settings.
 *
 * A one-line seam over `buildShaderModule`, and the reason it exists is that
 * TWO surfaces must produce the SAME bytes: the document `tslToPreviewHTML`
 * bakes at boot, and the string the parent posts down the `fs:shader` hot
 * channel afterwards. Anything that changes how the preview's module is built
 * changes both at once from here.
 */
export function buildPreviewShaderModule(
  tslCode: string,
  materialSettings?: MaterialSettings,
  /** The Output's loader-0.6 mirror plan — see tslToShaderModule. */
  materialPartsMirror?: readonly MaterialPartsMirrorEntry[],
): string {
  return buildShaderModule(tslCode, {
    materialSettings,
    ...(materialPartsMirror && materialPartsMirror.length > 0 ? { materialPartsMirror } : {}),
  });
}

/** The fly-through camera: where it is and where it looks (radians; yaw about
 *  +Y with 0 facing −Z, pitch up positive). */
export interface FlyPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
}

/** How far from the origin the flying camera may go (and a stored pose sit), in camera FRAME units (× the shown model's frame inside the stage). */
export const FLY_MAX_RADIUS = 100;
const FLY_MAX_PITCH = 1.55;

/**
 * Validate a fly pose from somewhere the app does not control — the stage's
 * forgeable `fs:fly-pose` report or the stored `fs:previewFlyPose`: five
 * finite numbers, the position inside FLY_MAX_RADIUS, the pitch clamped short
 * of straight up/down, the yaw folded into (−π, π]. Validated, never coerced;
 * the result is a FRESH object holding only those five numbers.
 */
export function flyPose(p: unknown): FlyPose | null {
  if (typeof p !== 'object' || p === null) return null;
  const { x, y, z, yaw, pitch } = p as Record<string, unknown>;
  for (const v of [x, y, z, yaw, pitch]) if (!Number.isFinite(v)) return null;
  const [px, py, pz, ya, pi] = [x, y, z, yaw, pitch] as number[];
  if (Math.hypot(px, py, pz) > FLY_MAX_RADIUS + 1e-9) return null;
  const twoPi = Math.PI * 2;
  let w = ((ya % twoPi) + twoPi) % twoPi;
  if (w > Math.PI) w -= twoPi;
  return { x: px, y: py, z: pz, yaw: w, pitch: Math.max(-FLY_MAX_PITCH, Math.min(FLY_MAX_PITCH, pi)) };
}

/** The fly-through's two settings (the Fly button's right-click menu): how fast
 *  W/A/S/D move, in camera FRAME units per second (Shift ×4, the wheel step
 *  scales with it), and the camera's vertical field of view in degrees while
 *  flying (default 70°) — the orbit view keeps its own (20°), put back on
 *  landing. */
export interface FlySettings {
  speed: number;
  fov: number;
}
export const FLY_SPEED_DEFAULT = 2;
export const FLY_SPEED_MIN = 0.1;
export const FLY_SPEED_MAX = 50;
/** A walking-eye view (owner, 2026-11-23) — wider than the orbit camera's 20°,
 *  which a fly-through felt cramped in; the orbit view keeps its own. */
export const FLY_FOV_DEFAULT = 70;
export const FLY_FOV_MIN = 10;
export const FLY_FOV_MAX = 120;
export const FLY_SETTINGS_DEFAULT: FlySettings = { speed: FLY_SPEED_DEFAULT, fov: FLY_FOV_DEFAULT };

/**
 * Validate fly settings from storage (`fs:previewFlySettings`) or a caller:
 * each field a finite number, CLAMPED into its range; a missing or junk field
 * takes its default. Never coerced (a string "5" is junk). A FRESH object.
 */
export function flySettings(p: unknown): FlySettings {
  const o = typeof p === 'object' && p !== null ? (p as Record<string, unknown>) : {};
  const pick = (v: unknown, def: number, min: number, max: number): number =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : def;
  return {
    speed: pick(o.speed, FLY_SPEED_DEFAULT, FLY_SPEED_MIN, FLY_SPEED_MAX),
    fov: pick(o.fov, FLY_FOV_DEFAULT, FLY_FOV_MIN, FLY_FOV_MAX),
  };
}

export interface CameraPosition {
  x: number;
  y: number;
  z: number;
}

export interface PreviewOptions {
  geometry?: GeometryType;
  /** The Raymarch Output's Window radius while it drives (marchSphere only). */
  marchWindow?: number;
  animate?: boolean;
  materialSettings?: MaterialSettings;
  bgColor?: string;
  lighting?: LightingMode;
  /** Mesh subdivision count — applied symmetrically to each axis (primitives only). */
  subdivision?: number;
  /**
   * Camera position to restore after orbit-controls initialization. Passed
   * out-of-band rather than baked into orbit-controls' `initialPosition` so
   * the controls' internal `position0` stays at the original `0 0 8` and
   * `reset()` snaps back there instead of to the saved view.
   */
  initialCameraPosition?: CameraPosition | null;
  /**
   * The orbit TARGET to restore WITH that position (ignored without one). The
   * controls pan (right-drag), which moves the target as well as the camera,
   * and restoring the position alone turned the view to face the origin from
   * where the pan had left the camera. That used to need a cold rebuild the
   * user caused; the retained-memory budget now runs one at a quiet moment
   * (previewMemoryBudget.ts), so a pan has to survive it. Session-only on the
   * parent side: nothing stores it, so a reload still faces the origin.
   */
  initialCameraTarget?: CameraPosition | null;
  /** Spin parent rotation to restore so the object angle survives iframe rebuilds. */
  initialRotation?: CameraPosition | null;
  /**
   * Fly mode ON at boot, with the pose to fly from — or a null
   * pose to start from the orbit view, and the speed / field of view to fly
   * with (absent: the defaults). Absent/null: the orbit controls, as always.
   * Ignored by the XR popup (the bridge's Fly half is sandbox-only).
   */
  initialFly?: { pose: FlyPose | null; settings?: FlySettings } | null;
  /**
   * The backdrop the sandboxed preview draws around the object (STAGE_SCRIPT):
   * a light checker room, a numbered floor grid, or nothing (the default —
   * the document is then what it was before the stage existed). HOT: switched
   * live by `fs:stage`, baked here only so a fresh document starts in it.
   * Ignored by the XR popup.
   */
  stage?: PreviewStage;
  /**
   * Build the top-level immersive-VR page instead of the sandboxed preview.
   * WebXR cannot start in the opaque-origin iframe, so ShaderPreview opens an
   * about:blank popup at the app's real origin. The page forces WebGL2 with
   * `renderer="backend: webgl"`, keeps `navigator.xr`, enables `vr-mode-ui` and
   * loads models by URL. See docs/dev/preview-and-runtime.md, "XR popup".
   */
  xr?: boolean;
  /**
   * Force the WebGL2/GLSL backend even where WebGPU is available — the
   * preview top bar's WGSL/GLSL toggle. Diagnostic: the immersive popup and
   * Safari always run GLSL, so this lets the flat preview show what THEY
   * will render without leaving the editor. It can only narrow to WebGL2
   * (WebGPU cannot be forced into existence), and the platform rule
   * (`__fsForceWebGL2`) still applies underneath. Meaningless in xr mode,
   * whose scene tag forces WebGL2 regardless.
   */
  forceWebGL2?: boolean;
  /** Document title — the XR popup shows the shader name in its tab. */
  title?: string;
  /**
   * Descriptor of the user's dropped mesh — required when `geometry` is
   * `'custom'`. `id` is the mesh's monotonic identity: it keys the model feed
   * so a slow post for a previous mesh can't apply to a newer document. The
   * BYTES never ride in the generated HTML — the sandboxed preview receives
   * them via the postMessage model feed (same security model as podest.html);
   * only the same-origin XR popup loads directly via `url` (a parent-minted
   * blob URL, omitted in the sandboxed case). A Gaussian-splat `kind` makes a
   * SPLAT document: the splat runtime tag, `splat-model` in place of
   * gltf-model/obj-model, no gltf-anim, no decoders, no A-Frame `material`.
   */
  customModel?: { kind: PreviewMeshKind; id: number; url?: string } | null;
  /**
   * An already-built shader module to bake in, instead of building one from
   * `tslCode` here.
   *
   * The editor preview needs the module text on the PARENT side anyway — it
   * is what the `fs:shader` hot channel posts (see SHADER_HOT_SWAP_SCRIPT) —
   * and passing that exact string back in is what makes the document's baked
   * module BYTE-IDENTICAL to the hot channel's idempotency seed. Without it
   * the two are only *probably* equal (same inputs, same deterministic
   * builder), and any drift turns every cold rebuild into one redundant
   * shader re-apply. Omitted — the XR popup, podest, every test — the module
   * is built from `tslCode` exactly as before.
   */
  shaderModule?: string;
  /**
   * The Output's loader-0.6 mirror plan (`materialPartsMirrorPlan`), used only
   * when `shaderModule` is absent — the XR popup — so the popup's module carries
   * the same mirrors the pane's does (materialPartsContract R7).
   */
  materialPartsMirror?: readonly MaterialPartsMirrorEntry[];
  /**
   * The image payloads the BOOT module references (`planPreviewAssetFeed` over
   * an empty sent-set), baked as `window.__fsBootAssets` so the document's
   * resolver maps them before the boot blob is minted. Sandboxed documents
   * only; an xr document inlines its `data:` URLs into `tslCode` instead and
   * ignores this. See engine/previewAssetFeed.ts.
   */
  imageAssets?: readonly PreviewAssetEntry[];
}

/**
 * Build the A-Frame `geometry` attribute string with the requested
 * subdivision count baked into the per-primitive segment fields. The
 * subdivision is clamped to a sensible range so the slider can't lock the
 * tab up with millions of vertices.
 *
 * Exported because ShaderPreview also needs this for the postMessage
 * geometry/subdivision hot-updates (keeps the formula in one place so the
 * initial-HTML and live-update paths can't drift).
 */
export function buildGeoAttr(
  geometry: 'sphere' | 'cube' | 'plane' | 'marchSphere',
  subdivision: number,
  marchWindow = 1,
): string {
  const seg = Math.max(1, Math.min(SUBDIVISION_CAP, Math.round(subdivision)));
  switch (geometry) {
    case 'cube':
      return `primitive: box; width: 1.4; height: 1.4; depth: 1.4; segmentsWidth: ${seg}; segmentsHeight: ${seg}; segmentsDepth: ${seg}`;
    case 'marchSphere': {
      // The march window. Nothing displaces it, so a modest tessellation; the
      // radius is the Raymarch Output's Window setting.
      const r = Number.isFinite(marchWindow) && marchWindow > 0 ? Math.min(500, marchWindow) : 1;
      return `primitive: sphere; radius: ${r}; segmentsWidth: 48; segmentsHeight: 32`;
    }
    case 'plane':
      return `primitive: plane; width: 2; height: 2; segmentsWidth: ${seg}; segmentsHeight: ${seg}`;
    case 'sphere':
    default:
      return `primitive: sphere; radius: 1; segmentsWidth: ${seg}; segmentsHeight: ${seg}`;
  }
}

/**
 * The subdivision ceiling, app-wide: the slider's max (ShaderPreview.tsx pins
 * its constant to this), the primitives' segment clamp above, and the teapot's
 * resolution — which is why it is the Utah Teapot page's own limit rather than
 * a power of two. At 128 the teapot is 917k triangles and a 128-segment sphere
 * is 33k; the old 256 bought nothing a displacement shader could show and the
 * teapot could never have honoured it.
 */
export const SUBDIVISION_CAP = TEAPOT_RES_MAX;

/**
 * The teapot entity's own attribute — the slider's subdivision IS the patch
 * resolution (N×N quads per Bézier patch). One place builds it so the initial
 * HTML and the hot-swap message cannot disagree.
 */
export function buildTeapotAttr(subdivision: number): string {
  const res = Math.max(TEAPOT_RES_MIN, Math.min(SUBDIVISION_CAP, Math.round(subdivision) || TEAPOT_RES_MIN));
  return `resolution: ${res}`;
}

/**
 * Resolve an app-served asset path (relative to the Vite base) to a fully-
 * qualified URL. The preview iframe is sandboxed srcdoc with an opaque
 * origin, so path-only or relative URLs won't resolve inside it — every URL
 * handed in must be absolute. Resolving via `new URL(..., location.href)`
 * works from any scheme the app is served on (https://, tauri://, file://)
 * and with both absolute ('/FastShaders/') and relative ('./') base paths,
 * whereas `location.origin + base` concatenation breaks on non-http schemes
 * and relative bases. (Same pattern as public/podest.html.)
 */
function resolveAssetUrl(pathFromBase: string): string {
  const base = import.meta.env.BASE_URL;
  if (typeof window === 'undefined') return `${base}${pathFromBase}`;
  return new URL(`${base}${pathFromBase}`, window.location.href).href;
}

/**
 * The app-served URL of one mesh decoder file (`public/js/decoders/`). The
 * PARENT fetches these for the sandboxed preview (its opaque origin cannot),
 * and the XR popup, which runs at the app's real origin, configures them
 * directly.
 */
export function decoderAssetUrl(file: DecoderFile): string {
  return resolveAssetUrl(DECODER_DIR + file);
}

/**
 * Loader 0.8's one-way model-module latch, the first statement of both
 * URL-modifier scripts (sandboxed pane and XR popup). A no-op on a loader
 * without it. These documents run the module their parent hands them and
 * never one found inside a model; embeddedModuleNeverRuns.test.ts pins it.
 */
export const MODEL_MODULE_LATCH =
  'try{if(window.FastShaders&&typeof FastShaders.disableModelModules==="function")FastShaders.disableModelModules();}catch(e){}';

/**
 * The sandboxed preview document's OWN Content-Security-Policy, emitted right
 * after `<meta charset>` so nothing before it can fetch. Until 2026-11-19 the
 * srcdoc only INHERITED the parent's policy, which exists on web builds alone:
 * in dev, in the desktop app and in podest, shader code could fetch from, open
 * a WebSocket to, or beacon any host — a local LLM server included — and on a
 * web build it could reach every origin the PAGE's connect-src names. podest's
 * stage document carries the BYTE-EQUAL twin (`sandboxCsp.test.ts`).
 *
 * Scheme sources and keywords ONLY, and no `script-src`/`default-src`: the
 * vendored bundles load by `<script src>` from the app's real origin, which on
 * desktop is a custom scheme WebKit matches unreliably in a meta policy (see
 * vite.config.ts), and `'self'` in this frame is its OPAQUE origin, which
 * matches none of them. So inline scripts, eval and wasm stay exactly as they
 * were. Nothing in the document reads the network: the parent fetches the
 * bunny, the intro models and the decoders at its own origin and POSTS them,
 * with dropped models and image payloads, as bytes the document turns into
 * `blob:` URLs (a few images as `data:`); Draco/KTX2 decode in `blob:` workers
 * and meshopt is an `import()` of a `blob:` URL; the teapot, the backdrop and
 * every label are drawn in-document.
 *
 * Scope (docs/dev/preview-and-runtime.md): it refuses fetch, XHR, WebSocket,
 * EventSource and beacons to any network URL, and nested frames. Form posts
 * were already impossible — the iframe's sandbox grants no `allow-forms`;
 * `form-action` only restates it. A remote `<script>`, `import()`, a stylesheet
 * and prefetch hints remain GET-only channels, WebRTC is not covered, and a
 * meta policy does not survive the frame navigating ITSELF: only the embedder
 * can stop that (the iframe's `csp` attribute in Chromium, the web build's
 * `frame-src`, podest's page-level `frame-src 'none'`, and in the macOS
 * desktop app the shell's navigation allow-list, src-tauri/src/main.rs).
 */
export const SANDBOX_CSP =
  "connect-src blob: data:; img-src data: blob:; media-src data: blob:; font-src data:; worker-src blob:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

/**
 * The XR popup's policy (the editor's and podest's alike). The popup is a
 * top-level document at the app's REAL origin, where `'self'` resolves, and it
 * reads only same-origin URLs (the bunny, the decoders) and `blob:`/`data:`
 * ones (a dropped model, inlined images) — its URL modifier allows nothing
 * else — so fetches are fenced to exactly those. The editor offers it on web
 * builds only (no custom scheme to match), and it still holds the origin's
 * storage: the confirm in ShaderPreview's handleOpenVR is that gate.
 */
export const XR_CSP = "connect-src 'self' blob: data:; object-src 'none'; base-uri 'none'";

/** The ONE spelling of the policy meta, shared by both documents (podest's twins match it byte for byte). */
export function cspMetaTag(policy: string): string {
  return `<meta http-equiv="Content-Security-Policy" content="${policy}">`;
}

/**
 * The sandboxed model document's decoder configuration, emitted right after the
 * loader's <script src>, before any gltf-model can initialise. The resolver
 * reads a null-prototype table that the model feed fills with blob: URLs of the
 * bytes the parent pushed, BEFORE it sets `gltf-model`; an empty slot answers
 * null, so loader 0.8 installs no Draco loader and a Draco model fails fast
 * with model-error instead of hanging on A-Frame's gstatic one.
 */
const SANDBOX_DECODER_CONFIG =
  'window.__fsDecoderUrls=Object.create(null);try{FastShaders.decoders.configure({resolve:function(f){return window.__fsDecoderUrls[f]||null;}});}catch(e){}';

/**
 * The XR popup's decoder configuration: explicit same-origin URLs (the popup
 * runs at the app's real origin, so it fetches them itself). `<` is escaped so
 * nothing in the map can end the inline <script>.
 */
function xrDecoderConfig(): string {
  const urls: Record<string, string> = {};
  for (const f of Object.values(DECODER_FILES)) urls[f] = decoderAssetUrl(f);
  const map = JSON.stringify(urls).replace(/</g, '\\u003C');
  return `try{var __fsDec=${map};FastShaders.decoders.configure({resolve:function(f){return Object.prototype.hasOwnProperty.call(__fsDec,f)?__fsDec[f]:null;}});}catch(e){}`;
}

/** The feed script's decoder slots: each file name with its blob MIME type. */
const FEED_DECODER_FILES = JSON.stringify(
  Object.values(DECODER_FILES).map((f) => [f, f.endsWith('.wasm') ? 'application/wasm' : 'text/javascript']),
);

/**
 * Escape text for safe interpolation into HTML content or a double-quoted
 * attribute (the <title> here; tslToAFrameHTML imports it for its page).
 */
export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string
  ));
}

/**
 * The absolute URL of the bunny — the only model FILE the editor fetches (the
 * teapot is tessellated in-document). Exported so ShaderPreview can fetch its
 * text for the sandboxed preview's postMessage model feed.
 */
export function getBunnyModelUrl(): string {
  return resolveAssetUrl('models/stanford-bunny.obj');
}

/**
 * Per-geometry static rotation applied to the inner `preview-entity`. The
 * spin parent handles the live rotation animation; this is the resting tilt.
 * Exported so the hot-update path can set the same value as the initial HTML.
 * While the 3D view draws a backdrop (room or grid) the object stands UPRIGHT
 * instead, so its axes are the grid's (STAGE_SCRIPT, `uprightTilt`); this
 * value is still what `fs:geometry` carries and what `none` restores.
 */
export const GEOMETRY_ROTATIONS: Record<GeometryType, string> = {
  sphere: '45 45 0',
  cube: '45 45 0',
  marchSphere: '45 45 0',
  plane: '0 0 0',
  teapot: '15 35 0',
  bunny: '0 25 0',
  // Dropped models keep their authored upright orientation (same as podest).
  custom: '0 0 0',
};

/**
 * Light-rig definitions for each lighting mode. The bridge script reads
 * these via postMessage when the parent dispatches a lighting change, and
 * recreates `<a-light>` elements without a full iframe rebuild.
 *
 * Format: array of attribute bags. `type` becomes `a-light type=...`, all
 * other keys become element attributes verbatim.
 */
export interface LightSpec {
  type: 'directional' | 'ambient';
  color: string;
  intensity: number;
  position?: string;
}

export const LIGHT_PRESETS: Record<LightingMode, LightSpec[]> = {
  studio: [
    // Key — raking angle, warm, exposes normal/bump detail
    { type: 'directional', color: '#ffffff', position: '-3 4 2', intensity: 2.5 },
    // Rim — backlight, cool tint, defines specular silhouette
    { type: 'directional', color: '#d4e5ff', position: '2 3 -4', intensity: 2.0 },
    // Fill — opposite key, neutral, lifts shadows
    { type: 'directional', color: '#e8e8e8', position: '4 1 3', intensity: 0.6 },
    // Ambient — minimal base so crevices aren't pure black
    { type: 'ambient', color: '#ffffff', intensity: 0.15 },
  ],
  moon: [
    // Single cool directional angled in front of the object so roughly 2/3 of
    // the camera-facing hemisphere is lit. Faint ambient floor.
    { type: 'directional', color: '#cfd8ff', position: '-4 1.5 2', intensity: 4.0 },
    { type: 'ambient', color: '#1a1f33', intensity: 0.05 },
  ],
  laboratory: [
    // Pure flat ambient — every surface lit identically, no shadows.
    { type: 'ambient', color: '#ffffff', intensity: 2.5 },
  ],
  // No light: an EMPTY rig, so a surface with no emission renders black. That
  // is the point of it — it shows exactly what Emissive (or an env map)
  // contributes on its own. The scene's `defaultLightsEnabled: false` is what
  // keeps it empty: A-Frame lights a scene that boots with no light.
  none: [],
  // Environment-map mode: an EMPTY rig on purpose. material.envNode supplies
  // radiance + irradiance (three's EnvironmentNode/pmremTexture), so any
  // analytic light on top would double-light the surface and drown the map.
  env: [],
};

// Resolve full absolute URLs for the IIFE bundle and shaderloader at runtime.
// The sandboxed iframe can't resolve path-only URLs — see resolveAssetUrl.
//
// Every runtime URL carries the app VERSION as a query. The file names never
// change between releases (the loader is additive under one name), and a host
// may cache them for a week (fs.sferas.lv: `max-age=604800`), so without it a
// browser that opened the app before a release kept running the OLD loader
// under the new app — measured 2026-11-10: a model's faces still flew apart
// under Merge Vertices because the cached 0.8 predated the model weld.
const RUNTIME_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '';
function runtimeUrl(pathFromBase: string): string {
  const url = resolveAssetUrl(pathFromBase);
  return RUNTIME_VERSION ? `${url}?v=${encodeURIComponent(RUNTIME_VERSION)}` : url;
}

function getScriptUrls() {
  return {
    iife: runtimeUrl('js/a-frame-180-a-01.min.js'),
    shaderloader: runtimeUrl(`js/${LOADER_FILE}`),
    orbitControls: runtimeUrl('js/aframe-orbit-controls.min.js'),
    // The Gaussian-splat runtime (the `splat-model` component). Referenced
    // only by a document that shows a splat model — see tslToPreviewHTML.
    splatRuntime: runtimeUrl(`js/${SPLAT_RUNTIME_FILE}`),
  };
}

/**
 * Frame-time / FPS readout for the immersive popup (xr only).
 *
 * Head-locked the ONLY way that survives an XR session: the panel is added to
 * the THREE.PerspectiveCamera A-Frame installs via setObject3D('camera') —
 * NOT to the camera entity's object3D. A child <a-entity> attaches to the
 * camera's PARENT, which look-controls rotates in flat mode but which XR
 * leaves alone, so it looks head-locked on a desktop and silently world-locks
 * in the headset.
 *
 * Text is rasterized into a canvas + CanvasTexture rather than drawn with
 * <a-text>: A-Frame's text component fetches its MSDF font from
 * cdn.aframe.io, and this app must run with no network.
 *
 * Measurement rides A-Frame's tick, which is driven by
 * renderer.setAnimationLoop — three swaps that for session.requestAnimationFrame
 * when presenting, so it keeps ticking in XR (window.requestAnimationFrame
 * does not). The number is the presented FRAME PERIOD, i.e. it includes vsync:
 * on a headset locked to 72/90/120 Hz it reads the refresh rate until the
 * shader actually misses frames.
 */
const XR_STATS_SCRIPT = `<script>
  if (window.AFRAME && !AFRAME.components["fs-xr-stats"]) {
    AFRAME.registerComponent("fs-xr-stats", {
      init: function () {
        var canvas = document.createElement("canvas");
        canvas.width = 512;
        canvas.height = 128;
        this.ctx = canvas.getContext("2d");
        this.tex = new THREE.CanvasTexture(canvas);
        this.tex.minFilter = THREE.LinearFilter;
        this.mesh = new THREE.Mesh(
          new THREE.PlaneGeometry(1, 1),
          new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthTest: false, toneMapped: false })
        );
        // Draw last and ignore depth: entering VR zeroes the camera position,
        // which puts the viewer inside the previewed mesh — without this the
        // shaded surface would occlude the panel.
        this.mesh.renderOrder = 999;
        this.mesh.frustumCulled = false;
        this.acc = 0;
        this.frames = 0;
        this.sinceDraw = 0;
        this.last = 0;
        this.ft = 0;
        this.fps = 0;
        this.draw();
      },
      attach: function () {
        if (this.cam) return true;
        var camEl = document.querySelector("[camera]");
        var cam = camEl && camEl.getObject3D && camEl.getObject3D("camera");
        if (!cam) return false;
        cam.add(this.mesh);
        this.cam = cam;
        return true;
      },
      place: function () {
        // three rewrites camera.fov from the live XR projection every frame,
        // so this tracks the headset's real vertical FOV, never the authored
        // fov: 20 (which XR overwrites).
        var dist = 1;
        var halfH = Math.tan((this.cam.fov * Math.PI / 180) / 2) * dist;
        var h = halfH * 0.16;
        this.mesh.scale.set(h * 4, h, 1);
        // Centered, one quarter of the FULL view height above centre.
        this.mesh.position.set(0, halfH * 0.5, -dist);
      },
      draw: function () {
        var ctx = this.ctx;
        var w = ctx.canvas.width;
        var h = ctx.canvas.height;
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = "rgba(0,0,0,0.55)";
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = "#ffffff";
        ctx.font = "600 54px monospace";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(this.ft.toFixed(1) + " ms   " + Math.round(this.fps) + " fps", w / 2, h / 2);
        this.tex.needsUpdate = true;
      },
      tick: function () {
        if (!this.attach()) return;
        var now = (window.performance && performance.now) ? performance.now() : Date.now();
        if (this.last) {
          var dt = now - this.last;
          // Drop absurd gaps (tab hidden, session handover) so one stall
          // doesn't poison the average.
          if (dt > 0 && dt < 1000) {
            this.acc += dt;
            this.frames++;
            this.sinceDraw += dt;
          }
        }
        this.last = now;
        this.place();
        // Redraw at ~4Hz: re-rasterizing and re-uploading a texture every
        // frame is itself a measurable GPU cost, and this app exists to
        // measure GPU cost — the readout must not bias what it reports.
        if (this.sinceDraw >= 250 && this.frames > 0) {
          this.ft = this.acc / this.frames;
          this.fps = 1000 / this.ft;
          this.acc = 0;
          this.frames = 0;
          this.sinceDraw = 0;
          this.draw();
        }
      }
    });
  }
<${''}/script>`;

/**
 * Two small services the eval study needs from inside the sandboxed stage.
 *
 * **Activity pings.** The preview is an iframe, so the parent's capture-phase
 * pointer/key/wheel listeners never see input inside it: a participant who
 * spends two minutes orbiting the shader looks IDLE to the active-time
 * derivation, which then idles them out after the threshold. A throttled
 * `fs:activity` post fixes that at the source. Throttled at 5 s to match the
 * parent's own heartbeat — this is a presence signal, not an input log, and
 * nothing about WHAT was done in the preview is reported.
 *
 * **Screenshot.** The blinded quality-rating panel needs an image of each
 * participant's result; judges cannot run forty shaders. The parent asks with
 * `fs:shot`, and the reply carries a PNG data URL. Two details make it work:
 * the canvas is read in the SAME task as an explicit re-render (a WebGL
 * context without `preserveDrawingBuffer` is cleared at composite time, so a
 * later read returns blank), and failure is answered rather than dropped —
 * `{ ok: false }` lets the parent stop waiting instead of timing out.
 *
 * Both are unconditional: unlike the stats feed there is no per-frame cost —
 * the ping is bounded by its throttle and the shot only happens when asked.
 */
const EVAL_BRIDGE_SCRIPT = `<script>
  (function () {
    var last = 0;
    function ping() {
      var now = (window.performance && window.performance.now)
        ? window.performance.now() : Date.now();
      if (now - last < 5000) return;
      last = now;
      try { window.parent.postMessage({ type: "fs:activity" }, "*"); } catch (e) {}
    }
    ["pointerdown", "wheel", "keydown"].forEach(function (t) {
      window.addEventListener(t, ping, { capture: true, passive: true });
    });

    window.addEventListener("message", function (e) {
      if (e.source !== window.parent) return;
      var m = e.data;
      if (!m || m.type !== "fs:shot") return;
      var reply = { type: "fs:shot-result", ok: false };
      try {
        var scene = document.querySelector("a-scene");
        var renderer = scene && scene.renderer;
        var canvas = renderer && renderer.domElement;
        if (canvas) {
          // Re-render first: without preserveDrawingBuffer the drawing buffer
          // is cleared once the frame is composited, so reading a canvas that
          // was merely painted earlier gives a blank image.
          try { renderer.render(scene.object3D, scene.camera); } catch (err) {}
          var url = canvas.toDataURL("image/png");
          if (url && url.length > 128) { reply.ok = true; reply.dataUrl = url; }
        }
      } catch (err) {
        reply.error = String(err && err.message ? err.message : err).slice(0, 200);
      }
      try { window.parent.postMessage(reply, "*"); } catch (err) {}
    });
  })();
<\/script>`;

/**
 * BAKE TO TEXTURE — the stage's half (docs/dev/baking.md; the parent's is
 * components/Preview/previewBake.ts). The parent asks with
 * `fs:bake { id, code, size, layout, filter }` and the reply is
 * `fs:bake-result { id, ok, width, height, data }` — NUMBERS only: an RGBA
 * Float32Array (or a Uint8Array where float targets do not render), rows top
 * first with row 0 at v ≈ 1, alpha = coverage. Failure is ANSWERED with
 * `{ ok: false, error }`, never dropped.
 *
 * The module is loaded and applied through the loader core
 * (`FastShaders.load` → `FastShaders.apply`), so the bake runs exactly the TSL
 * the 3D view runs, onto TEMPORARY meshes in a scene of its own: a 2×2 plane for
 * the UV square, or, for the mesh layout, a plain Mesh per shown mesh sharing
 * its geometry and its world matrix (so world-space reads match the view). It
 * never adds anything to `preview-entity` — the loader walks that subtree.
 * Every material gets `vertexNode = vec4(uv·2 − 1, 0, 1)`, so each triangle
 * lands where its texture coordinates are, double-sided, no depth test, no
 * blending — and `fragmentNode = vec4(colour, 1)`: three's own colour path
 * clamps a negative to 0, which would cut a signed field in half. The tuned
 * uniform values are copied by NAME from the shader the view is running, so a
 * bake shows what is on screen.
 *
 * Which way up a backend reads a render target back is MEASURED, once per
 * pixel type, by a 64 px probe drawing its own uv — never assumed per backend.
 * A float target that does not render (the probe reads nonsense) falls back to
 * 8 bits.
 */
const BAKE_SCRIPT = `<script>
  (function () {
    var probes = {};
    var busy = false;

    function reply(m, transfer) {
      try { window.parent.postMessage(m, "*", transfer || []); } catch (e) {}
    }
    function fail(id, err) {
      reply({
        type: "fs:bake-result", id: id, ok: false,
        error: String(err && err.message ? err.message : err).slice(0, 200)
      });
    }
    function sizeOk(n) {
      return typeof n === "number" && n >= 64 && n <= 4096 && (n & (n - 1)) === 0;
    }
    function strings(v) {
      return Array.isArray(v) ? v.filter(function (x) { return typeof x === "string"; }) : [];
    }
    function ints(v) {
      return Array.isArray(v) ? v.filter(function (x) { return typeof x === "number" && x >= 0 && x % 1 === 0; }) : [];
    }
    // The colour IS the fragment: three's colour path clamps a negative to 0
    // (measured on r184, both target types), and a signed field must arrive
    // whole, so the bake writes the value itself, alpha 1 where drawn.
    function prep(mat, THREE, TSL) {
      mat.fragmentNode = TSL.vec4(TSL.vec3(mat.colorNode || TSL.vec3(0)), 1);
      mat.vertexNode = TSL.vec4(TSL.uv().mul(2).sub(1), 0, 1);
      mat.side = THREE.DoubleSide;
      mat.depthTest = false;
      mat.depthWrite = false;
      mat.transparent = false;
      mat.blending = THREE.NoBlending;
      mat.fog = false;
      mat.needsUpdate = true;
    }
    // Rows padded to the backend's alignment are packed back to size x 4.
    function unpad(px, size) {
      var want = size * size * 4;
      if (px.length === want) return px;
      var stride = px.length / size;
      if (stride % 1 !== 0 || stride < size * 4) throw new Error("readback-size");
      var out = new px.constructor(want);
      for (var y = 0; y < size; y++) out.set(px.subarray(y * stride, y * stride + size * 4), y * size * 4);
      return out;
    }
    function flipRows(px, size) {
      var out = new px.constructor(px.length);
      var row = size * 4;
      for (var y = 0; y < size; y++) out.set(px.subarray(y * row, (y + 1) * row), (size - 1 - y) * row);
      return out;
    }
    async function draw(renderer, THREE, scene, size, type) {
      var rt = new THREE.RenderTarget(size, size, { type: type, depthBuffer: false });
      rt.texture.minFilter = THREE.NearestFilter;
      rt.texture.magFilter = THREE.NearestFilter;
      rt.texture.generateMipmaps = false;
      var cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      var prevTarget = renderer.getRenderTarget();
      var prevColor = new THREE.Color();
      renderer.getClearColor(prevColor);
      var prevAlpha = renderer.getClearAlpha();
      try {
        renderer.setRenderTarget(rt);
        renderer.setClearColor(0x000000, 0);
        renderer.clear();
        renderer.render(scene, cam);
      } finally {
        renderer.setRenderTarget(prevTarget);
        renderer.setClearColor(prevColor, prevAlpha);
      }
      try {
        return unpad(await renderer.readRenderTargetPixelsAsync(rt, 0, 0, size, size), size);
      } finally {
        rt.dispose();
      }
    }
    // Draw uv itself: which row holds v near 0, and does a float target render?
    async function probe(renderer, THREE, TSL, type) {
      var scene = new THREE.Scene();
      var geo = new THREE.PlaneGeometry(2, 2);
      var mat = new THREE.MeshBasicNodeMaterial();
      mat.colorNode = TSL.vec3(TSL.uv().x, TSL.uv().y, 0);
      prep(mat, THREE, TSL);
      var mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      scene.add(mesh);
      try {
        var px = await draw(renderer, THREE, scene, 64, type);
        var s = px instanceof Uint8Array ? 1 / 255 : 1;
        var last = 63 * 64 * 4;
        var lo = 0.5 / 64, hi = 63.5 / 64, tol = 0.02;
        if (!(px[3] * s > 0.5) || !(Math.abs(px[0] * s - lo) < tol)) return null;
        var v0 = px[1] * s, vL = px[last + 1] * s;
        if (Math.abs(v0 - lo) < tol && Math.abs(vL - hi) < tol) return { type: type, flip: true };
        if (Math.abs(v0 - hi) < tol && Math.abs(vL - lo) < tol) return { type: type, flip: false };
        return null;
      } catch (e) {
        return null;
      } finally {
        geo.dispose();
        mat.dispose();
      }
    }
    async function orientation(renderer, THREE, TSL) {
      var types = [THREE.FloatType, THREE.UnsignedByteType];
      for (var i = 0; i < types.length; i++) {
        var t = types[i];
        if (!(t in probes)) probes[t] = await probe(renderer, THREE, TSL, t);
        if (probes[t]) return probes[t];
      }
      throw new Error("readback");
    }

    async function bake(m) {
      var THREE = window.THREE;
      var TSL = THREE && THREE.TSL;
      var FS = window.FastShaders;
      var sceneEl = document.querySelector("a-scene");
      var renderer = sceneEl && sceneEl.renderer;
      if (!THREE || !TSL || !FS || !renderer || typeof renderer.readRenderTargetPixelsAsync !== "function") {
        throw new Error("no-renderer");
      }
      if (!sizeOk(m.size)) throw new Error("bad-size");
      if (typeof m.code !== "string") throw new Error("bad-code");
      var orient = await orientation(renderer, THREE, TSL);

      var url = URL.createObjectURL(new Blob(
        [window.__fsResolveAssets ? window.__fsResolveAssets(m.code) : m.code],
        { type: "text/javascript" }
      ));
      var loaded;
      try { loaded = await FS.load(url); } finally { try { URL.revokeObjectURL(url); } catch (e) {} }

      var root = new THREE.Scene();
      var ownGeo = [];
      var entity = document.getElementById("preview-entity");
      if (m.layout === "uv") {
        var g = new THREE.PlaneGeometry(2, 2);
        var uvA = g.getAttribute("uv");
        g.setAttribute("uv1", uvA.clone());
        g.setAttribute("uv2", uvA.clone());
        g.setAttribute("uv3", uvA.clone());
        ownGeo.push(g);
        var pm = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
        pm.frustumCulled = false;
        root.add(pm);
      } else {
        if (!entity || !entity.object3D) throw new Error("no-mesh");
        entity.object3D.updateMatrixWorld(true);
        var f = m.filter && typeof m.filter === "object" ? m.filter : { all: true };
        var names = strings(f.names), idx = ints(f.indices);
        var exN = strings(f.exceptNames), exI = ints(f.exceptIndices);
        entity.object3D.traverse(function (o) {
          // An instanced draw (and so a point-cloud scene's quad) is no surface.
          if (!o.isMesh || o.isInstancedMesh || !o.geometry || o.geometry.isInstancedBufferGeometry) return;
          if (!o.geometry.getAttribute || !o.geometry.getAttribute("uv")) return;
          var mi = typeof FS.materialIndexOf === "function" ? FS.materialIndexOf(o) : null;
          if (exN.indexOf(o.name) >= 0 || (mi != null && exI.indexOf(mi) >= 0)) return;
          if (f.all !== true && names.indexOf(o.name) < 0 && !(mi != null && idx.indexOf(mi) >= 0)) return;
          var c = new THREE.Mesh(o.geometry, new THREE.MeshBasicMaterial());
          c.matrixAutoUpdate = false;
          c.matrix.copy(o.matrixWorld);
          c.name = o.name;
          c.frustumCulled = false;
          root.add(c);
        });
        if (root.children.length === 0) throw new Error("no-mesh");
      }
      var placeholders = root.children.map(function (c) { return c.material; });

      var binding = FS.apply(root, loaded, { weld: false });
      try {
        var comp = entity && entity.components && entity.components.shader;
        var live = comp && comp._propertyUniforms;
        var u = binding.uniforms;
        if (u && live) {
          for (var k in u) {
            var a = u[k], b = live[k];
            if (!a || !b || !("value" in a) || !("value" in b)) continue;
            if (typeof b.value === "number") a.value = b.value;
            else if (a.value && typeof a.value.copy === "function" && b.value && typeof b.value === "object") a.value.copy(b.value);
          }
        }
        var mats = [];
        root.traverse(function (o) {
          if (!o.isMesh) return;
          var list = Array.isArray(o.material) ? o.material : [o.material];
          for (var i = 0; i < list.length; i++) if (mats.indexOf(list[i]) < 0) mats.push(list[i]);
        });
        for (var i = 0; i < mats.length; i++) {
          if (!mats[i] || !mats[i].isNodeMaterial) throw new Error("no-material");
          prep(mats[i], THREE, TSL);
        }
        var px = await draw(renderer, THREE, root, m.size, orient.type);
        if (orient.flip) px = flipRows(px, m.size);
        return { type: "fs:bake-result", id: m.id, ok: true, width: m.size, height: m.size, data: px };
      } finally {
        try { binding.dispose(); } catch (e) {}
        for (var j = 0; j < ownGeo.length; j++) ownGeo[j].dispose();
        for (var p = 0; p < placeholders.length; p++) placeholders[p].dispose();
      }
    }

    window.addEventListener("message", function (e) {
      if (e.source !== window.parent) return;
      var m = e.data;
      if (!m || m.type !== "fs:bake") return;
      var id = typeof m.id === "number" ? m.id : 0;
      if (busy) { fail(id, "busy"); return; }
      busy = true;
      window.__fsWhenSceneBooted(function () {
        bake(m).then(
          function (r) { busy = false; reply(r, [r.data.buffer]); },
          function (err) { busy = false; fail(id, err); }
        );
      });
    });
  })();
<\/script>`;

/**
 * Frame-time / FPS reporter for the EDITOR's preview pane (non-xr).
 *
 * The XR twin above draws its own head-locked panel because a popup has no
 * parent to draw for it. Here the parent owns the chrome, so this half only
 * MEASURES and posts `fs:stats {fps, ms}` — the same split, and the same
 * message vocabulary, that `public/podest.html` already uses between its stage
 * and its panel, so the three surfaces share one contract.
 *
 * Measurement rides A-Frame's tick (driven by `renderer.setAnimationLoop`)
 * rather than a bare `requestAnimationFrame` loop, so it counts frames the
 * renderer actually presented instead of compositor callbacks that keep firing
 * after the scene stops. The number is the presented frame PERIOD — it
 * includes vsync, so it reads the display's refresh rate until the shader
 * genuinely misses frames. Same caveat as the XR panel and podest.
 *
 * Reported ~4x/s: fast enough to react to an edit, slow enough that the
 * readout cannot meaningfully bias the cost it reports. Deltas over 2 s are
 * DROPPED rather than averaged in — that is a backgrounded tab returning, not
 * a slow frame.
 *
 * Silent until the parent asks (`fs:stats-on`), so a preview with the readout
 * off carries no traffic at all: this iframe is rebuilt on every shader edit,
 * and an always-on feed would be pure cost for a number nobody switched on.
 */
export const STATS_REPORT_SCRIPT = `<script>
  if (window.AFRAME && !AFRAME.components["fs-stats"]) {
    AFRAME.registerComponent("fs-stats", {
      init: function () {
        this.on = false;
        this.last = 0;
        this.acc = 0;
        this.frames = 0;
        this.onMessage = this.onMessage.bind(this);
        window.addEventListener("message", this.onMessage);
      },
      remove: function () {
        window.removeEventListener("message", this.onMessage);
      },
      onMessage: function (e) {
        if (e.source !== window.parent) return;
        var m = e.data;
        if (!m || m.type !== "fs:stats-on") return;
        this.on = !!m.on;
        // Reset the whole accumulator, not just the flag: the gap between
        // switching off and back on is not a frame time.
        this.last = 0;
        this.acc = 0;
        this.frames = 0;
      },
      tick: function () {
        if (!this.on) { this.last = 0; return; }
        // window.performance throughout — the XR twin above tests
        // window.performance but then calls the BARE global, which is the same
        // object in a browser and a different one anywhere else.
        var now = (window.performance && window.performance.now)
          ? window.performance.now() : Date.now();
        if (this.last > 0) {
          var dt = now - this.last;
          if (dt > 0 && dt < 2000) {
            this.acc += dt;
            this.frames++;
            if (this.acc >= 250) {
              try {
                window.parent.postMessage({
                  type: "fs:stats",
                  fps: this.frames * 1000 / this.acc,
                  ms: this.acc / this.frames
                }, "*");
              } catch (err) {}
              this.acc = 0;
              this.frames = 0;
            }
          }
        }
        this.last = now;
      }
    });
  }
<${''}/script>`;

/**
 * Exported for `previewFitBounds.test.ts`, which evaluates this script against a
 * real `three` import and a stubbed AFRAME to pin the normalization maths — the
 * function body is otherwise untested (the HTML tests only assert the emitted
 * attribute string, so a body rewrite would pass silently).
 *
 * A Gaussian splat (`isGaussianSplat`, anywhere in the subtree) makes `fit`
 * return before it touches anything. The `splat-model` component has already
 * normalised the SOURCE arrays into this same ±size/2 frame, and the Mesh it
 * hands over is ONE instanced ±2 quad: cloning and baking it would bake the
 * template, and `Box3.setFromObject` would measure the template, not the cloud.
 * The guard is the one splat line every document carries — fit-bounds is
 * registered unconditionally.
 */
export const FIT_BOUNDS_SCRIPT = `<script>
  if (window.AFRAME && !AFRAME.components["fit-bounds"]) {
    // The camera FRAME: how many scene units the shown shape's 1.6 box is.
    // 1 for every built-in (normalized to 1.6); a dropped model keeps its OWN
    // scale (keepScale), so fit-bounds sets its longest side / 1.6 here and
    // the bridge scales the orbit camera, its zoom range, its clipping planes
    // and the fly-through by it. Every camera value that crosses to the
    // parent is in frame units, so a stored view frames any model alike.
    // Clamped (1.6 mm to 160 km) so an absurd file cannot reach the matrices.
    if (!window.__fsSetFrame) {
      window.__fsFrame = 1;
      window.__fsSetFrame = function (k) {
        k = k > 0 && isFinite(k) ? Math.min(1e5, Math.max(1e-3, k)) : 1;
        if (k === window.__fsFrame) return;
        window.__fsFrame = k;
        try { window.dispatchEvent(new Event("fs-frame")); } catch (e) {}
      };
    }
    function setFrame(k) { if (window.__fsSetFrame) window.__fsSetFrame(k); }
    // three's OBJLoader INVENTS a flat per-face normal for every face written
    // without a vn index, so a bare v/f file — the built-in Stanford bunny —
    // arrived with normals the regen path below took for AUTHORED ones, and
    // splitByAuthored split every corner apart again (208,567 vertices for the
    // bunny's 34,834 positions, measured): any displacement tore the mesh into
    // loose triangles, whatever "Merge Vertices" said. A file with no vn line
    // has no normals of its own, so the invented ones are dropped at the
    // parse and the regen path welds the mesh smooth. Installed once per
    // document, beside the component that depends on it. The loader obj-model
    // constructs hangs off AFRAME.THREE — in the vendored bundle that is NOT
    // window.THREE, which has no OBJLoader at all (measured).
    var objLoaderClass = (AFRAME.THREE && AFRAME.THREE.OBJLoader) || THREE.OBJLoader;
    var objProto = objLoaderClass && objLoaderClass.prototype;
    if (objProto && typeof objProto.parse === "function" && !objProto.__fsBareObjNormals) {
      var objParse = objProto.parse;
      objProto.parse = function (text) {
        var group = objParse.apply(this, arguments);
        if (typeof text === "string" && group && typeof group.traverse === "function" && !/^[ \\t]*vn[ \\t]/m.test(text)) {
          group.traverse(function (o) {
            if (o.isMesh && o.geometry && o.geometry.attributes && o.geometry.attributes.normal) o.geometry.deleteAttribute("normal");
          });
        }
        return group;
      };
      objProto.__fsBareObjNormals = true;
    }
    // Merge vertices that share a quantized position. Discards old normals/UVs
    // (they index into the old layout and we recompute both anyway) and
    // returns a freshly indexed BufferGeometry.
    // \`weld\` is the quantum's inverse in the geometry's own units: 1e4 for a
    // mesh in the 1.6 preview box (4 decimal places — tighter than typical
    // OBJ precision), scaled by the caller for a model kept at its own size so
    // the weld stays the same fraction of the model.
    function mergeByPosition(geom, weld) {
      var pos = geom.attributes.position;
      if (!pos) return geom;
      var oldIndex = geom.index;
      var precision = weld > 0 && isFinite(weld) ? weld : 1e4;
      var lookup = Object.create(null);
      var newPositions = [];
      var remap = new Uint32Array(pos.count);
      var nextIndex = 0;
      for (var i = 0; i < pos.count; i++) {
        var x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
        var key = Math.round(x * precision) + "_" + Math.round(y * precision) + "_" + Math.round(z * precision);
        var idx = lookup[key];
        if (idx === undefined) {
          idx = nextIndex++;
          lookup[key] = idx;
          newPositions.push(x, y, z);
        }
        remap[i] = idx;
      }
      var indexCount = oldIndex ? oldIndex.count : pos.count;
      var Arr = nextIndex < 65535 ? Uint16Array : Uint32Array;
      var newIndex = new Arr(indexCount);
      if (oldIndex) {
        for (var j = 0; j < indexCount; j++) newIndex[j] = remap[oldIndex.getX(j)];
      } else {
        for (var k = 0; k < indexCount; k++) newIndex[k] = remap[k];
      }
      var merged = new THREE.BufferGeometry();
      merged.setAttribute("position", new THREE.BufferAttribute(new Float32Array(newPositions), 3));
      merged.setIndex(new THREE.BufferAttribute(newIndex, 1));
      return merged;
    }

    // Reverse triangle winding. Used both by the inverted-winding heuristic and
    // by the bake step when a node's transform is mirrored (negative
    // determinant), which flips handedness and would otherwise leave the model
    // inside-out. Non-indexed geometry gets an index built for the purpose.
    function flipWinding(g) {
      var idx = g.index;
      if (!idx) {
        var pos = g.attributes.position;
        if (!pos) return;
        var n = pos.count;
        var Arr = n < 65535 ? Uint16Array : Uint32Array;
        var arr = new Arr(n);
        for (var i = 0; i < n; i++) arr[i] = i;
        for (var t0 = 0; t0 + 2 < n; t0 += 3) {
          var tmp = arr[t0 + 1];
          arr[t0 + 1] = arr[t0 + 2];
          arr[t0 + 2] = tmp;
        }
        g.setIndex(new THREE.BufferAttribute(arr, 1));
        return;
      }
      for (var t = 0; t + 2 < idx.count; t += 3) {
        var b = idx.getX(t + 1);
        idx.setX(t + 1, idx.getX(t + 2));
        idx.setX(t + 2, b);
      }
      idx.needsUpdate = true;
    }

    // KHR_mesh_quantization lets a glTF store position/normal/tangent as
    // Int8/Int16, normalized or not (gltfpack's default output alongside
    // meshopt, with a node scale bringing the integers back to size). The bake
    // runs applyMatrix4, which writes back into each attribute's OWN typed
    // array, so it truncated unnormalized positions to integers (a model under
    // a 0.001 node scale collapsed onto the -1/0/1 lattice) and wrapped
    // normalized ones (0.5 x 3 came back as -0.5), measured on three r184.
    // Widen exactly those three to Float32 first. getX..getW denormalize and
    // read an interleaved or half-float attribute correctly, so the result is a
    // plain Float32 attribute whatever the source was. Float32 geometry (every
    // built-in, every OBJ) is left alone, and so is every other attribute: uv
    // and color are never written by the bake and keep their quantized form.
    function dequantize(g) {
      var names = ["position", "normal", "tangent"];
      for (var n = 0; n < names.length; n++) {
        var a = g.getAttribute(names[n]);
        if (!a || a.array instanceof Float32Array) continue;
        var size = a.itemSize;
        var out = new Float32Array(a.count * size);
        for (var i = 0; i < a.count; i++) {
          out[i * size] = a.getX(i);
          if (size > 1) out[i * size + 1] = a.getY(i);
          if (size > 2) out[i * size + 2] = a.getZ(i);
          if (size > 3) out[i * size + 3] = a.getW(i);
        }
        g.setAttribute(names[n], new THREE.BufferAttribute(out, size, false));
      }
    }

    // Raw component read that works for plain AND interleaved attributes and
    // skips denormalization, so a duplicated vertex is an exact copy of its
    // original whatever the source buffer looks like.
    function rawComponent(a, i, c) {
      return a.isInterleavedBufferAttribute
        ? a.data.array[i * a.data.stride + a.offset + c]
        : a.array[i * a.itemSize + c];
    }

    // Rebuild one attribute with \`dupOf\` appended — entry d is a copy of vertex
    // dupOf[d]. Always returns a PLAIN BufferAttribute of the source's own array
    // type, which is also how an interleaved source gets de-interleaved.
    function expandAttribute(a, dupOf, count) {
      var size = a.itemSize;
      var out = new a.array.constructor((count + dupOf.length) * size);
      for (var v = 0; v < count; v++) {
        for (var c = 0; c < size; c++) out[v * size + c] = rawComponent(a, v, c);
      }
      for (var d = 0; d < dupOf.length; d++) {
        for (var c2 = 0; c2 < size; c2++) out[(count + d) * size + c2] = rawComponent(a, dupOf[d], c2);
      }
      return new THREE.BufferAttribute(out, size, a.normalized);
    }

    // A spherical projection has a SEAM: atan2 wraps from +PI to -PI across the
    // -X half-plane, so u jumps a whole period (0 <-> 1) there. On an INDEXED
    // mesh both sides of that step share ONE vertex, so every triangle
    // straddling it interpolates u backwards across the whole range — the
    // entire 0..1 texture crushed, and
    // mirrored, into a band one triangle wide. MEASURED on the built-in models:
    // 245 of the teapot's 6320 triangles (u-span up to 0.996) and 584 of the
    // bunny's 69451, and on the teapot the seam plane runs straight through the
    // HANDLE — which is exactly where it was reported from the canvas, as the
    // handle-side UVs being "rotated and squashed".
    //
    // Textbook fix: give the seam its own vertices. A triangle whose u-span
    // exceeds half the range is straddling it, so its LOW-u corners are
    // duplicated and re-issued at u + 1 — u then runs 0.99, 1.00, 1.01 across
    // the seam instead of 0.99, 0.00, so a repeat-wrapped texture is continuous
    // and a shader reading uv() straight gets a hairline just over 1 rather than
    // a crushed band. A mesh with no straddling triangle is left untouched, so
    // this costs nothing on geometry that never had the defect.
    //
    // The duplicate is a copy of its ORIGINAL, which is what keeps the mesh
    // WELDED for displacement (the reason mergeByPosition exists at all): two
    // vertices at one point with one normal, differing by exactly one texture
    // period in u, move identically under any position- or normal-driven
    // displacement and by one period under a uv-driven one. Before this they
    // differed by a FULL period, so a uv-driven displacement tore the surface
    // open along the seam — the split repairs that too.
    //
    // What this does NOT repair is the POLE, which is the projection's other
    // and genuinely unfixable singularity: near ±Y the horizontal radius goes
    // to zero, so neighbouring vertices a fraction of a millimetre apart sit at
    // completely different azimuths and no per-vertex u can make their shared
    // triangle small. MEASURED after the split, 4 of the teapot's 6320
    // triangles and 2 of the bunny's 69451 still span — every one of them with
    // a corner within 8° of an axis (the lid-knob apex and the base centre),
    // where each covers a few pixels. Escaping it needs a different
    // parameterization, not a better seam pass, so previewFitBounds.test.ts
    // pins the honest invariant: zero spanning triangles away from the poles.
    function splitUVSeam(g) {
      var uv = g.attributes.uv;
      if (!uv) return;
      var idx = g.index;
      if (!idx) {
        // Non-indexed: every triangle already owns its corners, so the wrap is
        // repaired in place with nothing to duplicate.
        for (var t = 0; t + 2 < uv.count; t += 3) {
          var a0 = uv.getX(t), a1 = uv.getX(t + 1), a2 = uv.getX(t + 2);
          var top = Math.max(a0, a1, a2);
          if (top - Math.min(a0, a1, a2) <= 0.5) continue;
          for (var k = 0; k < 3; k++) {
            if (uv.getX(t + k) < top - 0.5) uv.setX(t + k, uv.getX(t + k) + 1);
          }
        }
        uv.needsUpdate = true;
        return;
      }
      var count = uv.count;
      var dupOf = [];
      var dupFor = Object.create(null); // source vertex -> its raised duplicate
      var newIdx = null;
      for (var tri = 0; tri + 2 < idx.count; tri += 3) {
        var corner = [idx.getX(tri), idx.getX(tri + 1), idx.getX(tri + 2)];
        var us = [uv.getX(corner[0]), uv.getX(corner[1]), uv.getX(corner[2])];
        var hi = Math.max(us[0], us[1], us[2]);
        if (hi - Math.min(us[0], us[1], us[2]) <= 0.5) continue;
        if (!newIdx) {
          newIdx = new Uint32Array(idx.count);
          for (var q = 0; q < idx.count; q++) newIdx[q] = idx.getX(q);
        }
        for (var k2 = 0; k2 < 3; k2++) {
          if (us[k2] >= hi - 0.5) continue;
          var src = corner[k2];
          var dup = dupFor[src];
          if (dup === undefined) {
            dup = count + dupOf.length;
            dupOf.push(src);
            dupFor[src] = dup;
          }
          newIdx[tri + k2] = dup;
        }
      }
      if (!newIdx) return;
      var names = Object.keys(g.attributes);
      for (var n = 0; n < names.length; n++) {
        g.setAttribute(names[n], expandAttribute(g.attributes[names[n]], dupOf, count));
      }
      // Morph deltas are indexed by vertex too, so a model carrying them would
      // read past the end of every target without this.
      var morphNames = g.morphAttributes ? Object.keys(g.morphAttributes) : [];
      for (var m = 0; m < morphNames.length; m++) {
        var targets = g.morphAttributes[morphNames[m]];
        for (var ti = 0; ti < targets.length; ti++) {
          targets[ti] = expandAttribute(targets[ti], dupOf, count);
        }
      }
      var raised = g.attributes.uv;
      for (var d2 = 0; d2 < dupOf.length; d2++) raised.setX(count + d2, raised.getX(count + d2) + 1);
      var total = count + dupOf.length;
      g.setIndex(new THREE.BufferAttribute(total < 65535 ? new Uint16Array(newIdx) : newIdx, 1));
    }

    // Re-split a position-welded mesh by the SOURCE's authored attributes: one
    // vertex per distinct (welded position, authored uv, authored normal).
    // Corner j of the welded index is corner j of the source (mergeByPosition
    // keeps corner order), except that flipWinding swapped corners 1 and 2 of
    // every triangle, which is mirrored when reading the source. A source with
    // no normals of its own takes the welded mesh's smooth ones.
    function splitByAuthored(src, welded, flipped) {
      var srcUv = src.attributes.uv, srcN = src.attributes.normal;
      var wN = welded.attributes.normal, wP = welded.attributes.position;
      var srcIdx = src.index, idx = welded.index, n = idx.count;
      var keyOf = Object.create(null);
      var positions = [], normals = [], uvs = [], newIdx = new Uint32Array(n), count = 0;
      for (var j = 0; j < n; j++) {
        var jj = j;
        if (flipped) { var r = j % 3; if (r === 1) jj = j + 1; else if (r === 2) jj = j - 1; }
        var o = srcIdx ? srcIdx.getX(jj) : jj, w = idx.getX(j);
        var u = srcUv ? srcUv.getX(o) : 0, v = srcUv ? srcUv.getY(o) : 0;
        var nx = srcN ? srcN.getX(o) : wN.getX(w);
        var ny = srcN ? srcN.getY(o) : wN.getY(w);
        var nz = srcN ? srcN.getZ(o) : wN.getZ(w);
        var key = w + "|" + Math.round(u * 1e5) + "," + Math.round(v * 1e5) + "|" + Math.round(nx * 1e4) + "," + Math.round(ny * 1e4) + "," + Math.round(nz * 1e4);
        var id = keyOf[key];
        if (id === undefined) {
          id = count++;
          keyOf[key] = id;
          positions.push(wP.getX(w), wP.getY(w), wP.getZ(w));
          normals.push(nx, ny, nz);
          uvs.push(u, v);
        }
        newIdx[j] = id;
      }
      var out = new THREE.BufferGeometry();
      out.setAttribute("position", new THREE.BufferAttribute(new Float32Array(positions), 3));
      out.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(normals), 3));
      if (srcUv) out.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(uvs), 2));
      out.setIndex(new THREE.BufferAttribute(count < 65535 ? new Uint16Array(newIdx) : newIdx, 1));
      return out;
    }

    // Spherical UVs from each vertex's direction relative to the local center
    // — the regen path's fallback for a source with no texture coordinates of
    // its own, and the preserve path's when a GLB ships none. They are three's
    // OWN SphereGeometry parameterization (u = 1/2 - atan2(z, x) / 2PI,
    // v = 1/2 + asin(y) / PI: on a unit sphere, exactly that sphere's uv), so u
    // runs RIGHT and v UP across the front like every built-in primitive's,
    // and a picture reads the right way round on the Bunny and on a dropped
    // OBJ without UVs exactly as it does on the Sphere. Until 2026-10-08 u ran
    // the other way (atan2(z, x) / 2PI + 1/2) — the reason the Image node once
    // baked a 1-u into every picture, which mirrored it on every primitive
    // instead. The seam stays where atan2 wraps; splitUVSeam is direction-blind.
    function sphericalUVs(g, c) {
      var pos = g.attributes.position;
      var uvs = new Float32Array(pos.count * 2);
      var v = new THREE.Vector3();
      var TWO_PI = Math.PI * 2;
      for (var i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).sub(c);
        var len = v.length();
        if (len > 0) v.multiplyScalar(1 / len);
        uvs[i * 2] = 0.5 - Math.atan2(v.z, v.x) / TWO_PI;
        uvs[i * 2 + 1] = Math.asin(Math.max(-1, Math.min(1, v.y))) / Math.PI + 0.5;
      }
      g.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
      splitUVSeam(g);
    }

    AFRAME.registerComponent("fit-bounds", {
      // regen:true rebuilds normals + spherical UVs (built-in OBJ primitives +
      // dropped OBJs — OBJLoader output is non-indexed, see mergeByPosition).
      // regen:false preserves a dropped GLB's authored normals/UVs and only
      // synthesizes UVs when the mesh has none (same split as podest.html).
      // keepScale:true (a DROPPED model, owner 2026-11-16) centres the model
      // and bakes its node transforms but keeps its OWN size, so the shader
      // reads the units the model was made in; the camera follows instead
      // (setFrame). The built-ins leave it off and are normalized to size.
      schema: { size: { type: "number", default: 1.6 }, regen: { type: "boolean", default: true }, keepScale: { type: "boolean", default: false } },
      init: function () { this.el.addEventListener("model-loaded", this.fit.bind(this)); },
      remove: function () { setFrame(1); },
      fit: function () {
        var root = this.el.getObject3D("mesh");
        if (!root) return;
        var regen = this.data.regen;
        var target = this.data.size;
        var keep = this.data.keepScale === true;
        root.updateMatrixWorld(true);

        // An ANIMATED model must not be baked, for the same reason a rigged one
        // must not: the bake moves each node's world matrix into its vertex
        // data and then flattens every local matrix to identity — and node TRS
        // is exactly what an AnimationMixer writes, so a clip would apply its
        // keyframes a SECOND time on top of geometry that already carries them
        // (the model tears itself apart on the first frame). Morph clips break
        // just as badly by a different route: \`applyMatrix4\` transforms
        // \`position\` and \`normal\` but NOT \`morphAttributes\`, so the deltas
        // would stay in authored units while the base mesh shrank into the
        // preview box. Take the same Object3D escape hatch the skeleton takes.
        var animated = !!(root.animations && root.animations.length);

        // Collect the mesh nodes and their transforms BEFORE mutating anything
        // — a glTF can share ONE BufferGeometry across several nodes carrying
        // different transforms, so measuring and baking must both work off a
        // snapshot rather than off geometry another node has already changed.
        //
        // \`m\` puts a node's geometry into the ENTITY's frame (the root's own
        // matrix included), which is the frame the normalization has to land
        // in: root.matrix * root.matrixWorld⁻¹ * node.matrixWorld.
        var rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();
        var pre = new THREE.Matrix4().multiplyMatrices(root.matrix, rootInv);
        var entries = [];
        var skinned = false;
        // A Gaussian splat is left as splat-model built it (already normalised;
        // its Mesh is one instanced quad, so no clone, bake or setFromObject).
        var splatSeen = false;
        root.traverse(function (node) {
          if (node.isGaussianSplat) { splatSeen = true; return; }
          if (!node.isMesh || !node.geometry) return;
          // Baking would desync a skeleton's bind matrices and would miss an
          // InstancedMesh's per-instance transforms — fall back for those.
          if (node.isSkinnedMesh || node.isInstancedMesh) { skinned = true; return; }
          entries.push({ node: node, m: new THREE.Matrix4().multiplyMatrices(pre, node.matrixWorld) });
        });
        if (splatSeen) { setFrame(1); return; }

        // A rigged, instanced or ANIMATED model keeps the legacy Object3D
        // normalization: baking would desync a skeleton's bind matrices, would
        // miss an InstancedMesh's per-instance transforms, and would be
        // double-applied by every animation frame (see \`animated\` above). Its
        // \`positionGeometry\` stays in authored units — position-driven shaders
        // are mis-scaled on it, as they were on every dropped model before
        // this — but nothing renders inconsistently.
        if (skinned || animated) {
          // Box3.setFromObject, deliberately, even though it is WORLD-axis-
          // aligned and therefore folds in #preview-entity's resting tilt and
          // #spin-parent's live rotation — so the same model can come out up to
          // ~1.7x smaller depending on the angle it loaded at.
          //
          // Replacing it with a union of the meshes' own geometry boxes in the
          // entity frame was TRIED and REVERTED: a local AABB is never larger
          // than the world one, so every animated model grew, and the shortfall
          // is not bounded by the rotation — setFromObject also expands by
          // \`Points\`/\`Line\` primitives and by an InstancedMesh's per-instance
          // spread, none of which a mesh-geometry union sees, so a model
          // carrying any of those measures far too small and scales up hard.
          // Framing an animated model slightly small beats blowing it up.
          var wbox = new THREE.Box3().setFromObject(root);
          if (wbox.isEmpty()) { setFrame(1); return; }
          var wsize = new THREE.Vector3(), wcenter = new THREE.Vector3();
          wbox.getSize(wsize);
          wbox.getCenter(wcenter);
          var wlong = Math.max(wsize.x, wsize.y, wsize.z) || 1;
          // Kept at its own size, only centred: the root's scale is the model's.
          var ws = keep ? 1 : target / wlong;
          root.position.sub(wcenter.multiplyScalar(ws));
          if (!keep) root.scale.setScalar(ws);
          setFrame(wlong * ws / target);
          return;
        }
        if (!entries.length) { setFrame(1); return; }

        // Measure the union AABB in the entity's own frame. The old code used
        // \`Box3.setFromObject\`, which is WORLD-axis-aligned and therefore
        // included #preview-entity's resting tilt and #spin-parent's live
        // rotation — so a model was scaled by its ROTATED hull (the teapot came
        // out ~19% undersized) and a dropped model's centring depended on
        // whatever spin phase it happened to load at.
        var box = new THREE.Box3();
        for (var i = 0; i < entries.length; i++) {
          var g0 = entries[i].node.geometry;
          if (!g0.boundingBox) g0.computeBoundingBox();
          if (g0.boundingBox) box.union(g0.boundingBox.clone().applyMatrix4(entries[i].m));
        }
        if (box.isEmpty()) { setFrame(1); return; }
        var ext = new THREE.Vector3(), center = new THREE.Vector3();
        box.getSize(ext);
        box.getCenter(center);
        var longest = Math.max(ext.x, ext.y, ext.z) || 1;
        // fitScale normalizes to the preview box; a kept model bakes at 1 (only
        // its centring and node transforms move into the vertex data).
        var fitScale = target / longest;
        var s = keep ? 1 : fitScale;

        // N maps entity-frame coordinates to the normalized preview box, so
        // baking N·m into the ATTRIBUTES is what makes \`positionGeometry\` read
        // ±size/2 for a dropped model. Scaling the Object3D (what this used to
        // do) is invisible to the shader: positionGeometry is three's raw
        // position attribute, so every position-driven preset, built-in texture
        // and noise-node default was reading the model's authored units.
        var N = new THREE.Matrix4().makeScale(s, s, s)
          .multiply(new THREE.Matrix4().makeTranslation(-center.x, -center.y, -center.z));

        for (var e = 0; e < entries.length; e++) {
          var node = entries[e].node;
          var bake = new THREE.Matrix4().multiplyMatrices(N, entries[e].m);
          // Clone rather than mutate: the same geometry may be reachable from
          // more than one node (and from outside this subtree).
          var g = node.geometry.clone();
          // A quantized glTF is widened first: the bake writes into it.
          dequantize(g);
          g.applyMatrix4(bake);
          // A mirrored ancestor transform reverses handedness — restore it so
          // the winding heuristic below and back-face culling both stay honest.
          if (bake.determinant() < 0) flipWinding(g);

          if (regen) {
            // Weld AFTER the bake so the 1e-4 quantization is a fixed fraction
            // of the preview box rather than of the model's authored units (on
            // a centimetre-scale scan it used to weld the mesh into a blob).
            // A model kept at its own size welds at the same fraction of
            // itself as a normalized one (1e4 per preview-box unit).
            var src = g;
            var hadUv = !!src.attributes.uv, hadNormal = !!src.attributes.normal;
            g = mergeByPosition(src, 1e4 * fitScale / s);
            g.computeVertexNormals();
            var pos = g.attributes.position;
            g.computeBoundingBox();
            var c = new THREE.Vector3();
            g.boundingBox.getCenter(c);
            // Detect inverted winding (e.g. the Stanford bunny OBJ uses CW
            // triangles, so computeVertexNormals produces inward-facing normals
            // and displacement pushes the surface *into* the mesh). Sample a
            // sparse set of vertices: if most have a normal pointing toward the
            // centroid, the winding is reversed — flip every triangle and
            // recompute.
            var nrm = g.attributes.normal;
            var inward = 0, sampled = 0;
            var step = Math.max(1, Math.floor(pos.count / 200));
            for (var sv = 0; sv < pos.count; sv += step) {
              var dx = pos.getX(sv) - c.x;
              var dy = pos.getY(sv) - c.y;
              var dz = pos.getZ(sv) - c.z;
              var dot = dx * nrm.getX(sv) + dy * nrm.getY(sv) + dz * nrm.getZ(sv);
              if (dot < 0) inward++;
              sampled++;
            }
            var flipped = false;
            if (sampled > 0 && inward * 2 > sampled) {
              flipWinding(g);
              g.computeVertexNormals();
              flipped = true;
            }
            // An OBJ that carries its own texture coordinates and/or normals
            // KEEPS them (until 2026-09-05 the weld threw both away and every
            // OBJ got the spherical projection, whatever the file said — the
            // regenerated built-in teapot ships the Utah bijective atlas and
            // analytic normals, so it was the first file to make that visible).
            // The position weld above is still what produced the smooth normals
            // and drove the winding check; the result is re-split here so a
            // chart boundary or an authored crease stays split and everything
            // else stays welded.
            if (hadUv || hadNormal) g = splitByAuthored(src, g, flipped);
            if (!hadUv) sphericalUVs(g, c);
          } else {
            // Preserve path (dropped GLB): keep authored normals/UVs, but a
            // glTF primitive is allowed to ship without a NORMAL accessor and
            // GLTFLoader does not synthesize one — an absent normal attribute
            // reads as garbage in \`normalLocal\`/\`normalWorld\` and lights the
            // whole model in any fresnel shader.
            if (!g.attributes.normal && g.attributes.position) g.computeVertexNormals();
            if (!g.attributes.uv && g.attributes.position) {
              g.computeBoundingBox();
              var c0 = new THREE.Vector3();
              g.boundingBox.getCenter(c0);
              sphericalUVs(g, c0);
            }
          }
          node.geometry = g;
        }

        // The transforms now live in the vertex data, so every local matrix in
        // the subtree (the root's included) must go to identity or they would
        // be applied a second time.
        root.traverse(function (node) {
          node.position.set(0, 0, 0);
          node.quaternion.set(0, 0, 0, 1);
          node.scale.set(1, 1, 1);
        });
        root.updateMatrixWorld(true);
        setFrame(longest * s / target);
      }
    });
  }
<\/script>`;

/**
 * `gltf-anim` A-Frame component: plays a dropped glTF/GLB's own animation.
 *
 * A-Frame core has NO animation-mixer (that component ships in `aframe-extras`,
 * which this project deliberately doesn't bundle). `gltf-model` parses the
 * clips and hangs them off the loaded object3D — `model.animations = gltf.
 * animations` — and then nothing ever reads them, so before this an animated
 * model loaded as a static mesh in its rest pose.
 *
 * Attached to `#preview-entity` for every MODEL geometry (a built-in OBJ simply
 * reports no clips). It owns the mixer, the in-place variants and the
 * parent-facing message contract:
 *   parent → iframe: `fs:anim-set` {playing, inPlace, time}, `fs:anim-seek` {time}
 *   iframe → parent: `fs:anim` {has, duration, name, clips}, `fs:anim-time` {time}
 *
 * Two structural notes:
 *  - `fit-bounds` refuses to bake an animated model into its vertex attributes
 *    (see the `animated` branch there), so this component can assume the node
 *    transforms it drives are still the ones the clip was authored against.
 *  - The time report is throttled to ~30Hz rather than posted per frame. The
 *    parent draws the scrubber imperatively from it, so this is the whole cost
 *    of the timeline; per-frame posting would double the message traffic of the
 *    mic pump for a control that can't show the difference.
 */
export const GLTF_ANIM_SCRIPT = `<script>
  /**
   * Depth of \`obj\` below \`root\`, or Infinity when it isn't in that subtree.
   */
  function __depthOf(root, obj) {
    var d = 0;
    while (obj && obj !== root) { obj = obj.parent; d++; }
    return obj === root ? d : Infinity;
  }

  /**
   * Build the ROOT-MOTION-FREE variant of a clip, or null when the clip has
   * no root translation to remove.
   *
   * The root-motion track is the \`.position\` track of the TOP-MOST animated
   * node — depth-from-root over the nodes the clip actually targets, not
   * "a direct child of the scene root". In a rigged glTF the translation lives
   * on the hips bone, several levels down inside an Armature that usually
   * carries no tracks of its own; in a simple bouncing-cube export the mesh
   * node itself is top-most. One rule covers both.
   *
   * Targets are resolved with THREE.PropertyBinding.findNode — the same lookup
   * the mixer itself uses, so this can't disagree with what actually gets
   * driven (a plain name match would miss the \`.bones[x]\` and \`parent/child\`
   * track-name forms).
   *
   * Keyframes are FROZEN to the first frame's value, never deleted. A deleted
   * track leaves the node wherever the last mixer write happened to put it, so
   * toggling in-place mid-playback would strand the model at an arbitrary
   * offset instead of returning it to where the clip starts — and "where the
   * clip starts" is the pose fit-bounds measured its framing from.
   *
   * All three axes are frozen, not just the horizontal pair: "in place" here
   * means the model does not travel, and a file whose motion happens to be
   * vertical (a lift, an orbiting drone) is not a special case worth a second
   * mode.
   */
  function __inPlaceClip(clip, root) {
    var i, k;
    var best = Infinity;
    var depths = [];
    for (i = 0; i < clip.tracks.length; i++) {
      var node = null;
      try { node = THREE.PropertyBinding.findNode(root, clip.tracks[i].name.split(".")[0]); } catch (e) {}
      var d = node ? __depthOf(root, node) : Infinity;
      depths.push(d);
      if (d < best) best = d;
    }
    if (best === Infinity) return null;
    var out = clip.clone(); // clone() deep-copies times+values, so this is safe to mutate
    var changed = false;
    for (i = 0; i < out.tracks.length; i++) {
      if (depths[i] !== best) continue;
      var t = out.tracks[i];
      var dot = t.name.lastIndexOf(".");
      if (dot < 0 || t.name.slice(dot + 1) !== "position") continue;
      var v = t.values;
      var stride = t.getValueSize();
      if (!v || !stride || v.length < stride) continue;
      for (k = stride; k < v.length; k++) v[k] = v[k % stride];
      changed = true;
    }
    return changed ? out : null;
  }

  if (window.AFRAME && !AFRAME.components["gltf-anim"]) {
    AFRAME.registerComponent("gltf-anim", {
      schema: {
        playing: { type: "boolean", default: true },
        inPlace: { type: "boolean", default: false },
        // Index into the file's clip list. Out-of-range values CLAMP rather
        // than disable playback: the parent replays a remembered index onto a
        // freshly booted stage, and after a model swap that index may no
        // longer exist — falling back to clip 0 is the only behaviour that
        // leaves something playing.
        clip: { type: "int", default: 0 }
      },
      init: function () {
        this.mixer = null;
        this.action = null;
        this.clips = [];       // every clip in the file
        this.clip = null;      // the ACTIVE authored clip
        this.clipIndex = 0;
        this.clipInPlace = null; // its root-motion-free twin (null = none needed)
        this.duration = 0;
        this.lastPost = -1;
        this.onMessage = this.onMessage.bind(this);
        window.addEventListener("message", this.onMessage);
        this.el.addEventListener("model-loaded", this.onModel.bind(this));
      },
      remove: function () {
        window.removeEventListener("message", this.onMessage);
        if (this.mixer) { try { this.mixer.stopAllAction(); } catch (e) {} }
        this.mixer = null;
        this.action = null;
      },
      onModel: function () {
        // A second model-loaded on the same entity would otherwise leave the
        // previous mixer driving nodes that are no longer in the scene. The
        // editor rebuilds the whole document per model change, so this is
        // defence for the XR page and for any future hot-swap.
        if (this.mixer) { try { this.mixer.stopAllAction(); } catch (e) {} }
        this.mixer = null;
        this.action = null;
        this.clips = [];
        this.clip = null;
        this.clipInPlace = null;
        this.duration = 0;
        var root = this.el.getObject3D("mesh");
        var clips = (root && root.animations) || [];
        if (!root || !clips.length) { this.report(false); return; }
        this.clips = clips;
        this.mixer = new THREE.AnimationMixer(root);
        this.selectClip(this.data.clip, 0);
      },
      /**
       * Make clip \`i\` active and report the whole set to the parent.
       *
       * Every per-clip fact is re-derived here — duration, and whether a
       * root-motion-free twin even EXISTS — because both are properties of the
       * clip, not of the file: an "Idle" clip usually has no root translation
       * where "Walk" does, so switching clips must be able to disable the
       * in-place toggle and resize the scrubber. That is why the parent is
       * re-reported to rather than merely told the index changed.
       */
      selectClip: function (i, time) {
        var root = this.el.getObject3D("mesh");
        if (!this.mixer || !root || !this.clips.length) return;
        var idx = i | 0;
        if (!(idx >= 0) || idx >= this.clips.length) idx = 0;
        this.clipIndex = idx;
        this.clip = this.clips[idx];
        this.clipInPlace = __inPlaceClip(this.clip, root);
        this.duration = this.clip.duration || 0;
        this.bind(time || 0);
        var names = [];
        for (var n = 0; n < this.clips.length; n++) names.push(String(this.clips[n].name || ""));
        this.report(true, names);
      },
      /** (Re)bind the action to the clip the current inPlace state selects. */
      bind: function (time) {
        if (!this.mixer || !this.clip) return;
        var want = this.data.inPlace && this.clipInPlace ? this.clipInPlace : this.clip;
        if (this.action && this.action.getClip() === want) {
          this.action.time = time;
        } else {
          // stop() zeroes the outgoing action's influence AND its time, so the
          // incoming clip's first update() is what writes the node transforms —
          // including the position track the in-place twin froze.
          if (this.action) this.action.stop();
          this.action = this.mixer.clipAction(want);
          this.action.setLoop(THREE.LoopRepeat, Infinity);
          this.action.clampWhenFinished = false;
          this.action.time = time;
          this.action.play();
        }
        this.action.paused = !this.data.playing;
        // A zero-delta update lands the pose immediately, so a seek while
        // paused is visible without waiting for the next play.
        this.mixer.update(0);
      },
      update: function (oldData) {
        if (!this.mixer) return;
        // A clip change restarts at 0 ON PURPOSE: the playhead is a position
        // in THIS clip, and clips differ in length, so carrying 3.2 s into a
        // 1 s idle would land on a clamp that reads as the picker having
        // chosen the end of the animation.
        // The \`typeof\` is load-bearing, not defensive noise: A-Frame's FIRST
        // update() is handed an EMPTY oldData, so a bare \`!==\` reads
        // \`undefined !== 0\` as a clip change and rebinds at 0 — which would
        // reset the playhead every time the parent pushes an unrelated
        // play/pause. "The clip changed" requires knowing the old clip.
        if (oldData && typeof oldData.clip === "number" && oldData.clip !== this.data.clip) {
          this.selectClip(this.data.clip, 0);
          return;
        }
        if (!this.action) return;
        if (oldData && oldData.inPlace !== this.data.inPlace) {
          this.bind(this.action.time);
          return;
        }
        this.action.paused = !this.data.playing;
      },
      tick: function (t, dt) {
        if (!this.mixer || !this.action) return;
        if (this.data.playing && dt) this.mixer.update(dt / 1000);
        var now = this.action.time;
        // ~30Hz: smooth enough for a scrubber the user can't grab mid-frame,
        // half the traffic of a per-frame post.
        if (this.data.playing && t - this.lastPost >= 33) {
          this.lastPost = t;
          this.post({ type: "fs:anim-time", time: now });
        }
      },
      post: function (msg) {
        // The XR popup is a TOP-LEVEL document, where window.parent is itself:
        // reporting there would post 30 messages a second into its own message
        // queue for a listener that doesn't exist. It has no controls anyway —
        // it just autoplays the baked-in defaults.
        if (window.parent === window) return;
        try { window.parent.postMessage(msg, "*"); } catch (e) {}
      },
      report: function (has, names) {
        this.post({
          type: "fs:anim",
          has: !!has,
          duration: this.duration,
          // Whether an in-place variant EXISTS: a clip with no root translation
          // (a spinning turbine, a morph blink) can't be pinned, and a toggle
          // that silently does nothing reads as a broken button.
          canInPlace: !!this.clipInPlace,
          name: this.clip ? String(this.clip.name || "") : "",
          clip: this.clipIndex || 0,
          clips: names || []
        });
      },
      onMessage: function (e) {
        if (e.source !== window.parent) return;
        var msg = e.data;
        if (!msg) return;
        if (msg.type === "fs:anim-set") {
          // One setAttribute per changed field — A-Frame diffs and calls
          // update() once, so a play+seek arrives as a single rebind.
          // Clip FIRST: it re-derives duration/canInPlace and rebinds at 0, so a
          // combined {clip, time} restore has to seek AFTER the swap or the
          // seek would be clamped against the outgoing clip's length.
          if (typeof msg.clip === "number" && isFinite(msg.clip)) this.el.setAttribute("gltf-anim", "clip", msg.clip | 0);
          if (typeof msg.inPlace === "boolean") this.el.setAttribute("gltf-anim", "inPlace", msg.inPlace);
          if (typeof msg.playing === "boolean") this.el.setAttribute("gltf-anim", "playing", msg.playing);
          if (typeof msg.time === "number" && isFinite(msg.time)) this.seek(msg.time);
        } else if (msg.type === "fs:anim-seek") {
          if (typeof msg.time === "number" && isFinite(msg.time)) this.seek(msg.time);
        }
      },
      seek: function (time) {
        if (!this.action || !this.duration) return;
        // The clamp below is written as two comparisons, and NaN fails BOTH —
        // so a non-finite time would sail through it and be assigned straight
        // onto the mixer clock, where it poisons every later update(). The
        // guard belongs here rather than only at the two message handlers:
        // this is the one place a time reaches the action.
        if (typeof time !== "number" || !isFinite(time)) return;
        var t = time < 0 ? 0 : (time > this.duration ? this.duration : time);
        this.action.time = t;
        this.mixer.update(0);
        // Echo immediately: while paused no tick posts, so without this the
        // parent's scrubber would be the only thing that knew it had moved.
        this.post({ type: "fs:anim-time", time: t });
      }
    });
  }
<\/script>`;

/**
 * Error overlay plumbing. Must be the FIRST script in the document so its
 * hooks exist while the vendored bundles load and while the shader module
 * fetch/import/build runs.
 *
 * Channels that end up in the `#error` div:
 *   - uncaught errors + unhandled promise rejections
 *   - `console.error` (mirrored — the shaderloader reports module
 *     fetch/import/build failures via console.error, and three's WebGPU
 *     backend logs pipeline/validation errors the same way)
 *   - `shader-error` events emitted by the shaderloader (structured message,
 *     fires after its console.error so the cleaner text wins the overlay)
 * A successful apply emits `shader-applied`, which clears the overlay — so
 * boot-time noise or a failure fixed by a later re-apply doesn't stick.
 *
 * The `#error` div lives in `<body>`, which isn't parsed yet when this runs —
 * messages are queued until DOMContentLoaded. Events bubble, so listening on
 * `window` needs no scene/entity reference.
 */
const ERROR_OVERLAY_SCRIPT = `<script>
  (function () {
    // One current message + its stickiness. The #error div may not be parsed
    // yet when an error arrives (this script runs first in <head>), so the
    // state lives here and render() re-applies it whenever possible.
    // "Sticky" marks resource-load failures (vendored script 404s): a later
    // successful shader apply must NOT clear those — the failure still
    // matters (e.g. dead orbit controls) even though the shader works.
    var current = null;
    function errEl() { return document.getElementById("error"); }
    function render() {
      try {
        var el = errEl();
        if (el) el.textContent = current ? current.msg : "";
      } catch (e) {}
    }
    function show(msg, sticky) {
      try {
        // A sticky (resource-load) failure is the root cause — don't let
        // downstream consequences (AFRAME undefined, muted script errors)
        // displace it.
        if (current && current.sticky && !sticky) return;
        msg = String(msg == null ? "Unknown error" : msg).slice(0, 2000);
        current = { msg: msg, sticky: !!sticky };
        render();
        // Tell the parent an error is on screen. A failed shader never reaches
        // the fs:preview-ready handshake (checkShaderReady polls for bound
        // uniforms and simply gives up), so this is the parent's only signal to
        // drop the "Compiling shader…" overlay — otherwise it would cover the
        // very message the user needs to read.
        try {
          window.parent.postMessage({ type: "fs:preview-error", message: msg }, "*");
        } catch (e) {}
      } catch (e) {}
    }
    window.__fsShowError = function (msg) { show(msg, false); };
    window.__fsShowStickyError = function (msg) { show(msg, true); };
    window.__fsClearError = function () {
      if (current && current.sticky) return;
      current = null;
      render();
    };
    document.addEventListener("DOMContentLoaded", render);
    window.addEventListener("error", function (ev) {
      var m = ev && ((ev.error && ev.error.message) || ev.message);
      if (!m) return;
      // Cross-origin scripts (the vendored bundles, from the opaque srcdoc
      // origin's perspective) report muted "Script error." with no detail.
      // When a real message is already recorded (e.g. the script tag's own
      // onerror), don't let the mute overwrite the root cause.
      if (/^Script error\\.?$/.test(String(m)) && current) return;
      show("Error: " + m, false);
    });
    window.addEventListener("unhandledrejection", function (ev) {
      var r = ev && ev.reason;
      show("Error: " + ((r && r.message) || String(r || "Shader load failed")), false);
    });
    var origError = console.error;
    console.error = function () {
      try {
        var parts = [];
        for (var i = 0; i < arguments.length; i++) {
          var a = arguments[i];
          parts.push(a instanceof Error ? (a.message || String(a)) : String(a));
        }
        show(parts.join(" "), false);
      } catch (e) {}
      return origError.apply(console, arguments);
    };
    window.addEventListener("shader-error", function (ev) {
      var d = ev && ev.detail;
      show("Shader error: " + ((d && d.message) || "failed to apply"), false);
    });
    window.addEventListener("shader-applied", function () { window.__fsClearError(); });
  })();
<\/script>`;

/**
 * Shader HOT-SWAP receiver (sandboxed editor preview only).
 *
 * WHY: a shader edit used to swap the iframe's `srcDoc`, i.e. build a whole
 * new opaque-origin document — ~1.65 MB of A-Frame + three re-fetched and
 * re-executed (cache partitioning treats each opaque origin as a fresh site),
 * the WebGPU pre-flight re-run with its 2 s adapter timeout, the scene
 * rebuilt, and on the teapot a full re-tessellation. Everything the user had
 * built up went with it: camera, spin phase, animation playhead, and `time`
 * restarted at zero on every keystroke's debounce.
 *
 * The shaderloader already reloads a module from a URL at runtime
 * (`update()` re-applies whenever `data.src` changes), so the module can be
 * swapped IN PLACE. podest has shipped exactly this since it gained its
 * drop-a-shader loop (`applyShaderSource`); this is the same move, plus the
 * acknowledgement the editor needs and podest does not.
 *
 * THE ACK IS THE POINT. A hot swap that reaches nothing leaves the PREVIOUS
 * picture on screen looking perfectly correct, which is the worst failure
 * available here. So every swap carries a generation number and the parent
 * treats the gen-tagged reply as the ONLY proof it landed: an untagged
 * `fs:preview-error` (the overlay's console.error mirror fires for all sorts
 * of things) is not proof, and no reply at all times out into a real srcDoc
 * rebuild on the parent side.
 *
 * A FAILED compile is unmistakable by construction rather than by convention:
 * the loader's catch calls `restoreOriginalMaterials`, and
 * `storeOriginalMaterials` only ever records the FIRST material a mesh wore
 * (`!(uuid in this.originalMaterials)`) — the boot `material="color: #808080"`,
 * never the shader it is replacing. So a broken edit drops the mesh to flat
 * grey under the red error text; it cannot silently keep the last good look.
 *
 * Registered at TOP level, like the model feed and for the same reason: the
 * parent's post can land before the async WebGPU pre-flight has injected the
 * scene, so the LATEST payload is held and applied via __fsWhenSceneBooted
 * once the entity exists.
 *
 * NB the module text needs none of the `<` → `\u003C` escaping the BAKED copy
 * gets a few blocks down. That escape exists because the baked copy is inlined
 * into a real `<script>` element, whose raw text the HTML tokenizer ends at the
 * first `</script`; a postMessage payload is a structured clone that no parser
 * ever sees, so the same bytes reach the Blob unaltered and unescapable.
 */
const SHADER_HOT_SWAP_SCRIPT = `<script>
  (function () {
    // The module bytes this document BOOTED with. The parent skips the
    // mount-time post because it knows what it baked, but the receiver is the
    // idempotent one by rule (React StrictMode double-fires mount effects, and
    // an effect always runs once with the value already in the HTML) — the
    // same contract every other hot channel in this file states.
    var applied = window.__shaderCode;
    // The url of the module currently loaded. Seeded with the BOOT url so the
    // first swap releases that one too; without the seed every document would
    // leak exactly one object URL, and without the revoke every keystroke
    // would.
    var url = window.__shaderUrl;
    var gen = 0;
    var pending = null;

    function post(m) {
      try { if (window.parent !== window) window.parent.postMessage(m, "*"); } catch (e) {}
    }

    function swap(code, g) {
      var entity = document.getElementById("preview-entity");
      // No entity means the scene never really came up. Deliberately NO ack:
      // the parent's watchdog then escalates to a full document rebuild, which
      // is the right answer, where a "failed" ack would only clear the timer
      // and leave the stale picture standing.
      if (!entity) return;
      applied = code;
      gen = g;
      // Revoke BEFORE minting the replacement — podest's applyShaderSource does
      // the same, and it is safe for a reason worth writing down: setAttribute
      // below runs the loader's update() SYNCHRONOUSLY, and applyTSLShader sets
      // its \`_currentSrc\` to the new url before its first await. So an earlier
      // apply still awaiting a fetch of the url we just revoked fails its
      // staleness check and returns without touching the material, the console
      // or the error overlay.
      try { if (url) URL.revokeObjectURL(url); } catch (e) {}
      // The placeholders resolve to this document's blob: URLs HERE, at the
      // mint (engine/previewAssetFeed.ts); \`applied\` above keeps the
      // placeholder text, which is what the parent compares against.
      url = URL.createObjectURL(new Blob([window.__fsResolveAssets ? window.__fsResolveAssets(code) : code], { type: "text/javascript" }));
      var comp = entity.components && entity.components.shader;
      // Drop the OUTGOING uniform map so nothing can read or write the
      // superseded shader's uniforms in the gap: the fs:uniform channel bails
      // on a null map, and the ack below would otherwise report the old names.
      // applyTSLShader rebuilds it from the new module's schema.
      if (comp) comp._propertyUniforms = null;
      var done = false;
      function finish(ok, msg) {
        if (done) return;
        done = true;
        entity.removeEventListener("shader-applied", onOk);
        entity.removeEventListener("shader-error", onBad);
        // A superseded swap's ack must not answer for the newer one in flight.
        if (g !== gen) return;
        if (ok) {
          var c = entity.components && entity.components.shader;
          // Same shape as the boot handshake: the parent re-pushes the user's
          // tuned uniform values on it, which a fresh module schema has just
          // reset to its own defaults.
          post({
            type: "fs:preview-ready",
            hot: g,
            uniforms: c && c._propertyUniforms ? Object.keys(c._propertyUniforms) : []
          });
        } else {
          post({ type: "fs:preview-error", hot: g, message: msg || "Shader failed to apply" });
        }
      }
      function onOk() { finish(true); }
      function onBad(ev) { finish(false, ev && ev.detail && ev.detail.message); }
      entity.addEventListener("shader-applied", onOk);
      entity.addEventListener("shader-error", onBad);
      entity.setAttribute("shader", "src", url);
    }

    window.addEventListener("message", function (e) {
      if (e.source !== window.parent) return;
      var msg = e.data;
      if (!msg || msg.type !== "fs:shader") return;
      if (typeof msg.code !== "string") return;
      var g = typeof msg.gen === "number" ? msg.gen : 0;
      if (msg.code === applied) {
        // Already running these bytes. Ack anyway — the parent's watchdog
        // cannot tell a no-op from a lost message, and escalating a swap that
        // was redundant would rebuild the document for nothing.
        post({ type: "fs:preview-ready", hot: g, uniforms: [] });
        return;
      }
      var first = pending === null;
      pending = { code: msg.code, gen: g };
      if (!first) return;
      window.__fsWhenSceneBooted(function () {
        var p = pending;
        pending = null;
        if (p) swap(p.code, p.gen);
      });
    });
  })();
<\/script>`;

/**
 * Iframe ↔ parent bridge: shader uniform readiness + camera persistence.
 *
 * - Shader uniforms: poll for the shaderloader's `_propertyUniforms` (it's
 *   populated asynchronously after fetch/import/extendSchema), announce
 *   readiness, listen for direct value updates. We mutate `.value` directly
 *   — going through setAttribute round-trips through A-Frame's component
 *   data layer for no benefit.
 *
 * - Camera persistence: if the parent passed a saved position, apply it
 *   AFTER orbit-controls initializes — and only after, so the controls'
 *   internal `position0` snapshot remains the original `0 0 8` and `reset()`
 *   snaps back to home, not to the saved view. Every value crossing to or
 *   from the parent is in camera FRAME units (`applyFrame`: a dropped model
 *   keeps its own size and the camera scales with it).
 *
 * `__SAVED_CAM__` is replaced with a JSON literal at emit time.
 */
const BRIDGE_SCRIPT_TEMPLATE = `<script>
  window.__savedCameraPos = __SAVED_CAM__;
  window.__savedCameraTarget = __SAVED_TARGET__;
  // Fly mode on at boot, with its pose or null to start from the
  // orbit view — ShaderPreview bakes it so a cold rebuild keeps flying.
  window.__savedFly = __SAVED_FLY__;
  // Deferred until the WebGPU pre-flight injects the <a-scene> (scene-slot
  // script in buildPreviewHTML) — every element ref below is captured at
  // callback time, so the scene must exist first.
  __fsWhenSceneBooted(function() {
    var entity = document.getElementById("preview-entity");
    var spinEl = document.getElementById("spin-parent");
    var camEl = document.querySelector("[camera]");

    // A fresh boot can record a stale/zero canvas size (the srcdoc swap can
    // land while the host pane is mid-layout), leaving the scene unpainted
    // until something re-runs renderer.setSize — the "preview is blank until
    // I resize the pane" bug. Re-run A-Frame's resize path a few times while
    // the async WebGPU init settles; when the recorded size already matches,
    // setSize dedupes and these are no-ops.
    var sceneEl = document.querySelector("a-scene");
    function kickResize() {
      try {
        if (sceneEl && typeof sceneEl.resize === "function") sceneEl.resize();
        else window.dispatchEvent(new Event("resize"));
      } catch (e) {}
    }
    function scheduleResizeKicks() {
      kickResize();
      setTimeout(kickResize, 250);
      setTimeout(kickResize, 1000);
      setTimeout(kickResize, 2500);
    }
    if (sceneEl) {
      if (sceneEl.hasLoaded) scheduleResizeKicks();
      else sceneEl.addEventListener("loaded", scheduleResizeKicks);
    }

    var shaderRetries = 0;
    function checkShaderReady() {
      var comp = entity && entity.components && entity.components.shader;
      if (comp && comp._propertyUniforms) {
        try {
          window.parent.postMessage({
            type: "fs:preview-ready",
            uniforms: Object.keys(comp._propertyUniforms)
          }, "*");
        } catch (e) {}
        return;
      }
      if (shaderRetries++ < 200) setTimeout(checkShaderReady, 50);
    }
    // Only the SANDBOXED preview has a parent listening. The XR popup is a
    // TOP-LEVEL document, so window.parent === window and this would post the
    // handshake to its own queue up to 200 times — and the listener's
    // \`e.source !== window.parent\` guard PASSES for a self-post, so every one
    // is delivered and walked. Same guard, and same reason, as the animation
    // component's post() a few blocks up.
    if (window.parent !== window) checkShaderReady();

    var camRetries = 0;
    function whenOrbitReady(cb) {
      var oc = camEl && camEl.components && camEl.components["orbit-controls"];
      if (oc && oc.controls) { cb(oc); return; }
      if (camRetries++ < 200) setTimeout(function() { whenOrbitReady(cb); }, 50);
    }
    whenOrbitReady(function(oc) {
      // The orbit-controls component attaches THREE.OrbitControls to
      // \`el.getObject3D("camera")\` (the PerspectiveCamera child), not to the
      // entity's own object3D group. Reading/writing \`camEl.object3D.position\`
      // manipulates the wrapper group (which never moves) — so both restore
      // and polling must go through the camera child.
      var getCam = function() { return camEl && camEl.getObject3D && camEl.getObject3D("camera"); };
      // The camera FRAME (fit-bounds' setFrame): the frame the camera's scene
      // position is currently expressed in. A dropped model keeps its own
      // size, so the view scales with it — position, orbit target, reset
      // home, zoom range and clipping planes together, i.e. the same framing
      // at that model's size. Every value that crosses to or from the parent
      // (fs:camera, fs:fly-pose and their restores) is in FRAME units, so the
      // stored view stays valid whatever model is shown next.
      var frameK = 1;
      var saved = window.__savedCameraPos;
      var savedTarget = window.__savedCameraTarget;
      var cam = getCam();
      if (saved && cam) {
        cam.position.set(saved.x * frameK, saved.y * frameK, saved.z * frameK);
        // The pan, restored WITH the position it belongs to: without it the
        // camera stays where the pan left it but turns to face the origin.
        if (savedTarget && oc.controls.target) oc.controls.target.set(savedTarget.x * frameK, savedTarget.y * frameK, savedTarget.z * frameK);
        try { oc.controls.update(); } catch (e) {}
      }
      function applyFrame() {
        var k = window.__fsFrame;
        if (!(k > 0) || !isFinite(k)) k = 1;
        if (k === frameK) return;
        var r = k / frameK;
        frameK = k;
        var c = oc.controls;
        var d = oc.data;
        // On the component's data too: orbit-controls rebuilds its controls
        // from it on every play().
        if (d) {
          if (d.minDistance > 0) d.minDistance *= r;
          if (d.maxDistance > 0) d.maxDistance *= r;
        }
        var cm = getCam();
        if (cm) {
          cm.position.multiplyScalar(r);
          if (cm.near > 0) cm.near *= r;
          if (cm.far > 0) cm.far *= r;
          if (typeof cm.updateProjectionMatrix === "function") cm.updateProjectionMatrix();
        }
        if (c) {
          if (c.target) c.target.multiplyScalar(r);
          if (c.position0) c.position0.multiplyScalar(r);
          if (c.target0) c.target0.multiplyScalar(r);
          if (d) { c.minDistance = d.minDistance; c.maxDistance = d.maxDistance; }
        }
        // Flying: the flyer keeps its place in the frame (cm.position above),
        // and the orbit view it returns to scales with the rest.
        var f = window.__fsFly && window.__fsFly.state;
        if (f && f.orbitPos) f.orbitPos.multiplyScalar(r);
        if (f && f.orbitTarget) f.orbitTarget.multiplyScalar(r);
        if (c && !(f && f.on)) { try { c.update(); } catch (e) {} }
      }
      applyFrame();
      window.addEventListener("fs-frame", applyFrame);
      // The RESTORE above is what the XR popup needs from this block; the
      // reporting below has nobody to report to there. In a session three
      // decomposes the XR pose into camera.position every frame
      // (WebXRManager.updateUserCamera), so this would self-post 5x a second
      // for the life of the window.
      if (window.parent === window) return;

      // ── Fly: fly through the scene ──────────────────────────────────────
      // W/A/S/D or the arrows move (forward/left/back/right, along the view),
      // Q/E down/up, Shift ×4, the wheel steps forward/back, and a drag on the
      // canvas turns the view. Speed and field of view are the user's (the
      // Fly button's menu, fs:fly / fs:fly-settings); the orbit view's own fov
      // is put back on landing. The orbit controls stand down while it is on
      // (\`controls.enabled = false\`: their tick and every pointer handler
      // check it) and get their own view back when it is switched off. The
      // pose is reported as fs:fly-pose (never fs:camera, which is the ORBIT
      // view the parent stores) and restored by the parent through
      // __savedFly / fs:fly.
      var fly = { on: false, yaw: 0, pitch: 0, keys: {}, orbitPos: null, orbitTarget: null, orbitFov: null, raf: 0, last: 0, drag: null, speed: ${FLY_SPEED_DEFAULT}, fov: ${FLY_FOV_DEFAULT} };
      var FLY_SPEED_DEFAULT = ${FLY_SPEED_DEFAULT};
      var FLY_MAX_R = ${FLY_MAX_RADIUS};
      var FLY_PITCH = 1.55;
      function flyDirty() { try { window.dispatchEvent(new Event("fs-fly")); } catch (e) {} }
      // Speed / fov from the parent: finite numbers, clamped (flySettings'
      // ranges); anything else leaves that setting as it is.
      function flyTune(s) {
        if (!s || typeof s !== "object") return;
        if (typeof s.speed === "number" && isFinite(s.speed)) fly.speed = Math.max(${FLY_SPEED_MIN}, Math.min(${FLY_SPEED_MAX}, s.speed));
        if (typeof s.fov === "number" && isFinite(s.fov)) fly.fov = Math.max(${FLY_FOV_MIN}, Math.min(${FLY_FOV_MAX}, s.fov));
        var cam = getCam();
        if (fly.on && cam) flyFov(cam, fly.fov);
        flyDirty();
      }
      function flyFov(cam, deg) {
        if (!(deg > 0) || cam.fov === deg) return;
        cam.fov = deg;
        if (typeof cam.updateProjectionMatrix === "function") cam.updateProjectionMatrix();
      }
      function flyClamp(p) {
        var r = Math.sqrt(p.x * p.x + p.y * p.y + p.z * p.z);
        var max = FLY_MAX_R * frameK;
        if (r > max) p.multiplyScalar(max / r);
      }
      function flyOrient(cam) {
        fly.pitch = Math.max(-FLY_PITCH, Math.min(FLY_PITCH, fly.pitch));
        cam.rotation.set(fly.pitch, fly.yaw, 0, "YXZ");
        cam.updateMatrixWorld();
      }
      function flyLookFrom(cam, target) {
        var dx = target.x - cam.position.x, dy = target.y - cam.position.y, dz = target.z - cam.position.z;
        var len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
        fly.yaw = Math.atan2(-dx, -dz);
        fly.pitch = Math.asin(Math.max(-1, Math.min(1, dy / len)));
      }
      function flyPose(cam, pose) {
        if (pose) {
          cam.position.set(pose.x * frameK, pose.y * frameK, pose.z * frameK);
          fly.yaw = pose.yaw;
          fly.pitch = pose.pitch;
        }
        flyClamp(cam.position);
        flyOrient(cam);
      }
      function flyTick(t) {
        fly.raf = 0;
        if (!fly.on) return;
        var dt = fly.last ? Math.min(0.1, (t - fly.last) / 1000) : 0;
        fly.last = t;
        var k = fly.keys;
        var f = (k.KeyW || k.ArrowUp ? 1 : 0) - (k.KeyS || k.ArrowDown ? 1 : 0);
        var r = (k.KeyD || k.ArrowRight ? 1 : 0) - (k.KeyA || k.ArrowLeft ? 1 : 0);
        var u = (k.KeyE ? 1 : 0) - (k.KeyQ ? 1 : 0);
        var cam = getCam();
        if (cam && dt > 0 && (f || r || u)) {
          var step = fly.speed * frameK * (k.ShiftLeft || k.ShiftRight ? 4 : 1) * dt;
          var cy = Math.cos(fly.yaw), sy = Math.sin(fly.yaw);
          var cp = Math.cos(fly.pitch), sp = Math.sin(fly.pitch);
          cam.position.x += (-sy * cp * f + cy * r) * step;
          cam.position.y += (sp * f + u) * step;
          cam.position.z += (-cy * cp * f - sy * r) * step;
          flyClamp(cam.position);
          // The pacer draws only for a while after input; a held key fires
          // its repeats late or not at all, so each step keeps it drawing.
          flyDirty();
        }
        fly.raf = requestAnimationFrame(flyTick);
      }
      function flySet(on, pose, tune) {
        var cam = getCam();
        var c = oc.controls;
        if (!cam || !c) return;
        flyTune(tune);
        if (on && !fly.on) {
          fly.orbitPos = cam.position.clone();
          fly.orbitTarget = c.target.clone();
          fly.orbitFov = cam.fov;
          c.enabled = false;
          fly.on = true;
          flyFov(cam, fly.fov);
          if (!pose) flyLookFrom(cam, c.target);
          flyPose(cam, pose);
          fly.last = 0;
          if (!fly.raf) fly.raf = requestAnimationFrame(flyTick);
        } else if (on && pose) {
          flyPose(cam, pose);
        } else if (!on && fly.on) {
          fly.on = false;
          fly.keys = {};
          fly.drag = null;
          if (fly.orbitPos) cam.position.copy(fly.orbitPos);
          if (fly.orbitTarget) c.target.copy(fly.orbitTarget);
          if (fly.orbitFov) flyFov(cam, fly.orbitFov);
          c.enabled = true;
          try { c.update(); } catch (e) {}
        }
        flyDirty();
      }
      // Reset while flying: back to the orbit HOME, facing the object, and
      // the orbit view kept for leaving Fly mode is home too.
      function flyReset() {
        var cam = getCam();
        var c = oc.controls;
        if (!fly.on || !cam || !c) return;
        fly.orbitPos = cam.position.clone();
        fly.orbitTarget = c.target.clone();
        flyLookFrom(cam, c.target);
        flyOrient(cam);
        flyDirty();
      }
      window.__fsFly = { set: flySet, reset: flyReset, tune: flyTune, state: fly };
      var FLY_KEYS = { KeyW: 1, KeyA: 1, KeyS: 1, KeyD: 1, KeyQ: 1, KeyE: 1, ArrowUp: 1, ArrowDown: 1, ArrowLeft: 1, ArrowRight: 1, ShiftLeft: 1, ShiftRight: 1 };
      window.addEventListener("keydown", function(e) {
        if (!fly.on || !FLY_KEYS[e.code] || e.metaKey || e.ctrlKey || e.altKey) return;
        fly.keys[e.code] = true;
        e.preventDefault();
      });
      window.addEventListener("keyup", function(e) { delete fly.keys[e.code]; });
      window.addEventListener("blur", function() { fly.keys = {}; fly.drag = null; });
      var flyCanvas = sceneEl && sceneEl.canvas;
      if (flyCanvas) {
        flyCanvas.addEventListener("pointerdown", function(e) {
          if (!fly.on) return;
          fly.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
          try { flyCanvas.setPointerCapture(e.pointerId); } catch (err) {}
          try { window.focus(); } catch (err) {}
        });
        flyCanvas.addEventListener("pointermove", function(e) {
          var d = fly.drag;
          if (!fly.on || !d || d.id !== e.pointerId) return;
          var cam = getCam();
          if (!cam) return;
          fly.yaw -= (e.clientX - d.x) * 0.004;
          fly.pitch -= (e.clientY - d.y) * 0.004;
          d.x = e.clientX;
          d.y = e.clientY;
          flyOrient(cam);
          flyDirty();
        });
        var flyUp = function(e) { if (fly.drag && fly.drag.id === e.pointerId) fly.drag = null; };
        flyCanvas.addEventListener("pointerup", flyUp);
        flyCanvas.addEventListener("pointercancel", flyUp);
        flyCanvas.addEventListener("wheel", function(e) {
          if (!fly.on) return;
          e.preventDefault();
          var cam = getCam();
          if (!cam) return;
          var step = Math.max(-1, Math.min(1, -e.deltaY * 0.002)) * frameK * fly.speed / FLY_SPEED_DEFAULT;
          var cp = Math.cos(fly.pitch);
          cam.position.x += -Math.sin(fly.yaw) * cp * step;
          cam.position.y += Math.sin(fly.pitch) * step;
          cam.position.z += -Math.cos(fly.yaw) * cp * step;
          flyClamp(cam.position);
          flyDirty();
        }, { passive: false });
      }
      if (window.__savedFly) flySet(true, window.__savedFly.pose || null, window.__savedFly);
      if (window.__fsFlyTunePending) { flyTune(window.__fsFlyTunePending); window.__fsFlyTunePending = null; }
      if (window.__fsFlyPending) { flySet(window.__fsFlyPending.on, window.__fsFlyPending.pose, window.__fsFlyPending.tune); window.__fsFlyPending = null; }

      var lx = NaN, ly = NaN, lz = NaN, lyaw = NaN, lpitch = NaN;
      setInterval(function() {
        var c = getCam();
        var p = c && c.position;
        if (fly.on) {
          if (p && (p.x !== lx || p.y !== ly || p.z !== lz || fly.yaw !== lyaw || fly.pitch !== lpitch)) {
            lx = p.x; ly = p.y; lz = p.z; lyaw = fly.yaw; lpitch = fly.pitch;
            try {
              window.parent.postMessage({ type: "fs:fly-pose", x: p.x / frameK, y: p.y / frameK, z: p.z / frameK, yaw: fly.yaw, pitch: fly.pitch }, "*");
            } catch (e) {}
          }
          return;
        }
        if (p && (p.x !== lx || p.y !== ly || p.z !== lz)) {
          lx = p.x; ly = p.y; lz = p.z;
          // The orbit target rides along: a pan moves it with the camera (so
          // a pan always changes the position this compares). Re-read each
          // time, since orbit-controls builds a new controls object on play().
          var tg = oc.controls && oc.controls.target;
          try {
            window.parent.postMessage({
              type: "fs:camera", x: p.x / frameK, y: p.y / frameK, z: p.z / frameK,
              tx: tg ? tg.x / frameK : 0, ty: tg ? tg.y / frameK : 0, tz: tg ? tg.z / frameK : 0
            }, "*");
          } catch (e) {}
        }
      }, 200);
    });

    // Rotation polling runs independently of orbit controls — the spin
    // parent's object3D is available as soon as A-Frame initializes the entity.
    // Skipped in a top-level document for the same reason as the camera poller:
    // with the spin animation running, the value changes on every tick.
    var rx = NaN, ry = NaN, rz = NaN;
    if (window.parent !== window) setInterval(function() {
      var r = spinEl && spinEl.object3D && spinEl.object3D.rotation;
      if (!r) return;
      var dx = r.x * 180 / Math.PI;
      var dy = r.y * 180 / Math.PI;
      var dz = r.z * 180 / Math.PI;
      if (dx !== rx || dy !== ry || dz !== rz) {
        rx = dx; ry = dy; rz = dz;
        try {
          window.parent.postMessage({ type: "fs:rotation", x: dx, y: dy, z: dz }, "*");
        } catch (e) {}
      }
    }, 200);

    // ── Hot-update helpers ────────────────────────────────────────────────
    //
    // Each handler below mutates one piece of scene state without an iframe
    // rebuild. We do this because under sandbox=allow-scripts (no
    // allow-same-origin) each iframe reload gets a new opaque origin, and
    // Chrome's cache partitioning means the ~1MB A-Frame bundle + workers
    // re-fetch + re-parse on every reload. Pushing appearance changes
    // (bg color, lights, geometry, animate toggle) through postMessage
    // keeps the existing document live so the user sees sub-frame updates
    // instead of a full re-init.
    //
    // Each handler is *idempotent*: it tracks the last-applied payload key
    // (seeded from the baked-in initial HTML state) and skips if the new
    // payload matches. This is required for correctness, not just perf —
    // React StrictMode double-fires the parent's mount useEffects in
    // development, and even without StrictMode a useEffect runs once on
    // mount with the value that's already baked into the HTML. Without
    // skip-if-same the duplicate post on mount re-applies the geometry
    // attribute (recreating the THREE.Mesh) and re-creates all the
    // <a-light> nodes (forcing a WebGPU pipeline recompile) right while
    // shaderloader's first applyTSLShader is still mid-fetch, leaving
    // the mesh on a fallback red material until something else triggers
    // an iframe rebuild.
    //
    // The parent still rebuilds the iframe for structural changes
    // (previewCode, materialSettings) where a new shader module is needed.

    var __lastBgKey = __INITIAL_BG_KEY__;
    function __applyBgColor(color) {
      var key = String(color);
      if (key === __lastBgKey) return;
      __lastBgKey = key;
      var scene = document.querySelector("a-scene");
      if (scene) scene.setAttribute("background", "color: " + color);
    }

    var __lastLightingKey = __INITIAL_LIGHTING_KEY__;
    function __applyLighting(lights) {
      var key = JSON.stringify(lights || []);
      if (key === __lastLightingKey) return;
      __lastLightingKey = key;
      var scene = document.querySelector("a-scene");
      if (!scene) return;
      var existing = scene.querySelectorAll("a-light");
      for (var i = 0; i < existing.length; i++) existing[i].parentNode.removeChild(existing[i]);
      for (var j = 0; j < lights.length; j++) {
        var spec = lights[j];
        var el = document.createElement("a-light");
        el.setAttribute("type", spec.type);
        el.setAttribute("color", spec.color);
        if (spec.position) el.setAttribute("position", spec.position);
        el.setAttribute("intensity", String(spec.intensity));
        scene.appendChild(el);
      }
    }

    var __lastPlayingKey = __INITIAL_PLAYING_KEY__;
    function __applyPlaying(payload) {
      var key = JSON.stringify({ p: !!payload.playing, f: payload.from, t: payload.to });
      if (key === __lastPlayingKey) return;
      __lastPlayingKey = key;
      if (!spinEl) return;
      if (payload.playing) {
        spinEl.setAttribute(
          "animation",
          "property: rotation; from: " + payload.from +
          "; to: " + payload.to +
          "; loop: true; dur: 12000; easing: linear"
        );
      } else {
        var r = spinEl.object3D && spinEl.object3D.rotation;
        if (r) {
          var rx = r.x * 180 / Math.PI;
          var ry = r.y * 180 / Math.PI;
          var rz = r.z * 180 / Math.PI;
          spinEl.removeAttribute("animation");
          spinEl.setAttribute("rotation", rx + " " + ry + " " + rz);
        } else {
          spinEl.removeAttribute("animation");
        }
      }
    }

    // A shader RE-APPLY that is not a hot swap (a new mesh: the teapot's
    // model-loaded, a primitive replacing the teapot, a model arriving)
    // rebuilds the uniform map from the module's schema, so every value the
    // user tuned is back at its default in here while the parent's overlay
    // still shows the tuned one. The fix is the boot handshake's: once that
    // apply's shader-applied fires, post an UNTAGGED fs:preview-ready and
    // the parent re-pushes the tuned values. Untagged on purpose — only a
    // gen-tagged ack may clear the parent's hot-swap watchdog. A failed apply
    // posts nothing (the error overlay reports it).
    // COUNTED, not one-shot: every re-apply that starts before the last one
    // lands is answered by its own ready. A quick teapot Subdivision drag
    // starts several (each step re-tessellates and re-emits model-loaded)
    // before the first lands, and each apply resets the uniform map again;
    // a one-shot wait reported only the FIRST, so the later applies put the
    // tuned values back to the schema's defaults for good (review
    // 2026-10-11: five steps in a row, shineKeyLevel 1.26 → 0.7 in the frame
    // while the overlay still read 1.26). An apply that never reports (a
    // superseded one returns silently) leaves the count up, and the next
    // shader-applied then answers for it: one extra untagged ready, harmless.
    // Sandboxed only: the XR popup has no parent, and stays as it was.
    var __geometryAcksPending = 0;
    function __geometryAckDone(ok) {
      if (__geometryAcksPending <= 0) return;
      __geometryAcksPending -= 1;
      if (__geometryAcksPending === 0) {
        entity.removeEventListener("shader-applied", __geometryAckOk);
        entity.removeEventListener("shader-error", __geometryAckBad);
      }
      if (!ok) return;
      var c = entity.components && entity.components.shader;
      try {
        window.parent.postMessage({
          type: "fs:preview-ready",
          uniforms: c && c._propertyUniforms ? Object.keys(c._propertyUniforms) : []
        }, "*");
      } catch (e) {}
    }
    function __geometryAckOk() { __geometryAckDone(true); }
    function __geometryAckBad() { __geometryAckDone(false); }
    function __armGeometryAck() {
      if (!entity || window.parent === window) return;
      if (__geometryAcksPending === 0) {
        entity.addEventListener("shader-applied", __geometryAckOk);
        entity.addEventListener("shader-error", __geometryAckBad);
      }
      // Bounded, so a run of applies that never report cannot grow it forever.
      if (__geometryAcksPending < 32) __geometryAcksPending += 1;
    }
    // The loader re-applies on model-loaded by itself (the teapot emits it on
    // every re-tessellation, a model when it lands), so this only listens.
    if (entity && window.parent !== window) entity.addEventListener("model-loaded", __armGeometryAck);

    var __lastGeometryKey = __INITIAL_GEOMETRY_KEY__;
    function __applyGeometry(payload) {
      var key = JSON.stringify({
        o: !!payload.isObj,
        m: payload.objModel || null,
        t: payload.teapot || null,
        g: payload.geometry || null,
        r: payload.rotation || null,
      });
      if (key === __lastGeometryKey) return;
      __lastGeometryKey = key;
      if (!entity) return;
      if (payload.isObj) {
        entity.removeAttribute("geometry");
        entity.removeAttribute("teapot-mesh");
        entity.setAttribute("fit-bounds", payload.fitBounds || "size: 1.6");
        entity.setAttribute("obj-model", payload.objModel);
      } else if (payload.teapot) {
        // The runtime teapot: a resolution change re-tessellates in place
        // (the component's update re-emits model-loaded, so the shader,
        // fit-bounds and the framing all re-apply as for a swapped model).
        entity.removeAttribute("geometry");
        entity.removeAttribute("obj-model");
        entity.setAttribute("fit-bounds", "size: 1.6; regen: false");
        entity.setAttribute("teapot-mesh", payload.teapot);
      } else {
        // Taken BEFORE the teapot's removal, which drops its mesh.
        var meshBefore = entity.getObject3D ? entity.getObject3D("mesh") : null;
        entity.removeAttribute("obj-model");
        entity.removeAttribute("teapot-mesh");
        entity.removeAttribute("fit-bounds");
        entity.setAttribute("geometry", payload.geometry);
        // Re-apply ONLY when the mesh itself changed. A-Frame 1.8's geometry
        // component REUSES the mesh and swaps only mesh.geometry, keeping the
        // shader material on it, and loader 0.8 re-welds and rebuilds the
        // bary corners on that componentchanged. So a Subdivision step, a
        // Raymarch Window step or a sphere/cube/plane switch needs nothing
        // more. The unconditional re-apply this replaced re-imported and
        // recompiled the module on every step, put every tuned uniform back
        // to its default with no ready to restore it, and leaked one more
        // copy of each image texture per step (measured 2026-10-11: 7
        // applies for a 7-stop Subdivision drag). Only a NEW mesh — the one
        // made when the primitive replaces the teapot — still needs it.
        var meshAfter = entity.getObject3D ? entity.getObject3D("mesh") : null;
        if (meshAfter !== meshBefore) {
          setTimeout(function() {
            var comp = entity.components && entity.components.shader;
            if (comp && typeof comp.applyShader === "function") {
              __armGeometryAck();
              comp.applyShader();
            }
          }, 0);
        }
      }
      if (payload.rotation) {
        // The shape's RESTING tilt, kept on the entity; a drawn backdrop
        // shows it upright instead (STAGE_SCRIPT's __fsShownTilt).
        entity.setAttribute("data-fs-tilt", payload.rotation);
        entity.setAttribute("rotation", window.__fsShownTilt ? window.__fsShownTilt(payload.rotation) : payload.rotation);
      }
    }

    // Not registered in a TOP-LEVEL document: every hot-update the parent can
    // send targets iframeRef.current.contentWindow, so the XR popup — which is
    // opened with window.open and never messaged — can only ever receive its
    // OWN posts here. The source check below cannot filter those, because a
    // self-post genuinely satisfies it: e.source IS window.parent.
    if (window.parent !== window) window.addEventListener("message", function(e) {
      // Accept messages only from our parent document — both extra safety
      // and a guard against accidental fan-out from other embedded frames.
      if (e.source !== window.parent) return;
      var msg = e.data;
      if (!msg) return;
      if (msg.type === "fs:uniform") {
        var comp = entity && entity.components && entity.components.shader;
        if (!comp || !comp._propertyUniforms) return;
        var u = comp._propertyUniforms[msg.name];
        if (!u) return;
        // Colour uniforms hold a THREE.Color — assigning a hex string to
        // .value would replace the Color object with a string the renderer
        // can't read; .set() mutates it in place instead.
        if (u.value && u.value.isColor) {
          try { u.value.set(msg.value); } catch (err) { /* bad colour string — keep last */ }
        } else {
          u.value = msg.value;
        }
      } else if (msg.type === "fs:reset-camera") {
        var oc = camEl && camEl.components && camEl.components["orbit-controls"];
        if (oc && oc.controls && typeof oc.controls.reset === "function") {
          oc.controls.reset();
        }
        // While flying, Reset puts the FLYER home (facing the object).
        if (window.__fsFly) window.__fsFly.reset();
      } else if (msg.type === "fs:fly") {
        var flyPoseMsg = msg.pose && typeof msg.pose === "object" ? msg.pose : null;
        if (window.__fsFly) window.__fsFly.set(msg.on === true, flyPoseMsg, msg);
        else window.__fsFlyPending = { on: msg.on === true, pose: flyPoseMsg, tune: msg };
      } else if (msg.type === "fs:fly-settings") {
        if (window.__fsFly) window.__fsFly.tune(msg);
        else window.__fsFlyTunePending = msg;
      } else if (msg.type === "fs:bg-color") {
        __applyBgColor(msg.color);
      } else if (msg.type === "fs:lighting") {
        __applyLighting(msg.lights || []);
      } else if (msg.type === "fs:playing") {
        __applyPlaying(msg);
      } else if (msg.type === "fs:geometry") {
        __applyGeometry(msg);
      }
    });
  });
<\/script>`;

/**
 * The model feed's IIFE for a MESH document (obj / glb / gltf, built-in or
 * dropped): payload by kind, decoder slots, the model-error and KTX2 reports.
 * Emitted between `__fsExpectedLabel` and the closing tag; see the feed
 * comment in tslToPreviewHTML. Its text is exactly what every mesh document
 * carried before the splat kinds existed — its three-kind lines give the same
 * answers MODEL_FEED_KINDS gives for glb / gltf / obj (tslToPreviewHTML.test.ts).
 *
 * `fillDecoders`: the decoder bytes the parent pushed with a compressed model
 * become blob: URLs in the table SANDBOX_DECODER_CONFIG reads. Only the known
 * names (generated from DECODER_FILES, never retyped), only the declared types
 * — an ArrayBuffer for a `.wasm`, a string otherwise — at most
 * MAX_DECODER_FILE_BYTES each; a slot already filled keeps its URL.
 *
 * A KTX2 texture that did not transcode is NOT a model error — the model loads,
 * wearing its fallback image or none at all. The loader counts both
 * (FastShaders.decoders.ktx2Stats), so the parent is told once per document.
 * Forgeable like everything posted from here, so it can only raise a line.
 */
const MESH_FEED_SCRIPT = `  (function () {
    var applied = false;
    var ktx2Reported = false;
    var DEC_FILES = ${FEED_DECODER_FILES};
    var DEC_MAX = ${MAX_DECODER_FILE_BYTES};
    function fillDecoders(dec) {
      var table = window.__fsDecoderUrls;
      if (!table || !dec) return;
      for (var i = 0; i < DEC_FILES.length; i++) {
        var name = DEC_FILES[i][0], type = DEC_FILES[i][1];
        if (table[name] || !Object.prototype.hasOwnProperty.call(dec, name)) continue;
        var v = dec[name];
        var ok = type === "application/wasm"
          ? v instanceof ArrayBuffer && v.byteLength > 0 && v.byteLength <= DEC_MAX
          : typeof v === "string" && v.length > 0 && v.length <= DEC_MAX;
        if (!ok) continue;
        try { table[name] = URL.createObjectURL(new Blob([v], { type: type })); } catch (e) {}
      }
    }
    function decoderError() {
      try {
        var d = typeof FastShaders === "object" && FastShaders ? FastShaders.decoders : null;
        return d && typeof d.lastError === "string" ? d.lastError : "";
      } catch (e) { return ""; }
    }
    function apply(kind, payload, dec) {
      if (applied) return;
      var entity = document.getElementById("preview-entity");
      if (!entity) return;
      applied = true;
      // A model that fails to PARSE (corrupt bytes, or a compression whose
      // decoder is missing or refused it) must surface, not die in the
      // console. A decoder cap names itself through lastError.
      entity.addEventListener("model-error", function () {
        __fsShowStickyError("Failed to load 3D model (" + __fsExpectedLabel + "): " + (decoderError() || "the file could not be parsed (corrupt, or compressed in a way FastShaders cannot decode)."));
      });
      entity.addEventListener("model-loaded", function () {
        if (ktx2Reported) return;
        ktx2Reported = true;
        try {
          var st = window.FastShaders && FastShaders.decoders ? FastShaders.decoders.ktx2Stats : null;
          if (!st) return;
          var fb = Math.min(Math.max(st.fallbacks | 0, 0), 1024);
          var ms = Math.min(Math.max(st.missing | 0, 0), 1024);
          if (fb <= 0 && ms <= 0) return;
          window.parent.postMessage({ type: "fs:model-ktx2", geometry: __fsExpectedObj, fallbacks: fb, missing: ms }, "*");
        } catch (e) {}
      });
      if (dec) fillDecoders(dec);
      var blob = kind === "glb" ? new Blob([payload], { type: "model/gltf-binary" }) : new Blob([payload]);
      var url = URL.createObjectURL(blob);
      if (kind === "glb" || kind === "gltf") entity.setAttribute("gltf-model", "url(" + url + ")");
      else entity.setAttribute("obj-model", "obj: url(" + url + ")");
    }
    window.addEventListener("message", function (e) {
      if (e.source !== window.parent) return;
      var msg = e.data;
      if (!msg || msg.geometry !== __fsExpectedObj) return;
      if (msg.type === "fs:obj-model-error") {
        // Sticky, like a vendored-script 404: a later successful shader
        // apply must not clear it — there is still no mesh to shade.
        __fsShowStickyError("Failed to load 3D model (" + __fsExpectedLabel + "): " + msg.message);
        return;
      }
      if (msg.type !== "fs:obj-model") return;
      // obj/gltf ride as text; glb as binary. Anything else is dropped.
      var kind = msg.kind === "glb" || msg.kind === "gltf" ? msg.kind : "obj";
      var payload = kind === "glb" ? msg.bytes : msg.text;
      if (kind === "glb") {
        if (!(payload instanceof ArrayBuffer) && !ArrayBuffer.isView(payload)) return;
      } else if (typeof payload !== "string") return;
      // Decoder bytes ride only with a model that needs them (see fillDecoders).
      var dec = msg.decoders && typeof msg.decoders === "object" ? msg.decoders : null;
      window.__fsWhenSceneBooted(function () { apply(kind, payload, dec); });
    });
  })();`;

/**
 * The model feed's IIFE for a Gaussian-SPLAT document. The same handshake as
 * the mesh feed (the payload is held until the scene boots; only the model key
 * this document was built for is accepted), with three differences:
 *
 *  - The payload is always BYTES, read through `FEED_KINDS` (this module's
 *    MODEL_FEED_KINDS, carried verbatim), and the document takes exactly the
 *    splat kind it was built for — the kind is spliced into the `splat-model`
 *    attribute, so it must be one of four literals, never the message's word.
 *  - The bytes become a blob: URL minted HERE (same-origin inside the sandbox,
 *    so the runtime's FileLoader — which goes through the document's
 *    setURLModifier allow-list — can read it), set as
 *    `splat-model="src: url(<blob>); kind: <kind>; size: 1.6"`.
 *  - A `model-error` shows the RUNTIME's own sentence (FastShadersSplat's
 *    parseBytes throws an English sentence for every refusal), and
 *    `splat-loaded` is reported up as `fs:model-splat {geometry, count,
 *    shDropped}` — forgeable like everything posted from here, so the parent
 *    validates it and treats it as display-only.
 */
function splatFeedScript(kind: SplatKind): string {
  return `  (function () {
    var applied = false;
    var FEED_KINDS = ${JSON.stringify(MODEL_FEED_KINDS)};
    var EXPECTED_KIND = ${JSON.stringify(kind)};
    function apply(kind, payload) {
      if (applied) return;
      var entity = document.getElementById("preview-entity");
      if (!entity) return;
      applied = true;
      // The runtime names every refusal in a sentence of its own (a count
      // over the cap, spherical-harmonic bands, a damaged header, …).
      entity.addEventListener("model-error", function (ev) {
        var d = ev && ev.detail;
        var m = d && typeof d.message === "string" && d.message ? d.message.slice(0, 400) : "the file could not be parsed.";
        __fsShowStickyError("Failed to load the Gaussian splat: " + m);
      });
      entity.addEventListener("splat-loaded", function (ev) {
        var d = ev && ev.detail;
        try {
          window.parent.postMessage({ type: "fs:model-splat", geometry: __fsExpectedObj, count: d ? d.count : null, shDropped: d ? d.shDropped : null }, "*");
        } catch (e) {}
      });
      var url = URL.createObjectURL(new Blob([payload]));
      entity.setAttribute("splat-model", "src: url(" + url + "); kind: " + kind + "; size: ${SPLAT_MODEL_SIZE}");
    }
    window.addEventListener("message", function (e) {
      if (e.source !== window.parent) return;
      var msg = e.data;
      if (!msg || msg.geometry !== __fsExpectedObj) return;
      if (msg.type === "fs:obj-model-error") {
        __fsShowStickyError("Failed to load the Gaussian splat: " + msg.message);
        return;
      }
      if (msg.type !== "fs:obj-model") return;
      var kind = typeof msg.kind === "string" && Object.prototype.hasOwnProperty.call(FEED_KINDS, msg.kind) ? msg.kind : "";
      if (kind !== EXPECTED_KIND) return;
      var payload = FEED_KINDS[kind] === "bytes" ? msg.bytes : msg.text;
      if (FEED_KINDS[kind] === "bytes") {
        if (!(payload instanceof ArrayBuffer) && !ArrayBuffer.isView(payload)) return;
      } else if (typeof payload !== "string") return;
      window.__fsWhenSceneBooted(function () { apply(kind, payload); });
    });
  })();`;
}

/**
 * Drag/drop forwarding for the sandboxed preview (same pattern as podest.html).
 * The iframe covers the whole preview body, so its document captures drag
 * events there and they never reach the parent — without preventDefault a drop
 * would even navigate the frame. It forwards a drag SIGNAL and the dropped File
 * objects to the parent (ShaderPreview), which owns validation and loading; the
 * files never execute here. Emitted BEFORE the bundle <script src> tags so an
 * early drop is caught. The dragover heartbeat (250ms) keeps the parent's
 * overlay safety-timeout armed.
 */
const DRAG_FORWARD_SCRIPT = `  <script>
  (function () {
    function toParent(m) { try { parent.postMessage(m, "*"); } catch (e) {} }
    // Only FILE drags participate — internal drags (palette tiles, text
    // selections) must neither raise the parent veil nor be intercepted.
    function hasFiles(e) { var t = e.dataTransfer && e.dataTransfer.types; return !!t && Array.prototype.indexOf.call(t, "Files") !== -1; }
    var depth = 0, lastBeat = 0, lastEvt = 0;
    // dragenter/dragleave pairing is NOT guaranteed for a drag aborted
    // with Esc or dropped outside the window — a stale depth would make
    // every later leave under-count and stop the on:false signal forever.
    // A fresh drag after >1s of drag-silence starts from depth 0.
    function touch() { var t = Date.now(); if (t - lastEvt > 1000) depth = 0; lastEvt = t; }
    addEventListener("dragenter", function (e) { if (!hasFiles(e)) return; e.preventDefault(); touch(); if (depth++ === 0) toParent({ type: "fs:preview-drag", on: true }); });
    addEventListener("dragover", function (e) { if (!hasFiles(e)) return; e.preventDefault(); touch(); try { if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; } catch (err) {} var t = Date.now(); if (t - lastBeat > 250) { lastBeat = t; toParent({ type: "fs:preview-drag", on: true }); } });
    addEventListener("dragleave", function (e) { if (!hasFiles(e)) return; e.preventDefault(); touch(); if (--depth <= 0) { depth = 0; toParent({ type: "fs:preview-drag", on: false }); } });
    addEventListener("drop", function (e) { if (!hasFiles(e)) return; e.preventDefault(); depth = 0; lastEvt = 0; var f = e.dataTransfer && e.dataTransfer.files ? Array.prototype.slice.call(e.dataTransfer.files) : []; toParent({ type: "fs:preview-drag", on: false }); if (f.length) toParent({ type: "fs:preview-drop", files: f }); });
  })();
  <\/script>`;

/**
 * SECURITY: the loader URL allowlist. A dropped .gltf/.glb can name buffers or
 * textures by ABSOLUTE http(s) URL, and GLTFLoader would fetch them, leaking
 * the viewer's IP. The document's own CSP (SANDBOX_CSP / XR_CSP) refuses such
 * a fetch too; this is the layer that decides it first, inside three, on every
 * engine and build, so the refusal is a quiet warning rather than a policy
 * violation. A blocked URL lands on an inert data: URL: the request never
 * leaves the page and the loader surfaces a normal parse error. The sandbox
 * allows blob:/data: only; the XR popup (`sameOrigin`) has REAL network access, so it also allows
 * its own origin, where the built-in models load by real URL. MODEL_MODULE_LATCH
 * goes first in both. Same guard in podest.html.
 */
function urlModifierScript(sameOrigin: boolean): string {
  const ownOrigin = sameOrigin
    ? 'try{if(new URL(s,window.location.href).origin===window.location.origin)return s;}catch(e){}'
    : '';
  return `  <script>${MODEL_MODULE_LATCH}try{if(window.THREE&&THREE.DefaultLoadingManager&&THREE.DefaultLoadingManager.setURLModifier){THREE.DefaultLoadingManager.setURLModifier(function(u){var s=String(u);if(/^(blob:|data:)/i.test(s))return s;${ownOrigin}try{console.warn("[FastShaders] blocked non-${sameOrigin ? 'origin' : 'blob'} resource URL:",s.slice(0,200));}catch(e){}return "data:application/octet-stream;base64,";});}}catch(e){}<\/script>`;
}

/**
 * The sandbox's backend pre-flight, the tail of the scene boot IIFE: request a
 * real adapter (2s timeout against a hung requestAdapter) and hide
 * navigator.gpu when it can't deliver.
 *
 * `__fsForceWebGL2`: three r184's WebGPU backend does not paint reliably on
 * Apple's WebKit — an adapter can be granted yet no frame ever renders, a
 * flat-color pane with no error. It must cover ALL WebKit: every browser on
 * iOS/iPadOS is WKWebView, and iPadOS 13+ desktop mode reports as Macintosh.
 * Vendor can be blanked by privacy settings, so desktop Safari is matched by
 * UA shape (WebKit, no Chromium/Gecko token).
 *
 * The user's WGSL/GLSL toggle rides a SEPARATE branch, never a clause inside
 * `__fsForceWebGL2`: feedbackReport.test.ts evaluates that function's emitted
 * source against previewBackend()'s platform rule.
 */
function sandboxPreflightScript(forceWebGL2: boolean): string {
  return `    function hideGpu() {
      try { Object.defineProperty(Navigator.prototype, "gpu", { get: function () { return undefined; }, configurable: true }); } catch (e) {}
      try { Object.defineProperty(navigator, "gpu", { value: undefined, configurable: true }); } catch (e) {}
    }
    function __fsForceWebGL2() {
      var ua = navigator.userAgent || "";
      if (/iPad|iPhone|iPod/.test(ua)) return true;
      if (navigator.platform === "MacIntel" && (navigator.maxTouchPoints || 0) > 1) return true;
      if (/Chrome|Chromium|CriOS|FxiOS|Edg|EdgiOS|OPR|OPiOS|SamsungBrowser|Firefox|Android/.test(ua)) return false;
      return /Safari|AppleWebKit/.test(ua);
    }
    var __FS_USER_FORCE_WEBGL2 = ${forceWebGL2 ? 'true' : 'false'};
    if (__FS_USER_FORCE_WEBGL2) { hideGpu(); boot(); return; }
    if (__fsForceWebGL2()) { hideGpu(); boot(); return; }
    if (!navigator.gpu) { boot(); return; }
    var settled = false;
    function go(adapter) {
      if (settled) return;
      settled = true;
      if (!adapter) hideGpu();
      else if (__fsSoftwareAdapter(adapter)) __fsSoftwareRaster = true;
      boot();
    }
    try {
      Promise.resolve(navigator.gpu.requestAdapter()).then(go, function () { go(null); });
    } catch (e) { go(null); }
    setTimeout(function () { go(null); }, 2000);`;
}

/**
 * The sandboxed scene's `renderer` attribute: the backing-store ceiling (see
 * the comment where the scene tag is built). Never spells `backend:`.
 */
export const SANDBOX_RENDERER_ATTR = 'renderer="maxCanvasWidth: 3840; maxCanvasHeight: 2160"';
/**
 * The same attribute with MSAA OFF, which the sandboxed boot swaps in when the
 * renderer is SOFTWARE (owner decision 2026-10-11). A-Frame asks three for
 * antialias on every non-mobile device, and three then draws the scene into a
 * 4-sample HalfFloat target before its output pass. On a GPU that is cheap;
 * on SwiftShader it halved the frame rate of a large pane (41.9 → 20.6 ms per
 * frame for the demo, 48.8 → 27.7 ms for crumpled-fabric, measured
 * 2026-10-11), and software rendering is exactly the slow-Windows case —
 * Basic Render Driver, VMs, Remote Desktop, a blocklisted driver. GPU machines
 * keep MSAA. Decided at boot, inside the frame, from the renderer the frame
 * actually got: the WebGL2 probe's unmasked renderer string, or a WebGPU
 * adapter that is a fallback (CPU) adapter or names a software rasterizer.
 * A-Frame reads the attribute once, in setupRenderer, which runs while the
 * injected markup connects — so the swap is made in the markup string before
 * injection, not on the element after. Keeps the backing-store ceiling.
 */
export const SANDBOX_SOFTWARE_RENDERER_ATTR = 'renderer="maxCanvasWidth: 3840; maxCanvasHeight: 2160; antialias: false"';
/** Renderer / adapter names that mean a software rasterizer. */
export const SOFTWARE_RENDERER_PATTERN = /SwiftShader|llvmpipe|softpipe|Basic Render|WARP|Software/i;

/**
 * The scene slot and its boot script. The <a-scene> is injected AFTER the
 * backend is decided instead of being parsed statically: three r184 picks
 * WebGPU on `navigator.gpu != null` ALONE, and Safari 26 exposes navigator.gpu
 * inside the sandboxed iframe while adapter requests can still fail there — the
 * preview then stays blank forever. Scripts that need the scene run via
 * `__fsWhenSceneBooted`. See docs/dev/preview-and-runtime.md, "Preview
 * renderer backend".
 *
 *  - `__fsHasWebGL2`: WebGL2 is a HARD FLOOR (three dropped WebGL1 in r163, so
 *    the bundle throws on a null "webgl2" context). Without the probe such a
 *    machine got a blank pane and then the watchdog's "Reload to retry", an
 *    action that can never work. The probe releases its context slot straight
 *    away: browsers cap live contexts (~16). It runs only when this document is
 *    on WebGL2 — a sandbox that reaches boot() there has no navigator.gpu, and
 *    xr always is — so a WebGPU machine is never turned away.
 *  - `__fsSoftwareRaster` (sandbox only): the same probe reads the unmasked
 *    renderer name before it releases the context, and the WebGPU pre-flight
 *    reads its adapter; a software rasterizer gets the scene with MSAA off
 *    (SANDBOX_SOFTWARE_RENDERER_ATTR).
 *  - `fs:backend` (sandbox only) tells the parent's WGSL/GLSL toggle the truth.
 *    Posted from boot() rather than fs:preview-ready, so it arrives even when
 *    the shader fails to compile.
 *  - The watchdog surfaces a WebGPU DEVICE-level failure. xr names "WebGL2"
 *    outright: navigator.gpu is still visible there and would misname it.
 *  - xr boots straight away: its scene tag already fixed the backend, so the
 *    pre-flight would only delay the scene by up to its 2s timeout.
 */
function sceneBootScript(sceneHTML: string, xr: boolean, forceWebGL2: boolean): string {
  // The software-renderer probe and its scene rewrite (SANDBOX_RENDERER_ATTR's
  // comment) are sandboxed-only: the xr document keeps its exact text.
  const softwareProbe = xr ? '' : `
        try {
          var dbg = c.getExtension("WEBGL_debug_renderer_info");
          if (__fsIsSoftware(c.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : c.RENDERER))) __fsSoftwareRaster = true;
        } catch (e) {}`;
  const softwareHelpers = xr ? '' : `
    var __fsSoftwareRaster = false;
    function __fsIsSoftware(name) { return ${SOFTWARE_RENDERER_PATTERN.toString()}.test(String(name || "")); }
    function __fsSoftwareAdapter(a) {
      try {
        var i = a.info || {};
        return a.isFallbackAdapter === true || i.isFallbackAdapter === true ||
          __fsIsSoftware([i.vendor, i.architecture, i.device, i.description].join(" "));
      } catch (e) { return false; }
    }`;
  const sceneMarkup = xr
    ? '__fsSceneHTML'
    : `(__fsSoftwareRaster ? __fsSceneHTML.replace(${JSON.stringify(SANDBOX_RENDERER_ATTR)}, function () { return ${JSON.stringify(SANDBOX_SOFTWARE_RENDERER_ATTR)}; }) : __fsSceneHTML)`;
  return `<div id="scene-slot"></div>
<script>
  var __fsSceneHTML = ${JSON.stringify(sceneHTML)};
  window.__fsSceneBooted = false;
  window.__fsWhenSceneBooted = function (fn) {
    if (window.__fsSceneBooted) { fn(); return; }
    window.addEventListener("fs:scene-booted", fn, { once: true });
  };
  (function () {${softwareHelpers}
    function __fsHasWebGL2() {
      try {
        var c = document.createElement("canvas").getContext("webgl2");
        if (!c) return false;${softwareProbe}
        var lose = c.getExtension("WEBGL_lose_context");
        if (lose) lose.loseContext();
        return true;
      } catch (e) { return false; }
    }
    function boot() {
      if (${xr ? '' : '!navigator.gpu && '}!__fsHasWebGL2()) {
        __fsShowStickyError("This browser cannot draw the 3D preview: no WebGL2 context is available. WebGL2 needs Chrome 56+, Firefox 51+ or Safari 15+, and may be switched off or blocked by the graphics driver.");
        return;
      }
      document.getElementById("scene-slot").innerHTML = ${sceneMarkup};
      window.__fsSceneBooted = true;
      window.dispatchEvent(new Event("fs:scene-booted"));${xr ? '' : `
      try { parent.postMessage({ type: "fs:backend", backend: navigator.gpu ? "webgpu" : "webgl2" }, "*"); } catch (e) {}`}
      // Watchdog: a WebGPU DEVICE-level failure (healthy adapter, dead
      // device) still white-screens — surface it instead of staying silent.
      setTimeout(function () {
        var s = document.querySelector("a-scene");
        if (s && !s.renderStarted) {
          __fsShowStickyError("3D preview failed to start: the " + ${xr ? '"WebGL2"' : '(navigator.gpu ? "WebGPU" : "WebGL2")'} + " renderer never began rendering. Reload to retry.");
        }
      }, 6000);
    }
${xr ? '    boot();' : sandboxPreflightScript(forceWebGL2)}
  })();
<\/script>`;
}

/** The parent → stage message that says whether the stage must draw every frame. */
export const RENDER_MODE_MESSAGE = 'fs:render-mode';
/** How long the pacer keeps drawing every frame after something changed. */
export const RENDER_DIRTY_MS = 1000;
/** The pacer's floor: an idle stage still draws at least this often. */
export const RENDER_HEARTBEAT_MS = 500;

/**
 * The 3D view's backdrop (owner, 2026-11-16): `room` is a light checker box
 * the object stands in, `grid` a wire floor grid with a metre ruler and the
 * object's size, `none` nothing. Both drawn modes also show the object's OWN
 * X / Y / Z axes — the axes its Position reads, so they tilt and turn with it.
 * A viewing preference (`fs:previewStage`), never part of the shader.
 */
export type PreviewStage = 'none' | 'room' | 'grid';

/** The order the preview's background button steps through. */
export const PREVIEW_STAGES: readonly PreviewStage[] = ['none', 'room', 'grid'];

/** Parent → stage: `{ type, mode }` switches the backdrop live. */
export const STAGE_MESSAGE = 'fs:stage';

export function isPreviewStage(v: unknown): v is PreviewStage {
  return v === 'none' || v === 'room' || v === 'grid';
}

/** The object's rotation while a backdrop is drawn: none, so its axes are the world's. */
export const UPRIGHT_TILT = '0 0 0';

/**
 * The rotation `#preview-entity` SHOWS (owner, 2026-11-17: "make the object
 * aligned with the world axis"): upright under a drawn backdrop, so the grid,
 * the room and the gizmo's X / Y / Z agree, else its resting tilt
 * (GEOMETRY_ROTATIONS). STAGE_SCRIPT's `shownTilt` is the live twin.
 */
export function uprightTilt(restingTilt: string, stage: PreviewStage): string {
  return stage === 'room' || stage === 'grid' ? UPRIGHT_TILT : restingTilt;
}

/** The backdrop after `s`: room → grid → none → room. */
export function nextPreviewStage(s: PreviewStage): PreviewStage {
  return s === 'room' ? 'grid' : s === 'grid' ? 'none' : 'room';
}

/**
 * The 3D view's BACKDROP, for the SANDBOXED editor preview only (owner,
 * 2026-11-16/17: "a light checker grid box interior, a ground plane grid wire
 * and nothing"; then "the object in the cube's centre, and the grid also
 * through the centre; the axes at the top left; the measurements smaller and
 * embedded into the grid — no separate ruler").
 *
 * One A-Frame component, `fs-stage`, on the scene — attached at boot only when
 * the document is built in a drawn mode, and by the first `fs:stage` message
 * otherwise, so a document that never leaves `none` runs none of this. It
 * draws, in the scene's own three (`AFRAME.THREE`, never `window.THREE`):
 *  - `room`: the inside of a light checker CUBE with the object at its centre,
 *    unlit (MeshBasicMaterial), one grey per face so the corners read;
 *  - `grid`: a wire grid on the plane y = 0, through the object's centre as
 *    Blender's floor grid runs through its default cube (minor, major and
 *    centre lines, in strengths of the background's contrast colour), its
 *    major lines numbered by small flat labels lying ON the grid along both
 *    centre lines, the unit printed on the first one each way (owner,
 *    2026-11-17: no readout over the view — a top-centre line printing the
 *    square's and the object's size was removed);
 *  - in both, a GIZMO at the top left: the WORLD's X / Y / Z axes as the
 *    camera sees them (owner, 2026-11-21: "show world rotation, not object"),
 *    so it turns as the camera orbits and stays still while the turntable
 *    spins the object — the axes the grid and the room are drawn on;
 *  - and in both, the object stands UPRIGHT (owner, 2026-11-17): its resting
 *    tilt (GEOMETRY_ROTATIONS, kept as `data-fs-tilt`) is set aside, so its
 *    axes are the grid's and the room's, and `none` puts the tilt back.
 *
 * Sizes follow the object: its bounding radius is MEASURED (every vertex,
 * sampled past 400k) whenever its geometry, tilt or the camera frame changes,
 * and the grid's square is a 1-2-5 step of half of it — 0.5 m for the
 * built-in sphere (2 m across), 1 m for the 1.4 m cube, and a dropped model's
 * own units, read as metres as glTF writes them. A Gaussian cloud is an
 * instanced quad, which has no vertices worth measuring, so it falls back to
 * the frame's 1.6 box. Displacement moves the shape on the GPU and is not
 * measured. A level camera sees the grid edge-on, as a line through the
 * object; orbit to read it.
 *
 * The gizmo is SVG over the canvas, redrawn only on a frame the camera
 * turned. Nothing here posts anything, reads anything from the parent
 * but the mode, or touches the object's own entity — whose subtree the shader loader walks — beyond its
 * `rotation`.
 */
export const STAGE_SCRIPT = `<script>
  (function () {
    if (!window.AFRAME || AFRAME.components["fs-stage"]) return;
    var T = AFRAME.THREE || window.THREE;
    if (!T) return;
    var MODES = { none: 1, room: 1, grid: 1 };
    var AXIS_CSS = ["#e53935", "#43a047", "#1e88e5"];
    var AXIS_NAMES = ["X", "Y", "Z"];
    var SVGNS = "http://www.w3.org/2000/svg";

    function nice(x) {
      if (!(x > 0) || !isFinite(x)) return 1;
      var p = Math.pow(10, Math.floor(Math.log(x) / Math.LN10));
      var m = x / p;
      return (m <= 1.0001 ? 1 : m <= 2.0001 ? 2 : m <= 5.0001 ? 5 : 10) * p;
    }
    function minorOf(s) {
      var p = Math.pow(10, Math.floor(Math.log(s) / Math.LN10 + 1e-9));
      return Math.round(s / p) === 2 ? s / 4 : s / 5;
    }
    // One unit per grid, chosen by its step: metres from 10 cm up, else cm,
    // else mm.
    function unitOf(step) { return step >= 0.1 ? ["m", 1] : step >= 0.01 ? ["cm", 100] : ["mm", 1000]; }
    function fmtNum(v, step) {
      var s = String(Number((v * unitOf(step)[1]).toPrecision(6)));
      return s.charAt(0) === "-" ? "\\u2212" + s.slice(1) : s;
    }
    function fmtLen(v, step) { return fmtNum(v, step) + " " + unitOf(step)[0]; }

    // The object, measured in its own entity's space: its bounding radius.
    var mv = new T.Vector3(), mm = new T.Matrix4(), minv = new T.Matrix4();
    function measure(obj, k) {
      obj.updateWorldMatrix(true, true);
      minv.copy(obj.matrixWorld).invert();
      var r2 = 0, count = 0, instanced = false;
      obj.traverse(function (o) {
        var g = o.geometry;
        if (!g || !(o.isMesh || o.isLine || o.isPoints)) return;
        if (o.isInstancedMesh || g.isInstancedBufferGeometry) { instanced = true; return; }
        var pos = g.attributes && g.attributes.position;
        if (!pos || !(pos.count > 0)) return;
        var stride = pos.count > 400000 ? Math.ceil(pos.count / 400000) : 1;
        mm.multiplyMatrices(minv, o.matrixWorld);
        for (var i = 0; i < pos.count; i += stride) {
          mv.fromBufferAttribute(pos, i).applyMatrix4(mm);
          if (!isFinite(mv.x) || !isFinite(mv.y) || !isFinite(mv.z)) continue;
          var d = mv.lengthSq();
          if (d > r2) r2 = d;
          count++;
        }
      });
      return !count || instanced ? 0.8 * k : Math.sqrt(r2);
    }

    // The object stands UPRIGHT while a backdrop is drawn, so its axes are
    // the grid's (uprightTilt's twin). Its resting tilt rides the entity as
    // data-fs-tilt — baked into the document, rewritten by fs:geometry —
    // and comes back with "none"; absent or malformed, it is no tilt.
    function shownTilt(tilt, mode) {
      return mode === "room" || mode === "grid" ? "${UPRIGHT_TILT}" : tilt;
    }
    function restTilt(entityEl) {
      var t = entityEl.getAttribute ? entityEl.getAttribute("data-fs-tilt") : null;
      return typeof t === "string" && /^-?\\d+(\\.\\d+)? -?\\d+(\\.\\d+)? -?\\d+(\\.\\d+)?$/.test(t) ? t : "${UPRIGHT_TILT}";
    }
    // For the bridge's fs:geometry: the tilt a newly shown shape gets now.
    window.__fsShownTilt = function (tilt) {
      var sc = document.querySelector("a-scene");
      var c = sc && sc.components && sc.components["fs-stage"];
      return shownTilt(tilt, c && c.data ? c.data.mode : "none");
    };

    function shapeSig(entityEl) {
      var obj = entityEl.object3D;
      var sig = 7, n = 0;
      obj.traverse(function (o) {
        var g = o.geometry;
        if (!g || !(o.isMesh || o.isLine || o.isPoints)) return;
        var p = g.attributes && g.attributes.position;
        sig = (sig * 31 + (g.id | 0)) | 0;
        sig = (sig * 31 + (p ? (p.count | 0) + (p.version | 0) : 0)) | 0;
        n++;
      });
      var r = obj.rotation;
      return sig + ":" + n + ":" + r.x.toFixed(5) + ":" + r.y.toFixed(5) + ":" + r.z.toFixed(5) + ":" + (window.__fsFrame || 1);
    }

    function disposeTree(o) {
      o.traverse(function (c) {
        if (c.geometry) c.geometry.dispose();
        var mats = c.material ? (Array.isArray(c.material) ? c.material : [c.material]) : [];
        for (var i = 0; i < mats.length; i++) {
          if (mats[i].map) mats[i].map.dispose();
          mats[i].dispose();
        }
      });
      while (o.children.length) o.remove(o.children[0]);
    }

    var checkerCanvas = null;
    function checkerTexture(rx, ry) {
      if (!checkerCanvas) {
        checkerCanvas = document.createElement("canvas");
        checkerCanvas.width = checkerCanvas.height = 64;
        var g = checkerCanvas.getContext("2d");
        g.fillStyle = "#f3f3f3";
        g.fillRect(0, 0, 64, 64);
        g.fillStyle = "#dedede";
        g.fillRect(0, 0, 32, 32);
        g.fillRect(32, 32, 32, 32);
      }
      var t = new T.CanvasTexture(checkerCanvas);
      t.wrapS = t.wrapT = T.RepeatWrapping;
      t.magFilter = T.NearestFilter;
      t.anisotropy = 8;
      if (T.SRGBColorSpace) t.colorSpace = T.SRGBColorSpace;
      t.repeat.set(rx, ry);
      t.needsUpdate = true;
      return t;
    }

    // The room: a cube centred on the object, seen from inside (BackSide),
    // each face its own grey. Checker squares are one grid step, aligned on
    // the origin. BoxGeometry's faces: +x, -x, +y, -y, +z, -z.
    function buildRoom(root, m) {
      var tints = [0.9, 0.9, 0.84, 1, 0.95, 0.95];
      var mats = [];
      for (var i = 0; i < 6; i++) {
        var mat = new T.MeshBasicMaterial({ map: checkerTexture(m.room / m.step, m.room / m.step), side: T.BackSide });
        mat.color.setScalar(tints[i]);
        mats.push(mat);
      }
      root.add(new T.Mesh(new T.BoxGeometry(2 * m.room, 2 * m.room, 2 * m.room), mats));
    }

    function lineSet(pts, color) {
      var g = new T.BufferGeometry();
      g.setAttribute("position", new T.Float32BufferAttribute(pts, 3));
      return new T.LineSegments(g, new T.LineBasicMaterial({ color: color }));
    }

    // A grid number: white text on a transparent canvas, tinted by its
    // material, on a quad lying flat on the grid (readable from above, from
    // the +Z side). Height in metres; width follows the text.
    function gridLabel(text, h, color) {
      var c = document.createElement("canvas");
      var g = c.getContext("2d");
      var font = "500 44px system-ui, -apple-system, Segoe UI, sans-serif";
      g.font = font;
      var w = Math.ceil((g.measureText ? g.measureText(text).width : text.length * 24) || text.length * 24) + 12;
      c.width = w;
      c.height = 56;
      g = c.getContext("2d");
      g.font = font;
      g.fillStyle = "#ffffff";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(text, w / 2, 30);
      var t = new T.CanvasTexture(c);
      t.anisotropy = 8;
      if (T.SRGBColorSpace) t.colorSpace = T.SRGBColorSpace;
      t.needsUpdate = true;
      var mat = new T.MeshBasicMaterial({ map: t, color: color, transparent: true, depthWrite: false, side: T.DoubleSide });
      var q = new T.Mesh(new T.PlaneGeometry(h * w / 56, h), mat);
      q.rotation.x = -Math.PI / 2;
      q.name = "fs-stage-label " + text;
      q.userData.width = h * w / 56;
      return q;
    }

    // The grid on y = 0: minor, major and centre lines in three strengths of
    // the background's contrast colour, and the major lines' numbers lying on
    // it beside the two centre lines.
    function buildGrid(root, m, bg) {
      var s = m.step, minor = m.minor, half = m.half;
      var lum = 0.2126 * bg.r + 0.7152 * bg.g + 0.0722 * bg.b;
      var ink = lum > 0.18 ? new T.Color(0, 0, 0) : new T.Color(1, 1, 1);
      function tone(a) { return bg.clone().lerp(ink, a); }
      var minorPts = [], majorPts = [], centrePts = [];
      var n = Math.round(half / minor);
      var per = Math.round(s / minor);
      for (var i = -n; i <= n; i++) {
        var v = i * minor;
        var arr = i === 0 ? centrePts : i % per === 0 ? majorPts : minorPts;
        arr.push(v, 0, -half, v, 0, half);
        arr.push(-half, 0, v, half, 0, v);
      }
      root.add(lineSet(minorPts, tone(0.12)));
      root.add(lineSet(majorPts, tone(0.3)));
      root.add(lineSet(centrePts, tone(0.55)));
      var h = s * 0.16, gap = h * 0.35, lift = s * 0.002, ink2 = tone(0.62);
      var steps = Math.round(half / s);
      var zero = gridLabel("0", h, ink2);
      zero.position.set(gap + zero.userData.width / 2, lift, gap + h / 2);
      root.add(zero);
      for (var k = -steps; k <= steps; k++) {
        if (k === 0) continue;
        var val = k * s;
        var text = k === 1 ? fmtLen(val, s) : fmtNum(val, s);
        // Along X: just in front of the line, centred on its own grid line.
        var lx = gridLabel(text, h, ink2);
        lx.position.set(val, lift, gap + h / 2);
        root.add(lx);
        // Along Z: just right of the line, its middle on the grid line.
        var lz = gridLabel(text, h, ink2);
        lz.position.set(gap + lz.userData.width / 2, lift, val);
        root.add(lz);
      }
    }

    function svg(tag, attrs, parent) {
      var e = document.createElementNS(SVGNS, tag);
      for (var k in attrs) e.setAttribute(k, attrs[k]);
      if (parent) parent.appendChild(e);
      return e;
    }

    // The gizmo: a faint disc, and per axis a line to a lettered dot on +
    // and a smaller hollow dot on −, stacked by depth each redraw.
    var GIZMO_C = 38, GIZMO_L = 26;
    function buildGizmo(parent) {
      var root = svg("svg", { width: "76", height: "76", viewBox: "0 0 76 76" });
      root.style.cssText = "position:absolute;left:8px;top:8px;overflow:visible;";
      svg("circle", { cx: GIZMO_C, cy: GIZMO_C, r: "35", fill: "rgba(128,128,128,0.16)" }, root);
      var parts = [];
      for (var i = 0; i < 3; i++) {
        var pos = svg("g", {}, root);
        var line = svg("line", { x1: GIZMO_C, y1: GIZMO_C, stroke: AXIS_CSS[i], "stroke-width": "2", "stroke-linecap": "round" }, pos);
        var dot = svg("circle", { r: "8", fill: AXIS_CSS[i] }, pos);
        var letter = svg("text", { "text-anchor": "middle", "dominant-baseline": "central", fill: "#ffffff", "font-size": "10", "font-weight": "700", "font-family": "system-ui, sans-serif" }, pos);
        letter.textContent = AXIS_NAMES[i];
        var neg = svg("g", {}, root);
        var ndot = svg("circle", { r: "5", fill: AXIS_CSS[i], "fill-opacity": "0.25", stroke: AXIS_CSS[i], "stroke-width": "1.2" }, neg);
        parts.push({ g: pos, line: line, dot: dot, letter: letter, depth: 0 });
        parts.push({ g: neg, dot: ndot, depth: 0 });
      }
      parent.appendChild(root);
      return { root: root, parts: parts };
    }

    var cq = new T.Quaternion(), gv = new T.Vector3();
    function drawGizmo(gz, camQInv) {
      for (var i = 0; i < 3; i++) {
        gv.set(i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0).applyQuaternion(camQInv);
        for (var sgn = 0; sgn < 2; sgn++) {
          var p = gz.parts[2 * i + sgn];
          var f = sgn === 0 ? 1 : -1;
          var x = GIZMO_C + gv.x * GIZMO_L * f, y = GIZMO_C - gv.y * GIZMO_L * f;
          p.depth = gv.z * f;
          p.dot.setAttribute("cx", x.toFixed(1));
          p.dot.setAttribute("cy", y.toFixed(1));
          if (p.line) {
            p.line.setAttribute("x2", x.toFixed(1));
            p.line.setAttribute("y2", y.toFixed(1));
            p.letter.setAttribute("x", x.toFixed(1));
            p.letter.setAttribute("y", y.toFixed(1));
          }
        }
      }
      // Farthest first, so a dot pointing at the camera covers the others.
      var order = gz.parts.slice().sort(function (a, b) { return a.depth - b.depth; });
      for (var j = 0; j < order.length; j++) gz.root.appendChild(order[j].g);
    }

    AFRAME.registerComponent("fs-stage", {
      schema: { mode: { default: "none" } },
      init: function () {
        this.world = new T.Group();
        this.world.name = "fs-stage";
        this.el.object3D.add(this.world);
        this.sig = null;
        this.bgKey = null;
        this.m = null;
        this.version = 0;
        this.drawn = -1;
        this.viewKey = new Float64Array(16);
        this.overlay = document.createElement("div");
        this.overlay.setAttribute("aria-hidden", "true");
        this.overlay.style.cssText = "position:absolute;left:0;top:0;right:0;bottom:0;pointer-events:none;overflow:hidden;z-index:5;display:none;";
        this.gizmo = buildGizmo(this.overlay);
        document.body.appendChild(this.overlay);
      },
      update: function () {
        if (!MODES[this.data.mode]) this.data.mode = "none";
        this.sig = null;
        var ent = this.entity();
        if (ent && ent.setAttribute) ent.setAttribute("rotation", shownTilt(restTilt(ent), this.data.mode));
      },
      remove: function () {
        disposeTree(this.world);
        if (this.world.parent) this.world.parent.remove(this.world);
        if (this.overlay.parentNode) this.overlay.parentNode.removeChild(this.overlay);
      },
      entity: function () {
        var e = this.entityEl;
        if (!e || !e.isConnected) e = this.entityEl = document.getElementById("preview-entity");
        return e && e.object3D ? e : null;
      },
      tick: function () {
        var mode = this.data.mode;
        var on = mode === "room" || mode === "grid";
        this.world.visible = on;
        this.overlay.style.display = on ? "" : "none";
        if (!on) return;
        var ent = this.entity();
        if (!ent) return;
        var bgAttr = this.el.getAttribute("background");
        var bgStr = bgAttr && bgAttr.color ? String(bgAttr.color) : "#808080";
        var sig = shapeSig(ent);
        var bgKey = mode + "|" + bgStr;
        if (sig === this.sig && bgKey === this.bgKey) return;
        this.sig = sig;
        this.bgKey = bgKey;
        this.rebuild(ent, mode, bgStr);
      },
      rebuild: function (ent, mode, bgStr) {
        var k = window.__fsFrame > 0 && isFinite(window.__fsFrame) ? window.__fsFrame : 1;
        var r = measure(ent.object3D, k);
        if (!(r > 1e-6) || !isFinite(r)) r = 0.8 * k;
        var step = nice(r / 2);
        var m = {
          step: step,
          minor: minorOf(step),
          half: step * 10,
          // Past the camera's home (8 frames out) and well past the object.
          room: step * Math.ceil(Math.max(12 * k, 6 * r) / step),
        };
        this.m = m;
        disposeTree(this.world);
        var bg = new T.Color();
        try { bg.set(bgStr); } catch (e) { bg.set(0x808080); }
        if (mode === "room") buildRoom(this.world, m);
        else buildGrid(this.world, m, bg);
        this.version++;
      },
      tock: function () {
        if (!this.m || !this.world.visible) return;
        var cam = this.el.camera;
        if (!cam) return;
        // The WORLD's axes, so only the view turns them: redrawn only when
        // the camera moved (a time-driven shader renders every frame with it
        // still, and the turntable's spin changes nothing here).
        var key = this.viewKey, same = this.drawn === this.version;
        var ce = cam.matrixWorld.elements;
        for (var i = 0; i < 16; i++) {
          if (key[i] !== ce[i]) { same = false; key[i] = ce[i]; }
        }
        if (same) return;
        this.drawn = this.version;
        cam.getWorldQuaternion(cq);
        drawGizmo(this.gizmo, cq.invert());
      },
    });

    // The parent's switch: a mode from the closed list.
    window.addEventListener("message", function (e) {
      if (e.source !== window.parent) return;
      var msg = e.data;
      if (!msg || msg.type !== "${STAGE_MESSAGE}" || typeof msg.mode !== "string" || !Object.prototype.hasOwnProperty.call(MODES, msg.mode)) return;
      var mode = msg.mode;
      var whenBooted = window.__fsWhenSceneBooted || function (f) { f(); };
      whenBooted(function () {
        var scene = document.querySelector("a-scene");
        if (!scene) return;
        var comp = scene.components && scene.components["fs-stage"];
        if (!comp && mode === "none") return;
        if (!comp || comp.data.mode !== mode) scene.setAttribute("fs-stage", "mode", mode);
      });
    });
  })();
<${''}/script>`;

/**
 * Render on demand, for the SANDBOXED editor preview only (owner decision
 * 2026-10-11). A-Frame drives `scene.render` from `renderer.setAnimationLoop`
 * on every display frame, and its render() draws even when nothing moved, so
 * a still shader on a still model cost a steady share of a core for nothing:
 * 12-16% of one with the editor's wires animating and about 41 points with
 * them still (M4 Max, 120 Hz; the 2026-10-11 audit).
 *
 * On `renderstart` the scene's loop is replaced by a gated one that draws when
 *  - the parent says the scene is CONTINUOUS (`fs:render-mode`: it knows about
 *    `time`, the turntable, a playing clip, a splat, the stats readout), and
 *    the stage assumes so until the first such message arrives;
 *  - or something changed in the last RENDER_DIRTY_MS (`dirty()`);
 *  - or RENDER_HEARTBEAT_MS passed since the last frame — a ~2 Hz floor,
 *    because no regex can prove a module's own JavaScript static, and a
 *    texture can finish loading at any time.
 *
 * `dirty()` fires on every message from the parent (fs:shader, fs:uniform —
 * Sound's per-frame pump included — fs:geometry, fs:image-assets and the
 * rest); on shader-applied, shader-error, model-loaded and model-error, which
 * bubble to the window (the splat runtime emits model-loaded too, so the
 * script needs no splat-only name — tslToPreviewHTML.test.ts keeps every
 * non-splat document free of the word); on the scene's rendererresize (so
 * the bridge's resize kicks too) and the window's resize; on pointer, wheel
 * and key input in the frame; and on the orbit controls' `change`. Damping
 * moves the camera only inside a tick, so `change` is what keeps the window
 * open until the camera settles. The controls object is re-read every frame,
 * because orbit-controls builds a new one on every play().
 *
 * A skipped frame still advances A-Frame's clock (`scene.timer.update()`),
 * so the frame drawn after an idle stretch hands tick components a
 * one-frame delta, not the length of the stretch: a clip started from idle
 * starts where it was, without a jump.
 *
 * Unchanged: fs:shot draws its own frame before reading the canvas, and the
 * boot watchdog reads `renderStarted`, which A-Frame sets before it emits
 * `renderstart`. The XR popup keeps A-Frame's own loop.
 */
const RENDER_PACER_SCRIPT = `<script>
  (function () {
    var continuous = true;
    var until = 0;
    function now() {
      return (window.performance && window.performance.now) ? window.performance.now() : Date.now();
    }
    function dirty() { until = now() + ${RENDER_DIRTY_MS}; }

    window.addEventListener("message", function (e) {
      if (e.source !== window.parent) return;
      var m = e.data;
      if (m && m.type === "${RENDER_MODE_MESSAGE}" && typeof m.continuous === "boolean") {
        continuous = m.continuous;
      }
      dirty();
    });
    ["shader-applied", "shader-error", "model-loaded", "model-error", "resize", "fs-fly", "fs-frame"].forEach(function (t) {
      window.addEventListener(t, dirty);
    });
    ["pointerdown", "pointerup", "pointercancel", "wheel", "keydown", "keyup"].forEach(function (t) {
      window.addEventListener(t, dirty, { capture: true, passive: true });
    });
    // A hover changes nothing on screen; a drag does.
    window.addEventListener("pointermove", function (e) { if (e && e.buttons) dirty(); }, { capture: true, passive: true });

    window.__fsWhenSceneBooted(function () {
      var scene = document.querySelector("a-scene");
      if (!scene) return;
      scene.addEventListener("rendererresize", dirty);
      var camEl = scene.querySelector("[orbit-controls]");
      var hooked = null;
      function hookOrbit() {
        var oc = camEl && camEl.components && camEl.components["orbit-controls"];
        var c = oc && oc.controls;
        if (!c || c === hooked || typeof c.addEventListener !== "function") return;
        hooked = c;
        c.addEventListener("change", dirty);
      }
      function install() {
        var r = scene.renderer;
        var render = scene.render;
        if (!r || typeof r.setAnimationLoop !== "function" || typeof render !== "function") return;
        var last = -Infinity;
        var p = r.setAnimationLoop(function (t, frame) {
          hookOrbit();
          var n = now();
          if (continuous || n < until || n - last >= ${RENDER_HEARTBEAT_MS}) {
            last = n;
            render(t, frame);
          } else if (scene.timer && typeof scene.timer.update === "function") {
            scene.timer.update();
          }
        });
        // A failed renderer init rejects A-Frame's own call too, which the
        // error overlay already reports; this copy would only repeat it.
        if (p && typeof p.catch === "function") p.catch(function () {});
      }
      if (scene.renderStarted) install();
      else scene.addEventListener("renderstart", install, { once: true });
    });
  })();
<${''}/script>`;

/** The stage → parent message that says when the shader's `time` was 0. */
export const SHADER_CLOCK_MESSAGE = 'fs:shader-clock';
/** How often the stage re-reads its clock (it posts only when the zero moved). */
export const SHADER_CLOCK_POLL_MS = 500;

/**
 * The shader-clock reporter, for the SANDBOXED editor preview only (owner,
 * 2026-11-16: "the noise node visual does not sync with the iframe"). The
 * module's `time` is three's NodeFrame clock — `time += now − lastTime` on
 * every update, i.e. wall seconds since this document's first frame — so
 * `timeOrigin + lastTime − time·1000` is ONE wall instant per document: the
 * moment `time` read 0. The stage posts it (`fs:shader-clock {zero}`) once its
 * renderer exists and again whenever it moves by a millisecond or more, which
 * a running document never does (the sum telescopes); the parent's
 * `followShaderClock` (utils/appClock.ts) makes it the zero of every editor
 * card's clock, so a noise card, a sin card and the Time hand read the
 * mesh's own `time`.
 *
 * Read-only on three: it reads `renderer._nodes.nodeFrame` (r184's name) and
 * posts nothing at all when that is missing, leaving the editor on its own
 * clock — never a guess. The render pacer does not disturb it: three's
 * Animation loop updates the NodeFrame on every display frame whether or not
 * the pacer draws, and an idle stretch is still wall time. Forgeable like
 * every stage message; the parent bounds it. The XR popup has no parent.
 */
export const SHADER_CLOCK_SCRIPT = `<script>
  (function () {
    var posted = null;
    function report() {
      var scene = document.querySelector("a-scene");
      var r = scene && scene.renderer;
      var nf = r && r._nodes && r._nodes.nodeFrame;
      var perf = window.performance;
      if (!nf || !perf || typeof perf.timeOrigin !== "number") return;
      var t = nf.time, last = nf.lastTime;
      if (typeof t !== "number" || typeof last !== "number" || !isFinite(t) || !isFinite(last)) return;
      var zero = perf.timeOrigin + last - t * 1000;
      if (!isFinite(zero) || (posted !== null && Math.abs(zero - posted) < 1)) return;
      posted = zero;
      try { window.parent.postMessage({ type: "${SHADER_CLOCK_MESSAGE}", zero: zero }, "*"); } catch (e) {}
    }
    window.__fsWhenSceneBooted(function () {
      report();
      setInterval(report, ${SHADER_CLOCK_POLL_MS});
    });
  })();
<${''}/script>`;

/**
 * Sub-mesh protocol of a sandboxed model document: what named meshes the model
 * actually put in the scene (up, `fs:model-meshes`), and which to light up
 * while the user picks (down, `fs:highlight-mesh`). Model documents only — a
 * primitive has one unnamed mesh and nothing to report — and both halves share
 * ONE traversal, which is what stops the report and the highlight from ever
 * disagreeing about which nodes are "the meshes". The parent treats everything
 * posted from here as forgeable, so nothing is a security boundary; the caps
 * only keep a pathological model from posting a payload that hurts the parent.
 *
 *  - Over-length names are reported EMPTY, never truncated. The parent drops an
 *    unusable name, so the mesh is honestly not offered; a truncated one would
 *    be offered, targeted and emitted, then match nothing at runtime (the
 *    loader dispatches on the raw `node.name`) with no warning on the node.
 *  - `splat`: a Gaussian splat is ONE row that can never be a part target — no
 *    name, no material, its splat COUNT in place of a vertex count — and is
 *    never highlighted (a flat material on its instanced quad would draw every
 *    splat as an opaque 4x4 square).
 */
function meshInventoryScript(meshKey: string, splat: boolean): string {
  return `<script>
  var __fsMeshKey = ${JSON.stringify(meshKey)};
  (function () {
    var HL_CAP = 512;
    var lit = [];
    var hlMat = null;
    function ent() { return document.getElementById("preview-entity"); }
    function shaderComp() {
      var e = ent();
      return (e && e.components && e.components.shader) || null;
    }
    function meshList() {
      var out = [];
      var e = ent();
      var root = e && e.getObject3D ? e.getObject3D("mesh") : null;
      if (!root || typeof root.traverse !== "function") return out;
      root.traverse(function (n) { if (n && n.isMesh && out.length < HL_CAP) out.push(n); });
      return out;
    }
    function report() {
      var list = meshList();
      var comp = shaderComp();
      var payload = [];
      for (var i = 0; i < list.length; i++) {
        var n = list[i];${splat ? `
        if (n.isGaussianSplat) {
          payload.push({ index: i, name: "", materialName: "", vertexCount: 0, splat: true, splats: n.geometry && typeof n.geometry.instanceCount === "number" ? n.geometry.instanceCount : 0 });
          continue;
        }` : ''}
        // The AUTHORED material name. By now the shaderloader has usually
        // already stamped its own material over every mesh, so ask it for the
        // original it kept by uuid first and only then look at the mesh.
        var orig = comp && comp.originalMaterials ? comp.originalMaterials[n.uuid] : null;
        var mat = orig || n.material;
        var pos = n.geometry && n.geometry.attributes ? n.geometry.attributes.position : null;
        payload.push({
          index: i,
          name: typeof n.name === "string" && n.name.length <= 128 ? n.name : "",
          materialName: mat && typeof mat.name === "string" ? mat.name.slice(0, 64) : "",
          vertexCount: pos && typeof pos.count === "number" ? pos.count : 0
        });
      }
      try {
        window.parent.postMessage({ type: "fs:model-meshes", geometry: __fsMeshKey, meshes: payload }, "*");
      } catch (e) {}
    }
    function clearHighlight() {
      // Restore by RE-DERIVING the material from the live shader component —
      // never by writing back a reference stashed before the swap. The
      // loader disposes the outgoing material BEFORE assigning the new one,
      // so a stash taken across a shader re-apply would restore a disposed
      // material, and a restore landing after the apply would overwrite the
      // material that apply just installed.
      //
      // Per-mesh FIRST (loader 0.6 records what each mesh actually got): a
      // mesh wearing a per-part material must come back to THAT material,
      // not to the default every other mesh wears. The default is the 0.5
      // fallback, and the authored material covers a part-only module,
      // where unmatched meshes never had a shader material at all.
      var comp = shaderComp();
      for (var i = 0; i < lit.length; i++) {
        var n = lit[i];
        var next = (comp && comp._appliedMaterials ? comp._appliedMaterials[n.uuid] : null) ||
          (comp && comp._shaderMaterial) ||
          (comp && comp.originalMaterials ? comp.originalMaterials[n.uuid] : null);
        if (next) n.material = next;
      }
      lit = [];
    }
    // \`target\` is one mesh name or a LIST of them (an import-built index
    // section shades every mesh of a glTF material; hovering its chip lights
    // them all). Only non-empty strings count, at most 256.
    function highlight(target) {
      clearHighlight();
      var wanted = {};
      var any = false;
      var raw = Array.isArray(target) ? target : [target];
      for (var k = 0; k < raw.length && k < 256; k++) {
        if (typeof raw[k] === "string" && raw[k]) { wanted[raw[k]] = true; any = true; }
      }
      if (!any) return;
      // One shared flat material for every match, minted once: a highlight is
      // transient and must not add a pipeline per hovered row.
      if (!hlMat && window.THREE) {
        hlMat = new window.THREE.MeshBasicMaterial({ color: 0xffc400 });
        // Flagged so the loader can never record it as a mesh's "original".
        hlMat.userData.__fsHighlight = true;
      }
      if (!hlMat) return;
      var list = meshList();
      for (var i = 0; i < list.length; i++) {${splat ? `
        if (list[i].isGaussianSplat) continue;` : ''}
        if (Object.prototype.hasOwnProperty.call(wanted, list[i].name)) { list[i].material = hlMat; lit.push(list[i]); }
      }
    }
    window.addEventListener("message", function (e) {
      if (e.source !== window.parent) return;
      var msg = e.data;
      if (!msg || msg.type !== "fs:highlight-mesh") return;
      highlight(Array.isArray(msg.names) && msg.names.length ? msg.names : msg.name);
    });
    window.__fsWhenSceneBooted(function () {
      var e = ent();
      if (!e) return;
      // Deferred one tick so the report is taken AFTER fit-bounds has baked
      // the geometry and the loader has stored the authored materials —
      // both listen for model-loaded and both were registered before this.
      e.addEventListener("model-loaded", function () { setTimeout(report, 0); });
      // A model that finished loading before this listener existed still
      // gets reported: without this a fast local blob: URL can beat the
      // registration and the picker would stay empty until the next edit.
      if (e.getObject3D && e.getObject3D("mesh")) setTimeout(report, 0);
    });
  })();
<\/script>`;
}

/**
 * Immersive entry of the XR popup. The VR button's promise is "press it and
 * you're in VR": requestSession needs transient user activation, and whether
 * the opening click's activation carries into a window.open + document.write
 * document is browser-dependent (NOT verified on a headset here). So entry is
 * attempted automatically, with a real in-document button as the fallback — a
 * gesture inside this document is what Quest Browser reliably accepts (the
 * reason ShaderCarousel's bench-inout keeps its start gate inside the iframe).
 * The button stays visible until a session actually starts, so a
 * never-resolving enterVR() can't strand the user with no way in.
 */
const VR_GATE_SCRIPT = `<script>
  __fsWhenSceneBooted(function () {
    var scene = document.querySelector("a-scene");
    var gate = document.getElementById("vr-gate");
    if (!scene || !gate) return;
    // One button, two meanings — whichever "as immersive as this
    // device gets" means here: a headset enters an immersive session,
    // a desktop goes fullscreen. Resolved once from real capability
    // rather than a UA sniff, and the label always says which it is.
    var supportsVR = false;
    function isFullscreen() { return !!(document.fullscreenElement || document.webkitFullscreenElement); }
    function refresh() { gate.textContent = supportsVR ? "Enter VR" : (isFullscreen() ? "Exit fullscreen" : "Fullscreen"); }
    function enter() { try { return scene.enterVR(); } catch (e) { return null; } }
    function toggleFullscreen() {
      try {
        if (isFullscreen()) {
          var exit = document.exitFullscreen || document.webkitExitFullscreen;
          if (exit) exit.call(document);
        } else {
          var el = document.documentElement;
          var req = el.requestFullscreen || el.webkitRequestFullscreen;
          if (req) req.call(el);
        }
      } catch (e) { /* denied (no activation / policy) — label is unchanged */ }
    }
    scene.addEventListener("enter-vr", function () { gate.hidden = true; });
    scene.addEventListener("exit-vr", function () { gate.hidden = false; refresh(); });
    document.addEventListener("fullscreenchange", refresh);
    document.addEventListener("webkitfullscreenchange", refresh);
    gate.addEventListener("click", function () { if (supportsVR) enter(); else toggleFullscreen(); });
    // Only ever call enterVR when a REAL immersive-vr session is
    // available. With no headset A-Frame falls into its magic-window
    // fallback, which hides the entry affordances and leaves the page
    // in a pseudo-VR state the user cannot get out of — worse than
    // simply staying flat. Where that check fails the button stays,
    // as the fullscreen toggle.
    function autoEnter() {
      var xr = navigator.xr;
      gate.hidden = false;
      if (!xr || typeof xr.isSessionSupported !== "function") { refresh(); return; }
      xr.isSessionSupported("immersive-vr").then(function (ok) {
        supportsVR = !!ok;
        refresh();
        if (!ok) return;
        var p = enter();
        // Rejected = no transient activation carried into this
        // document; the button is showing, which is the way in.
        if (p && typeof p.catch === "function") p.catch(function () {});
      }).catch(function () { supportsVR = false; refresh(); });
    }
    refresh();
    if (scene.hasLoaded) autoEnter();
    else scene.addEventListener("loaded", autoEnter, { once: true });
  });
<\/script>`;

/** Sets the shader attribute once the scene (and thus the entity) exists. */
const SHADER_ATTACH_SCRIPT = `<script>
  __fsWhenSceneBooted(function () {
    try {
      document.getElementById("preview-entity").setAttribute("shader", "src: " + window.__shaderUrl);
    } catch (e) {
      console.error("[FastShaders Preview]", e);
      var errEl = document.getElementById("error");
      if (errEl) errEl.textContent = String(e);
    }
  });
<\/script>`;

export function tslToPreviewHTML(
  tslCode: string,
  options: PreviewOptions = {},
): string {
  const {
    animate = false,
    materialSettings,
    bgColor = '#808080',
    lighting = 'studio',
    subdivision = 64,
    initialCameraPosition = null,
    initialCameraTarget = null,
    initialRotation = null,
    initialFly = null,
    xr = false,
    forceWebGL2 = false,
    marchWindow = 1,
    title,
  } = options;
  const customModel = options.customModel ?? null;
  // A 'custom' geometry without its mesh descriptor can't render — degrade to
  // a sphere rather than emitting a modelless document (defensive; the
  // ShaderPreview UI gates the 'custom' option on a loaded mesh).
  const requestedGeometry = options.geometry ?? 'sphere';
  const geometry: GeometryType =
    requestedGeometry === 'custom' && !customModel ? 'sphere' : requestedGeometry;

  // The preview and the .js export share buildShaderModule, so both emit
  // byte-identical shader logic (only the export's usage header differs).
  // `options.shaderModule` lets the editor preview hand back the exact string
  // its hot channel will post — see the option's own comment.
  const shaderModule = options.shaderModule
    ?? buildPreviewShaderModule(tslCode, materialSettings, options.materialPartsMirror);
  const isModel = isModelGeometry(geometry);
  const isTeapot = isTeapotGeometry(geometry);
  const isCustom = geometry === 'custom';
  // The dropped mesh's feed key: ties every model message to the document
  // built for exactly this mesh instance (see PreviewOptions.customModel.id).
  const customKey = isCustom && customModel ? `custom:${customModel.id}` : null;
  // Dropped OBJs get the full normals/UV regen (OBJLoader output is
  // non-indexed, like the built-ins); GLB/glTF keep their authored data.
  const customRegen = customModel?.kind === 'obj';
  // A Gaussian-splat document: the dropped model is a splat scene, rendered by
  // the `splat-model` component of the splat runtime (fs-splat-0.1.js), which
  // ONLY such a document loads. Everything splat-specific below hangs off this
  // one value, so every other document stays byte-identical.
  const splatKind: SplatKind | null =
    isCustom && customModel && isSplatKind(customModel.kind) ? customModel.kind : null;
  const { iife, shaderloader, orbitControls, splatRuntime } = getScriptUrls();

  // Primitive welding lives in loader 0.8 (`mergeVertices: false` opts out):
  // docs/dev/preview-and-runtime.md, the weld bullet.

  // Plane spins on its Z axis (in-plane, like a record), since the flat face
  // is already pointed at the camera. Everything else spins on Y like a turntable.
  //
  // The spin lives on a *parent* entity wrapping the shaded entity (see scene
  // markup below). The parent has no tilt of its own, so its local Y/Z is the
  // world Y/Z, and the animation cleanly tweens 0→360 with no end-of-loop snap.
  // If we instead applied this animation to the same entity that holds the
  // static tilt (e.g. `45 45 0`), A-Frame would interpolate componentwise from
  // the current value (`45 45 0`) to `to: 0 360 0` — flattening the X tilt
  // over the loop and only spinning Y by 315° before snapping back. That snap
  // is what produced the visible jump on every full rotation.
  // Build animation from/to, incorporating saved rotation so the spin
  // continues from where it left off across iframe rebuilds.
  const rawRot = initialRotation ?? { x: 0, y: 0, z: 0 };
  // Normalize to [0, 360) so values don't grow unboundedly across rebuilds
  const mod360 = (v: number) => ((v % 360) + 360) % 360;
  const savedRot = { x: mod360(rawRot.x), y: mod360(rawRot.y), z: mod360(rawRot.z) };
  const isPlane = geometry === 'plane';
  const animFrom = `${savedRot.x} ${savedRot.y} ${savedRot.z}`;
  const animTo = isPlane
    ? `${savedRot.x} ${savedRot.y} ${savedRot.z + 360}`
    : `${savedRot.x} ${savedRot.y + 360} ${savedRot.z}`;
  const spinAttr = animate
    ? ` animation="property: rotation; from: ${animFrom}; to: ${animTo}; loop: true; dur: 12000; easing: linear"`
    : (initialRotation ? ` rotation="${animFrom}"` : '');

  // Plane is meant to be viewed flat-on, so leave it un-rotated (it already
  // faces +Z, which is where the camera sits). OBJ models are normalized and
  // recentered on load, so we tilt them like the other primitives. The bunny
  // is shown upright (no tilt) since its silhouette reads better head-on.
  // Source-of-truth values live in GEOMETRY_ROTATIONS so the hot-update path
  // (postMessage fs:geometry) sets the same tilt without drifting.
  const rotationAttr = GEOMETRY_ROTATIONS[geometry] ?? '45 45 0';
  // A drawn backdrop stands the object upright (STAGE_SCRIPT): the entity
  // shows `0 0 0` and keeps its resting tilt as `data-fs-tilt` for `none` to
  // restore. Absent (the XR popup, or a shape with no tilt), the resting tilt
  // is `0 0 0` — so those entity lines are what they always were.
  const stage: PreviewStage = !xr && isPreviewStage(options.stage) ? options.stage : 'none';
  const shownTilt = uprightTilt(rotationAttr, stage);
  const tiltDataAttr = !xr && rotationAttr !== UPRIGHT_TILT ? ` data-fs-tilt="${rotationAttr}"` : '';

  // Build the per-geometry entity attribute(s).
  // - Primitives: A-Frame `geometry` component with subdivision baked in.
  // - OBJ models: A-Frame `obj-model` component pointing at public/models/*,
  //   plus a custom `fit-bounds` component (registered below) that recenters
  //   and rescales the loaded mesh into a unit-ish bounding box so the camera
  //   framing matches the primitives. A DROPPED model (custom, not a splat)
  //   is only recentred — `keepScale: true` keeps its own size, so the shader
  //   reads the units it was made in — and the camera scales with it instead
  //   (the frame, in FIT_BOUNDS_SCRIPT and the bridge).
  let entityAttrs: string;
  if (isTeapot) {
    // The runtime teapot: tessellated in-document by teapot-mesh at the
    // slider's resolution. fit-bounds only BAKES here (regen: false) — the
    // mesh already carries analytic normals and the atlas texture coordinates
    // and already sits in the preview frame, so the weld+regen path has
    // nothing to add and the spherical projection would only overwrite the
    // atlas. No obj-model, no fs:obj-model feed, no mesh inventory: it is not
    // a model file, and there is nothing a CORS request could fail on.
    entityAttrs = `teapot-mesh="${buildTeapotAttr(subdivision)}" fit-bounds="size: 1.6; regen: false"`;
  } else if (isModel) {
    // regen is ALWAYS explicit — podest.html registers a fit-bounds twin whose
    // schema default is the opposite (false), so relying on either default
    // would flip behavior in a future copy-paste between the two.
    // A splat stays in splat-model's own 1.6 frame (fit-bounds returns early
    // on it, and the vendored runtime normalises the source arrays itself).
    const keepScale = isCustom && !splatKind;
    const fitBoundsAttr = `fit-bounds="size: 1.6; regen: ${!isCustom || customRegen ? 'true' : 'false'}${keepScale ? '; keepScale: true' : ''}"`;
    // Attached to every MODEL geometry, not just the dropped-GLB case: the
    // component reports "no clips" for an OBJ and costs nothing there, and
    // gating it on the file extension would leave a dropped `.gltf` that
    // happens to be named `.glb` (or vice versa) silently un-animated. It
    // carries no values — the schema defaults (playing, not in place) are what
    // the XR popup wants, and the editor's parent corrects them with one
    // `fs:anim-set` the moment the model reports in.
    const animAttr = 'gltf-anim';
    if (splatKind) {
      // A splat scene: the `splat-model` component parses and normalises it
      // (to the same 1.6 box fit-bounds bakes a mesh into), and fit-bounds —
      // regen off, like every non-OBJ model — returns early on the
      // GaussianSplat it then sees. No gltf-anim (a splat has no clips) and no
      // decoder configuration (no glTF loader is involved).
      //   - XR popup: same-origin, so the attribute carries the parent-minted
      //     blob URL directly.
      //   - Sandbox: the feed below sets the attribute with a blob URL it mints
      //     from the bytes the parent posts (fs:obj-model).
      entityAttrs = xr
        ? `splat-model="src: url(${customModel?.url ?? ''}); kind: ${splatKind}; size: ${SPLAT_MODEL_SIZE}" ${fitBoundsAttr}`
        : fitBoundsAttr;
    } else if (xr) {
      // Top-level XR page: same-origin, CORS never applies — load directly.
      // Custom meshes use the parent-minted blob URL (same-origin here too).
      const url = isCustom
        ? customModel?.url ?? ''
        : getBunnyModelUrl();
      const modelAttr = isCustom && customModel?.kind !== 'obj'
        ? `gltf-model="url(${url})"`
        : `obj-model="obj: url(${url})"`;
      entityAttrs = `${modelAttr} ${fitBoundsAttr} ${animAttr}`;
    } else {
      // Sandboxed preview: the iframe's opaque origin makes a model fetch a
      // CORS request, and generic hosts don't answer it (gh-pages sends
      // ACAO:*, most others don't — deploy-only teapot/bunny breakage). No
      // network obj-model here: the PARENT supplies the model (built-ins are
      // fetched same-origin, dropped meshes come from memory) and posts it in
      // via fs:obj-model; the feed script below applies it as a blob: URL.
      // Until it arrives the entity has no mesh and the scene shows the bg
      // color, exactly like the old still-downloading state.
      entityAttrs = `${fitBoundsAttr} ${animAttr}`;
    }
  } else {
    const geoAttr = buildGeoAttr(geometry as 'sphere' | 'cube' | 'plane' | 'marchSphere', subdivision, marchWindow);
    entityAttrs = `geometry="${geoAttr}"`;
  }

  const lines: string[] = [];

  lines.push('<!DOCTYPE html>');
  lines.push('<html lang="en">');
  lines.push('<head>');
  lines.push('  <meta charset="UTF-8">');
  // The document's own policy, before anything that could fetch: SANDBOX_CSP
  // for the sandboxed pane, XR_CSP for the top-level VR popup.
  lines.push(`  ${cspMetaTag(xr ? XR_CSP : SANDBOX_CSP)}`);
  // XR mode no longer hides navigator.gpu here: the scene tag below carries
  // `renderer="backend: webgl"` (the bundle's aframe#5847 carry — see
  // aframeBackendProperty.test.ts), which maps onto WebGPURenderer's
  // forceWebGL before the renderer is constructed. Same backend, declaratively.
  if (title) {
    lines.push(`  <title>${escapeHtml(title)}</title>`);
  }
  // Error overlay hooks early — they must be installed before the bundles
  // load and before any shader code runs. See ERROR_OVERLAY_SCRIPT.
  lines.push(ERROR_OVERLAY_SCRIPT);
  if (!xr) {
    // Neutralize WebXR BEFORE A-Frame loads. The editor preview is a desktop
    // render that never enters XR, but A-Frame 1.8.0 initializes its WebXR path
    // whenever `navigator.xr` is present — and on the Three.js r184 WebGPU backend
    // that init can throw "Cannot read properties of undefined (reading 'id')" and
    // abort the render, especially when a browser extension (e.g. the Immersive
    // Web Emulator) injects/overrides `navigator.xr`. Hiding it keeps A-Frame on
    // the plain desktop renderer. (The XR popup skips this — there navigator.xr
    // must stay visible, and the WebGL2 fallback avoids the broken init path.)
    lines.push(`  <script>try{Object.defineProperty(navigator,"xr",{value:undefined,configurable:true});}catch(e){}<${''}/script>`);
    lines.push(DRAG_FORWARD_SCRIPT);
  }
  // The onerror attributes route through __fsShowStickyError (never a direct
  // getElementById — these fire while <head> is still parsing, before the
  // #error div exists, so a direct lookup would null-deref). Sticky: a load
  // failure stays visible even if a shader later applies successfully.
  lines.push(`  <script src="${iife}" onerror="__fsShowStickyError('Failed to load A-Frame bundle')"><${''}/script>`);
  // The Gaussian-splat runtime: one IIFE that reads the bundle's THREE global
  // (so it must come AFTER it) and registers `splat-model` on AFRAME before the
  // scene is injected. Only a splat document loads it — every other document
  // is byte-identical, and the study host (which refuses splats) never serves it.
  if (splatKind) {
    lines.push(`  <script src="${splatRuntime}" onerror="__fsShowStickyError('Failed to load the Gaussian splat runtime')"><${''}/script>`);
  }
  lines.push(`  <script src="${shaderloader}" onerror="__fsShowStickyError('Failed to load shaderloader')"><${''}/script>`);
  // Mesh decoders (loader 0.8's FastShaders.decoders), configured before any
  // gltf-model initialises. Model documents only: a primitive, the teapot and
  // the march window never load a glTF, so they stay byte-identical — and
  // neither does a splat document, which loads no glTF either.
  if (isModel && !splatKind) {
    lines.push(`  <script>${xr ? xrDecoderConfig() : SANDBOX_DECODER_CONFIG}<${''}/script>`);
  }
  lines.push(`  <script src="${orbitControls}" onerror="__fsShowStickyError('Failed to load orbit controls')"><${''}/script>`);
  lines.push(urlModifierScript(xr));
  lines.push('  <style>');
  // Body background matches the scene bg so the gap between document load
  // and the first WebGPU paint shows the chosen color, not a white flash.
  lines.push(`    html, body { margin: 0; padding: 0; overflow: hidden; width: 100%; height: 100%; background: ${bgColor}; }`);
  lines.push('    #error { position: absolute; top: 8px; left: 8px; right: 8px; color: #ff6b6b; font: 12px/1.4 monospace; white-space: pre-wrap; z-index: 10; pointer-events: none; }');
  if (xr) {
    // Bottom-center, not dead-center: it overlays a live canvas the user can
    // still orbit, so it must not sit on the previewed object.
    lines.push('    #vr-gate { position: absolute; left: 50%; bottom: 24px; transform: translateX(-50%); z-index: 11; padding: 14px 30px; font: 600 17px/1 system-ui, sans-serif; color: #fff; background: rgba(0,0,0,0.72); border: 1px solid rgba(255,255,255,0.35); cursor: pointer; }');
    lines.push('    #vr-gate[hidden] { display: none; }');
  }
  lines.push('  </style>');
  lines.push('</head>');
  lines.push('<body>');
  lines.push('<div id="error"></div>');
  if (xr) {
    // Starts HIDDEN so it can't flash the wrong label before capability is
    // known; the auto-entry script reveals it and sets the text to "Enter VR"
    // or "Fullscreen" depending on what this device can actually do.
    lines.push('<button id="vr-gate" type="button" hidden>Enter VR</button>');
  }
  lines.push('');

  // The image-asset resolver (engine/previewAssetFeed.ts): sandboxed documents
  // only. The boot list goes FIRST, because the resolver seeds from it at
  // parse time; the resolver goes BEFORE the module blob below, which it
  // resolves. Same `<` escape as the module line: this JSON is inlined into a
  // real <script>, and a key or a payload is file-supplied.
  if (!xr) {
    if (options.imageAssets && options.imageAssets.length > 0) {
      lines.push(`  <script>window.__fsBootAssets = ${JSON.stringify(options.imageAssets).replace(/</g, '\\u003C')};<${''}/script>`);
    }
    lines.push(PREVIEW_ASSET_RESOLVER_SCRIPT);
    lines.push('');
  }

  // Create shader blob URL before the scene is parsed
  lines.push('<script>');
  // The module is inlined into a real `<script>` element, and the HTML
  // tokenizer ends that element at the first `</script` in the RAW TEXT — being
  // inside a JS string literal is invisible to it. So every `<` becomes the
  // `<` escape, which JS decodes back to `<`: the blob the module is built
  // from is byte-identical, and the HTML source contains no tag-open at all.
  //
  // This is the SINK half of the defence (`moduleStringLiteral`, in
  // engine/partKeyLiteral.ts, is the source half). It is written here as well
  // as there because it covers every string that can reach this line — mesh
  // names, an `unknown` node's raw expression, an image asset's file name —
  // rather than the one that is known to be attacker-chosen today. Without it,
  // a hostile `.fastshader` could close this script early and run markup in the
  // XR popup, which unlike the sandboxed preview is a top-level document at the
  // app's REAL origin.
  lines.push(`  var __shaderCode = ${JSON.stringify(shaderModule).replace(/</g, '\\u003C')};`);
  // `__shaderCode` stays the UNRESOLVED module (the hot-swap receiver's
  // idempotency seed, which the parent compares byte for byte); only the blob
  // gets the placeholders resolved to this document's blob: URLs. The xr
  // document has no resolver and runs the inlined text exactly as before —
  // S3 changes the sandboxed documents only.
  lines.push(xr
    ? '  var __shaderBlob = new Blob([__shaderCode], { type: "text/javascript" });'
    : '  var __shaderBlob = new Blob([window.__fsResolveAssets ? window.__fsResolveAssets(__shaderCode) : __shaderCode], { type: "text/javascript" });');
  lines.push('  window.__shaderUrl = URL.createObjectURL(__shaderBlob);');
  lines.push(`<${''}/script>`);
  lines.push('');

  // Registered unconditionally so a primitive can hot-swap into any model or
  // the teapot; attached only via entityAttrs / __applyGeometry.
  lines.push(FIT_BOUNDS_SCRIPT);
  lines.push('');

  // The backdrop (STAGE_SCRIPT): sandboxed documents only, registered before
  // the scene is injected so a document built in a drawn mode can name it on
  // the <a-scene>.
  if (!xr) {
    lines.push(STAGE_SCRIPT);
    lines.push('');
  }

  // The runtime Utah teapot (teapot-mesh). Both scripts stay unconditional, the
  // hot-swap contract; sizes and rationale: docs/dev/preview-and-runtime.md,
  // the teapot bullet.
  lines.push(TEAPOT_SCRIPT);
  lines.push('');

  // Register the glTF animation mixer. Only attached (via entityAttrs) to model
  // geometries, so primitives never see it. A-Frame core ships no
  // animation-mixer, which is why an animated GLB used to load as a static
  // mesh — see GLTF_ANIM_SCRIPT. A splat scene has no clips and no gltf-anim.
  if (isModel && !splatKind) {
    lines.push(GLTF_ANIM_SCRIPT);
    lines.push('');
  }

  // Register the in-headset stats panel. Attached via the <a-scene> attribute
  // below, so it only exists on the XR popup. The editor's preview gets the
  // reporting half instead (fs-stats) — same measurement, but the parent draws
  // the readout, so the popup's canvas panel would be redundant chrome there
  // and the editor's postMessage would have nobody to post to in the popup.
  if (xr) {
    lines.push(XR_STATS_SCRIPT);
    lines.push('');
  } else {
    lines.push(STATS_REPORT_SCRIPT);
    lines.push(EVAL_BRIDGE_SCRIPT);
    lines.push(BAKE_SCRIPT);
    lines.push('');
  }

  // The scene markup, injected by sceneBootScript once the backend is decided.
  const sceneLines: string[] = [];
  // vr-mode-ui only in xr mode: A-Frame then renders its own Enter-VR button,
  // which is the immersive entry point for the popup page.
  // fs-xr-stats draws the in-headset frame-time/FPS panel (xr only); fs-stats
  // is its editor-side counterpart, which measures the same way but posts to
  // the parent instead of drawing. Both are inert until switched on, so the
  // attribute costs a component init and nothing else.
  // In xr mode the backend is forced DECLARATIVELY: renderer="backend: webgl"
  // maps onto WebGPURenderer's forceWebGL via the bundle's aframe#5847 carry,
  // so the popup needs neither the gpu-hiding script nor the pre-flight below.
  //
  // The non-xr scene carries a CEILING on the backing store instead. A-Frame
  // calls setPixelRatio(window.devicePixelRatio) unconditionally and its own
  // maxCanvasWidth/Height default to -1, so the preview rendered at whatever
  // the panel asks for — 4x the fragments of a 1x canvas on any Retina/HiDPI
  // machine (the Tauri desktop build included), and ~15 Mpix per frame when a
  // 5K display goes fullscreen, for exactly the expensive fragment shaders
  // this app exists to author. The number is a SAFETY VALVE, not a quality
  // policy: A-Frame's clamp is expressed in DEVICE pixels (see iO() in the
  // bundle) and shrinks only the backing store — `setSize(w, h, false)` leaves
  // the CSS size alone, so the picture softens rather than the layout moving.
  // At 4K it never engages on a docked pane, and on a Retina laptop's
  // fullscreen it costs a few percent; it bites only on the panels where the
  // uncapped cost was pathological. Deliberately not the tighter cap an
  // audit suggested (1600, or an effective DPR of 1.5): that trades away
  // sharpness in the pane the user is judging their shader in, which is a
  // product decision rather than a bug fix.
  //
  // Only the keys spelled here are read — setupRenderer guards every other
  // renderer option on its own presence in the parsed attribute — so this
  // changes nothing else about the renderer, and in particular does not spell
  // `backend:`, which is the only token the aframe#5847 patch acts on.
  // The xr scene is deliberately excluded: A-Frame skips the clamp in VR mode
  // anyway, and a headset's framebuffer is the XR session's to size.
  //
  // On a SOFTWARE renderer the sandboxed boot swaps this attribute for
  // SANDBOX_SOFTWARE_RENDERER_ATTR (MSAA off) before it injects the scene.
  const rendererAttr = xr
    ? ' renderer="backend: webgl"'
    : ` ${SANDBOX_RENDERER_ATTR}`;
  // `light="defaultLightsEnabled: false"`: A-Frame's light system adds an
  // ambient and a directional light to a scene that has NO light once it
  // loads, as `<a-entity light>` elements the hot-update's `a-light` sweep
  // never removes — so a document booted on an EMPTY rig ('none', 'env') was
  // lit anyway, while switching to one live was not. Inert for every other
  // rig: the system adds its defaults only when there is no light.
  // A drawn backdrop names its component here; `none` (the default) adds
  // nothing, so such a document's scene line is what it always was.
  const stageAttr = stage === 'none' ? '' : ` fs-stage="mode: ${stage}"`;
  sceneLines.push(`<a-scene${rendererAttr} vr-mode-ui="enabled: ${xr ? 'true' : 'false'}"${xr ? ' fs-xr-stats' : ' fs-stats'}${stageAttr} loading-screen="enabled: false" light="defaultLightsEnabled: false" background="color: ${bgColor}">`);
  sceneLines.push('  <a-entity camera="fov: 20; active: true" look-controls="enabled: false" orbit-controls="target: 0 0 0; minDistance: 2; maxDistance: 80; initialPosition: 0 0 8; rotateSpeed: 0.5"></a-entity>');
  // Parent holds the spin (so it tweens cleanly 0→360 on world Y/Z), child
  // holds the static tilt and the shader/geometry. The id stays on the child
  // because that's where the shader component lives (the bridge looks it up
  // by id), and `fit-bounds` needs the OBJ entity for `model-loaded`.
  sceneLines.push(`  <a-entity id="spin-parent"${spinAttr}>`);
  // NO `material` on a splat entity. A-Frame's material component, finding no
  // mesh at init, arms a one-shot `object3dset` listener that assigns its
  // MeshStandardMaterial to the FIRST mesh set — which for a splat is the
  // GaussianSplat itself, so the addon's own NodeMaterial is replaced and every
  // splat draws as a flat grey 4x4 quad (measured in Chrome, both backends).
  // A glTF/OBJ root is a Group, where that assignment is inert.
  const materialAttr = splatKind ? '' : ' material="color: #808080"';
  sceneLines.push(`    <a-entity id="preview-entity" ${entityAttrs}${materialAttr} position="0 0 0" rotation="${shownTilt}"${tiltDataAttr}></a-entity>`);
  sceneLines.push('  </a-entity>');

  // Emit the light rig from LIGHT_PRESETS so the initial HTML and the
  // postMessage hot-update path read the same source of truth.
  for (const light of LIGHT_PRESETS[lighting] ?? LIGHT_PRESETS.studio) {
    const attrs = [
      `type="${light.type}"`,
      `color="${light.color}"`,
      light.position ? `position="${light.position}"` : null,
      `intensity="${light.intensity}"`,
    ].filter(Boolean).join(' ');
    sceneLines.push(`  <a-light ${attrs}></a-light>`);
  }

  sceneLines.push('</a-scene>');

  lines.push(sceneBootScript(sceneLines.join('\n'), xr, forceWebGL2));
  lines.push('');

  // Render on demand (sandboxed only): see RENDER_PACER_SCRIPT. The XR popup
  // keeps A-Frame's own every-frame loop.
  if (!xr) {
    lines.push(RENDER_PACER_SCRIPT);
    lines.push('');
    // The editor's cards follow this document's `time` (SHADER_CLOCK_SCRIPT).
    lines.push(SHADER_CLOCK_SCRIPT);
    lines.push('');
    // Cmd/Ctrl+Z with the focus in here still undoes the graph (engine/undoKeyForward.ts).
    lines.push(UNDO_KEY_SCRIPT);
    lines.push('');
  }

  if (isModel && !xr) {
    // Model feed for the sandboxed preview. The parent supplies the model
    // (built-in OBJs are fetched same-origin — CORS never applies to it;
    // dropped meshes come from the store's bytes) and posts fs:obj-model
    // after this iframe's load event; a blob: URL is same-origin inside the
    // sandbox (and allowed by connect-src blob:), so THREE's loader can fetch
    // it. The listener registers at TOP level — the parent's post can land
    // before the async WebGPU pre-flight boots the scene, so the payload is
    // held and applied via __fsWhenSceneBooted once the entity exists.
    // Rapid geometry switching rebuilds the iframe per model, so each
    // document accepts ONLY the model key it was built for (built-ins key on
    // the geometry name, dropped meshes on their custom:<id> identity) — a
    // late-resolving feed for the previous model can never apply here.
    // Two feeds share this handshake: the MESH feed (obj / glb / gltf,
    // MESH_FEED_SCRIPT) and the SPLAT feed (splatFeedScript), which sets
    // `splat-model` instead and reports the built splat up as fs:model-splat.
    lines.push('<script>');
    lines.push(`  var __fsExpectedObj = ${JSON.stringify(customKey ?? geometry)};`);
    lines.push(`  var __fsExpectedLabel = ${JSON.stringify(isCustom ? 'custom model' : geometry)};`);
    lines.push(splatKind ? splatFeedScript(splatKind) : MESH_FEED_SCRIPT);
    lines.push(`<${''}/script>`);
    lines.push('');

    lines.push(meshInventoryScript(customKey ?? geometry, splatKind !== null));
    lines.push('');
  }

  if (xr) {
    lines.push(VR_GATE_SCRIPT);
    lines.push('');
  }

  lines.push(SHADER_ATTACH_SCRIPT);
  lines.push('');

  // Shader hot-swap receiver. Sandboxed preview only: it needs a parent to ack
  // to, and the XR popup — a top-level document nobody ever messages — could
  // only receive its own posts.
  //
  // Emitted HERE, after the boot attach above, and the order is load-bearing
  // rather than tidy. Both register through __fsWhenSceneBooted, which fires
  // its listeners in registration order; the boot attach registers at PARSE
  // time while this one registers only when a message arrives (always later,
  // since a message is an async task). So the boot url is always attached
  // before a swap replaces it. Were the order reversed, a swap arriving during
  // document load would revoke the boot url and the boot attach would then set
  // src to a dead URL — a fetch failure the loader's staleness guard would NOT
  // swallow, i.e. a red error over a shader that is perfectly fine.
  if (!xr) {
    lines.push(SHADER_HOT_SWAP_SCRIPT);
    lines.push('');
  }

  // Bridge: shader uniform overlay + camera/rotation persistence across iframe rebuilds.
  const savedCamLiteral = initialCameraPosition
    ? JSON.stringify({ x: initialCameraPosition.x, y: initialCameraPosition.y, z: initialCameraPosition.z })
    : 'null';
  // Only beside a position, and only three FINITE numbers (JSON.stringify
  // would spell a NaN or an Infinity as null, which the restore skips anyway).
  const savedTargetLiteral = initialCameraPosition && initialCameraTarget
    && Number.isFinite(initialCameraTarget.x) && Number.isFinite(initialCameraTarget.y) && Number.isFinite(initialCameraTarget.z)
    ? JSON.stringify({ x: initialCameraTarget.x, y: initialCameraTarget.y, z: initialCameraTarget.z })
    : 'null';

  // Fly mode on at boot: `{ pose, speed, fov }`, the pose re-validated here
  // (finite, inside FLY_MAX_RADIUS) and the settings clamped, so nothing but
  // numbers is ever spelled into the document.
  const flyBoot = initialFly ? { pose: flyPose(initialFly.pose), ...flySettings(initialFly.settings) } : null;
  const savedFlyLiteral = flyBoot ? JSON.stringify(flyBoot) : 'null';

  // Seed each hot-update handler's last-applied key with the value baked
  // into the initial HTML. The parent posts these same values from its
  // mount useEffects (plus a duplicate under React StrictMode), and the
  // iframe must recognise them as no-ops so the geometry attribute, the
  // <a-light> list, etc. don't get rebuilt right while the shader's
  // first applyTSLShader is still mid-fetch.
  const lights = LIGHT_PRESETS[lighting] ?? LIGHT_PRESETS.studio;
  const initialBgKey = JSON.stringify(String(bgColor));
  const initialLightingKey = JSON.stringify(JSON.stringify(lights));
  const initialPlayingKey = JSON.stringify(JSON.stringify({ p: !!animate, f: animFrom, t: animTo }));
  // Mirrors __applyGeometry's key EXACTLY (same fields, same order) — it is
  // what lets the first hot-swap message tell "already this" from "new".
  const initialGeometryKey = JSON.stringify(JSON.stringify(
    isModel
      ? {
          o: true,
          // Dropped meshes key on their custom:<id> identity — the parent
          // never hot-swaps models (any model change rebuilds the iframe),
          // so the key only needs to be unique per document.
          m: isCustom
            ? customKey
            : `obj: url(${getBunnyModelUrl()})`,
          t: null,
          g: null,
          r: rotationAttr,
        }
      : isTeapot
        ? {
            o: false,
            m: null,
            t: buildTeapotAttr(subdivision),
            g: null,
            r: rotationAttr,
          }
        : {
            o: false,
            m: null,
            t: null,
            g: buildGeoAttr(geometry as 'sphere' | 'cube' | 'plane' | 'marchSphere', subdivision, marchWindow),
            r: rotationAttr,
          },
  ));

  lines.push(
    BRIDGE_SCRIPT_TEMPLATE
      .replace('__SAVED_CAM__', savedCamLiteral)
      .replace('__SAVED_TARGET__', savedTargetLiteral)
      .replace('__SAVED_FLY__', savedFlyLiteral)
      .replace('__INITIAL_BG_KEY__', initialBgKey)
      .replace('__INITIAL_LIGHTING_KEY__', initialLightingKey)
      .replace('__INITIAL_PLAYING_KEY__', initialPlayingKey)
      .replace('__INITIAL_GEOMETRY_KEY__', initialGeometryKey),
  );
  lines.push('');

  lines.push('</body>');
  lines.push('</html>');
  lines.push('');

  return lines.join('\n');
}
