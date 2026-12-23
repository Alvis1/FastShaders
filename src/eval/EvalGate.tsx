import { useEffect, useState } from 'react';
import { clearImageOrigins } from '@/utils/imageOriginCache';
import { clearShaderBackups } from '@/backup/shaderBackups';
import { flushPendingGraphSave, useAppStore, resolveDeviceBudget, TUTORIALS_DONE_KEY, UNLIMITED_DEVICE_ID, VR_HEADSETS } from '@/store/useAppStore';
import { countProject } from '@/utils/feedbackReport';
import { computeGraphCost } from '@/utils/nodeCost';
import { unwrapCollapsedGroupEdges } from '@/utils/edgeUtils';
import {
  CONSENT_TEXT_VERSION,
  clearEvalMode,
  mintEvalSessionId,
  readEvalSession,
  writeEvalSession,
  type EvalSessionRecord,
} from './evalMode';
import { evalLog, initEvalBridge, startEvalSession, type EvalBridge } from './telemetry';
import { evalTask, introInStudy } from './evalTask';
import { openIntro } from '@/intro/introGate';
import { ConsentModal } from './ConsentModal';
import { VIEWPORT_KEY } from '@/utils/viewportMemory';
import { DEFAULT_OPTIONAL_CATEGORIES, OPTIONAL_CATEGORY_KEYS } from '@/registry/optionalCategories';
import { ALLOW_MANY_MATERIALS_KEY } from '@/utils/glbImportLimits';
import { GENERATOR_STORAGE_KEYS } from '@/utils/generatorFlag';

/**
 * Orchestrates eval-mode boot. Mounted by App.tsx ONLY when `isEvalMode()` —
 * outside eval mode none of this module's code runs.
 *
 * Two paths:
 *  - fresh entry (the /eval redirector dropped any previous session record):
 *    show the consent screen; Agree mints the session, starts telemetry and
 *    clears the canvas; Decline drops the flag and reloads into the normal app.
 *  - mid-session reload (the record survived in sessionStorage): resume
 *    silently — consent was already given in this tab, the journal restores
 *    the event log, and the participant's graph comes back through the normal
 *    fs:graph autosave restore.
 *
 * The bridge is how telemetry (which the store imports — no cycle allowed)
 * reaches graph totals: this component imports BOTH sides and wires them.
 */

function makeBridge(): EvalBridge {
  return {
    getSnapshot: () => {
      const s = useAppStore.getState();
      // `costPoints` is the RENDERED price (only what feeds the counted
      // Outputs); `costPointsAll` is every node on the canvas priced once, so
      // parked work shows up in the record too. Both in TABLE points — the cost
      // bar prints them divided by the device budget, ×100 (the package's
      // costTable.budget / shownBudget say so).
      return {
        ...countProject(s.nodes, s.edges),
        costPoints: s.totalCost,
        costPointsAll: computeGraphCost(s.nodes, unwrapCollapsedGroupEdges(s.nodes, s.edges)),
      };
    },
    // `previewCode` advances per scrub FRAME (the sync engine regenerates code
    // on every node-value change), while the actual iframe rebuild is behind
    // ShaderPreview's 200 ms debounce — so the metric ("edit→preview cycles",
    // Alaboudi & LaToza) debounces here too, or a slider drag would log tens
    // of phantom rebuilds per second and drown the journal.
    subscribePreviewRebuild: (cb) => {
      let timer: number | null = null;
      const unsub = useAppStore.subscribe((state, prev) => {
        if (state.previewCode === prev.previewCode) return;
        if (timer != null) window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          timer = null;
          cb();
        }, 250);
      });
      return () => {
        if (timer != null) window.clearTimeout(timer);
        unsub();
      };
    },
  };
}

/**
 * The clean slate between participants. `newGraph()` alone is not enough:
 * three other persisted surfaces would leak the PREVIOUS user's material into
 * the next participant's session — and two of them straight into the study
 * package via buildShaderBundle()/buildProjectState():
 *  - the custom preview mesh (store + IndexedDB mirror) rides the export zip;
 *  - fs:previewUniformValues / fs:previewUniformBounds are embedded in the
 *    project block AND, because they persist BY NAME and auto-generated names
 *    (color1, property1) collide by design, would silently override the new
 *    participant's property values;
 *  - newGraph's own undo entry snapshots the pre-clear graph, so one Cmd+Z
 *    would resurrect the previous document — history is cleared outright.
 * fs:savedGroups (the machine's saved-group library) is deliberately NOT
 * wiped — it is the machine owner's persistent data; study-machine hygiene
 * (an empty library) is the researcher's setup step, noted in the plan.
 */
function cleanSlateForStudy(): void {
  const store = useAppStore.getState();
  store.newGraph();
  store.setPreviewMesh(null);
  // The cost bar's "Unlimited" row turns the cost colours and the slider off —
  // the feedback the arm decides. A study tab never offers it and the store
  // refuses it while the session records, but this browser may have it stored
  // from ordinary use: the participant starts on the default device instead.
  if (store.selectedHeadsetId === UNLIMITED_DEVICE_ID) store.setSelectedHeadsetId(VR_HEADSETS[0].id);
  // Every device-local store a drop can WRITE is dropped: the preview mesh
  // above (store + its IndexedDB mirror) and the image-origin cache — a
  // participant's dropped source images would otherwise stay recoverable from
  // the study machine's browser after their session, which neither the
  // consent text nor the disclosure covers. Fire-and-forget, like the mesh.
  void clearImageOrigins();
  // The shader backups (src/backup/shaderBackups.ts) go too (owner,
  // 2026-12-03: no backups in studies): a study session takes none and offers
  // none, and nobody's shader is left in the Recent list of a lab machine.
  void clearShaderBackups();
  try {
    localStorage.removeItem('fs:previewUniformValues');
    localStorage.removeItem('fs:previewUniformBounds');
    // The remembered canvas pan/zoom (utils/viewportMemory.ts) — measured
    // against the PREVIOUS user's graph, so a reload mid-session would restore
    // this participant's blank document to wherever the last one was looking.
    localStorage.removeItem(VIEWPORT_KEY);
    // The optional palette categories (Textures, Distance fields — OFF by
    // default, switched on per browser from the toolbar's right-click list).
    // What the palette OFFERS is part of the condition every participant
    // must meet identically, so the previous user's switches are dropped
    // with the rest of their state rather than inherited.
    for (const key of Object.values(OPTIONAL_CATEGORY_KEYS)) localStorage.removeItem(key);
    // The GLB material-gate override decides what an import BUILDS, so it is
    // a condition, not a preference: the previous user's override would
    // change what this participant's model drop builds.
    localStorage.removeItem(ALLOW_MANY_MATERIALS_KEY);
    // The lessons finished on this browser (the tick on each Step by step
    // tile): the previous participant's ticks would tell the next one which
    // lessons to take — or to skip.
    localStorage.removeItem(TUTORIALS_DONE_KEY);
    // The preview's fly-through mode, its remembered camera pose and its
    // speed / field of view (ShaderPreview's FLY_ON_KEY / FLY_POSE_KEY /
    // FLY_SETTINGS_KEY): the next participant would otherwise open the
    // preview inside the previous one's flight, or fly with their tuning.
    localStorage.removeItem('fs:previewFly');
    localStorage.removeItem('fs:previewFlyPose');
    localStorage.removeItem('fs:previewFlySettings');
    // ...and their names before the 2026-11-21 rename (FPV → Fly), which the
    // preview would otherwise adopt into the next participant's session.
    localStorage.removeItem('fs:previewFpv');
    localStorage.removeItem('fs:previewFpvPose');
    // The 3D view's backdrop (room / grid, ShaderPreview's fs:previewStage):
    // every participant starts on the plain colour the study was run with.
    localStorage.removeItem('fs:previewStage');
    // "Generate nodes from text" (src/llm/) is absent from study sessions by
    // decision (docs/dev/eval-mode.md): its opt-in and remembered choices go,
    // so a '1' left by a previous user cannot reach the next normal-mode
    // session on this machine either.
    for (const key of GENERATOR_STORAGE_KEYS) localStorage.removeItem(key);
  } catch {
    /* storage blocked — nothing persisted to leak either */
  }
  useAppStore.setState({
    past: [], future: [],
    optionalCategories: DEFAULT_OPTIONAL_CATEGORIES,
    allowManyMaterials: false,
    nodeGenerator: 'off',
    generatorRequest: null,
    tutorial: null,
    tutorialsDone: [],
  });
  // The empty canvas is stored now, not 300 ms from now: a crash stops the save
  // (src/CrashScreen.tsx), and after a reload the session would carry on over
  // the previous user's shader.
  flushPendingGraphSave();
}

export function EvalGate() {
  const [consented, setConsented] = useState(() => readEvalSession() != null);

  // Resume path — runs once. A fresh entry has no record (the redirector
  // cleared it), so this is a no-op there and Agree does the starting.
  useEffect(() => {
    const rec = readEvalSession();
    if (!rec) return;
    initEvalBridge(makeBridge());
    startEvalSession(rec, { language: useAppStore.getState().language });
  }, []);

  // Budget crossings, as EVENTS rather than something to reconstruct from
  // snapshots: "how long did they sit over budget" and "did the warning cause
  // the substitution" are then one-liners in analysis. Edge-triggered — only
  // the transition is logged, not every recompute — and registered for the
  // whole session, so it survives the questionnaire opening.
  useEffect(() => {
    if (!readEvalSession()) return undefined;
    let over: boolean | null = null;
    return useAppStore.subscribe((state) => {
      // The same resolver the cost bar divides by, so the dependent measure is
      // taken against the threshold that was on screen (cost feedback is the
      // study's independent variable): the bar turns red past 100, i.e. past
      // this budget in table points. A user-typed cap could once move that
      // line on one machine and not here; it is gone (fs:costBudgets retired
      // 2026-10-23). The event keeps TABLE points, as every snapshot does.
      const budget = resolveDeviceBudget(state.selectedHeadsetId, state.costProfiles).maxPoints;
      if (!Number.isFinite(budget) || budget <= 0) return;
      const now = state.totalCost > budget;
      if (over === null) {
        over = now;   // first reading is the baseline, not a crossing
        return;
      }
      if (now === over) return;
      over = now;
      evalLog('budget-crossed', { direction: now ? 'over' : 'under', total: state.totalCost, budget });
    });
  }, [consented]);

  const handleAgree = (participant: string, ageConfirmed: boolean) => {
    const nowIso = new Date().toISOString();
    const rec: EvalSessionRecord = {
      id: mintEvalSessionId(),
      participant,
      startedIso: nowIso,
      consentIso: nowIso,
      consentVersion: CONSENT_TEXT_VERSION,
      ...(ageConfirmed ? { ageConfirmed: true as const } : {}),
    };
    writeEvalSession(rec);
    initEvalBridge(makeBridge());
    startEvalSession(rec, { language: useAppStore.getState().language });
    // Clean slate: the session starts from an empty document, not whatever
    // the machine's autosave, mesh cache, or uniform tunings held — see
    // cleanSlateForStudy for why newGraph() alone would leak the previous
    // user's material into this participant's package.
    cleanSlateForStudy();
    // The participant code becomes the shader NAME, so the file inside the
    // package is `shader/p01.js` rather than an anonymous `my-shader.js` —
    // the artifact is then identifiable on its own, without opening the zip
    // to find out whose it is. newGraph() inside a session already resets to
    // the code (`evalShaderName`, which is also what keeps it across a NEW
    // pressed mid-session); this explicit set stays as the one statement of
    // intent. Empty code keeps the default; the participant can still rename
    // the shader themselves afterwards.
    if (participant) useAppStore.getState().setShaderName(participant);
    // Task / condition identity, logged as its own event so the timeline says
    // when the task began — session.json carries the same values.
    const task = evalTask();
    evalLog('task-start', {
      arm: task.arm,
      task: task.id,
      briefBudget: task.briefBudget,
      costBarVisible: task.costBarVisible,
    });
    setConsented(true);
    // The intro slides, on every study entry (introInStudy): AFTER
    // the consent, which must be the first thing a participant sees, and
    // after task-start, so the timeline reads consent → task → intro. Only
    // here, never on the resume path: a mid-session reload does not replay
    // it (the toolbar's "i" still opens it).
    if (introInStudy(task)) openIntro('start');
  };

  const handleDecline = () => {
    clearEvalMode();
    window.location.reload();
  };

  if (consented) return null;
  return <ConsentModal onAgree={handleAgree} onDecline={handleDecline} />;
}
