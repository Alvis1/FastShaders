/**
 * What an EMBEDDED FastShaders shows beside its canvas, as the host asks for it
 * (`superwxr:settings`, protocol 4, embed/EmbedBridge.tsx):
 *
 *   - `layout` (protocol 5): 'graph' (the canvas alone), 'both' (the TSL code
 *     pane, the full app's CodeEditor, to the right of the canvas) or 'code'
 *     (the code pane over the whole page, the canvas kept at its size but
 *     hidden under it, so a graph opened meanwhile is fitted to a real view).
 *     'graph' until the host says otherwise. The split stays MOUNTED in every
 *     layout (AppLayout.tsx): a change never remounts the canvas, whose React
 *     Flow view and selection would be lost.
 *   - `code` (protocol 4): the older word for it, true for 'both' and false
 *     for 'graph'; a `layout` given beside it wins.
 *   - `libraries`: the palette's optional categories (Textures, SDF, Presets 2:
 *     registry/optionalCategories.ts), which the full app switches from its
 *     toolbar's right-click list — a toolbar the embed does not show. The
 *     store's own switches, written to the store's own keys, so a full
 *     FastShaders tab at the host's origin sees them too.
 *
 * The pane's state is module-scoped (one page, one editor), read by AppLayout
 * through `useSyncExternalStore`. The host owns it: it is not stored here, and
 * a reload is closed until the host says otherwise. The split's ratio is this
 * browser's (`EMBED_CODE_SPLIT_KEY`).
 *
 * A LEAF (imports nothing): AppLayout reads it without the bridge chunk, and
 * its rules are unit-tested here (embedPanes.test.ts).
 */

/** What the embed shows: the canvas, the code pane, or both side by side. */
export type EmbedLayout = 'graph' | 'code' | 'both';

/** Every layout a host may ask for. */
export const EMBED_LAYOUTS: readonly EmbedLayout[] = ['graph', 'code', 'both'];

let layout: EmbedLayout = 'graph';
const listeners = new Set<() => void>();

/** The layout shown now. */
export function embedLayout(): EmbedLayout {
  return layout;
}

/** Show another layout; listeners hear only a change. */
export function setEmbedLayout(next: EmbedLayout): void {
  if (next === layout || !EMBED_LAYOUTS.includes(next)) return;
  layout = next;
  for (const listener of [...listeners]) listener();
}

/** Whether the code pane is shown (in 'both' or 'code'). */
export function embedCodeShown(): boolean {
  return layout !== 'graph';
}

/**
 * Whether the graph is out of sight under the code ('code'): its keys stand down
 * (NodeEditor's accelerators and bare canvas keys, useKeyboardNav), so nothing
 * selects, deletes or moves what nobody can see, and the shared frame loop
 * (utils/frameTicker) writes none of its surfaces. Never outside an embed.
 */
export function embedGraphHidden(): boolean {
  return layout === 'code';
}

/** Protocol 4's switch: the code pane beside the canvas ('both'), or none ('graph'). */
export function setEmbedCodeShown(on: boolean): void {
  setEmbedLayout(on ? 'both' : 'graph');
}

/** `useSyncExternalStore`'s subscribe: returns the unsubscribe. */
export function subscribeEmbedPanes(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Where the canvas/code split's ratio (the CANVAS's share) is kept, per browser. */
export const EMBED_CODE_SPLIT_KEY = 'fs:embedCodeSplit';

/** The canvas's share when nothing is stored. */
export const EMBED_CODE_SPLIT_DEFAULT = 0.6;

/** The least either side keeps, in pane px: a graph to drop nodes on, a code pane its tab bar fits in. */
export const EMBED_CANVAS_MIN_PX = 240;
export const EMBED_CODE_MIN_PX = 300;

/**
 * The stored ratio, validated: a finite number between 0.2 and 0.85 as text
 * (anything at this origin can write the key), else the default.
 */
export function embedCodeSplit(raw: string | null): number {
  if (raw === null || raw.trim() === '') return EMBED_CODE_SPLIT_DEFAULT;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0.2 && n <= 0.85 ? n : EMBED_CODE_SPLIT_DEFAULT;
}

/**
 * The split's bounds for a drag (SplitPane's `clamp`): 0.2 to 0.85, and each
 * side its least px where the span allows both; a span too narrow for both
 * gives the code pane what is left after the canvas's least.
 */
export function clampEmbedCodeSplit(ratio: number, spanPx: number): number {
  let lo = 0.2;
  let hi = 0.85;
  if (spanPx > 0) {
    lo = Math.max(lo, EMBED_CANVAS_MIN_PX / spanPx);
    hi = Math.min(hi, 1 - EMBED_CODE_MIN_PX / spanPx);
  }
  if (hi < lo) return Math.min(0.85, Math.max(0.2, lo));
  const r = Number.isFinite(ratio) ? ratio : EMBED_CODE_SPLIT_DEFAULT;
  return Math.min(hi, Math.max(lo, r));
}

/** What a `superwxr:settings` asks for, each field only when it is given and well formed. */
export interface HostSettings {
  layout?: EmbedLayout;
  code?: boolean;
  libraries: Partial<Record<string, boolean>>;
}

/**
 * A host's `superwxr:settings`, read field by field: `layout` one of
 * EMBED_LAYOUTS or nothing; `code` a boolean or nothing; `libraries` a plain object whose keys among `ids` (the optional
 * categories) with a boolean are taken, every other key ignored, so a host
 * cannot reach a key outside that list or a prototype.
 */
export function hostSettings(raw: unknown, ids: readonly string[]): HostSettings {
  const out: HostSettings = { libraries: {} };
  if (!raw || typeof raw !== 'object') return out;
  const data = raw as { layout?: unknown; code?: unknown; libraries?: unknown };
  if (typeof data.layout === 'string' && (EMBED_LAYOUTS as readonly string[]).includes(data.layout)) out.layout = data.layout as EmbedLayout;
  if (typeof data.code === 'boolean') out.code = data.code;
  const libs = data.libraries;
  if (libs && typeof libs === 'object' && !Array.isArray(libs)) {
    for (const id of ids) {
      if (!Object.prototype.hasOwnProperty.call(libs, id)) continue;
      const on = (libs as Record<string, unknown>)[id];
      if (typeof on === 'boolean') out.libraries[id] = on;
    }
  }
  return out;
}
