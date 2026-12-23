import { memo, useState, useMemo, useRef, useCallback, useEffect } from 'react';
import { CATEGORIES, listedInCategory } from '@/registry/nodeCategories';
import {
  NODE_REGISTRY,
  getEditorDefinitions,
  categoryEmptiedByHiding,
  nodeMatchRank,
  NO_MATCH,
} from '@/registry/nodeRegistry';
import { isTextureHiddenFromEditor } from '@/registry/editorVisibility';
import { hiddenOptionalCategories, visibleTabs, effectiveTab, isOptionalCategory } from '@/registry/optionalCategories';
import { getBuiltinTextureIds } from '@/registry/builtinTextureIds';
import { NodePreviewCard } from './NodePreviewCard';
import { NoteTileCard } from './NoteTileCard';
import { noteMatchesQuery } from './noteSearch';
import { PortalTileCard } from './PortalTileCard';
import { parsePortalList, portalListKey, portalSearchResults } from './portalSearch';
import { SavedGroupCard } from './SavedGroupCard';
import { TutorialCard } from '@/tutorials/TutorialCard';
import { TUTORIALS } from '@/tutorials/tutorialDefs';
import { wantedNodeType } from '@/tutorials/tutorialRun';
import { TUTORIALS_TAB, tutorialsOffered, effectiveBrowserTab, offeredLessons } from '@/tutorials/tutorialsTab';
import { isEvalMode } from '@/eval/evalArm';
import { evalTask, introShowsBudget } from '@/eval/evalTask';
import { TextureCard } from './TextureCard';
import { PresetCard } from './PresetCard';
import { setHtml5TileDrag, endHtml5TileDrag } from './tileDrag';
import { applyTileSilhouettes } from './tileSilhouette';
import { useAppStore } from '@/store/useAppStore';
import { readPersisted, usePersistedState } from '@/hooks/usePersistedState';
import { isEmbedMode } from '@/embed/embedMode';
import { beginDragChrome } from '@/utils/dragChrome';
import { SeamLens, aimSeamLens } from '@/components/Layout/SeamLens';
import { registerAssetBarDrag } from '@/components/Layout/assetBarDrag';
import { assetText, formatCategoryLabel, t } from '@/i18n';
import { fillTemplate } from '@/utils/fillTemplate';
import { foldSearchText } from '@/utils/searchFold';
import { detectPrompt } from '@/utils/promptDetect';
import { bakeQueryMatches, bakeSelectionCount, bakeSelectionIds } from '@/utils/bakeQuery';
import { useGeneratorOffer } from '@/hooks/useGeneratorOffer';
import { dragMayHoldPicture, pictureFrom } from '@/utils/pictureTransfer';
import { knownNamesWith } from './promptKnownNames';
import type { AppNode, NodeCategory, NodeDefinition } from '@/types';
import { CAT_HEX } from '@/utils/colorUtils';
import { assetCostPoints, freshNodeCost } from '@/utils/nodeCost';
import { ScrollArrow, useScrollArrows } from '@/components/Layout/ScrollArrows';
import './ContentBrowser.css';

// Exclude 'unknown' (the registry hides unknown defs, so the tab would always
// be empty). 'output' IS listed, and since 2026-09-09 it holds TWO tiles: the
// Output and the Raymarch Output, which moved here from the optional Distance
// fields family because a sink belongs with the sinks — but it is that family's
// COMPANION (registry/optionalCategories.ts), so while Distance fields is
// switched off the tab shows the Output alone and no search surfaces it. Both
// simply ADD a node — a graph may hold several outputs with exactly one ACTIVE
// (utils/sdfPartition.ts), so the old "glide to the existing one" redirect is
// gone.
// The ready-made-asset tabs (Presets, Presets 2, Textures, Noise, DataViz)
// lead; the building-block categories follow in their canonical CATEGORIES
// order. Presets holds the beginner recipes; Presets 2 — the original library,
// an optional category that is off by default — sits right after it.
const ASSET_TABS_FIRST: NodeCategory[] = ['presets', 'presets2', 'texture', 'noise', 'dataviz'];
// …and a tab whose every entry has been switched off in node-editor.html goes
// with them: hiding the last unfinished node of a category would otherwise leave
// a tab that opens to "Nothing here yet.", which is exactly the unfinished look
// the checkbox exists to remove. Textures are counted by ID (getBuiltinTextureIds,
// from the Babel-free leaf registry/builtinTextureIds.ts), never by building
// them and never by importing their library: this runs at module scope, which
// is the boot wave, and the library is loaded on demand (BuiltinLibraries below).
const allTexturesHidden = getBuiltinTextureIds().every(isTextureHiddenFromEditor);
// Every tab the BUILD allows. The user's own switches (Textures and Distance
// fields are OFF by default — registry/optionalCategories.ts, flipped from the
// toolbar's right-click list) are applied per render in `visibleCategories`
// below, NOT here: this list feeds BROWSER_TABS and the `fs:assetTab` validator,
// which usePersistedState requires to be module-scope stable, and a stored
// 'sdf' must stay a VALID value while the family is switched off so that
// switching it back on returns the user to the tab they left.
const displayCategories = [
  ...ASSET_TABS_FIRST.map((id) => CATEGORIES.find((c) => c.id === id)!),
  ...CATEGORIES.filter(
    (c) => !ASSET_TABS_FIRST.includes(c.id) && c.id !== 'unknown',
  ),
].filter((c) =>
  c.id === 'texture' ? !allTexturesHidden : !categoryEmptiedByHiding(c.id),
);

/** Pseudo-category ids: the user's saved-group library, and the Tutorials tab
 *  (src/tutorials — always on outside a study, absent in one; tutorialsTab.ts). */
type BrowserCategory = NodeCategory | 'all' | 'saved' | typeof TUTORIALS_TAB;

/**
 * The two built-in libraries, once their chunk has landed. NEVER a static
 * import: both build through codeGroupBuilder → codeToGraph → @babel/*, and the
 * one static edge this file used to hold put vendor-babel, codeToGraph and both
 * libraries on the boot wave (244 KB gzip, 204 of it Babel: fetched, parsed and
 * evaluated before the canvas was interactive) for two tabs that may never
 * open. `typeof import()` is a type and is erased.
 */
interface BuiltinLibraries {
  getBuiltinTextures: typeof import('@/registry/builtinTextures').getBuiltinTextures;
  getBuiltinPresets: typeof import('@/registry/builtinPresets').getBuiltinPresets;
  /** Splits the one preset list into the Presets tab and Presets 2 — carried
   *  with the chunk, since a static import of it would be the boot-wave edge. */
  isRecipe: typeof import('@/registry/builtinPresets').isRecipe;
}

/**
 * Does a preset/texture answer the (already folded) query? By name, id or
 * description, and by its LATVIAN name and description whichever language is
 * on: the same rule node search follows (`nodeMatchRank`), on the same fold.
 */
function assetMatches(a: { id: string; name: string; description: string }, q: string): boolean {
  return [a.name, a.id, a.description, assetText(a.name, 'lv'), assetText(a.description, 'lv')]
    .some((x) => foldSearchText(x).includes(q));
}

/** The tile strip's tint for a category (none for All), laid over the bar's
 *  own --bg-raised: by the strip itself and by its chosen tab alike. */
function stripTint(hex: string | undefined): string | undefined {
  return hex ? `${hex}1A` : undefined;
}

/** Tab style for a category button (`hex` undefined for All). */
function tabStyle(hex: string | undefined, active: boolean): React.CSSProperties {
  if (active) {
    // Owner 2026-11-26: the chosen tab and the tile strip under it are ONE
    // shape, as a browser's tab and its page: the strip's own colour, its tint
    // layered over --bg-raised exactly as the strip's is, so the two are equal
    // to the pixel; the line round it is .content-browser__cat-btn--active's.
    // (It replaced the dark chosen tab of 2026-11-10.)
    const tint = stripTint(hex);
    return { background: tint ? `linear-gradient(${tint}, ${tint}), var(--bg-raised)` : 'var(--bg-raised)' };
  }
  return hex ? { background: `${hex}15`, borderColor: `${hex}33` } : {};
}

/** Tile-zoom bounds: 0.5× keeps headers legible, 2× keeps a tile per screen. */
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 2;
/** Zoom step per classic mouse-wheel notch (multiplicative). */
const ZOOM_STEP = 1.15;
/**
 * Wheel→zoom exponent per scrolled px, tuned so one classic mouse notch
 * (~100px deltaY) equals ZOOM_STEP. Trackpad pinches and smooth Ctrl-scrolls
 * arrive as streams of SMALL-delta wheel events, so the factor must scale with
 * delta magnitude — a fixed step per event would slam the zoom to its bounds
 * in a fraction of a second.
 */
const WHEEL_ZOOM_K = Math.log(ZOOM_STEP) / 100;
/** Per-event px cap: a momentum fling shouldn't jump more than ~×1.5 at once. */
const WHEEL_PX_CAP = 300;
const clampZoom = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));

/**
 * The tile scale is pinned to the TALLEST tile: zoom is whatever makes that
 * one tile exactly fill the strip. So the bar's height is the only tile-size
 * control — drag it taller and every tile grows until the tallest touches both
 * edges; drag it shorter and they shrink together — and no tile is ever cut
 * off by the bar's own height. Before this the causality ran the other way
 * (zoom set the tiles' layout height, which set the bar's content height), so
 * the two could never both be authoritative.
 *
 * The tallest tile is MEASURED (it depends on per-node designer heights in
 * customGlyphs, so it can't be derived from a constant); these are only the
 * pre-measurement fallbacks.
 */
const TILE_BASE_FALLBACK_H = 200;
const TABS_FALLBACK_H = 25;
/** Default bar height as a multiple of the tallest tile — tiles start large. */
const BAR_DEFAULT_SCALE = 1.35;
/** Canvas kept visible above the bar — also what keeps the seam reachable. */
const BAR_CANVAS_RESERVE = 120;
/** Floor when the tabs row hasn't been measured yet (its own height). */
const BAR_MIN_H = 28;
/**
 * Embedded in a host panel (embed/embedMode.ts) the canvas shares a much shorter
 * pane, so the bar starts compact, and under its own key: a height saved by the
 * full app at this origin would leave the canvas a sliver.
 */
const EMBED_BAR_DEFAULT_H = 120;
const BAR_HEIGHT_KEY = isEmbedMode() ? 'fs:embedAssetBarHeight' : 'fs:assetBarHeight';

/** Quiet period before a typed query is applied to the strip — see the
 *  `settledSearch` state, which is where the reason lives. Long enough to sit
 *  outside a fast typist's inter-key gap, short enough that a deliberate pause
 *  still feels like live search. */
const SEARCH_DEBOUNCE_MS = 150;
/**
 * Vertical chrome that shares the strip with a tile but is NOT part of the
 * measured tile box: the strip's own padding-top (--space-1) + padding-bottom
 * (--space-2), plus the tile's top margin (--space-2). All three sit INSIDE the
 * zoomed element, so they scale with the tile and belong in the denominator.
 *
 * Leaving them out made the TALLEST tile overflow the strip by exactly this
 * much at every bar height — which is what cut the node-count caption off the
 * preset and texture tiles once their taller previews made them the tallest.
 */
const STRIP_CHROME_V = 4 + 8 + 8;

/**
 * Tile scale for a bar height, given the chrome above the strip and the tallest
 * tile.
 *
 * `chromeH` is the tabs row PLUS the bar's own top border — the window seam.
 * `h` is a BORDER-BOX height (the inline `height` the drag writes, under the
 * app-wide `box-sizing: border-box`), so the seam is inside it and has to come
 * back out; leaving it in over-claims the strip by exactly the seam width and
 * the tallest tile is then clipped by that much, because the strip is
 * `overflow-y: hidden`. That is the same defect STRIP_CHROME_V documents having
 * already caused once. It only became visible when the seam went from 2px to
 * 4px to match the SplitPane dividers — and it is 12px on coarse pointers,
 * where the tiles are smallest to begin with.
 */
const zoomForHeight = (h: number, chromeH: number, tileH: number) =>
  clampZoom((h - chromeH) / ((tileH || TILE_BASE_FALLBACK_H) + STRIP_CHROME_V));

// Module-scope (stable identity) per the readPersisted/usePersistedState
// contract. validateCollapsed + validateZoom now exist ONLY to migrate the two
// legacy keys once, on first seed.
const validateCollapsed = (raw: string | null): boolean => raw === '1';
const validateZoom = (raw: string | null): number => {
  const v = parseFloat(raw ?? '');
  return Number.isFinite(v) ? clampZoom(v) : 1;
};
/** Valid asset-tab ids: the tabs actually RENDERED plus the two pseudo-tabs. An
 *  unknown/removed id (a category renamed between releases, one whose nodes are
 *  all hidden now, a hand-edited value) falls back to 'all' rather than
 *  selecting a tab that renders empty — which is why this reads
 *  `displayCategories` and not the raw CATEGORIES table: the two lists
 *  disagreeing is exactly how a returning user boots into a blank strip. */
const BROWSER_TABS = new Set<string>([
  // 'tutorials' stays a VALID stored value through a student-arm session (the
  // tab is absent there) — derived to 'all' at render by effectiveBrowserTab, like a
  // switched-off optional category, so it comes back afterwards.
  'all', 'saved', TUTORIALS_TAB, ...displayCategories.map((c) => c.id),
]);
const validateBrowserTab = (raw: string | null): BrowserCategory =>
  raw && BROWSER_TABS.has(raw) ? (raw as BrowserCategory) : 'all';
/** The Tutorials tab exists outside a study and on every study entry; where
 *  the cost bar is hidden (`/evalp`) its cost lesson is left out.
 *  `isEvalMode` and the task are sampled once per page, so module constants
 *  are the honest shape (tutorialsTab.ts). */
const OFFER_TUTORIALS = tutorialsOffered(isEvalMode(), evalTask().arm);
const LESSONS = offeredLessons(TUTORIALS, introShowsBudget(evalTask()));

const validateBarHeight = (raw: string | null): number | null => {
  const v = parseFloat(raw ?? '');
  return Number.isFinite(v) && v > 0 ? v : null;
};

// memo(): NodeEditor re-renders on every drag/scrub frame (it subscribes to
// s.nodes), and this ~70-tile strip takes no props — without memo the whole
// palette re-rendered at pointer rate for changes it can't observe.
export const ContentBrowser = memo(function ContentBrowser() {
  // Persisted: reopening the app on the tab you left is the expected behaviour
  // for a palette you return to constantly (same treatment the bar's height,
  // canvas colour and language already get).
  const [storedCategory, setActiveCategory] = usePersistedState<BrowserCategory>(
    'fs:assetTab',
    validateBrowserTab,
  );
  // The optional categories the user has switched on (toolbar right-click).
  // One selector for the whole record: the setter replaces the object, so this
  // re-renders only when a switch flips, never on graph traffic.
  const optional = useAppStore((s) => s.optionalCategories);
  const visibleCategories = useMemo(() => visibleTabs(displayCategories, optional), [optional]);
  // DERIVED, never written back (see effectiveTab): a stored tab whose category
  // is currently switched off shows the All strip, and the stored value
  // survives so the tab comes back the moment the switch does.
  // A running lesson's `add` step steers the strip to the wanted node's
  // category — as LOCAL state, never written to `fs:assetTab`: a lesson must
  // not leave the user parked on Noise a week later. Any tab click clears it.
  const tutorialWant = useAppStore((s) => wantedNodeType(s.tutorial));
  const [tutorialTab, setTutorialTab] = useState<BrowserCategory | null>(null);
  useEffect(() => {
    if (!tutorialWant) { setTutorialTab(null); return; }
    const cat = NODE_REGISTRY.get(tutorialWant)?.category;
    if (!cat || (isOptionalCategory(cat) && !optional[cat])) return;
    setTutorialTab(cat);
  }, [tutorialWant, optional]);
  const activeCategory: BrowserCategory =
    tutorialTab ?? effectiveBrowserTab(effectiveTab(storedCategory, optional), OFFER_TUTORIALS);
  const pickTab = useCallback((tab: BrowserCategory) => {
    setTutorialTab(null);
    setActiveCategory(tab);
  }, [setActiveCategory]);
  // What the box SHOWS (updated on every keystroke, so typing never lags) and
  // what the strip is FILTERED by (`settledSearch`, adopted after
  // SEARCH_DEBOUNCE_MS of quiet). They are separate because everything derived
  // from the query is expensive: the first non-empty query builds all 24
  // presets — 24 codeToGraph parses plus 24 dagre layouts, measured at ~95 ms
  // (see filteredPresets) — re-filters and re-renders an unvirtualized strip of
  // ~77 tiles, and then re-measures every one of them (the effect below).
  // Undebounced, all of that landed inside the FIRST keystroke's own frame, so
  // the character appeared late and anything typed on top of it was swallowed —
  // which reads as the search box being broken, once per session.
  const [search, setSearch] = useState('');
  const [settledSearch, setSettledSearch] = useState('');
  useEffect(() => {
    if (search === settledSearch) return;
    const id = window.setTimeout(() => setSettledSearch(search), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(id);
  }, [search, settledSearch]);
  // The built-in libraries, fetched when the strip first has to DRAW them: the
  // Presets tab, the Presets 2 and Textures tabs (only while those optional
  // categories are switched on), or a settled search, which surfaces matching
  // assets on every tab. `null` until the chunk lands, and again after a load that failed: the
  // memos below hand back nothing while it is null, so the strip stays empty
  // and nothing throws (a throw takes the whole app down).
  const [libraries, setLibraries] = useState<BuiltinLibraries | null>(null);
  const wantsLibraries =
    activeCategory === 'presets' ||
    (activeCategory === 'presets2' && optional.presets2) ||
    (activeCategory === 'texture' && optional.texture) ||
    settledSearch.trim() !== '';
  useEffect(() => {
    if (!wantsLibraries || libraries) return;
    let live = true;
    Promise.all([import('@/registry/builtinTextures'), import('@/registry/builtinPresets')])
      .then(([{ getBuiltinTextures }, { getBuiltinPresets, isRecipe }]) => {
        if (live) setLibraries({ getBuiltinTextures, getBuiltinPresets, isRecipe });
      })
      .catch(() => console.warn('[fs] the built-in preset and texture libraries failed to load'));
    return () => { live = false; };
    // The tab and the query are deps ON TOP of the need they add up to: a
    // failed load leaves `libraries` null, and the next tab opened or query
    // typed has to ask again although `wantsLibraries` never went false.
    // Asking again is all this can do. Whether the engine then REFETCHES is
    // its own call: Chrome answers a module URL that failed once from its
    // module map, with no request (measured 2026-09-29), so there the strip
    // stays empty until a reload.
  }, [wantsLibraries, activeCategory, settledSearch, libraries]);
  // Bar height, persisted — the single source of truth for how big the bar AND
  // its tiles are. Only the read seed goes through the shared helper; the write
  // side stays local because it is debounced (see the persist effect below),
  // which the write-per-change hook deliberately doesn't model.
  const [barHeight, setBarHeight] = useState<number>(() => {
    const stored = readPersisted(BAR_HEIGHT_KEY, validateBarHeight);
    if (stored != null) return stored;
    if (isEmbedMode()) return EMBED_BAR_DEFAULT_H;
    // Migrate the two controls this replaced, so returning users keep the size
    // they had: a collapsed bar becomes the minimum height, and a tile zoom
    // becomes the height that reproduces it.
    if (readPersisted('fs:assetBarCollapsed', validateCollapsed)) return BAR_MIN_H;
    const zoom0 = readPersisted('fs:assetZoom', validateZoom);
    return TABS_FALLBACK_H + TILE_BASE_FALLBACK_H * BAR_DEFAULT_SCALE * zoom0;
  });
  useEffect(() => {
    const t = window.setTimeout(() => {
      try { localStorage.setItem(BAR_HEIGHT_KEY, String(Math.round(barHeight))); } catch { /* private mode */ }
    }, 300);
    return () => window.clearTimeout(t);
  }, [barHeight]);
  // Measured layout constants the scale depends on (see zoomForHeight).
  // `tabsH` is the whole chrome above the tile strip — the tabs row AND the
  // bar's top border/seam — not the tabs row alone.
  const [tabsH, setTabsH] = useState(TABS_FALLBACK_H);
  const [tileH, setTileH] = useState(TILE_BASE_FALLBACK_H);
  /** False until the first real tile measurement replaces the fallback. */
  const measuredRef = useRef(false);
  const zoom = zoomForHeight(barHeight, tabsH, tileH);
  // Mirrors for the imperative drag path, which runs outside React's cycle.
  const metricsRef = useRef({ tabsH, tileH, zoom });
  metricsRef.current = { tabsH, tileH, zoom };
  // The first layout runs on the fallback font; re-measure once the
  // self-hosted woff2 subsets swap in (same document.fonts.ready re-fit
  // useFitText does) — the measurement effect below keys on this.
  const [fontsReady, setFontsReady] = useState(false);
  useEffect(() => {
    let live = true;
    document.fonts?.ready?.then(() => { if (live) setFontsReady(true); });
    return () => { live = false; };
  }, []);
  const savedGroups = useAppStore((s) => s.savedGroups);
  const language = useAppStore((s) => s.language);
  // The version of the selected device's price table, which every number on
  // this strip is read from: a device change bumps it. The tiles reprice
  // themselves (their own subscriptions); the strips below must re-sort by
  // what the tiles now print, so the sorting memos key on it.
  const costVersion = useAppStore((s) => s.costVersion);
  const savedTabLabel = `${t('Saved Groups', language)}${savedGroups.length > 0 ? ` (${savedGroups.length})` : ''}`;
  const tutorialsTabLabel = t('Step by step', language);
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const resizerRef = useRef<HTMLDivElement>(null);

  /**
   * Measure the tabs row and the tallest tile. getBoundingClientRect reports
   * VISUAL px, so dividing by the zoom in force recovers the natural 1× height
   * and the loop converges; the 1px threshold absorbs sub-pixel noise.
   * This tallest-tile maximum is what blocks VIRTUALIZING the strip: see
   * contentBrowserVirtual.test.ts.
   */
  useEffect(() => {
    const strip = scrollRef.current;
    if (!strip) return;
    const raf = requestAnimationFrame(() => {
      // Space tiles by what they DRAW, sockets included (tileSilhouette.ts).
      // Above the mid-drag bail: the overhangs are in each tile's own px, so
      // the in-flight zoom cannot skew them, and newly mounted tiles need them.
      applyTileSilhouettes(strip);
      // Mid-drag: the DOM zoom is paintHeight's imperative value while
      // metricsRef.zoom is still the committed state, so dividing one by the
      // other would bake a bogus (inflated) high-water tileH. The gesture
      // owns the strip until pointerup; the commit render re-measures. The
      // column seam's junction drag paints through the same path, so it
      // counts too.
      if (resizeRef.current || pushedRef.current) return;
      // Tabs row + the bar's top border. `clientHeight` excludes borders while
      // the rect includes them, so their difference IS the seam — measured
      // rather than read from --fs-seam, so it needs no knowledge of the token
      // or of the coarse-pointer bump.
      const rootEl = rootRef.current;
      const seam = rootEl ? Math.max(0, rootEl.getBoundingClientRect().height - rootEl.clientHeight) : 0;
      const nextTabs = tabsRef.current?.offsetHeight;
      if (nextTabs) {
        const nextChrome = nextTabs + seam;
        if (Math.abs(nextChrome - metricsRef.current.tabsH) > 1) setTabsH(nextChrome);
      }
      const z = metricsRef.current.zoom || 1;
      let tallest = 0;
      for (const child of Array.from(strip.children) as HTMLElement[]) {
        const h = child.getBoundingClientRect().height / z;
        if (h > tallest) tallest = h;
      }
      if (tallest <= 0) return;
      // High-water mark after the first real measurement: the base is the
      // tallest tile in the WHOLE library, not in the current tab. Otherwise
      // switching to a tab of short tiles (Textures, Saved Groups) would
      // rescale every tile in the strip. The default tab is 'all', so the
      // first measurement already sees the full set.
      const current = metricsRef.current.tileH;
      const next = measuredRef.current ? Math.max(current, tallest) : tallest;
      measuredRef.current = true;
      if (Math.abs(next - current) > 1) setTileH(next);
    });
    return () => cancelAnimationFrame(raf);
    // Only when the strip's CONTENTS can have changed — tab, query, library,
    // language, bar size, the optional-category switches (a family switched
    // on lands its tiles in the All strip with no tab change, and the
    // high-water mark above has to see the tallest of them), or this effect's
    // own committed measurements (the 1px thresholds make the self-triggered
    // re-run converge). The dep-less
    // form re-swept getBoundingClientRect over every tile on each of
    // NodeEditor's per-drag-frame re-renders.
    //
    // The query dep is the SETTLED one (the debounced `settledSearch`, not the
    // box's live value): the strip's contents follow it, so keying on the raw
    // value would re-sweep 77 getBoundingClientRects per keystroke to measure
    // tiles that had not changed. It is the state and not the derived `q`
    // because `q` is declared further down the component body — a dep array is
    // evaluated where the effect sits, so naming it here is a TDZ throw.
    //
    // `libraries`: the preset and texture tiles mount when their chunk LANDS,
    // which is after the tab or query change that asked for it, so without
    // this dep they would never get their silhouettes or be measured.
    //
    // `costVersion`: a device change reprices the tiles, which re-orders the
    // strips and re-scales every cost-scaled replica — FitNodeHeading cancels
    // that scale, except for a design held at its width/height caps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCategory, settledSearch, savedGroups, language, barHeight, tabsH, tileH, fontsReady, optional, libraries, costVersion]);

  /**
   * Live gesture state: bounds measured once at pointerdown, plus the latest
   * pending height and the rAF handle that coalesces paints to one per frame.
   */
  const resizeRef = useRef<{
    startY: number;
    startH: number;
    min: number;
    max: number;
    pending: number;
    raf: number;
  } | null>(null);
  /** True while the COLUMN SEAM's junction drag is painting a height onto this
   *  bar (see the handle below). Same "the gesture owns the height" meaning as
   *  `resizeRef`, which is why every guard tests both. */
  const pushedRef = useRef(false);
  /** That gesture's bar bounds, measured once (see the handle below). */
  const pushBoundsRef = useRef<{ min: number; max: number } | null>(null);
  /** This gesture's dragChrome end call (idempotent; no-op before any drag). */
  const endDragChrome = useRef<() => void>(() => {});

  /**
   * Paint a height imperatively mid-drag. State is committed once on pointerup:
   * every card runs its own ResizeObserver, so a state write per pointermove
   * would re-render ~70 tiles a frame.
   */
  const paintHeight = useCallback((h: number) => {
    if (rootRef.current) rootRef.current.style.height = `${h}px`;
    const { tabsH: tb, tileH: tl, zoom: committed } = metricsRef.current;
    const strip = scrollRef.current;
    if (strip) {
      // TRANSFORM, not `zoom`, for the duration of the gesture.
      //
      // `zoom` is an INHERITED computed-style property: every Length in the
      // subtree (font-size, padding, border-width) is stored pre-multiplied by
      // it, so changing it dirties the computed style of every descendant and
      // forces a full layout. Measured on the default tab, that is 1,709
      // elements re-laid-out per pointermove frame — plus a font-shaping and
      // vector-raster cache miss on all 68 tiles, since every frame lands on a
      // new fractional scale. That is the frame-rate collapse.
      //
      // `transform` is neither inherited nor a layout property: with the layer
      // promoted it is a compositor-only scale — zero style recalc, zero
      // layout. React's inline style still carries the COMMITTED zoom, so
      // dividing by it makes the on-screen result identical to what pointerup
      // will bake in.
      strip.style.transformOrigin = '0 0';
      strip.style.willChange = 'transform';
      strip.style.transform = `scale(${zoomForHeight(h, tb, tl) / (committed || 1)})`;
    }
  }, []);

  /**
   * Hand the strip back to `zoom`. Transform is visual only — it never grows
   * `scrollWidth`, so the horizontal scroll extents, `useScrollArrows`, and
   * `tileGhostZoom` (which parses the literal inline `zoom` string) would all
   * be wrong if it outlived the gesture. None of them are read mid-drag, which
   * is exactly what makes the swap safe.
   */
  const clearDragTransform = useCallback(() => {
    const strip = scrollRef.current;
    if (!strip) return;
    strip.style.transform = '';
    strip.style.transformOrigin = '';
    strip.style.willChange = '';
  }, []);

  /**
   * Drag bounds, measured live. The ceiling is the SMALLER of "leave a slice of
   * canvas" and "the height at which tiles hit ZOOM_MAX" — past the latter the
   * bar would grow without the tiles growing, i.e. pure dead space.
   */
  const measureBounds = useCallback(() => {
    // Floor at the tabs row PLUS the seam: dragging fully down leaves the
    // window edge, the tabs and the seam, which is what the removed ▾ collapse
    // used to produce. The seam has to be in the floor because the height being
    // bounded is a border-box one — without it the border eats into the tabs
    // row at the minimum, and the row does not shrink (flex-shrink: 0), so it
    // overflows the bar instead.
    const rootEl = rootRef.current;
    const seam = rootEl ? Math.max(0, rootEl.getBoundingClientRect().height - rootEl.clientHeight) : 0;
    const min = (tabsRef.current?.offsetHeight || BAR_MIN_H) + seam;
    const availableH = rootRef.current?.parentElement?.clientHeight ?? window.innerHeight;
    const { tabsH: tb, tileH: tl } = metricsRef.current;
    const max = Math.min(availableH - BAR_CANVAS_RESERVE, tb + (tl + STRIP_CHROME_V) * ZOOM_MAX);
    return { min, max: Math.max(min, max) };
  }, []);

  const handleResizeDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const root = rootRef.current;
    if (!root) return;
    // Primary button only: a right-click press would otherwise start the drag
    // chrome and then the native context menu swallows the pointerup, leaving
    // the app-wide selection block and the resize cursor stranded on.
    if (e.button !== 0) return;
    // Stops the browser starting a text-selection drag from the press itself.
    e.preventDefault();
    const { min, max } = measureBounds();
    const startH = root.getBoundingClientRect().height;
    resizeRef.current = { startY: e.clientY, startH, min, max, pending: startH, raf: 0 };
    const seam = e.currentTarget;
    // Highlight + lens for the whole captured drag (see `.fs-seam` in
    // styles/controls.css for why this is a class of our own, not `:hover`).
    seam.classList.add('fs-seam--dragging');
    aimSeamLens(seam, 'h', e.clientX, e.clientY);
    seam.setPointerCapture(e.pointerId);
    endDragChrome.current = beginDragChrome('row-resize');
  }, [measureBounds]);

  /**
   * Re-clamp to the pane. The CSS max-height caps the RENDERED box, but the
   * tile zoom is derived from `barHeight` — so after the window (or the outer
   * splitter) shrinks, a too-tall stored height would keep scaling tiles for a
   * box that no longer exists, and they'd be clipped. Pulling the state back
   * into range keeps the two in agreement.
   */
  useEffect(() => {
    const parent = rootRef.current?.parentElement;
    if (!parent) return;
    const ro = new ResizeObserver(() => {
      // Mid-gesture the height is owned by the drag (this edge's own, or the
      // column seam's junction drag), and a state write here would fight it.
      if (resizeRef.current || pushedRef.current) return;
      const { min, max } = measureBounds();
      setBarHeight((h) => (h > max ? Math.max(min, max) : h));
    });
    ro.observe(parent);
    return () => ro.disconnect();
  }, [measureBounds]);

  /** Ctrl/Cmd+wheel (and macOS trackpad pinch) resizes the bar. */
  const changeHeight = useCallback((factor: number) => {
    const { min, max } = measureBounds();
    setBarHeight((h) => Math.max(min, Math.min(max, h * factor)));
  }, [measureBounds]);

  const handleResizeMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    // The hover lens tracks the pointer along the seam whether or not a drag
    // is on — during one the seam moves under the pointer, and the lens has
    // to stay where the hand is. One custom-property write; the seam's rect
    // is clean between frames, so the read forces no layout.
    aimSeamLens(e.currentTarget, 'h', e.clientX, e.clientY);
    const d = resizeRef.current;
    if (!d) return;
    // The bar grows upward, so a negative dy (dragging up) is a taller bar.
    d.pending = Math.max(d.min, Math.min(d.max, d.startH - (e.clientY - d.startY)));
    // Coalesce into ONE paint per frame: a 120Hz mouse (or a coalesced-event
    // burst) fires pointermove faster than the display refreshes, and every
    // extra call would be a wasted style/layout write nobody ever sees.
    if (d.raf) return;
    d.raf = requestAnimationFrame(() => {
      const live = resizeRef.current;
      if (!live) return;
      live.raf = 0;
      paintHeight(live.pending);
    });
  }, [paintHeight]);

  /**
   * The column seam's junction with this edge drags the bar's height along
   * with the column split (SplitPane.tsx, components/Layout/assetBarDrag.ts).
   *
   * `push` deliberately goes through `paintHeight`, the same imperative path
   * this edge's own drag uses — the height drives the tile strip's inherited
   * `zoom`, so a React state write per pointermove would re-lay-out ~1,700
   * elements a frame. `commit` bakes the final value in once, at pointerup.
   */
  useEffect(() => registerAssetBarDrag({
    edgeY: () => {
      const r = resizerRef.current?.getBoundingClientRect();
      return r ? r.top + r.height / 2 : NaN;
    },
    height: () => rootRef.current?.getBoundingClientRect().height ?? 0,
    push: (px) => {
      // Bounds are measured once per GESTURE, not per frame: `push` runs on
      // every pointermove of the junction drag, and re-measuring would
      // interleave forced layout reads with the style writes of the frame
      // before it — the thrash `paintHeight` is written to avoid.
      const bounds = pushBoundsRef.current ?? (pushBoundsRef.current = measureBounds());
      const clamped = Math.max(bounds.min, Math.min(bounds.max, px));
      pushedRef.current = true;
      paintHeight(clamped);
      return clamped;
    },
    commit: () => {
      pushBoundsRef.current = null;
      if (!pushedRef.current) return;
      pushedRef.current = false;
      // Read BEFORE dropping the transform, exactly as handleResizeUp does, so
      // the committed number is the one that was on screen.
      const finalH = rootRef.current?.getBoundingClientRect().height;
      clearDragTransform();
      if (finalH != null) setBarHeight(finalH);
    },
  }), [measureBounds, paintHeight, clearDragTransform]);

  const handleResizeUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const d = resizeRef.current;
    if (!d) return;
    if (d.raf) cancelAnimationFrame(d.raf);
    resizeRef.current = null;
    // Restore document chrome FIRST: if releasePointerCapture throws (a pointer
    // the browser already released), the cursor override and the app-wide
    // selection block must not be stranded on.
    endDragChrome.current();
    e.currentTarget.classList.remove('fs-seam--dragging');
    e.currentTarget.releasePointerCapture(e.pointerId);
    // Commit the gesture's final value, then drop the visual transform so the
    // committed `zoom` (applied by the render this schedules) takes over. Read
    // the height BEFORE clearing — the transform doesn't affect it, but the
    // ordering keeps the two independent.
    const finalH = rootRef.current?.getBoundingClientRect().height;
    clearDragTransform();
    if (finalH != null) setBarHeight(finalH);
  }, [clearDragTransform]);

  /**
   * Keyboard resize. The −/+ buttons this seam replaced were focusable, so
   * without this the asset bar's size (and therefore the tile scale) would be
   * pointer-only.
   */
  const handleResizeKey = useCallback((e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 48 : 16;
    let delta = 0;
    if (e.key === 'ArrowUp') delta = step;
    else if (e.key === 'ArrowDown') delta = -step;
    else if (e.key === 'Home') delta = Number.POSITIVE_INFINITY;
    else if (e.key === 'End') delta = Number.NEGATIVE_INFINITY;
    else return;
    e.preventDefault();
    const { min, max } = measureBounds();
    // Home/End pass ±Infinity, which the clamp resolves to max/min.
    setBarHeight((h) => Math.max(min, Math.min(max, h + delta)));
  }, [measureBounds]);

  // Unmounting mid-drag would otherwise strand the cursor override and the
  // app-wide selection block with nothing left to clear them.
  useEffect(() => () => endDragChrome.current(), []);
  const tabsArrows = useScrollArrows(tabsRef);
  const itemsArrows = useScrollArrows(scrollRef);

  // getEditorDefinitions, not getAllDefinitions: nodes switched off in
  // node-editor.html ("In editor") must not have a tile here. See
  // registry/editorVisibility.ts. `output` is included; its cost of 0 plus
  // last-in-registry order parks it at the end of the zero-cost run rather than
  // at the strip's head, and the Raymarch Output beside it sorts by its own
  // price like every other tile.
  // Narrowed by the categories switched OFF; the registry memoizes per set, so
  // the identity every memo below keys on is stable until a switch flips.
  const allDefs = useMemo(
    () => getEditorDefinitions(hiddenOptionalCategories(optional)),
    [optional],
  );

  // The SETTLED query, never the live box value — every memo below keys on it,
  // and each one is expensive enough that running it per keystroke is what made
  // the first character of a search drop its own frame (see `settledSearch`).
  // FOLDED like every text it meets (`foldSearchText`), so "krasa" finds Krāsa.
  const q = foldSearchText(settledSearch.trim());

  // One shared match+rank rule with the Add-node menu (nodeRegistry.searchNodes),
  // so the same query orders the same way on both surfaces — a node's NAME
  // always outranks a node that merely mentions the query in its description.
  const rankDefs = useCallback(
    (defs: NodeDefinition[]) =>
      defs
        .map((d) => ({ d, rank: nodeMatchRank(d, q) }))
        .filter((e) => e.rank !== NO_MATCH)
        .sort((a, b) => a.rank - b.rank)
        .map((e) => e.d),
    [q],
  );

  const filteredDefs = useMemo<NodeDefinition[]>(() => {
    // saved/texture/presets/presets2 render their own tiles; defs unused there.
    let defs: NodeDefinition[];
    if (
      activeCategory === 'all' || activeCategory === 'saved' || activeCategory === TUTORIALS_TAB ||
      activeCategory === 'texture' || activeCategory === 'presets' ||
      activeCategory === 'presets2'
    ) {
      defs = allDefs;
    } else {
      // Its own category's nodes plus the few another tab lists too
      // (ALSO_LISTED_IN: Galea under DataViz). allDefs already left out what
      // this session must not offer (the study, "In editor").
      defs = allDefs.filter((d) => listedInCategory(d, activeCategory));
    }
    // Cheapest first, everywhere — the strip reads as a difficulty/budget ramp,
    // and the GPU price is the one number every node tile already shows. (The
    // Noise tab was the only tab sorted this way; the rest kept registry order,
    // which is authoring order and means nothing to a reader.) Sorting a copy
    // keeps `allDefs`' identity stable for the other branches. The key is
    // `freshNodeCost` — what the tile prints — never the raw table: RGB Curves'
    // entry (40) prices a node that BAKES, while its tile prints 1, and the
    // strip sorted it after the 15s. It reads the SELECTED device's table, so
    // `costVersion` re-sorts the strip when a device change reprices a tile.
    defs = [...defs].sort((a, b) => (freshNodeCost(a.type) ?? 50) - (freshNodeCost(b.type) ?? 50));
    if (!q) return defs;
    const scoped = rankDefs(defs);
    // Fallback: if the active category has no matches, broaden to all node defs
    // so the user isn't left staring at an empty panel while typing.
    if (scoped.length === 0 && activeCategory !== 'all') return rankDefs(allDefs);
    return scoped;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- costVersion versions the table freshNodeCost reads
  }, [allDefs, activeCategory, q, rankDefs, costVersion]);

  const filteredSavedGroups = useMemo(() => {
    if (!q) return savedGroups;
    return savedGroups.filter((g) => foldSearchText(g.name).includes(q));
  }, [savedGroups, q]);

  // PORTALS (owner, 2026-11-24: "all defined portals can be found through the
  // search box by the word portal and by the portal's name"): a search shows
  // the Portal In tile and the live portals' Portal Out tiles by the Add-node
  // menu's own rule (portalSearch.ts `portalSearchResults`). The live portals
  // ride ONE string (a primitive per notify), read only while a search runs.
  const portalKey = useAppStore((s) => (q ? portalListKey(s.nodes) : ''));
  const portalResults = useMemo(() => portalSearchResults(q, parsePortalList(portalKey)), [q, portalKey]);

  // The lessons, by title or summary in either language. Only on their own
  // tab: a lesson is not an asset you drop, so a search elsewhere never
  // surfaces one (the presets and textures DO fan out — they land on the canvas).
  const filteredTutorials = useMemo(() => {
    if (!OFFER_TUTORIALS) return [];
    if (!q) return LESSONS;
    return LESSONS.filter((d) =>
      [d.title, d.summary, t(d.title, 'lv'), t(d.summary, 'lv')].some((x) => foldSearchText(x).includes(q)),
    );
  }, [q]);

  /**
   * BOTH ready-made strips read cheapest-first, on the SAME number their tile
   * prints.
   *
   * `assetCostPoints` is what `AssetCostBadge` draws — the group's members
   * priced under the SELECTED device's table — so the strip reads as a price
   * ladder you can scan, which is the point of a library whose whole pedagogy
   * is that a tier-3 look need not be expensive (in table points, on the
   * shipped table: Iridescence is 45 and cheaper than the tier-2 Noise Mask at
   * 49; Studio Shine is 76 and the priciest thing here). Not the asset's own
   * `totalCost`: that is the same sum stamped ONCE, when the library was
   * built, so after a device change it would order the strip by prices no tile
   * shows any more. And deliberately NOT `nodeCostPoints`: that re-derives a
   * variadic fold's price as base x (N-1) and can disagree with the badge by a
   * point or two (studio-shine 78 vs 76), and a sort that contradicts the
   * number on screen reads as a bug.
   *
   * This orders ACROSS tiers, so the strip is no longer the easy->advanced
   * ladder `PRESET_ENTRIES` still encodes — the tier survives in each preset's
   * card blurb and its in-frame note, not in the strip position.
   *
   * Textures used to sort by MEMBER COUNT instead, on the reasoning that a
   * texture is a graph you open and read so "how much is in it" predicts the
   * effort. Two strips sorted by two different rules is the thing that was
   * actually confusing: the number printed on a texture tile is its PRICE, and
   * a strip ordered by something the tile does not show reads as unordered.
   * They are one ladder now (Grid 22 -> Crumpled Fabric 510), and node count
   * turns out to be a poor proxy for it anyway — Static Noise is the smallest
   * texture at 16 nodes and the third most expensive of the cheap half.
   *
   * Each asset is priced once per table version (the comparator runs n log n
   * times), and a new version is a new comparator, which re-runs the strips'
   * memos below.
   */
  const byCost = useMemo(() => {
    const prices = new Map<readonly AppNode[], number>();
    const priceOf = (nodes: readonly AppNode[]): number => {
      let price = prices.get(nodes);
      if (price === undefined) prices.set(nodes, (price = assetCostPoints(nodes)));
      return price;
    };
    return <T extends { nodes: readonly AppNode[]; name: string }>(a: T, b: T) =>
      priceOf(a.nodes) - priceOf(b.nodes) || a.name.localeCompare(b.name);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- costVersion versions the table assetCostPoints reads
  }, [costVersion]);

  const filteredTextures = useMemo(() => {
    // Lazily built, same rule as the presets memo below: the first
    // getBuiltinTextures() call parses every texture's TSL snippet through
    // codeToGraph and lays it out (tens of ms of synchronous Babel + dagre work —
    // measured at 84 ms, with eight textures, when it runs first; whichever of the
    // two getters runs first eats the
    // module warm-up), so don't pay it at first render for a tab that may never
    // open. A live search needs them too — matching textures surface in the
    // generic strip (see `items` below).
    // Switched off: the tab is not drawn, but a live SEARCH surfaces matching
    // assets on every tab (see `items` below) — so without this the strip
    // would hand back every TextureCard to anyone who typed "wood". Above the
    // lazy build as well as the tab test, so a session that never switches the
    // library on never pays the ~84 ms texture parse at all.
    if (!optional.texture) return [];
    if (activeCategory !== 'texture' && !q) return [];
    // The chunk has not landed (or its load failed): nothing to draw yet.
    if (!libraries) return [];
    const { getBuiltinTextures } = libraries;
    const all = getBuiltinTextures().filter((t) => !isTextureHiddenFromEditor(t.id)).sort(byCost);
    if (!q) return all;
    return all.filter((t) => assetMatches(t, q));
  }, [q, activeCategory, optional.texture, libraries, byCost]);

  const filteredPresets = useMemo(() => {
    // The Presets tab: the beginner RECIPES (tier 0 of builtinPresets.ts).
    // Lazily built: the first getBuiltinPresets() call parses all 37 TSL
    // snippets (the recipes AND the Presets 2 library — one list) through
    // codeToGraph and lays them out — the 24 alone MEASURED at ~95 ms of
    // synchronous Babel + dagre work — so don't pay it at first render for a
    // tab that may never open. A live search needs them too — matching presets
    // surface in the generic strip (see `items` below) — and unlike the
    // textures below there is no optional-category escape, so ANY non-empty
    // query on ANY tab pays it once per session. That is why `q` is debounced
    // (see `settledSearch`): the parse then lands in a timer callback after the
    // user pauses, instead of inside the keystroke's own frame where it
    // swallowed the characters typed on top of it.
    // The build now runs when the library's chunk LANDS (`libraries` going
    // non-null re-runs this memo), which is later still: a fetch after the
    // debounce, in a render of its own.
    if (activeCategory !== 'presets' && !q) return [];
    if (!libraries) return [];
    const { getBuiltinPresets, isRecipe } = libraries;
    // Sorted by GPU cost, NOT by the registry's tier order — see byCost.
    const all = getBuiltinPresets().filter(isRecipe).sort(byCost);
    if (!q) return all;
    return all.filter((p) => assetMatches(p, q));
  }, [q, activeCategory, libraries, byCost]);

  const filteredPresets2 = useMemo(() => {
    if (!optional.presets2) return [];
    // The Presets 2 tab: the original library (tiers 1–3). Switched off, the
    // tab is not drawn, and this gate — above the tab test, like the textures'
    // — keeps a live search on any other tab from handing its tiles back.
    if (activeCategory !== 'presets2' && !q) return [];
    if (!libraries) return [];
    const { getBuiltinPresets, isRecipe } = libraries;
    const all = getBuiltinPresets().filter((p) => !isRecipe(p)).sort(byCost);
    if (!q) return all;
    return all.filter((p) => assetMatches(p, q));
  }, [q, activeCategory, optional.presets2, libraries, byCost]);

  // ── "Generate with AI" (docs/dev/node-generator.md § The search-box entry) ──
  // A settled query that reads as a REQUEST offers the generator: a button
  // after the box, and Enter. Detection only offers — nothing is loaded or
  // sent until the dialog's own Generate. It waits for the libraries (their
  // names are part of what a search already answers to), which every live
  // search loads anyway, and it is off wherever the generator is
  // (`useGeneratorOffer`: a study session, the embed, a running lesson).
  const aiOffered = useGeneratorOffer();
  const aiReady = useAppStore((s) => s.generatorRouteReady);
  const hasQuery = q !== '';
  const aiKnown = useMemo(() => {
    // Only under a live query: the first getBuiltinPresets() call is the
    // ~95 ms parse, which a search pays anyway and an idle tab must not.
    if (!aiOffered || !libraries || !hasQuery) return null;
    return knownNamesWith([
      ...libraries.getBuiltinPresets().map((p) => p.name),
      ...libraries.getBuiltinTextures().map((x) => x.name),
      ...savedGroups.map((g) => g.name),
    ]);
  }, [aiOffered, libraries, savedGroups, hasQuery]);
  const promptDetected = useMemo(() => {
    if (!aiKnown || !q) return false;
    // "An ordinary result" is the ALL tab's: nodes, the note, ready-made assets.
    const hasResults =
      rankDefs(allDefs).length > 0 || noteMatchesQuery(q) ||
      portalResults.portalIn || portalResults.exits.length > 0 ||
      filteredPresets.length + filteredPresets2.length + filteredTextures.length > 0;
    return detectPrompt(settledSearch, { hasResults, known: aiKnown });
  }, [aiKnown, q, settledSearch, rankDefs, allDefs, filteredPresets, filteredPresets2, filteredTextures, portalResults]);
  const searchRef = useRef<HTMLInputElement>(null);
  /** Did THIS box open the dialog? Then its closing hands the focus back. */
  const openedGeneratorRef = useRef(false);
  const generatorOpen = useAppStore((s) => s.generatorRequest != null);
  useEffect(() => {
    if (generatorOpen || !openedGeneratorRef.current) return;
    openedGeneratorRef.current = false;
    searchRef.current?.focus();
  }, [generatorOpen]);
  const openGeneratorFromSearch = useCallback((autostart: boolean) => {
    openedGeneratorRef.current = true;
    useAppStore.getState().openGenerator({ prompt: search.trim(), autostart });
  }, [search]);
  // A picture pasted or dropped on the search box is a request too: it opens
  // the dialog with that picture, and whatever is typed becomes its words.
  // Nothing is sent by this. Pasted TEXT and every other drop go on as before.
  const [pictureDrag, setPictureDrag] = useState(false);
  const openGeneratorWithPicture = useCallback((file: File) => {
    openedGeneratorRef.current = true;
    useAppStore.getState().openGenerator({ prompt: search.trim(), picture: file });
  }, [search]);
  const onSearchPaste = useCallback((e: React.ClipboardEvent<HTMLInputElement>) => {
    if (!aiOffered) return;
    const file = pictureFrom(e.clipboardData);
    if (!file) return;
    e.preventDefault();
    openGeneratorWithPicture(file);
  }, [aiOffered, openGeneratorWithPicture]);
  const onSearchDragOver = useCallback((e: React.DragEvent<HTMLInputElement>) => {
    if (!aiOffered || !dragMayHoldPicture(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    setPictureDrag(true);
  }, [aiOffered]);
  const onSearchDrop = useCallback((e: React.DragEvent<HTMLInputElement>) => {
    setPictureDrag(false);
    if (!aiOffered) return;
    const file = pictureFrom(e.dataTransfer);
    if (!file) return;
    e.preventDefault();
    e.stopPropagation();
    openGeneratorWithPicture(file);
  }, [aiOffered, openGeneratorWithPicture]);

  // ── "Bake Selection to Texture…" (docs/dev/baking.md): a settled "bake"
  // ("iecept") query offers the bake of the canvas selection, a button after
  // the box, and Enter. Inert, with its title saying why, while nothing is
  // selected; never in the embed, where no preview renders a bake.
  const bakeQueried = !isEmbedMode() && bakeQueryMatches(settledSearch);
  const bakeCount = useAppStore((s) => (bakeQueried ? bakeSelectionCount(s.nodes) : 0));
  const openBakeFromSearch = useCallback(() => {
    const ids = bakeSelectionIds(useAppStore.getState().nodes);
    if (ids.length > 0) useAppStore.getState().openBake(ids);
  }, []);

  const onSearchKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
    if (bakeQueried && e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.nativeEvent.isComposing && !e.repeat) {
      e.preventDefault();
      openBakeFromSearch();
      return;
    }
    if (!aiOffered || e.key !== 'Enter' || e.nativeEvent.isComposing || e.repeat) return;
    // Ctrl/Cmd+Enter: the explicit door, for any query — an empty box opens
    // the dialog with no text. It starts at once only with a route that
    // already worked this session.
    if (e.metaKey || e.ctrlKey) {
      e.preventDefault();
      openGeneratorFromSearch(aiReady && search.trim() !== '');
      return;
    }
    // Plain Enter: only on a detected, settled query. It opens, never sends.
    if (promptDetected && search === settledSearch) {
      e.preventDefault();
      openGeneratorFromSearch(false);
    }
  }, [aiOffered, aiReady, promptDetected, search, settledSearch, openGeneratorFromSearch, bakeQueried, openBakeFromSearch]);

  const onDragStart = useCallback((event: React.DragEvent, def: NodeDefinition) => {
    event.dataTransfer.setData('application/reactflow-type', def.type);
    event.dataTransfer.effectAllowed = 'move';
    // dataTransfer data is unreadable during dragover (spec), so record the
    // payload for NodeEditor's live drag-connect preview. Cleared on dragend
    // (the root div's endHtml5TileDrag catches every tile's dragend bubble).
    setHtml5TileDrag({ kind: 'node', nodeType: def.type });
  }, []);

  // Convert vertical scroll to horizontal scroll (native listener for non-passive).
  // On the items strip, Ctrl/Cmd+wheel (and macOS pinch, which arrives as a
  // ctrlKey wheel) resizes the bar — which is what scales the tiles.
  useEffect(() => {
    const els = [scrollRef.current, tabsRef.current];
    const handlers: (() => void)[] = [];
    for (const el of els) {
      if (!el) continue;
      const zoomable = el === scrollRef.current;
      const onWheel = (event: WheelEvent) => {
        if (zoomable && (event.ctrlKey || event.metaKey)) {
          event.preventDefault(); // keep the browser from page-zooming
          if (event.deltaY !== 0) {
            // Normalize deltaMode (0 px / 1 lines / 2 pages) to px, cap, and
            // map to an exponential factor so pinch streams zoom smoothly.
            const px = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1);
            const capped = Math.max(-WHEEL_PX_CAP, Math.min(WHEEL_PX_CAP, px));
            changeHeight(Math.exp(-capped * WHEEL_ZOOM_K));
          }
          return;
        }
        if (event.deltaY !== 0) {
          event.preventDefault();
          el.scrollLeft += event.deltaY;
        }
      };
      el.addEventListener('wheel', onWheel, { passive: false });
      handlers.push(() => el.removeEventListener('wheel', onWheel));
    }
    return () => handlers.forEach((h) => h());
  }, [changeHeight]);

  const empty = (msg: string) => <div className="content-browser__empty">{msg}</div>;
  const noMatch = (key: string) => empty(fillTemplate(t(key, language), { query: settledSearch.trim() }));

  let items: React.ReactNode;
  if (activeCategory === TUTORIALS_TAB) {
    items = filteredTutorials.length === 0
      ? noMatch('No tutorials match “{query}”.')
      : filteredTutorials.map((d) => <TutorialCard key={d.id} def={d} index={LESSONS.indexOf(d) + 1} />);
  } else if (activeCategory === 'saved') {
    items = savedGroups.length === 0
      ? empty(t('Right-click a group → Save to Library to store it here.', language))
      : filteredSavedGroups.length === 0
        ? noMatch('No saved groups match “{query}”.')
        : filteredSavedGroups.map((g) => <SavedGroupCard key={g.id} group={g} />);
  } else if (activeCategory === 'texture') {
    // `libraries` still null is NOT "no match": nothing has been searched yet
    // (the chunk is in flight, or its load failed), so the strip says nothing.
    items = filteredTextures.length === 0
      ? (libraries ? noMatch('No textures match “{query}”.') : null)
      : filteredTextures.map((t) => <TextureCard key={t.id} texture={t} />);
  } else if (activeCategory === 'presets' || activeCategory === 'presets2') {
    // A query on either preset tab searches BOTH halves of the one library,
    // the tab's own half first — "dissolve" typed on Presets still finds
    // Dissolve. The original half answers only while its switch is on
    // (filteredPresets2's own gate).
    const shown = activeCategory === 'presets'
      ? [...filteredPresets, ...(q ? filteredPresets2 : [])]
      : [...filteredPresets2, ...(q ? filteredPresets : [])];
    items = shown.length === 0
      ? (libraries ? noMatch('No presets match “{query}”.') : null)
      : shown.map((p) => <PresetCard key={p.id} preset={p} />);
  } else {
    const defCards = filteredDefs.map((item) => (
      <NodePreviewCard key={item.type} def={item} onDragStart={onDragStart} />
    ));
    // A live search also surfaces matching ready-made assets after the node
    // defs — someone typing "dissolve" on the All tab must find the Dissolve
    // preset, which lives one tab away.
    const assetCards = q
      ? [
          ...filteredPresets.map((p) => <PresetCard key={`preset-${p.id}`} preset={p} />),
          ...filteredPresets2.map((p) => <PresetCard key={`preset-${p.id}`} preset={p} />),
          ...filteredTextures.map((tx) => <TextureCard key={`texture-${tx.id}`} texture={tx} />),
        ]
      : [];
    // Show a message rather than a blank strip that reads as a rendering bug.
    // A query with the libraries still absent is the one exception: "no
    // matches" would be said before the presets had been searched at all.
    // The Note tile (not a registry node, so no def card): first on the All
    // tab — it costs nothing, and the strip runs cheapest-first — and, on a
    // search that names it, after the node matches, as in the Add menu.
    const noteCard = q
      ? noteMatchesQuery(q)
      : activeCategory === 'all';
    // The portal tiles a search finds — first for the Portal's own name or a
    // portal's exact name, else after the node tiles (portalSearchResults).
    const portalCards = [
      ...(portalResults.portalIn ? [<PortalTileCard key="__portal_in__" entranceId={null} name="" />] : []),
      ...portalResults.exits.map((p) => <PortalTileCard key={`portal:${p.id}`} entranceId={p.id} name={p.name} />),
    ];
    items = defCards.length + assetCards.length + portalCards.length === 0 && !noteCard
      ? (q
        ? (libraries
          ? noMatch(promptDetected ? 'No matches for “{query}”. Press Enter to make it with AI.' : 'No matches for “{query}”.')
          : null)
        : empty(t('Nothing here yet.', language)))
      : q
        ? portalResults.lead
          ? [...portalCards, ...defCards, ...(noteCard ? [<NoteTileCard key="__note__" />] : []), ...assetCards]
          : [...defCards, ...(noteCard ? [<NoteTileCard key="__note__" />] : []), ...portalCards, ...assetCards]
        : [...(noteCard ? [<NoteTileCard key="__note__" />] : []), ...defCards, ...assetCards];
  }

  return (
    <div
      ref={rootRef}
      className="content-browser"
      style={{ height: barHeight }}
      // Catches every tile's dragend bubble — including cancelled drags (Esc,
      // released outside the canvas) — so the drag payload record and any live
      // canvas previews are always torn down.
      onDragEnd={endHtml5TileDrag}
    >
      {/* The bar's top edge IS the drag target: a seam-height anchor over the
          border-top, with the shared seam behaviour (hit zone, hover lens,
          cursor — `.fs-seam` in styles/controls.css). Dragging it is the only
          tile-size control (it replaced the −/+ zoom pair and the ▾ collapse). */}
      <div
        ref={resizerRef}
        className="content-browser__resizer fs-seam fs-seam--h"
        role="separator"
        aria-orientation="horizontal"
        aria-label={t('Resize asset bar', language)}
        title={t('Drag to resize — tiles scale with the bar', language)}
        tabIndex={0}
        onPointerDown={handleResizeDown}
        onPointerMove={handleResizeMove}
        onPointerUp={handleResizeUp}
        onPointerCancel={handleResizeUp}
        onKeyDown={handleResizeKey}
      >
        <SeamLens orientation="h" />
      </div>
      <div className="content-browser__scroll-wrapper">
        {tabsArrows.canLeft && <ScrollArrow direction="left" onClick={() => tabsArrows.scrollBy(-1)} />}
        <div className="content-browser__categories" ref={tabsRef}>
          <input
            ref={searchRef}
            // Where AI is offered the box says so, and is wide enough to (owner, 2026-11-20).
            className={`content-browser__search${aiOffered ? ' content-browser__search--ai' : ''}${pictureDrag ? ' content-browser__search--drop' : ''}`}
            type="text"
            placeholder={t(pictureDrag ? 'Drop the picture here' : aiOffered ? 'Find nodes or write a prompt' : 'Search…', language)}
            title={aiOffered ? t('Search. Paste or drop a picture to use AI.', language) : undefined}
            onPaste={onSearchPaste}
            onDragOver={onSearchDragOver}
            onDragLeave={() => setPictureDrag(false)}
            onDrop={onSearchDrop}
            aria-label={t('Search nodes and assets', language)}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={onSearchKeyDown}
          />
          {bakeQueried && (
            <button
              type="button"
              className="content-browser__ai-btn"
              aria-haspopup="dialog"
              aria-disabled={bakeCount === 0}
              title={bakeCount > 0
                ? t('Render what leaves the selection into a picture on an Image node, and park the originals unwired', language)
                : t('Select the nodes to bake first', language)}
              onClick={openBakeFromSearch}
            >
              {t('Bake Selection to Texture…', language)}
            </button>
          )}
          {/* Shown only while the query reads as a request. "Set up AI…" until
              a route has worked this session. */}
          {promptDetected && (
            <button
              type="button"
              className="content-browser__ai-btn"
              aria-haspopup="dialog"
              onClick={() => openGeneratorFromSearch(false)}
            >
              {t(aiReady ? '✦ Generate with AI' : '✦ Set up AI…', language)}
            </button>
          )}
          {/* One polite announcement when a query becomes a request — the
              region is always mounted, so the text CHANGE is what is read. */}
          {aiOffered && (
            <span className="content-browser__sr-only" aria-live="polite">
              {promptDetected ? t('Request detected. Press Enter to make it with AI.', language) : ''}
            </span>
          )}
          <button
            className={`content-browser__cat-btn ${activeCategory === 'all' ? 'content-browser__cat-btn--active' : ''}`}
            style={tabStyle(undefined, activeCategory === 'all')}
            onClick={() => pickTab('all')}
            data-label={t('All', language)}
          >
            {t('All', language)}
          </button>
          {/* Tutorials leads the asset tabs (after All, the fallback): the
              lessons are where a newcomer starts. Absent in a study. */}
          {OFFER_TUTORIALS && (
            <button
              className={`content-browser__cat-btn ${activeCategory === TUTORIALS_TAB ? 'content-browser__cat-btn--active' : ''}`}
              style={tabStyle(CAT_HEX.tutorials, activeCategory === TUTORIALS_TAB)}
              onClick={() => pickTab(TUTORIALS_TAB)}
              data-label={tutorialsTabLabel}
            >
              {tutorialsTabLabel}
            </button>
          )}
          {visibleCategories.map((cat) => (
            <button
              key={cat.id}
              className={`content-browser__cat-btn ${activeCategory === cat.id ? 'content-browser__cat-btn--active' : ''}`}
              style={tabStyle(CAT_HEX[cat.id], activeCategory === cat.id)}
              onClick={() => pickTab(cat.id)}
              data-label={formatCategoryLabel(cat.label, cat.id, language)}
            >
              {formatCategoryLabel(cat.label, cat.id, language)}
            </button>
          ))}
          <button
            className={`content-browser__cat-btn ${activeCategory === 'saved' ? 'content-browser__cat-btn--active' : ''}`}
            style={tabStyle(CAT_HEX.saved, activeCategory === 'saved')}
            onClick={() => pickTab('saved')}
            data-label={savedTabLabel}
          >
            {savedTabLabel}
          </button>
        </div>
        {tabsArrows.canRight && <ScrollArrow direction="right" onClick={() => tabsArrows.scrollBy(1)} />}
      </div>
      <div className="content-browser__scroll-wrapper">
        {itemsArrows.canLeft && <ScrollArrow direction="left" onClick={() => itemsArrows.scrollBy(-1)} />}
        <div
          className="content-browser__items"
          ref={scrollRef}
          style={{
            background: stripTint(activeCategory !== 'all' ? CAT_HEX[activeCategory] : undefined),
            zoom,
          }}
        >
          {items}
        </div>
        {itemsArrows.canRight && <ScrollArrow direction="right" onClick={() => itemsArrows.scrollBy(1)} />}
      </div>
    </div>
  );
});
