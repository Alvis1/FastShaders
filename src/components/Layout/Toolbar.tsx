import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAppStore } from '@/store/useAppStore';
import { useDismiss } from '@/hooks/useDismiss';
import { useLongPress } from '@/hooks/useLongPress';
import { hardReload } from '@/utils/hardReload';
import { invokeDesktop, errorText } from '@/utils/tauriBridge';
import { buildShaderExportChecked, downloadShader, shaderBaseName } from '@/engine/exportShader';
import { unconnectedNodeCount } from '@/engine/exportGraph';
import { activePreviewModel, exportAlternate, exportFormatFor } from '@/engine/exportModel';
import type { BuiltinShape } from '@/engine/builtinModelObj';
import { GLB_EXPORT_KEYS, glbUnavailableText } from '@/utils/glbExportCopy';
import { glbExportAvailability } from '@/utils/glbExportAvailability';
import { hasKtx2Encoder } from '@/utils/ktx2Encoder';
import { useExportPreflight } from '@/components/Modals/ExportPreflightModal';
import { FeedbackModal } from '@/components/Modals/FeedbackModal';
import { PalettesModal } from '@/components/Modals/PalettesModal';
import { PALETTE_FILE_EVENT, paletteFileOf } from '@/utils/paletteImportRequest';
import { isEvalMode } from '@/eval/evalMode';
import { evalTask, introInStudy } from '@/eval/evalTask';
import { openIntro } from '@/intro/introGate';
import { fillTemplate } from '@/utils/fillTemplate';
import { GLB_IMPORT_MATERIAL_LIMIT } from '@/utils/glbImportLimits';
import { generatorBuild } from '@/utils/generatorFlag';
import { isEmbedMode } from '@/embed/embedMode';
import { GeneratorLauncher } from './GeneratorLauncher';
import { BakeLauncher } from './BakeLauncher';
import { WorkFolder } from './WorkFolder';
import { UpdateRow } from './UpdateRow';
import { formatCategoryLabel, t } from '@/i18n';
import { SettingButton } from '@/components/inputs/SettingButton';
import { LANGUAGE_OPTIONS, languageTitle } from '@/eval/LangSwitch';
import { CATEGORIES } from '@/registry/nodeCategories';
import { OPTIONAL_CATEGORIES, type OptionalCategory } from '@/registry/optionalCategories';
import { foldOverflow, OVERFLOW_INITIAL } from './toolbarOverflow';
import { isTypingTarget } from '@/utils/isTypingTarget';
import { lazyOr } from '@/utils/lazyOr';
// The "Download app" dropdown's rows: the ONE list of release assets, pinned to
// release.yml's upload names by desktopDownloads.test.ts.
import { DESKTOP_DOWNLOADS, releaseDownloadUrl } from '@/utils/desktopDownloads';
import './Toolbar.css';

/** The Model dropdown's own words for each built-in shape (lv.json keys). */
const BUILTIN_SHAPE_LABEL: { readonly [S in BuiltinShape]: string } = {
  sphere: 'Sphere',
  cube: 'Cube',
  plane: 'Plane',
  marchSphere: 'SDF group',
  teapot: 'Utah Teapot',
  bunny: 'Stanford Bunny',
};

/**
 * The About popover's credits, after the funders (owner, 2026-11-29). One row
 * per kind of borrowed work; `names` are proper nouns and are never
 * translated. Each entry here has its licence notice in
 * public/THIRD-PARTY-NOTICES.txt — add both together.
 */
const CREDITS: ReadonlyArray<{ label: string; names: string; desktopOnly?: boolean }> = [
  { label: 'Libraries', names: 'three.js, A-Frame, React, React Flow, Monaco, Babel, zustand, dagre, d3' },
  { label: 'Noise', names: 'MaterialX (Academy Software Foundation)' },
  { label: 'Distance functions (SDF)', names: 'Inigo Quilez' },
  { label: 'Textures', names: 'Pavel Boytchev (tsl-textures)' },
  { label: 'Colour maps', names: 'matplotlib, Fabio Crameri, Peter Kovesi (CET, CC BY 4.0), Google (turbo)' },
  { label: '3D models', names: 'Stanford Bunny (Stanford Computer Graphics Laboratory), Utah Teapot (Martin Newell), The Thinker (Scan The World, CC BY-SA 4.0), Adobe Mixamo' },
  { label: 'Model decoders', names: 'Draco, meshoptimizer, Basis Universal' },
  { label: 'Fonts', names: 'Inter, JetBrains Mono' },
  { label: 'Desktop app', names: 'Tauri, llama.cpp, Gemma 4 (Google)', desktopOnly: true },
];

const CONTACT = {
  name: 'Alvis Misjuns',
  email: 'alvis.misjuns@va.lv',
  website: 'alvismisjuns.lv',
  websiteUrl: 'https://alvismisjuns.lv',
};

/**
 * Shown in place of a study modal whose chunk failed to arrive. React.lazy
 * rejects on a failed fetch (a connection drop, or a redeploy swapping the
 * hashed assets mid-session) and there is no error boundary above the toolbar,
 * so an uncaught rejection would unmount the whole live app — the trap
 * AppLayout documents for Monaco. Degrading matters more here than there: the
 * "!" button IS the study's finish control, so the message names the recovery
 * rather than leaving a dead button. A reload really does resume — the
 * telemetry journal lives in sessionStorage (see eval/evalMode.ts).
 *
 * The handler props are optional so ONE fallback can stand in for both modals;
 * it ignores them, because there is nothing left to hand back to.
 */
function EvalModalUnavailable({
  open,
}: {
  open: boolean;
  onClose?: () => void;
  onContinue?: () => void;
  onFinish?: () => void;
}) {
  const language = useAppStore((s) => s.language);
  if (!open) return null;
  return (
    <div
      role="alert"
      style={{
        position: 'fixed',
        inset: 'auto 0 var(--space-4) 0',
        margin: '0 auto',
        maxWidth: '32rem',
        padding: 'var(--space-3)',
        background: 'var(--bg-panel)',
        color: 'var(--text-primary)',
        border: '1px solid var(--border-strong)',
        boxShadow: 'var(--shadow-lg)',
        zIndex: 'var(--z-overlay)',
      }}
    >
      {t('The questionnaire could not be loaded. Reload the page and press “!” again — your session is preserved.', language)}
    </div>
  );
}

/**
 * Study-only UI, kept out of every ordinary visitor's boot. `isEvalMode()` is
 * sampled once at module init (eval/evalMode.ts), so the guards below are plain
 * synchronous booleans and these elements are never created outside a study
 * session — which means the chunk is never even requested there. In a session
 * they are rendered from the first paint (closed), so the fetch starts at boot
 * and is long finished before anyone presses the button.
 *
 * Only the two modals Toolbar owns; the consent screen is App.tsx's own lazy
 * EvalGate (eval.css stays eager there).
 */
const SusModal = lazyOr<{ open: boolean; onClose: () => void }>(
  () => import('@/eval/SusModal').then((m) => m.SusModal),
  EvalModalUnavailable,
);
const EvalFinishModal = lazyOr<{ open: boolean; onContinue: () => void; onFinish: () => void }>(
  () => import('@/eval/EvalFinishModal').then((m) => m.EvalFinishModal),
  EvalModalUnavailable,
);

/** Width of the right-click preferences popover — kept in step with its CSS
 *  `width` so the on-screen clamp below matches the box actually painted. */
const PREFS_W = 200;
/** Its height, for the same clamp: the CSS padding (2 × `--space-3`) plus one
 *  checkbox row per setting and a `--space-2` gap between rows. Derived from
 *  the row count so adding a setting cannot leave the box hanging off the
 *  bottom of a short window. */
function prefsHeight(rows: number): number {
  return 24 + rows * 20 + (rows - 1) * 8;
}

/**
 * The GLB import's material-gate override (N11; utils/glbImportLimits.ts):
 * its OWN constant, not an OPTIONAL_CATEGORY_HINTS entry — that table is
 * counted by optionalCategories.test.ts. Filled with the limit through
 * fillTemplate; the same words the dialog's blocked text quotes.
 */
const ALLOW_MANY_MATERIALS_HINT =
  'Lets a dropped model with more than {limit} materials build one Output node per material. Each adds textures and draw calls, and every such import still asks first.';

/**
 * "Suggest AI in search" (src/llm/, docs/dev/node-generator.md): its own
 * constant for the same reason as the GLB row's. The row switches the
 * generator's entries — the two search boxes and the row under it — and is
 * offered only on a build that can reach a model at all, never in a study
 * session (a deliberate gate, docs/dev/eval-mode.md) or the embed.
 */
const NODE_GENERATOR_HINT =
  'Long searches offer an AI button. Nothing is sent until you press Generate.';
const NODE_GENERATOR_BUILD = generatorBuild(__FS_DESKTOP__, __FS_LLM_CLOUD__);

/**
 * The right-click list's LIBRARY rows — the palette's optional categories
 * (registry/optionalCategories.ts), labelled exactly as their content-browser
 * tabs are, so the switch and the thing it shows share a name. Each hint is
 * the row's `title`, the "one line you scan, the detail on hover" rule.
 */
const OPTIONAL_CATEGORY_HINTS: Readonly<Record<OptionalCategory, string>> = {
  texture: 'Show the Textures tab in the asset browser, and its textures in search.',
  sdf: 'Show the SDF tab, and its nodes in the Add-node menu and search.',
  presets2: 'Show the Presets 2 tab (the larger original presets), and its presets in search.',
};

/**
 * True when a press at `el` must NOT open the preferences list — shared by
 * the right-click and the touch long-press, so the two gestures can never
 * disagree about who owns a spot on the bar. The name field needs its native
 * cut/copy/paste menu (a text input's context menu is the one place users
 * genuinely rely on the OS one), and EXPORT / the reload button / the ☰ menu
 * own their gesture for their own popovers — EXPORT's handler preventDefaults
 * but does NOT stopPropagation, so without this both would open at once.
 * `.toolbar__reload-wrap` is redundant with `.toolbar__local` (the reload
 * wrapper carries both) and is named anyway, so the reason it is excluded is
 * legible from here. APPEND only: trackpadScroll.test.ts pins the class string
 * with a regex anchored at the opening quote.
 *
 * The form-control half is the app-wide `isTypingTarget` (utils/), which is
 * the ONE answer to "does this element take the input?" — but at
 * `anyInputType`, because this guard is not asking whether text is being
 * ENTERED, it is asking who owns the press. The preferences popover this opens
 * is rendered INSIDE the bar and is a list of CHECKBOXES, so with the default
 * (text-taking inputs only) a right-click on one of its own rows would re-open
 * the menu on top of itself.
 */
function prefsClaimedElsewhere(el: HTMLElement | null): boolean {
  if (!el) return false;
  if (isTypingTarget(el, { anyInputType: true })) return true;
  return !!el.closest('.toolbar__export-wrap, .toolbar__local, .toolbar__overflow, .toolbar__reload-wrap, .fs-setting');
}

/**
 * The long-press click latch: touch/pen long-presses a popover open, and the
 * finger lift then still fires the button's click. Arming swallows that one.
 */
function armClickLatch(latch: { current: boolean }): void {
  latch.current = true;
  // If the finger lifts outside the button, no click ever consumes the latch —
  // clear it at the next pointerdown (which precedes its own click).
  document.addEventListener(
    'pointerdown',
    () => { latch.current = false; },
    { once: true, capture: true },
  );
}

/** True when this click is a long-press's own finger lift; consumes the latch. */
function consumeClickLatch(latch: { current: boolean }): boolean {
  const armed = latch.current;
  latch.current = false;
  return armed;
}

/** Result shape of the desktop bench-server commands (src-tauri/src/bench_server.rs). */
type BenchServerInfo = { url: string; ip: string; port: number };

export function Toolbar() {
  const shaderName = useAppStore((s) => s.shaderName);
  const setShaderName = useAppStore((s) => s.setShaderName);
  const language = useAppStore((s) => s.language);
  const setLanguage = useAppStore((s) => s.setLanguage);
  const codeEditorTheme = useAppStore((s) => s.codeEditorTheme);
  const setCodeEditorTheme = useAppStore((s) => s.setCodeEditorTheme);
  const previewMesh = useAppStore((s) => s.previewMesh);
  const exportIncludeMesh = useAppStore((s) => s.exportIncludeMesh);
  const setExportIncludeMesh = useAppStore((s) => s.setExportIncludeMesh);
  const exportKtx2 = useAppStore((s) => s.exportKtx2);
  const setExportKtx2 = useAppStore((s) => s.setExportKtx2);
  const exportAllNodes = useAppStore((s) => s.exportAllNodes);
  const setExportAllNodes = useAppStore((s) => s.setExportAllNodes);
  const previewShape = useAppStore((s) => s.previewShape);
  // EXPORT is CONTEXTUAL (engine/exportModel.ts): what the preview SHOWS
  // decides what the button writes — a packable dropped model the `.glb`, a
  // built-in shape the shader file — and the popover's smaller button is the
  // other way for one export. Both are string selectors, so they are stable.
  const exportFormat = useAppStore((s) => exportFormatFor(s, isEvalMode(), 'primary'));
  const exportAlt = useAppStore((s) => exportAlternate(s, isEvalMode()));
  // A custom model on screen that one .glb cannot hold (a splat, an
  // external-data glTF — an OBJ is converted into one): EXPORT writes the .zip with it, and its tooltip says
  // why it is not the .glb — the one place that reason is written now.
  const shownForExport = activePreviewModel(previewShape, previewMesh);
  const exportWhyNotGlb =
    !isEvalMode() && shownForExport?.kind === 'dropped'
      ? glbUnavailableText(glbExportAvailability(shownForExport.mesh), language)
      : null;
  // The shown model's name, for the popover's smaller button.
  const shownName =
    shownForExport?.kind === 'builtin' ? t(BUILTIN_SHAPE_LABEL[shownForExport.shape], language)
    : shownForExport?.kind === 'dropped' ? shownForExport.mesh.name
    : '';
  const glbFile = `${shaderBaseName(shaderName)}.glb`;
  const isDark = codeEditorTheme === 'vs-dark';

  const [contactOpen, setContactOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const brandRef = useRef<HTMLButtonElement>(null);

  const [localOpen, setLocalOpen] = useState(false);
  const localRef = useRef<HTMLDivElement>(null);

  // EXPORT settings popover, opened by right-click on the EXPORT button.
  const [exportOpen, setExportOpen] = useState(false);
  const exportRef = useRef<HTMLDivElement>(null);
  // How many nodes EXPORT would leave out, for the popover's row. Counted only
  // while the popover is open: a number selector, so a drag re-renders nothing.
  const unconnectedCount = useAppStore((s) => (exportOpen ? unconnectedNodeCount(s.nodes, s.edges) : 0));
  const exportBtnRef = useRef<HTMLButtonElement>(null);
  // A long-press opens the same popover; its finger lift must not DOWNLOAD.
  const suppressExportClickRef = useRef(false);
  // The export pre-flight's dialog (N1), hosted per surface.
  const { ask: askExportPreflight, glb: glbExportUi, modal: exportPreflightModal } = useExportPreflight();
  // One export at a time: the .glb path awaits its texture encodes, so a
  // second press during the build would start a second one over the same
  // store snapshot.
  const exportBusyRef = useRef(false);
  const [exportBusy, setExportBusy] = useState(false);
  // EXPORT's download, and the popover's smaller button ('alternate'): the
  // same path, differing only in which way out it asks for.
  const runExport = (variant?: 'alternate') => {
    if (exportBusyRef.current) return;
    exportBusyRef.current = true;
    setExportBusy(true);
    void buildShaderExportChecked({
      preflight: askExportPreflight,
      glb: glbExportUi,
      delivery: 'download',
      // The ONE surface that honours the popover's rows; NEW and the Work
      // folder are saves of the document and pass 'whole' and no model mode
      // (the dropped model, whatever is shown).
      scope: exportAllNodes ? 'whole' : 'connected',
      model: 'shown',
      ...(variant ? { variant } : {}),
    })
      .then((bundle) => {
        if (bundle) downloadShader(bundle);
      })
      .finally(() => {
        exportBusyRef.current = false;
        setExportBusy(false);
      });
  };

  // Feedback composer. Local state rather than a store field: it is transient
  // UI opened from exactly one place, and the modal portals itself to
  // document.body so nothing here constrains where it paints.
  const [feedbackOpen, setFeedbackOpen] = useState(false);

  // Eval mode only: EXPORT asks "finished or continuing?" before it ends the
  // study session (see eval/EvalFinishModal). Inert in the normal app.
  const [evalFinishOpen, setEvalFinishOpen] = useState(false);

  // Palette manager — same precedent as the feedback composer above, and for
  // the same two reasons. The store-queue pattern (CsvImportModal,
  // LimitModal) exists because those dialogs are raised by non-UI code and can
  // stack; this one has a single button and no queue.
  const [palettesOpen, setPalettesOpen] = useState(false);
  // Palette files picked with an Import button (utils/paletteImportRequest.ts):
  // the dialog opens and reads each as its own "Open file" does.
  const [paletteFiles, setPaletteFiles] = useState<File[]>([]);
  useEffect(() => {
    const onFile = (e: Event) => {
      const file = paletteFileOf(e);
      if (!file) return;
      setPaletteFiles((q) => [...q, file]);
      setPalettesOpen(true);
    };
    window.addEventListener(PALETTE_FILE_EVENT, onFile);
    return () => window.removeEventListener(PALETTE_FILE_EVENT, onFile);
  }, []);
  const takePaletteFiles = useCallback(() => setPaletteFiles([]), []);

  // VR bench popover (desktop builds only — the button is behind
  // __FS_DESKTOP__, so this state is inert on the web).
  const [vrOpen, setVrOpen] = useState(false);
  const [vrInfo, setVrInfo] = useState<BenchServerInfo | null>(null);
  const [vrBusy, setVrBusy] = useState(false);
  const [vrError, setVrError] = useState<string | null>(null);
  const vrRef = useRef<HTMLDivElement>(null);

  const handleNameChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setShaderName(e.target.value);
    },
    [setShaderName]
  );

  // Close the contact popover on outside click or Escape
  useDismiss(contactOpen, setContactOpen, [popoverRef, brandRef]);

  // Close the Local (desktop download) dropdown on outside click or Escape.
  // One wrapper ref covers both the trigger and the popover.
  useDismiss(localOpen, setLocalOpen, [localRef]);

  // Close the export-settings popover on outside click or Escape.
  useDismiss(exportOpen, setExportOpen, [exportRef]);

  useLongPress(exportBtnRef, () => {
    armClickLatch(suppressExportClickRef);
    setExportOpen(true);
  });

  // Close the VR bench popover on outside click or Escape (the server keeps
  // running — closing the panel must not interrupt a bench on the headset).
  useDismiss(vrOpen, setVrOpen, [vrRef]);

  // Re-sync with the actual server state each time the panel opens — the
  // Rust side owns the truth (e.g. after a failed start or an app reload).
  useEffect(() => {
    if (!vrOpen || !__FS_DESKTOP__) return;
    invokeDesktop<BenchServerInfo | null>('bench_server_status')
      .then(setVrInfo)
      .catch(() => {
        /* bridge unavailable — keep whatever we last knew */
      });
  }, [vrOpen]);

  const startVrServer = useCallback(() => {
    setVrBusy(true);
    setVrError(null);
    invokeDesktop<BenchServerInfo>('bench_server_start')
      .then(setVrInfo)
      .catch((e) => setVrError(errorText(e)))
      .finally(() => setVrBusy(false));
  }, []);

  const stopVrServer = useCallback(() => {
    setVrBusy(true);
    setVrError(null);
    invokeDesktop<void>('bench_server_stop')
      .then(() => setVrInfo(null))
      .catch((e) => setVrError(errorText(e)))
      .finally(() => setVrBusy(false));
  }, []);

  // Stable identity: the modal binds its Escape listener against this.
  const closeFeedback = useCallback(() => setFeedbackOpen(false), []);
  const closeEvalFinish = useCallback(() => setEvalFinishOpen(false), []);
  /** Finish → the questionnaire; the package is built when it is submitted. */
  const finishEvalSession = useCallback(() => {
    setEvalFinishOpen(false);
    setFeedbackOpen(true);
  }, []);
  const closePalettes = useCallback(() => setPalettesOpen(false), []);

  // ── Right-click preferences popup ─────────────────────────────────────────
  // The toolbar's own context menu. It exists for `trackpadScroll`, which has
  // to be a setting rather than a device sniff (see the store field and
  // NodeEditor's wheel handler for why guessing was tried and reverted), and is
  // the natural home for any later app-wide input preference.
  const [prefsAt, setPrefsAt] = useState<{ x: number; y: number } | null>(null);
  const prefsRef = useRef<HTMLDivElement>(null);
  const trackpadScroll = useAppStore((s) => s.trackpadScroll);
  const setTrackpadScroll = useAppStore((s) => s.setTrackpadScroll);
  const optionalCategories = useAppStore((s) => s.optionalCategories);
  const setOptionalCategory = useAppStore((s) => s.setOptionalCategory);
  const allowManyMaterials = useAppStore((s) => s.allowManyMaterials);
  const setAllowManyMaterials = useAppStore((s) => s.setAllowManyMaterials);
  const nodeGenerator = useAppStore((s) => s.nodeGenerator);
  const setNodeGenerator = useAppStore((s) => s.setNodeGenerator);
  // The generator's switch row, and — while it is not off — the row that opens it.
  const generatorRow = !isEvalMode() && !isEmbedMode() && NODE_GENERATOR_BUILD;
  const generatorOn = nodeGenerator !== 'off';
  // One row per setting: the wheel mode, the optional categories, the GLB row,
  // and the generator's two when they are drawn.
  const prefsRows = 1 + OPTIONAL_CATEGORIES.length + 1
    + (generatorRow ? 1 : 0) + (generatorRow && generatorOn ? 1 : 0);
  const closePrefs = useCallback(() => setPrefsAt(null), []);
  useDismiss(prefsAt != null, closePrefs, [prefsRef]);
  const openGenerator = useCallback(() => {
    setPrefsAt(null);
    useAppStore.getState().openGenerator();
  }, []);

  const openPrefs = useCallback((e: React.MouseEvent) => {
    // Only a right-click on the bar's own DOM. The dialogs this component
    // mounts (Feedback, SUS, the study finish, Palettes, the export pre-flight)
    // are portalled to <body> but stay React children of the bar, so React
    // bubbles THEIR contextmenu here: the native menu was cancelled and the
    // popover opened unseen under the dialog (measured 2026-10-11). Before
    // preventDefault, so the native menu survives.
    if (!e.currentTarget.contains(e.target as Node)) return;
    // Never steal a right-click that already means something else (see
    // prefsClaimedElsewhere for the list and why).
    if (prefsClaimedElsewhere(e.target as HTMLElement | null)) return;
    e.preventDefault();
    setPrefsAt({ x: e.clientX, y: e.clientY });
  }, []);

  // ── Narrow-window overflow ────────────────────────────────────────────────
  // Below a certain width the right cluster stops fitting and the toolbar
  // simply overflows (the centre's name field is the only flexible child and
  // it bottoms out at its min-width). Rather than pick a breakpoint, MEASURE:
  // the needed width differs between the web and desktop builds (SC + Download
  // app vs VR) and between languages, so a media query would be wrong for
  // three of those four combinations. `foldOverflow` owns the hysteresis —
  // collapsing removes the very overflow that triggered it, so the expand
  // threshold has to be captured while the bar is still expanded.
  const barRef = useRef<HTMLDivElement>(null);
  // Touch has no second button, and this list is the ONLY way to switch the
  // optional categories on — so a sustained press anywhere on the bar opens
  // it, the EXPORT and reload precedents. Same guard as the right-click, so a
  // hold on the name field or on EXPORT still belongs to them. A plain ref is
  // fine here (the reload button needs its element in STATE because React
  // re-parents it into the ☰ menu; the bar itself never moves). Mouse presses
  // are ignored by the hook, so a desktop left-button hold never opens it.
  useLongPress(barRef, (target, x, y) => {
    if (prefsClaimedElsewhere(target)) return;
    setPrefsAt({ x, y });
  });
  const [overflow, setOverflow] = useState(OVERFLOW_INITIAL);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useDismiss(menuOpen, setMenuOpen, [menuRef]);

  // ── Reload, and its right-click menu ──────────────────────────────────────
  // The menu is the only place a HARD reload is offered: the desktop shell has
  // no browser chrome at all, and an iPad's has no hard-reload gesture.
  const [reloadOpen, setReloadOpen] = useState(false);
  const reloadRef = useRef<HTMLDivElement>(null);
  const suppressReloadClickRef = useRef(false);
  // The BUTTON is held in STATE, not a ref: React unmounts it from the bar and
  // remounts it inside the ☰ menu when the toolbar collapses, and useLongPress
  // keys its listeners on the target's identity — a ref object's identity never
  // changes, so the first collapse would leave the gesture bound to a detached
  // node and silently dead (see the hook).
  const [reloadBtn, setReloadBtn] = useState<HTMLButtonElement | null>(null);
  useDismiss(reloadOpen, setReloadOpen, [reloadRef]);
  useLongPress(reloadBtn, () => {
    armClickLatch(suppressReloadClickRef);
    setReloadOpen(true);
  });
  // A popover opened on the bar and then collapsed away (window resize, or a
  // language switch relabelling the chips) would otherwise still be open, so
  // the ☰ would render it with no gesture — worse here than for the other
  // popovers, because one of these rows takes the page down.
  useEffect(() => {
    setReloadOpen(false);
  }, [overflow.collapsed]);

  useEffect(() => {
    const el = barRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () =>
      setOverflow((s) => foldOverflow(s, { clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
    // `language` is a dependency because switching it relabels several chips
    // (and the EXPORT/name row), which changes the natural width without
    // changing the element's own box — so no resize is observed.
  }, [language]);

  // Re-measure after a collapse/expand commits: the observer fires on the
  // toolbar's own box, which does NOT change when its children do, so the
  // expanded-again bar would never learn that it overflows.
  useLayoutEffect(() => {
    const el = barRef.current;
    if (!el) return;
    setOverflow((s) => foldOverflow(s, { clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }));
  }, [overflow.collapsed, language]);

  // Nothing to keep open once the buttons are back on the bar.
  useEffect(() => {
    if (!overflow.collapsed) setMenuOpen(false);
  }, [overflow.collapsed]);

  const handleCopy = useCallback(async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      // Auto-revert the "Copied" label so the next copy still gives feedback
      window.setTimeout(() => {
        setCopiedKey((k) => (k === key ? null : k));
      }, 1500);
    } catch {
      // Clipboard API can fail in insecure contexts; silent fallback is fine here
    }
  }, []);

  // The right cluster's collapsible half: on the bar, or inside the ☰ menu.
  const collapsible = (
    <>
      {/* Reload. Left-click reloads; right-click — or a sustained press on
          touch, where there is no second button — opens the two-item menu,
          which is the only place a HARD reload is offered.

          Safe to offer without a confirm: the graph autosaves to fs:graph
          (and every UI pref to its own key), and the dropped preview mesh is
          mirrored to IndexedDB (previewMeshCache.ts), so a reload restores
          the session rather than discarding it. The tooltip used to warn
          that the model was lost; that stopped being true when the mesh
          cache landed.

          The wrapper carries `.toolbar__local` — the app's generic anchored-
          popover class — which buys three things at once: `position:
          relative` for the popover, the `.toolbar__overflow-menu
          .toolbar__local-popover` re-anchoring that keeps it from opening on
          top of its own trigger inside the ☰, and the dark-theme shadow rule
          (an explicit selector list, so a bespoke class would render a flat
          patch on dark chrome — invisible in the light theme it is built
          in). It is also already in openPrefs' right-click guard. */}
      <div className="toolbar__local toolbar__reload-wrap" ref={reloadRef}>
        <button
          type="button"
          ref={setReloadBtn}
          className="toolbar__sc-link toolbar__refresh"
          onClick={() => {
            if (consumeClickLatch(suppressReloadClickRef)) return;
            window.location.reload();
          }}
          onContextMenu={(e) => {
            // preventDefault only, like EXPORT's: the bar-root handler is
            // kept off this subtree by the `.toolbar__local` guard, so there
            // is nothing to stopPropagation for.
            e.preventDefault();
            setReloadOpen((o) => !o);
          }}
          title={`${t('Reload the page', language)}. ${t('Right-click for a hard reload.', language)}`}
          aria-label={t('Reload the page', language)}
          aria-haspopup="menu"
          aria-expanded={reloadOpen}
        >
          {/* Inline SVG, not a glyph: the app self-hosts a woff2 SUBSET of
              Inter, so ↻/⟳ are not guaranteed to be in the font offline. */}
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M17.65 6.35A7.96 7.96 0 0 0 12 4a8 8 0 1 0 7.73 10h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z" />
          </svg>
        </button>
        {reloadOpen && (
          <div
            className="toolbar__local-popover toolbar__reload-popover"
            role="menu"
            aria-label={t('Reload', language)}
          >
            <div className="toolbar__local-header">
              <span className="toolbar__contact-label">{t('Reload', language)}</span>
            </div>
            {/* One line each, explanation on hover via the app-wide
                TooltipLayer — the rule the Add-node menu and the input-
                settings popup follow. */}
            <button
              type="button"
              role="menuitem"
              className="toolbar__local-row toolbar__reload-row"
              onClick={() => {
                setReloadOpen(false);
                window.location.reload();
              }}
              title={t('The same as clicking the button.', language)}
            >
              <span>{t('Reload', language)}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="toolbar__local-row toolbar__reload-row"
              onClick={() => {
                setReloadOpen(false);
                hardReload();
              }}
              title={t('Fetch the page again instead of reusing the browser\u2019s cached copy — use this after an update if the app looks stale. Files loaded alongside the page may still come from the cache.', language)}
            >
              <span>{t('Hard reload', language)}</span>
            </button>
            <div className="toolbar__local-note">
              {t('Your shader, its settings and a dropped model are all saved — either option restores them.', language)}
            </div>
          </div>
        )}
      </div>
      {/* The intro window again — the slides FastShaders opens with
          (src/intro/). In a study session too, which shows it after Agree
          (`introInStudy`). */}
      {(!isEvalMode() || introInStudy(evalTask())) && (
        <button
          type="button"
          className="toolbar__sc-link toolbar__intro"
          onClick={() => openIntro('toolbar')}
          aria-haspopup="dialog"
          title={t('Intro — how FastShaders works, in short animated hints', language)}
          aria-label={t('Open the intro', language)}
        >
          i
        </button>
      )}
      {/* Desktop opens Podest as a REAL second app window (a Rust command —
          see src-tauri/src/podest_window.rs); the web build keeps the plain
          new-tab anchor. `target="_blank"` is meaningless inside a Tauri
          webview — neither WKWebView nor WebView2 honours it without a host
          handler — so the shared anchor was simply inert on desktop. Branch
          on the whole ELEMENT rather than just the handler: an <a href> with
          a click-preventing onClick still shows a bogus status-bar URL and
          still offers "Open in new window" on right-click. */}
      {__FS_DESKTOP__ ? (
        <button
          type="button"
          className="toolbar__sc-link"
          onClick={() => {
            invokeDesktop<void>('podest_open').catch((e) =>
              // No toast surface up here, and a silent no-op is exactly the
              // failure this replaces — the console line is at least a thread
              // to pull. A second click re-focuses rather than erroring.
              console.error('Could not open the Podest window:', errorText(e)),
            );
          }}
          title={t('Open Podest in a separate window — full-screen shader player (drop .js/.tsl shaders, .glb models, .zip)', language)}
          aria-label={t('Open Podest', language)}
        >
          P
        </button>
      ) : (
        <a
          className="toolbar__sc-link"
          href={`${import.meta.env.BASE_URL}podest.html`}
          target="_blank"
          rel="noreferrer noopener"
          title={t('Open Podest — full-screen shader player (drop .js/.tsl shaders, .glb models, .zip)', language)}
          aria-label={t('Open Podest', language)}
        >
          P
        </a>
      )}
      {/* ShaderCarousel is WebGPU-only and excluded from the FS_DESKTOP
          webview bundle — the link would 404 there. The desktop build
          instead ships it as a Tauri resource and serves it over LAN for
          headsets: the VR popover below. */}
      {!__FS_DESKTOP__ && (
        <a
          className="toolbar__sc-link"
          href={`${import.meta.env.BASE_URL}ShaderCarousel/`}
          target="_blank"
          rel="noreferrer noopener"
          title={t('Open ShaderCarousel — viewer & benchmark suite', language)}
          aria-label={t('Open ShaderCarousel', language)}
        >
          SC
        </a>
      )}
      {/* Language (English ⇄ Latvian; Latvian is a display-only overlay —
          see src/i18n). Like every setting button it shows the language that
          is ON ("LV" while Latvian is on; owner, 2026-11-26), a click
          switches and a right-click lists both (SettingButton, which the
          bar's own right-click menu leaves alone: `.fs-setting` in
          prefsClaimedElsewhere). Its accessible name says the state, so it
          carries no `aria-pressed`: a two-language state is not a press. */}
      <SettingButton
        options={LANGUAGE_OPTIONS}
        value={language}
        onSelect={setLanguage}
        menuLabel={t('Language', language)}
        className="toolbar__sc-link toolbar__lang"
        title={languageTitle(language)}
        aria-label={`${t('Language', language)}: ${language === 'lv' ? 'latviešu' : 'English'}`}
      >
        {language === 'lv' ? 'LV' : 'EN'}
      </SettingButton>
      {/* Inside the desktop app, offering a download of itself makes no
          sense — __FS_DESKTOP__ builds hide the button. */}
      {!__FS_DESKTOP__ && (
        <div className="toolbar__local" ref={localRef}>
          <button
            type="button"
            className="toolbar__sc-link"
            onClick={() => setLocalOpen((o) => !o)}
            aria-haspopup="menu"
            aria-expanded={localOpen}
            title={t('Download the offline desktop app (Windows / macOS)', language)}
          >
            {t('Download app', language)}
          </button>
          {localOpen && (
            <div
              className="toolbar__local-popover"
              role="menu"
              aria-label={t('Download desktop app', language)}
            >
              <div className="toolbar__local-header">
                <span className="toolbar__contact-label">{t('Desktop app', language)}</span>
                <span className="toolbar__version">v{__APP_VERSION__}</span>
              </div>
              {DESKTOP_DOWNLOADS.map((d) => (
                <a
                  key={d.key}
                  className="toolbar__local-row"
                  href={releaseDownloadUrl(d.file)}
                  role="menuitem"
                  onClick={() => setLocalOpen(false)}
                >
                  <span className="toolbar__local-os">{d.os}</span>
                  <span className="toolbar__local-detail">{t(d.detail, language)}</span>
                </a>
              ))}
              <div className="toolbar__local-note">
                {t('Runs fully offline. Rebuilt automatically with every release.', language)}
              </div>
            </div>
          )}
        </div>
      )}
      {__FS_DESKTOP__ && (
        <div className="toolbar__local" ref={vrRef}>
          <button
            type="button"
            className="toolbar__sc-link"
            onClick={() => setVrOpen((o) => !o)}
            aria-haspopup="dialog"
            aria-expanded={vrOpen}
            title={t('Benchmark on a VR headset — serve ShaderCarousel over your local network', language)}
          >
            VR
          </button>
          {vrOpen && (
            <div
              className="toolbar__local-popover toolbar__vr-popover"
              role="dialog"
              aria-label={t('Headset benchmark server', language)}
            >
              <div className="toolbar__local-header">
                <span className="toolbar__contact-label">{t('Headset benchmark', language)}</span>
                {vrInfo && <span className="toolbar__vr-live">{t('serving', language)}</span>}
              </div>
              {!vrInfo ? (
                <>
                  <div className="toolbar__local-note toolbar__vr-note">
                    {t('Serves the bundled ShaderCarousel benchmark suite to devices on your Wi-Fi (e.g. a Quest headset). Read-only; nothing else on this machine is exposed.', language)}
                  </div>
                  <button
                    type="button"
                    className="toolbar__vr-action"
                    onClick={startVrServer}
                    disabled={vrBusy}
                  >
                    {t(vrBusy ? 'Starting…' : 'Start LAN server', language)}
                  </button>
                  <div className="toolbar__local-note toolbar__vr-note">
                    {t('Your OS may ask to allow incoming network connections on the first start.', language)}
                  </div>
                </>
              ) : (
                <>
                  <div className="toolbar__local-note toolbar__vr-note">
                    {t('Open on the headset (same network):', language)}
                  </div>
                  <div className="toolbar__vr-url-row">
                    <code className="toolbar__vr-url">{vrInfo.url}</code>
                    <button
                      type="button"
                      className="toolbar__contact-copy"
                      onClick={() => handleCopy('vr-url', vrInfo.url)}
                    >
                      {t(copiedKey === 'vr-url' ? 'Copied' : 'Copy', language)}
                    </button>
                  </div>
                  <div className="toolbar__vr-hint">
                    {/* Split around the <code> runs, one key per text run;
                        each run is translated in place, which Latvian word
                        order allows here. The flag's name stays English —
                        it is what the headset browser's search box shows. */}
                    <strong>{t('Benches won’t start / can’t enter VR?', language)}</strong>{' '}
                    {t('Browsers enable WebXR and WebGPU only on secure origins, and a plain LAN address isn’t one. One-time fix per headset — either:', language)}
                    <ol>
                      <li>
                        {t('In the headset browser open', language)} <code>chrome://flags</code>
                        {t(', search “Insecure origins treated as secure”, add', language)}{' '}
                        <code>
                          http://{vrInfo.ip}:{vrInfo.port}
                        </code>
                        {t(', then relaunch the browser.', language)}
                      </li>
                      <li>
                        {t('Or with USB developer mode:', language)}{' '}
                        <code>
                          adb reverse tcp:{vrInfo.port} tcp:{vrInfo.port}
                        </code>{' '}
                        {t('and open', language)}{' '}
                        <code>http://localhost:{vrInfo.port}/</code>{' '}
                        {t('on the headset instead.', language)}
                      </li>
                    </ol>
                  </div>
                  <button
                    type="button"
                    className="toolbar__vr-action"
                    onClick={stopVrServer}
                    disabled={vrBusy}
                  >
                    {t(vrBusy ? 'Stopping…' : 'Stop server', language)}
                  </button>
                </>
              )}
              {vrError && <div className="toolbar__vr-error">{vrError}</div>}
            </div>
          )}
        </div>
      )}
      {/* App-wide dark/light toggle (moved here from the code panel's tab
          bar) — still the ONE dark-mode control: themes Monaco AND stamps
          data-theme on <html> via setCodeEditorTheme. It shows the mode that
          is ON (☾ dark, ☼ light; owner, 2026-11-26), a right-click lists
          both. */}
      <SettingButton
        options={[
          { value: 'vs', label: t('Light mode', language) },
          { value: 'vs-dark', label: t('Dark mode', language) },
        ]}
        value={isDark ? 'vs-dark' : 'vs'}
        onSelect={setCodeEditorTheme}
        menuLabel={t('Appearance', language)}
        className="toolbar__sc-link toolbar__theme-toggle"
        title={`${t(isDark ? 'Dark mode' : 'Light mode', language)}. ${t(isDark ? 'Switch to light mode' : 'Switch to dark mode', language)}. ${t('Right-click: all options.', language)}`}
        aria-label={`${t('Appearance', language)}: ${t(isDark ? 'Dark mode' : 'Light mode', language)}`}
      >
        {isDark ? '☾' : '☼'}
      </SettingButton>
    </>
  );

  return (
    <div className="toolbar" ref={barRef} onContextMenu={openPrefs}>
      <div className="toolbar__left">
        <button
          ref={brandRef}
          type="button"
          className="toolbar__brand"
          onClick={() => setContactOpen((o) => !o)}
          aria-haspopup="dialog"
          aria-expanded={contactOpen}
          title={t('About / Contact', language)}
        >
          FastShaders
        </button>
        <span className="toolbar__version">v{__APP_VERSION__}</span>
        {contactOpen && (
          <div
            ref={popoverRef}
            className="toolbar__contact-popover"
            role="dialog"
            aria-label={t('Contact', language)}
          >
            {/* The desktop app updates itself from here (UpdateRow.tsx): the
                first row, so the version and its check are the first thing the
                header opens. `__FS_DESKTOP__ &&` keeps the module out of the
                web bundle, as for WorkFolder below. */}
            {__FS_DESKTOP__ && <UpdateRow language={language} />}
            <div className="toolbar__contact-label">{t('Author', language)}</div>
            <div className="toolbar__contact-name">{CONTACT.name}</div>
            <div className="toolbar__contact-row">
              <a
                className="toolbar__contact-link"
                href={`mailto:${CONTACT.email}`}
              >
                {CONTACT.email}
              </a>
              <button
                type="button"
                className="toolbar__contact-copy"
                onClick={() => handleCopy('email', CONTACT.email)}
              >
                {copiedKey === 'email' ? t('Copied', language) : t('Copy', language)}
              </button>
            </div>
            <div className="toolbar__contact-row">
              <a
                className="toolbar__contact-link"
                href={CONTACT.websiteUrl}
                target="_blank"
                rel="noreferrer noopener"
              >
                {CONTACT.website}
              </a>
              <button
                type="button"
                className="toolbar__contact-copy"
                onClick={() => handleCopy('web', CONTACT.websiteUrl)}
              >
                {copiedKey === 'web' ? t('Copied', language) : t('Copy', language)}
              </button>
            </div>
            <div className="toolbar__contact-funding">
              {t(
                'This research was supported by the project No. 1.1.1.8/1/24/I/001 VeA and ViA Doctoral Grants, co-funded by the European Union (European Regional Development Fund) and the Latvian state budget within the European Union Cohesion Policy Programme 2021–2027.',
                language,
              )}
            </div>
            <div className="toolbar__contact-logos">
              <img
                className="toolbar__contact-logo toolbar__contact-logo--eu"
                src={`${import.meta.env.BASE_URL}images/logo-eu-cofunded.svg`}
                alt={t('Co-funded by the European Union', language)}
                title={t('Co-funded by the European Union (European Regional Development Fund)', language)}
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                }}
              />
              <img
                className="toolbar__contact-logo toolbar__contact-logo--nap"
                src={`${import.meta.env.BASE_URL}images/logo-nap2027.svg`}
                alt={t('National Development Plan 2027 (Nacionālais attīstības plāns 2027)', language)}
                title={t('National Development Plan 2027 (Nacionālais attīstības plāns 2027)', language)}
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                }}
              />
              <img
                className="toolbar__contact-logo"
                src={`${import.meta.env.BASE_URL}images/logo-via.svg`}
                alt={t('Vidzeme University of Applied Sciences (ViA)', language)}
                title={t('Vidzeme University of Applied Sciences (ViA)', language)}
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                }}
              />
            </div>
            {/* Credits: the work FastShaders is built on, after the funders.
                Names are proper nouns and stay as written; only the row
                labels translate. The full licence notices are
                public/THIRD-PARTY-NOTICES.txt, which ships with every build —
                linked on the web only: a `target="_blank"` anchor is inert
                in the desktop webview (see the Podest button). */}
            <div className="toolbar__contact-label toolbar__contact-label--credits">{t('Credits', language)}</div>
            <dl className="toolbar__contact-credits">
              {CREDITS.filter((c) => !c.desktopOnly || __FS_DESKTOP__).map((c) => (
                <div key={c.label} className="toolbar__contact-credit">
                  <dt>{t(c.label, language)}</dt>
                  <dd>{c.names}</dd>
                </div>
              ))}
            </dl>
            {!__FS_DESKTOP__ && (
              <a
                className="toolbar__contact-link"
                href={`${import.meta.env.BASE_URL}THIRD-PARTY-NOTICES.txt`}
                target="_blank"
                rel="noreferrer noopener"
              >
                {t('All licences', language)}
              </a>
            )}
          </div>
        )}
      </div>
      <div className="toolbar__center">
        <span className="toolbar__name-label">{t('Name:', language)}</span>
        <input
          className="toolbar__name-input"
          type="text"
          value={shaderName}
          onChange={handleNameChange}
          placeholder={t('Shader name...', language)}
          spellCheck={false}
        />
        <div className="toolbar__export-wrap" ref={exportRef}>
          {/* No aria-haspopup here: the button's ACTIVATION is the download —
              announcing a popup that Enter/Space never opens would send a
              screen-reader user into an unexpected file download. */}
          <button
            ref={exportBtnRef}
            type="button"
            className="toolbar__export"
            onClick={() => {
              if (consumeClickLatch(suppressExportClickRef)) return;
              // In a study session EXPORT is the natural "I'm done" button, so
              // it opens the finish dialog instead of quietly downloading a
              // bare shader — the participant's package is assembled at the
              // end of the questionnaire and carries this shader inside it.
              // This branch must stay ABOVE the export pre-flight: the study
              // Submit never shows N1 (N4 covers the upload).
              if (isEvalMode()) {
                setEvalFinishOpen(true);
                return;
              }
              runExport();
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              setExportOpen((o) => !o);
            }}
            aria-busy={exportBusy || undefined}
            title={
              isEvalMode()
                ? t('Finish the session: a short questionnaire, then your shader and session data are submitted', language)
                : exportFormat === 'glb'
                  ? `${fillTemplate(t(GLB_EXPORT_KEYS.exportTitleGlb, language), { file: glbFile })}. ${t('Right-click for export settings.', language)}`
                  : `${t('Download the shader — .js with the FastShaders project embedded (drag it back in to continue); becomes a .zip with the image and 3D-model files alongside when the graph embeds images or a custom 3D model is shown in the preview', language)}. ${exportWhyNotGlb ? `${exportWhyNotGlb} ` : ''}${t('Right-click for export settings.', language)}`
            }
          >
            {/* A study session names the button for what it does there. */}
            {isEvalMode() ? t('End Test', language) : t('Export', language)}
          </button>
          {exportOpen && (
            <div
              className="toolbar__local-popover toolbar__export-popover"
              role="dialog"
              aria-label={t('Export settings', language)}
            >
              <div className="toolbar__local-header">
                <span className="toolbar__contact-label">{t('Export settings', language)}</span>
              </div>
              {/* The smaller button: the OTHER way out, for this one export
                  (engine/exportModel.ts `exportAlternate`). EXPORT itself is
                  contextual — a packable model on screen exports as the .glb
                  (an OBJ converted into one), a built-in shape as the shader
                  file — so this is "Export .zip" beside a model ("Export .obj
                  + shader + images" beside an OBJ, owner 2026-12-01) and
                  "Export with model" beside a shape, and absent when there is
                  no other way (a splat already exports as the .zip with it).
                  Never in a study session: EXPORT opens the finish dialog
                  there.

                  No prose in the popover: each row's explanation is its
                  TOOLTIP (TooltipLayer reads the title). An inactive input is
                  therefore `aria-disabled` with a guarded onChange, never
                  `disabled`: WebKit drops the tooltip of a disabled control. */}
              {exportAlt !== null && (
                <button
                  type="button"
                  className="toolbar__export-alt"
                  aria-busy={exportBusy || undefined}
                  title={
                    exportAlt === 'with-model'
                      ? fillTemplate(t('Download a .zip: the shader with {name} as an .obj file under models/, tessellated exactly as the preview shows it. EXPORT itself downloads the shader alone.', language), { name: shownName })
                      : fillTemplate(t('Download a .zip instead of the .glb: the shader file with {name} under models/ and its images as files — for pages that load the shader and the model separately.', language), { name: shownName })
                  }
                  onClick={() => {
                    setExportOpen(false);
                    runExport('alternate');
                  }}
                >
                  {exportAlt === 'with-model'
                    ? fillTemplate(t('Export with model ({name})', language), { name: shownName })
                    : shownForExport?.kind === 'dropped' && shownForExport.mesh.kind === 'obj'
                      ? t('Export .obj + shader + images', language)
                      : t('Export .zip', language)}
                </button>
              )}
              {/* A study session keeps its "Export model" checkbox: the study
                  package carries the dropped model, shown or not, unless it is
                  unticked here (`exportIncludeMesh`, the document rule). */}
              {isEvalMode() && (
                <label
                  className={`toolbar__export-check${previewMesh ? '' : ' toolbar__export-check--off'}`}
                  title={
                    previewMesh
                      ? t('The model ships inside the export .zip under models/ — untick to export the shader alone.', language)
                      : t('No custom 3D model is loaded — drop a .obj/.glb/.gltf model or a .splat/.spz/.ply/.ksplat splat onto the 3D preview first.', language)
                  }
                >
                  <input
                    type="checkbox"
                    checked={exportIncludeMesh}
                    aria-disabled={!previewMesh || undefined}
                    onChange={(e) => {
                      if (previewMesh) setExportIncludeMesh(e.target.checked);
                    }}
                  />
                  <span>
                    {t('Export model', language)}
                    {previewMesh ? ` (${previewMesh.name})` : ''}
                  </span>
                </label>
              )}
              {/* What the file carries (engine/exportGraph.ts). Not in a
                  study session: EXPORT opens the finish dialog there, and the
                  study package always carries the whole canvas. */}
              {!isEvalMode() && (
                <label
                  className="toolbar__export-check"
                  title={t(
                    'Unticked, EXPORT carries only the nodes that feed an Output — the shader as it renders. Tick to export every node, so the file reopens exactly like this canvas. After you type or apply code in the code panel, every node is exported.',
                    language,
                  )}
                >
                  <input
                    type="checkbox"
                    checked={exportAllNodes}
                    onChange={(e) => setExportAllNodes(e.target.checked)}
                  />
                  <span>
                    {t('Include unconnected nodes', language)}
                    {unconnectedCount > 0 ? ` (${unconnectedCount})` : ''}
                  </span>
                </label>
              )}
              {/* The KTX2 copies (Phase 8). Rendered only where an ENCODER is
                  registered — no build ships one yet, so today this row does
                  not exist — and never in a study session. The format gate is
                  aria-disabled rather than `disabled`: WebKit drops a disabled
                  control's title, and the title is the explanation. */}
              {hasKtx2Encoder() && !isEvalMode() && (
                <label
                  className={`toolbar__export-check${exportFormat === 'glb' ? '' : ' toolbar__export-check--off'}`}
                  title={t(
                    exportFormat === 'glb' ? GLB_EXPORT_KEYS.ktx2RowNote : GLB_EXPORT_KEYS.ktx2RowGlbOnly,
                    language,
                  )}
                >
                  <input
                    type="checkbox"
                    checked={exportKtx2}
                    aria-disabled={exportFormat !== 'glb'}
                    onChange={(e) => setExportKtx2(e.target.checked)}
                  />
                  <span>{t(GLB_EXPORT_KEYS.ktx2Row, language)}</span>
                </label>
              )}
            </div>
          )}
        </div>
        {/* Desktop-only: the native-folder Save/load control. The web build
            can't offer it — see work_folder.rs for why the webview FS APIs
            don't cover this. */}
        {__FS_DESKTOP__ && <WorkFolder />}
        {/* …but the web build still SHOWS it, inert, so the capability is
            discoverable instead of invisible — otherwise nothing on the site
            hints that the desktop app can keep a folder of shaders.

            Inlined here rather than as a branch inside WorkFolder.tsx on
            purpose: `__FS_DESKTOP__ && <WorkFolder />` is what keeps that whole
            module (and its Tauri bridge calls) out of the web bundle, and
            importing it for the disabled case would undo the tree-shake.

            aria-disabled, NOT the `disabled` attribute: a genuinely disabled
            control doesn't reliably surface its native `title` (WebKit skips
            the tooltip entirely), and here the tooltip is the whole point of
            rendering the button at all. No onClick, so it stays inert. */}
        {!__FS_DESKTOP__ && (
          <button
            type="button"
            className="toolbar__sc-link toolbar__wf-link toolbar__wf-link--unavailable"
            aria-disabled="true"
            title={t('Only in the desktop app: keep your shaders in a folder on your computer — Save writes the current one there, and the list reopens any of them.', language)}
          >
            {t('Work folder', language)}
          </button>
        )}
        {/* Palettes sit in the CENTRE cluster, beside the name and Export,
            because a palette is part of the shader — it saves with it, rides
            the project block and travels inside the exported file. The right
            cluster is app chrome (reload, theme, language, downloads), which
            is a different kind of thing.

            The dialog exists at all because the colour-picker popover cannot
            host management: it only renders on an Output channel that is both
            exposed and unwired, so on a finished shader it is frequently not
            on screen. */}
        <button
          type="button"
          className="toolbar__sc-link"
          onClick={() => setPalettesOpen(true)}
          aria-haspopup="dialog"
          aria-expanded={palettesOpen}
          title={t('Colour palettes for this shader — duplicate a built-in one, save the colours you are using, import or export them', language)}
        >
          {t('Palettes', language)}
        </button>
      </div>
      <div className="toolbar__right">
        {/* Everything from the reload button through the theme toggle is
            COLLAPSIBLE: below the measured width these move into the ☰ menu
            below, rendered from this same fragment so the two states cannot
            drift. Deliberately NOT collapsible, and therefore outside it: the
            EVAL badge (visible by design — covert recording is what the
            study's ethics posture forbids) and the feedback "!" (the one loud
            control in the chrome, and in eval mode the FINISH button the
            consent screen told the participant to press). Hiding either behind
            a menu on a small window would defeat the reason each exists. */}
        {overflow.collapsed ? (
          <div className="toolbar__overflow" ref={menuRef}>
            <button
              type="button"
              className="toolbar__sc-link toolbar__overflow-btn"
              onClick={() => setMenuOpen((o) => !o)}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              title={t('More tools', language)}
              aria-label={t('More tools', language)}
            >
              {/* Inline SVG for the same reason the reload icon is one: the
                  app self-hosts a woff2 SUBSET of Inter, so ☰ is not
                  guaranteed to be in the font offline. */}
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M3 5h18v2.4H3zm0 5.8h18v2.4H3zm0 5.8h18V19H3z" />
              </svg>
            </button>
            {menuOpen && (
              <div
                className="toolbar__overflow-menu"
                role="menu"
                aria-label={t('More tools', language)}
              >
                {collapsible}
              </div>
            )}
          </div>
        ) : collapsible}
        {/* Eval mode is VISIBLE by design: covert recording is what the study's
            ethics posture forbids, so the badge stays for the whole session. */}
        {isEvalMode() && (
          <span
            className="toolbar__eval-badge"
            title={t('Study session — your actions in the editor are being recorded', language)}
          >
            EVAL
          </span>
        )}
        {/* Feedback — the one deliberately loud control in the chrome. Sits in
            the far corner and is the only red thing in the toolbar, so a user
            who hit a wall can find it without hunting. Composes a report and
            hands it to the user's mail client; nothing is uploaded (see
            utils/feedbackReport.ts for why a hosted form is not an option).
            In EVAL mode the same button ends the study session instead: it
            opens the SUS questionnaire (see src/eval/) — the consent screen
            told the participant this is the finish control. */}
        <button
          type="button"
          className="toolbar__sc-link toolbar__feedback"
          onClick={() => setFeedbackOpen(true)}
          aria-haspopup="dialog"
          aria-expanded={feedbackOpen}
          title={
            isEvalMode()
              ? t('Finish the session and answer the questionnaire', language)
              : t('Send feedback — report a problem or suggest an improvement', language)
          }
          aria-label={
            isEvalMode() ? t('Finish and answer the questionnaire', language) : t('Send feedback', language)
          }
        >
          !
        </button>
      </div>
      {/* Suspense fallback is null on purpose: both are closed modals for as
          long as the chunk is in flight, so there is nothing to stand in for. */}
      {isEvalMode() && (
        <Suspense fallback={null}>
          <EvalFinishModal
            open={evalFinishOpen}
            onContinue={closeEvalFinish}
            onFinish={finishEvalSession}
          />
        </Suspense>
      )}
      {isEvalMode() ? (
        <Suspense fallback={null}>
          <SusModal open={feedbackOpen} onClose={closeFeedback} />
        </Suspense>
      ) : (
        <FeedbackModal open={feedbackOpen} onClose={closeFeedback} />
      )}
      <PalettesModal
        open={palettesOpen}
        onClose={closePalettes}
        importFiles={paletteFiles}
        onImportFilesTaken={takePaletteFiles}
      />
      {exportPreflightModal}
      {prefsAt && (
        <div
          ref={prefsRef}
          className="toolbar__prefs-popover"
          role="menu"
          // "Settings", not the "Input settings" the removed heading said: the
          // list now holds the two library switches beside the trackpad one,
          // and an accessible name that only fits its first row misnames the
          // other two to a screen reader.
          aria-label={t('Settings', language)}
          // Positioned at the pointer, so it reads as that click's menu. Fixed,
          // not absolute: the toolbar is the containing block and clamping
          // against it would fight the bar's own horizontal scroll-free layout.
          // The right/bottom clamps keep it on screen near the far corner,
          // where the right cluster lives.
          style={{
            left: Math.min(prefsAt.x, window.innerWidth - PREFS_W - 8),
            top: Math.min(prefsAt.y, window.innerHeight - prefsHeight(prefsRows) - 8),
          }}
        >
          {/* A plain LIST of settings — no heading (it went 2026-09-04: the
              popover is the toolbar's own context menu, and a title over three
              checkboxes was a row that did nothing). Each explanation is the
              row's `title`, picked up by the app-wide TooltipLayer — the same
              "one line you scan, the detail arrives on hover" rule the Add-node
              menu follows. It sits on the LABEL, which wraps both the box and
              the text, so either half raises it (TooltipLayer resolves its
              host with closest('[title]')). */}
          <label
            className="toolbar__prefs-row"
            title={
              trackpadScroll
                ? t('Two fingers pan; pinch to zoom.', language)
                : t('The mouse wheel zooms. Turn this on for a trackpad, where two fingers should pan instead.', language)
            }
          >
            <input
              type="checkbox"
              checked={trackpadScroll}
              onChange={(e) => setTrackpadScroll(e.target.checked)}
            />
            <span className="toolbar__prefs-label">{t('Trackpad scrolling', language)}</span>
          </label>
          {/* The optional palette categories (Textures, Distance fields, Presets 2) — OFF
              by default, on for good once ticked. Labelled with the category's
              own tab name (formatCategoryLabel, Latvian-aware), so the switch
              and the tab it summons read as one thing. */}
          {OPTIONAL_CATEGORIES.map((id) => {
            const cat = CATEGORIES.find((c) => c.id === id)!;
            return (
              <label
                key={id}
                className="toolbar__prefs-row"
                title={t(OPTIONAL_CATEGORY_HINTS[id], language)}
              >
                <input
                  type="checkbox"
                  checked={optionalCategories[id]}
                  onChange={(e) => setOptionalCategory(id, e.target.checked)}
                />
                <span className="toolbar__prefs-label">
                  {formatCategoryLabel(cat.label, id, language)}
                </span>
              </label>
            );
          })}
          {/* The GLB import's "Allow more than 10 materials" override (N11).
              The study's clean slate resets it (EvalGate). */}
          <label
            className="toolbar__prefs-row"
            title={fillTemplate(t(ALLOW_MANY_MATERIALS_HINT, language), { limit: GLB_IMPORT_MATERIAL_LIMIT })}
          >
            <input
              type="checkbox"
              checked={allowManyMaterials}
              onChange={(e) => setAllowManyMaterials(e.target.checked)}
            />
            <span className="toolbar__prefs-label">
              {fillTemplate(t('Allow more than {limit} materials', language), { limit: GLB_IMPORT_MATERIAL_LIMIT })}
            </span>
          </label>
          {/* "Suggest AI in search" — on unless unticked; absent in a study
              session, in the embed and on a build that cannot reach a model.
              While ticked, a search that reads as a request offers the
              generator, and the row below opens it empty. */}
          {generatorRow && (
            <label className="toolbar__prefs-row" title={t(NODE_GENERATOR_HINT, language)}>
              <input
                type="checkbox"
                checked={generatorOn}
                onChange={(e) => setNodeGenerator(e.target.checked ? 'on' : 'off')}
              />
              <span className="toolbar__prefs-label">{t('Suggest AI in search', language)}</span>
            </label>
          )}
          {generatorRow && generatorOn && (
            <button
              type="button"
              className="toolbar__prefs-open"
              aria-haspopup="dialog"
              onClick={openGenerator}
            >
              {t('Open the generator…', language)}
            </button>
          )}
        </div>
      )}
      <GeneratorLauncher />
      <BakeLauncher />
    </div>
  );
}
