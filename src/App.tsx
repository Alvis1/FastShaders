import { Suspense, useEffect, useRef, useState } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import {
  useAppStore,
  loadGraph,
  loadSavedGroupsReport,
  persistSavedGroups,
  reportImagesStrippedOnLoad,
  reportOutputSectionsTrimmed,
  type StoredGraph,
  type StoredGroupsReport,
} from './store/useAppStore';
import { AppLayout } from './components/Layout/AppLayout';
import { useSyncEngine } from './hooks/useSyncEngine';
import { isEvalMode } from './eval/evalMode';
import { isEmbedMode } from './embed/embedMode';
import { installFileDropGuard } from './utils/fileDropGuard';
import complexityData from './registry/complexity.json';
import type { AppNode, AppEdge, OutputNodeData, ShaderNodeData } from './types';
import { generateId } from './utils/idGenerator';
import { makeTypedEdge } from './utils/edgeUtils';
import { readStoredViewport } from './utils/viewportMemory';
import { lazyOr } from './utils/lazyOr';
import { startShaderBackups } from './backup/shaderBackups';
import { t } from './i18n';
import { INTRO_OPEN_EVENT, introOpenVia, shouldShowIntro, type IntroVia } from './intro/introGate';
import { evalTask, introInStudy } from './eval/evalTask';
/**
 * The study STYLESHEET stays eager even though every module that draws with it
 * is now lazy, and that is not an oversight.
 *
 * It carries the `/evalp` arm's price suppression — the ONE
 * `:root[data-fs-points='off']` sweep that removes every cost badge and the
 * cost bar — and `main.tsx` stamps that attribute synchronously at boot
 * (`applyEvalTaskFlags`) precisely so no participant in the no-cost-feedback
 * condition ever sees a point figure. Let this ride the lazy chunk and the
 * sweep arrives one fetch AFTER the first paint: the app renders the previous
 * session's canvas with its badges and cost bar intact for as long as the
 * chunk is in flight, which contaminates the condition it exists to create.
 *
 * The cost of keeping it is ~4.9 KB raw / ~1.3 KB gz of class-scoped rules
 * (`.eval-*`, plus that one attribute-gated sweep) folded into the entry
 * stylesheet — inert outside a study session, and nothing next to the ~12 KB
 * chunk of JS the lazy split below actually removes.
 */
import './eval/eval.css';

/**
 * Shown only if the consent chunk itself fails to arrive — a connection drop,
 * or a redeploy swapping the hashed assets mid-session.
 *
 * It has to be LOUD rather than silent, and that is the whole reason this is
 * not a `() => null` fallback: with no consent screen, `startEvalSession`
 * never runs, so `evalLog` no-ops and `cleanSlateForStudy` never fires — the
 * participant would work a full session on the previous user's canvas while
 * nothing at all was recorded, and would find out only when the package came
 * back empty. Inline styles because the study stylesheet (`eval/eval.css`)
 * rides the very chunk that did not load.
 */
function EvalGateUnavailable() {
  const language = useAppStore((s) => s.language);
  return (
    <div
      role="alert"
      style={{
        position: 'fixed',
        inset: 'var(--space-4) 0 auto 0',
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
      {t('The study consent screen could not be loaded, so nothing is being recorded. Reload the page to start the session.', language)}
    </div>
  );
}

/**
 * Study-only UI, kept off every ordinary visitor's boot — the counterpart of
 * the split Toolbar.tsx already makes for the SUS and finish modals, and the
 * last eager JS edge into `src/eval/` (what remains is `evalMode`, three lines
 * of sessionStorage the guard below needs synchronously, and the stylesheet
 * above). EvalGate reaches ConsentModal → DataDisclosureModal, none of which a
 * normal session ever paints.
 *
 * `isEvalMode()` samples sessionStorage ONCE at module init (eval/evalMode.ts),
 * so the guard at the render site stays a plain synchronous boolean: outside a
 * study session the element is never created, React.lazy therefore never starts
 * its import, and the chunk is not even requested.
 */
const EvalGate = lazyOr(
  () => import('./eval/EvalGate').then((m) => m.EvalGate),
  EvalGateUnavailable,
);

/**
 * The SuperWXR embed bridge (embed/EmbedBridge.tsx), a lazy chunk on the same
 * terms as EvalGate: `isEmbedMode()` is sampled once at module init
 * (embed/embedMode.ts), so an ordinary visitor's boot never creates the
 * element and never fetches the chunk — the bridge pulls the import path and
 * the export assembly, which the boot wave must not carry for a feature only an
 * embedding page can use. A chunk that fails to load leaves the host page
 * without its `superwxr:ready`; the host's panel says so itself, and nothing
 * rendered here could reach it.
 */
function EmbedBridgeUnavailable() {
  return null;
}
const EmbedBridge = lazyOr(
  () => import('./embed/EmbedBridge').then((m) => m.EmbedBridge),
  EmbedBridgeUnavailable,
);

/**
 * The intro window, a lazy chunk fetched only on a boot that shows it (the
 * first one, or `?intro`). A failed fetch shows nothing — the intro is
 * optional, and a broken one must never stand in front of the app.
 */
const IntroWindow = lazyOr<{ onClose: () => void; via: IntroVia; study: boolean }>(
  () => import('./intro/IntroWindow').then((m) => m.IntroWindow),
  () => null,
);

/**
 * Covers the app while the desktop room reads its autosave files, so nothing
 * can be clicked or dropped into a store the seed is about to replace. It
 * stops the POINTER only: NodeEditor's shortcuts listen on `window`, so a
 * keystroke still reaches the canvas (an `inert` root would not stop it
 * either), which is why the desktop seed clears the undo history. Its own
 * component, so the language subscription never re-renders App.
 */
function DesktopBootOverlay() {
  const language = useAppStore((s) => s.language);
  return (
    <div
      className="app-boot-overlay"
      role="status"
      aria-live="polite"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {t('Opening your last session…', language)}
    </div>
  );
}

function SyncController() {
  useSyncEngine();
  return null;
}

function createInitialNodes(): { nodes: AppNode[]; edges: AppEdge[] } {
  const costs = complexityData.costs as Record<string, number>;

  const perlinId = generateId();
  const color1Id = generateId();
  const color2Id = generateId();
  const subId = generateId();
  const mixId = generateId();
  const outputId = generateId();

  const nodes: AppNode[] = [
    {
      id: perlinId,
      type: 'preview',
      position: { x: 0, y: 130 },
      data: {
        registryType: 'perlin',
        label: 'Perlin Noise',
        cost: costs.perlin ?? 35,
        values: {
          pos: 'positionGeometry',
          scale: 1.1,
        },
      } as ShaderNodeData,
    },
    {
      id: color1Id,
      type: 'color',
      position: { x: 270, y: 0 },
      data: {
        registryType: 'color',
        label: 'Color',
        cost: costs.color ?? 0,
        values: { hex: '#fec700' },
      } as ShaderNodeData,
    },
    {
      id: color2Id,
      type: 'color',
      position: { x: 270, y: 130 },
      data: {
        registryType: 'color',
        label: 'Color',
        cost: costs.color ?? 0,
        values: { hex: '#e32400' },
      } as ShaderNodeData,
    },
    {
      id: subId,
      type: 'shader',
      position: { x: 450, y: 260 },
      data: {
        registryType: 'sub',
        label: 'Subtract',
        cost: costs.sub ?? 0,
        values: { b: 0.5 },
      } as ShaderNodeData,
    },
    {
      id: mixId,
      type: 'shader',
      position: { x: 450, y: 40 },
      data: {
        registryType: 'mix',
        label: 'Mix',
        cost: costs.mix ?? 0,
        values: {},
      } as ShaderNodeData,
    },
    {
      id: outputId,
      type: 'output',
      position: { x: 650, y: 120 },
      data: {
        registryType: 'output',
        label: 'Output',
        cost: 0,
        exposedPorts: ['color', 'position'],
      } as OutputNodeData,
    },
  ];

  const edges: AppEdge[] = [
    makeTypedEdge(perlinId, 'out', mixId, 't', 'color'),
    makeTypedEdge(perlinId, 'out', subId, 'a', 'color'),
    makeTypedEdge(color1Id, 'out', mixId, 'a', 'color'),
    makeTypedEdge(color2Id, 'out', mixId, 'b', 'color'),
    makeTypedEdge(mixId, 'out', outputId, 'color', 'any'),
    makeTypedEdge(subId, 'out', outputId, 'position', 'any'),
  ];

  return { nodes, edges };
}

/**
 * Seed the store from the stored documents: the saved-group library, the graph
 * (or the demo), their drawings and palettes, the N8 reports, and the boot
 * framing. The body of App's mount effect, lifted out so the desktop room can
 * run it AFTER its asynchronous file read (store/desktopAutosaveBoot.ts) with
 * exactly the statements, in exactly the order, the web runs synchronously.
 */
function seedFromStored(saved: StoredGraph | null, groupsReport: StoredGroupsReport): void {
  useAppStore.setState({ savedGroups: groupsReport.groups });
  // A library the load had to repair is written back, so the N8 notice below
  // fires ONCE: nothing else persists the library until its next edit, while
  // the graph gets the same from its post-seed autosave.
  // The same holds for Output sections the load had to trim (decision 9).
  // (On desktop this write is captured while file writes are still off and
  // dropped by `start()`, which re-persists on the same condition.)
  if (groupsReport.strippedImages > 0 || groupsReport.outputSectionsTrimmed > 0) persistSavedGroups(groupsReport.groups);
  const { nodes, edges } = saved ?? createInitialNodes();
  useAppStore.getState().setNodes(nodes, 'graph');
  useAppStore.getState().setEdges(edges, 'graph');
  if (saved?.drawings?.length) useAppStore.getState().setDrawings(saved.drawings);
  // Palettes ride the same fs:graph payload and are already sanitized by
  // loadGraph — the same contract setDrawings has.
  if (saved?.palettes?.length) useAppStore.getState().setShaderPalettes(saved.palettes);

  // N8: images the HARD caps stripped while either slot loaded. HERE, above
  // the remembered-viewport early return below, or a returning user (the
  // common case) would never see it. Graph first: it is the document on
  // screen.
  reportImagesStrippedOnLoad('graph', saved?.strippedImages ?? 0);
  reportImagesStrippedOnLoad('savedGroups', groupsReport.strippedImages);
  // Decision 9: Output sections / mesh assignments either load dropped or
  // left without a target, announced with the same slot rule.
  reportOutputSectionsTrimmed('graph', saved?.outputSectionsTrimmed ?? 0);
  reportOutputSectionsTrimmed('savedGroups', groupsReport.outputSectionsTrimmed);

  // Frame the boot graph: React Flow's `fitView` prop already fitted an EMPTY canvas
  // (child effects run first). Skipped when a SAVED graph has a remembered viewport;
  // gated on `saved` so the demo is still framed — storage-and-limits.md, fs:viewport.
  if (saved && readStoredViewport()) return;
  window.dispatchEvent(new CustomEvent('fs:graph-imported'));
}

export default function App() {
  const initialized = useRef(false);
  // Desktop only: the file-store read runs before the graph is seeded.
  const [desktopBooting, setDesktopBooting] = useState<boolean>(__FS_DESKTOP__);
  // Decided once, at the first render (intro/introGate.ts); the toolbar's
  // "i" button opens it again. In a study session it never opens at boot —
  // every study entry opens it after Agree (EvalGate) and keeps the "i"
  // (`introInStudy`). `introVia` (null = closed)
  // is what opened it, for the study log.
  const [introVia, setIntroVia] = useState<IntroVia | null>(() =>
    shouldShowIntro(isEvalMode()) ? 'boot' : null,
  );
  useEffect(() => {
    if (isEvalMode() && !introInStudy(evalTask())) return;
    const open = (e: Event) => setIntroVia((cur) => cur ?? introOpenVia(e));
    window.addEventListener(INTRO_OPEN_EVENT, open);
    return () => window.removeEventListener(INTRO_OPEN_EVENT, open);
  }, []);

  // A file dropped where nothing handles it is a NO-OP, never a navigation —
  // Chromium's default is to open the file, which throws the unsaved graph
  // away (utils/fileDropGuard.ts). Mounted for the life of the app, above
  // every drop zone, and blind to internal tile drags.
  useEffect(() => installFileDropGuard(), []);

  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;

    // The saved-group library is hydrated HERE, not in the store's `create()`
    // body: `loadSavedGroupsReport` reaches `autoExposeConnectedParamPorts` /
    // `sanitizeOutputMaterials`, which sit in the import cycle that runs back
    // through the store, so calling it at module scope could read a `const`
    // still in its TDZ and silently return an EMPTY library (the store's own
    // `savedGroups` comment carries the measurement). A mount effect runs after
    // every module body, where no cycle can catch anything half-initialised.
    // Same reason `drawings` and `shaderPalettes` are seeded from here.
    if (__FS_DESKTOP__) {
      // The desktop room keeps both documents in files (utils/desktopAutosave.ts),
      // read asynchronously BEFORE anything is seeded, behind a boot overlay.
      // Never throws into React: any failure boots from localStorage instead.
      let seeded = false;
      const seed = (saved: StoredGraph | null, groups: StoredGroupsReport) => {
        if (seeded) return;
        seeded = true;
        seedFromStored(saved, groups);
        // The seed is the baseline. A key pressed during the read (Shift+A,
        // then Enter, adds a node) pushed an undo entry holding the EMPTY
        // pre-seed store, and the first Cmd+Z would restore it and autosave it.
        useAppStore.setState({ past: [], future: [] });
        startShaderBackups({ restoredGraph: saved !== null });
      };
      void import('./store/desktopAutosaveBoot')
        .then(async (m) => {
          m.registerDesktopCloseFlush();
          const docs = await m.bootDesktopAutosave().catch(() => null);
          const groups = docs ? docs.groups : loadSavedGroupsReport();
          seed(docs ? docs.graph : loadGraph(), groups);
          docs?.start();
        })
        .catch((e: unknown) => {
          if (seeded) console.error(e);
          else seed(loadGraph(), loadSavedGroupsReport());
        })
        .finally(() => setDesktopBooting(false));
      return;
    }

    const groupsReport = loadSavedGroupsReport();
    // Embedded, the graph is the host's document and arrives by `superwxr:open`:
    // the stored one is a full FastShaders tab's, or a shader the host has
    // since closed, so the editor starts from the built-in graph every time.
    const saved = isEmbedMode() ? null : loadGraph();
    seedFromStored(saved, groupsReport);
    // The last shaders worked on (src/backup/shaderBackups.ts) — never
    // embedded, where the host holds the document.
    if (!isEmbedMode()) startShaderBackups({ restoredGraph: saved !== null });
  }, []);

  return (
    <ReactFlowProvider>
      <SyncController />
      {/* Embedded in another app's iframe (?embed=1, SuperWXR's shader panel):
          the postMessage bridge that opens a module, broadcasts the settled
          export module and hands EXPORT to the host. Never in a study. The
          bridge renders nothing, so the Suspense fallback is null too. */}
      {isEmbedMode() && !isEvalMode() && (
        <Suspense fallback={null}>
          <EmbedBridge />
        </Suspense>
      )}
      {/* User-study mode (…/eval): consent gate + telemetry boot. The guard
          keeps every eval-mode module inert for normal sessions — and, since
          EvalGate is lazy, unfetched. Suspense fallback is null on purpose: the
          gate paints a full-screen consent modal, and standing a placeholder in
          front of the app for the few ms the chunk is in flight would only
          flash. Nothing is logged until the participant agrees, so an app
          briefly visible behind no modal records nothing. */}
      {isEvalMode() && (
        <Suspense fallback={null}>
          <EvalGate />
        </Suspense>
      )}
      <AppLayout />
      {desktopBooting && <DesktopBootOverlay />}
      {introVia && !desktopBooting && !isEmbedMode() && (
        <Suspense fallback={null}>
          {/* The window writes its own "Don't show this again" on close —
              outside a study session; inside one it logs instead. */}
          <IntroWindow onClose={() => setIntroVia(null)} via={introVia} study={isEvalMode()} />
        </Suspense>
      )}
    </ReactFlowProvider>
  );
}
