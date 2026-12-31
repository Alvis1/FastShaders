import { useEffect, useRef, useCallback, useState } from 'react';
import { useAppStore, type CodeSyncOutcome } from '@/store/useAppStore';
import { t } from '@/i18n';
import { panelCodegen } from '@/engine/panelCode';
import { onUnknownExpressionValidated, loadUnknownExpressionValidator } from '@/engine/unknownExpression';
// NB codeToGraph is deliberately NOT imported here — see doCodeSync, which
// pulls it in on demand so the Babel front end stays off the boot wave.
import { autoLayout } from '@/engine/layoutEngine';
import { computeReachableCost, countReachableNodes, sinkCosts, sinkBadgesStale, stampSinkCosts } from '@/utils/nodeCost';
import { activeSink, isSinkNode, hasActiveFlag, normalizeActiveOutput } from '@/utils/sdfPartition';
import { carryModelMeshes, isOutputNode, moduleSettingsOutput } from '@/utils/outputMaterials';
import { carryMaterialSettings, pairResyncNodes, placeParsedOutputs } from '@/utils/resyncPairing';
import { carryInactiveSinks } from '@/utils/sinkCarry';
import {
  carryPanelHidden,
  inOldOrder,
  panelCarryIds,
  panelFeederResolver,
  restoreMutedOutWires,
  restorePassThroughOutWires,
} from '@/utils/panelCarry';
import { carryDormantLightEdges, carrySplatLightValues } from '@/utils/splatLight';
import { carrySplatReplaceColor, splatStoredColor } from '@/utils/splatColor';
import { isDirectAssignmentCode } from '@/engine/evaluateTSLScript';
import { autoExposeConnectedParamPorts } from '@/utils/exposedPorts';
import { sameGraphSemantics } from '@/utils/graphSemantics';
import type { AppEdge, AppNode } from '@/types';
import { generateEdgeId } from '@/utils/idGenerator';
import { unwrapCollapsedGroupEdges, unwrapGroupsOnly } from '@/utils/edgeUtils';
import { previewGraph, resolveNodePreview } from '@/utils/nodePreview';
import { undoKeyGoesToField } from '@/utils/isTypingTarget';
import { hoveredElement, trackHoveredElement } from '@/utils/hoveredElement';
import { UNDO_KEY_EVENT } from '@/engine/undoKeyForward';
import { dropsCode } from '@/utils/codeDraft';
import { programInReply } from '@/utils/replyProgram';
import type { NodePreviewTarget } from '@/utils/nodePreview';

/**
 * Why a code→graph request wrote no graph, where no parse error says it (the
 * store's `codeSyncOutcome`). One plain line each: the embed bridge hands
 * them to its host as the reason an open failed.
 */
const REPLACED_FIRST = 'another document replaced the graph before it was parsed';
const DIRECT_ASSIGNMENT = 'direct material assignments (model.material.…Node = …) have no graph';
const PASS_THREW = 'the code could not be turned into a graph';

/**
 * Record how a code→graph request ended, outside a pass (the effect's skip and
 * drop, direct assignments). `retry`: the failure was not the text's.
 */
function requestEnded(epoch: number, error?: string, retry = false): void {
  useAppStore.setState({ codeSyncOutcome: error === undefined ? { epoch, ok: true } : { epoch, ok: false, error, retry } });
}

export function useSyncEngine() {
  const nodes = useAppStore((s) => s.nodes);
  const edges = useAppStore((s) => s.edges);
  const code = useAppStore((s) => s.code);
  const syncSource = useAppStore((s) => s.syncSource);
  const syncInProgress = useAppStore((s) => s.syncInProgress);
  const setCode = useAppStore((s) => s.setCode);
  const setNodes = useAppStore((s) => s.setNodes);
  const setEdges = useAppStore((s) => s.setEdges);
  const setCodeErrors = useAppStore((s) => s.setCodeErrors);
  const setSyncInProgress = useAppStore((s) => s.setSyncInProgress);
  const codeSyncRequested = useAppStore((s) => s.codeSyncRequested);
  // PREVIEW MODE (utils/nodePreview.ts) — see the graph→code pass below.
  const nodePreview = useAppStore((s) => s.nodePreview);
  const prevPreviewRef = useRef(nodePreview);

  // Track last synced code to prevent sync loops. Outside a code→graph pass
  // it names only a text whose graph IS the one on the canvas (a graph→code
  // pass's, a code→graph pass that wrote its graph): a pass that wrote none
  // forgets it, so the request effect's skip below always means "the graph
  // already is this text's" (no request is taken while a pass runs). An
  // import's request is never skipped: its text is another document's.
  const lastSyncedCodeRef = useRef('');

  // Undo / Redo keyboard shortcuts — the MOUSE decides whose undo it is
  // (owner, 2026-12-15: "undo keys should work anywhere where the mouse is").
  useEffect(() => {
    trackHoveredElement();
    const runHistoryKey = (redo: boolean) => {
      if (redo) {
        useAppStore.getState().redo();
      } else {
        useAppStore.getState().undo();
      }
      // Clear cached code so graph→code sync regenerates after undo/redo
      lastSyncedCodeRef.current = '';
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod || e.key.toLowerCase() !== 'z') return;
      // The graph is behind an open dialog: its keys are not the canvas's
      // (the guard useKeyboardNav and NodeEditor's accelerators use). Measured
      // 2026-10-11: Cmd+Z in the Feedback dialog's textarea undid the graph.
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      // A text field keeps its own native undo while the mouse is over it —
      // the code panel's Monaco while the mouse is over the panel; a number
      // field and a select keep graph undo (utils/isTypingTarget says why).
      if (undoKeyGoesToField(e.target, hoveredElement())) return;

      // A CAPTURE listener, stopped here: with the mouse off the code panel
      // Monaco keeps the focus but must not also undo its text.
      e.preventDefault();
      e.stopPropagation();
      runHistoryKey(e.shiftKey);
    };
    // The 3D view is a sandboxed frame: with the focus inside it (a click to
    // orbit) its keys never reach this window, so its document forwards
    // Cmd/Ctrl+Z (UNDO_KEY_SCRIPT) and ShaderPreview re-announces it here once
    // it has checked the frame really holds the focus.
    const handleForwarded = (e: Event) => {
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      runHistoryKey((e as CustomEvent<{ redo?: unknown }>).detail?.redo === true);
    };
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener(UNDO_KEY_EVENT, handleForwarded);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener(UNDO_KEY_EVENT, handleForwarded);
    };
  }, []);

  const prevNodesRef = useRef(nodes);
  const prevEdgesRef = useRef(edges);

  // The `unknown`-expression validator loads ON DEMAND (engine/unknownExpression)
  // and codegen FAILS CLOSED until it lands, so the pass must run once more
  // when it does. Neither `nodes` nor `edges` changed then — hence the epoch,
  // threaded through both guards below. It fires at most once per session.
  const [exprEpoch, setExprEpoch] = useState(0);
  useEffect(() => onUnknownExpressionValidated(() => setExprEpoch((n) => n + 1)), []);
  const prevExprEpochRef = useRef(exprEpoch);

  /**
   * ONE graph→code pass: the panel's text, the preview's module and the node
   * names, from `nodes`/`edges`. Shared by the effect below and by an Apply
   * that keeps the typed text (utils/codeDraft.ts), which must run it at once
   * rather than wait for whatever next arms the effect. `sameGraph` is a pass
   * over a graph that did not change (the validator landing).
   */
  const emitGraphCode = useCallback(
    (nodes: AppNode[], edges: AppEdge[], nodePreview: NodePreviewTarget | null, sameGraph: boolean) => {
      // The panel shows only the nodes that FEED AN OUTPUT (engine/panelCode.ts)
      // — and so does the preview, which runs the same text: a dead chain is
      // dead code, so a Time node in one no longer keeps the preview drawing
      // and an unwired Image no longer crosses into it. Names are still the
      // whole graph's (`result.varNames`). A study session gets the same panel
      // (2026-11-10; it kept the whole one through the first study round).
      const { result, emitted } = panelCodegen(nodes, edges, false);
      // PREVIEW MODE: the 3D view renders the DERIVED graph — the previewed
      // socket routed to the Output's Color, every other sink input dropped
      // (utils/nodePreview.ts) — while `code` stays the real graph's, so the
      // panel, the export and the undo history never see the reroute. A
      // second codegen pass per edit for as long as the mode lasts, which is
      // milliseconds against a rebuild the preview debounces anyway. A target
      // whose node (or socket) is gone — deleted, undone, re-dropped — is
      // reconciled away HERE rather than at each of the paths that can
      // remove a node; the write re-runs this effect once with no preview.
      const live = resolveNodePreview(nodes, nodePreview);
      if (nodePreview && !live) useAppStore.getState().setNodePreview(null);
      let previewText: string | undefined;
      if (live) {
        const derived = previewGraph(nodes, edges, live);
        previewText = panelCodegen(derived.nodes, derived.edges, false).result.code;
      }
      // `nodeSpans` rides the same write: the panel's node → code highlight
      // (CodeEditor/useNodeCodeHighlight.ts) pairs it with THIS text only.
      // So do the whole graph's names: an Apply pairs and re-wires by them.
      // `sameGraph`: a kept text moves to this pass's text rather than ending.
      setCode(result.code, 'graph', previewText, { emitted, names: result.varNames, nodeSpans: result.nodeSpans, sameGraph });
      lastSyncedCodeRef.current = result.code;
      // Update node variable names for display.
      //
      // NULL-PROTOTYPE map: node ids arrive verbatim from `.fastshader` files
      // and the `fs:graph` autosave, and seven node components read
      // `s.nodeVarNames[id]` and feed the answer into `varName ?? data.label`.
      // On a plain `{}` an id spelling `constructor`/`toString`/`valueOf`
      // resolves through the prototype chain to a FUNCTION, which is not
      // nullish, so it wins that `??` and reaches NodeTitle's
      // `String.prototype.replace` — a render-time TypeError, which takes the
      // whole app down. Same rule the mesh-name maps follow.
      const names: Record<string, string> = Object.create(null);
      result.varNames.forEach((v, k) => { names[k] = v; });
      // A value scrub renames nothing, so this map is equal-but-new on every
      // frame of a drag while `setNodeVarNames` has no equality guard of its
      // own — writing it would spend a full notification round on an identity
      // no consumer reads (every one of them indexes it by node id and gets
      // back a string). The prototype test forces the FIRST write through even
      // on an empty map: the store seeds this field with a plain `{}`, which is
      // the hazard described above, so it must be replaced once regardless.
      const prevNames = useAppStore.getState().nodeVarNames;
      let namesChanged =
        Object.getPrototypeOf(prevNames) !== null ||
        Object.keys(prevNames).length !== result.varNames.size;
      if (!namesChanged) {
        for (const [k, v] of result.varNames) {
          if (prevNames[k] !== v) { namesChanged = true; break; }
        }
      }
      if (namesChanged) useAppStore.getState().setNodeVarNames(names);
    },
    [setCode],
  );

  // Graph → Code
  useEffect(() => {
    if (syncSource !== 'graph' || syncInProgress) return;
    const revalidated = exprEpoch !== prevExprEpochRef.current;
    prevExprEpochRef.current = exprEpoch;
    // Entering or leaving Preview mode (or switching node) changes what the
    // 3D view must render while `nodes`/`edges` stay exactly as they were —
    // the same shape as `revalidated`, threaded through both guards the same
    // way.
    const previewChanged = nodePreview !== prevPreviewRef.current;
    prevPreviewRef.current = nodePreview;
    if (!revalidated && !previewChanged && nodes === prevNodesRef.current && edges === prevEdgesRef.current) return;
    // Position/selection-only updates (every drag pointermove mints a new
    // array identity) can't change generated code — skip the whole pass, not
    // just the store writes. Never skip while isUndoRedo is set: this effect
    // doubles as the undo path's reconciliation point and must reach the
    // flag-clearing `finally` below (undo/redo structuredClones the arrays,
    // so its `data` refs are always fresh and the predicate is false anyway —
    // this guard covers the empty-graph corner where the scan is vacuous).
    const sameGraph =
      !useAppStore.getState().isUndoRedo &&
      sameGraphSemantics(prevNodesRef.current, nodes, prevEdgesRef.current, edges);
    const inert = !revalidated && !previewChanged && sameGraph;
    prevNodesRef.current = nodes;
    prevEdgesRef.current = edges;
    if (inert) return;

    // NB this pass deliberately does NOT bracket itself with
    // `setSyncInProgress`. Its body is synchronous, so no other effect and no
    // render can interleave with it, and the two writes cost two whole store
    // notification rounds each pass — zustand re-runs EVERY subscribed
    // selector on every notify, and this pass runs on every frame of a value
    // scrub. Nothing observes the flag mid-body either: the ONLY readers are
    // this effect's own guard above and the codeSyncRequested effect below,
    // and `doCodeSync` (the path that really can overlap a render, since it
    // replaces the whole graph) still sets it. Re-entrancy here is already
    // covered by the `prevNodesRef`/`prevEdgesRef` identity check above —
    // `setCode('graph')` touches neither `nodes` nor `edges`, and re-writes
    // `syncSource` with the value the guard above already required it to have,
    // so none of this effect's deps changes value and it cannot re-trigger.
    try {
      // `sameGraph` here is the validator landing on an unchanged graph: the
      // text may differ with no edit behind it, so a kept text stays.
      emitGraphCode(nodes, edges, nodePreview, revalidated && sameGraph);
    } finally {
      if (useAppStore.getState().isUndoRedo) {
        useAppStore.setState({ isUndoRedo: false });
      }
    }
  }, [nodes, edges, syncSource, syncInProgress, emitGraphCode, exprEpoch, nodePreview]);

  // Code → Graph (with stable node matching). `recordHistory` false (a request
  // made with `{ history: false }`, below): the pass leaves NO undo history.
  // `epoch`: the store's `documentEpoch` the request was made under — a pass
  // that lands after another document replaced the graph writes nothing.
  // `imported` (a request made with `{ imported: true }`, a bare script's
  // conversion): the graph on the canvas is ANOTHER document's, and nothing
  // of it is matched or carried (the success branch says what that means).
  const doCodeSync = useCallback(
    async (typed: string, recordHistory: boolean, epoch: number, imported: boolean) => {
      // A code→graph pass ends Preview mode: `requestCodeSync` has already
      // put the panel's text on the preview, and with `syncSource` at 'code'
      // the graph→code effect above — the only thing that emits the
      // rerouted module — stays silent until the next graph edit. Left set,
      // the mode would read as on while the view showed the applied code,
      // then snap back to the reroute on the first scrub. Cleared before the
      // direct-assignment early return, since that path leaves the panel's
      // text on the preview too.
      useAppStore.getState().setNodePreview(null);
      // A whole AI reply pasted into the panel: the program is the code in its
      // ```js fence (utils/replyProgram.ts). The panel takes that text, so the
      // report's line numbers are the ones it shows — and so does the preview,
      // which `requestCodeSync` had handed the reply itself.
      const program = programInReply(typed);
      const codeStr = program ?? typed;
      if (program !== null) {
        const draft = useAppStore.getState().codeDraft;
        if (draft) {
          useAppStore.setState({ codeDraft: { ...draft, code: codeStr, applied: codeStr } });
        } else {
          useAppStore.setState({ code: codeStr, previewCode: codeStr });
          lastSyncedCodeRef.current = codeStr;
        }
      }
      if (isDirectAssignmentCode(codeStr)) {
        // No graph is built from this style: the text IS the module. A kept
        // text (utils/codeDraft.ts) therefore becomes the store's code here,
        // which a typed one already is.
        if (useAppStore.getState().codeDraft) {
          useAppStore.setState({ code: codeStr, previewCode: codeStr, codeDraft: null });
        }
        setCodeErrors([]);
        // Such code has no graph: the one on the canvas stays, and is not
        // this text's, so the text is forgotten as a failed pass's is (below).
        lastSyncedCodeRef.current = '';
        requestEnded(epoch, DIRECT_ASSIGNMENT);
        return;
      }

      // How this pass ends (the store's `codeSyncOutcome`), written in the one
      // `set` that clears `syncInProgress` (the `finally`): whoever sees the
      // pass land reads how it ended. One that throws half way wrote no graph
      // of this text.
      let outcome: CodeSyncOutcome = { epoch, ok: false, error: PASS_THREW, retry: false };
      // Armed ABOVE the await below: a graph edit landing inside the chunk
      // fetch must not regenerate the text this pass is about to parse.
      setSyncInProgress(true);
      try {
        // Dynamic on purpose: keeps the ~800 KB Babel chunk off the boot wave
        // (engine/unknownExpression.ts). Caught apart from the parse, so a
        // failed chunk fetch is reported in the panel and the graph is kept.
        let codeToGraph: typeof import('@/engine/codeToGraph').codeToGraph;
        try {
          ({ codeToGraph } = await import('@/engine/codeToGraph'));
          // Warm the `unknown`-expression validator off the SAME chunk: this
          // pass can mint unknown nodes, which the next graph→code pass would
          // otherwise emit as the fail-closed fallback. Not awaited.
          void loadUnknownExpressionValidator();
        } catch {
          const message = t('The TSL parser could not be loaded — reload the app and apply again.', useAppStore.getState().language);
          setCodeErrors([{ message, severity: 'error' }]);
          outcome = { epoch, ok: false, error: message, retry: true };
          return;
        }
        // The chunk takes its time: the first pass of a page fetches it, and
        // even a loaded one resolved, in Chrome, only after a host message
        // already queued behind the open that asked for this pass. If another
        // document has replaced the graph since the request — a host open in
        // the embed, a file opened inside the editor, NEW — this text is not
        // that graph's: parsed in, it put the previous document over the new
        // one, which the embed bridge then posted as the new one's module.
        // Nothing is written, and the text is forgotten (the `finally`), so
        // the next request for it is never skipped as done.
        if (useAppStore.getState().documentEpoch !== epoch) {
          outcome = { epoch, ok: false, error: REPLACED_FIRST, retry: true };
          return;
        }
        const result = codeToGraph(codeStr);
        // The first error that keeps the graph from being written (a warning does not).
        const blocking = result.errors.find((e) => e.severity !== 'warning');
        if (!blocking) {
          if (recordHistory) {
            useAppStore.getState().pushHistory();
          } else {
            // A fresh history (a host open's bare module) stays fresh: what was
            // recorded while this pass was on its way — an edit of the graph
            // still on screen, the previous document's — would undo back to it.
            useAppStore.setState({ past: [], future: [] });
          }
          // The graph on the canvas. An IMPORT's pass (`imported`) matches and
          // carries NOTHING of it: it is the previous document. Every carry
          // below — pairing (ids, exposed ports, stored values), groups,
          // orphaned properties, parked sinks, dormant light wires — reads
          // it, the leftovers only where every parsed node paired, the gate
          // that was to keep imports out; a small module's parse paired whole
          // (measured: the previous document's group frame round the new
          // file's colour node, and its ink, posted by the embed bridge as the
          // new file's module). Only the material settings the import stamped
          // on its Output ride across (below).
          const canvasNodes = useAppStore.getState().nodes;
          const oldNodes = imported ? [] : canvasNodes;
          const oldEdges = imported ? [] : useAppStore.getState().edges;

          // Build ID mapping: newId → oldId (preserves React Flow identity)
          const idMap = new Map<string, string>();
          const positioned: AppNode[] = [];

          // The ACTIVE sink, which is the one PARKED sinks are told apart from
          // (utils/sdfPartition.ts `activeSink`; several output nodes may
          // coexist with exactly one active). Everything else about pairing —
          // the BINDING key an Output pairs on, and which old sinks may be
          // paired at all — is `utils/resyncPairing.ts`, pure so the swap it
          // prevents is an executable attack rather than a source pin.
          //
          // The `contributingOutputs(oldNodes)[0]` fallback that used to sit
          // here is GONE: it was there so an all-targeted document's parsed
          // Output had SOME partner and did not trip the
          // `unpositioned.length === 0` gate below, and both halves of that are
          // now done properly — every targeted Output is a pairing candidate on
          // its own, and `placeParsedOutputs` places an unpaired one instead of
          // relayouting the graph. The term could only ever name an arbitrary
          // targeted node "the active sink", which is the array-order election
          // the split retired.
          const oldActive = activeSink(oldNodes, unwrapCollapsedGroupEdges(oldNodes, oldEdges)) ?? null;

          // The CONNECTED-ONLY panel (engine/panelCode.ts): the text held only
          // the nodes in `codeEmitted`, so every other old node is carried
          // back whole (utils/panelCarry.ts) and may not be paired. Null — a
          // study session, no sink, a bare-script import — carries nothing.
          //
          // A KEPT text (utils/codeDraft.ts) is read under its own scope — what
          // the parse that made it built — since `codeEmitted` then describes
          // the graph's code, which is not the text on the panel.
          const heldText = useAppStore.getState().codeDraft;
          const scope = heldText ? heldText.emitted : useAppStore.getState().codeEmitted;
          const carriedIds = panelCarryIds(oldNodes, scope);
          // The text's names (`codeNames`): pass 0 of the pairing and the
          // carried wires follow them. Null with the scope.
          const textNames = scope !== null ? (heldText ? heldText.names : useAppStore.getState().codeNames) : null;

          // The parsed graph's module-settings Output: its vertex settings are
          // the module's own and never in the code, so they are carried; every
          // OTHER targeted Output's are in its part body (partVertexProps).
          const parsedOwnerId = moduleSettingsOutput(result.nodes)?.id ?? null;

          // Merge a matched old node with a new node: preserve position + UI-only data
          const mergeMatch = (newNode: AppNode, match: AppNode): AppNode => {
            const merged = {
              ...newNode,
              id: match.id,
              position: { ...match.position },
              // The id is kept, so the selection is too: a selected node is
              // still selected (and its code still marked) after an Apply.
              ...(match.selected === true ? { selected: true } : {}),
            };
            // The active flag is not in the code, so it can only come from
            // the old node — and only if it was really there: an implicit
            // (unflagged) active sink must stay unflagged, or an Apply would
            // stamp a key onto a document that never had a choice made.
            if (isSinkNode(match) && hasActiveFlag(match)) {
              (merged.data as Record<string, unknown>).activeOutput = true;
            }
            // Preserve exposedPorts from the old node — mostly not
            // reconstructed by codeToGraph. For the OUTPUT node, union in the
            // channels that carry STORED VALUES in the new parse (an inline
            // `metalness: float(0.9)` typed in the code panel must stay
            // visible — its emission is exposure-gated, so hiding it would
            // silently drop the very line the user just typed on the next
            // graph→code pass). ONLY the valued channels, never the parse's
            // whole seeded list: that list includes the implicit defaults,
            // and unioning those resurrected a default channel the user had
            // explicitly hidden in the Output node’s settings menu.
            // Carry the old OUTPUT node's stored channel values for channels
            // that are WIRED in the new parse. A wired channel's stored value
            // cannot appear in the code text (the edge ref wins at emission),
            // so the parse can never legitimately clear it — without this,
            // any code-panel Apply wiped the value the widget deliberately
            // retains under a wire, and a later disconnect landed on UNSET
            // instead of the user's number/color. Unwired channels stay
            // code-authoritative: literal present → value, absent → cleared.
            if (merged.data.registryType === 'output') {
              const oldValues = (match.data as { values?: Record<string, string | number> })
                .values;
              if (oldValues) {
                const carried = {
                  ...((merged.data as { values?: Record<string, string | number> }).values ?? {}),
                };
                let changed = false;
                for (const [ch, v] of Object.entries(oldValues)) {
                  const wired = result.edges.some(
                    (e) => e.target === newNode.id && e.targetHandle === ch,
                  );
                  if (carried[ch] === undefined && wired) {
                    carried[ch] = v;
                    changed = true;
                  }
                }
                if (changed) {
                  (merged.data as Record<string, unknown>).values = carried;
                }
              }
            }
            // A Splat Output's values the module cannot carry — the light's,
            // all of them while the parsed node is unlit (a dormant light) and
            // a wired socket's value while lit (utils/splatLight.ts), and
            // `replaceColor` while Color is neither wired nor stored, the one
            // case its return reads the same in both modes (utils/splatColor.ts).
            if (merged.data.registryType === 'splatOutput') {
              const oldValues = (match.data as { values?: unknown }).values;
              if (oldValues && typeof oldValues === 'object') {
                const old = oldValues as Record<string, unknown>;
                const wiredIn = (port: string) => result.edges.some((e) => e.target === newNode.id && e.targetHandle === port);
                const parsedValues = (merged.data as { values?: Record<string, unknown> }).values ?? {};
                const lit = carrySplatLightValues(parsedValues, old, wiredIn) ?? parsedValues;
                const colorFed = wiredIn('color') || splatStoredColor(lit.color) !== null;
                const carried = carrySplatReplaceColor(lit, old, colorFed) ?? lit;
                if (carried !== parsedValues) (merged.data as Record<string, unknown>).values = carried;
              }
            }
            const oldExposed = (match.data as { exposedPorts?: string[] }).exposedPorts;
            if (oldExposed) {
              let next: string[] = oldExposed;
              if (merged.data.registryType === 'output') {
                const valued = Object.keys(
                  (merged.data as { values?: Record<string, unknown> }).values ?? {},
                );
                if (valued.length > 0) {
                  next = Array.from(new Set([...oldExposed, ...valued]));
                }
              }
              (merged.data as Record<string, unknown>).exposedPorts = next;
            }
            // Preserve materialSettings on output nodes, PER KEY
            // (utils/resyncPairing.ts `carryMaterialSettings`): the four the
            // loader applies per part are code-authoritative on a TARGETED node
            // — they ARE its `parts` body — and carried on the untargeted
            // default, whose settings never appear in editor code at all;
            // `displacementMode` / `mergeVertices` are never in the code for
            // either and are always carried. A whole-object overwrite was right
            // only while ONE node held every material: split, it put back the
            // Transparent the user had just deleted from a part's body.
            //
            // One deliberate overlap survives: a TARGETED material 0 emits its
            // settings inside its part, and the Apply normalizes it into "empty
            // default + that material" — so the material parses them AND the
            // default inherits them, exactly as it inherits its exposedPorts,
            // so the BUILT module is byte-identical across the Apply. That copy
            // is inert ONLY while the default contributes no channel:
            // buildShaderModule always writes it as the module's top-level
            // keys, and loader 0.6/0.8 builds a default material only for a
            // module with a top-level channel. The moment the default gets one
            // (a wire, or a stored value that emits), every mesh no part claims
            // adopts these settings — though the user set them for the one mesh
            // material 0 used to name. It is visible, and editable, in that
            // node's settings menu.
            carryMaterialSettings(merged, match, newNode.id === parsedOwnerId);
            // The index sections' loader-0.6 mirror source (`modelMeshes`) is
            // MODULE-ONLY (materialPartsContract R7) and never in the code, so
            // the parse cannot re-create it. It is carried while the PARSED
            // signature equals the old one; a signature edited in the code
            // panel describes a different model, so its mirrors are dropped.
            if (merged.data.registryType === 'output') carryModelMeshes(merged, match);
            return merged;
          };

          // Pass 1 (exact key, the BINDING for an Output) then pass 2
          // (registryType alone) — `pairResyncNodes`, which returns them in
          // that order so the merged list is built exactly as it always was.
          const pairing = pairResyncNodes(oldNodes, result.nodes, oldActive?.id ?? null, carriedIds, textNames);
          for (const { node, match } of pairing.paired) {
            idMap.set(node.id, match.id);
            positioned.push(mergeMatch(node, match));
          }

          // An unpaired plain OUTPUT is PLACED rather than laid out: one of
          // them relayouts the whole graph AND takes every group frame with it
          // (see the gate below), and after the Output split a single retyped
          // mesh name can mint one. Everything else keeps today's path.
          // `oldNodes` because `mergeMatch` above copies `id` and `position` and
          // nothing else: a positioned Output's FRAME lives only in the old
          // graph, and without it the placement compares — and writes —
          // parent-relative numbers as if they were absolute.
          const { placed, rest } = placeParsedOutputs(positioned, pairing.unpaired, oldNodes);
          positioned.push(...placed);
          const unpositioned: AppNode[] = rest;

          // Remap edges to use preserved node IDs, then drop any edge whose
          // endpoint doesn't resolve to an actual parsed node — defensive
          // against parser changes; today the parser only emits self-consistent
          // edges, but the cost of one Set membership check is worth it.
          const parsedNodeIds = new Set(result.nodes.map((n) => n.id));
          const remappedEdges = result.edges
            .filter((e) => parsedNodeIds.has(e.source) && parsedNodeIds.has(e.target))
            .map((e) => {
              const src = idMap.get(e.source) ?? e.source;
              const tgt = idMap.get(e.target) ?? e.target;
              return {
                ...e,
                source: src,
                target: tgt,
                id: generateEdgeId(src, e.sourceHandle ?? 'out', tgt, e.targetHandle ?? 'out'),
              };
            });

          // Unwrapped, so every carry below matches graphToCode's own reading
          // of the old graph (see the orphan carry for why a raw read is wrong).
          const realOldEdges = unwrapCollapsedGroupEdges(oldNodes, oldEdges);
          // The same WITHOUT the Branch/Portal fold (utils/passThrough.ts): the
          // wires as drawn, for every carry that brings a stored wire back —
          // folded, a wire into a pass-through does not exist and a wire out of
          // one names its upstream. `realOldEdges` itself when there is none.
          const groupOldEdges = unwrapGroupsOnly(oldNodes, oldEdges);
          // What the parse produced, under the ids it now carries — what a
          // carried node may still be wired from, and the next Apply's scope.
          const parseIds = new Set([...positioned, ...unpositioned].map((n) => n.id));
          // The panel's hidden nodes, BEFORE the layout decision: a relayout
          // (a node typed in the panel) lays them out with the rest rather
          // than deleting them. Their wires from the text's nodes follow the
          // feeder's NAME (panelFeederResolver), so a paste keeps them bound as
          // if their lines were still in the text; only an import, which nulls
          // `codeEmitted`, carries nothing.
          const feederOf = panelFeederResolver(oldNodes, [...positioned, ...unpositioned], textNames);
          const hidden = carryPanelHidden(oldNodes, groupOldEdges, carriedIds, feederOf, unpositioned.length > 0);
          remappedEdges.push(...hidden.edges);
          // A carried MUTED node's wires OUT: its consumers' lines read its
          // pass-through, so the parse wired them from there; each goes back
          // to the muted node where the text still says so (panelCarry.ts).
          const unmuted = restoreMutedOutWires(
            oldNodes, groupOldEdges, realOldEdges, carriedIds, feederOf,
            [...positioned, ...unpositioned], remappedEdges, unpositioned.length > 0,
          );
          if (unmuted !== remappedEdges) remappedEdges.splice(0, remappedEdges.length, ...unmuted);
          // A carried Branch's or Portal Out's wires OUT: the parse wired each
          // consumer from the resolved source; each goes back to the
          // pass-through, in place, where the text still says so.
          const unfolded = restorePassThroughOutWires(
            oldNodes, groupOldEdges, realOldEdges, carriedIds, feederOf,
            [...positioned, ...unpositioned], remappedEdges, unpositioned.length > 0,
          );
          if (unfolded !== remappedEdges) remappedEdges.splice(0, remappedEdges.length, ...unfolded);

          let finalNodes: AppNode[];
          if (unpositioned.length > 0) {
            // New or changed nodes — auto-layout ALL to maintain left-to-right flow
            finalNodes = autoLayout([...positioned, ...unpositioned, ...hidden.nodes], remappedEdges);
          } else {
            finalNodes = [...positioned, ...hidden.nodes];
          }

          // Preserve ORPHANED PROPERTY NODES — the same problem as groups, from
          // the other direction. graphToCode deliberately emits nothing for a
          // property whose output feeds nothing (so it cannot advertise a
          // schema key and an `<a-entity>` attribute that change no pixel), and
          // codeToGraph can only build what is in the text — so without this an
          // Apply DELETES the property node you dropped a moment ago and had
          // not wired up yet. Measured before this existed: a graph with an
          // unwired `cutoff` came back holding only the wired property.
          //
          // The carry is safe because it is precise about WHY the node is
          // missing. A property the user deleted by hand had a `uniform(...)`
          // line to delete; one that was never emitted cannot have been removed
          // from the code, because it was never in it. So the test is exactly:
          // it existed, it has no outgoing edge (which is why it was skipped),
          // and the parse did not produce it.
          //
          // Skipped when autoLayout ran, mirroring the group rule below and for
          // the same reason: that path means a bare script was imported, so the
          // "old" graph is a different shader and its leftovers do not belong in
          // it. This runs BEFORE the group block so carried nodes inherit its
          // dangling-parentId cleanup, and so a group whose only surviving
          // member is a carried property is itself kept.
          if (unpositioned.length === 0) {
            const survivingIds = new Set(finalNodes.map((n) => n.id));
            // `realOldEdges` (above) is unwrapped, so the test matches
            // graphToCode's own decision exactly: a collapsed group rewrites
            // its boundary edges to synthetic group sockets, so a raw read
            // would see a property feeding OUT of a collapsed group as having
            // no consumer, call it an orphan, and carry a duplicate of a node
            // the parse legitimately produced. The panel carry above already
            // brought every orphan back (none is emitted), so this one now
            // matters where `codeEmitted` is null.
            const hasConsumer = new Set(realOldEdges.map((e) => e.source));
            const orphanProps = oldNodes.filter(
              (n) =>
                (n.data.registryType === 'property_float' ||
                  n.data.registryType === 'property_color') &&
                !hasConsumer.has(n.id) &&
                !survivingIds.has(n.id),
            );
            if (orphanProps.length > 0) finalNodes = [...finalNodes, ...orphanProps];

            // Preserve INACTIVE OUTPUT NODES the same way — and their incoming
            // edges with them (utils/sinkCarry.ts, pure and tested). Uses the
            // UNWRAPPED old edges for the reason `realOldEdges` exists.
            //
            // A TARGETED Output normally comes back from its own `parts` entry
            // instead, so the carry must skip it — EXCEPT when the module holds
            // no plain Output at all, which is exactly what a driving Raymarch
            // Output emits (`outputs = marchNode ? [] : contributingOutputs`).
            // The question is asked of the PARSE, not of the old graph: a
            // module with no Output has nothing a carried node could duplicate,
            // while "did a march drive" would also resurrect a material the
            // user had just deleted from the code panel by hand.
            const parseHasPlainOutput = result.nodes.some(isOutputNode);
            // The group-only view: a parked sink fed through a Branch or Portal
            // (carried above) gets that wire back, not a direct one.
            const inactiveSinks = carryInactiveSinks(oldNodes, groupOldEdges, oldActive?.id ?? null, survivingIds, parseHasPlainOutput);
            if (inactiveSinks.nodes.length > 0) {
              finalNodes = [...finalNodes, ...inactiveSinks.nodes];
              remappedEdges.push(...inactiveSinks.edges);
            }

            // Wires into an UNLIT Splat Output's Light sockets are in no line
            // of the module, so the parse cannot rebuild them (utils/splatLight.ts
            // `carryDormantLightEdges`, the edge half of the light-value carry
            // in `mergeMatch`). Inside this gate like every carry above: with
            // `unpositioned` nodes the old graph may be a different shader (a
            // bare-script import), where type-only pairing hands unrelated nodes
            // the old ids and would wire the new document's Light socket from
            // the previous one's feeder (review 2026-09-27). Before the
            // auto-expose below, so the carried socket stays on the node.
            const dormantLight = carryDormantLightEdges(
              oldNodes,
              finalNodes,
              // As drawn, like the parked sinks: a Light wire out of a Branch or
              // Portal comes back from it.
              groupOldEdges,
              remappedEdges,
              new Set(finalNodes.map((n) => n.id)),
            );
            if (dormantLight.length > 0) remappedEdges.push(...dormantLight);
          }

          // The array order is the namer's (topologicalSort queues roots in
          // it): every surviving node goes back to its old place, or the
          // carried ones — appended above — rename the parsed ones on the next
          // pass and the panel's text changes under an unchanged Apply.
          if (scope !== null) finalNodes = inOldOrder(finalNodes, oldNodes);

          // Preserve group nodes from the old graph — codeToGraph doesn't know about
          // them, so they'd otherwise be lost on every Save. Carry over both the
          // group containers themselves AND any parentId/extent on members whose
          // ID survived the merge. Skip when autoLayout ran: positions are now
          // absolute and reattaching them as group-relative would put children in
          // the wrong place.
          const oldGroups =
            unpositioned.length > 0 ? [] : oldNodes.filter((n) => n.type === 'group');
          if (oldGroups.length > 0) {
            const oldById = new Map(oldNodes.map((n) => [n.id, n]));

            // Restore parentId/extent on surviving children whose old node had them.
            finalNodes = finalNodes.map((n) => {
              const old = oldById.get(n.id);
              if (!old || !old.parentId) return n;
              // Only re-attach if the parent group is also surviving (it always
              // should be since we re-add groups below, but guard regardless).
              const restored = { ...n, parentId: old.parentId } as AppNode;
              if ((old as { extent?: 'parent' }).extent) {
                (restored as { extent?: 'parent' }).extent = 'parent';
              }
              return restored;
            });

            // Append surviving group nodes — but keep them BEFORE their children
            // in the array, since React Flow requires parent-before-child ordering.
            const groupsToKeep = oldGroups.filter((g) =>
              // A group is worth keeping if it still has at least one child
              // among the surviving (or freshly created) nodes.
              finalNodes.some((n) => (n as { parentId?: string }).parentId === g.id),
            );
            // Drop dangling parentIds for any child whose group is not kept.
            const keptGroupIds = new Set(groupsToKeep.map((g) => g.id));
            finalNodes = finalNodes.map((n) => {
              const pid = (n as { parentId?: string }).parentId;
              if (pid && !keptGroupIds.has(pid)) {
                const { parentId: _p, extent: _e, ...rest } = n as AppNode & { parentId?: string; extent?: unknown };
                void _p; void _e;
                return rest as AppNode;
              }
              return n;
            });
            // Groups must come first; suppress duplicates and prepend.
            const groupIdSet = new Set(groupsToKeep.map((g) => g.id));
            const withoutGroups = finalNodes.filter((n) => !groupIdSet.has(n.id));
            // Note: surviving group nodes from oldNodes carry their original
            // position/width/height/data — that's exactly what we want.
            finalNodes = [...groupsToKeep, ...withoutGroups];
          }

          // Auto-expose ports that have incoming edges (so handles render).
          // Shared with the load/import paths — one predicate, one union rule
          // (incl. the Output node's implicit default channels).
          autoExposeConnectedParamPorts(finalNodes, remappedEdges);
          // Exactly one active sink, whatever the carry produced.
          finalNodes = normalizeActiveOutput(finalNodes);

          if (imported) {
            // The file's OWN material settings, which the import stamped on
            // the previous graph's module-settings Output (projectImport.ts
            // applyConvertedScript), onto the file's: the per-key rule a
            // paired Output follows (`carryMaterialSettings`).
            const stamped = moduleSettingsOutput(canvasNodes);
            if (stamped && parsedOwnerId !== null) {
              finalNodes = finalNodes.map((n) => {
                if (n.id !== parsedOwnerId) return n;
                const owner = { ...n, data: { ...n.data } } as AppNode;
                carryMaterialSettings(owner, stamped, true);
                return owner;
              });
            }
            // The board drawings are the previous graph's too; recorded above,
            // with it, by the undo entry an import makes.
            useAppStore.setState({ drawings: [] });
          }
          setNodes(finalNodes, 'code');
          setEdges(remappedEdges, 'code');
          // The text now on the panel is the one just parsed, and nothing
          // regenerates it on purpose (syncSource is 'code'), so the scope
          // must follow it: left at the pre-Apply set, a node typed in this
          // Apply and deleted before the next would be carried back.
          // The names with it: each parsed node's label is its declared name.
          // The ring of older passes' scopes is done with — the text on the
          // panel is this one now.
          const parsedNames = new Map([...positioned, ...unpositioned].map((n) => [n.id, String(n.data.label)] as const));
          if (scope !== null) {
            useAppStore.setState({
              codeEmitted: parseIds,
              codeNames: parsedNames,
              codeScopes: [],
            });
          }

          // An Apply that could NOT put all of the text into the graph KEEPS
          // the text on the panel (utils/codeDraft.ts; owner, 2026-11-26): its
          // warnings quote lines the user is told to rewrite, and the pass
          // that follows every Apply — React Flow re-measures the replaced
          // nodes, which arms it — used to delete those very lines. The pass
          // still runs, here and at once, because the 3D view, the exports and
          // the node names must be the GRAPH's; it just no longer writes the
          // panel. A text kept from an earlier Apply that now reaches the graph
          // whole is released the same way, so the panel shows the graph's code
          // again. Any other Apply is left exactly as it was.
          const keepsText = dropsCode(result.errors);
          if (keepsText) useAppStore.getState().holdCodeDraft(codeStr, parseIds, parsedNames);
          else if (heldText) useAppStore.setState({ codeDraft: null });
          if (keepsText || heldText) {
            const applied = useAppStore.getState();
            emitGraphCode(applied.nodes, applied.edges, null, false);
            // The effect above recognises its own graph by these two refs (as
            // the cost effect's stamp does), so it does not run the pass again.
            prevNodesRef.current = applied.nodes;
            prevEdgesRef.current = applied.edges;
          }
        }
        // The parse's errors either way: whether the pass records history says
        // nothing about whether its text parsed.
        setCodeErrors(result.errors);
        outcome = blocking ? { epoch, ok: false, error: blocking.message, retry: false } : { epoch, ok: true };
      } finally {
        // A pass that wrote no graph forgets its text: asked for again, it is
        // parsed again — never skipped as done by the effect below, which
        // would then call the graph still on the canvas that text's.
        if (!outcome.ok) lastSyncedCodeRef.current = '';
        useAppStore.setState({ syncInProgress: false, codeSyncOutcome: outcome });
      }
    },
    [setNodes, setEdges, setCodeErrors, setSyncInProgress, emitGraphCode]
  );

  // Code → Graph (manual Save trigger)
  useEffect(() => {
    if (!codeSyncRequested || syncInProgress) return;
    // Taken WITH the request it belongs to, and put back for the next one: an
    // import that starts a fresh undo history (projectImport.ts `freshHistory`,
    // the embed bridge's host open) asks for a pass that leaves no history —
    // its bare script's conversion lands here AFTER that history was cleared,
    // and one entry would let an undo put the previous document's graph back.
    // So is the document it was asked for (`codeSyncEpoch`), and whether it is
    // an import's (`codeSyncImported`).
    const { codeSyncHistory: recordHistory, codeSyncEpoch: epoch, codeSyncImported: imported } = useAppStore.getState();
    useAppStore.setState({ codeSyncRequested: false, codeSyncHistory: true, codeSyncImported: false });

    // Every request ends with how it ended (the store's `codeSyncOutcome`):
    // the two below here, any other in doCodeSync.

    // Asked for under a document another has replaced since (an import, NEW):
    // its text is not this graph's, so there is nothing to parse into it.
    if (epoch !== useAppStore.getState().documentEpoch) {
      requestEnded(epoch, REPLACED_FIRST, true);
      return;
    }

    // A kept text (utils/codeDraft.ts) is what the panel shows, so it is what
    // Apply reads — and applying it again unchanged does nothing, like any
    // text the last Apply already read.
    const draft = useAppStore.getState().codeDraft;
    if (draft) {
      // Nothing new to parse: the graph is what the last Apply of it made.
      if (draft.code === draft.applied) {
        requestEnded(epoch);
        return;
      }
      useAppStore.setState({ codeDraft: { ...draft, applied: draft.code } });
      void doCodeSync(draft.code, recordHistory, epoch, imported);
      return;
    }

    // Skip code→graph sync if the code hasn't been manually edited
    // (i.e. it was generated from the graph — nothing to parse back). The
    // graph on the canvas already IS this text's (`lastSyncedCodeRef` names
    // no other), so the request ends as one whose graph landed. Never an
    // import's: whatever is on the canvas — the same file opened under
    // another name, with ink drawn on it since — is another document's.
    if (!imported && code === lastSyncedCodeRef.current) {
      requestEnded(epoch);
      return;
    }

    lastSyncedCodeRef.current = code;
    // Fire-and-forget: doCodeSync is async only because it fetches the parser
    // chunk, it owns its own error reporting, and there is nothing here to do
    // once it lands — `syncInProgress` is what the rest of the hook waits on.
    void doCodeSync(code, recordHistory, epoch, imported);
  }, [codeSyncRequested, syncInProgress, doCodeSync, code]);

  // Recalculate complexity (use ref to avoid double-run when updating output node cost)
  const lastCostRef = useRef(-1);
  const lastCountRef = useRef(-1);
  const prevCostGraphRef = useRef<{ nodes: AppNode[]; edges: typeof edges } | null>(null);
  useEffect(() => {
    // Same inert-frame skip as the graph→code effect above: cost reads node
    // data + reachability only, so a position/selection-only identity change
    // would re-run the BFS for an answer that cannot differ.
    const prev = prevCostGraphRef.current;
    prevCostGraphRef.current = { nodes, edges };
    if (prev && sameGraphSemantics(prev.nodes, nodes, prev.edges, edges)) return;

    // Reachable-cost BFS lives in nodeCost.ts (shared with the store's device
    // selection, so activating a measured cost profile reprices the total even
    // though it doesn't change nodes/edges). Reads the override-aware ACTIVE table.
    // Same entry-point unwrap graphToCode and cpuEvaluator do: collapse state
    // must not change the compiled output, and it must not change the budget.
    const unwrapped = unwrapCollapsedGroupEdges(nodes, edges);
    // Seed omitted, i.e. `costSeeds` — the ONE answer to "which sinks does the
    // total price", shared with the store's device selection so the two can
    // never walk different sets. This used to resolve `activeSink` here and
    // hand it to `sinkCosts` below as an already-priced entry, saving one
    // reverse-BFS; that shortcut assumed the total IS one sink's subtree, and
    // it stops being true as soon as several Outputs contribute — the union
    // price would land on one node's badge.
    const total = computeReachableCost(nodes, unwrapped);
    // The nodes that total adds up — the bar's "Nodes: N". Its own bail
    // term: a zero-priced node joining the shader moves the count alone.
    const count = countReachableNodes(nodes, unwrapped);

    // Every sink carries its OWN price (`sinkCosts`): an Output's badge is
    // what the shader would cost with it active — so two candidate outputs can
    // be compared before one is clicked. Asked BEFORE the bail below: a badge
    // can be wrong while the total stands — a node wired into an Output that
    // is not active, or an Apply, whose parse hands every Output back at its
    // bare table price.
    const perSink = sinkCosts(nodes, unwrapped);
    const needsOutputUpdate = sinkBadgesStale(nodes, perSink);

    if (total === lastCostRef.current && count === lastCountRef.current && !needsOutputUpdate) return;
    lastCostRef.current = total;
    lastCountRef.current = count;

    // Collapse the `totalCost` write and the output-node cost writes into a
    // single setState so we don't re-enter this effect twice for one change.
    useAppStore.setState((state) => ({
      totalCost: total,
      reachableNodeCount: count,
      ...(needsOutputUpdate ? { nodes: stampSinkCosts(state.nodes, perSink) } : {}),
    }));

    // The badge write mints a fresh `nodes` array AND a fresh `data` ref on
    // every sink it touches, and `sameGraphSemantics` treats a changed `data`
    // ref as a real change — so without this the graph→code effect above would
    // re-run graphToCode (1-2 ms at a few hundred nodes) plus a setCode round
    // over a graph whose ONLY difference is a cost badge codegen never reads,
    // and this effect would re-run its own BFS to reach the `total ===
    // lastCostRef.current` bail. Stamping both refs with the array we just
    // wrote makes each of them recognise its own write and bail on the cheap
    // identity check instead.
    //
    // Gated on `prevNodesRef.current === nodes`, which is true exactly when the
    // graph→code effect has already consumed THIS array (it stamps the ref
    // before its own inert bail). When it bailed earlier — `syncSource` is
    // 'code', or a sync is in progress — the ref still points at an older
    // array, and stamping then would suppress a codegen pass that has yet to
    // happen.
    if (needsOutputUpdate && prevNodesRef.current === nodes) {
      const stamped = useAppStore.getState().nodes;
      prevNodesRef.current = stamped;
      prevCostGraphRef.current = { nodes: stamped, edges };
    }
  }, [nodes, edges]);
}
