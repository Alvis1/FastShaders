import { create } from 'zustand';
import {
  applyNodeChanges,
  applyEdgeChanges,
  type NodeChange,
  type EdgeChange,
} from '@xyflow/react';
import type {
  AppNode,
  AppEdge,
  SyncSource,
  ParseError,
  GroupNodeData,
  NoteNodeData,
  BoundarySocket,
  CodeSpan,
  CodeNodeSpans,
  TSLDataType,
} from '@/types';
import { getNodeValues } from '@/types';
import { generateId, generateEdgeId } from '@/utils/idGenerator';
import { graphIsBlank } from '@/tutorials/tutorialTypes';
import type { TutorialRun } from '@/tutorials/tutorialTypes';
import { TUTORIALS } from '@/tutorials/tutorialDefs';
import type { ImportNote, ImportNoteLine } from '@/utils/importNote';
import type { ZipLimitKind } from '@/utils/zipReader';
import { t } from '@/i18n';
import { fillTemplate } from '@/utils/fillTemplate';
import { isEmbedMode } from '@/embed/embedMode';
import type { NodePreviewTarget } from '@/utils/nodePreview';
import { NODE_REGISTRY } from '@/registry/nodeRegistry';
import { randomGroupColor, nextGroupLabel } from '@/utils/newNodeValues';
import { organizeLayout } from '@/engine/layoutEngine';
// NB the two built-in libraries are deliberately NOT imported here — see
// instantiateBuiltinTexture, which loads them on demand so that the Babel
// front end behind `buildCodeGroup` stays out of every page's boot chunk.
import complexityData from '@/registry/complexity.json';
import { bridgeEdgesAcrossDeletedNodes, restoreCollapsedEdges, unwrapCollapsedGroupEdges, unwrapGroupsOnly } from '@/utils/edgeUtils';
import {
  MIN_GROUP_W,
  MIN_GROUP_H,
  GROUP_PADDING,
  GROUP_HEADER_H,
  GROUP_BADGE_CLEARANCE,
  EST_NODE_W,
  EST_NODE_H,
  COLLAPSED_MEMBER_CLASS,
  groupDescendantIds,
  hiddenByInnerCollapse,
  groupFrameSize,
  measuredNodeSize,
  absoluteNodePosition,
} from '@/utils/groupFrame';
import { planBakeCommit, bakeObstacles, BAKED_IMAGE_BOX, BAKED_PILL_GAP, type BakeCommitInput, type BakeCommitPlan } from '@/utils/bakeCommit';
import { safeJsonReviver } from '@/utils/safeJson';
// colorUtils' only import is type-only, so it is a runtime LEAF and its
// exports are guaranteed initialised by the time anything can reach them —
// which matters because `loadHexColor` reads HEX6 from this file's module-scope
// `create()` body (see costTable.ts's header for what evaluating across the
// store's import cycle costs).
import { HEX6 } from '@/utils/colorUtils';
import { authoredUniformChange } from '@/utils/uniformOverride';
import { normalizeChainOperands } from '@/utils/chainOperands';
import { draftAfterGraphWrite, errorsAfterGraphWrite, panelText, type CodeDraft } from '@/utils/codeDraft';
import { nodeCostPoints, computeReachableCost, imageNodeCost, getCost, sinkCosts, sinkBadgesStale, stampSinkCosts, freshNodeCost } from '@/utils/nodeCost';
// From the LEAF cost table, not from nodeCost: both of these are called at
// MODULE SCOPE below (loadCostProfiles + the boot setCostOverrides), and
// nodeCost sits in an import cycle that runs back through this file — so
// reaching them through it re-entered a half-initialised module and threw a
// TDZ ReferenceError depending on which module the entry point hit first.
// costTable.ts imports nothing and therefore can never be caught mid-init.
import { setCostOverrides } from '@/utils/costTable';
import { setDeviceBudget } from '@/utils/budgetPoints';
import { VR_HEADSETS, UNLIMITED_DEVICE_ID, deviceCostOverrides, type VRHeadset } from '@/registry/vrHeadsets';
import {
  type ParsedCostFile, type CostProfile, profileFromParsed, createManualProfile, parseStoredCostProfiles,
} from '@/utils/costOverride';
import { makeDataNodeData, sanitizeDataNodes } from '@/utils/dataNode';
import { sanitizeDataRangeNodes } from '@/utils/dataRangeFormula';
import {
  sanitizeOutputMaterials,
  sanitizeOutputMaterialsReport,
  unfoldOutputMaterials,
  pruneOrphanMaterialEdges,
} from '@/utils/outputMaterials';
import { normalizeActiveOutput, clearActiveOutput, isSinkNode } from '@/utils/sdfPartition';
import { migrateLegacyNodeTypes } from '@/registry/legacyNodeTypes';
import {
  loadOptionalCategories, OPTIONAL_CATEGORY_KEYS,
  type OptionalCategory, type OptionalCategoryFlags,
} from '@/registry/optionalCategories';
// The import-free leaf, read at MODULE SCOPE below (the costTable TDZ rule):
// never glbImportGate or glbImportCopy, which reach the store's own cycle.
import { ALLOW_MANY_MATERIALS_KEY, allowManyMaterialsFrom } from '@/utils/glbImportLimits';
// Another import-free leaf (the generator's opt-in), read at module scope too.
import { GENERATOR_FLAG_KEY, generatorModeFrom, type GeneratorMode, type GeneratorRequest } from '@/utils/generatorFlag';
import {
  exceedsImageBudget,
  makeImageNodeFromEncode,
  LIBRARY_IMAGE_BUDGET_COUNT,
  MAX_LIBRARY_IMAGE_CHARS,
  resolveImageDrop,
  sanitizeImageNodes,
  uniqueImageChars,
  type ImageOriginInfo,
} from '@/utils/imageNode';
import {
  harvestImagePayloads,
  imagePayloadsForStorage,
  libraryPayloadsForStorage,
  newRefBudget,
  resolveImageRefs,
} from '@/utils/imagePayloadRefs';
import { composeImportNoteLines, imageDropReport, type ImageDropReport } from '@/utils/imageImportNote';
import { stashImageOrigin } from '@/utils/imageOriginCache';
import { autoExposeConnectedParamPorts } from '@/utils/exposedPorts';
import {
  exposeWiredChannels,
  makeOpacityReadable,
  freeFrameSpot,
  libraryWireEdges,
  libraryWireOutput,
  placementObstacles,
  takenOutputChannels,
} from '@/utils/libraryAutoWire';
import { selectionOnlyGraphChange } from '@/utils/graphSemantics';
import { sanitizeDrawings, MAX_STROKES, MAX_TOTAL_POINTS, type DrawStroke } from '@/utils/drawings';
import {
  sanitizePalettes,
  sanitizePaletteName,
  mintPaletteId,
  MAX_PALETTES_PER_SHADER,
  type Palette,
} from '@/utils/palettes';
import { sanitizeEdgeExtras } from '@/utils/edgeExtras';
import { sanitizeGraphShape } from '@/utils/graphShape';
import { isKnot, isPassThroughNode, passThroughSource, remapTunnelLinks } from '@/utils/passThrough';
import { renameCopiedEntrances } from '@/utils/portalNames';
import { toAsciiStorageJson } from '@/utils/asciiStorage';
import type { DesktopAutosaveRuntime } from '@/utils/desktopAutosave';
// Eval-mode telemetry: `evalLog` is a no-op outside a study session, so these
// calls cost one boolean check in normal use. The chokepoint set is pinned by
// src/eval/evalHooks.test.ts. telemetry.ts never imports this store (bridge
// pattern), so the dependency is one-way.
import { evalLog, evalShaderName, isEvalSessionActive, nodeEditFields } from '@/eval/telemetry';
import type { PreviewMesh } from '@/utils/previewMesh';
import type { MeshInventory, PreviewSplatFacts } from '@/utils/meshInventory';
import type { PreviewShape } from '@/engine/exportModel';
import { savePreviewMeshToCache, announceMeshCacheFull } from '@/utils/previewMeshCache';
import { encodeImageFile } from '@/utils/imageImport';
import { filePictureOrientation } from '@/utils/pictureOrientation';
import { transposeCsv, type ParsedCsv } from '@/utils/csvParser';
import { NOTE_BODY_COLOR, NOTE_HEADER_COLOR, NOTE_HEIGHT, NOTE_WIDTH } from '@/utils/noteDefaults';
import { linkLanguage, searchWithoutLang } from '@/utils/linkLanguage';
import { beforeDocumentReplaced } from '@/utils/documentReplace';
import { persistDocumentId } from '@/backup/documentIdentity';

/**
 * A user-saved group: the group node + every member node + every edge that lives
 * entirely inside the group. Stored verbatim with original IDs; instantiation
 * remaps them at drop time.
 */
export interface SavedGroup {
  id: string;
  name: string;
  color: string;
  nodes: AppNode[];
  edges: AppEdge[];
}

const SAVED_GROUPS_KEY = 'fs:savedGroups';

// The frame-size reader and the resize grip's floors live in a zero-import LEAF
// (`utils/groupFrame.ts`) so `utils/outputMaterials.ts` can read them: that
// module sits inside THIS store's import cycle
// (nodeCost → outputMaterials → exposedPorts → edgeUtils → useAppStore), and a
// second edge back into the store from inside it is the costTable TDZ lesson.
// RE-EXPORTED here so GroupNode.tsx and store/groupCollapse.test.ts keep their
// one import site for "how big is that frame".
export { MIN_GROUP_W, MIN_GROUP_H, groupFrameSize };

// Exported for savedGroupsSanitize.test.ts — App.tsx's mount effect calls it
// against the real localStorage, the test re-runs it against a stubbed one.
export function loadSavedGroups(): SavedGroup[] {
  return loadSavedGroupsReport().groups;
}

/**
 * The saved-group library plus how many image payloads the HARD caps stripped
 * while it loaded (N8) and how many Output sections the load had to trim
 * (decision 9) — App.tsx (`seedFromStored`) reports both counts and writes the
 * repaired library back, so each notice fires once rather than on every boot.
 */
export interface StoredGroupsReport {
  groups: SavedGroup[];
  /** Image payloads the HARD caps stripped while the library loaded (N8). */
  strippedImages: number;
  /** Output sections / mesh assignments dropped or emptied (decision 9),
   *  counted only for groups that survive the load. */
  outputSectionsTrimmed: number;
}

const EMPTY_GROUPS_REPORT = (): StoredGroupsReport => ({ groups: [], strippedImages: 0, outputSectionsTrimmed: 0 });

export function loadSavedGroupsReport(): StoredGroupsReport {
  try {
    const raw = localStorage.getItem(SAVED_GROUPS_KEY);
    if (!raw) return EMPTY_GROUPS_REPORT();
    return parseStoredGroupsReport(JSON.parse(raw, safeJsonReviver));
  } catch {
    return EMPTY_GROUPS_REPORT();
  }
}

/**
 * The library restore behind {@link loadSavedGroupsReport}, from an already
 * PARSED value — split out so the desktop room's file store
 * (store/desktopAutosaveBoot.ts) runs exactly the same sanitisers on its own
 * document, so BOTH counts (N8 images, decision-9 sections) exist there too.
 * Behaviour-free: `loadSavedGroupsReport` is now read + parse + this.
 */
export function parseStoredGroupsReport(parsed: unknown): StoredGroupsReport {
  let strippedImages = 0;
  let outputSectionsTrimmed = 0;
  try {
    if (!Array.isArray(parsed)) return EMPTY_GROUPS_REPORT();
    const candidates = parsed.filter(
      (g): g is SavedGroup =>
        g && typeof g.id === 'string' && Array.isArray(g.nodes) && Array.isArray(g.edges),
    );
    // The library stores each image payload ONCE (utils/imagePayloadRefs.ts),
    // and a ref may point into an EARLIER group. So the inline payloads are
    // harvested from the RAW groups before the per-group pass: a group its own
    // catch drops below still vouches for the payloads other groups reference.
    // ONE budget for the whole document, spent in group order, as the writer
    // spent it.
    const index = harvestImagePayloads(candidates.flatMap((g) => g.nodes));
    const budget = newRefBudget();
    const groups = candidates
      // This is the THIRD untrusted restore path (same localStorage trust
      // level as fs:graph), and instantiating a group clones these
      // nodes/edges straight into the live graph — so it gets the same
      // repairs loadGraph and applyProjectToStore run: image/data payload
      // bounds, edge-`data` sanitizing (TypedEdge reads `data` during RENDER,
      // where a throw takes the whole app down; an older file's routing points are dropped there),
      // and exposedPorts normalization
      // (ShaderNode does `new Set(data.exposedPorts)` during render, and
      // `new Set(5)` throws) — and Output mesh-target lists, since a group may
      // legitimately CONTAIN an Output (groupSelection filters only groups and
      // notes) and instantiating one clones it into the live graph
      // (`instantiateSavedGroup` then folds a second Output into the existing
      // one — the singleton rule). Without this, a tampered `fs:savedGroups`
      // could plant an unbounded target payload that then rides every history
      // clone, the autosave and the project embed.
      // Per-group try/catch, and a per-group shape pass. Without the catch, a
      // throw anywhere in this map escaped to the outer one and returned `[]`,
      // which EMPTIES the whole library — and the next saved group then
      // re-persists that empty array, destroying every group the user had,
      // each with its embedded images. One bad entry should cost one entry.
      .map((g) => {
        try {
          const shape = sanitizeGraphShape<AppNode, AppEdge>(g.nodes, g.edges);
          shape.nodes = migrateLegacyNodeTypes(shape.nodes);
          autoExposeConnectedParamPorts(shape.nodes, shape.edges);
          // Refs resolve BEFORE the hard caps, so the caps judge the real
          // payload; a ref that cannot be resolved is an image the load could
          // not restore, and N8 reports it with the rest.
          const refs = resolveImageRefs(shape.nodes, index, budget);
          // The group's own edges: a wired Tile/Offset blocks the legacy UV fold.
          const imgs = sanitizeImageNodes(refs.nodes, shape.edges, false);
          // The Output sections are sanitized WITH a count (decision 9).
          const secs = sanitizeOutputMaterialsReport(sanitizeDataRangeNodes(sanitizeDataNodes(imgs.nodes).nodes));
          // ONE Output NODE per material, on the group's own SANITIZED edges
          // (the split re-points and re-ids some of them). A group is stored
          // and instantiated as-is, so a folded Output inside one has to be
          // split here too or it would arrive folded into a split graph.
          const split = unfoldOutputMaterials(secs.nodes, sanitizeEdgeExtras(shape.edges));
          // A saved group is a FRAGMENT: which sink is active belongs to
          // the graph it lands in, so a stale flag inside the group is
          // stripped here and the live graph's choice wins on instantiate.
          const nodes = clearActiveOutput(split.nodes);
          const group = {
            ...g,
            nodes,
            // A dropped section leaves no wires behind.
            edges: pruneOrphanMaterialEdges(nodes, split.edges).edges,
          };
          // Counted only once the group survives: one the catch drops takes
          // its images with it and is not what the notice describes.
          strippedImages += imgs.strippedCount + refs.dangling;
          outputSectionsTrimmed += secs.trimmed;
          return group;
        } catch {
          return null;
        }
      })
      .filter((g): g is SavedGroup => g !== null);
    return { groups, strippedImages, outputSectionsTrimmed };
  } catch {
    return { groups: [], strippedImages: 0, outputSectionsTrimmed: 0 };
  }
}

// Once-per-failure-streak guards so a quota-stuck store doesn't re-alert on
// every debounced write; reset by the next successful write.
let graphQuotaWarned = false;
let groupsQuotaWarned = false;

/**
 * The graph's image-payload size at the last QuotaExceeded write, or null while
 * saving is working.
 *
 * A quota failure is not transient — the payload is still too big on the next
 * edit — but `saveGraph` retried unconditionally, so every subsequent edit for
 * the rest of the session paid a full `JSON.stringify` of a multi-megabyte
 * graph (MEASURED: 3,004,932 chars in ~8 ms, allocated as ~6 MB of UTF-16) plus
 * the throw, and saved nothing. Backing off until the IMAGE total actually
 * shrinks is the cheap, honest test: images are the only term that can be
 * megabytes, they are what pushes the write over the origin budget, and
 * removing one is the user's only real remedy.
 *
 * Deliberately NOT a pre-emptive size threshold. Refusing to write a payload
 * the browser would have accepted loses work that is currently saved, which is
 * a worse failure than the wasted stringify; and a graph with NO images never
 * arms the backoff (`> 0` below), so a quota exhausted by some other origin key
 * still retries every edit, exactly as it always did.
 */
let graphQuotaBlockedAtImageChars: number | null = null;

// Exported for App.tsx's boot write-back (a library the load had to repair).
export function persistSavedGroups(groups: SavedGroup[]) {
  // Desktop room: the library goes to its file (utils/desktopAutosave.ts), and
  // `fs:savedGroups` is left as it was — the one-time migration source. Gated
  // on graphPersistence there, like the graph (node-editor.html's store must
  // not write either file).
  if (desktopAutosave) {
    if (graphPersistence) {
      desktopAutosave.save('savedGroups', () => ({
        nodes: groups.flatMap((g) => g.nodes),
        build: (storeImages) => groups.map((g) => ({ ...g, nodes: storeImages(g.nodes) })),
      }));
    }
    return;
  }
  try {
    // Pure ASCII, or one Latvian letter doubles the value's cost in WebKit —
    // see utils/asciiStorage.ts. Each image payload once per library — see
    // utils/imagePayloadRefs.ts; the value stays a bare array.
    localStorage.setItem(SAVED_GROUPS_KEY, toAsciiStorageJson(libraryPayloadsForStorage(groups)));
    groupsQuotaWarned = false;
  } catch {
    // Quota exceeded or private mode. The in-memory library stays usable this
    // session but will NOT survive a reload — tell the user (ground truth:
    // warn from the actual failure, not a size guess).
    if (!groupsQuotaWarned) {
      groupsQuotaWarned = true;
      useAppStore.getState().enqueueLimitNotice({
        id: generateId(),
        kind: 'storage-quota',
        slot: 'savedGroups',
      });
    }
  }
}

/**
 * Which corner of a dropped group's frame lands on the drop point.
 *
 * A DRAG from the asset bar puts the TOP-RIGHT corner under the pointer
 * (owner, 2026-10-01): the frame hangs left and down from where the finger or
 * pointer let go, so the group never lands under the bar it came from. A
 * click/Enter add keeps the top-left corner at its scattered canvas-centre
 * point — nothing was aimed there.
 */
export type GroupDropAnchor = 'top-left' | 'top-right';

/**
 * Clone a group snapshot (container + members + internal edges) with fresh ids,
 * with the frame's `anchor` corner at `position`. First node in
 * `snapshot.nodes` must be the group container; the rest are its members
 * (parent-relative, so they follow the frame).
 */
function cloneGroupSnapshot(
  snapshot: { nodes: AppNode[]; edges: AppEdge[] },
  position: { x: number; y: number },
  anchor: GroupDropAnchor = 'top-left',
  live: readonly AppNode[] = [],
): { group: AppNode; members: AppNode[]; edges: AppEdge[]; idMap: ReadonlyMap<string, string> } {
  const idMap = new Map<string, string>();
  for (const n of snapshot.nodes) idMap.set(n.id, generateId());

  const [originalGroup, ...originalMembers] = snapshot.nodes;
  const newGroupId = idMap.get(originalGroup.id)!;
  // The frame as it will be DRAWN (a collapsed group is its pill), read through
  // the one size reader — a built-in preset carries `style` only.
  const dx = anchor === 'top-right' ? groupFrameSize(originalGroup).w : 0;

  const group: AppNode = {
    ...cloneNodeSharingPayloads(originalGroup),
    id: newGroupId,
    position: { x: position.x - dx, y: position.y },
    parentId: undefined,
    selected: false,
  } as AppNode;

  // A Portal Out's `link` (utils/passThrough.ts) follows a copied entrance, and
  // otherwise survives only while it names a Portal In of the graph the group
  // lands in (`live`); anything else arrives as a broken exit. A copied
  // entrance is a NEW portal and takes a free name (utils/portalNames.ts).
  const members: AppNode[] = renameCopiedEntrances(remapTunnelLinks(originalMembers.map((m) => {
    const out = {
      ...cloneNodeSharingPayloads(m),
      id: idMap.get(m.id)!,
      parentId: newGroupId,
      selected: false,
    } as AppNode & { extent?: unknown };
    delete out.extent;
    return out as AppNode;
  }), idMap, 'keep-if-live', live), live);

  const edges: AppEdge[] = snapshot.edges.map((e) => {
    const src = idMap.get(e.source) ?? e.source;
    const tgt = idMap.get(e.target) ?? e.target;
    return {
      ...structuredClone(e),
      id: generateEdgeId(src, e.sourceHandle ?? 'out', tgt, e.targetHandle ?? 'in'),
      source: src,
      target: tgt,
      selected: false,
    };
  });

  return { group, members, edges, idMap };
}

/**
 * Drop a BUILT-IN library group (a texture, a preset) onto the canvas at
 * `position`, as one history entry.
 *
 * The two libraries are one pipeline — `codeGroupBuilder.buildCodeGroup` builds
 * both, and a user experiences the two tiles as the same gesture — so the
 * placement rules live here once instead of being kept in step in two actions
 * that differed only in which `find()` fed them: fresh ids via
 * `cloneGroupSnapshot`, the group container FIRST because React Flow requires a
 * parent before its children, and one `pushHistory` for the whole drop.
 *
 * `instantiateSavedGroup` deliberately does NOT route through here: a
 * user-saved group may legitimately contain an Output, so it needs the mesh
 * target / active-sink / fold repairs re-run against the COMBINED node list.
 *
 * `wire` (a PRESS while the graph has a plain Output, utils/libraryAutoWire.ts)
 * wires the asset's own Output channels into every socket that is still EMPTY
 * — never replacing a wire — exposing any it lands on (and switching
 * Transparent on for a wire into Opacity, `makeOpacityReadable`), in the same
 * history entry, and puts the frame BESIDE the Output. When none of the asset's
 * sockets is free, `position`/`anchor` (the press's scattered point, or the
 * drop point) is used and nothing is wired. Either way the frame takes the
 * nearest spot from there that lands on nothing drawn (`freeFrameSpot`).
 * Everything is asked HERE, after the library's `import()` resolved: the
 * Output may have been wired, deleted or replaced since the press.
 */
function placeLibraryGroup(
  snapshot: { nodes: AppNode[]; edges: AppEdge[]; outputEdges?: AppEdge[] } | undefined,
  position: { x: number; y: number },
  anchor?: GroupDropAnchor,
  wire?: LibraryWire,
): LibraryPlacement | null {
  if (!snapshot || snapshot.nodes.length === 0) return null;
  const state = useAppStore.getState();
  const target = wire ? libraryWireOutput(state.nodes, state.edges) : null;
  const taken = target ? takenOutputChannels(state.nodes, state.edges, target.id) : new Set<string>();
  const free =
    wire && target?.id === wire.outputId
      ? (snapshot.outputEdges ?? []).filter((e) => !!e.targetHandle && !taken.has(e.targetHandle))
      : [];
  // The frame slides to the nearest spot that lands on nothing already drawn
  // — another group, a loose node, the Output itself (owner, 2026-10-17: every
  // add, not only a wired press). Wired, the IDEAL top-right corner is
  // `wire.beside`; otherwise it is the press's or the drop's point at
  // `anchor`. The frame size is only known here.
  const { w, h } = groupFrameSize(snapshot.nodes[0]);
  const ideal =
    wire && free.length > 0
      ? { x: wire.beside.x - w, y: wire.beside.y }
      : { x: anchor === 'top-right' ? position.x - w : position.x, y: position.y };
  const at = freeFrameSpot({ ...ideal, w, h }, placementObstacles(state.nodes));
  const { group, members, edges, idMap } = cloneGroupSnapshot(snapshot, at, 'top-left', state.nodes);
  const wires = target && free.length > 0 ? libraryWireEdges(free, idMap, target.id, taken) : [];
  const handles = wires.map((e) => e.targetHandle).filter((h): h is string => !!h);
  state.pushHistory();
  useAppStore.setState((s) => ({
    nodes: [
      group,
      ...(target && wires.length > 0
        ? s.nodes.map((n) => (n.id === target.id ? makeOpacityReadable(exposeWiredChannels(n, handles), handles) : n))
        : s.nodes),
      ...members,
    ] as AppNode[],
    edges: [...s.edges, ...edges, ...wires] as AppEdge[],
    syncSource: 'graph' as SyncSource,
    isUndoRedo: false,
  }));
  return { groupId: group.id, wired: wires.length };
}

/** A press's wiring request: the Output it saw, and the IDEAL top-right corner
 *  for the frame beside it (flow coords). */
export interface LibraryWire {
  outputId: string;
  beside: { x: number; y: number };
}

/** Where a library group landed, and how many Output wires came with it. */
export interface LibraryPlacement {
  groupId: string;
  wired: number;
}

/** A dropped CSV whose column count exceeds COLUMN_WARN_THRESHOLD, awaiting the
 *  user's choice (cancel / place as-is / transpose) via CsvImportModal. Parsed
 *  once at drop time; position is already in flow coordinates. */
interface PendingCsvImport {
  id: string;
  fileName: string;
  columnCount: number;
  rowCount: number;
  parsed: ParsedCsv;
  position: { x: number; y: number };
}

/**
 * A dropped SHADER file awaiting its answer — Open or Add
 * (`components/Modals/ShaderImportModal.tsx`).
 *
 * The File itself rides the queue, unread: all three drop surfaces (the
 * canvas, the 3D preview, the code panel) raise the dialog, and only the
 * answer decides which of the two reads it needs — Open installs the
 * archive's model, Add must not. Session-only, like every other queue here:
 * never history, never the autosave, never a shared file.
 *
 * `source` is where the drop landed. An 'iframe' one has ALREADY passed the
 * forwarded-shader confirm on its surface — sandboxed shader code can forge a
 * drop, and a dialog it forged could still be answered by the user — so this
 * field is carried for the record, not re-checked here.
 */
export interface PendingShaderImport {
  id: string;
  file: File;
  /** Bounded for display (`sanitizeDroppedName`); never used to read the file. */
  fileName: string;
  source: 'dom' | 'iframe';
  /**
   * Run once, when the answer has settled, so the raising surface can finish
   * the REST of the drop it received — the 3D model dropped WITH the shader,
   * its own "the other files were ignored" notice — without this queue having
   * to know what else was in that drop.
   *
   * 'imported' = an answer ran and landed; 'failed' = it ran and did not (the
   * dialog has already said why); 'cancelled' = there was no answer, so a
   * surface should do nothing more with that drop either. A function on a
   * queued item, like `LimitNotice.proceed`.
   */
  onResolved?: (outcome: 'imported' | 'failed' | 'cancelled') => void;
}

/**
 * A limit/storage event awaiting user acknowledgement via LimitModal (shown
 * one at a time). Drop-time image notices carry the original File + drop
 * position so "Add anyway" can re-run the import with limits ignored.
 */
/** Which localStorage slot a storage notice is about — picks the translated
 *  wording (N7 accusative / N8 locative), never a free-form English string. */
export type StorageSlot = 'graph' | 'savedGroups';

export interface LimitNotice {
  id: string;
  kind:
    | 'image-too-large'      // still over the per-image budget after downscale retries
    | 'image-too-many-pixels'// source dimensions exceed the decode guard
    | 'image-total-cap'      // adding it would cross the all-images budget
    | 'image-revert-cap'     // restoring an image's original would cross it
    | 'image-resolution-cap' // a Resolution pick that GROWS the payload would cross it (N6)
    | 'image-pick-cap'       // choosing a texture (or a file) that GROWS this node's payload would cross it
    | 'image-library-cap'    // saving a group would cross the saved-group library's own budget
    | 'image-device-downscaled' // resized to fit the target device's texture cap (informational)
    | 'images-stripped'      // an imported project had payloads over the limits
    | 'storage-quota'        // a localStorage write actually failed
    | 'images-stripped-on-load' // fs:graph / fs:savedGroups LOAD stripped payloads failing the hard caps
    | 'images-missing'       // a project block's imageRefs had no matching image in its own module (the node stays, without pixels)
    | 'zip-limit'            // an imported .zip crossed a zipReader cap (N2) — nothing was changed
    | 'output-sections-trimmed' // a restore dropped or emptied Output sections / mesh assignments past the caps or invalid (decision 9)
    | 'autosave-file-failed' // desktop: writing the autosave file failed (N7 desktop)
    | 'autosave-file-read-failed'; // desktop: reading it failed; file writes paused this session
  fileName?: string;
  /** For `zip-limit`: which reader cap and its numbers (zipReader `ZipLimitError`). */
  zipLimit?: { kind: ZipLimitKind; limit: number; value: number };
  /** Free-form context for the message (count, sink name, dimensions…). */
  detail?: string;
  /** storage-quota, images-stripped-on-load and output-sections-trimmed: which
   *  stored slot (output-sections-trimmed: undefined = an opened file). */
  slot?: StorageSlot;
  file?: File;
  position?: { x: number; y: number };
  /** For `image-total-cap`: the drop already encoded within the per-image
   *  budget — "Add anyway" places THIS payload instead of re-encoding at the
   *  relaxed dimension cap (which would silently produce a heavier image).
   *  `origin` rides along so the override keeps the drop's revert stash. */
  encoded?: {
    dataUrl: string;
    width: number;
    height: number;
    lossless?: boolean;
    origin?: ImageOriginInfo;
    /** The drop's N5 report, posted once "Add anyway" actually places the
     *  image — a cancelled image never shows a "Reduced to…" line. */
    report?: ImageDropReport;
  };
  /** The drop's convert-or-keep choice, carried so an "Add anyway" re-encode
   *  doesn't silently convert an image the user asked to keep as-is. */
  convert?: boolean;
  /** For `image-resolution-cap`: the resolution the pick would have set.
   *  `raising` = it adds pixels. The refusal is on BYTES and a step down can
   *  grow them too, so this only picks the wording ("Raising" / "Resizing"). */
  resize?: { width: number; height: number; raising?: boolean };
  /** For a notice raised by an image DROP: which drop, so an "Add anyway"
   *  merges its report into that drop's note (`showImageDropReports`) instead
   *  of replacing the lines the rest of the batch posted. */
  dropId?: string;
  /** Several image nodes are being added and no single file name applies:
   *  the notice says "these images" instead of "this image". */
  nameFallback?: 'these-images';
  /**
   * The one-shot override for a notice raised by a path that places nothing
   * from a File (paste, duplicate, saved-group instantiate or save):
   * `resolveLimitNotice` runs it on 'proceed', AFTER committing the checkbox.
   *
   * A closure makes the notice NON-SERIALISABLE. `pendingLimitNotices` is
   * session-only state read by nothing but the store and LimitModal, and it
   * must stay that way: never persisted, never cloned into history, never
   * `structuredClone`d (which would throw on the function).
   */
  proceed?: () => void;
  /** For `image-device-downscaled`: informational context only — the node is
   *  already placed; this notice just tells the user what was resized and why. */
  downscale?: {
    deviceLabel: string;
    cap: number;
    sourceW: number;
    sourceH: number;
    finalW: number;
    finalH: number;
  };
}

/**
 * Which settings menu the right-click opens. Most nodes take the generic
 * `'node'` menu; the dataviz family each have their own because their controls
 * are neither plain numbers nor exposable ports (a colormap picker, a mode list
 * with explanations). `NODE_MENU_TYPES` in NodeEditor maps registryType → the
 * matching entry here — keep the two in step.
 */
export type ContextMenuType =
  | 'canvas'
  | 'node'
  | 'shader'
  | 'raymarch'
  | 'splat'
  | 'edge'
  | 'group'
  | 'note'
  | 'stripes'
  | 'dataviz'
  | 'colormap'
  | 'dataRange'
  // Not a settings menu: the socket list Ctrl/⌘+click and the node menu's
  // Attach row open for `nodeId` (menus/AttachMenu.tsx, utils/nodeAttach.ts).
  | 'attach';

interface ContextMenuState {
  open: boolean;
  x: number;
  y: number;
  type: ContextMenuType;
  nodeId?: string;
  edgeId?: string;
  /** Source pin info when the menu was opened by dropping a wire on empty
   *  canvas. `sourceHandleType` is React Flow's own vocabulary, carried
   *  verbatim: `source` = the wire was pulled from an OUTPUT socket (the new
   *  node is fed by this pin), `target` = from an INPUT socket (the new node
   *  feeds it). Without it the menu can only guess a direction, and guessing
   *  wrong authors an edge out of an input — which draws as nothing while the
   *  store keeps it and codegen still reads it. */
  sourceNodeId?: string;
  sourceHandleId?: string;
  sourceHandleType?: 'source' | 'target';
}

/**
 * The source pin a wire-drop carries into the menu — the three fields above,
 * passed as ONE named object rather than three trailing positional arguments.
 *
 * They used to be positional, with a fourth (`materialIndex`, retired when an
 * Output stopped holding several materials) sitting BETWEEN `sourceHandleId`
 * and `sourceHandleType` — so every call site spelled a run of `undefined`s and
 * removing the middle one would have shifted `sourceHandleType` into
 * `materialIndex`'s slot. That failure renders as NOTHING: a wire dropped from
 * an INPUT socket would connect backwards, React Flow draws no edge for an
 * edge authored out of an input, and `graphToCode` still emits it. A named
 * object cannot be shifted.
 */
export interface ContextMenuPin {
  sourceNodeId?: string;
  sourceHandleId?: string;
  sourceHandleType?: 'source' | 'target';
}

interface HistoryEntry {
  nodes: AppNode[];
  edges: AppEdge[];
  // Board drawings ride history too, but BY REFERENCE (not structuredClone):
  // committed strokes are immutable and every drawings mutation replaces the
  // array, so the old reference is a safe, pointer-sized snapshot — this keeps
  // 40k-point ink out of the 50-entry deep-clone buffer.
  drawings: DrawStroke[];
  // Shader-scoped colour palettes ride history on exactly the same terms as
  // `drawings`: BY REFERENCE, because every palette action REPLACES the array
  // rather than mutating it, so the old reference is already an immutable
  // snapshot. structuredCloning them would put 16×64 hex strings into all 50
  // history entries for nothing.
  shaderPalettes: Palette[];
}

const MAX_HISTORY = 50;

function loadNumber(key: string, fallback: number, min = 0.25, max = 0.75): number {
  try {
    const v = parseFloat(localStorage.getItem(key) ?? '');
    return isNaN(v) ? fallback : Math.max(min, Math.min(max, v));
  } catch {
    return fallback;
  }
}

/**
 * The preview/code seam, as the TOP pane's (= the 3D preview's) share.
 *
 * The panes swapped — the preview used to sit BELOW the code editor, and
 * `fs:rightSplitRatio` stored the CODE editor's share. Reading the legacy key
 * and inverting it keeps each user's proportions across the change instead of
 * snapping everyone back to the default (or, worse, silently reading a
 * code-height as a preview-height). Read ONCE into the new key and never
 * written again — the same one-way migration the asset bar's legacy
 * collapse/zoom keys get.
 */
const RIGHT_SPLIT_KEY = 'fs:previewSplitRatio';
const RIGHT_SPLIT_LEGACY_KEY = 'fs:rightSplitRatio';
/** Preview floor / code-editor collapse ceiling; mirrors SplitPane's clampCross
 *  (which is the pixel-accurate bound during a drag). */
export const RIGHT_SPLIT_MIN = 0.25;
export const RIGHT_SPLIT_MAX = 0.99;

function loadRightSplitRatio(): number {
  const v = loadNumber(RIGHT_SPLIT_KEY, NaN, RIGHT_SPLIT_MIN, RIGHT_SPLIT_MAX);
  if (!Number.isNaN(v)) return v;
  // No new key yet: invert the legacy code-share if there is one. Its own
  // bounds (0.01–0.75) are applied BEFORE the flip, so a collapsed code pane
  // inverts to a near-full preview and then re-clamps.
  const legacy = loadNumber(RIGHT_SPLIT_LEGACY_KEY, NaN, 0.01, 0.75);
  if (Number.isNaN(legacy)) return 0.4;
  return Math.max(RIGHT_SPLIT_MIN, Math.min(RIGHT_SPLIT_MAX, 1 - legacy));
}

function loadString(key: string, fallback: string): string {
  try { return localStorage.getItem(key) || fallback; } catch { return fallback; }
}

/** A '1'/'0' preference; anything but an exact '1' reads as off. */
function loadFlag(key: string): boolean {
  return loadString(key, '0') === '1';
}

/**
 * `fs:tutorialsDone`: the lessons finished on this browser (the tick on their
 * tiles). A JSON array of KNOWN lesson ids — validated, never coerced: an
 * unknown or repeated id, or anything that is not a string array, is dropped.
 * Written only by `endTutorial` when the finish screen was reached.
 */
export const TUTORIALS_DONE_KEY = 'fs:tutorialsDone';
function loadTutorialsDone(): string[] {
  const known = new Set(TUTORIALS.map((d) => d.id));
  try {
    const parsed: unknown = JSON.parse(loadString(TUTORIALS_DONE_KEY, '[]'), safeJsonReviver);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id, i): id is string => typeof id === 'string' && known.has(id) && parsed.indexOf(id) === i);
  } catch {
    return [];
  }
}

/** The preference writer: a full quota or a private window must not throw. */
function saveString(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* quota or private mode */ }
}
function saveFlag(key: string, on: boolean): void {
  saveString(key, on ? '1' : '0');
}

/**
 * `loadString` for a colour: anything that is not exactly `#rrggbb` falls back.
 *
 * These strings are not decoration — `getCostColor`/`getCostTextColor` feed
 * them straight to `hexToRgb`, which does a bare `parseInt` with no leniency,
 * so a stored `"red"` makes EVERY node header and cost badge render
 * `#NaNNaNNaN` (invalid, so the declaration is dropped) for the rest of the
 * session and across reloads. And they are attacker-writable twice over: the
 * `fs:*` keys are writable by anything at this origin, and `projectImport`
 * copies `project.ui.costColorLow` / `…High` / the canvas backdrop out of a
 * shared `.js` straight into the setters below, where `extractProjectState`
 * never gates them. `drawColor` twenty lines down has always been checked this
 * way; these four were the gap.
 *
 * Uses the `HEX6` PREDICATE rather than `normalizeHex`'s canonicalizer on
 * purpose: a valid stored value must come back byte-identical (the authored
 * defaults are upper-case), so this only ever accepts or rejects.
 */
function loadHexColor(key: string, fallback: string): string {
  const raw = loadString(key, fallback);
  return HEX6.test(raw) ? raw : fallback;
}

/** The ONE writer of `fs:costProfiles` — every mutation path goes through it. */
function persistCostProfiles(list: CostProfile[]): void {
  try { localStorage.setItem('fs:costProfiles', JSON.stringify(list)); } catch { /* quota */ }
}

function loadCostProfiles(): CostProfile[] {
  try {
    return parseStoredCostProfiles(localStorage.getItem('fs:costProfiles'));
  } catch { return []; }
}

const bootCostProfiles = loadCostProfiles();
const bootSelectedId = loadString('fs:headsetId', 'quest3');
// `fs:costBudgets` held the cost bar's typed point caps until 2026-10-23, when
// every device's budget became a fixed 100 (utils/budgetPoints.ts) and the cap
// editor went. Nothing reads the key; forget it so no stale condition lingers.
try { localStorage.removeItem('fs:costBudgets'); } catch { /* storage blocked */ }
// The selected device's measured costs and budget are applied below, beside
// the device lookups they go through.

/**
 * Per-theme node-editor canvas defaults. The canvas backdrop is a user
 * preference remembered separately for light and dark mode; the dark default is
 * kept well below getContrastColor()'s 0.55 luminance threshold so 1-channel
 * edges + cost-badge text auto-flip to light on it.
 */
const DEFAULT_CANVAS_BG_LIGHT = '#FAFAFA';
// Grey, not near-black: matches the dark chrome ramp in tokens.css. The canvas
// is what the (fixed off-white) nodes sit on, so this is the single biggest
// lever on how harsh dark mode reads. Sits just under --bg-app so the graph
// still reads as recessed behind the panels around it.
const DEFAULT_CANVAS_BG_DARK = '#41454d';

/**
 * Stamp `data-theme` on <html> so the chrome tokens in tokens.css flip. The one
 * dark-mode control is the code-editor sun/moon button (codeEditorTheme), so the
 * app theme is derived from it: 'vs-dark' → dark, 'vs' → light. An inline script
 * in index.html sets this before first paint; this keeps it in sync on toggle.
 */
function applyThemeAttribute(theme: 'vs' | 'vs-dark'): void {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('data-theme', theme === 'vs-dark' ? 'dark' : 'light');
}

/**
 * Stamp `lang` on <html> so the document advertises its UI language (a11y +
 * spellcheck). Latvian is a display-only overlay — nothing stored, generated,
 * or searched changes — so this attribute + a React re-render is all a language
 * switch needs. Mirrors applyThemeAttribute; an inline guard in index.html sets
 * it before first paint and this keeps it in sync on toggle.
 */
function applyLangAttribute(lang: 'en' | 'lv'): void {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('lang', lang);
}


/**
 * `data.values` keys holding a large IMMUTABLE payload STRING: the Image node's
 * encoded data-URL and the Data node's packed Float32 blob. Everything else on
 * a node is small.
 */
const SHARED_PAYLOAD_KEYS = ['imageB64', 'dataB64'] as const;

/**
 * `structuredClone(nodes)` with those payload strings carried BY REFERENCE.
 *
 * WHY. History is a 50-entry ring of deep clones, so a plain
 * `structuredClone` copied every payload into every entry: MEASURED at the
 * documented 3M-char `MAX_TOTAL_IMAGE_CHARS` cap, 60 pushes retained 146 MB of
 * duplicated base64 text, and each edit / undo / redo paid a fresh multi-MB
 * copy even for a colour tweak on an unrelated node. With `ignoreImageLimits`
 * only the 8M-char per-image ceiling remains, so three big images could reach
 * ~1.2 GB. `imageNode.ts` and `dataNode.ts` both name this multiplication in
 * their own cap comments — it was the reason those caps are as low as they are.
 *
 * WHY SHARING IS SAFE. JS strings are immutable, so one string reachable from
 * the live graph and all 50 entries cannot be mutated by any of them — exactly
 * the argument `HistoryEntry` already makes for `drawings` and
 * `shaderPalettes`. Nothing rewrites a payload in place either: every edit path
 * REPLACES `data.values` wholesale (`setNodeValues`, `updateNodeData`), and the
 * clone below still gives every node object, its `data` and its `values` their
 * own identity — only the string itself is shared.
 *
 * HOW. `structuredClone` has no replacer hook, so the payloads are swapped for
 * an empty-string placeholder in a shallow COPY of the affected nodes (the live
 * ones are never touched), cloned, then re-attached. Assigning back into the
 * key that is already there keeps `values`' key ORDER identical, so the
 * autosave payload and the exported project block stay byte-for-byte what they
 * were.
 *
 * Also the clone paste, Ctrl+C/Ctrl+D, the clipboard shift, the menu's
 * Duplicate Node and the saved-group library use, so a pasted or saved copy
 * shares the string instead of minting one.
 */
export function cloneNodesSharingPayloads(nodes: AppNode[]): AppNode[] {
  let stripped: AppNode[] | null = null;
  const carried: Array<[index: number, payloads: Record<string, string>]> = [];
  for (let i = 0; i < nodes.length; i++) {
    // Read the raw field, not getNodeValues: a tampered `values` of any other
    // shape simply has no payload key and falls through to the plain clone.
    const values = (nodes[i].data as { values?: unknown }).values as
      | Record<string, unknown>
      | undefined;
    if (!values || typeof values !== 'object') continue;
    let payloads: Record<string, string> | null = null;
    for (const key of SHARED_PAYLOAD_KEYS) {
      const v = values[key];
      if (typeof v === 'string' && v.length > 0) (payloads ??= {})[key] = v;
    }
    if (!payloads) continue;
    stripped ??= nodes.slice();
    const lightValues: Record<string, unknown> = { ...values };
    for (const key of Object.keys(payloads)) lightValues[key] = '';
    stripped[i] = {
      ...nodes[i],
      data: { ...(nodes[i].data as object), values: lightValues },
    } as AppNode;
    carried.push([i, payloads]);
  }
  const cloned = structuredClone(stripped ?? nodes);
  for (const [i, payloads] of carried) {
    Object.assign((cloned[i].data as { values: Record<string, unknown> }).values, payloads);
  }
  return cloned;
}

/** `cloneNodesSharingPayloads` for one node. */
export function cloneNodeSharingPayloads(node: AppNode): AppNode {
  return cloneNodesSharingPayloads([node])[0];
}

function snapshot(
  nodes: AppNode[],
  edges: AppEdge[],
  drawings: DrawStroke[],
  shaderPalettes: Palette[],
): HistoryEntry {
  return {
    nodes: cloneNodesSharingPayloads(nodes), // payload strings by reference — see above
    edges: structuredClone(edges),
    drawings, // by reference — see HistoryEntry
    shaderPalettes, // by reference — see HistoryEntry
  };
}

/** The current state's history snapshot. One call site per `set` that records
 *  history, so a new by-reference slice can never be added to `HistoryEntry`
 *  and forgotten at one of them. */
function snapshotOf(state: {
  nodes: AppNode[];
  edges: AppEdge[];
  drawings: DrawStroke[];
  shaderPalettes: Palette[];
}): HistoryEntry {
  return snapshot(state.nodes, state.edges, state.drawings, state.shaderPalettes);
}

/** The UNGUARDED history record, spread into the `set` that makes the change.
 *  `pushHistory` is the guarded one (`isUndoRedo`, an open gesture bracket). */
function recordHistory(state: AppState): Pick<AppState, 'past' | 'future'> {
  return { past: [...state.past, snapshotOf(state)].slice(-MAX_HISTORY), future: [] };
}

/**
 * A lesson TAKES OVER the canvas (src/tutorials): the graph becomes one fresh
 * Output, the lesson's `out` role, in ONE `set` with an UNGUARDED history
 * record — `pushHistory` is a no-op while `isUndoRedo` is set, and a tile
 * click landing between Cmd+Z and the sync engine's clearing pass would
 * otherwise wipe the canvas with no way back (the guarantee `newGraph` gives,
 * pinned by newGraph.test.ts). The DOCUMENT stays — name, palettes, tuned
 * uniforms, the preview model — exactly `startSplatGraph`'s contract, which is
 * why the caller announces `fs:graph-merged`, never `fs:graph-new`.
 */
function tutorialTakeover(state: AppState, id: string): Partial<AppState> {
  const outputId = generateId();
  return {
    ...recordHistory(state),
    tutorial: { id, phase: 'run', step: 0, reached: 0, bindings: { out: outputId } },
    nodes: [
      {
        id: outputId,
        type: 'output',
        position: { x: 0, y: 0 },
        data: { registryType: 'output', label: 'Output', cost: 0 },
      } as AppNode,
    ],
    edges: [],
    drawings: [],
    nodePreview: null,
    syncSource: 'graph',
    isUndoRedo: false,
  };
}

/** `fs:graph-merged`, the literal: importing GRAPH_MERGED_EVENT from
 *  engine/projectImport.ts would close a store → projectImport → store cycle.
 *  The name is classified in Preview/settledPreview.ts (GRAPH_REPLACED_EVENTS),
 *  which settledPreview.test.ts holds every dispatch site to. NodeEditor arms
 *  its fit on it and ends Preview mode. */
function announceTutorialTakeover(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('fs:graph-merged'));
}

/**
 * Clean one incoming palette and give it an id unique among the ones this
 * shader already holds. `sanitizePalettes` mints a fresh id here (nothing is
 * passed in, so a caller can never smuggle one) and de-dupes within its own
 * batch — but not against the LIVE list, which a project import can have seeded
 * from a crafted file whose ids happen to match the local mint format.
 */
function makePalette(
  input: { name?: string; colors: readonly string[]; names?: readonly string[] },
  existing: Palette[],
): Palette | null {
  const [clean] = sanitizePalettes([
    { name: input.name, colors: input.colors, names: input.names },
  ]);
  if (!clean) return null;
  const taken = new Set(existing.map((p) => p.id));
  let id = clean.id;
  while (taken.has(id)) id = mintPaletteId();
  return { ...clean, id };
}

/**
 * The name a document starts life with — at first boot AND after NEW, so the
 * two are indistinguishable. Exported because the shader name is a FILE name
 * everywhere it leaves the app (export download, desktop Work-folder save), so
 * "a document nobody has named" needs one spelling, not two.
 */
export const DEFAULT_SHADER_NAME = 'My Shader';

const STORAGE_KEY = 'fs:graph';

/**
 * Graph auto-save is a side effect of importing this module (see the
 * `useAppStore.subscribe` at the bottom of the file), and `fs:graph` is a
 * single slot with no versioning or merge — last writer wins outright.
 *
 * That is fine while the editor is the only page mounting this store, but
 * `node-editor.html` mounts it too, purely to render read-only previews. Its
 * `nodes` hold whichever graph is being previewed — never the user's work —
 * so a write from there would destroy the real graph, unrecoverably (history
 * is in-memory only). Note the store's own actions `.map()` over `nodes`,
 * which yields a fresh array identity even when nothing matches, so an
 * incidental action on a page with an empty store is enough to arm the
 * subscribe and persist `{nodes: [], edges: []}`.
 *
 * Any entry point that mounts this store WITHOUT owning the user's graph must
 * call `setGraphPersistence(false)` before its first store write.
 *
 * The embedded editor (`?embed=1`, embed/embedMode.ts) is such a page, and it
 * needs no call: its graph is the HOST's document (SuperWXR's shader asset),
 * sent in by `superwxr:open` and handed back on every edit. A second copy in
 * `fs:graph` belonged to nobody after a reload, and it overwrote the work of a
 * full FastShaders tab at the same origin. So it starts off here, and
 * `DOCUMENT_STORED` below keeps the rest of the stored document — its name,
 * its model — out of the embed's reach on the same terms; App.tsx reads no
 * stored graph and utils/viewportMemory.ts no stored viewport.
 */
const DOCUMENT_STORED = !isEmbedMode();
let graphPersistence = DOCUMENT_STORED;

export function setGraphPersistence(enabled: boolean): void {
  graphPersistence = enabled;
}

/**
 * The desktop room's file-backed autosave (utils/desktopAutosave.ts), installed
 * by store/desktopAutosaveBoot.ts in the desktop build and by tests with a fake
 * bridge. While one is installed, `fs:graph` and `fs:savedGroups` are NOT
 * written to localStorage. The import above is TYPE-only: the store never
 * evaluates the runtime's module, so nothing crosses its import cycle at module
 * scope (the costTable lesson).
 */
let desktopAutosave: DesktopAutosaveRuntime | null = null;

export function installDesktopAutosave(rt: DesktopAutosaveRuntime | null): void {
  desktopAutosave = rt;
}

/** The installed desktop autosave runtime, or null (web, or before boot). */
export function installedDesktopAutosave(): DesktopAutosaveRuntime | null {
  return desktopAutosave;
}

/**
 * The `fs:graph` document, shared by the web writer and the desktop file store
 * so the two cannot drift: selection/drag/resize flags stripped, the image
 * payloads passed through `storeImages` (the web's img1 de-duplication, or the
 * desktop's file refs), drawings and palettes only when non-empty.
 */
function graphPayload(
  nodes: AppNode[],
  edges: AppEdge[],
  drawings: DrawStroke[],
  palettes: Palette[],
  storeImages: (nodes: AppNode[]) => AppNode[],
) {
  // Strip ephemeral per-element UI state: selection/drag/resize flags are
  // meaningless across a reload (and the autosave subscriber deliberately
  // skips selection-only updates, so persisting them would go stale anyway).
  const bareNodes = nodes.map(({ selected, dragging, resizing, ...n }) => n);
  const bareEdges = edges.map(({ selected, ...e }) => e);
  // Board drawings share the graph slot — visual siblings of nodes/edges,
  // loaded/saved together. Palettes ride the same slot for the same reason:
  // they belong to the SHADER, not to the browser profile. Both are omitted
  // when empty so a shader that has neither writes the payload it always did.
  return {
    nodes: storeImages(bareNodes),
    edges: bareEdges,
    ...(drawings.length ? { drawings } : {}),
    ...(palettes.length ? { palettes } : {}),
  };
}

function saveGraph(
  nodes: AppNode[],
  edges: AppEdge[],
  drawings: DrawStroke[],
  palettes: Palette[],
) {
  if (!graphPersistence) return;
  // Desktop room: the graph goes to its file, never to localStorage (whose
  // ~5M-character origin budget is what the file store exists to escape).
  if (desktopAutosave) {
    desktopAutosave.save('graph', () => ({
      nodes,
      build: (storeImages) => graphPayload(nodes, edges, drawings, palettes, storeImages),
    }));
    persistDocumentId();
    return;
  }
  // Node env (tests) has no localStorage at all — that's not a quota
  // condition, so bail before the try/catch would surface a bogus notice.
  if (typeof localStorage === 'undefined') return;
  // Cheap (a .length sum) and above the stringify on purpose: see
  // graphQuotaBlockedAtImageChars. DISTINCT payloads, because that is what is
  // written (utils/imagePayloadRefs.ts): removing a duplicate no longer
  // shrinks the write, so it must not re-arm a save that will fail again.
  const imageChars = uniqueImageChars(nodes);
  if (graphQuotaBlockedAtImageChars !== null && imageChars >= graphQuotaBlockedAtImageChars) return;
  try {
    // Each image payload once per document — see utils/imagePayloadRefs.ts.
    const payload = graphPayload(nodes, edges, drawings, palettes, (bareNodes) =>
      imagePayloadsForStorage(bareNodes),
    );
    // Pure ASCII, or one Latvian letter doubles the value's cost in WebKit —
    // see utils/asciiStorage.ts.
    localStorage.setItem(STORAGE_KEY, toAsciiStorageJson(payload));
    // The id of the document this graph is, written in the SAME step: a reload
    // must find the id of the graph it restores (src/backup/documentIdentity.ts).
    persistDocumentId();
    graphQuotaWarned = false;
    graphQuotaBlockedAtImageChars = null;
  } catch {
    // Quota exceeded or private mode. Once auto-save starts failing, EVERY
    // subsequent edit is silently unsaved until the graph shrinks — surface it
    // once per failure streak so the user can act before a reload loses work,
    // and stop paying the failing stringify on each of those edits.
    graphQuotaBlockedAtImageChars = imageChars > 0 ? imageChars : null;
    if (!graphQuotaWarned) {
      graphQuotaWarned = true;
      useAppStore.getState().enqueueLimitNotice({
        id: generateId(),
        kind: 'storage-quota',
        slot: 'graph',
      });
    }
  }
}

/** A restored graph document: what `loadGraph` / `parseStoredGraph` return. */
export interface StoredGraph {
  nodes: AppNode[];
  edges: AppEdge[];
  drawings: DrawStroke[];
  palettes: Palette[];
  /** Image payloads the HARD caps stripped on this load (N8). */
  strippedImages: number;
  /** Output sections / mesh assignments the load dropped or emptied
   *  (`sanitizeOutputMaterialsReport`), announced as output-sections-trimmed. */
  outputSectionsTrimmed: number;
}

export function loadGraph(): StoredGraph | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return parseStoredGraph(JSON.parse(raw, safeJsonReviver));
  } catch {
    return null;
  }
}

/**
 * The graph restore behind {@link loadGraph}, from an already PARSED value —
 * split out so the desktop room's file store (store/desktopAutosaveBoot.ts)
 * runs exactly the same repairs and sanitisers on its own document.
 * Behaviour-free: `loadGraph` is now read + parse + this. Null for anything
 * that is not a graph document.
 */
export function parseStoredGraph(input: unknown): StoredGraph | null {
  try {
    // JSON.parse's `any`, as before the split: every step below guards what it
    // reads, and a non-object throws into the catch.
    const data = input as any;
    if (Array.isArray(data.nodes) && Array.isArray(data.edges)) {
      // Element-shape pass FIRST. Everything below — the migrations, the value
      // sanitizers, React Flow itself — dereferences `node.data` and
      // `node.position` without guarding, so one malformed element used to
      // throw into this function's outer catch, return null, and let the demo
      // graph plus the 300 ms autosave overwrite the user's real work. Repair
      // rather than reject: this is the user's own graph, and a node at the
      // origin is recoverable in a way a deleted one is not.
      const shape = sanitizeGraphShape<AppNode, AppEdge>(data.nodes, data.edges, {
        // A whole graph owns both endpoints of every edge, so a dangling one is
        // garbage — and loadGraph already prunes edges this way for the legacy
        // node types it drops below.
        pruneDanglingEdges: true,
      });
      if (shape.droppedNodes || shape.repairedPositions || shape.droppedEdges) {
        console.warn(
          `[fs:graph] repaired a malformed saved graph: dropped ${shape.droppedNodes} node(s), ` +
            `repositioned ${shape.repairedPositions}, dropped ${shape.droppedEdges} edge(s).`,
        );
      }
      data.nodes = shape.nodes;
      data.edges = shape.edges;

      // Migrate: legacy tsl-textures nodes are removed — drop them entirely
      // so the graph still loads. Edges that referenced them are also pruned
      // below. Nodes saved with the (now-removed) `texturePreview` flow type
      // or any `tslTex_*` registry type fall into this bucket.
      // Migrate: soundNode moved off ShaderNode (type 'shader', briefly 'mic')
      // onto its own SoundNode component — re-derive the flow type.
      for (const node of data.nodes as { type?: string; data?: { registryType?: string } }[]) {
        if (node?.data?.registryType === 'soundNode') node.type = 'sound';
      }
      const droppedNodeIds = new Set<string>();
      data.nodes = data.nodes.filter((node: { id: string; type?: string; data?: { registryType?: string } }) => {
        if (
          node.type === 'texturePreview' ||
          node.data?.registryType?.startsWith?.('tslTex_')
        ) {
          droppedNodeIds.add(node.id);
          return false;
        }
        return true;
      });
      if (droppedNodeIds.size > 0) {
        data.edges = data.edges.filter(
          (edge: { source: string; target: string }) =>
            !droppedNodeIds.has(edge.source) && !droppedNodeIds.has(edge.target),
        );
      }

      // Migrate: noise-category nodes should use 'preview' type
      const noiseTypes = new Set([
        'fractal',
        'perlin',
        'perlinVec3',
        'fbm',
        'fbmVec3',
        'cellNoise',
        'voronoi',
        'voronoiVec2',
        'voronoiVec3',
      ]);
      for (const node of data.nodes) {
        if (node.type === 'shader' && noiseTypes.has(node.data?.registryType)) {
          node.type = 'preview';
        }
        // Migrate: drop `extent: 'parent'` from any persisted member node so
        // drag-out-to-detach works on graphs saved before that change.
        if (node.extent === 'parent') {
          delete node.extent;
        }
        // Migrate: uniform_float → property_float
        if (node.data?.registryType === 'uniform_float') {
          node.data.registryType = 'property_float';
          if (!node.data.values) node.data.values = {};
          if (!node.data.values.name) {
            const label = node.data.label;
            node.data.values.name = (label === 'Uniform (float)' || label === 'uniform')
              ? 'property1'
              : label;
          }
        }
      }

      // Migrate: output nodes without exposedPorts — auto-expose any ports with edges
      const defaultExposed = new Set(['color', 'roughness', 'position']);
      for (const node of data.nodes) {
        if (node.data?.registryType === 'output' && !node.data.exposedPorts) {
          const connectedPorts = new Set<string>();
          for (const edge of data.edges) {
            if (edge.target === node.id && edge.targetHandle) {
              connectedPorts.add(edge.targetHandle);
            }
          }
          // Merge defaults with any connected ports
          const merged = new Set([...defaultExposed, ...connectedPorts]);
          node.data.exposedPorts = Array.from(merged);
        }
      }

      // Folded node types (registry/legacyNodeTypes.ts) — before anything reads the def.
      data.nodes = migrateLegacyNodeTypes(data.nodes);
      // Migrate: image nodes follow the noise nodes' opt-in exposedPorts rules
      // — auto-expose any param port that already has an edge so its socket
      // keeps rendering (graphs saved before the opt-in change, or hand-edited
      // files, may carry edges without the matching exposedPorts entry). Shared
      // with the project-import path so the two surfaces stay in lockstep.
      autoExposeConnectedParamPorts(data.nodes, data.edges);

      // Bound image payloads from a (possibly tampered) localStorage value.
      // Hard violations only — soft caps were already enforced at drop time,
      // and stripping a user-approved oversize payload here would clobber it
      // on the next auto-save.
      //
      // Stored image refs (utils/imagePayloadRefs.ts) resolve FIRST, so the
      // caps judge the real payload; a ref whose canonical is missing is an
      // image this load could not restore, and N8 reports it with the rest.
      const refs = resolveImageRefs(data.nodes);
      data.nodes = refs.nodes;
      // The edges too: a wired Tile/Offset blocks the legacy UV fold
      // (utils/imagePlacement.ts) that runs in here.
      const imgs = sanitizeImageNodes(data.nodes, data.edges, false);
      data.nodes = imgs.nodes;

      // Data-node CSV blobs are adversarial for the same reason. The cap is the
      // construction bound, so no payload this app wrote can be affected.
      data.nodes = sanitizeDataNodes(data.nodes).nodes;

      // A Data Range formula is a user-authored STRING, so it is bounded here
      // for the same reason — it rides ~50 history snapshots, every autosave and
      // every export. This is a RESOURCE bound, not the security control: the
      // grammar gate lives at the emitter, which is the only place the string
      // could become code.
      data.nodes = sanitizeDataRangeNodes(data.nodes);
      // Per-mesh materials — see projectImport for the reasoning; the restore
      // paths must agree or a reload changes what renders. The fold covers a
      // session saved by the multi-Output design, whose extra nodes would
      // otherwise sit inert with their wiring stranded.
      // What it drops is COUNTED and announced by App's mount effect
      // (`output-sections-trimmed`, decision 9).
      const secs = sanitizeOutputMaterialsReport(data.nodes);
      data.nodes = secs.nodes;

      // Edge `data` is adversarial too, and it is the one graph payload nothing
      // validated — TypedEdge read it during RENDER, so a tampered value
      // blanked the whole editor on every boot. An older file's routing points are DROPPED here (removed
      // 2026-11-24). BEFORE the split, which walks the edge list and re-points
      // some of it.
      data.edges = sanitizeEdgeExtras(data.edges);
      {
        // ONE Output NODE per material — see projectImport for the reasoning;
        // the restore paths must agree or a reload changes what renders. It
        // REPLACED `foldExtraOutputs`: the one-Output-per-mesh shape that fold
        // migrated IS the target shape now, so such a session loads natively.
        const split = unfoldOutputMaterials(data.nodes, data.edges);
        data.nodes = split.nodes;
        data.edges = split.edges;
      }
      // Several output nodes may coexist, exactly ONE active — the flag is
      // node data from the same untrusted payload, so it is normalised here
      // (first `true` wins, junk stripped), AFTER the split so the election
      // runs over the node set that actually exists. See utils/sdfPartition.ts
      // `activeSink`.
      data.nodes = normalizeActiveOutput(data.nodes);
      // An `m<k>:` handle naming a material a node does not have must not leave
      // its wires behind (stranded in the store, never drawn, an unscoped 008
      // every frame). After the split that is every `m<k>:` handle left on an
      // Output the split did not touch.
      data.edges = pruneOrphanMaterialEdges(data.nodes, data.edges).edges;

      // Board drawings are adversarial too (tampered localStorage) — bound them.
      data.drawings = sanitizeDrawings(data.drawings);

      // Palettes likewise: `fs:graph` is user-writable, palette names are
      // RENDERED and palette ids are used as React keys / object lookups, so
      // this value gets the same trust boundary an imported file gets. An
      // absent key sanitizes to [] — which is exactly the pre-palette payload.
      data.palettes = sanitizePalettes(data.palettes);

      // An explicit object, not `data`: no stray key from the (untrusted)
      // stored payload rides out, and a stored `strippedImages` cannot fake
      // the count.
      return {
        nodes: data.nodes,
        edges: data.edges,
        drawings: data.drawings,
        palettes: data.palettes,
        strippedImages: imgs.strippedCount + refs.dangling,
        outputSectionsTrimmed: secs.trimmed,
      };
    }
  } catch { /* corrupt data */ }
  return null;
}

/**
 * N8: report image payloads the HARD caps stripped while a stored slot LOADED.
 * Called from App.tsx's mount effect, never from the load functions themselves
 * — tests call those in a shared module registry.
 */
export function reportImagesStrippedOnLoad(slot: StorageSlot, count: number): void {
  if (!(count > 0)) return;
  useAppStore.getState().enqueueLimitNotice({
    id: generateId(),
    kind: 'images-stripped-on-load',
    slot,
    detail: String(count),
  });
}

/**
 * Decision 9: report Output sections / mesh assignments a stored slot's LOAD
 * dropped or emptied (`sanitizeOutputMaterialsReport`). Called from App.tsx's
 * mount effect beside the N8 report, never from the load functions themselves
 * — tests call those in a shared module registry. A file import raises the same
 * kind directly (applyProjectToStore), with no slot.
 */
export function reportOutputSectionsTrimmed(slot: StorageSlot | undefined, count: number): void {
  if (!(count > 0)) return;
  useAppStore.getState().enqueueLimitNotice({
    id: generateId(),
    kind: 'output-sections-trimmed',
    ...(slot ? { slot } : {}),
    detail: String(count),
  });
}

// The device rows live in registry/vrHeadsets.ts (a leaf the compare page
// reads too); re-exported so every existing importer keeps one import site.
export { VR_HEADSETS, UNLIMITED_DEVICE_ID, deviceCostOverrides };
export type { VRHeadset };

// Apply the active device's measured costs to the nodeCost module, and its
// budget to the point display, BEFORE React mounts, so the first CostBar/badge
// render already reflects the selected device.
setCostOverrides(deviceCostOverrides(bootSelectedId, bootCostProfiles));
setDeviceBudget(resolveDeviceBudget(bootSelectedId, bootCostProfiles).maxPoints);

/** Recommended max texture dimension for a headset id (falls back to the first
 *  preset for an unknown id — matches CostBar's headset lookup). */
export function deviceMaxTextureDim(headsetId: string): number {
  return (VR_HEADSETS.find((h) => h.id === headsetId) ?? VR_HEADSETS[0]).maxTextureDim;
}

/**
 * Resolve the active device's label + budget from a selection id that may be
 * either a built-in headset id OR a measured cost-profile id. `maxPoints` is
 * the device's measured budget in TABLE points — what every surface prints as
 * 100 (utils/budgetPoints.ts) — so the store hands it to `setDeviceBudget`
 * and the study package records it. Unknown ids fall back to the first
 * headset, and so does "Unlimited" (UNLIMITED_DEVICE_ID), on purpose: its
 * prices, divisor and image cap ARE that device's — only the budget display
 * goes. (A user-typed cap layered over it went 2026-10-23 with the fixed
 * 100: `fs:costBudgets` is retired.)
 */
export function resolveDeviceBudget(
  id: string,
  profiles: { id: string; label: string; maxPoints: number }[],
): { label: string; maxPoints: number; isProfile: boolean } {
  const p = profiles.find((x) => x.id === id);
  const h = VR_HEADSETS.find((x) => x.id === id) ?? VR_HEADSETS[0];
  return {
    label: p ? p.label : h.label,
    maxPoints: p ? p.maxPoints : h.maxPoints,
    isProfile: p != null,
  };
}

/**
 * Can `id` be the device selection? A built-in headset, a cost profile in
 * `profiles`, or the "Unlimited" row — except while a study session records,
 * which never selects that one (UNLIMITED_DEVICE_ID; a project file naming it
 * changes nothing there). The ONE test `setSelectedHeadsetId` and the bundle
 * import's keep-current check share. The session flag comes from telemetry,
 * the store's one eval import; the cost bar's offer and the clean slate's
 * reset (EvalGate) close the rest of the study tab.
 */
export function isSelectableDeviceId(id: string, profiles: { id: string }[]): boolean {
  if (id === UNLIMITED_DEVICE_ID) return !isEvalSessionActive();
  return VR_HEADSETS.some((h) => h.id === id) || profiles.some((p) => p.id === id);
}

/**
 * Image-downscale texture cap for the active device — a measured profile carries
 * the cap it inherited at import, otherwise the headset's `maxTextureDim`. Keeps
 * the texture cap consistent with the selection when a cost profile is active
 * (selecting a profile must not silently loosen a stricter headset's cap).
 */
export function resolveDeviceTextureDim(
  id: string,
  profiles: { id: string; maxTextureDim: number }[],
): number {
  return profiles.find((x) => x.id === id)?.maxTextureDim ?? deviceMaxTextureDim(id);
}

/**
 * What a graph→code pass's text was generated from, written with it in ONE
 * `set()` (`setCode(…, 'graph', …, meta)`). An object so later facts about
 * the same text join it without another positional parameter.
 */
export interface SetCodeMeta {
  /** The node ids the text emits (`codeEmitted`); null or absent = the whole graph. */
  emitted?: ReadonlySet<string> | null;
  /** Every node's variable name in the pass that wrote the text (`codeNames`,
   *  graphToCode's `varNames`); kept only with an `emitted` set. */
  names?: ReadonlyMap<string, string> | null;
  /** Each node's spans in the text (`codeNodeSpans`, graphToCode's `nodeSpans`). */
  nodeSpans?: ReadonlyMap<string, readonly CodeSpan[]> | null;
  /**
   * A TYPING write only: the text Monaco showed before this edit. The panel
   * settles a newer pass up to CODE_SETTLE_MS late, so a keystroke in that
   * window edits an OLDER text than the store's — and the scope an Apply reads
   * must be that text's (`codeScopes`), or it duplicates the nodes the newer
   * pass hid and deletes the ones it revealed.
   */
  base?: string;
  /**
   * A `'graph'` write only: this pass re-read a graph that did NOT change (the
   * unknown-expression validator landed). A kept text (`codeDraft`) then moves
   * to the new text instead of ending (utils/codeDraft.ts).
   */
  sameGraph?: boolean;
}

/** One graph→code pass's text with its `codeEmitted` / `codeNames` (a ring of
 *  these is `codeScopes`). */
export interface CodeScope {
  readonly code: string;
  readonly emitted: ReadonlySet<string>;
  readonly names: ReadonlyMap<string, string>;
}

/**
 * How a code→graph REQUEST ended (the store's `codeSyncOutcome`). `epoch` is
 * the `documentEpoch` it was asked under (its `codeSyncEpoch`); `ok`, that the
 * graph on the canvas is now that text's; `error`, one line saying why no
 * graph of it was written; `retry`, that the reason was not the text — the
 * parser chunk could not be fetched, another document replaced the graph
 * first — so the same text may land another time (false: it does not parse,
 * or has no graph).
 */
export type CodeSyncOutcome = { epoch: number; ok: true } | { epoch: number; ok: false; error: string; retry: boolean };

/** How many recent passes' scopes `codeScopes` keeps — the panel shows at most
 *  one write behind the newest (useNodeCodeHighlight keeps the same ring). */
const CODE_SCOPE_RING = 4;

interface AppState {
  // Graph
  nodes: AppNode[];
  edges: AppEdge[];

  // Code
  code: string;
  previewCode: string;
  /**
   * The node ids the panel's `code` was generated from — the nodes that feed
   * an Output (engine/panelCode.ts) — or null when it holds the whole graph
   * (a study session, no sink) or is not panel-derived text at all (a
   * bare-script import). Written in the SAME `set()` as `code` by a graph→code
   * pass, so the pair cannot disagree; an Apply carries every node outside it
   * (utils/panelCarry.ts). Session-only: never persisted, never in history.
   */
  codeEmitted: ReadonlySet<string> | null;
  /**
   * Each node's variable name in the text `codeEmitted` describes — hidden
   * nodes' too, since names are claimed over the whole graph — and, after an
   * Apply, each parsed node's declared name. Null exactly when `codeEmitted`
   * is. An Apply pairs and re-wires BY these names (utils/panelCarry.ts): the
   * text's names are its nodes' identities. Session-only.
   */
  codeNames: ReadonlyMap<string, string> | null;
  /**
   * The last few graph→code passes' scopes, newest first — what a typing write
   * whose `base` is an older text swaps `codeEmitted`/`codeNames` back to.
   * Cleared by an Apply and an import. Session-only.
   */
  codeScopes: readonly CodeScope[];
  /**
   * The last graph→code pass's text WITH each node's spans in it — one value
   * carrying its own `code`, written in the same `set()` as `code`. The code
   * panel's highlight (CodeEditor/useNodeCodeHighlight.ts) draws only while
   * Monaco's text EQUALS a pair's `code`, so typing (which leaves this alone)
   * can never pair one text with another's spans. Null until a pass writes
   * one. Session-only: never persisted, never in history.
   */
  codeNodeSpans: CodeNodeSpans | null;
  /**
   * The text the code panel shows INSTEAD of `code`, kept because the last
   * Apply could not put all of it into the graph (utils/codeDraft.ts; owner,
   * 2026-11-26). `code` and `previewCode` stay the graph's own, so everything
   * that runs or writes the shader follows the graph; only the panel reads
   * this (`panelText`), a keystroke edits it and Apply parses it. Ended by the
   * first graph→code pass that writes a different text. Session-only: never
   * persisted, never in history.
   */
  codeDraft: CodeDraft | null;
  codeErrors: ParseError[];

  // Complexity
  totalCost: number;
  /** How many nodes `totalCost` adds up (`countReachableNodes`) — the cost
   *  bar's "Nodes: N". Written beside `totalCost` by the cost effect in
   *  useSyncEngine.ts; a device change reprices but never moves it. */
  reachableNodeCount: number;

  // Sync
  syncSource: SyncSource;
  syncInProgress: boolean;

  // History (undo / redo). past/future are stacks of past states. `pushHistory`
  // snapshots the current state onto `past` before a mutation; `undo` moves the
  // tail of `past` to `future`; `redo` does the reverse. Any fresh mutation
  // clears `future` (standard undo-history semantics).
  past: HistoryEntry[];
  future: HistoryEntry[];
  isUndoRedo: boolean;

  // UI
  contextMenu: ContextMenuState;
  /**
   * PREVIEW MODE — the node whose output is routed to the Output's Color
   * channel for the 3D preview ONLY (utils/nodePreview.ts): the sync engine
   * emits `previewCode` from that rerouted graph while `code`, the export and
   * the canvas keep the real wiring. Session-only: never persisted, never in
   * history, never in a shared file — looking at a node is not an edit.
   */
  nodePreview: NodePreviewTarget | null;
  /**
   * The running hands-on LESSON (src/tutorials) — session-only like
   * `nodePreview`: never in history, the autosave or a file. `phase: 'ask'`
   * is the confirm screen over a canvas that holds work; `'run'` means the
   * canvas is the lesson's.
   */
  tutorial: TutorialRun | null;
  /** Lessons finished on this browser (`fs:tutorialsDone`), for the tiles' ticks. */
  tutorialsDone: string[];
  /** Queue of over-wide CSV drops awaiting a user decision (shown one at a time). */
  pendingCsvImports: PendingCsvImport[];
  /** Queue of dropped shader files awaiting Open-or-Add (shown one at a time). */
  pendingShaderImports: PendingShaderImport[];
  /** Queue of limit/storage notices awaiting acknowledgement (LimitModal). */
  pendingLimitNotices: LimitNotice[];
  /** User opt-out of the image size limits (persisted; set via the LimitModal
   *  checkbox). Hard security ceilings still apply. */
  ignoreImageLimits: boolean;
  /** Suppress the informational "image resized for your device" notice
   *  (persisted; set via that notice's "Don't show again" checkbox). Distinct
   *  from `ignoreImageLimits` — this hides a warning, it doesn't lift a cap. */
  hideImageDownscaleWarning: boolean;
  /** Canvas wheel: false (default) = a vertical wheel ZOOMS, the mouse model;
   *  true = it PANS, the trackpad model. Persisted to `fs:trackpadScroll`. A
   *  SETTING, never a device sniff — see docs/dev/canvas-interaction.md. */
  trackpadScroll: boolean;
  /**
   * The material-gate override for the GLB import dialog (N11): off = a
   * dropped model with more than GLB_IMPORT_MATERIAL_LIMIT referenced
   * materials is refused; on = it may build one Output section per material,
   * each import still confirmed. Persisted to fs:allowManyMaterials (exact
   * '1'). A study CONDITION: hidden and reset by cleanSlateForStudy.
   */
  allowManyMaterials: boolean;
  /**
   * The switch for "Generate nodes from text" (src/llm/,
   * docs/dev/node-generator.md), three states under fs:nodeGenerator
   * (utils/generatorFlag.ts): 'suggest' (absent, the default) and 'on' (exact
   * '1', a route was set up once) both let a search that reads as a request
   * offer the dialog; 'off' (exact '0') hides every entry. Offered only on
   * builds that can reach a model, never in a study session, the embed or a
   * running lesson, and cleared by cleanSlateForStudy.
   */
  nodeGenerator: GeneratorMode;
  /** The open generator dialog's request, or null while it is closed.
   *  Session-only; `openGenerator` is the ONE way in for every entry (both
   *  search boxes and the Settings row). */
  generatorRequest: GeneratorRequest | null;
  /** The open "Bake to texture" dialog's selection (node and group ids), or
   *  null while it is closed. Session-only (docs/dev/baking.md). */
  bakeRequest: { selectedIds: string[] } | null;
  /** Did the dialog's chosen route work this session (a local server answered
   *  with a model, or a key is held)? Session-only: it only words the search
   *  button — "Generate with AI" or "Set up AI…". */
  generatorRouteReady: boolean;
  /** Which OPTIONAL palette categories are on (Textures, Distance fields) —
   *  both off by default, persisted per category. An ADD-SURFACE preference
   *  only: see registry/optionalCategories.ts. */
  optionalCategories: OptionalCategoryFlags;
  /** Drop-time image conversion (WebP + power-of-two): ask each time, or a
   *  remembered answer. Persisted to `fs:imageConvert`. Conversion is lossy in
   *  ways the app can't judge for the user (a normal map wants "keep", a photo
   *  wants "convert") and it cannot tell which it has at drop time — hence a
   *  choice rather than a default. */
  imageConvertMode: 'ask' | 'always' | 'never';
  /** Suppress the "not optimized" one-liner shown when a requested conversion
   *  fell back (persisted; set from that line's "?" panel). It reports a
   *  browser capability, so once understood it has nothing left to say. */
  hideImageConvertNotice: boolean;
  /** The canvas import note (top-centre one-liner, utils/importNote.ts): what
   *  an import did without asking. STORE state so any surface can post to it;
   *  SESSION-only — never in history, the autosave or localStorage. */
  importNote: ImportNote | null;
  splitRatio: number;
  rightSplitRatio: number;

  // Shader name + headset
  shaderName: string;
  selectedHeadsetId: string;

  // Node variable names (from code generation)
  nodeVarNames: Record<string, string>;

  // Cost color poles
  costColorLow: string;
  costColorHigh: string;

  // Measured cost profiles (dropped benchmark tables). Listed in the
  // performance-device dropdown alongside VR_HEADSETS; the active one (selected
  // via selectedHeadsetId, which may hold a profile id) applies its costs over
  // complexity.json AND its budget. `costVersion` bumps whenever the active
  // table changes so cost readers (badges) re-render.
  costProfiles: CostProfile[];
  costVersion: number;

  // Node editor background color (canvas backdrop). `nodeEditorBgColor` is the
  // EFFECTIVE value for the active theme (what the canvas + edge-contrast read);
  // the light/dark slots below remember each theme's pick independently.
  nodeEditorBgColor: string;
  nodeEditorBgColorLight: string;
  nodeEditorBgColorDark: string;

  // Code editor theme ('vs' = light, 'vs-dark' = dark). Also drives the app-wide
  // dark theme via the `data-theme` attribute on <html>.
  codeEditorTheme: 'vs' | 'vs-dark';

  // UI language ('en' = English, 'lv' = Latvian). Latvian is a display-only
  // overlay resolved at render (with English fallback); canonical English is
  // kept everywhere strings are stored, generated, or searched. See src/i18n.
  language: 'en' | 'lv';

  // User's library of saved groups (persisted to localStorage)
  savedGroups: SavedGroup[];

  // Custom preview mesh (a dropped/imported .obj/.glb/.gltf) — the model the
  // preview's 'custom' geometry renders. SESSION-ONLY: deliberately absent
  // from history snapshots, graph autosave, and the project embed (the bytes
  // can be tens of MB; the zip export carries the model as a file instead).
  previewMesh: PreviewMesh | null;
  // The named sub-meshes the SANDBOX reports for the loaded model
  // (utils/meshInventory.ts). SESSION-ONLY and deliberately NEVER persisted —
  // stronger than the previewMesh rule it sits beside, which is only about
  // size: this list is what a future mesh picker validates bindings against,
  // so a persisted copy would let a tampered fs:graph inject an inventory that
  // vouches for meshes no loaded model contains. It is re-reported by every
  // fresh preview document, so there is nothing to save.
  previewMeshInventory: MeshInventory | null;
  // What the SANDBOX said about the Gaussian splat it built for the loaded
  // splat mesh (`fs:model-splat`, validated by `sanitizeSplatReport`): the
  // splat count and the spherical-harmonic degree it dropped. SESSION-ONLY and
  // DISPLAY-ONLY like the inventory beside it — forgeable, so it is never
  // priced, emitted, persisted or put in history; `setPreviewMesh` clears it.
  previewSplatFacts: PreviewSplatFacts | null;
  // Whether a DOCUMENT save (NEW, the Work folder, the study package) carries
  // the loaded preview mesh — the study popover's "Export model" checkbox, and
  // true everywhere else. SESSION-ONLY like the mesh it governs — a
  // persisted "off" would silently strip models from exports weeks later.
  exportIncludeMesh: boolean;
  // (No Format flag: EXPORT is CONTEXTUAL — the preview's model decides `.glb`
  // vs the shader file, engine/exportModel.ts — and the popover's smaller
  // button is a one-shot, so there is no choice to store.)
  // The EXPORT popover's KTX2 row: add GPU-compressed copies of the textures
  // to a single .glb, for other glTF viewers (Phase 8). SESSION-ONLY like
  // exportIncludeMesh beside it, and OFF by default — the
  // copies cost bytes and encoding time, and the shader itself never samples
  // them. The row renders only where an encoder is registered, so in a build
  // with none this flag is unreachable and inert.
  exportKtx2: boolean;
  // The EXPORT popover's "Include unconnected nodes" row: false = EXPORT
  // carries only the nodes that feed an Output (engine/exportGraph.ts). OFF by
  // default and SESSION-ONLY like the two export flags above; NEW's
  // save-first, the Work-folder Save and the study package never read it —
  // they always export the whole canvas.
  exportAllNodes: boolean;
  // The preview top bar's WGSL/GLSL toggle — true forces the sandboxed 3D
  // preview onto the WebGL2/GLSL backend (what the immersive popup and Safari
  // always run), so backend-dependent shader behavior is checkable without a
  // headset. SESSION-ONLY like exportIncludeMesh: a persisted force would
  // leave the preview silently degraded weeks later, which reads as "WebGPU
  // broke" rather than "I left a diagnostic on".
  previewForceWebGL2: boolean;
  // Whether the 3D pane SHOWS `previewMesh` (its rendered geometry is
  // 'custom'), written by ShaderPreview. SESSION-ONLY, never persisted, never
  // in history, and never read by emission: it only lets import-built index
  // sections sleep while a primitive, a built-in or a march window is showing
  // (`shownPreviewMesh`, utils/outputMaterials.ts). True until the preview
  // reports, so a page without one hides nothing.
  previewShowsModel: boolean;
  // What the 3D pane RENDERS — geometry, subdivision, Raymarch window radius —
  // written by ShaderPreview (engine/exportModel.ts). SESSION-ONLY like the
  // flag above and never read by emission: EXPORT reads it to ship the SHOWN
  // model, and the popover names it. Null until the preview reports.
  previewShape: PreviewShape | null;

  // Board drawings (freehand ink annotations) — VISUAL-ONLY, like notes.
  // Separate slice so graphToCode / cpuEvaluator / the sync engine
  // never see them; they ride graph autosave + history + the project embed.
  drawings: DrawStroke[];
  // Draw-tool prefs (persisted). `drawToolActive` / `drawEraser` are session
  // UI state (not persisted).
  drawColor: string;
  drawOpacity: number;
  drawWidth: number;
  drawToolActive: boolean;
  drawEraser: boolean;
  /** The draw mode's SCISSORS (session-only): a drag cuts the wires it
   *  crosses — the cut stroke for touch and the laser, where there is no Alt.
   *  Exclusive with the eraser; both are cleared on leaving draw mode. */
  drawCut: boolean;

  /** The shader's own colour palettes — SHADER-SCOPED like `drawings` (autosave,
   *  history, project block) and invisible to codegen. `BUILTIN_PALETTES` are
   *  never copied in here. Scope rules: utils/palettes.ts. */
  shaderPalettes: Palette[];

  // Graph actions
  setNodes: (nodes: AppNode[], source?: SyncSource) => void;
  setEdges: (edges: AppEdge[], source?: SyncSource) => void;
  onNodesChange: (changes: NodeChange<AppNode>[]) => void;
  onEdgesChange: (changes: EdgeChange<AppEdge>[]) => void;
  addNode: (node: AppNode) => void;
  removeNode: (nodeId: string) => void;
  removeEdge: (edgeId: string) => void;
  /**
   * Remove wires by id in ONE undo entry, one filter and one operand
   * compaction, logging one `edge-disconnect {how:'remove-edge'}` per wire
   * actually removed. `removeEdge(id)` is `removeEdges([id])`. Absent ids are
   * ignored; none present → nothing changes and no history is pushed.
   */
  removeEdges: (edgeIds: readonly string[]) => void;
  updateNodeData: (nodeId: string, data: Partial<AppNode['data']>) => void;
  /** Make an output node THE ACTIVE SINK (utils/sdfPartition.ts `activeSink`):
   *  the flag lands on `nodeId` and leaves every other sink in ONE history
   *  entry. A no-op for a non-sink id. */
  setActiveOutput: (nodeId: string) => void;
  /** Start a fresh shader: a single Output node, no edges, no board ink. One
   *  undo entry restores the whole previous document. */
  newGraph: () => void;

  // Drawing actions
  /** Commit one finished stroke (one undo entry). Caps drop the oldest ink. */
  addStroke: (stroke: DrawStroke) => void;
  /** Remove strokes by id (eraser / clear-selection); one undo entry. */
  eraseStrokeIds: (ids: string[]) => void;
  /** Drop every stroke (one undo entry). */
  clearDrawings: () => void;
  /** Replace the drawings array wholesale WITHOUT history (load / import / undo internals). */
  setDrawings: (drawings: DrawStroke[]) => void;
  setDrawColor: (color: string) => void;
  setDrawOpacity: (opacity: number) => void;
  setDrawWidth: (width: number) => void;
  /** Enter/leave draw mode. Leaving also clears the eraser sub-mode. */
  setDrawToolActive: (active: boolean) => void;
  setDrawEraser: (eraser: boolean) => void;
  setDrawCut: (cut: boolean) => void;

  // Palette actions. The four CRUD actions record their own history, never
  // through `pushHistory` — the reason sits on their implementations.
  /** Append one palette (sanitized; id minted locally). Returns the new id, or
   *  null when it had no usable colour or the per-shader cap is full. */
  addPalette: (input: { name?: string; colors: readonly string[]; names?: readonly string[] }) => string | null;
  /** Rename and/or recolour one palette. No-op (and NO history entry) when the
   *  id is unknown or the patch changes nothing. */
  updatePalette: (
    id: string,
    patch: { name?: string; colors?: readonly string[]; names?: readonly string[] },
  ) => void;
  /** Remove one palette. No-op when the id is unknown. */
  deletePalette: (id: string) => void;
  /** Move one palette to `toIndex` (clamped). Order is user-meaningful, so this
   *  is a real edit with its own undo entry. */
  reorderPalette: (id: string, toIndex: number) => void;
  /** Replace the palette list wholesale WITHOUT history (load / import / undo
   *  internals). Mirrors `setDrawings` — including its contract: the CALLER
   *  owns sanitization, because every ingestion path already has a boundary
   *  (`loadGraph`, `applyProjectToStore`, the file parser) and re-sanitizing
   *  here would mint a new array identity on every call, which the autosave
   *  subscriber uses to decide whether anything changed. */
  setShaderPalettes: (palettes: Palette[]) => void;

  // Code actions
  /** `meta` rides only a `'graph'` write: what that text was generated from. */
  setCode: (code: string, source?: SyncSource, previewCode?: string, meta?: SetCodeMeta) => void;
  setCodeErrors: (errors: ParseError[]) => void;
  /**
   * Keep the panel's text beside the graph's code: the Apply that just read
   * `applied` could not put all of it into the graph. `emitted` and `names`
   * are what that parse built — the scope the text's next Apply reads.
   */
  holdCodeDraft: (applied: string, emitted: ReadonlySet<string>, names: ReadonlyMap<string, string>) => void;
  codeSyncRequested: boolean;
  /**
   * Whether the requested code→graph pass records its own undo entry (the sync
   * engine reads it WITH the request and puts it back to true). False only for
   * an import that starts a fresh history (engine/projectImport.ts
   * `freshHistory`, the embed bridge's host open): its bare script's
   * conversion lands after the history was cleared, and the pass leaves NO
   * history — it records nothing and empties past and future as it lands.
   */
  codeSyncHistory: boolean;
  /**
   * Whether the requested code→graph pass is an IMPORT's — a bare script's
   * conversion (engine/projectImport.ts `applyConvertedScript`): ANOTHER
   * document, whose pass is never skipped as done and carries nothing of the
   * graph still on the canvas (no pairing, group, carried node, wire or
   * waypoint, its board drawings cleared) but the material settings the import
   * stamped on that graph's Output. Read WITH the request and put back to
   * false, like `codeSyncHistory`.
   */
  codeSyncImported: boolean;
  /**
   * Counts the times ANOTHER document replaced the graph: an import's write
   * (engine/projectImport.ts — a project block's, a bare script's conversion)
   * and NEW's, each bumping it in that same write. A code→graph pass asked for
   * under an older count parses the text of a document that is gone, and
   * writes nothing (hooks/useSyncEngine.ts): landing late, it put that
   * document's graph over the one that replaced it (the embed bridge then
   * posted it as the new one's module).
   */
  documentEpoch: number;
  /** The `documentEpoch` the pending code→graph request was made under (written by every request). */
  codeSyncEpoch: number;
  /**
   * How the last code→graph request ENDED, and under which document (its
   * `epoch`): `ok` when the graph on the canvas is now that text's — the pass
   * wrote it, or the request was skipped because it already was (the sync
   * engine's `lastSyncedCodeRef` names no other text; an import's never is) —
   * otherwise `error`, why nothing was written: the parse's first blocking
   * error, the parser chunk that could not be fetched, direct material
   * assignments (no graph has them), another document replacing the graph
   * first; and `retry`, whether that was the text's doing. Written by the sync
   * engine (hooks/useSyncEngine.ts) as the request ends — a pass's in the
   * very `set` that clears `syncInProgress` — so whoever sees a pass land
   * reads how it ended: the embed bridge decides on it whether a host-opened
   * bare module became the document (embed/EmbedBridge.tsx). Null until one
   * ends. Session-only, never in history.
   */
  codeSyncOutcome: CodeSyncOutcome | null;
  /**
   * Ask for a code→graph pass of `code`; `{ history: false }`: one that leaves
   * no undo history; `{ imported: true }`: an import's (`codeSyncImported`).
   */
  requestCodeSync: (opts?: { history?: boolean; imported?: boolean }) => void;

  // Complexity actions
  importCostProfile: (parsed: ParsedCostFile) => void;
  /**
   * Bulk entrance (an exported bundle). Returns how many ROWS landed, which
   * is below the entry count when entries share an id. `select: 'current'`
   * keeps the active device instead of switching to the last entry.
   */
  importCostProfiles: (parsed: ParsedCostFile[], opts?: { select?: 'last' | 'current' }) => number;
  /** "New profile…" — a hand-authored profile, selected on creation. */
  createCostProfile: (label: string) => CostProfile;
  deleteCostProfile: (id: string) => void;

  // Sync actions
  setSyncInProgress: (v: boolean) => void;

  // History actions
  pushHistory: () => void;
  undo: () => void;
  redo: () => void;
  /** True while a gesture bracket is open: `pushHistory` records nothing. */
  coalescingHistory: boolean;
  /** How many live `beginInteraction` calls the open bracket carries, so a
   *  deferred close from one gesture cannot end a bracket another still rides
   *  (a menu's idle-timed text bracket + a DragNumberInput scrub). */
  interactionDepth: number;
  /** Bracket a continuous gesture so it lands as ONE undo entry: snapshots
   *  once, then suppresses pushes (and the per-frame graph clone) until
   *  `endInteraction`. Nests. See docs/dev/graph-and-store.md, History. */
  beginInteraction: () => void;
  /** End one `beginInteraction`. Closes the bracket only at depth 0. Idempotent. */
  endInteraction: () => void;

  // UI actions
  /** Open a context menu. The wire-drop source pin rides ONE named object (see
   *  `ContextMenuPin`), never trailing positional arguments. */
  openContextMenu: (x: number, y: number, type: ContextMenuType, nodeId?: string, edgeId?: string, pin?: ContextMenuPin) => void;
  closeContextMenu: () => void;
  setNodePreview: (target: NodePreviewTarget | null) => void;
  /** Press a Tutorials tile: take over a blank canvas at once, else ask first (`phase: 'ask'`). */
  startTutorial: (id: string) => void;
  /** The confirm screen's Start: the takeover. No-op unless asking. */
  confirmTutorial: () => void;
  /** Show step `step` (clamped by the caller). Navigation only — never undoes. */
  tutorialGo: (step: number) => void;
  /** Bind a role to a node the user added, or drop it (`null`) when its node went. */
  tutorialBind: (role: string, nodeId: string | null) => void;
  /** Close the lesson: `keep` leaves the graph, `new` is NEW; `completed` records the tick. */
  endTutorial: (outcome: 'keep' | 'new', completed?: boolean) => void;
  /** Add a CSV import awaiting a decision to the queue. */
  enqueueCsvImport: (item: PendingCsvImport) => void;
  /** Resolve the head of the CSV-import queue and advance to the next. */
  resolveCsvImport: (action: 'cancel' | 'continue' | 'transpose') => void;
  /** Ask about a dropped shader file (Open or Add). */
  enqueueShaderImport: (item: PendingShaderImport) => void;
  /** Drop the head of the shader-drop queue. The ANSWER is run by the dialog,
   *  not here: a shader import reaches into every corner of the app
   *  (`engine/projectImport.ts`) and the store must not import that module —
   *  it imports the store, and a second edge back would close the cycle. */
  dequeueShaderImport: (id: string) => void;
  /** Add a limit/storage notice to the LimitModal queue. */
  enqueueLimitNotice: (notice: LimitNotice) => void;
  /** Resolve the head of the limit-notice queue. `proceed` re-imports the
   *  carried file with limits ignored. `ignoreFuture` is the checkbox state —
   *  it can turn the persisted opt-out on OR off. Every dismissal path in the
   *  UI commits it (the preference is orthogonal to whether this one image is
   *  added, so it must not depend on which cancel gesture was used); null is
   *  still honoured as "leave unchanged" for non-UI callers. */
  resolveLimitNotice: (action: 'dismiss' | 'proceed', ignoreFuture: boolean | null) => void;
  /** Post the canvas import note. REPLACES the current one (a later import
   *  wins) under a fresh id; an empty list posts nothing. */
  showImportNote: (lines: ImportNoteLine[]) => void;
  /** Post an image drop's N5 reports. A still-visible note from the SAME drop
   *  (`dropId`) is re-composed with them rather than replaced, so a batch
   *  reports once whichever of the loop and an "Add anyway" lands last. An
   *  undefined `dropId` never merges. */
  showImageDropReports: (dropId: string | undefined, reports: readonly ImageDropReport[]) => void;
  /** Clear the import note — any note when `id` is omitted, else only the note
   *  carrying that id (so a timer armed for an older note can't clear a newer). */
  dismissImportNote: (id?: string) => void;
  setIgnoreImageLimits: (v: boolean) => void;
  setHideImageDownscaleWarning: (v: boolean) => void;
  setTrackpadScroll: (v: boolean) => void;
  setOptionalCategory: (id: OptionalCategory, on: boolean) => void;
  setAllowManyMaterials: (v: boolean) => void;
  /** The Settings row and "Don't suggest AI" write 'off'; ticking the row, or
   *  a route working for the first time, writes 'on'. */
  setNodeGenerator: (v: 'on' | 'off') => void;
  /** Open the generator dialog (the launcher still refuses in a study, the
   *  embed and on a build with no route). */
  openGenerator: (request?: Partial<GeneratorRequest>) => void;
  closeGenerator: () => void;
  /** Open / close the "Bake to texture" dialog for these node and group ids. */
  openBake: (selectedIds: string[]) => void;
  closeBake: () => void;
  /**
   * BAKE TO TEXTURE's ONE commit (utils/bakeCommit.ts): the Images take over
   * the baked sockets' wires and the originals are parked in a collapsed
   * group, in ONE undo entry. Null (and nothing written) when a socket's node
   * is gone.
   */
  commitBake: (input: BakeCommitInput) => BakeCommitPlan | null;
  setGeneratorRouteReady: (v: boolean) => void;
  setImageConvertMode: (v: 'ask' | 'always' | 'never') => void;
  setHideImageConvertNotice: (v: boolean) => void;
  setSplitRatio: (ratio: number) => void;
  setRightSplitRatio: (ratio: number) => void;

  // Shader name + headset actions
  setShaderName: (name: string) => void;
  /**
   * Load/replace/clear the custom preview mesh — never history, autosave, or
   * the project embed. The bytes ARE mirrored into an IndexedDB cache so the
   * mesh survives a reload (utils/previewMeshCache.ts); pass
   * `{ persist: false }` from the restore path itself, which would otherwise
   * write the bytes it just read straight back.
   */
  setPreviewMesh: (mesh: PreviewMesh | null, opts?: { persist?: boolean }) => void;
  /**
   * Record what the sandbox reported for the model it just loaded, or clear it.
   *
   * Only ever called with a payload that has been through
   * `sanitizeMeshInventory` — the preview runs adversarial shader code and can
   * forge the message this comes from.
   */
  setPreviewMeshInventory: (inventory: MeshInventory | null) => void;
  /** The validated `fs:model-splat` facts (ShaderPreview is the one writer). */
  setPreviewSplatFacts: (facts: PreviewSplatFacts | null) => void;
  setExportIncludeMesh: (include: boolean) => void;
  setExportKtx2: (on: boolean) => void;
  setExportAllNodes: (all: boolean) => void;
  setPreviewForceWebGL2: (force: boolean) => void;
  setPreviewShowsModel: (shows: boolean) => void;
  setPreviewShape: (shape: PreviewShape | null) => void;
  setSelectedHeadsetId: (id: string) => void;

  // Node variable name actions
  setNodeVarNames: (names: Record<string, string>) => void;

  // Cost color actions
  setCostColorLow: (hex: string) => void;
  setCostColorHigh: (hex: string) => void;

  // Node editor background actions
  setNodeEditorBgColor: (hex: string) => void;

  // Code editor theme actions
  setCodeEditorTheme: (theme: 'vs' | 'vs-dark') => void;

  // Language actions
  setLanguage: (lang: 'en' | 'lv') => void;

  // Group actions
  /** Wraps the given node ids in a new group node and returns the group id (or null if <2 nodes). */
  groupSelection: (nodeIds: string[]) => string | null;
  /**
   * Auto-layout the currently selected nodes in place (right-click a selection
   * → Organize): re-runs the top-aligned longest-path layout on just the
   * selected subgraph, re-anchored at the selection's old top-left corner.
   * A selected group rides as one unit (its members follow via parentId).
   */
  organizeSelection: () => void;
  /** Dissolves a group: detaches member parentIds and restores absolute positions, then deletes the group node. */
  ungroup: (groupId: string) => void;
  /** Delete a group AND every member node inside it. Edges are spliced across the removal set. */
  deleteGroup: (groupId: string) => void;
  /** Patch a group node's data (label / color). */
  updateGroupData: (groupId: string, data: Partial<GroupNodeData>) => void;
  /** Add a free-floating sticky note at the given flow-space position. */
  addNote: (position: { x: number; y: number }) => void;
  /** Patch a note node's data (heading / text / color / scale). */
  updateNoteData: (noteId: string, data: Partial<NoteNodeData>) => void;
  /** Collapse/expand a group: hide its children + their edges and shrink to a pill, or restore. */
  toggleGroupCollapsed: (groupId: string) => void;

  // Saved group library actions
  /** Snapshot a group + its members + internal edges into the savedGroups
   *  library. Refused with an `image-library-cap` notice when it would cross
   *  the library's own image budget; `overBudgetOk` is that notice's override. */
  saveGroupToLibrary: (groupId: string, opts?: { overBudgetOk?: boolean }) => void;
  /** Remove a saved group from the library by id. */
  deleteSavedGroup: (savedId: string) => void;
  /** Drop a copy of a saved group onto the canvas with its frame's `anchor`
   *  corner (default top-left) at `position` (flow coords).
   *  Refused with an `image-total-cap` notice when its images would cross the
   *  project budget; `overBudgetOk` is that notice's override. */
  instantiateSavedGroup: (
    savedId: string,
    position: { x: number; y: number },
    opts?: { overBudgetOk?: boolean; anchor?: GroupDropAnchor },
  ) => void;
  /** Drop a built-in texture group onto the canvas, its `anchor` corner at `position` (flow coords). */
  instantiateBuiltinTexture: (
    textureId: string,
    position: { x: number; y: number },
    anchor?: GroupDropAnchor,
    wire?: LibraryWire,
  ) => Promise<LibraryPlacement | null>;
  /** Drop a built-in preset group onto the canvas, its `anchor` corner at
   *  `position` (flow coords); `wire` asks to wire it into the Output's EMPTY
   *  sockets, beside it (utils/libraryAutoWire.ts). Resolves to where it
   *  landed, null if nothing did. */
  instantiateBuiltinPreset: (
    presetId: string,
    position: { x: number; y: number },
    anchor?: GroupDropAnchor,
    wire?: LibraryWire,
  ) => Promise<LibraryPlacement | null>;
}

/** Eval telemetry: the last `node-edit` logged (node + fields) and when, so a
 *  burst of commits on one field — a text box writing per keystroke, a stepper
 *  clicked five times — is ONE event. Module scope: it is not graph state. */
let lastNodeEdit: { key: string; at: number } = { key: '', at: -Infinity };
const NODE_EDIT_BURST_MS = 2_000;

/**
 * `?lang=en` / `?lang=lv` (utils/linkLanguage.ts): a link that opens the app in
 * a chosen language. Adopted ONCE, at module init, as if the language button
 * had been clicked — saved to `fs:lang` — and then removed from the address, so
 * a reload keeps whatever the user switches to next instead of flipping back.
 * Only `lang` is removed: every other parameter (`?intro`, `?embed=1`, a study
 * entry's own) stays exactly as written. No `lang-switch` event: nothing is
 * logged before a study's Agree, and a boot is not a switch.
 */
function adoptLinkLanguage(): 'en' | 'lv' | null {
  if (typeof window === 'undefined') return null;
  let lang: 'en' | 'lv' | null = null;
  try {
    const { pathname, search, hash } = window.location;
    lang = linkLanguage(search);
    if (!lang) return null;
    saveString('fs:lang', lang);
    window.history.replaceState(window.history.state, '', `${pathname}${searchWithoutLang(search)}${hash}`);
  } catch { /* a sandboxed or odd history: the language still applies */ }
  return lang;
}
const LINK_LANGUAGE = adoptLinkLanguage();

export const useAppStore = create<AppState>()((set, get) => ({
  nodes: [],
  edges: [],
  code: '',
  previewCode: '',
  codeEmitted: null,
  codeNames: null,
  codeScopes: [],
  codeNodeSpans: null,
  codeDraft: null,
  codeErrors: [],
  totalCost: 0,
  reachableNodeCount: 0,
  syncSource: 'graph',
  syncInProgress: false,
  codeSyncRequested: false,
  codeSyncHistory: true,
  codeSyncImported: false,
  documentEpoch: 0,
  codeSyncEpoch: 0,
  codeSyncOutcome: null,
  past: [],
  future: [],
  isUndoRedo: false,
  contextMenu: { open: false, x: 0, y: 0, type: 'canvas' },
  nodePreview: null,
  tutorial: null,
  tutorialsDone: loadTutorialsDone(),
  pendingCsvImports: [],
  pendingShaderImports: [],
  pendingLimitNotices: [],
  ignoreImageLimits: loadFlag('fs:ignoreImageLimits'),
  hideImageDownscaleWarning: loadFlag('fs:hideImageDownscaleWarning'),
  trackpadScroll: loadFlag('fs:trackpadScroll'),
  allowManyMaterials: allowManyMaterialsFrom(loadString(ALLOW_MANY_MATERIALS_KEY, '0')),
  nodeGenerator: generatorModeFrom(loadString(GENERATOR_FLAG_KEY, '')),
  generatorRequest: null,
  bakeRequest: null,
  generatorRouteReady: false,
  // Only the exact string '0' turns it off, so a junk value fails SAFE (on) —
  // the same validate-never-coerce rule the optional categories follow.
  optionalCategories: loadOptionalCategories((key) => loadString(key, '0')),
  imageConvertMode: (() => {
    const v = loadString('fs:imageConvert', 'ask');
    return v === 'always' || v === 'never' ? v : 'ask';
  })(),
  hideImageConvertNotice: loadFlag('fs:hideImageConvertNotice'),
  importNote: null,
  splitRatio: loadNumber('fs:splitRatio', 0.6),
  rightSplitRatio: loadRightSplitRatio(),
  shaderName: DOCUMENT_STORED ? loadString('fs:shaderName', DEFAULT_SHADER_NAME) : DEFAULT_SHADER_NAME,
  selectedHeadsetId: bootSelectedId,
  // NULL-PROTOTYPE, for the reason useSyncEngine's builder documents: node ids
  // arrive verbatim from `.fastshader` files and the `fs:graph` autosave, and
  // seven node components read `s.nodeVarNames[id]` straight into
  // `varName ?? data.label`. On a plain `{}` an id spelling `constructor` or
  // `toString` resolves to a FUNCTION, which throws inside NodeTitle. The
  // builder replacing this map is already null-prototype, but components render
  // BEFORE the first sync effect runs, so a poisoned id would otherwise throw
  // on the very first paint of a freshly loaded graph — the seed has to be safe
  // too, not just the value that lands a tick later.
  nodeVarNames: Object.create(null) as Record<string, string>,
  costColorLow: loadHexColor('fs:costColorLow', '#8BC34A'),
  costColorHigh: loadHexColor('fs:costColorHigh', '#FF5722'),
  costProfiles: bootCostProfiles,
  costVersion: 0,
  nodeEditorBgColorLight: loadHexColor('fs:nodeEditorBgColor', DEFAULT_CANVAS_BG_LIGHT),
  nodeEditorBgColorDark: loadHexColor('fs:nodeEditorBgColorDark', DEFAULT_CANVAS_BG_DARK),
  // Effective canvas backdrop = the active theme's slot.
  nodeEditorBgColor:
    loadString('fs:codeEditorTheme', 'vs') === 'vs-dark'
      ? loadHexColor('fs:nodeEditorBgColorDark', DEFAULT_CANVAS_BG_DARK)
      : loadHexColor('fs:nodeEditorBgColor', DEFAULT_CANVAS_BG_LIGHT),
  codeEditorTheme: (loadString('fs:codeEditorTheme', 'vs') === 'vs-dark' ? 'vs-dark' : 'vs'),
  // English is the DEFAULT (2026-09-08). It was Latvian from 2026-08-29, on the
  // reasoning that this is a Latvian research project whose user study runs in
  // Latvian — but the study arms carry their own language switch on the consent
  // dialog, so that need is met without making every other visitor start in a
  // language they may not read. Latvian is one click away on the toolbar's LV
  // button. Only a FRESH browser gets the default: a stored `fs:lang` keeps
  // whatever the user last chose, so nobody's existing session flips.
  // A `?lang=` link wins over the stored choice (adoptLinkLanguage, above).
  language: LINK_LANGUAGE ?? (loadString('fs:lang', 'en') === 'lv' ? 'lv' : 'en'),
  // Hydrated by App.tsx's mount effect (`loadSavedGroupsReport()`), exactly as
  // `drawings` and `shaderPalettes` below are — NOT at module scope, and that
  // is load-bearing rather than symmetry.
  //
  // `loadSavedGroups` calls `autoExposeConnectedParamPorts` and
  // `sanitizeOutputMaterials`, both of which sit inside the 18-module cycle
  // that runs back through this file (exposedPorts -> edgeUtils ->
  // useAppStore). Calling them from `create()` meant EVALUATING across that
  // cycle during module init — the exact failure costTable.ts was extracted to
  // kill, and its header names this instance verbatim ("entered via
  // exposedPorts -> Cannot access 'OUTPUT_DEFAULT_EXPOSED' ..."). MEASURED with
  // two probes differing only in import order: entering through
  // `@/utils/exposedPorts` first read `OUTPUT_DEFAULT_EXPOSED` in its TDZ, the
  // per-group `catch { return null }` in loadSavedGroups swallowed the
  // ReferenceError, and the user's WHOLE library came back empty — after which
  // the next `saveGroupToLibrary` persists that empty array, destroying it for
  // good. Today's three entry points all happen to reach the store first, so
  // nothing shipped broken; a fourth entry, or one added import, would have
  // been enough. Deferring the call to a mount effect puts it after every
  // module body has run, where no cycle can catch it half-initialised.
  savedGroups: [],
  previewMesh: null,
  previewMeshInventory: null,
  previewSplatFacts: null,
  exportIncludeMesh: true,
  exportKtx2: false,
  exportAllNodes: false,
  previewForceWebGL2: false,
  previewShowsModel: true,
  previewShape: null,

  // Drawings are hydrated from fs:graph by App.tsx (loadGraph) alongside the
  // graph; tool prefs are their own persisted keys.
  drawings: [],
  drawColor: loadHexColor('fs:drawColor', '#e8455f').toLowerCase(),
  drawOpacity: loadNumber('fs:drawOpacity', 1, 0.05, 1),
  drawWidth: loadNumber('fs:drawWidth', 3, 0.5, 200),
  drawToolActive: false,
  drawEraser: false,
  drawCut: false,

  // Palettes are hydrated from fs:graph by App.tsx (loadGraph) alongside the
  // graph and the ink, and replaced wholesale by a project import.
  shaderPalettes: [],

  setNodes: (nodes, source = 'graph') =>
    set({ nodes, syncSource: source, isUndoRedo: false }),

  setEdges: (edges, source = 'graph') =>
    set((state) => {
      // Compact grown variadic-arithmetic operands after any disconnect (a gap
      // row is removed and the rest shift up). Idempotent no-op otherwise.
      const norm = normalizeChainOperands(state.nodes, edges);
      return {
        edges: norm.edges,
        ...(norm.changed ? { nodes: norm.nodes } : {}),
        syncSource: source,
        isUndoRedo: false,
      };
    }),

  onNodesChange: (changes) =>
    set((state) => ({
      nodes: applyNodeChanges(changes, state.nodes) as AppNode[],
      syncSource: 'graph',
    })),

  onEdgesChange: (changes) =>
    set((state) => {
      const applied = applyEdgeChanges(changes, state.edges) as AppEdge[];
      // Only removals can open a gap in a variadic operand list.
      if (!changes.some((c) => c.type === 'remove')) {
        return { edges: applied, syncSource: 'graph' as const };
      }
      const norm = normalizeChainOperands(state.nodes, applied);
      return {
        edges: norm.edges,
        ...(norm.changed ? { nodes: norm.nodes } : {}),
        syncSource: 'graph' as const,
      };
    }),

  addNode: (node) => {
    evalLog('node-add', { nodeType: (node.data as { registryType?: string })?.registryType ?? node.type ?? 'unknown' });
    get().pushHistory();
    set((state) => ({ nodes: [...state.nodes, node], syncSource: 'graph', isUndoRedo: false }));
  },

  removeNode: (nodeId) => {
    const removed = get().nodes.find((n) => n.id === nodeId);
    if (removed) {
      evalLog('node-remove', {
        nodeType: (removed.data as { registryType?: string })?.registryType ?? removed.type ?? 'unknown',
      });
    }
    get().pushHistory();
    set((state) => {
      const nodes = state.nodes.filter((n) => n.id !== nodeId);
      // Splice-delete: outgoing edges of the removed node re-parent to its
      // first connected input's upstream so the signal stays wired up (a
      // removed Branch's wires out are fed from its trunk's source again).
      const bridged = bridgeEdgesAcrossDeletedNodes(state.edges, new Set([nodeId]));
      const norm = normalizeChainOperands(nodes, bridged);
      return { nodes: norm.nodes, edges: norm.edges, syncSource: 'graph', isUndoRedo: false };
    });
  },

  removeEdge: (edgeId) => get().removeEdges([edgeId]),

  removeEdges: (edgeIds) => {
    // The ONE wire-removal path: Alt+click, the wire's ✕, the edge menu's
    // delete, an end dragged off its socket (onReconnectEnd) and the cut
    // stroke all land here — the keyboard-delete path logs its own
    // (NodeEditor). PLURAL because removing wires one at a time is wrong:
    // the operand compaction below re-mints the ids of the wires it shifts,
    // so cutting operands a and c of a grown Add one by one would miss c.
    // Ids that are not present change nothing and push no undo entry.
    const gone = new Set<string>();
    const want = new Set(edgeIds);
    for (const e of get().edges) if (want.has(e.id)) gone.add(e.id);
    if (gone.size === 0) return;
    for (let i = 0; i < gone.size; i++) evalLog('edge-disconnect', { how: 'remove-edge' });
    get().pushHistory();
    set((state) => {
      const norm = normalizeChainOperands(
        state.nodes,
        state.edges.filter((e) => !gone.has(e.id)),
      );
      return {
        edges: norm.edges,
        ...(norm.changed ? { nodes: norm.nodes } : {}),
        syncSource: 'graph',
        isUndoRedo: false,
      };
    });
  },

  updateNodeData: (nodeId, data) => {
    // Eval telemetry: a DISCRETE edit (a typed number, a dropdown, a checkbox)
    // is a `node-edit`. Inside a bracketed gesture the call repeats per
    // pointermove and the bracket's opening already logged ONE `gesture`, so
    // nothing is logged here then. Decided BEFORE pushHistory/set, from the
    // same `coalescingHistory` beginInteraction reads.
    const logEdit = isEvalSessionActive() && !get().coalescingHistory;
    get().pushHistory();
    // `values` gates the lookup: most callers patch label/exposedPorts/settings,
    // and a value edit is a per-pointermove event on a scrub.
    const prior = 'values' in data || logEdit ? get().nodes.find((n) => n.id === nodeId) : undefined;
    const before = 'values' in data ? prior : undefined;
    set((state) => ({
      nodes: state.nodes.map((n) =>
        n.id === nodeId ? { ...n, data: { ...n.data, ...data } } : n
      ) as AppNode[],
      syncSource: 'graph',
      isUndoRedo: false,
    }));
    // Editing a named property's NUMBER is the one act that outranks a value
    // the user tuned in the preview's Uniforms overlay — the preview persists
    // tuning by name and re-pushes it after every rebuild, so without this the
    // node said one thing and the shader ran another, forever, and on a binary
    // channel like Discard that reads as the app being broken.
    //
    // This is the authoring CHOKEPOINT: every caller is a node widget or a
    // settings menu. Import, undo/redo, the code→graph sync and "Set as
    // default" all go through setNodes and correctly stay silent. Announcing
    // the node id (rather than letting the preview infer intent from "the
    // literal for this NAME moved") is what makes the rule immune to a
    // nodes-array reorder flipping which of two same-named properties owns the
    // bare identifier — which would otherwise destroy tuning after a group drag.
    if (before && typeof window !== 'undefined') {
      const change = authoredUniformChange(
        before,
        get().nodes.find((n) => n.id === nodeId),
        get().nodeVarNames,
      );
      if (change) {
        window.dispatchEvent(new CustomEvent('fs:uniform-authored', { detail: change }));
      }
    }
    if (logEdit && prior) {
      // WHICH settings, never their values (a value can be typed text). One
      // event per BURST on the same node and fields: a text field that commits
      // per keystroke is one edit, not one per letter.
      const fields = nodeEditFields(prior.data as Record<string, unknown>, data as Record<string, unknown>);
      if (fields.length > 0) {
        const key = `${nodeId}|${fields.join(',')}`;
        const at = performance.now();
        if (key !== lastNodeEdit.key || at - lastNodeEdit.at >= NODE_EDIT_BURST_MS) {
          evalLog('node-edit', { nodeType: (prior.data as { registryType?: string }).registryType ?? prior.type ?? 'unknown', fields });
        }
        lastNodeEdit = { key, at };
      }
    }
  },

  newGraph: () => {
    evalLog('new-graph');
    // The shader being thrown away is backed up first (src/backup/shaderBackups.ts).
    beforeDocumentReplaced('new');
    // The name resets too, and that is load-bearing rather than tidiness: the
    // shader name is what every export path turns into a FILE name, and the
    // desktop Work folder now adopts the opened file's name on load (see
    // utils/workFolderFile.ts). Keeping it would leave the name box — and so
    // the derived save target — pointing at the file just opened. It is half of
    // the fix; the `fs:graph-new` dispatch below is the other half, and NEITHER
    // is redundant: the reset moves the DERIVED name, the event drops the
    // TRACKED file, and a document already at the default name needs the second
    // one because it kebabs to the same file the reset would produce. Not
    // undoable (`shaderName` is absent from HistoryEntry), which is acceptable
    // for a visible text box. In a study session the reset lands on the
    // participant code instead (`evalShaderName`), which names the package's
    // shader file.
    const shaderName = evalShaderName() ?? DEFAULT_SHADER_NAME;
    if (DOCUMENT_STORED) saveString('fs:shaderName', shaderName);
    set((state) => ({
      shaderName,
      // recordHistory, which does NOT honour `isUndoRedo`: a stale flag would
      // swallow this entry behind an unundoable clear. Snapshot + clear in ONE
      // `set`, so no subscriber sees a cleared graph with its history missing.
      ...recordHistory(state),
      // A shader needs somewhere to end up, so the blank document is the one
      // node that can't be added back from the palette twice (AddNodeMenu and
      // the tile drop both refuse a second Output).
      nodes: [
        {
          id: generateId(),
          type: 'output',
          position: { x: 0, y: 0 },
          data: { registryType: 'output', label: 'Output', cost: 0 },
        } as AppNode,
      ],
      edges: [],
      drawings: [],
      // A new shader starts with no palettes of its own, exactly as a fresh
      // boot does — they belong to the document being cleared, and the one
      // undo entry above puts them back with it. The BUILTIN_PALETTES the UI
      // shows underneath are code, not user data, so they are unaffected.
      shaderPalettes: [],
      syncSource: 'graph',
      isUndoRedo: false,
      // Another document: a code→graph pass still on its way writes nothing.
      documentEpoch: state.documentEpoch + 1,
    }));
    // The imported preview MODEL goes too (owner, 2026-09-10: "when pressed
    // new, delete also the imported model"). `setPreviewMesh(null)` clears the
    // store AND the inventory AND deletes the IndexedDB copy, so a reload does
    // not bring it back; ShaderPreview drops a 'custom' geometry to the sphere
    // the moment the mesh is gone. NOT undoable, like the name reset: the mesh
    // is session-only by design (never in HistoryEntry — it can be tens of MB),
    // so Cmd+Z restores the graph without it. The NEW dialog says so whenever a
    // model is loaded, and its "Export, then start new" still carries the model
    // in the zip when the export includes it.
    get().setPreviewMesh(null);
    // The blank document has no file behind it. The name reset above cannot say
    // that on its own — a document already AT the default kebabs to the same
    // file name, so the desktop Work folder would keep treating the shader it
    // last opened as this one's home and replace it on the next Save, silently
    // (work_folder_write_bytes has no undo). Its own event, not `fs:graph-imported`
    // (nothing was imported); NodeEditor arms its fit on either.
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('fs:graph-new'));
    }
  },

  // ── Drawing actions ──────────────────────────────────────────────────────
  // Drawings are visual-only: these NEVER touch syncSource, so the graph→code
  // effect (which watches nodes/edges) doesn't re-run. History + autosave pick
  // them up via `drawings` identity.
  addStroke: (stroke) => {
    get().pushHistory();
    set((state) => {
      let next = [...state.drawings, stroke];
      // Cap the stroke count — the board is full, drop the OLDEST ink.
      if (next.length > MAX_STROKES) next = next.slice(next.length - MAX_STROKES);
      // Cap the total point budget the same way.
      let total = next.reduce((n, s) => n + s.points.length, 0);
      while (total > MAX_TOTAL_POINTS * 2 && next.length > 1) {
        total -= next[0].points.length;
        next = next.slice(1);
      }
      return { drawings: next, isUndoRedo: false };
    });
  },

  eraseStrokeIds: (ids) => {
    if (!ids.length) return;
    const drop = new Set(ids);
    if (!get().drawings.some((s) => drop.has(s.id))) return;
    get().pushHistory();
    set((state) => ({ drawings: state.drawings.filter((s) => !drop.has(s.id)), isUndoRedo: false }));
  },

  clearDrawings: () => {
    if (!get().drawings.length) return;
    get().pushHistory();
    set({ drawings: [], isUndoRedo: false });
  },

  setDrawings: (drawings) => set({ drawings }),

  setDrawColor: (color) => {
    const c = HEX6.test(color) ? color.toLowerCase() : get().drawColor;
    saveString('fs:drawColor', c);
    set({ drawColor: c });
  },
  setDrawOpacity: (opacity) => {
    const o = Math.min(1, Math.max(0.05, Number.isFinite(opacity) ? opacity : 1));
    saveString('fs:drawOpacity', String(o));
    set({ drawOpacity: o });
  },
  setDrawWidth: (width) => {
    const w = Math.min(200, Math.max(0.5, Number.isFinite(width) ? width : 3));
    saveString('fs:drawWidth', String(w));
    set({ drawWidth: w });
  },
  setDrawToolActive: (active) => set(active ? { drawToolActive: true } : { drawToolActive: false, drawEraser: false, drawCut: false }),
  // Pen, eraser and scissors are ONE choice: picking a tool drops the other.
  setDrawEraser: (eraser) => set(eraser ? { drawEraser: true, drawCut: false } : { drawEraser: false }),
  setDrawCut: (cut) => set(cut ? { drawCut: true, drawEraser: false } : { drawCut: false }),

  // ── Palette actions ──────────────────────────────────────────────────────
  // Visual-only, like drawings: these NEVER touch syncSource, so the graph→code
  // effect doesn't re-run and no emitted byte can move. History + autosave pick
  // them up via `shaderPalettes` identity.
  //
  // Every CRUD action records through `recordHistory`, never `pushHistory`:
  // the colour picker holds its bracket open for 600 ms after a pick and
  // pushHistory bails inside it, so "pick a colour, then Add palette" would go
  // unrecorded (pinned by palettes.store.test.ts).
  addPalette: (input) => {
    const existing = get().shaderPalettes;
    if (existing.length >= MAX_PALETTES_PER_SHADER) return null;
    const created = makePalette(input, existing);
    if (!created) return null;
    set((state) => ({
      ...recordHistory(state),
      shaderPalettes: [...state.shaderPalettes, created],
      isUndoRedo: false,
    }));
    return created.id;
  },

  updatePalette: (id, patch) =>
    set((state) => {
      const idx = state.shaderPalettes.findIndex((p) => p.id === id);
      // Every no-op exit below returns `state` rather than `{}` so zustand's
      // `Object.is` check short-circuits it — see pushHistory.
      if (idx < 0) return state;
      const current = state.shaderPalettes[idx];
      const name =
        patch.name === undefined ? current.name : sanitizePaletteName(patch.name, current.name);
      // Colours go through the same whitelist an imported file gets — the
      // picker is not the only caller (a paste box hands over raw strings).
      // `colors` and `names` are patched TOGETHER through the one sanitizer
      // call, because that call is what keeps them positionally aligned: it
      // rebuilds both from the same loop, so a colour it rejects drops its
      // label with it. Patching them in two calls would let a rejected colour
      // shift every later name onto the wrong swatch.
      const patchedColors = patch.colors === undefined ? current.colors : patch.colors;
      const patchedNames = patch.names === undefined ? current.names : patch.names;
      const cleaned =
        patch.colors === undefined && patch.names === undefined
          ? { colors: current.colors, names: current.names }
          : sanitizePalettes([{ colors: patchedColors, names: patchedNames }])[0];
      // A recolour that leaves nothing valid is REFUSED rather than turned into
      // an empty row the user cannot tell from a rendering bug — the same call
      // sanitizePalettes itself makes when it drops a colourless palette.
      if (!cleaned) return state;
      const { colors, names } = cleaned;
      const sameNames =
        (names?.length ?? 0) === (current.names?.length ?? 0) &&
        (names ?? []).every((n, i) => n === (current.names ?? [])[i]);
      const unchanged =
        name === current.name &&
        colors.length === current.colors.length &&
        colors.every((c, i) => c === current.colors[i]) &&
        sameNames;
      // No change means no undo entry: a rename dialog that re-commits the same
      // text must not bury the user's real edits under no-op steps.
      if (unchanged) return state;
      const next = [...state.shaderPalettes];
      // `names` is spread conditionally so an unlabelled palette keeps NO key
      // at all — the autosave payload and project block then stay byte-identical
      // to what a build without per-colour names wrote.
      next[idx] = names ? { id: current.id, name, colors, names } : { id: current.id, name, colors };
      return { ...recordHistory(state), shaderPalettes: next, isUndoRedo: false };
    }),

  deletePalette: (id) =>
    set((state) => {
      if (!state.shaderPalettes.some((p) => p.id === id)) return state; // see pushHistory
      return {
        ...recordHistory(state),
        shaderPalettes: state.shaderPalettes.filter((p) => p.id !== id),
        isUndoRedo: false,
      };
    }),

  reorderPalette: (id, toIndex) =>
    set((state) => {
      const from = state.shaderPalettes.findIndex((p) => p.id === id);
      if (from < 0 || !Number.isFinite(toIndex)) return state; // see pushHistory
      // Clamped rather than rejected: a drag past either end of the list means
      // "first" / "last", which is what the user did.
      const to = Math.max(0, Math.min(state.shaderPalettes.length - 1, Math.trunc(toIndex)));
      if (to === from) return state;
      const next = [...state.shaderPalettes];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return { ...recordHistory(state), shaderPalettes: next, isUndoRedo: false };
    }),

  setShaderPalettes: (palettes) => set({ shaderPalettes: palettes }),

  setCode: (code, source = 'code', previewCode, meta) => {
    if (source === 'code') {
      const draft = get().codeDraft;
      // A KEYSTROKE in a kept text (utils/codeDraft.ts) edits that text and
      // nothing else: `code` stays the graph's own, so the preview and every
      // export keep following the graph. Only the editor names a `base`.
      if (draft && meta?.base !== undefined) {
        if (code !== draft.code) set({ codeDraft: { ...draft, code } });
        return;
      }
      // Skip no-op: prevents Monaco onChange from flipping syncSource after programmatic updates
      if (code === get().code && !draft) return;
      // User typing — just store the code, don't update preview yet. The
      // emitted set stays: it describes the text the user is editing — unless
      // that is an OLDER pass's text than the store's (`meta.base`, the panel's
      // settle lag), whose scope is still in the ring. So does the spans pair,
      // which carries its own text (the highlight follows the typing through
      // Monaco's tracked ranges, never through this).
      // A text that IS a remembered one — Monaco's undo back to an older pass,
      // or to a kept text whose hold a graph edit just ended — reads under the
      // scope that text had, whatever it was typed over.
      const base = meta?.base;
      const ring = get().codeScopes;
      const scope = ring.find((sc) => sc.code === code)
        ?? (base === undefined || base === get().code ? undefined : ring.find((sc) => sc.code === base));
      set({
        code,
        ...(scope ? { codeEmitted: scope.emitted, codeNames: scope.names } : {}),
        // Any other `'code'` write REPLACES the panel's text (a bare-script
        // import), so a text kept from an earlier Apply goes with it.
        ...(draft ? { codeDraft: null } : {}),
      });
    } else {
      // Graph or initial sync — update preview immediately. `previewCode` is
      // the ONE divergence the two are allowed: while a node is PREVIEWED
      // (utils/nodePreview.ts) the sync engine hands the rerouted module
      // here, so the 3D view renders that node while the code panel keeps
      // the real graph — one write, one notification, no window in which a
      // subscriber sees the panel's text on the preview. `codeEmitted` rides
      // the same write for the same reason: an Apply reads the pair. So does
      // `codeNodeSpans`, the text and its node spans as one value.
      const emitted = meta?.emitted ?? null;
      const names = emitted ? meta?.names ?? null : null;
      // A text kept from an Apply that dropped code (utils/codeDraft.ts) stays
      // on the panel while this pass writes the text it is held against, and
      // ends — in this same write — the moment the graph's code is another.
      const held = get().codeDraft;
      const draft = draftAfterGraphWrite(held, code, meta?.sameGraph === true);
      // A BLOCKING error describes the text a failed Apply left in the panel,
      // and this write replaces that text: kept, the panel showed "Unexpected
      // token (10:39)" over generated code with no such line. Warnings stay —
      // they say what a SUCCESSFUL Apply did, and that Apply's own regeneration
      // lands here a moment later. While a text is kept the report describes
      // IT and stays whole. Same array when nothing goes (a scrub frame).
      const errors = get().codeErrors;
      const keptErrors = errorsAfterGraphWrite(errors, held, draft);
      // A hold that ends here leaves its text in Monaco until the panel
      // settles (CODE_SETTLE_MS), so its scope joins the ring like an older
      // pass's: a keystroke in that window is an edit of THAT text.
      const ended: CodeScope[] = held !== null && draft === null
        ? [{ code: held.code, emitted: held.emitted, names: held.names }]
        : [];
      set({
        code,
        codeErrors: keptErrors,
        previewCode: previewCode ?? code,
        syncSource: source,
        codeEmitted: emitted,
        codeNames: names,
        codeScopes: emitted && names
          ? [{ code, emitted, names }, ...ended, ...get().codeScopes].slice(0, CODE_SCOPE_RING)
          : [],
        codeNodeSpans: meta?.nodeSpans ? { code, spans: meta.nodeSpans } : null,
        ...(draft !== held ? { codeDraft: draft } : {}),
      });
    }
  },

  setCodeErrors: (errors) => set({ codeErrors: errors }),

  // The panel's text NOW, not `applied`: a keystroke that landed while the
  // parser chunk was loading is kept, and Apply sees it as unapplied.
  holdCodeDraft: (applied, emitted, names) =>
    set((state) => ({ codeDraft: { code: panelText(state), applied, graph: null, emitted, names } })),

  // NB deliberately NO evalLog here: projectImport also calls this on the
  // bare-script import path, which would conflate imports with user Applies —
  // the 'code-apply' event is logged at CodeEditor's two Apply gestures.
  // `codeSyncHistory` is written by EVERY request, so a no-history one can
  // never lend its answer to the next (an Apply records, as it always did);
  // `codeSyncImported` likewise (an Apply is never an import's); `codeSyncEpoch`
  // too, so the pass knows which document it was asked for.
  requestCodeSync: (opts) =>
    set({
      codeSyncRequested: true,
      codeSyncHistory: opts?.history !== false,
      codeSyncImported: opts?.imported === true,
      codeSyncEpoch: get().documentEpoch,
      previewCode: get().code,
    }),

  // (`totalCost` has no setter: the cost effect in useSyncEngine.ts and
  // `setSelectedHeadsetId` each write it inside their own setState.)
  importCostProfile: (parsed) => { get().importCostProfiles([parsed]); },

  importCostProfiles: (parsedList, opts) => {
    // Budget for a new profile = the currently-active device's budget, so the
    // bar's scale doesn't jump on import; the meaningful change is the repriced
    // table. (A file this app WROTE carries its own budget — profileFromParsed
    // prefers that.) Re-importing the same run replaces its entry (stable id).
    const { costProfiles, selectedHeadsetId } = get();
    // Resolved ONCE, from the pre-import state: resolving per entry would make
    // each profile in a bundle inherit the budget/cap of the one before it.
    const { maxPoints } = resolveDeviceBudget(selectedHeadsetId, costProfiles);
    const maxTextureDim = resolveDeviceTextureDim(selectedHeadsetId, costProfiles);
    let nextProfiles = costProfiles;
    let last: CostProfile | null = null;
    // Distinct rows, not entries: two entries claiming one id collapse, and a
    // caller that reports "imported N" must not count the same row twice.
    const landed = new Set<string>();
    for (const parsed of parsedList) {
      // `nextProfiles` (not the original list) is what a claimed id is checked
      // against, so two entries of one bundle claiming the same id collapse
      // the same way a re-import does instead of both landing.
      const profile = profileFromParsed(parsed, maxPoints, maxTextureDim, nextProfiles);
      nextProfiles = [...nextProfiles.filter((p) => p.id !== profile.id), profile];
      landed.add(profile.id);
      last = profile;
    }
    if (!last) return 0;
    persistCostProfiles(nextProfiles);
    // Persist selection + activate: set the list first so setSelectedHeadsetId
    // can resolve the new profile, then select it (applies costs + recompute).
    set({ costProfiles: nextProfiles });
    // Restoring a BACKUP must not reprice the open shader against whichever
    // entry the file happened to end with, so a bundle keeps the active
    // device — but still re-selects it, since one of the entries may BE that
    // device with new numbers and the applied table has to catch up.
    const keepCurrent = opts?.select === 'current' && isSelectableDeviceId(selectedHeadsetId, nextProfiles);
    get().setSelectedHeadsetId(keepCurrent ? selectedHeadsetId : last.id);
    return landed.size;
  },

  createCostProfile: (label) => {
    const { costProfiles, selectedHeadsetId } = get();
    const { maxPoints } = resolveDeviceBudget(selectedHeadsetId, costProfiles);
    const maxTextureDim = resolveDeviceTextureDim(selectedHeadsetId, costProfiles);
    const profile = createManualProfile(label, maxPoints, maxTextureDim);
    const nextProfiles = [...costProfiles.filter((p) => p.id !== profile.id), profile];
    persistCostProfiles(nextProfiles);
    set({ costProfiles: nextProfiles });
    get().setSelectedHeadsetId(profile.id);
    return profile;
  },

  deleteCostProfile: (id) => {
    const { costProfiles, selectedHeadsetId } = get();
    const nextProfiles = costProfiles.filter((p) => p.id !== id);
    persistCostProfiles(nextProfiles);
    set({ costProfiles: nextProfiles });
    // If the removed profile was active, fall back to the default headset — this
    // clears the override (base costs) and recomputes via setSelectedHeadsetId.
    if (selectedHeadsetId === id) get().setSelectedHeadsetId(VR_HEADSETS[0].id);
  },

  setSyncInProgress: (v) => set({ syncInProgress: v }),

  coalescingHistory: false,
  interactionDepth: 0,

  beginInteraction: () => {
    // One `gesture` event per bracket-OPENING (a gesture is one act, not one
    // per pointermove frame — the same coalescing rationale as history). No
    // `kind` payload: brackets are opened by value scrubs AND colour-picker
    // sessions alike, and this chokepoint cannot tell them apart.
    if (!get().coalescingHistory) evalLog('gesture');
    set((state) => {
      if (state.coalescingHistory) {
        // Nested gesture riding the open bracket — count it so a deferred
        // close from the outer gesture can't cut this one short.
        return { interactionDepth: state.interactionDepth + 1 };
      }
      // recordHistory, which does NOT honour `isUndoRedo`: a gesture is a fresh
      // mutation, and a stale flag would swallow its whole history
      // (docs/dev/graph-and-store.md, History).
      return {
        ...recordHistory(state),
        coalescingHistory: true,
        interactionDepth: 1,
        isUndoRedo: false,
      };
    });
  },

  endInteraction: () => {
    const state = get();
    if (!state.coalescingHistory) return;
    if (state.interactionDepth > 1) {
      set({ interactionDepth: state.interactionDepth - 1 });
      return;
    }
    set({ coalescingHistory: false, interactionDepth: 0 });
  },

  pushHistory: () =>
    set((state) => {
      // Return `state`, NOT `{}`: zustand skips the notify only on an identity
      // hit, and this runs on every pointermove of a bracketed scrub (one
      // snapshot per gesture) — pinned by historyPayloadSharing.test.ts.
      if (state.isUndoRedo || state.coalescingHistory) return state;
      return recordHistory(state);
    }),

  undo: () => {
    // Log only a REAL undo (Akers 2009 — undo events as problem indicators);
    // a no-op press on an empty history is not one.
    if (get().past.length > 0) evalLog('undo');
    set((state) => {
      const prev = state.past[state.past.length - 1];
      // `state`, not `{}` — an identity return is the only one zustand skips
      // without notifying every selector (see pushHistory).
      if (!prev) return state;
      const current = snapshotOf(state);
      return {
        // Payload strings ride back out by reference too — see
        // cloneNodesSharingPayloads; an undo used to cost a full copy of every
        // embedded image on top of the snapshot it takes first.
        nodes: cloneNodesSharingPayloads(prev.nodes),
        edges: structuredClone(prev.edges),
        drawings: prev.drawings, // by reference — immutable strokes
        shaderPalettes: prev.shaderPalettes, // by reference — replaced, never mutated
        past: state.past.slice(0, -1),
        future: [...state.future, current].slice(-MAX_HISTORY),
        syncSource: 'graph',
        isUndoRedo: true,
      };
    });
  },

  redo: () => {
    if (get().future.length > 0) evalLog('redo');
    set((state) => {
      const next = state.future[state.future.length - 1];
      // `state`, not `{}` — see pushHistory.
      if (!next) return state;
      const current = snapshotOf(state);
      return {
        // Payload strings by reference — see cloneNodesSharingPayloads.
        nodes: cloneNodesSharingPayloads(next.nodes),
        edges: structuredClone(next.edges),
        drawings: next.drawings, // by reference — immutable strokes
        shaderPalettes: next.shaderPalettes, // by reference — replaced, never mutated
        future: state.future.slice(0, -1),
        past: [...state.past, current].slice(-MAX_HISTORY),
        syncSource: 'graph',
        isUndoRedo: true,
      };
    });
  },

  openContextMenu: (x, y, type, nodeId, edgeId, pin) =>
    set({ contextMenu: { open: true, x, y, type, nodeId, edgeId, ...pin } }),

  closeContextMenu: () =>
    set({ contextMenu: { open: false, x: 0, y: 0, type: 'canvas' } }),

  setActiveOutput: (nodeId) => {
    const target = get().nodes.find((n) => n.id === nodeId);
    if (!target || !isSinkNode(target)) return;
    if ((target.data as Record<string, unknown>).activeOutput === true) return;
    get().pushHistory();
    evalLog('output-activate', { nodeType: target.data.registryType });
    set((state) => ({
      nodes: state.nodes.map((n) => {
        if (!isSinkNode(n)) return n;
        const d = n.data as Record<string, unknown>;
        if (n.id === nodeId) return { ...n, data: { ...d, activeOutput: true } } as AppNode;
        if (!('activeOutput' in d)) return n;
        const next = { ...d };
        delete next.activeOutput;
        return { ...n, data: next } as AppNode;
      }) as AppNode[],
    }));
  },
  setNodePreview: (target) => {
    // Value-equal targets are a no-op: the outside-press closer and a
    // Alt+click can both write in one gesture, and a second notification
    // for the same target would re-run the sync engine's preview pass for
    // nothing.
    const cur = get().nodePreview;
    if (cur === target) return;
    if (cur && target && cur.nodeId === target.nodeId && cur.handleId === target.handleId) return;
    set({ nodePreview: target });
  },

  startTutorial: (id) => {
    const { nodes, edges, drawings } = get();
    if (graphIsBlank(nodes, edges, drawings)) {
      beforeDocumentReplaced('lesson');
      set((state) => tutorialTakeover(state, id));
      evalLog('tutorial-start', { lesson: id });
      announceTutorialTakeover();
      return;
    }
    set({ tutorial: { id, phase: 'ask', step: 0, reached: 0, bindings: {} } });
  },
  confirmTutorial: () => {
    const t = get().tutorial;
    if (!t || t.phase !== 'ask') return;
    // The lesson takes over the canvas: the shader on it is backed up first.
    beforeDocumentReplaced('lesson');
    set((state) => tutorialTakeover(state, t.id));
    evalLog('tutorial-start', { lesson: t.id });
    announceTutorialTakeover();
  },
  tutorialGo: (step) => {
    const t = get().tutorial;
    if (!t || t.phase !== 'run' || t.step === step) return;
    set({ tutorial: { ...t, step, reached: Math.max(t.reached, step) } });
    evalLog('tutorial-step', { lesson: t.id, step });
  },
  tutorialBind: (role, nodeId) => {
    const t = get().tutorial;
    if (!t) return;
    if (nodeId === null ? !(role in t.bindings) : t.bindings[role] === nodeId) return;
    const bindings = { ...t.bindings };
    if (nodeId === null) delete bindings[role];
    else bindings[role] = nodeId;
    set({ tutorial: { ...t, bindings } });
  },
  endTutorial: (outcome, completed = false) => {
    const t = get().tutorial;
    if (!t) return;
    const done = get().tutorialsDone;
    const next = completed && !done.includes(t.id) ? [...done, t.id] : done;
    if (next !== done) saveString(TUTORIALS_DONE_KEY, JSON.stringify(next));
    set({ tutorial: null, tutorialsDone: next });
    // An 'ask' that was declined never took over, so it never started.
    if (t.phase === 'run') evalLog('tutorial-end', { lesson: t.id, step: t.step, outcome, completed });
    // NEW's own semantics, deliberately: the name resets, the dropped model
    // goes, `fs:graph-new` fires — the user asked for a new shader by name.
    if (outcome === 'new') get().newGraph();
  },

  enqueueCsvImport: (item) =>
    set((state) => ({ pendingCsvImports: [...state.pendingCsvImports, item] })),

  enqueueShaderImport: (item) =>
    set((state) => ({ pendingShaderImports: [...state.pendingShaderImports, item] })),

  dequeueShaderImport: (id) =>
    set((state) => ({ pendingShaderImports: state.pendingShaderImports.filter((p) => p.id !== id) })),

  resolveCsvImport: (action) => {
    const head = get().pendingCsvImports[0];
    if (!head) return;
    const dequeue = () =>
      set((state) => ({ pendingCsvImports: state.pendingCsvImports.slice(1) }));

    if (action === 'cancel') { dequeue(); return; }

    let parsed = head.parsed;
    if (action === 'transpose') {
      const tr = transposeCsv(head.parsed);
      if (!tr.ok) {
        // Can't transpose (would exceed the column cap) — surface it and skip
        // rather than placing an invalid node.
        const lang = get().language;
        window.alert(
          fillTemplate(t('Could not transpose {name}:\n{error}', lang), {
            name: `“${head.fileName}”`,
            error: fillTemplate(t(tr.errorKey, lang), tr.errorParams),
          }),
        );
        dequeue();
        return;
      }
      parsed = tr.data;
    }

    const cost = (complexityData.costs as Record<string, number>).dataNode ?? 2;
    // The wide-CSV half of the canvas file drop (NodeEditor logs the other).
    evalLog('asset-drop', { kind: 'file', id: 'dataNode' });
    get().addNode({
      id: generateId(),
      type: 'shader',
      position: head.position,
      data: makeDataNodeData(parsed, cost, head.fileName),
    } as AppNode);
    dequeue();
  },

  enqueueLimitNotice: (notice) =>
    set((state) => ({ pendingLimitNotices: [...state.pendingLimitNotices, notice] })),

  resolveLimitNotice: (action, ignoreFuture) => {
    const head = get().pendingLimitNotices[0];
    if (!head) return;
    if (ignoreFuture !== null && ignoreFuture !== get().ignoreImageLimits) {
      get().setIgnoreImageLimits(ignoreFuture);
    }
    set((state) => ({ pendingLimitNotices: state.pendingLimitNotices.slice(1) }));

    // A path with no File behind it (paste, duplicate, a saved group) carries
    // its own override; the checkbox above is already committed.
    if (action === 'proceed' && head.proceed) {
      head.proceed();
      return;
    }

    if (action !== 'proceed' || !head.file || !head.position) return;
    const { file, position, encoded } = head;
    // Same construction path as the canvas drop (makeImageNodeFromEncode), so
    // an "Add anyway" image is indistinguishable from a normal one — provenance
    // included. Dropping it here is what would leave every override-placed
    // image permanently un-revertible. The orientation, too, is the drop's
    // rule, decided as the node is placed: the glTF way over a glTF model's
    // own UVs (utils/pictureOrientation.ts).
    // The "Add anyway" half of the canvas image drop (NodeEditor logs the other).
    evalLog('asset-drop', { kind: 'file', id: 'imageNode' });
    const place = (
      enc: { dataUrl: string; width: number; height: number },
      origin?: ImageOriginInfo,
    ) =>
      get().addNode({
        id: generateId(),
        type: 'shader',
        position,
        // The size-aware price (nodeCost.imageNodeCost), as the canvas drop.
        data: makeImageNodeFromEncode(
          enc,
          imageNodeCost(getCost('imageNode'), enc.width, enc.height),
          file.name,
          origin,
          filePictureOrientation(get()),
        ),
      } as AppNode);

    if (encoded) {
      // Already encoded within the per-image budget (only the total cap hit).
      // The stash was written before the notice was raised, so its id is
      // carried here rather than re-derived.
      place(encoded, encoded.origin);
      // The drop's N5 lines, now that the image is really on the canvas —
      // merged into the note the rest of its batch posted (same drop).
      if (encoded.report) get().showImageDropReports(head.dropId, [encoded.report]);
      return;
    }
    // Re-run the import with the soft limits off (hard ceilings still apply).
    // Still honour the device cap as the dimension floor (see encodeImageFile).
    void encodeImageFile(
      file,
      true,
      resolveDeviceTextureDim(get().selectedHeadsetId, get().costProfiles),
      head.convert === false ? 'keep' : 'convert',
    ).then((res) => {
      if (!res.ok) {
        window.alert(
          t('Could not load {name} as an image.', get().language).replace('{name}', () => `“${file.name}”`),
        );
        return;
      }
      // Same rule as the drop path: a power-of-two snap that can't be stashed
      // is discarded rather than shipped irreversibly (resolveImageDrop).
      const { payload, origin } = resolveImageDrop(res, file.name, (p) =>
        stashImageOrigin(p, Date.now()),
      );
      place(payload, origin);
      // The budget lines only: "Add anyway" never showed the WebP line, and
      // this keeps that (convertNote null).
      get().showImageDropReports(head.dropId, [imageDropReport(res, payload, null)]);
    });
  },

  setIgnoreImageLimits: (v) => {
    saveFlag('fs:ignoreImageLimits', v);
    set({ ignoreImageLimits: v });
  },

  setTrackpadScroll: (v) => {
    saveFlag('fs:trackpadScroll', v);
    set({ trackpadScroll: v });
  },

  setAllowManyMaterials: (v) => {
    saveFlag(ALLOW_MANY_MATERIALS_KEY, v);
    set({ allowManyMaterials: v });
  },

  setNodeGenerator: (v) => {
    saveFlag(GENERATOR_FLAG_KEY, v === 'on');
    set({ nodeGenerator: v });
  },

  openGenerator: (request) => {
    const at = request?.at;
    set({
      generatorRequest: {
        prompt: typeof request?.prompt === 'string' ? request.prompt : '',
        ...(at && Number.isFinite(at.x) && Number.isFinite(at.y) ? { at: { x: at.x, y: at.y } } : {}),
        ...(request?.autostart === true ? { autostart: true } : {}),
        ...(typeof File !== 'undefined' && request?.picture instanceof File ? { picture: request.picture } : {}),
      },
    });
  },

  closeGenerator: () => set({ generatorRequest: null }),

  openBake: (selectedIds) => {
    const ids = selectedIds.filter((id) => typeof id === 'string');
    if (ids.length > 0) set({ bakeRequest: { selectedIds: ids } });
  },

  closeBake: () => set({ bakeRequest: null }),

  commitBake: (input) => {
    const s0 = get();
    const byId0 = new Map(s0.nodes.map((n) => [n.id, n]));
    if (input.sockets.length === 0 || input.sockets.some((s) => !byId0.has(s.socket.nodeId))) return null;

    /** The collapsed park pill beside the (first) Image, on the nearest free spot. */
    const movePillBeside = (groupId: string, imageId: string | undefined) => {
      const nodes = get().nodes;
      const byId = new Map(nodes.map((n) => [n.id, n]));
      const pill = byId.get(groupId);
      const img = imageId ? byId.get(imageId) : undefined;
      if (!pill || !img) return;
      const { w, h } = groupFrameSize(pill);
      const imgAbs = absoluteNodePosition(img, byId);
      const parent = pill.parentId ? byId.get(pill.parentId) : undefined;
      const parentAbs = parent ? absoluteNodePosition(parent, byId) : { x: 0, y: 0 };
      // Never the frames holding the pill: it would be pushed out of its own parent.
      const obstacles = bakeObstacles(nodes, new Set([groupId]), pill.parentId);
      // The Image has not been measured yet: its card, not the fallback box.
      obstacles.push({ x: imgAbs.x, y: imgAbs.y, w: BAKED_IMAGE_BOX.w, h: BAKED_IMAGE_BOX.h });
      const spot = freeFrameSpot({ x: imgAbs.x - w - BAKED_PILL_GAP, y: imgAbs.y, w, h }, obstacles);
      set({
        nodes: nodes.map((n) =>
          n.id === groupId ? ({ ...n, position: { x: spot.x - parentAbs.x, y: spot.y - parentAbs.y } } as AppNode) : n,
        ),
      });
    };

    const first = byId0.get(input.sockets[0].socket.nodeId);
    const label = typeof first?.data.label === 'string' && first.data.label ? first.data.label : 'nodes';
    const plan = planBakeCommit(
      s0.nodes,
      s0.edges,
      input.selectedIds,
      input.sockets,
      generateId,
      (t) => freshNodeCost(t) ?? 0,
      { label: `Baked ${label}`, color: randomGroupColor(s0.nodes) },
    );
    if (!plan) return null;

    get().pushHistory();
    set({ nodes: plan.nodes, edges: plan.edges, syncSource: 'graph', isUndoRedo: false });
    // The park frame is the ONE group this collapses (bakeCommit.ts says why).
    // Its own pushHistory is swallowed — this is one act, logged as `bake` —
    // without beginInteraction, which would also log a `gesture`.
    const park = plan.parkGroupId ? get().nodes.find((n) => n.id === plan.parkGroupId) : undefined;
    if (park && park.type === 'group' && !(park.data as GroupNodeData).collapsed) {
      const prevBracket = { coalescingHistory: get().coalescingHistory, interactionDepth: get().interactionDepth };
      set({ coalescingHistory: true, interactionDepth: Math.max(1, prevBracket.interactionDepth) });
      try {
        get().toggleGroupCollapsed(park.id);
        movePillBeside(park.id, plan.imageIds[0]);
      } finally {
        set(prevBracket);
      }
    }
    evalLog('bake', {
      layout: input.layout,
      size: input.size,
      sockets: input.sockets.length,
      parked: plan.parked,
    });
    return plan;
  },

  setGeneratorRouteReady: (v) => {
    if (get().generatorRouteReady !== v) set({ generatorRouteReady: v });
  },


  setOptionalCategory: (id, on) => {
    saveFlag(OPTIONAL_CATEGORY_KEYS[id], on);
    // A fresh object so every subscriber selecting the whole record re-runs;
    // consumers that only need one flag select `s.optionalCategories.<id>`.
    set((state) => ({ optionalCategories: { ...state.optionalCategories, [id]: on } }));
  },

  setHideImageDownscaleWarning: (v) => {
    saveFlag('fs:hideImageDownscaleWarning', v);
    set({ hideImageDownscaleWarning: v });
  },

  setImageConvertMode: (v) => {
    saveString('fs:imageConvert', v);
    set({ imageConvertMode: v });
  },

  setHideImageConvertNotice: (v) => {
    saveFlag('fs:hideImageConvertNotice', v);
    set({ hideImageConvertNotice: v });
  },

  showImportNote: (lines) => {
    if (lines.length === 0) return;
    set({ importNote: { id: generateId(), lines: lines.slice() } });
  },

  showImageDropReports: (dropId, reports) => {
    if (reports.length === 0) return;
    const cur = get().importNote;
    const merged =
      dropId !== undefined && cur?.dropId === dropId && cur.reports
        ? [...cur.reports, ...reports]
        : reports.slice();
    const lines = composeImportNoteLines(merged);
    if (lines.length === 0) return;
    set({
      importNote: {
        id: generateId(),
        lines,
        ...(dropId !== undefined ? { dropId, reports: merged } : {}),
      },
    });
  },

  dismissImportNote: (id) => {
    const cur = get().importNote;
    if (!cur || (id !== undefined && cur.id !== id)) return;
    set({ importNote: null });
  },

  setSplitRatio: (ratio) => {
    const clamped = Math.max(0.25, Math.min(0.75, ratio));
    saveString('fs:splitRatio', String(clamped));
    set({ splitRatio: clamped });
  },

  setRightSplitRatio: (ratio) => {
    // The 0.99 ceiling, not 0.75: the seam may ride DOWN to the code editor's
    // tab bar. The pixel-accurate ceiling lives in SplitPane (CROSS_MIN_PANE_PX)
    // — a ratio can't express "the tab bar's height" without knowing the pane
    // in px, so this stays the persistence-level safety net.
    const clamped = Math.max(RIGHT_SPLIT_MIN, Math.min(RIGHT_SPLIT_MAX, ratio));
    saveString(RIGHT_SPLIT_KEY, String(clamped));
    set({ rightSplitRatio: clamped });
  },

  setShaderName: (name) => {
    if (DOCUMENT_STORED) saveString('fs:shaderName', name);
    set({ shaderName: name });
  },

  setPreviewMesh: (mesh, opts) => {
    // Clear the inventory with the mesh, ALWAYS — including on the restore
    // path that passes { persist: false }. The list describes one model; the
    // fresh preview document re-reports for the new one, and until it does,
    // "nothing known yet" is the only honest answer. Keeping the previous
    // model's names would leave a picker offering meshes that are no longer
    // on screen, which is indistinguishable from the new model having them.
    // The splat facts describe one mesh too, and go with it on the same terms.
    set({ previewMesh: mesh, previewMeshInventory: null, previewSplatFacts: null });
    // Fire-and-forget: the cache is a convenience, so a quota/private-mode
    // failure must never make the drop itself fail. savePreviewMeshToCache
    // resolves on every error path rather than rejecting. Only a QUOTA failure
    // on the mesh still on screen is announced (the preview says it will not
    // come back after a reload) — the identity check drops a slow write a
    // later drop has superseded. Restores (`persist: false`) and clears (null)
    // never announce. Embedded, the mirror is not this page's to touch: every
    // `superwxr:open` clears the session mesh, and writing that through would
    // delete the model a full FastShaders tab at this origin had dropped.
    if (opts?.persist !== false && DOCUMENT_STORED) {
      void savePreviewMeshToCache(mesh).then((r) => {
        if (r === 'storage-full' && mesh && get().previewMesh === mesh) announceMeshCacheFull(mesh.id);
      });
    }
  },

  setPreviewMeshInventory: (inventory) => set({ previewMeshInventory: inventory }),

  setPreviewSplatFacts: (facts) => set({ previewSplatFacts: facts }),

  setExportIncludeMesh: (include) => set({ exportIncludeMesh: include }),

  setExportKtx2: (on) => set({ exportKtx2: on === true }),

  setExportAllNodes: (all) => set({ exportAllNodes: all === true }),

  setPreviewForceWebGL2: (force) => set({ previewForceWebGL2: force }),

  setPreviewShowsModel: (shows) => set({ previewShowsModel: shows }),

  // Written from an effect keyed on the three values, so it lands only when
  // one of them changed; the equality check keeps a re-report inert anyway.
  setPreviewShape: (shape) => {
    const cur = get().previewShape;
    if (
      cur === shape ||
      (cur && shape && cur.geometry === shape.geometry && cur.subdivision === shape.subdivision && cur.marchWindow === shape.marchWindow)
    ) return;
    set({ previewShape: shape });
  },

  setSelectedHeadsetId: (id) => {
    // Selecting a device may be a measured cost profile (its id), a built-in
    // headset or "Unlimited" (base prices, no budget display; refused while a
    // study session records) — apply the matching cost table (profile costs, else base) and
    // recompute the total + Output-node cost, bumping costVersion so badges
    // repaint. Ignore an id that resolves to NEITHER (e.g. a foreign `cp:` id
    // embedded in an imported project the user doesn't have) — persisting and
    // applying it would silently clobber the user's real device selection with a
    // dangling phantom. Keeping the current selection is the correct fallback.
    const { costProfiles, nodes, edges } = get();
    if (!isSelectableDeviceId(id, costProfiles)) return;
    saveString('fs:headsetId', id);
    setCostOverrides(deviceCostOverrides(id, costProfiles));
    // The budget the points are printed against moves with the device; the
    // costVersion bump below re-renders every reader (useDeviceBudget).
    setDeviceBudget(resolveDeviceBudget(id, costProfiles).maxPoints);
    const unwrapped = unwrapCollapsedGroupEdges(nodes, edges);
    // The seed is OMITTED on purpose, which means `costSeeds` — the same
    // resolver useSyncEngine's cost effect goes through. Passing a seed here
    // instead (the active sink, say) would freeze this site on one Output
    // while the meter's own pass widened to every contributing one, so a
    // headset change would silently reprice the shader lower than the graph
    // change that preceded it did.
    const total = computeReachableCost(nodes, unwrapped);
    // Every sink's own badge, the same rule useSyncEngine's cost effect
    // applies (a device change reprices without a graph change).
    const perSink = sinkCosts(nodes, unwrapped);
    const badgesStale = sinkBadgesStale(nodes, perSink);
    set((state) => ({
      selectedHeadsetId: id,
      costVersion: state.costVersion + 1,
      totalCost: total,
      ...(badgesStale ? { nodes: stampSinkCosts(state.nodes, perSink) } : {}),
    }));
  },

  // Normalized to a NULL PROTOTYPE on the way in, not merely seeded as one.
  // Node ids arrive verbatim from `.fastshader` files, and seven components
  // read `s.nodeVarNames[id]` straight into `varName ?? data.label`, where an
  // id spelling `constructor` on a plain object resolves to a FUNCTION that
  // `??` then keeps — a throw inside NodeTitle, which the autosave persists.
  // Today's one caller already builds a safe map; this is what makes that a
  // property of the STORE rather than of one call site.
  setNodeVarNames: (names) =>
    set({
      nodeVarNames:
        Object.getPrototypeOf(names) === null
          ? names
          : (Object.assign(Object.create(null), names) as Record<string, string>),
    }),

  // The three colour setters REFUSE anything that is not `#rrggbb` and keep the
  // current value — the picker is not their only caller: `projectImport` feeds
  // them verbatim from a shared `.js`'s project block. See loadHexColor for
  // what an unvalidated string does to every node header on the canvas.
  setCostColorLow: (hex) => {
    if (!HEX6.test(hex)) return;
    saveString('fs:costColorLow', hex);
    set({ costColorLow: hex });
  },

  setCostColorHigh: (hex) => {
    if (!HEX6.test(hex)) return;
    saveString('fs:costColorHigh', hex);
    set({ costColorHigh: hex });
  },

  setNodeEditorBgColor: (hex) => {
    if (!HEX6.test(hex)) return;
    // Remember the pick per theme: the picker edits the ACTIVE theme's canvas
    // only, so switching themes restores the other theme's backdrop.
    const isDark = get().codeEditorTheme === 'vs-dark';
    const key = isDark ? 'fs:nodeEditorBgColorDark' : 'fs:nodeEditorBgColor';
    saveString(key, hex);
    set(
      isDark
        ? { nodeEditorBgColor: hex, nodeEditorBgColorDark: hex }
        : { nodeEditorBgColor: hex, nodeEditorBgColorLight: hex },
    );
  },

  setCodeEditorTheme: (theme) => {
    saveString('fs:codeEditorTheme', theme);
    // Flip the app-wide chrome (tokens.css [data-theme="dark"]) and swap the
    // effective canvas backdrop to the newly-active theme's remembered color.
    applyThemeAttribute(theme);
    const state = get();
    const nodeEditorBgColor =
      theme === 'vs-dark' ? state.nodeEditorBgColorDark : state.nodeEditorBgColorLight;
    set({ codeEditorTheme: theme, nodeEditorBgColor });
  },

  setLanguage: (lang) => {
    const from = get().language;
    saveString('fs:lang', lang);
    applyLangAttribute(lang);
    set({ language: lang });
    // The ONE chokepoint for the toolbar's switch and every study dialog's
    // LangSwitch; a switch before Agree or after Submit (the thank-you screen)
    // logs nothing, since no session is running then.
    if (from !== lang) evalLog('lang-switch', { from, to: lang });
  },

  groupSelection: (nodeIds) => {
    if (nodeIds.length < 2) return null;
    const state = get();
    // Only group nodes that exist and are not already groups themselves.
    // Notes ARE groupable: a note is usually the label for the very cluster
    // being grouped, so leaving it behind stranded the annotation outside the
    // frame it describes. It has no shader semantics either way — graphToCode
    // ignores it exactly like it ignores the group container.
    const members = state.nodes.filter(
      (n) => nodeIds.includes(n.id) && n.type !== 'group',
    );
    if (members.length < 2) return null;

    // Members can already have a parentId (nested grouping is possible) — but if
    // every member shares the SAME parent, the new group should slide in under
    // that parent so the relative-position math stays correct. Otherwise we group
    // at root level and reset parents.
    const firstParent = members[0].parentId;
    const sameParent = members.every((n) => n.parentId === firstParent);
    const newParentId = sameParent ? firstParent : undefined;

    // Compute the bounding box in the coordinate space of the new parent.
    // React Flow node.position is relative to parentId; if we're moving members
    // out of their parent we'd need to translate, but `sameParent` short-circuits
    // that — positions stay valid as-is.
    // A member that is itself a GROUP may carry its size in any of the
    // places `groupFrameSize` knows about, and `measured` is the pill's box
    // while it is collapsed — so the frame is built around what is on screen.
    const getSize = (n: AppNode) =>
      n.type === 'group' && !(n.data as GroupNodeData).collapsed
        ? groupFrameSize(n)
        : measuredNodeSize(n);

    const TOP_PADDING = GROUP_PADDING + GROUP_BADGE_CLEARANCE;

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const m of members) {
      const { w, h } = getSize(m);
      minX = Math.min(minX, m.position.x);
      minY = Math.min(minY, m.position.y);
      maxX = Math.max(maxX, m.position.x + w);
      maxY = Math.max(maxY, m.position.y + h);
    }

    const groupX = minX - GROUP_PADDING;
    const groupY = minY - TOP_PADDING - GROUP_HEADER_H;
    const groupW = (maxX - minX) + GROUP_PADDING * 2;
    const groupH = (maxY - minY) + TOP_PADDING + GROUP_PADDING + GROUP_HEADER_H;

    const groupId = generateId();
    const groupNode: AppNode = {
      id: groupId,
      type: 'group',
      position: { x: groupX, y: groupY },
      // React Flow honors width/height directly on group nodes for the parent box.
      width: groupW,
      height: groupH,
      parentId: newParentId,
      // Members render after the group; selecting the group should still let
      // child clicks pass through, so we leave selectable on but draggable too.
      data: {
        registryType: 'group',
        // Numbered, so a canvas of frames is not a wall of things all called
        // "Group" — see nextGroupLabel. Renaming replaces it outright; the
        // number is only ever the DEFAULT name.
        label: nextGroupLabel(state.nodes),
        // From the dimmed twin of the colour-node palette, preferring a hue no
        // group on the canvas is already wearing — every group used to arrive
        // the same indigo, so a graph of frames read as one repeated colour
        // until each was opened and recoloured by hand. Only THIS path rolls a
        // colour: a saved group restores the one it was saved with, and a
        // built-in preset carries its own (see randomGroupColor).
        color: randomGroupColor(state.nodes),
        width: groupW,
        height: groupH,
      } as GroupNodeData,
    } as AppNode;

    get().pushHistory();

    // Re-parent members: their position becomes relative to the group origin.
    // Intentionally NOT setting `extent: 'parent'` — we want users to be able
    // to drag children out of the group, and onNodeDragStop reconciles
    // parentId based on the final drop position.
    const memberIds = new Set(members.map((m) => m.id));
    const newNodes: AppNode[] = state.nodes.map((n) => {
      if (!memberIds.has(n.id)) return n;
      return {
        ...n,
        parentId: groupId,
        position: {
          x: n.position.x - groupX,
          y: n.position.y - groupY,
        },
      } as AppNode;
    });

    // React Flow requires the parent to come BEFORE its children in the array.
    // Insert the group at the front, then keep the original order for everything else.
    const reordered: AppNode[] = [groupNode, ...newNodes];

    set({ nodes: reordered, syncSource: 'graph', isUndoRedo: false });
    return groupId;
  },

  organizeSelection: () => {
    const state = get();
    const byId = new Map(state.nodes.map((n) => [n.id, n]));
    const newAbs = organizeLayout(state.nodes, state.edges);
    if (!newAbs) return;
    // Absolute position of a (possibly group-nested) node.
    const absOf = (n: AppNode): { x: number; y: number } => {
      let x = n.position.x;
      let y = n.position.y;
      let pid = n.parentId;
      while (pid) {
        const p = byId.get(pid);
        if (!p) break;
        x += p.position.x;
        y += p.position.y;
        pid = p.parentId;
      }
      return { x, y };
    };

    // Frame (w/h) of a node, same source precedence NodeEditor uses for its
    // group-containment test: measured DOM box → explicit props → data dims.
    const frameSize = (n: AppNode, gw: number, gh: number): { w: number; h: number } => {
      const m = (n as { measured?: { width?: number; height?: number } }).measured;
      const sz = n as AppNode & { width?: number; height?: number };
      const d = n.data as { width?: number; height?: number };
      return { w: m?.width ?? sz.width ?? d.width ?? gw, h: m?.height ?? sz.height ?? d.height ?? gh };
    };

    get().pushHistory();
    set({
      nodes: state.nodes.map((n) => {
        const abs = newAbs.get(n.id);
        if (!abs) return n;
        // A repositioned member's parent group is always UNSELECTED (a selected
        // parent would make this node a non-unit, so it wouldn't be in newAbs),
        // hence its frame is unmoved. If the layout pushed the member's CENTRE
        // out of that frame, DETACH it — same guard the drag path applies via
        // reparentedNode. Leaving it parented-but-outside would hide it (no cue)
        // the moment the group is collapsed (its members are its descendants).
        if (n.parentId) {
          const parent = byId.get(n.parentId);
          const pAbs = parent ? absOf(parent) : { x: 0, y: 0 };
          if (parent?.type === 'group' && !(parent.data as { collapsed?: boolean }).collapsed) {
            const { w: gw, h: gh } = frameSize(parent, 200, 120);
            const { w: nw, h: nh } = frameSize(n, 120, 40);
            const cx = abs.x + nw / 2;
            const cy = abs.y + nh / 2;
            const inside = cx >= pAbs.x && cx <= pAbs.x + gw && cy >= pAbs.y && cy <= pAbs.y + gh;
            if (!inside) {
              const { parentId: _pid, ...rest } = n as AppNode & { parentId?: string };
              void _pid;
              return { ...rest, position: abs } as AppNode;
            }
          }
          // Still inside — keep membership, back to parent-relative coords.
          return { ...n, position: { x: abs.x - pAbs.x, y: abs.y - pAbs.y } } as AppNode;
        }
        return { ...n, position: abs } as AppNode;
      }),
      syncSource: 'graph',
      isUndoRedo: false,
    });
  },

  ungroup: (groupId) => {
    const state = get();
    const groupNode = state.nodes.find((n) => n.id === groupId);
    if (!groupNode || groupNode.type !== 'group') return;

    get().pushHistory();

    const groupX = groupNode.position.x;
    const groupY = groupNode.position.y;
    const grandParentId = groupNode.parentId;
    const groupData = groupNode.data as GroupNodeData;
    const wasCollapsed = !!groupData.collapsed;
    // A collapsed group also hid the members of the groups nested in it; the
    // ones no still-collapsed inner group hides come back on screen.
    const reveal = wasCollapsed ? groupDescendantIds(state.nodes, groupId) : new Set<string>();
    if (wasCollapsed) for (const id of hiddenByInnerCollapse(state.nodes, groupId)) reveal.delete(id);

    const newNodes: AppNode[] = state.nodes
      .filter((n) => n.id !== groupId)
      .map((n) => {
        if (n.parentId !== groupId) {
          if (!reveal.has(n.id)) return n;
          const { className: _c, ...shown } = n as AppNode & { className?: string };
          void _c;
          return shown as AppNode;
        }
        // Lift child back to grandparent's coordinate space.
        const { extent: _extent, parentId: _parentId, ...rest } = n as AppNode & { extent?: unknown; parentId?: string };
        void _extent; void _parentId;
        const lifted: AppNode = {
          ...rest,
          position: {
            x: n.position.x + groupX,
            y: n.position.y + groupY,
          },
        } as AppNode;
        if (grandParentId) {
          (lifted as { parentId?: string }).parentId = grandParentId;
        }
        // If the group was collapsed, members carry `fs-collapsed-member`;
        // drop it so they render normally after being lifted.
        if (wasCollapsed) {
          const { className: _c, ...liftedRest } = lifted as AppNode & { className?: string };
          void _c;
          return liftedRest as AppNode;
        }
        return lifted;
      });

    // Collapsed groups rewrite boundary edges to point at the group's
    // synthetic handles (__in_*, __out_*) and mark internal edges with
    // `fs-collapsed-edge` to hide them. Without restoring here, deleting
    // a collapsed group leaves behind stale boundary edges pointing at the
    // now-missing group (ghost edges) and internal edges that stay
    // `display: none` even though both endpoints still exist.
    let newEdges = state.edges;
    if (wasCollapsed) {
      newEdges = restoreCollapsedEdges(state.edges, state.nodes, groupNode);
    }

    set({ nodes: newNodes, edges: newEdges, syncSource: 'graph', isUndoRedo: false });
  },

  deleteGroup: (groupId) => {
    const state = get();
    const groupNode = state.nodes.find((n) => n.id === groupId);
    if (!groupNode || groupNode.type !== 'group') return;

    // Everything to remove: the group node + every descendant (handles nested
    // groups correctly by walking parentId transitively).
    const toRemove = new Set<string>([groupId]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const n of state.nodes) {
        if (!toRemove.has(n.id) && n.parentId && toRemove.has(n.parentId)) {
          toRemove.add(n.id);
          grew = true;
        }
      }
    }

    get().pushHistory();
    // Splice-delete edges across the removed run so signal stays wired when
    // the group sat mid-graph; then drop any edge still touching the removal set.
    const bridged = bridgeEdgesAcrossDeletedNodes(state.edges, toRemove);
    const edges = bridged.filter((e) => !toRemove.has(e.source) && !toRemove.has(e.target));
    const norm = normalizeChainOperands(
      state.nodes.filter((n) => !toRemove.has(n.id)),
      edges,
    );
    set({
      nodes: norm.nodes,
      edges: norm.edges,
      syncSource: 'graph',
      isUndoRedo: false,
    });
  },

  updateGroupData: (groupId, data) => {
    get().pushHistory();
    set((state) => ({
      nodes: state.nodes.map((n) =>
        n.id === groupId ? { ...n, data: { ...n.data, ...data } } : n,
      ) as AppNode[],
      syncSource: 'graph',
      isUndoRedo: false,
    }));
  },

  addNote: (position) => {
    const note = {
      id: generateId(),
      type: 'note',
      position,
      // React Flow honors width/height directly on the node; NodeResizer mutates them.
      width: NOTE_WIDTH,
      height: NOTE_HEIGHT,
      // Dragged only by the header bar so the body textarea stays editable.
      dragHandle: '.note-node__header',
      data: {
        registryType: 'note',
        heading: 'Note',
        text: '',
        color: NOTE_BODY_COLOR,
        headerColor: NOTE_HEADER_COLOR,
        scale: 1,
      } as NoteNodeData,
    } as AppNode;
    get().pushHistory();
    // Prepend so the note keeps a stable slot at the front of the array. Its
    // on-screen layer is driven by the note's CSS z-index (above the graph),
    // not array order. A note CAN become a group child (dragged into a frame,
    // or swept up by Ctrl+G), but never at birth — it is created parentless —
    // and both paths that adopt one re-sort it after its parent, so the
    // parent-before-child ordering invariant survives the prepend.
    set((state) => ({ nodes: [note, ...state.nodes], syncSource: 'graph', isUndoRedo: false }));
  },

  // No pushHistory here: notes are low-stakes annotations and inline typing
  // would otherwise flood the 50-entry history buffer on every keystroke.
  updateNoteData: (noteId, data) => {
    set((state) => ({
      nodes: state.nodes.map((n) =>
        n.id === noteId ? { ...n, data: { ...n.data, ...data } } : n,
      ) as AppNode[],
      syncSource: 'graph',
      isUndoRedo: false,
    }));
  },

  toggleGroupCollapsed: (groupId) => {
    const state = get();
    const groupNode = state.nodes.find((n) => n.id === groupId);
    if (!groupNode || groupNode.type !== 'group') return;

    const groupData = groupNode.data as GroupNodeData;
    const isCurrentlyCollapsed = !!groupData.collapsed;
    const willBeCollapsed = !isCurrentlyCollapsed;

    // Members are EVERY node inside this group, at any depth: a nested
    // group's own members are hidden by this collapse too, and a wire from
    // one of them to the outside must land on this pill
    // (`groupDescendantIds` — `parentId === groupId` left an added file's
    // inner groups' nodes standing outside the collapsed pill). The frame
    // FIT on expand still reads only the direct children (`directIds`): a
    // grandchild's position is relative to ITS frame, not this one.
    const memberIds = groupDescendantIds(state.nodes, groupId);
    const directIds = new Set(
      state.nodes.filter((n) => n.parentId === groupId).map((n) => n.id),
    );
    // Inside a nested group that is itself collapsed: stays hidden on expand.
    const stillHidden = hiddenByInnerCollapse(state.nodes, groupId);
    const nodeById = new Map(state.nodes.map((n) => [n.id, n]));

    /** The registry port behind a handle, or undefined (no node, def or port). */
    const portDef = (
      nodeId: string,
      handleId: string | null | undefined,
      side: 'input' | 'output',
    ) => {
      const n = nodeById.get(nodeId);
      const def = n && NODE_REGISTRY.get(n.data.registryType);
      const ports = side === 'input' ? def?.inputs : def?.outputs;
      return ports?.find((p) => p.id === (handleId ?? (side === 'output' ? 'out' : 'in')));
    };

    /** A boundary socket's TYPE: the port's declared type — and for a wire
     *  out of or into a Branch/Portal, which has no registry port, the type of
     *  what it CARRIES (its resolved feeder's output port), else `any`. */
    let groupView: AppEdge[] | null = null;
    const carriedType = (
      nodeId: string,
      handleId: string | null | undefined,
      side: 'input' | 'output',
    ): TSLDataType => {
      const n = nodeById.get(nodeId);
      if (!isPassThroughNode(n)) return portDef(nodeId, handleId, side)?.dataType ?? 'any';
      groupView ??= unwrapGroupsOnly(state.nodes, state.edges);
      const fed = passThroughSource(state.nodes, groupView, nodeId);
      return (fed && portDef(fed.source, fed.sourceHandle, 'output')?.dataType) || 'any';
    };

    /** Look up a node's display label, used to name boundary sockets. */
    const nodeLabel = (nodeId: string): string | undefined => {
      const n = nodeById.get(nodeId);
      if (!n) return undefined;
      const data = n.data as { label?: string; registryType?: string };
      // Property nodes are named by the user — show that instead of the
      // generic label. Values go through getNodeValues (the convention —
      // never cast node.data for values).
      if (data.registryType === 'property_float') {
        const name = getNodeValues(n).name;
        if (name) return String(name);
      }
      return data.label || undefined;
    };

    /** An exit socket's name: its source's label — and for a BRANCH, which
     *  has none (`data` is `{}`), the label of what it carries, through the
     *  resolver (utils/passThrough.ts), else "Branch" while it is unfed. */
    const exitLabel = (nodeId: string): string | undefined => {
      if (!isKnot(nodeById.get(nodeId))) return nodeLabel(nodeId);
      const fed = passThroughSource(state.nodes, unwrapGroupsOnly(state.nodes, state.edges), nodeId);
      return (fed && nodeLabel(fed.source)) || 'Branch';
    };

    /** Sum of GPU costs of every member node, snapshotted onto the collapsed
     *  group as `data.cost` at every collapse. Nothing DRAWS it any more: the
     *  pill's badge re-sums the same members LIVE (GroupNode.tsx
     *  `groupMemberCost`, 2026-10-23), so a device change or an edit reprices
     *  it; the snapshot rides saved files and is the layout spine's tie-break
     *  weight for a collapsed unit. Like the badge it is DELIBERATELY not the
     *  budget: `computeReachableCost` walks the members themselves (via
     *  `unwrapCollapsedGroupEdges`), so this number may include members the
     *  Output never reaches. Uses nodeCostPoints so variadic arithmetic
     *  members are priced at their operand-scaled cost. */
    let groupCostSum = 0;
    for (const m of state.nodes) {
      if (!memberIds.has(m.id)) continue;
      groupCostSum += nodeCostPoints(m, state.edges);
    }

    // Compact pill size when collapsed; restore to remembered expanded size
    // otherwise. Read through `groupFrameSize`, NOT `node.width ?? data.width`:
    // a built-in preset or texture group carries its size in `style` alone
    // (see that function), and reading past it recorded 200x120 as the
    // "expanded" size for every one of them.
    const { w: currentWidth, h: currentHeight } = groupFrameSize(groupNode);

    get().pushHistory();

    if (willBeCollapsed) {
      // === Collapse ===
      // Walk every edge and bucket: internal (both endpoints inside), input
      // boundary (target is inside), output boundary (source is inside).
      const collapsedInputs: BoundarySocket[] = [];
      const collapsedOutputs: BoundarySocket[] = [];
      // Dedupe so multiple edges off the same internal source share one output socket.
      const outputSocketByPin = new Map<string, BoundarySocket>();
      // Inputs are inherently single (single-input enforcement) but key for safety.
      const inputSocketByPin = new Map<string, BoundarySocket>();

      const updatedEdges: AppEdge[] = state.edges.map((e) => {
        const srcInside = memberIds.has(e.source);
        const tgtInside = memberIds.has(e.target);

        if (srcInside && tgtInside) {
          // Internal edge — hide visually via CSS className (`display: none`)
          // instead of `hidden: true`. The latter would unmount the edge from
          // React Flow's render tree; the className approach keeps it in place
          // so the live evaluation walker still sees it.
          return { ...e, className: 'fs-collapsed-edge' };
        }

        if (srcInside && !tgtInside) {
          // Output boundary: source pin sits inside, target lives outside.
          // Socket name = the internal child producing the value (the source).
          const pinKey = `${e.source}\0${e.sourceHandle ?? 'out'}`;
          let socket = outputSocketByPin.get(pinKey);
          if (!socket) {
            socket = {
              socketId: `__out_${e.source}_${e.sourceHandle ?? 'out'}`,
              originalNodeId: e.source,
              originalHandleId: e.sourceHandle ?? 'out',
              dataType: carriedType(e.source, e.sourceHandle, 'output'),
              name: exitLabel(e.source),
            };
            outputSocketByPin.set(pinKey, socket);
            collapsedOutputs.push(socket);
          }
          return {
            ...e,
            // Re-issue the edge id so React Flow remounts the SVG path with
            // the new endpoint coordinates.
            id: generateEdgeId(groupId, socket.socketId, e.target, e.targetHandle ?? 'in'),
            source: groupId,
            sourceHandle: socket.socketId,
            className: undefined,
          };
        }

        if (!srcInside && tgtInside) {
          // Input boundary: target pin sits inside, source lives outside.
          // Socket name = the input port label of the internal child the edge
          // terminates at, so users see what value they're feeding (e.g.
          // "Position", "Scale") rather than the upstream feeder's label.
          const pinKey = `${e.target}\0${e.targetHandle ?? 'in'}`;
          let socket = inputSocketByPin.get(pinKey);
          if (!socket) {
            const port = portDef(e.target, e.targetHandle, 'input');
            socket = {
              socketId: `__in_${e.target}_${e.targetHandle ?? 'in'}`,
              originalNodeId: e.target,
              originalHandleId: e.targetHandle ?? 'in',
              dataType: carriedType(e.target, e.targetHandle, 'input'),
              name: port?.label ?? e.targetHandle ?? undefined,
            };
            inputSocketByPin.set(pinKey, socket);
            collapsedInputs.push(socket);
          }
          return {
            ...e,
            id: generateEdgeId(e.source, e.sourceHandle ?? 'out', groupId, socket.socketId),
            target: groupId,
            targetHandle: socket.socketId,
            className: undefined,
          };
        }

        return e;
      });

      // Pill size scales with the number of sockets so they all fit.
      // Width is intentionally compact — labels live next to the handles, not
      // inside a wide body, so the pill stays small horizontally.
      // SOCKET_TOP_PAD here mirrors the value in GroupNode.tsx — keep them in
      // sync so handle dots stay below the colored header strip.
      const COLLAPSED_W = 130;
      const SOCKET_H = 18;
      const HEADER_H = 28;
      const SOCKET_TOP_PAD = 8;
      const socketCount = Math.max(collapsedInputs.length, collapsedOutputs.length);
      const collapsedH = HEADER_H + SOCKET_TOP_PAD + Math.max(1, socketCount) * SOCKET_H + 6;

      // Two-phase commit: React Flow only measures a handle's bounding rect
      // after the Handle component mounts + ResizeObserver fires, so the
      // synthetic sockets minted above aren't yet in `nodeLookup.handleBounds`
      // when EdgeWrapper renders this turn. If we rewired the boundary edges
      // in the same `set()`, React Flow's `getEdgePosition` would log
      // "Couldn't create edge for target handle id: __in_..." for every
      // boundary edge before `updateNodeInternals` corrects things on the next
      // render. We avoid the warning by deferring the rewire one frame:
      //   1. commit the node updates (handles render → ResizeObserver fires)
      //      and mark each boundary edge `hidden: true` so React Flow doesn't
      //      try to draw it against unmeasured handles
      //   2. on the next rAF, swap in `updatedEdges` (now safe to look up)
      set((s) => ({
        nodes: s.nodes.map((n) => {
          if (n.id === groupId) {
            const data = { ...(n.data as GroupNodeData) } as GroupNodeData;
            data.collapsed = true;
            data.expandedWidth = currentWidth;
            data.expandedHeight = currentHeight;
            data.width = COLLAPSED_W;
            data.height = collapsedH;
            data.collapsedInputs = collapsedInputs;
            data.collapsedOutputs = collapsedOutputs;
            // Sum of GPU cost across all members, as a snapshot (see
            // groupCostSum) — the badge above the pill prices them live.
            data.cost = groupCostSum;
            return {
              ...n,
              // The toggle anchors at the TOP-RIGHT corner: the pill appears
              // where the frame's top-right was (React Flow positions are
              // top-left, so x shifts by the width delta; y stays). The expand
              // branch shifts back by the inverse delta, so a collapse/expand
              // round-trip restores the exact position — and with it every
              // hidden member's absolute spot. The delta is a width
              // difference, so it's parent-invariant for nested groups.
              position: { x: n.position.x + (currentWidth - COLLAPSED_W), y: n.position.y },
              width: COLLAPSED_W,
              height: collapsedH,
              // Keep `measured` in sync with the new size. React Flow's
              // ResizeObserver will eventually re-measure and overwrite this,
              // but our unparent-on-drag logic reads `measured.width` first and
              // would otherwise see the pre-toggle dimensions until that tick.
              measured: { width: COLLAPSED_W, height: collapsedH },
              data,
            } as AppNode;
          }
          if (memberIds.has(n.id)) {
            // Strip extent: parent so the shrunk parent box doesn't clamp child positions.
            const { extent: _extent, ...rest } = n as AppNode & { extent?: unknown };
            void _extent;
            // Use a className instead of `hidden: true` so the React component
            // stays mounted — that keeps preview rAF loops running while the
            // group is collapsed (animated noise/math/clock previews don't pause).
            return { ...rest, className: COLLAPSED_MEMBER_CLASS } as AppNode;
          }
          return n;
        }),
        edges: s.edges.map((e) => {
          const srcInside = memberIds.has(e.source);
          const tgtInside = memberIds.has(e.target);
          if (srcInside && tgtInside) {
            // Internal edge — same final state as `updatedEdges` so phase 2 is a no-op for it.
            return { ...e, className: 'fs-collapsed-edge' };
          }
          if (srcInside !== tgtInside) {
            // Boundary edge: hide it for this one frame so React Flow doesn't
            // try to position it against the not-yet-measured synthetic handle.
            return { ...e, hidden: true };
          }
          return e;
        }),
        syncSource: 'graph',
        isUndoRedo: false,
      }));

      // Phase 2 — rewire the boundary edges to the synthetic sockets. Handles
      // have mounted and been measured by the time this rAF callback runs, so
      // the lookups in `getEdgePosition` succeed and no devWarn fires.
      requestAnimationFrame(() => {
        set((s) => {
          // If the user already expanded the group (or undid the collapse)
          // during the one-frame gap, abort — phase 2 would otherwise
          // overwrite the now-restored edges with stale rewired ones.
          const group = s.nodes.find((n) => n.id === groupId);
          if (!group || group.type !== 'group' || !(group.data as GroupNodeData).collapsed) {
            return s; // identity return: no merge, no notify (see pushHistory)
          }
          return { edges: updatedEdges, syncSource: 'graph', isUndoRedo: false };
        });
      });
      return;
    }

    // === Expand ===
    // Restore boundary edges to their original child endpoints, unhide internal
    // edges, unhide member nodes, and clear the synthetic socket lists on the group.
    const restoredEdges = restoreCollapsedEdges(state.edges, state.nodes, groupNode);

    /**
     * The frame the members need, in the group's own coordinate space.
     *
     * `currentWidth` here is the PILL's width, so falling back to it — which is
     * what `data.expandedWidth ?? currentWidth` did — expands the group to
     * 130x78 and leaves every member outside a frame the size of a button.
     * That reads as the expand silently failing, and it is unrecoverable by any
     * visible control: the corner grip only appears on an expanded frame and
     * React Flow's resizer refuses to shrink a parent below its children, so
     * the user cannot drag their way back to a sane size either.
     *
     * A remembered size is still preferred whenever there is one — this is the
     * floor for when there is not, so the frame always comes back AROUND its
     * contents. Member positions are parent-relative, hence the bare max.
     */
    const memberFit = (): {
      /** Exact, or null when any member's box is not yet known. */
      contain: { w: number; h: number } | null;
      /** Always available — estimates where a box is missing. */
      padded: { w: number; h: number };
    } => {
      let w = 0;
      let h = 0;
      let exact = true;
      for (const m of state.nodes) {
        if (!directIds.has(m.id)) continue;
        const box = m as AppNode & {
          measured?: { width?: number; height?: number }; width?: number; height?: number;
        };
        const mw = box.measured?.width ?? box.width;
        const mh = box.measured?.height ?? box.height;
        // React Flow has not measured this node yet — right after a load, or in
        // a test env with no DOM. The estimates below are fine for BUILDING
        // a frame (there is nothing better) but must never become a FLOOR under
        // a size the user really chose: they overestimate a small node badly
        // enough to grow a correct frame on every expand.
        if (mw === undefined || mh === undefined) exact = false;
        w = Math.max(w, m.position.x + (mw ?? EST_NODE_W));
        h = Math.max(h, m.position.y + (mh ?? EST_NODE_H));
      }
      return {
        contain: exact ? { w, h } : null,
        padded: {
          w: Math.max(w + GROUP_PADDING, MIN_GROUP_W),
          h: Math.max(h + GROUP_PADDING, MIN_GROUP_H),
        },
      };
    };

    /** A remembered dimension is usable only if it is a real number no smaller
     *  than what the resize grip itself can produce — anything else is a
     *  half-written or lost value, not a size the user ever chose. */
    const remembered = (v: unknown, min: number): number | null =>
      typeof v === 'number' && Number.isFinite(v) && v >= min ? v : null;

    /**
     * Repair a group COLLAPSED by the pre-fix build, whose remembered size is
     * the `?? 200` fallback rather than anything it ever was.
     *
     * The signature is exact, not a guess. `style` is written by exactly one
     * thing — `codeGroupBuilder`, at build time, as the authored frame — and
     * neither the collapse nor the resizer ever touches it. So a group that
     * still carries a `style` size collapsed with NO top-level `width` and NO
     * `data.width` to read, which means the old code necessarily recorded
     * 200x120: that pair beside a `style` size cannot arise any other way.
     * (Resize first and the collapse read the real `width` instead, giving a
     * different pair — which is why the PAIR is checked, not just the presence
     * of `style`.)
     *
     * One-shot: the expand below writes the canonical fields and drops `style`
     * with them, so nothing can repair twice.
     */
    const styleSize = (() => {
      const st = (groupNode as AppNode & { style?: { width?: unknown; height?: unknown } }).style;
      const w = typeof st?.width === 'number' && Number.isFinite(st.width) ? st.width : null;
      const h = typeof st?.height === 'number' && Number.isFinite(st.height) ? st.height : null;
      return w !== null && h !== null ? { w, h } : null;
    })();
    const damagedByStyleOnlySizing =
      styleSize !== null
      && (groupData as { expandedWidth?: unknown }).expandedWidth === 200
      && (groupData as { expandedHeight?: unknown }).expandedHeight === 120;

    set((s) => ({
      nodes: s.nodes.map((n) => {
        if (n.id === groupId) {
          const data = { ...(n.data as GroupNodeData) } as GroupNodeData;
          data.collapsed = false;
          // A remembered size wins, but never below "the frame contains its
          // members". The floor is DELIBERATELY unpadded: React Flow's resizer
          // already refuses to shrink a parent below its children and
          // `reparentedNode` detaches anything dropped outside, so a member
          // flush against the edge is a real, reachable layout — a padded floor
          // would grow every tight frame by 24px on each expand. With NO
          // remembered size the padded fit is used instead, because that is
          // building a frame rather than checking one.
          //
          // This is also what rescues a group already damaged by the bug below:
          // the stale `expandedWidth: 200` is still trusted as a number, but a
          // 200px frame that cannot hold a 300px graph loses to the floor.
          const { contain, padded } = memberFit();
          const rw = damagedByStyleOnlySizing
            ? styleSize!.w
            : remembered(data.expandedWidth, MIN_GROUP_W);
          const rh = damagedByStyleOnlySizing
            ? styleSize!.h
            : remembered(data.expandedHeight, MIN_GROUP_H);
          data.width = rw === null ? padded.w : Math.max(rw, contain?.w ?? 0);
          data.height = rh === null ? padded.h : Math.max(rh, contain?.h ?? 0);
          delete data.collapsedInputs;
          delete data.collapsedOutputs;
          // Drop the collapse's cost snapshot — only a collapsed pill carries one.
          delete data.cost;
          return {
            ...n,
            // Top-right anchor, inverse of the collapse shift: the frame grows
            // LEFTWARD from wherever the pill's top-right sits now (following
            // any pill drags), and an untouched pill restores the pre-collapse
            // position exactly. `currentWidth` here is the pill's width.
            position: { x: n.position.x + (currentWidth - data.width), y: n.position.y },
            width: data.width,
            height: data.height,
            // See collapse branch: force `measured` to match so the unparent-
            // on-drag hit-test uses the expanded frame immediately, without
            // waiting for the ResizeObserver tick that would otherwise leave
            // it reporting the pill footprint.
            measured: { width: data.width, height: data.height },
            // The pre-canonical `style` size is dropped here, so a group is
            // migrated to ONE shape the first time it is expanded. React Flow
            // reads `node.width ?? node.style?.width`, so leaving it would be
            // inert — but it is exactly the second source of truth that caused
            // this bug, and keeping it would let the repair above fire again on
            // a frame the user has since resized.
            style: undefined,
            data,
          } as AppNode;
        }
        if (memberIds.has(n.id) && !stillHidden.has(n.id)) {
          // Strip the hide-class. We don't re-attach `extent: 'parent'` —
          // letting members be dragged outside is what enables drag-out-to-detach.
          // A member of a nested group that is still collapsed keeps it.
          const { className: _c, ...rest } = n as AppNode & { className?: string };
          void _c;
          return rest as AppNode;
        }
        return n;
      }),
      edges: restoredEdges,
      syncSource: 'graph',
      isUndoRedo: false,
    }));
  },

  saveGroupToLibrary: (groupId, opts) => {
    const state = get();
    const groupNode = state.nodes.find((n) => n.id === groupId);
    if (!groupNode || groupNode.type !== 'group') return;

    // Snapshot the group itself + every direct child + every edge whose source
    // and target both live inside the group. Edges that cross the group
    // boundary are intentionally dropped — they reference nodes that won't
    // exist when the snippet is later dropped onto a different graph.
    const members = state.nodes.filter((n) => n.parentId === groupId);
    const memberIds = new Set([groupId, ...members.map((m) => m.id)]);
    const internalEdges = state.edges.filter(
      (e) => memberIds.has(e.source) && memberIds.has(e.target),
    );

    const groupData = groupNode.data as GroupNodeData;
    const snapshot = [groupNode, ...members];
    // Counted against the LIBRARY's own total (MAX_LIBRARY_IMAGE_CHARS), not
    // the project's: fs:savedGroups is a separate localStorage document that
    // re-materialises every payload on each write. It stores each payload
    // ONCE (utils/imagePayloadRefs.ts), so it counts DISTINCT payloads
    // (LIBRARY_IMAGE_BUDGET_COUNT): a group whose images the library already
    // holds adds nothing. Nothing is written on a refusal; the override
    // re-snapshots the LIVE group.
    if (
      !opts?.overBudgetOk &&
      exceedsImageBudget(
        state.savedGroups.flatMap((g) => g.nodes),
        snapshot,
        state.ignoreImageLimits,
        MAX_LIBRARY_IMAGE_CHARS,
        LIBRARY_IMAGE_BUDGET_COUNT,
      )
    ) {
      get().enqueueLimitNotice({
        id: generateId(),
        kind: 'image-library-cap',
        fileName: groupData.label || 'Group',
        proceed: () => get().saveGroupToLibrary(groupId, { overBudgetOk: true }),
      });
      return;
    }
    const saved: SavedGroup = {
      id: generateId(),
      name: groupData.label || 'Group',
      color: groupData.color || '#6366f1',
      // Deep clone so later edits to the live graph don't mutate the saved
      // copy — payload strings by reference (they are immutable, and every
      // edit path replaces `values` wholesale).
      nodes: cloneNodesSharingPayloads(snapshot),
      edges: structuredClone(internalEdges),
    };

    const next = [...state.savedGroups, saved];
    persistSavedGroups(next);
    set({ savedGroups: next });
  },

  deleteSavedGroup: (savedId) => {
    const next = get().savedGroups.filter((g) => g.id !== savedId);
    persistSavedGroups(next);
    set({ savedGroups: next });
  },

  // Both libraries share ONE placement path (placeLibraryGroup) and load ON
  // DEMAND: building either runs `codeToGraph`, so a static import would pin
  // the Babel chunk into every page's boot (engine/unknownExpression.ts).
  instantiateBuiltinTexture: (textureId, position, anchor, wire) =>
    import('@/registry/builtinTextures')
      .then(({ getBuiltinTextures }) =>
        placeLibraryGroup(getBuiltinTextures().find((t) => t.id === textureId), position, anchor, wire),
      )
      .catch(() => {
        console.warn('[fs] the built-in texture library failed to load');
        return null;
      }),

  instantiateBuiltinPreset: (presetId, position, anchor, wire) =>
    import('@/registry/builtinPresets')
      .then(({ getBuiltinPresets }) =>
        placeLibraryGroup(getBuiltinPresets().find((p) => p.id === presetId), position, anchor, wire),
      )
      .catch(() => {
        console.warn('[fs] the built-in preset library failed to load');
        return null;
      }),

  instantiateSavedGroup: (savedId, position, opts) => {
    const state = get();
    const saved = state.savedGroups.find((g) => g.id === savedId);
    if (!saved || saved.nodes.length === 0) return;
    // The project image budget, counted on every path that ADDS a payload.
    // Checked before the clone and the history push, so a refusal leaves no
    // undo entry; the override re-reads the group by id, so a group deleted
    // while the notice was open places nothing.
    if (!opts?.overBudgetOk && exceedsImageBudget(state.nodes, saved.nodes, state.ignoreImageLimits)) {
      get().enqueueLimitNotice({
        id: generateId(),
        kind: 'image-total-cap',
        fileName: saved.name,
        proceed: () => get().instantiateSavedGroup(savedId, position, { ...opts, overBudgetOk: true }),
      });
      return;
    }
    const { group, members, edges } = cloneGroupSnapshot(saved, position, opts?.anchor, state.nodes);
    get().pushHistory();
    // Re-run the target repairs against the COMBINED list, not just the
    // group's own nodes: a group may contain an Output (groupSelection filters
    // only groups and notes), and its mesh claims are only checkable against
    // the graph it lands in — `loadSavedGroups` validates each group in
    // isolation. Then SPLIT, over that same combined list so the sibling ids
    // it mints avoid every id ALREADY on the canvas.
    //
    // The Output is no longer a singleton: `foldExtraOutputs` used to collapse
    // an arriving TARGETED copy into the live one as a material, and that shape
    // is exactly what the split undoes — an arriving targeted Output is now an
    // ordinary sibling that contributes its own `parts` entry, and an arriving
    // UNTARGETED one an ordinary parked Output, as it already was.
    //
    // The group frame FIRST (React Flow wants a parent before its children),
    // then the live graph, so its active sink keeps the flag and an arriving
    // Output lands as an ordinary INACTIVE one (`normalizeActiveOutput` keeps
    // the first `true`; the group's copies were cleared at load anyway).
    //
    // The caps cannot delete a LIVE node here: `sanitizeOutputMaterials` caps
    // PER NODE (named and index sections within one Output), never across the
    // list, and the split only ever ADDS nodes. The cross-node caps live in the
    // emission PLANS, where an entry past the cap is left out of the module
    // rather than removed from the graph.
    const split = unfoldOutputMaterials(
      sanitizeOutputMaterials([group, ...state.nodes, ...members] as AppNode[]),
      [...state.edges, ...edges] as AppEdge[],
    );
    const nodes = normalizeActiveOutput(split.nodes);
    set({
      nodes,
      // The group was sanitized (and reported) at load, so no notice here; the
      // prune still runs over the COMBINED list, the one place a group's
      // section count meets the graph it lands in.
      edges: pruneOrphanMaterialEdges(nodes, split.edges).edges,
      syncSource: 'graph',
      isUndoRedo: false,
    });
  },
}));

// Stamp <html lang> at module init. index.html's pre-paint guard sets it too
// (so the FIRST frame is right), but that inline script is absent from
// node-editor.html and node-designer.html, and `applyLangAttribute` used to have
// exactly ONE call site — inside `setLanguage` — so on those pages the attribute
// simply never matched the UI until the user toggled the language. Two source
// comments claimed the store re-applied it on init; now it does.
applyLangAttribute(useAppStore.getState().language);

// Auto-save graph to localStorage on changes
let saveTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Test hook: with `isolate: false` the vitest worker shares this module, so a
 * store-mutating suite's pending 300ms save could fire mid-way through the
 * NEXT file. Suites that arm it call this in cleanup. No production callers.
 */
export function cancelPendingGraphSave(): void {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
}

/**
 * Desktop close/quit flush (store/desktopAutosaveBoot.ts) and the study's clean
 * slate (eval/EvalGate.tsx): run a pending 300 ms autosave NOW, with the current
 * state. A no-op when none is pending.
 */
export function flushPendingGraphSave(): void {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  const s = useAppStore.getState();
  saveGraph(s.nodes, s.edges, s.drawings, s.shaderPalettes);
}
useAppStore.subscribe(
  (state, prev) => {
    if (
      state.nodes !== prev.nodes ||
      state.edges !== prev.edges ||
      state.drawings !== prev.drawings ||
      state.shaderPalettes !== prev.shaderPalettes
    ) {
      // A bare selection click / Escape replaces the arrays without changing
      // anything the payload stores — don't arm a full-graph JSON.stringify
      // (multi-MB once images are embedded) for it. Positions, values,
      // edge data and topology all fail this predicate and still save.
      if (
        state.drawings === prev.drawings &&
        state.shaderPalettes === prev.shaderPalettes &&
        selectionOnlyGraphChange(prev.nodes, state.nodes, prev.edges, state.edges)
      ) {
        return;
      }
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(
        () => saveGraph(state.nodes, state.edges, state.drawings, state.shaderPalettes),
        300,
      );
    }
  },
);
