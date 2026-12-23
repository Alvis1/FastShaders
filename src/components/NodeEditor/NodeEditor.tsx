import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  ReactFlow,
  Background,
  Panel,
  reconnectEdge,
  useReactFlow,
  useStore,
  useStoreApi,
  type ReactFlowState,
  type OnConnect,
  type Connection,
  type Edge,
  type FinalConnectionState,
  type InternalNode,
  BackgroundVariant,
  SelectionMode,
} from '@xyflow/react';
import { useShallow } from 'zustand/react/shallow';
import {
  useAppStore,
  resolveDeviceTextureDim,
  resolveDeviceBudget,
  cloneNodeSharingPayloads,
  cloneNodesSharingPayloads,
} from '@/store/useAppStore';
import type { ContextMenuType, GroupDropAnchor } from '@/store/useAppStore';
import {
  isDoubleActivation,
  togglePeek,
  PEEK_EXEMPT_SELECTOR,
  PEEK_EXEMPT_NODE_TYPES,
  type Activation,
} from './labelPeek';
import { useLongPress } from '@/hooks/useLongPress';
import { PreviewRoute } from './PreviewRoute';
import { MutedMarks } from './MutedMarks';
import { previewableOutputs, PREVIEW_KEEP_SELECTOR } from '@/utils/nodePreview';
import { nodeTypes, edgeTypes } from './flowTypes';
import { CONNECTION_RADIUS } from './nodes/connectionReveal';
import { clearSocketTapTooltip } from './handles/TypedHandle';
import { distancePointToSpline, splinePath } from './edges/bezierGeometry';
import { findNearestEdge, handleAnchor, type GetInternalNode } from './edgeHit';
import { branchIntoWireAt, dropBranchOnInput, finishReconnect, removeBranch, startReconnect, type ReconnectMark } from './branchActions';
import { feedsFedKnot } from './branchWire';
import { branchDropRefusal, branchDropSocket, type InputSocket } from './branchDrop';
import { KNOT_SIZE } from './nodes/passThroughGeometry';
import { DrawingLayer } from './DrawingLayer';
import { DrawToolbar } from './DrawToolbar';
import {
  quantizeOpacity,
  strokePointPairs,
  strokeBounds,
  MAX_POINTS_PER_STROKE,
  type DrawStroke,
} from '@/utils/drawings';
import { ContextMenu } from './menus/ContextMenu';
import { ContentBrowser } from './ContentBrowser';
import { TutorialPanel } from '@/tutorials/TutorialPanel';
import { wantedNodeValues } from '@/tutorials/tutorialRun';
import { useKeyboardNav } from './useKeyboardNav';
import { ColorPickerPopover } from '@/components/inputs/PaletteColorPicker';
import { NewShaderModal } from '@/components/Modals/NewShaderModal';
import { RecentShadersModal } from '@/components/Modals/RecentShadersModal';
import { requestPersistentStorageOnce } from '@/backup/shaderBackups';
import { isEvalMode } from '@/eval/evalMode';
import { useExportPreflight } from '@/components/Modals/ExportPreflightModal';
import { ImageImportModal, type ImageImportChoice } from '@/components/Modals/ImageImportModal';
import { ImageConvertInfoModal } from '@/components/Modals/ImageConvertInfoModal';
import { buildShaderExportChecked, downloadShader } from '@/engine/exportShader';
import { evalLog, isEvalSessionActive } from '@/eval/telemetry';
import { countProject } from '@/utils/feedbackReport';
import { evalTask } from '@/eval/evalTask';
import { SAVED_GROUP_DRAG_TYPE } from './SavedGroupCard';
import { BUILTIN_TEXTURE_DRAG_TYPE } from './TextureCard';
import { BUILTIN_PRESET_DRAG_TYPE } from './PresetCard';
import {
  TILE_DROP_EVENT,
  TILE_DRAG_MOVE_EVENT,
  TILE_DRAG_END_EVENT,
  getHtml5TileDrag,
  endHtml5TileDrag,
  PORTAL_LINK_DRAG_TYPE,
  type TileDropEventDetail,
  type TilePayload,
} from './tileDrag';
import {
  CONNECT_SNAP_GAP,
  connectableInputs,
  pickDropTargetNode,
  planDragConnect,
  wouldCreateCycle,
  type ConnectHandle,
  type DragConnectEndpoints,
  type DragConnectPlan,
  type NodeBox,
} from './dragConnect';
import { applyGroupMarqueeRule } from './groupMarqueeSelection';
import { resolveOverlapCascade, type CascadeBox, type CascadeShift } from './overlapCascade';
import { connectNodes, connectionNodesExist, exposeConnectedTarget, spliceNodeIntoEdge, type DroppedPin } from './edgeInsert';
import { branchOutActive, installBranchPull } from './branchOut';
import {
  costFocusId, focusNodes, focusNode, glideFitAll, zoomStepTarget, VIEW_GLIDE_MS,
  outputCycleOrder, nextOutputFocus,
  type ZoomGlide,
} from './outputFocus';
import { pickLivePreviewWire } from '@/components/Layout/previewLinkHit';
import { selectAllChanges } from './selectAll';
import { constantKeyType } from './constantKeys';
import {
  readStoredViewport, writeStoredViewport, VIEWPORT_MIN_ZOOM, VIEWPORT_MAX_ZOOM,
  type StoredViewport,
} from '@/utils/viewportMemory';
import { outputEdgeIsDormant, findDefaultOutput } from '@/utils/outputMaterials';
import { edgeIdFromError008 } from './flowErrors';
import { CostBar } from '@/components/Layout/CostBar';
import { PreviewLink } from '@/components/Layout/PreviewLink';
import { isEmbedMode } from '@/embed/embedMode';
import { canvasBackground } from '@/embed/embedLook';
import { PreviewRail } from '@/components/Layout/PreviewRail';
import { RAIL_ADD_OUTPUT_EVENT, RAIL_FOCUS_EVENT, focusRequestId } from '@/components/Layout/previewRailEvents';
import { canvasInkColor, canvasInkShadow, canvasGridColor } from '@/utils/colorUtils';
import { imageNodeCost, getCost, getBaseCosts, freshNodeCost } from '@/utils/nodeCost';
import { COST_SCALED_TYPES, drawnCostScale } from '@/engine/layoutEngine';
import { generateId, generateEdgeId } from '@/utils/idGenerator';
import { NODE_REGISTRY, getFlowNodeType, growsOperands } from '@/registry/nodeRegistry';
import { primaryInputId } from '@/utils/primaryInput';
import { findSingletonNode } from './singletonNodes';
import { pastedSpots, PASTE_STEP } from './pastePlacement';
import { axisLockChanges, type DragStarts } from './axisLock';
import { NOTE_TILE_TYPE } from '@/utils/noteDefaults';
import { nodeEl, handleEl } from './nodeElement';
import { absoluteNodePosition, groupFrameSize, isCollapsedMember, raisedGroupStack } from '@/utils/groupFrame';
import { LIBRARY_WIRE_GAP, libraryWireOutput, revealCornerViewport } from '@/utils/libraryAutoWire';
import { isEdgeDisconnecting, setEdgeDisconnecting } from '@/utils/edgeDisconnectFlag';
import { asOneHistoryEntry } from '@/utils/historyGesture';
import { canMuteNode, detachEdges, isMutedNode } from '@/utils/nodeMute';
import { isTypingTarget } from '@/utils/isTypingTarget';
import { beginDragChrome } from '@/utils/dragChrome';
import { bridgeEdgesAcrossDeletedNodes, unwrapGroupsOnly } from '@/utils/edgeUtils';
import {
  TUNNEL_IN_TYPE,
  TUNNEL_OUT_TYPE,
  isKnot,
  isTunnelIn,
  isTunnelOut,
  remapTunnelLinks,
  topologyEdges,
} from '@/utils/passThrough';
import { renameCopiedEntrances } from '@/utils/portalNames';
import { connectionRefused, spliceClosesHiddenLoop } from './portalWire';
import { addPortalIn, addPortalOut, cyclePortalFocus, glideToPortalPartner } from './portalActions';
import { PortalTrace } from './PortalTrace';
import { imageToLinearize } from './normalMapFlip';
import { parseCsv, COLUMN_WARN_THRESHOLD } from '@/utils/csvParser';
import { makeDataNodeData } from '@/utils/dataNode';
import {
  exceedsImageBudget,
  exceedsImageBudgetAdding,
  imageNodesForNotice,
  makeImageNodeFromEncode,
  resolveImageDrop,
} from '@/utils/imageNode';
import { stashImageOrigin } from '@/utils/imageOriginCache';
import { filePictureOrientation } from '@/utils/pictureOrientation';
import { droppedModelPictureOrientation } from '@/utils/droppedModelOrientation';
import { importNoteLineText, importNoteHasConvertLine, importNoteLifetimeMs } from '@/utils/importNote';
import { fillTemplate } from '@/utils/fillTemplate';
import {
  imageDropReport,
  type ConvertNoteReason,
  type ImageDropReport,
} from '@/utils/imageImportNote';
import { encodeImageFile, isImageFile, isSvgFile, type ImageConvertMode } from '@/utils/imageImport';
import { PLACE_PICTURES_EVENT, type PlacePicturesDetail } from '@/utils/picturePlaceRequest';
import { GRAPH_MERGED_EVENT, openDroppedShader, reportZipImportError } from '@/engine/projectImport';
import { requestPreviewModelLoad } from '@/utils/previewModelDrop';
import { requestShaderImport } from '@/utils/shaderDropRequest';
import { IMPORT_BUTTON_TITLE, IMPORT_FILE_ACCEPT, IMPORT_FILES_EVENT, importFileKind, importFilesOf } from '@/utils/fileImport';
import { importCostJsonText } from '@/utils/costJsonImport';
import { looksLikePaletteFile } from '@/utils/palettes';
import { requestPaletteImport } from '@/utils/paletteImportRequest';
import type { AppNode, AppEdge, ShaderNodeData, OutputNodeData, NodeDefinition } from '@/types';
import { getNodeValues } from '@/types';
import { t } from '@/i18n';
import { initialNodeValues } from '@/utils/newNodeValues';
import { TOUCH_UNDETECTED, installTouchAsMouse } from './touchAsMouse';
import { useCutStroke } from './useCutStroke';
import './NodeEditor.css';

// Constant ReactFlow prop objects, hoisted so their identities are stable —
// NodeEditor re-renders every drag frame (it feeds ReactFlow the nodes), and
// a freshly-allocated options object per render defeats the memoization
// inside @xyflow/react's GraphView/Controls/MiniMap 60x/s during drags.
const DEFAULT_EDGE_OPTIONS = { type: 'typed', animated: true } as const;
const FIT_VIEW_OPTIONS = { maxZoom: 1.5 } as const;

/** Trailing window for persisting the viewport — the graph autosave's 300ms. */
const VIEWPORT_SAVE_DEBOUNCE_MS = 300;

/**
 * Takes the 3D preview's iframe out of hit-testing while a canvas gesture runs
 * (`:root.fs-canvas-busy`). REFCOUNTED: pan, node drag and connect overlap.
 * docs/dev/canvas-interaction.md, "A canvas gesture…"; canvasBusy.test.ts.
 */
let canvasBusy = 0;
function setCanvasBusy(busy: boolean): void {
  canvasBusy = Math.max(0, canvasBusy + (busy ? 1 : -1));
  document.documentElement.classList.toggle('fs-canvas-busy', canvasBusy > 0);
}

/**
 * A CONNECTION drag also arms `.fs-dragging` (no browser text selection),
 * cursor-less because React Flow owns the pointer's look. Module scope so the
 * reaper and unmount can release it — connectionDragChrome.test.ts.
 */
let endConnectChrome: (() => void) | null = null;
function setConnectChrome(on: boolean): void {
  if (on) {
    endConnectChrome?.();
    endConnectChrome = beginDragChrome(null);
    return;
  }
  endConnectChrome?.();
  endConnectChrome = null;
}

/**
 * The reaper: once EVERY pointer has lifted nothing can be mid-gesture, so a
 * count stranded by a missing React Flow stop callback is cleared. By pointer
 * id (touch holds several), in a rAF so the ordinary stop handlers run first.
 */
const activePointers = new Set<number>();
let busyReapFrame = 0;

function trackPointerDown(e: PointerEvent): void {
  activePointers.add(e.pointerId);
  if (busyReapFrame) {
    cancelAnimationFrame(busyReapFrame);
    busyReapFrame = 0;
  }
}

function trackPointerUp(e: PointerEvent): void {
  activePointers.delete(e.pointerId);
  if (activePointers.size > 0 || busyReapFrame) return;
  busyReapFrame = requestAnimationFrame(() => {
    busyReapFrame = 0;
    if (activePointers.size > 0) return;
    // ABOVE the `canvasBusy === 0` return: the two flags are released by
    // different handlers, and a stranded `.fs-dragging` is app-wide.
    setConnectChrome(false);
    if (canvasBusy === 0) return;
    canvasBusy = 0;
    document.documentElement.classList.remove('fs-canvas-busy');
  });
}

const PRO_OPTIONS = { hideAttribution: true } as const;
const DESKTOP_PAN_ON_DRAG = [1, 2];

/** Disarms an import-fit whose import never yields a graph, so it cannot hijack a later edit. */
const IMPORT_FIT_TIMEOUT_MS = 3000;

/**
 * Nodes whose right-click opens a SPECIALIZED settings menu instead of the
 * generic one. Everything absent takes `'node'`. See `ContextMenuType` in the
 * store for why the dataviz family each need their own.
 */
const NODE_MENU_TYPES: Record<string, ContextMenuType> = {
  output: 'shader',
  raymarchOutput: 'raymarch',
  splatOutput: 'splat',
  stripes: 'stripes',
  dataviz: 'dataviz',
  colormap: 'colormap',
  dataRange: 'dataRange',
};
/**
 * Shift ONLY adds to the selection — Ctrl/⌘+click opens the Attach list and
 * Alt+click is Preview mode (onNodeClick). An array is
 * "any of these"; module scope because useKeyPress memoizes on its identity.
 * docs/dev/canvas-interaction.md, "Selection".
 */
const MULTI_SELECT_KEYS = ['Shift'];

// The edge-snap radius (CONNECTION_RADIUS) lives in connectionReveal.ts —
// shared with the drag-reveal system so hidden sockets appear at exactly
// snapping distance.

/** Snap radius for drop-on-edge insertion, in SCREEN px. 1.5× the original 8px
 *  so the node center no longer has to sit almost exactly on the curve. Divided
 *  by the viewport zoom at the call site so the acceptance band is a constant
 *  on-screen distance at every zoom level (a fixed FLOW-space radius shrinks to
 *  a sub-pixel target when zoomed out — part of the "sometimes doesn't detect"
 *  report). */
const DROP_ON_EDGE_RADIUS = 12;
/** Pixels of movement before a node drag is considered "real" (and worth pushing history). */
const DRAG_HISTORY_THRESHOLD = 2;
/** Placeholder node id when planning a drag-connect for a palette tile whose
 *  node doesn't exist yet — a fresh id matches no edge, so it can neither
 *  cycle nor occupy anything. Swapped for the real id at drop. */
const TILE_PHANTOM_ID = '__fs-tile-drag__';

type Measured = AppNode & { measured?: { width?: number; height?: number } };
function getNodeSize(n: AppNode) {
  return {
    w: (n as Measured).measured?.width ?? 120,
    h: (n as Measured).measured?.height ?? 40,
  };
}

/** Compute absolute (flow-space) position of a node, walking up the parent chain. */
/**
 * React Flow hands the drag callbacks its OWN copy of a dragged node, whose
 * position is the raw pointer-driven one — never the store's, which the Shift
 * axis lock (axisLock.ts) may have pinned. Every drag handler reads the
 * store's, or a drop would reparent, splice or nudge from where the node is
 * not, and a selection drop would write the unpinned position back.
 */
function withStorePosition(node: AppNode, allNodes: readonly AppNode[]): AppNode {
  const stored = allNodes.find((n) => n.id === node.id);
  return stored && stored.position !== node.position ? { ...node, position: stored.position } : node;
}

function nodeAbsolutePos(node: AppNode, allNodes: AppNode[]): { x: number; y: number } {
  let x = node.position.x;
  let y = node.position.y;
  const seen = new Set<string>();
  let cur: AppNode | undefined = node;
  while (cur?.parentId && !seen.has(cur.parentId)) {
    seen.add(cur.parentId);
    const parent = allNodes.find((p) => p.id === cur!.parentId);
    if (!parent) break;
    x += parent.position.x;
    y += parent.position.y;
    cur = parent;
  }
  return { x, y };
}


/** NodeEditor's ONE placement path (`placeTilePayload`), as a ref can hold it:
 *  `fromKey` marks a 1/2/3+click add, which logs no palette drop. */
type PlaceTilePayload = (
  payload: TilePayload,
  clientX: number,
  clientY: number,
  activate?: boolean,
  fromKey?: boolean,
) => void;

/**
 * Drag-connect adapter: a node's MOUNTED handles of one kind as plain
 * absolute-flow-space points for the pure planner. Mounted is the right
 * filter — hidden `exposedPorts` parameters have no handle to aim a tooltip
 * at, and React Flow can only draw an edge to a handle that exists.
 * `ignoreSourceId` exempts edges from the drag gesture's own counterpart when
 * computing `occupied` — re-docking a node onto the peer it already feeds must
 * re-recognize that connection, not treat the socket as taken by a stranger
 * and silently double-feed a second input.
 */
function mountedHandles(
  node: InternalNode,
  kind: 'source' | 'target',
  edges: AppEdge[],
  ignoreSourceId?: string,
): ConnectHandle[] {
  const pos = node.internals.positionAbsolute;
  const bounds = node.internals.handleBounds?.[kind] ?? [];
  // The node's MAIN input (utils/primaryInput.ts), flagged for the planner. A
  // group or other def-less node has none, and the planner then takes the first.
  const def = kind === 'target'
    ? NODE_REGISTRY.get((node.data as { registryType?: string }).registryType ?? '')
    : undefined;
  const mainId = primaryInputId(def);
  const operands = growsOperands(def);
  const handles: ConnectHandle[] = [];
  for (const b of bounds) {
    if (b.id == null) continue;
    handles.push({
      id: b.id,
      cx: pos.x + b.x + b.width / 2,
      cy: pos.y + b.y + b.height / 2,
      ...(kind === 'target'
        ? {
            occupied: edges.some(
              (e) =>
                e.target === node.id && e.targetHandle === b.id && e.source !== ignoreSourceId,
            ),
            ...(b.id === mainId ? { primary: true } : {}),
            ...(operands ? { spare: true } : {}),
          }
        : {}),
    });
  }
  // A fed Portal In's one input is never replaced (dragConnect.ts
  // `connectableInputs`): every exit would silently change source.
  return kind === 'target' ? connectableInputs(handles, isTunnelIn(node)) : handles;
}

/**
 * Position delta that snaps a just-connected node beside its peer: connecting
 * handles vertically aligned, a wire's length (CONNECT_SNAP_GAP) apart on the
 * connection's side. Shared by the node-drag drop and the tile-drop snap so
 * both gestures land identically.
 */
function connectSnapOffset(
  plan: DragConnectPlan,
  di: InternalNode,
  hi: InternalNode,
): { dx: number; dy: number } {
  const feedHover = plan.mode === 'feed-hover';
  const staticAnchor = feedHover
    ? handleAnchor(hi, plan.targetHandle, 'target')
    : handleAnchor(hi, plan.sourceHandle, 'source');
  const dragAnchor = feedHover
    ? handleAnchor(di, plan.sourceHandle, 'source')
    : handleAnchor(di, plan.targetHandle, 'target');
  return {
    dx: staticAnchor.x + (feedHover ? -CONNECT_SNAP_GAP : CONNECT_SNAP_GAP) - dragAnchor.x,
    dy: staticAnchor.y - dragAnchor.y,
  };
}

/** Every element that draws the wire `edgeId`: React Flow's own edge group,
 *  and the copy diving into a Portal's hole (TypedEdge's PortalDiveOverlay,
 *  `data-fs-dive`) — so the drop-on-edge highlight thickens the whole wire. */
function edgeHighlightEls(edgeId: string): Element[] {
  const id = CSS.escape(edgeId);
  return [...document.querySelectorAll(`.react-flow__edge[data-id="${id}"], [data-fs-dive="${id}"]`)];
}

/** The dragged Branch's wrapper class while its dot is over a valid input
 *  (NodeEditor.css): ABOVE `fs-connect-front`, which raises the input's node
 *  and would otherwise hide the very dot being dropped on it. */
const BRANCH_DROP_DRAGGED_CLASS = 'fs-branch-drop-dragged';

/**
 * Put a valid Branch drop's marks on (again): the lit socket, its node raised
 * (`fs-connect-front`), and the dragged Branch raised above that node. EVERY
 * frame, as showConnectPreview does — React rewrites a wrapper's whole
 * `className` on a select/drag change and erases hand-added classes, and an
 * early return on an unchanged socket left the ring wiped mid-hover.
 */
function markBranchDrop(cur: { knotId: string; socket: InputSocket; valid: boolean }): void {
  if (!cur.valid) return;
  const node = nodeEl(cur.socket.nodeId);
  handleEl(node, 'target', cur.socket.handleId)?.classList.add('fs-connect-socket');
  node?.classList.add('fs-connect-front');
  nodeEl(cur.knotId)?.classList.add(BRANCH_DROP_DRAGGED_CLASS);
}

/** Whether dropping this tile could splice into an edge — only node tiles
 *  with both inputs and outputs qualify (placeTilePayload's own guard).
 *  Anything else must not get the drop-on-edge highlight: it would promise
 *  an insertion the drop never performs. */
function tileCanSplice(payload: TilePayload): boolean {
  if (payload.kind !== 'node') return false;
  const def = NODE_REGISTRY.get(payload.nodeType);
  return !!def && def.inputs.length > 0 && def.outputs.length > 0;
}

/**
 * Visible size of a node's card. Cost-scaled node types (COST_SCALED_TYPES,
 * the one set the layout engine reserves by) render up to 1.35× LARGER than
 * the measured layout box (transform-origin top-left, transform doesn't affect
 * layout), so anything aiming at what the user SEES — target boxes and the
 * dragged node's own center alike — must scale the measured box. The scale
 * must be the number the CARD scales by, and every one of those cards prices
 * itself LIVE (`useLiveNodeCost` → `nodeCostPoints`: override-aware, under the
 * selected device, and a grown variadic fold costs base × (N−1)) and grows by
 * its share of the device's 100 — `drawnCostScale`, handed the same raw store
 * edges the card's own price reads. Any other number (the creation-time
 * `data.cost` snapshot included) leaves a band of the card outside the box the
 * drag-connect gate tests.
 */
function nodeVisualSize(node: AppNode, edges: AppEdge[]): { w: number; h: number } {
  const s = getNodeSize(node);
  const scale = COST_SCALED_TYPES.has(node.type ?? '') ? drawnCostScale(node, edges) : 1;
  return { w: s.w * scale, h: s.h * scale };
}

/**
 * Visual absolute bounding box of one node — boxes follow the VISIBLE card,
 * otherwise exactly the expensive nodes users aim at grow a dead band along
 * their right/bottom edges.
 */
function nodeVisualBox(node: AppNode, allNodes: AppNode[], edges: AppEdge[]): NodeBox {
  const p = nodeAbsolutePos(node, allNodes);
  const s = nodeVisualSize(node, edges);
  return { id: node.id, x: p.x, y: p.y, w: s.w, h: s.h };
}

/** Absolute bounding boxes of every legal drag-connect target. */
function connectTargetBoxes(draggedId: string, allNodes: AppNode[], edges: AppEdge[]): NodeBox[] {
  const boxes: NodeBox[] = [];
  for (const other of allNodes) {
    if (other.id === draggedId) continue;
    // A Branch is no drag-connect target: wires out of it are made only by
    // connecting TO it from an input (docs/dev/canvas-interaction.md, Branch).
    if (other.type === 'group' || other.type === 'note' || isKnot(other)) continue;
    if (isCollapsedMember(other)) continue;
    boxes.push(nodeVisualBox(other, allNodes, edges));
  }
  return boxes;
}

/**
 * Boxes for the post-connect make-room cascade: every visible movable node in
 * absolute coords, the just-connected pair marked fixed, and the placed
 * node's box taken at its SNAPPED position (the store still holds the raw
 * drop position when this runs).
 */
function makeRoomBoxes(
  allNodes: AppNode[],
  placedId: string,
  placedAbs: { x: number; y: number },
  peerId: string,
  edges: AppEdge[],
): CascadeBox[] {
  const out: CascadeBox[] = [];
  for (const n of allNodes) {
    // A Branch is a dot on the wires: never pushed.
    if (n.type === 'group' || n.type === 'note' || isKnot(n)) continue;
    if (isCollapsedMember(n)) continue;
    const box = nodeVisualBox(n, allNodes, edges);
    if (n.id === placedId) {
      box.x = placedAbs.x;
      box.y = placedAbs.y;
    }
    out.push({ ...box, fixed: n.id === placedId || n.id === peerId });
  }
  return out;
}

/**
 * Given a node's absolute drop position, find the first non-collapsed group
 * whose bounds contain its center, skipping the node itself. Returns the
 * target group (if any) along with its absolute position for coordinate
 * translation.
 */
function findContainingGroup(
  draggedId: string,
  absX: number, absY: number,
  nw: number, nh: number,
  allNodes: AppNode[],
): { id: string; absX: number; absY: number } | null {
  const cx = absX + nw / 2;
  const cy = absY + nh / 2;
  for (const other of allNodes) {
    if (other.type !== 'group' || other.id === draggedId) continue;
    if ((other.data as { collapsed?: boolean }).collapsed) continue;
    const oAbs = nodeAbsolutePos(other, allNodes);
    const { w: ow, h: oh } = groupFrameSize(other);
    if (cx >= oAbs.x && cx <= oAbs.x + ow && cy >= oAbs.y && cy <= oAbs.y + oh) {
      return { id: other.id, absX: oAbs.x, absY: oAbs.y };
    }
  }
  return null;
}

/**
 * Reparent one dragged node: compute its target group (or root) based on the
 * absolute position of the drop, then rewrite its parentId + local position.
 * Group containers themselves are left alone. Returns the updated node and
 * whether the parent actually changed (so the caller can decide whether to
 * reorder for React Flow's parent-before-children invariant).
 */
function reparentedNode(
  draggedNode: AppNode,
  allNodes: AppNode[],
  finalLocalX: number,
  finalLocalY: number,
): { node: AppNode; targetGroupId: string | undefined; parentChanged: boolean } {
  const { w: nw, h: nh } = getNodeSize(draggedNode);
  const startAbs = nodeAbsolutePos(draggedNode, allNodes);
  const absX = startAbs.x + (finalLocalX - draggedNode.position.x);
  const absY = startAbs.y + (finalLocalY - draggedNode.position.y);
  const target = findContainingGroup(draggedNode.id, absX, absY, nw, nh, allNodes);

  const newLocalX = Math.round(absX - (target?.absX ?? 0));
  const newLocalY = Math.round(absY - (target?.absY ?? 0));
  const parentChanged = target?.id !== draggedNode.parentId;

  const { extent: _extent, parentId: _pid, ...rest } =
    draggedNode as AppNode & { extent?: unknown; parentId?: string };
  void _extent; void _pid;
  const node = {
    ...rest,
    ...(target ? { parentId: target.id } : {}),
    position: { x: newLocalX, y: newLocalY },
  } as AppNode;
  return { node, targetGroupId: target?.id, parentChanged };
}

/**
 * React Flow requires each parent to come BEFORE its children in the nodes
 * array. Whenever a drop makes a group ADOPT a node, the child may already sit
 * ahead of its new parent — so for every newly adopted group, lift any child
 * sitting before it to the slot immediately after it.
 *
 * Mutates `nodes` in place (every caller has just built a fresh array with
 * `.map`) and is the ONE implementation of this reconciliation: it was written
 * out three times — the drag-connect cascade commit, `onNodeDragStop` and
 * `onSelectionDragStop` — and the failure a divergence produces is a node
 * VANISHING on group collapse, which reads as data loss rather than as an
 * ordering bug.
 */
function liftChildrenAfterParents(nodes: AppNode[], newParents: Set<string>): void {
  for (const parentId of newParents) {
    for (;;) {
      const parentIdx = nodes.findIndex((p) => p.id === parentId);
      if (parentIdx < 0) break;
      const childIdx = nodes.findIndex(
        (n, i) => i < parentIdx
          && (n as AppNode & { parentId?: string }).parentId === parentId,
      );
      if (childIdx < 0) break;
      const [item] = nodes.splice(childIdx, 1);
      nodes.splice(parentIdx, 0, item);
    }
  }
}

/**
 * Try to insert `nodeId` (with registry def `def`) onto the nearest edge at
 * flow-space center (cx, cy) within `radius` (flow px). Returns true if an
 * insertion was made.
 *
 * This half is only the SEARCH — which wire is near enough. The splice itself
 * is `spliceNodeIntoEdge` (edgeInsert.ts), shared with the edge menu's Insert
 * node, so a wire spliced by pointing at it and one spliced by picking from a
 * list land on the same port under the same rules.
 */
function tryInsertOnEdge(
  nodeId: string,
  def: NodeDefinition,
  cx: number, cy: number,
  getInternalNode: GetInternalNode,
  radius: number,
): boolean {
  const store = useAppStore.getState();
  const edgeId = findNearestEdge(cx, cy, store.edges, getInternalNode, radius, nodeId);
  if (!edgeId) return false;
  return spliceNodeIntoEdge(nodeId, def, edgeId);
}

/**
 * Puts the selection rectangle's offset on the rectangle itself, its one reader.
 * The two numbers change on nearly every move of a drag. As variables on the
 * canvas root they restyled every element of the canvas each time, and as a rule
 * in a `<style>` element they made WebKit restyle the whole document, which was
 * slower still (measured 2026-12-23). Rendered inside `<ReactFlow>`, so it
 * commits together with the rectangle.
 *
 * `shown` is React Flow's own condition for drawing it. The rectangle goes with
 * the last selected node and comes back as a NEW element (box-select, X, undo),
 * often while the two numbers stay what they were.
 */
function SelectionRectOffset({ dr, db }: { dr: number; db: number }) {
  const flow = useStoreApi();
  const shown = useStore((s) =>
    s.nodesSelectionActive && !s.userSelectionActive && s.nodes.some((n) => n.selected && n.measured?.width));
  useLayoutEffect(() => {
    if (!shown) return;
    const rect = flow.getState().domNode?.querySelector<HTMLElement>('.react-flow__nodesselection-rect');
    rect?.style.setProperty('--fs-sel-dr', `${dr}px`);
    rect?.style.setProperty('--fs-sel-db', `${db}px`);
  }, [flow, shown, dr, db]);
  return null;
}

export function NodeEditor() {
  const nodes = useAppStore((s) => s.nodes);
  const edges = useAppStore((s) => s.edges);
  const storeOnNodesChange = useAppStore((s) => s.onNodesChange);
  const onEdgesChange = useAppStore((s) => s.onEdgesChange);
  const setEdges = useAppStore((s) => s.setEdges);
  const addNode = useAppStore((s) => s.addNode);
  const removeEdge = useAppStore((s) => s.removeEdge);
  const openContextMenu = useAppStore((s) => s.openContextMenu);
  const closeContextMenu = useAppStore((s) => s.closeContextMenu);
  const contextMenu = useAppStore((s) => s.contextMenu);
  // While a node's settings menu is open, that node stays ACTIVE — same lift
  // (shadow + rise) it gets from hover or selection, held for the life of the
  // menu. Without it the node drops back to resting the instant the pointer
  // travels the few px to the menu, so the panel you are editing sits beside a
  // graph that no longer says which node it belongs to.
  //
  // Imperative, following `clearConnectPreview` above: the alternative is a
  // className on the node OBJECT, and node data changes push through history
  // and the autosave — opening a menu is not an edit. `contextMenu` already
  // lives in the store, so the effect key is simply the id it carries.
  //
  // The cleanup covers EVERY way the menu ends, without enumerating them:
  // closing (nodeId -> undefined), choosing an action, Escape, clicking away,
  // and a second right-click MOVING the menu to another node — that last one
  // only re-renders the same menu, so the id change is the only signal, and
  // running cleanup first is what stops the previous node keeping the class.
  const menuNodeId = contextMenu.open ? contextMenu.nodeId : undefined;
  useEffect(() => {
    if (!menuNodeId) return;
    const el = nodeEl(menuNodeId);
    if (!el) return;
    el.classList.add('fs-menu-active');
    // Safe even if the node was deleted while its menu was open: the element is
    // detached by then and removing a class from it is a no-op.
    return () => el.classList.remove('fs-menu-active');
  }, [menuNodeId]);

  /**
   * PREVIEW MODE (utils/nodePreview.ts): one node's output stands in for the
   * Output's Color channel on the 3D view. Entered from the node's right-click
   * menu (menuShared's NodeActions) or by Alt+click (onNodeClick below);
   * left by a press anywhere else, by Escape, by Alt+clicking the node
   * again, or by the graph being replaced. The mode is STORE state because the
   * sync engine must emit the rerouted `previewCode`; everything visual here
   * is imperative — the `fs-menu-active` idiom above — because looking at a
   * node is not an edit and must not push through history or the autosave.
   * The canvas carries `fs-previewing` (everything else dims, NodeBase.css),
   * the two ends carry `data-fs-preview="src"` / `"dst"`, and PreviewRoute
   * draws the straight line between them.
   *
   * The marks are ATTRIBUTES, not classes — the one way this differs from
   * `fs-menu-active` above, and it is measured, not taste. React Flow's node
   * wrapper renders its `className` from props (`selected`, `dragging`, …),
   * and React writes the whole string whenever that prop changes, which
   * erases anything added by hand: an Alt+click both selects the node and
   * starts the preview, and the `selected` write landed AFTER this effect's
   * `classList.add` (MutationObserver, old value carrying the class, new
   * value without it) — so the previewed node dimmed with the rest. A drag
   * of the previewed node would do the same on `dragging`. An attribute the
   * wrapper never renders is left alone by every re-render.
   */
  const previewSrcId = useAppStore((s) => s.nodePreview?.nodeId ?? null);
  // The plain Output the route lands on — the same node the rerouted module
  // feeds (findDefaultOutput inside previewGraph). Null while not previewing,
  // so the scan runs only for the mode's own notifications.
  const previewDstId = useAppStore((s) =>
    s.nodePreview ? findDefaultOutput(s.nodes)?.id ?? null : null,
  );
  useEffect(() => {
    if (!previewSrcId) return;
    const mark = (id: string | null, role: 'src' | 'dst'): (() => void) => {
      if (!id) return () => {};
      const el = nodeEl(id);
      el?.setAttribute('data-fs-preview', role);
      return () => el?.removeAttribute('data-fs-preview');
    };
    const unmarkSrc = mark(previewSrcId, 'src');
    const unmarkDst = mark(previewDstId, 'dst');
    return () => {
      unmarkSrc();
      unmarkDst();
    };
  }, [previewSrcId, previewDstId]);
  // A press ANYWHERE but the previewed node ends the mode. POINTERDOWN in the
  // CAPTURE phase, for the reasons ContextMenu's outside-press closer gives:
  // React Flow stops click propagation for its own gestures, and a press that
  // becomes a drag never produces a click while being unambiguously "I am
  // doing something else now". Exempt: the node itself (scrubbing its own
  // number boxes is part of looking at it), the menus a right-click on it
  // opens (portalled popovers included) and the 3D pane — orbiting the model
  // IS looking at the preview — all via PREVIEW_KEEP_SELECTOR; and the MIDDLE
  // button, since panning around the canvas is not a click. A press on
  // ANOTHER node ends this preview first, so Alt+click and a Preview row
  // on that node then start theirs from a clean state.
  useEffect(() => {
    if (!previewSrcId) return;
    const onPointerDown = (e: PointerEvent) => {
      if (e.button === 1) return;
      const target = e.target as Element | null;
      if (!target) return;
      if (target.closest?.(PREVIEW_KEEP_SELECTOR)) return;
      if (nodeEl(previewSrcId)?.contains(target)) return;
      useAppStore.getState().setNodePreview(null);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [previewSrcId]);
  // The graph being REPLACED ends it outright — an import or NEW. The sync
  // engine also drops a target whose node is gone, but a re-import of the
  // same file keeps the same ids, and a preview surviving "load this shader"
  // would show the loaded document through the previous one's routing.
  useEffect(() => {
    const clear = () => useAppStore.getState().setNodePreview(null);
    window.addEventListener('fs:graph-imported', clear);
    window.addEventListener('fs:graph-new', clear);
    // A merge too: Preview mode routes ONE node to the Output in a derived
    // graph, so it would hide the very materials that just arrived.
    window.addEventListener(GRAPH_MERGED_EVENT, clear);
    return () => {
      window.removeEventListener('fs:graph-imported', clear);
      window.removeEventListener('fs:graph-new', clear);
      window.removeEventListener(GRAPH_MERGED_EVENT, clear);
    };
  }, []);
  /**
   * The node whose socket labels (and, in Latvian, its header name) are held
   * open by a double-click / double-tap (see labelPeek.ts). Local state:
   * nothing outside this component opens it, and looking at a node's ports is
   * not an edit — it must not reach history, the autosave or a shared file.
   *
   * The mark is an ATTRIBUTE, for the reason Preview mode's is: the wrapper's
   * `className` is rewritten whole whenever `selected`/`dragging` flips, and a
   * hand-added class went with it — drag the peeked node and its labels
   * vanished while the peek stayed set, so the next double-click toggled it
   * OFF and showed nothing.
   */
  const [peekNodeId, setPeekNodeId] = useState<string | null>(null);
  const lastActivationRef = useRef<Activation>(null);
  useEffect(() => {
    if (!peekNodeId) return;
    const el = nodeEl(peekNodeId);
    if (!el) return;
    el.setAttribute('data-fs-labels-shown', '');
    return () => el.removeAttribute('data-fs-labels-shown');
  }, [peekNodeId]);

  /**
   * Two clicks on one node inside the double-click window. Built on CLICK
   * rather than `dblclick` so a double TAP works too — a tap produces a click,
   * where `dblclick` is not reliably synthesized (the reason the Color node
   * carries a long-press beside its own double-click handler).
   */
  const onNodeClick = useCallback((e: React.MouseEvent, node: AppNode) => {
    // The two modified clicks (owner request 2026-10-08), above the
    // double-click pairing so a modified click never counts toward a label
    // peek:
    //  - Ctrl/⌘+click → the ATTACH list (utils/nodeAttach.ts) — ⌘ as Ctrl's
    //    Mac twin, the app's Ctrl+Z / ⌘Z pairing. macOS turns a Ctrl+click
    //    into a right-click, so there it arrives through onNodeContextMenu
    //    instead; the two open the same list at the same point, so a browser
    //    that sends both events lands in one state.
    //  - Alt/⌥+click → PREVIEW MODE, toggling off on the node already
    //    previewed (the outside-press closer has already ended any OTHER
    //    node's preview by the time this click lands).
    // A node's own widgets keep their click (PEEK_EXEMPT_SELECTOR — the Sound
    // node's arm light is a real button), and a node with no output has
    // nothing to route, so there the click falls through to ordinary
    // selection.
    if (e.ctrlKey || e.metaKey || e.altKey) {
      lastActivationRef.current = null;
      const el = e.target as Element | null;
      if (el?.closest?.(PEEK_EXEMPT_SELECTOR)) return;
      const outs = previewableOutputs(node);
      if (outs.length === 0) return;
      const store = useAppStore.getState();
      if (e.ctrlKey || e.metaKey) {
        store.openContextMenu(e.clientX, e.clientY, 'attach', node.id);
      } else {
        const same = store.nodePreview?.nodeId === node.id;
        store.setNodePreview(same ? null : { nodeId: node.id, handleId: outs[0].id });
      }
      return;
    }
    const t = Date.now();
    const prev = lastActivationRef.current;
    lastActivationRef.current = { id: node.id, t };
    if (!isDoubleActivation(prev, node.id, t)) return;
    // Consumed: a third click starts a fresh pair rather than toggling again.
    lastActivationRef.current = null;
    // Two clicks inside a control on the card (a value box, a button) are
    // that control's own — never a node gesture.
    const el = e.target as Element | null;
    if (el?.closest?.(PEEK_EXEMPT_SELECTOR)) return;
    // A Branch is removed: its wires out are fed from the trunk's source
    // again (branchActions.ts, through removeNode's splice — one undo
    // entry). No label peek.
    if (isKnot(node)) {
      removeBranch(node.id);
      return;
    }
    // A Portal end glides to its partner on F's glide: an exit to its
    // entrance (selected), an entrance to frame all its exits
    // (portalActions.ts). No label peek.
    if (isTunnelIn(node) || isTunnelOut(node)) {
      glideToPortalPartner(node.id, fitView);
      return;
    }
    if (PEEK_EXEMPT_NODE_TYPES.has(node.type ?? '')) return;
    setPeekNodeId((cur) => togglePeek(cur, node.id));
  }, []);

  const nodeEditorBgColor = useAppStore((s) => s.nodeEditorBgColor);
  const setNodeEditorBgColor = useAppStore((s) => s.setNodeEditorBgColor);
  // Canvas-background picker. `ColorPickerPopover` rather than the trigger-
  // bearing `PaletteColorPicker`: this control is a `.fs-canvas-bar__btn` in a
  // row of bar buttons (−, +, ⤢) with a small swatch inside it, and a
  // full-bleed 26x12 colour chip in its place would break the bar's rhythm —
  // so the bar button stays the trigger AND the anchor.
  const bgBtnRef = useRef<HTMLButtonElement>(null);
  const [bgPickerOpen, setBgPickerOpen] = useState(false);
  const closeBgPicker = useCallback(() => setBgPickerOpen(false), []);
  const drawToolActive = useAppStore((s) => s.drawToolActive);
  const drawEraser = useAppStore((s) => s.drawEraser);
  const drawCut = useAppStore((s) => s.drawCut);
  const canUndo = useAppStore((s) => s.past.length > 0);
  const canRedo = useAppStore((s) => s.future.length > 0);
  const language = useAppStore((s) => s.language);
  // NEW button → save-first confirmation. Local state like the toolbar's
  // feedback dialog: nothing outside this component opens it.
  const [newShaderOpen, setNewShaderOpen] = useState(false);
  const [recentOpen, setRecentOpen] = useState(false);
  // The Import button's picker; what it picked goes to `importPickedFiles`.
  const importInputRef = useRef<HTMLInputElement>(null);
  // The export pre-flight's dialog (N1) for NEW's save-first download.
  const { ask: askExportPreflight, glb: glbExportUi, modal: exportPreflightModal } = useExportPreflight();
  // In-flight image imports, one ghost per file at its drop point (see
  // placeImageFile). Screen coords: these are chrome, not graph content, so
  // they deliberately do NOT pan/zoom with the canvas during the import.
  const [importGhosts, setImportGhosts] = useState<
    { id: string; x: number; y: number; name: string }[]
  >([]);
  // Drop-time "convert or keep?" prompt. The pending promise resolver lives in
  // a ref so the async drop loop can await a decision the user makes in React.
  const [convertAsk, setConvertAsk] = useState<{ count: number; fileName: string } | null>(null);
  const convertResolver = useRef<((choice: ImageImportChoice) => void) | null>(null);
  // The import one-liner (utils/importNote.ts). STORE state, so any surface
  // can post to it; structured LINES rather than a pre-rendered string, so it
  // re-renders in the active language.
  const importNote = useAppStore((s) => s.importNote);
  const [convertInfoOpen, setConvertInfoOpen] = useState(false);
  // Live in-progress stroke path, written imperatively by the draw-capture
  // handler (below) and rendered inside DrawingLayer's live opacity group.
  const livePathRef = useRef<SVGPathElement | null>(null);
  // The cut stroke's dashed line (useCutStroke), written per pointermove.
  const cutLineRef = useRef<SVGPolylineElement | null>(null);
  const { screenToFlowPosition, flowToScreenPosition, getViewport, setViewport, getInternalNode, getZoom, zoomTo, fitView } =
    useReactFlow();
  const flowStore = useStoreApi();

  /**
   * Node changes, with ONE correction: while a MARQUEE is in progress, an
   * expanded group frame follows its members instead of being grabbed by any
   * band that merely touches it (`groupMarqueeSelection.ts` explains why).
   *
   * `userSelectionRect` is the marquee gate rather than `userSelectionActive`:
   * the rect is set on the pane pointerdown, while `userSelectionActive` is
   * only set AFTER the first batch of select changes has already been
   * dispatched — so gating on the latter would let the very first sweep
   * through. Read imperatively, since subscribing would re-render this whole
   * component at pointer rate for a flag only this callback looks at.
   *
   * Deliberately NOT in the store's own `onNodesChange`: the marquee lives in
   * React Flow's store, which the app store cannot see. `selectAll` dispatches
   * straight to the store action and so is untouched here, which is what keeps
   * the A key selecting frames along with everything else.
   */
  /**
   * Shift held during a node drag pins it to one axis (axisLock.ts). The
   * position changes carry no event, so the key is tracked here — a window
   * listener in the CAPTURE phase, since nothing on the canvas may swallow a
   * bare Shift, and dropped on blur so a Shift released in another window
   * cannot stay stuck down.
   */
  const shiftHeldRef = useRef(false);
  const dragStartsRef = useRef<DragStarts>(new Map());
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Shift') shiftHeldRef.current = e.type === 'keydown';
    };
    const onBlur = () => { shiftHeldRef.current = false; };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKey, true);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  const onNodesChange = useCallback(
    (raw: Parameters<typeof storeOnNodesChange>[0]) => {
      const changes = axisLockChanges(
        raw, useAppStore.getState().nodes, dragStartsRef.current, shiftHeldRef.current,
      );
      if (flowStore.getState().userSelectionRect) {
        storeOnNodesChange(
          applyGroupMarqueeRule(useAppStore.getState().nodes, changes),
        );
        return;
      }
      storeOnNodesChange(changes);
      // The group the user just touched — clicked, selected, dragged (a
      // member or the frame) or resized — comes to the top of the stack and
      // STAYS there (`raisedGroupStack`). A marquee raises nothing: sweeping
      // a band across frames is not choosing one.
      const touched: string[] = [];
      for (const c of changes) {
        if ((c.type === 'select' && c.selected)
          || (c.type === 'position' && c.dragging)
          || (c.type === 'dimensions' && c.resizing)) touched.push(c.id);
      }
      if (touched.length > 0) {
        const raised = raisedGroupStack(useAppStore.getState().nodes, touched);
        if (raised) useAppStore.getState().setNodes(raised);
      }
    },
    [flowStore, storeOnNodesChange],
  );
  /**
   * Where the canvas was left last time, or null to fit the graph instead.
   *
   * A lazy `useState` initializer, so the read happens exactly ONCE — during the
   * first render, before any effect and before React Flow's own initialisation
   * can move (and therefore record) a viewport. `useRef(readStoredViewport())`
   * would look equivalent and hit localStorage on every one of this component's
   * many renders.
   */
  const [bootViewport] = useState(readStoredViewport);
  /**
   * The zoom the canvas bar's −/+ glide is heading for (outputFocus.ts,
   * `zoomStepTarget`): the next press steps from here rather than from the
   * half-finished zoom, so quick presses accumulate exactly. Dropped the
   * moment the user takes the view themselves — React Flow's own wheel and
   * drag through onMoveStart, and the four custom paths that drive the view
   * with `setViewport` (trackpad wheel pan, double-tap drag, two-finger touch,
   * the bar's pan button) by hand — so a press after that steps from where the
   * canvas actually is.
   */
  const zoomGlideRef = useRef<ZoomGlide | null>(null);
  const glideZoom = useCallback((direction: 1 | -1) => {
    const now = performance.now();
    const target = zoomStepTarget(
      getZoom(), zoomGlideRef.current, now, direction, VIEWPORT_MIN_ZOOM, VIEWPORT_MAX_ZOOM,
    );
    zoomGlideRef.current = { target, until: now + VIEW_GLIDE_MS };
    void zoomTo(target, { duration: VIEW_GLIDE_MS });
  }, [getZoom, zoomTo]);
  /**
   * The bar's pan button: press and hold it, then drag — the canvas follows
   * the pointer, as if grabbed. Pointer CAPTURE keeps the gesture on the
   * button wherever the pointer goes (the preview iframe included, which
   * `setCanvasBusy` also takes out of hit-testing); the lost-capture event
   * ends it on every path, so up, cancel and a capture steal all release.
   */
  const panBtnRef = useRef<{
    id: number; x: number; y: number; vp: { x: number; y: number; zoom: number }; endChrome: () => void;
  } | null>(null);
  const onPanBtnDown = useCallback((e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || panBtnRef.current) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setCanvasBusy(true);
    panBtnRef.current = {
      id: e.pointerId, x: e.clientX, y: e.clientY, vp: getViewport(), endChrome: beginDragChrome(null),
    };
    document.body.style.cursor = 'grabbing';
  }, [getViewport]);
  const onPanBtnMove = useCallback((e: ReactPointerEvent<HTMLButtonElement>) => {
    const g = panBtnRef.current;
    if (!g || e.pointerId !== g.id) return;
    zoomGlideRef.current = null; // a user pan — see zoomGlideRef
    setViewport({ x: g.vp.x + (e.clientX - g.x), y: g.vp.y + (e.clientY - g.y), zoom: g.vp.zoom });
  }, [setViewport]);
  const onPanBtnEnd = useCallback((e: ReactPointerEvent<HTMLButtonElement>) => {
    const g = panBtnRef.current;
    if (!g || e.pointerId !== g.id) return;
    panBtnRef.current = null;
    g.endChrome();
    setCanvasBusy(false);
    document.body.style.cursor = '';
  }, []);
  // `event` is null for a programmatic move (every glide) and the input event
  // for a user one — the only case that should abandon a pending zoom target.
  const onMoveStartBusy = useCallback((event: MouseEvent | TouchEvent | null) => {
    if (event) zoomGlideRef.current = null;
    setCanvasBusy(true);
  }, []);
  // Unmount resets the module-scope COUNTER with the class: a residue would
  // push the next mount's first arm to 2 and nothing could bring it back to 0.
  useEffect(() => () => {
    canvasBusy = 0;
    document.documentElement.classList.remove('fs-canvas-busy');
    // Same guarantee for the selection chrome: unmounting mid-connect would
    // otherwise leave `.fs-dragging` on <html> for the life of the page.
    setConnectChrome(false);
  }, []);
  // …and the per-gesture safety net (see trackPointerUp): capture phase, so a
  // handler that stops propagation cannot hide the release from it.
  useEffect(() => {
    window.addEventListener('pointerdown', trackPointerDown, true);
    window.addEventListener('pointerup', trackPointerUp, true);
    window.addEventListener('pointercancel', trackPointerUp, true);
    return () => {
      window.removeEventListener('pointerdown', trackPointerDown, true);
      window.removeEventListener('pointerup', trackPointerUp, true);
      window.removeEventListener('pointercancel', trackPointerUp, true);
      activePointers.clear();
    };
  }, []);
  /**
   * The node type a held 1 / 2 / 3 drops on the next empty-canvas click
   * (CONSTANT_KEY_TYPES), or null; set and cleared by the bare canvas keys.
   * `placeTileRef` reaches the placement path, declared further down.
   */
  const heldConstRef = useRef<string | null>(null);
  const placeTileRef = useRef<PlaceTilePayload | null>(null);
  /**
   * A click on the empty canvas. Closes the context menu and the socket-label
   * peek — and, since the per-material Output split, glides to an Output when
   * the press landed on that node's decorative preview WIRE. With 1, 2 or 3
   * held it drops that constant at the click instead.
   *
   * React Flow's own `onPaneClick` rather than a listener of our own, because
   * it is the only signal that already knows all three things a hand-rolled one
   * would have to re-derive: a marquee did NOT just end (`selectionInProgress`
   * suppresses the click), no connection is in progress, and the press landed
   * on the PANE rather than on a node card — so a wire running underneath a
   * card is correctly not clickable there. Nothing is eaten either: both of the
   * original calls still run first, and React Flow clears the selection after
   * this returns whatever we do.
   *
   * The button test is belt-and-braces — `click` does not fire for the middle
   * button (that is `auxclick`), so a middle-drag pan cannot reach this — and
   * it keeps a future non-primary path from gliding by accident.
   */
  const onPaneClick = useCallback((event: { clientX: number; clientY: number; button?: number }) => {
    closeContextMenu();
    setPeekNodeId(null);
    if ((event.button ?? 0) !== 0) return;
    // 1 / 2 / 3 held: drop a Float / Vec2 / Vec3 exactly here (Unreal's
    // constants; the key is tracked by the bare canvas keys below). Through
    // the ONE placement path as a drop at this point, so it is never
    // scattered — and logged as a plain add, not a palette drop.
    const constType = heldConstRef.current;
    if (constType) {
      placeTileRef.current?.({ kind: 'node', nodeType: constType }, event.clientX, event.clientY, false, true);
      return;
    }
    // The wires' live endpoints, published per frame by PreviewLink — the same
    // numbers its hover test uses, so what lit up is what answers the click.
    const hit = pickLivePreviewWire(event.clientX, event.clientY);
    if (!hit) return;
    focusNode(fitView, useAppStore.getState().nodes, hit.wire.id);
  }, [closeContextMenu, fitView]);

  /**
   * The cost pill's total doubles as "take me to the Output" — the number is
   * this shader's price and the Output node is where it is spent (the DRIVING
   * Raymarch Output when one drives — `costFocusId`), so the same
   * "take me to it" glide the Output's palette tile and Add-node row already
   * perform (outputFocus.ts, same framing so all three land identically).
   *
   * With SEVERAL sinks it CYCLES (owner decision D4): the first press lands
   * where the points are spent, and every press after that walks the stable
   * order. With ONE it keeps the plain glide — a second press that re-glides to
   * where the view already is reads as a dead control, which is the very rule
   * this pill follows when it renders as an inert `<span>` with nothing to
   * focus.
   *
   * The order is rebuilt at CLICK time from `getState()`, never from the render's
   * `nodes`: the callback then stays stable across every drag frame, cannot hold
   * a deleted id, and cannot be reordered by `liftChildrenAfterParents` splicing
   * a node into a new array slot (`outputCycleOrder` sorts by position, not by
   * array order, for the same reason).
   *
   * The cursor is a `useRef`, not `useState`: state would give the handler a new
   * identity per press and re-render the memo'd CostBar for a value it does not
   * display. It holds the last-focused ID rather than an index — the order is
   * rebuilt each press, so an index into a list that has since changed length
   * names an arbitrary node.
   */
  const outputCycleRef = useRef<string | null>(null);
  /**
   * The rails' two requests (either pane's).
   *
   * The 3D preview is a sibling React tree with no `fitView` of its own and no
   * business calling `addNode`, so it asks; the canvas rail asks the same way
   * so there is one path rather than two that can drift.
   *
   * The ADD reuses the Add-node menu's own Output shape verbatim — a fresh
   * INACTIVE node, `addNode` for the single history entry and the reviewed
   * `evalLog('node-add')` chokepoint — and places it at the canvas centre,
   * where Shift+A puts one. It is the graph's FIRST Output, so it becomes the
   * active sink by the historical rule with no flag written.
   */
  useEffect(() => {
    const onFocus = (e: Event) => {
      const id = focusRequestId(e);
      if (id) focusNode(fitView, useAppStore.getState().nodes, id);
    };
    const onAdd = () => {
      const { nodes: nodesNow, addNode } = useAppStore.getState();
      // Never a SECOND one: the hollow socket is the empty state, and a race
      // (two clicks, or a node added between the event and this handler) must
      // not mint an Output the rail was not offering.
      if (nodesNow.some((n) => n.data.registryType === 'output')) return;
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return;
      const id = generateId();
      addNode({
        id,
        type: 'output',
        position: screenToFlowPosition({
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        }),
        data: { registryType: 'output', label: 'Output', cost: 0 },
      } as AppNode);
      requestAnimationFrame(() => {
        focusNode(fitView, useAppStore.getState().nodes, id);
      });
    };
    window.addEventListener(RAIL_FOCUS_EVENT, onFocus);
    window.addEventListener(RAIL_ADD_OUTPUT_EVENT, onAdd);
    return () => {
      window.removeEventListener(RAIL_FOCUS_EVENT, onFocus);
      window.removeEventListener(RAIL_ADD_OUTPUT_EVENT, onAdd);
    };
  }, [fitView, screenToFlowPosition]);

  const focusOutput = useCallback(() => {
    const { nodes: nodesNow, edges: edgesNow } = useAppStore.getState();
    const order = outputCycleOrder(nodesNow);
    const id = order.length < 2
      ? costFocusId(nodesNow, edgesNow)
      : outputCycleRef.current === null
        ? (costFocusId(nodesNow, edgesNow) ?? nextOutputFocus(order, null))
        : nextOutputFocus(order, outputCycleRef.current);
    outputCycleRef.current = id;
    if (id) focusNode(fitView, nodesNow, id);
  }, [fitView]);
  /** …but only offered while there IS one. The user can delete the Output, and
   *  a visible control that silently does nothing reads as the app being
   *  broken — the lesson the Output tile's own redirect is built around. */
  const hasOutput = useMemo(() => costFocusId(nodes, edges) != null, [nodes, edges]);
  /** Does a press CYCLE, or just glide? The pill's own title says which, so the
   *  control describes what it will do rather than leaving a second press to
   *  be discovered. Derived from the render's nodes, like `hasOutput`. */
  const outputCycles = useMemo(() => outputCycleOrder(nodes).length > 1, [nodes]);
  const viewportSaveRef = useRef(0);
  /**
   * Record the viewport, trailing-debounced.
   *
   * `onMoveEnd` looks like it fires once per gesture, and for React Flow's own
   * pan/zoom it does — but the custom trackpad and two-finger paths below drive
   * the canvas by calling `setViewport` imperatively per pointermove, and each
   * of those is a complete d3-zoom start/zoom/end cycle. Without the debounce
   * that is a localStorage write per frame for the whole gesture.
   *
   * Programmatic moves report through here too, which is deliberate: `fitView`
   * after an import, NEW, or a Work-folder load re-aims the memory at the graph
   * that is now on screen, so nothing has to remember to clear it.
   */
  const rememberViewport = useCallback((_: unknown, vp: StoredViewport) => {
    setCanvasBusy(false);
    window.clearTimeout(viewportSaveRef.current);
    viewportSaveRef.current = window.setTimeout(
      () => writeStoredViewport(vp),
      VIEWPORT_SAVE_DEBOUNCE_MS,
    );
  }, []);
  // A pending write is dropped on unmount rather than fired: the only way this
  // component unmounts is the page going away, and the last committed viewport
  // is already good enough to come back to.
  useEffect(() => () => window.clearTimeout(viewportSaveRef.current), []);

  // Disable the bar's zoom buttons at the zoom limits, mirroring the selector
  // React Flow's own <Controls> used before this bar replaced it.
  const { minZoomReached, maxZoomReached } = useStore(
    useShallow((s: ReactFlowState) => ({
      minZoomReached: s.transform[2] <= s.minZoom,
      maxZoomReached: s.transform[2] >= s.maxZoom,
    }))
  );

  // True while a two-finger touch navigation gesture (pan / pinch-zoom) is in
  // progress — lets the draw handler pause its stroke so a second finger
  // navigates instead of corrupting the ink. Only ever set on coarse pointers.
  const twoFingerNavRef = useRef(false);
  // Coarse pointer = touch/pen (e.g. iPad). Drives the touch interaction model:
  // ONE finger manipulates (drag nodes/edges, drag empty canvas = selection
  // box, tap selects), TWO fingers navigate
  // (pan + pinch-zoom), long-press opens the menu. A mouse keeps the desktop
  // model (panOnDrag={[1,2]}, double-tap-drag pan) completely intact.
  //
  // NB matchMedia('(pointer: coarse)') is unreliable as the SOLE signal on
  // iPad: with a trackpad/Magic Keyboard paired the primary pointer reports
  // fine — though on a bare iPad the coarse query DOES match, which is why
  // the @media (pointer: coarse) CSS sizing layer is live there. navigator.
  // maxTouchPoints is the signal that holds across all configurations (iPad
  // reports 5 even in desktop mode) — the same trick tslToPreviewHTML already
  // uses. `any-pointer` catches touch even when the primary pointer is a
  // paired trackpad. The CSS layer deliberately keys on the STATIC primary-
  // pointer query while this JS model uses the broader dynamic signal — the
  // divergence is intentional (sizing follows the device class, interaction
  // follows the pointer actually in use).
  //
  // A touch the browser says it cannot produce (TOUCH_UNDETECTED: Steam
  // Frame's controller laser) keeps the DESKTOP model. Its touch is a pointer
  // standing in for a mouse, and it has no second finger to navigate with
  // (touchAsMouse.ts).
  const [isCoarsePointer, setIsCoarsePointer] = useState(() => {
    if (typeof navigator !== 'undefined' && (navigator.maxTouchPoints ?? 0) > 0) return true;
    if (TOUCH_UNDETECTED || typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(any-pointer: coarse)').matches || window.matchMedia('(pointer: coarse)').matches;
  });
  useEffect(() => {
    // Adapt to the device actually in use: a mouse/trackpad → desktop model, a
    // finger/pen → touch model. Only flips on a real change (React bails on an
    // equal value), and a single gesture is always one pointer type, so this
    // never re-renders mid-drag. Keeps a hybrid device (iPad + Magic Keyboard,
    // or a touchscreen laptop) correct for whichever input the user reaches for.
    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' || (e.pointerType === 'touch' && TOUCH_UNDETECTED)) setIsCoarsePointer(false);
      else if (e.pointerType === 'touch' || e.pointerType === 'pen') setIsCoarsePointer(true);
    };
    window.addEventListener('pointerdown', onPointerDown, { capture: true });
    return () => window.removeEventListener('pointerdown', onPointerDown, { capture: true } as EventListenerOptions);
  }, []);

  // Copy/paste clipboard
  const clipboardRef = useRef<AppNode[]>([]);

  useEffect(() => {
    // The view centre the last paste was aimed at, and how many pastes in a
    // row hit it: a repeated Ctrl+V without moving the view steps each copy
    // PASTE_STEP further, or every copy would land exactly on the one before.
    let lastPaste: { x: number; y: number; n: number } | null = null;

    /**
     * Clone nodes + their internal edges, deselect originals, select clones.
     * `toView` centres the set in the view (paste); otherwise it lands +30
     * beside the source (duplicate) — see pastePlacement.ts. The clones
     * land later (the image-budget notice's "Add anyway") or never (Cancel).
     */
    function pasteNodes(sourceNodes: AppNode[], toView: boolean): void {
      const store = useAppStore.getState();
      const idMap = new Map<string, string>();

      if (sourceNodes.length === 0) return;

      let target: { x: number; y: number } | null = null;
      let landed: { x: number; y: number; n: number } | null = null;
      const rect = toView ? canvasRef.current?.getBoundingClientRect() : undefined;
      if (rect && rect.width > 0 && rect.height > 0) {
        const c = screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
        const n = lastPaste && Math.hypot(lastPaste.x - c.x, lastPaste.y - c.y) < 1 ? lastPaste.n + 1 : 0;
        landed = { x: c.x, y: c.y, n };
        target = { x: c.x + n * PASTE_STEP, y: c.y + n * PASTE_STEP };
      }
      const spots = pastedSpots(sourceNodes, store.nodes, target);

      for (const node of sourceNodes) idMap.set(node.id, generateId());
      // A Portal Out's `link` is a node id too: pasted WITH its entrance it
      // follows the copy, pasted alone it stays an exit of the live portal.
      // A copied entrance is a NEW portal, so it takes a free name ("name 2")
      // and the exits copied with it cache that (utils/portalNames.ts).
      const clones = renameCopiedEntrances(remapTunnelLinks(sourceNodes.map((node) => {
        const cloned = cloneNodeSharingPayloads(node);
        // A pasted output node arrives INACTIVE: the clone must not carry the
        // active flag off the original (several outputs may coexist, exactly
        // one active — utils/sdfPartition.ts). The original keeps driving.
        delete (cloned.data as Record<string, unknown>).activeOutput;
        cloned.id = idMap.get(node.id)!;
        const spot = spots.get(node.id)!;
        cloned.position = spot.position;
        // A member pasted WITH its group belongs to the group's clone, not to
        // the original frame.
        const parentId = spot.parentId === undefined ? undefined : (idMap.get(spot.parentId) ?? spot.parentId);
        if (parentId === undefined) delete cloned.parentId;
        else cloned.parentId = parentId;
        cloned.selected = true;
        return cloned;
      }), idMap, 'keep'), store.nodes);

      const sourceIds = new Set(sourceNodes.map((n) => n.id));
      const edgeClones: AppEdge[] = store.edges
        .filter((e) => sourceIds.has(e.source) && sourceIds.has(e.target))
        .map((e) => {
          const cloned = structuredClone(e);
          cloned.source = idMap.get(e.source) ?? e.source;
          cloned.target = idMap.get(e.target) ?? e.target;
          cloned.id = generateEdgeId(
            cloned.source,
            cloned.sourceHandle ?? 'out',
            cloned.target,
            cloned.targetHandle ?? 'in',
          );
          return cloned;
        });

      // Reads LIVE state: `proceed` may run after the graph has moved on. The
      // clones are independent copies, so they still land if their sources
      // were deleted while the notice was open.
      const commit = () => {
        const live = useAppStore.getState();
        live.pushHistory();
        live.setNodes([...live.nodes.map((n) => ({ ...n, selected: false })), ...clones] as AppNode[]);
        live.setEdges([...live.edges, ...edgeClones] as AppEdge[]);
        if (landed) lastPaste = landed;
      };

      // The project image budget, counted on every path that ADDS a payload
      // (utils/imageNode.ts exceedsImageBudget). A paste with no images is
      // never refused, and a refusal pushes no undo entry.
      if (exceedsImageBudget(store.nodes, clones, store.ignoreImageLimits)) {
        const who = imageNodesForNotice(clones);
        store.enqueueLimitNotice({
          id: generateId(),
          kind: 'image-total-cap',
          ...(who.count === 1 && who.fileName ? { fileName: who.fileName } : {}),
          ...(who.count > 1 ? { nameFallback: 'these-images' as const } : {}),
          proceed: commit,
        });
        return;
      }
      commit();
    }

    const handler = (e: KeyboardEvent) => {
      // Skip if the user is typing. Both of this file's window-level key
      // handlers ask the ONE shared predicate (utils/isTypingTarget) so they
      // cannot answer differently — this one owns Delete and Cmd+D, and while
      // it knew only INPUT/TEXTAREA a focused on-canvas `<select>` (the Audio
      // Input node's source picker) deleted the selection. It deliberately
      // does NOT cover the input types that consume no character: a Slider
      // node IS an `<input type="range">`, so Delete there means "delete this
      // node", not "do nothing".
      if (isTypingTarget(e.target)) return;
      // …and nothing reaches the graph behind an open dialog (useKeyboardNav's
      // guard, verbatim). Four dialogs handle only Escape and focus a plain
      // panel div, so with one open Cmd+D duplicated and Backspace deleted the
      // selection behind it (measured 2026-10-11).
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      // …nor under a Branch-out wire following the pointer (branchOut.ts,
      // which also stops these keys at the window): an X or Cmd+V there
      // rewrote the graph the pending wire was about to connect into.
      if (branchOutActive()) return;

      // Esc leaves draw mode (before any accelerator).
      if (e.key === 'Escape' && useAppStore.getState().drawToolActive) {
        useAppStore.getState().setDrawToolActive(false);
        return;
      }

      // …and puts a held-open set of socket labels away. Below draw mode, so
      // one Escape does one thing; it does not return, because Escape is a
      // dismissal key and anything else listening for it still gets its turn.
      if (e.key === 'Escape') {
        setPeekNodeId(null);
        // …and leaves Preview mode, for the same reason and with the same
        // no-return: a dismissal key does every dismissal it can.
        useAppStore.getState().setNodePreview(null);
      }

      const mod = e.metaKey || e.ctrlKey;
      // Normalized so Caps Lock (which reports 'C' rather than 'c') doesn't
      // silently break every accelerator below.
      const key = e.key.toLowerCase();

      // Ctrl+C — copy selected nodes
      if (mod && key === 'c') {
        const selected = useAppStore.getState().nodes.filter((n) => n.selected);
        if (selected.length > 0) {
          clipboardRef.current = cloneNodesSharingPayloads(selected);
        }
      }

      // Ctrl+V — paste copied nodes
      if (mod && key === 'v') {
        if (clipboardRef.current.length === 0) return;
        e.preventDefault();
        pasteNodes(clipboardRef.current, true);
      }

      // Ctrl+G — group selected nodes (Ctrl+Shift+G ungroups the selected group)
      if (mod && key === 'g') {
        e.preventDefault();
        const store = useAppStore.getState();
        const selected = store.nodes.filter((n) => n.selected);
        if (e.shiftKey) {
          // Ungroup any selected group nodes
          for (const n of selected) {
            if (n.type === 'group') store.ungroup(n.id);
          }
        } else {
          // Group selected non-group nodes
          const groupable = selected.filter((n) => n.type !== 'group');
          if (groupable.length >= 2) {
            store.groupSelection(groupable.map((n) => n.id));
          }
        }
        return;
      }

      // Ctrl+D — duplicate selected
      if (mod && key === 'd') {
        const selected = useAppStore.getState().nodes.filter((n) => n.selected);
        if (selected.length === 0) return;
        e.preventDefault();
        clipboardRef.current = cloneNodesSharingPayloads(selected);
        pasteNodes(selected, false);
      }

      // Delete / Backspace / X — remove selected nodes and/or edges (X mimics Blender's delete)
      if (
        e.key === 'Delete' ||
        e.key === 'Backspace' ||
        (key === 'x' && !mod && !e.altKey)
      ) {
        const store = useAppStore.getState();
        const selectedNodes = store.nodes.filter((n) => n.selected);
        const selectedEdges = store.edges.filter((edge) => edge.selected);
        if (selectedNodes.length === 0 && selectedEdges.length === 0) return;
        e.preventDefault();

        const selectedNodeIds = new Set(selectedNodes.map((n) => n.id));
        const selectedEdgeIds = new Set(selectedEdges.map((edge) => edge.id));
        // Eval telemetry: this deletion path bypasses store.removeNode/
        // removeEdge (it rewrites via setNodes/setEdges), so it logs its own.
        for (const n of selectedNodes) {
          evalLog('node-remove', {
            nodeType: (n.data as { registryType?: string })?.registryType ?? n.type ?? 'unknown',
            how: 'delete-key',
          });
        }
        for (let i = 0; i < selectedEdges.length; i++) evalLog('edge-disconnect', { how: 'delete-key' });

        // ONE undo entry for the whole delete, however many groups it
        // dissolves. `ungroup` pushes its own history, so a bare pushHistory
        // here recorded N+1 entries for a selection holding N groups: the
        // first Cmd+Z restored a snapshot byte-identical to the one before it
        // (an undo that visibly does nothing reads as broken) and the rest
        // walked back through half-dissolved graphs the user never authored.
        // The bracket snapshots once up front and every pushHistory inside it
        // bails. The early-return guards stay OUTSIDE it — beginInteraction
        // costs an entry and clears `future` even for an empty body.
        asOneHistoryEntry(() => {
          // Deleting a group should dissolve it, not orphan its children with
          // a dangling parentId. Lift them out first, then proceed with the
          // normal deletion path so the rest of the selection is removed too.
          const deletedGroups = selectedNodes.filter((n) => n.type === 'group');
          for (const g of deletedGroups) store.ungroup(g.id);

          // Re-read nodes/edges since ungroup may have mutated them.
          const { nodes: currentNodes, edges: currentEdges } = useAppStore.getState();
          if (selectedNodeIds.size > 0) {
            store.setNodes(currentNodes.filter((n) => !selectedNodeIds.has(n.id)) as AppNode[]);
          }
          // Splice-delete: bridge outgoing edges of deleted nodes onto their
          // first connected input's upstream, then drop the user's explicitly
          // selected edges. Chain deletes (X→A→B→C with A and B selected)
          // resolve across the whole deleted run to produce X→C — a deleted
          // Branch's wires out are fed from its trunk's source again.
          const afterBridge = bridgeEdgesAcrossDeletedNodes(
            currentEdges as AppEdge[],
            selectedNodeIds,
          );
          store.setEdges(afterBridge.filter((e) => !selectedEdgeIds.has(e.id)));
        });
      }

      // M — mute / unmute the selected nodes (Blender's M; utils/nodeMute.ts).
      // Each node flips on its own, as in Blender. Guarded like X: plain M
      // only, and the typing / open-dialog guards above. A sink, a frame and a
      // note cannot be muted, so they are left out. One node goes through
      // updateNodeData as it is (one undo entry, the study's `node-edit`
      // chokepoint); several share ONE undo entry.
      if (key === 'm' && !mod && !e.altKey && !e.shiftKey) {
        const store = useAppStore.getState();
        const targets = store.nodes.filter((n) => n.selected && canMuteNode(n));
        if (targets.length === 0) return;
        e.preventDefault();
        const flip = () => {
          for (const n of targets) store.updateNodeData(n.id, { muted: isMutedNode(n) ? undefined : true });
        };
        if (targets.length === 1) flip();
        else asOneHistoryEntry(flip);
      }
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [screenToFlowPosition]);

  // Track the dragged node's start position so we can detect "no real movement" clicks.
  const dragStartPosRef = useRef<{ x: number; y: number } | null>(null);
  // Track the edge currently highlighted for drop-on-edge insertion.
  const highlightedEdgeRef = useRef<string | null>(null);

  /** Remove the CSS highlight class from the currently highlighted edge (if any). */
  const clearEdgeHighlight = useCallback(() => {
    if (highlightedEdgeRef.current) {
      for (const el of edgeHighlightEls(highlightedEdgeRef.current)) el.classList.remove('fs-edge-drop-target');
      highlightedEdgeRef.current = null;
    }
  }, []);

  /**
   * ALT/⌥+DRAG pulls the dragged nodes OUT of their chains (Blender's "move
   * and detach links"; utils/nodeMute.ts `detachEdges`): every wire between a
   * dragged node and one that stays goes, and the chain closes up behind it
   * through the node's pass-through input — the wire a mute would read. Armed
   * at drag start, DONE once the node has really moved (an Alt+click is
   * Preview mode, and a jittery one must not cut wires), in ONE undo entry
   * with whatever the drop then does (drag-connect, a splice onto another
   * wire). Frames and notes are never pulled: they sit in no chain.
   */
  const altDetachRef = useRef<{ ids: Set<string>; done: boolean; pushed: boolean } | null>(null);

  /**
   * A BRANCH dragged onto an INPUT (owner, 2026-11-24; branchDrop.ts): the
   * input socket its dot is over — the nearest one of another node within
   * the connection radius — and whether it may be wired there. A valid one
   * is lit the way drag-connect lights its socket (`fs-connect-socket`, its
   * node lifted by `fs-connect-front`), imperatively, as that preview is.
   * Released over one, the drag ends in `dropBranchOnInput`.
   */
  const branchDropRef = useRef<{ knotId: string; socket: InputSocket; valid: boolean } | null>(null);
  const clearBranchDrop = useCallback(() => {
    const cur = branchDropRef.current;
    if (!cur) return;
    branchDropRef.current = null;
    if (!cur.valid) return;
    const node = nodeEl(cur.socket.nodeId);
    handleEl(node, 'target', cur.socket.handleId)?.classList.remove('fs-connect-socket');
    node?.classList.remove('fs-connect-front');
    nodeEl(cur.knotId)?.classList.remove(BRANCH_DROP_DRAGGED_CLASS);
  }, []);
  const updateBranchDrop = useCallback((knotId: string) => {
    const knot = getInternalNode(knotId);
    if (!knot) {
      clearBranchDrop();
      return;
    }
    const center = {
      x: knot.internals.positionAbsolute.x + (knot.measured?.width ?? KNOT_SIZE) / 2,
      y: knot.internals.positionAbsolute.y + (knot.measured?.height ?? KNOT_SIZE) / 2,
    };
    // Every mounted input socket of a shown node, from React Flow's measured
    // handle bounds (what a dragged wire snaps to) — never the DOM.
    const sockets: InputSocket[] = [];
    for (const n of flowStore.getState().nodeLookup.values()) {
      if (n.id === knotId || isCollapsedMember(n.internals.userNode as AppNode)) continue;
      const bounds = n.internals.handleBounds?.target;
      if (!bounds) continue;
      const p = n.internals.positionAbsolute;
      for (const h of bounds) {
        if (h.id == null) continue;
        sockets.push({ nodeId: n.id, handleId: h.id, x: p.x + h.x + h.width / 2, y: p.y + h.y + h.height / 2 });
      }
    }
    const { nodes, edges } = useAppStore.getState();
    const socket = branchDropSocket(center, sockets, knotId, CONNECTION_RADIUS, edges);
    const prev = branchDropRef.current;
    // The same socket as last frame: its refusal cannot have changed mid-drag,
    // but its marks may have been erased — put them back.
    if (prev && socket && prev.knotId === knotId && prev.socket.nodeId === socket.nodeId && prev.socket.handleId === socket.handleId) {
      markBranchDrop(prev);
      return;
    }
    clearBranchDrop();
    if (!socket) return;
    const next = { knotId, socket, valid: branchDropRefusal(nodes, edges, knotId, socket) === null };
    branchDropRef.current = next;
    markBranchDrop(next);
  }, [flowStore, getInternalNode, clearBranchDrop]);

  // Capture the start position; defer the history push to onNodeDragStop
  // (so click-only "drags" don't pollute the undo buffer with no-op snapshots).
  const onNodeDragStart = useCallback((event: React.MouseEvent, node: AppNode, dragged: AppNode[]) => {
    // The drag can wander over the 3D preview; see setCanvasBusy.
    setCanvasBusy(true);
    dragStartPosRef.current = { x: node.position.x, y: node.position.y };
    dragStartsRef.current.clear();
    // A Portal end only MOVES under Alt: pulled out, `detachEdges` would close
    // its chain up THROUGH the hidden link and draw the long wire back.
    const pulled = event.altKey
      ? (dragged.length > 0 ? dragged : [node]).filter(
        (n) => n.type !== 'group' && n.type !== 'note' && !isTunnelIn(n) && !isTunnelOut(n),
      )
      : [];
    altDetachRef.current = pulled.length > 0
      ? { ids: new Set(pulled.map((n) => n.id)), done: false, pushed: false }
      : null;
    // A drag-connect preview forces tooltips of its own; a leftover tap-shown
    // label next to them would muddy which socket the drop will commit to.
    clearSocketTapTooltip();
  }, []);

  // --- Drag-connect preview (drag a node ONTO a node to wire them) ---
  // Imperative DOM highlight + tooltip, same pattern as the drop-on-edge edge
  // highlight: classes and a floating label are cheaper than re-rendering the
  // graph 60×/s mid-drag. The ref holds the plan the drop will commit.
  const connectPreviewRef = useRef<DragConnectPlan | null>(null);

  const clearConnectPreview = useCallback(() => {
    const plan = connectPreviewRef.current;
    if (!plan) return;
    const hoverId = plan.mode === 'feed-hover' ? plan.target : plan.source;
    const target = nodeEl(plan.target);
    nodeEl(hoverId)?.classList.remove('fs-connect-target');
    handleEl(target, 'target', plan.targetHandle)?.classList.remove('fs-connect-socket');
    target?.classList.remove('fs-connect-front');
    connectPreviewRef.current = null;
  }, []);

  /** Show (or move) the drag-connect preview for `plan`: ring the hovered node
   *  and the chosen input socket. The socket's OWN name tooltip is activated by
   *  the `.fs-connect-socket` class (see TypedHandle.css), which also moves it
   *  to the LEFT of the socket, outside the card, behind a thick arrow
   *  pointing at the socket — no custom tooltip is drawn. */
  const showConnectPreview = useCallback(
    (plan: DragConnectPlan) => {
      const prev = connectPreviewRef.current;
      const same =
        prev &&
        prev.source === plan.source &&
        prev.sourceHandle === plan.sourceHandle &&
        prev.target === plan.target &&
        prev.targetHandle === plan.targetHandle;
      if (!same) clearConnectPreview();
      // The classes are (re)applied even for an unchanged plan: classList.add
      // is idempotent, and a React className rewrite on the handle mid-preview
      // (any state-driven re-render — e.g. TypedHandle's tap-tooltip flipping
      // under simultaneous pen+touch input) would otherwise wipe the ring for
      // the rest of the hover while the drop still commits the plan.
      const hoverId = plan.mode === 'feed-hover' ? plan.target : plan.source;
      const target = nodeEl(plan.target);
      nodeEl(hoverId)?.classList.add('fs-connect-target');
      handleEl(target, 'target', plan.targetHandle)?.classList.add('fs-connect-socket');
      // Lift the node that OWNS the target socket above the other, so the ringed
      // socket + its tooltip are never hidden: feed-hover raises the hovered
      // node (dragged node slides underneath); feed-dragged raises the dragged
      // node (its own input is the target).
      target?.classList.add('fs-connect-front');
      connectPreviewRef.current = plan;
    },
    [clearConnectPreview],
  );

  /**
   * Drag-connect preview for a palette tile in flight (HTML5 dragover or the
   * touch tileDrag move stream). The node doesn't exist yet, so it plans as a
   * PHANTOM: def-derived handle ids all sitting at the cursor — the hover
   * starts on the hovered node's main input and vertical tile movement steps
   * through its inputs exactly as a node drag does (dragConnect.ts), while the
   * tile side always offers its MAIN port (its sockets have no geometry to
   * step through; for a not-yet-created node that is its first free one,
   * matching what a drop-on-edge splice of the same tile would pick — see
   * edgeSplice.ts). Returns whether
   * the cursor is over a node body at all, so the caller can suppress the
   * drop-on-edge preview (never-both rule, same as node drags).
   */
  const previewTileConnect = useCallback(
    (payload: TilePayload, clientX: number, clientY: number): boolean => {
      if (payload.kind !== 'node') {
        clearConnectPreview();
        return false;
      }
      const def = NODE_REGISTRY.get(payload.nodeType);
      if (!def) {
        clearConnectPreview();
        return false;
      }
      const pos = screenToFlowPosition({ x: clientX, y: clientY });
      const store = useAppStore.getState();
      const boxes = connectTargetBoxes(TILE_PHANTOM_ID, store.nodes, store.edges);
      const hoverId = pickDropTargetNode(pos.x, pos.y, boxes);
      const hoverBox = hoverId ? boxes.find((b) => b.id === hoverId) : undefined;
      if (!hoverBox) {
        clearConnectPreview();
        return false;
      }
      const hi = getInternalNode(hoverBox.id);
      const hoverNode = store.nodes.find((n) => n.id === hoverBox.id);
      if (!hi || !hoverNode) {
        clearConnectPreview();
        return true;
      }
      // The wires AS DRAWN plus each Portal's hidden link (utils/passThrough.ts):
      // folded, a Branch's input reads free and a loop through a Portal hides.
      const logicalEdges = topologyEdges(store.nodes, unwrapGroupsOnly(store.nodes, store.edges));
      const phantomMain = primaryInputId(def);
      const phantomOperands = growsOperands(def);
      const phantomPorts = (ports: { id: string }[]): ConnectHandle[] =>
        ports.map((p) => ({
          id: p.id,
          cx: pos.x,
          cy: pos.y,
          ...(p.id === phantomMain ? { primary: true } : {}),
          ...(phantomOperands ? { spare: true } : {}),
        }));
      const endpoints: DragConnectEndpoints = {
        draggedId: TILE_PHANTOM_ID,
        hoverId: hoverBox.id,
        draggedCenterX: pos.x,
        hoverCenterX: hoverBox.x + hoverBox.w / 2,
        draggedCenterY: pos.y,
        hoverCenterY: hoverBox.y + hoverBox.h / 2,
        hoverHeight: hoverBox.h,
        draggedInputs: phantomPorts(def.inputs),
        draggedOutputs: phantomPorts(def.outputs),
        hoverInputs: mountedHandles(hi, 'target', logicalEdges),
        hoverOutputs: mountedHandles(hi, 'source', logicalEdges),
      };
      // The previous frame's plan carries the vertical step (dragConnect.ts).
      const plan = planDragConnect(endpoints, logicalEdges, connectPreviewRef.current);
      if (!plan) {
        clearConnectPreview();
        return true;
      }
      showConnectPreview(plan);
      return true;
    },
    [
      screenToFlowPosition,
      getInternalNode,
      clearConnectPreview,
      showConnectPreview,
    ],
  );

  /**
   * Snap a just-created tile node beside the peer it connected to, then make
   * room (same overlap cascade as node-drag connects). Deferred two frames —
   * React Flow hasn't measured the new node's handles at drop time. No
   * history push: it rides addNode's entry, so undo reverses
   * add + connect + snap + cascade together.
   */
  const scheduleTileConnectSnap = useCallback(
    (nodeId: string, plan: DragConnectPlan) => {
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const store = useAppStore.getState();
          const hoverId = plan.mode === 'feed-hover' ? plan.target : plan.source;
          const di = getInternalNode(nodeId);
          const hi = getInternalNode(hoverId);
          const node = store.nodes.find((n) => n.id === nodeId);
          if (!di || !hi || !node) return;
          const { dx, dy } = connectSnapOffset(plan, di, hi);
          const abs = nodeAbsolutePos(node, store.nodes);
          const shifts = resolveOverlapCascade(
            makeRoomBoxes(store.nodes, nodeId, { x: abs.x + dx, y: abs.y + dy }, hoverId, store.edges),
          );
          if (!dx && !dy && shifts.length === 0) return;
          // Same position→membership reconciliation as the node-drag path:
          // the snapped node and every cascade-shifted neighbor re-derive
          // their group parent from where they actually landed.
          const shiftById = new Map(shifts.map((s) => [s.id, s]));
          const newParents = new Set<string>();
          const next: AppNode[] = store.nodes.map((n) => {
            const s = n.id === nodeId ? { dx, dy } : shiftById.get(n.id);
            if (!s) return n;
            const { node: moved, targetGroupId: g, parentChanged: pc } =
              reparentedNode(n, store.nodes, n.position.x + s.dx, n.position.y + s.dy);
            if (pc && g) newParents.add(g);
            return moved;
          });
          liftChildrenAfterParents(next, newParents);
          store.setNodes(next);
        }),
      );
    },
    [getInternalNode],
  );

  /**
   * Commit a connection: single-input enforcement, edge add, hidden-socket
   * exposure, and the image→normal colorSpace flip. History is the CALLER's
   * responsibility — wire drags (onConnect) and drag-connect drops
   * (onNodeDragStop) each bracket it under their own single pushHistory.
   */
  const applyConnection = useCallback(
    (connection: Connection) => {
      // Single-input enforcement + the hidden-socket exposure live in
      // `connectNodes` (edgeInsert.ts), shared with the add-node menu's
      // wire-drop connect — which used to restate neither and so could
      // double-feed an input and point an edge at a handle that never mounts.
      connectNodes(
        connection.source,
        connection.sourceHandle,
        connection.target,
        connection.targetHandle,
      );

      // Eval telemetry: this is the ONE connect path (wire drops, drag-connect
      // and tile drag-connect all funnel here), so one call covers them all.
      // Gated so normal sessions don't pay the two node scans for a log call
      // that would be dropped (evalLog's own guard covers only the call).
      if (isEvalSessionActive()) {
        const ns = useAppStore.getState().nodes;
        const typeOf = (id: string | null): string => {
          const n = ns.find((x) => x.id === id);
          return (n?.data as { registryType?: string } | undefined)?.registryType ?? n?.type ?? 'unknown';
        };
        evalLog('edge-connect', {
          sourceType: typeOf(connection.source),
          targetType: typeOf(connection.target),
          targetHandle: connection.targetHandle ?? '',
        });
      }

      // Auto-linearize an image that now reaches a Normal socket (normalMapFlip.ts),
      // written here under the caller's single pushHistory: one undo reverses
      // the connect and the flip together.
      const { nodes, edges: liveEdges } = useAppStore.getState();
      const flipId = imageToLinearize(nodes, liveEdges, connection);
      if (flipId !== null) {
        useAppStore.getState().setNodes(
          nodes.map((n) =>
            n.id === flipId
              ? { ...n, data: { ...n.data, values: { ...getNodeValues(n), colorSpace: 'data' } } }
              : n,
          ) as AppNode[],
        );
      }
    },
    [setEdges],
  );

  /** Set or clear the CSS highlight on the nearest candidate edge. */
  const updateEdgeHighlight = useCallback(
    (bestId: string | null) => {
      if (bestId !== highlightedEdgeRef.current) {
        clearEdgeHighlight();
        if (bestId) {
          for (const el of edgeHighlightEls(bestId)) el.classList.add('fs-edge-drop-target');
          highlightedEdgeRef.current = bestId;
        }
      }
    },
    [clearEdgeHighlight],
  );

  // Drag preview: hovering another node's BODY proposes a drag-connect
  // (highlight + socket tooltip); otherwise fall back to the drop-on-edge
  // nearest-edge highlight.
  const onNodeDrag = useCallback(
    (_event: React.MouseEvent, rfDragged: AppNode, draggedNodes: AppNode[]) => {
      // Alt+drag: pull the dragged nodes out of their chains, once, as soon as
      // the drag is a real move (altDetachRef). The history entry is pushed
      // BEFORE the cut so one undo restores the wires; the drop skips its own.
      const detach = altDetachRef.current;
      const start = dragStartPosRef.current;
      if (detach && !detach.done && start) {
        const moved = Math.hypot(rfDragged.position.x - start.x, rfDragged.position.y - start.y);
        if (moved >= DRAG_HISTORY_THRESHOLD) {
          detach.done = true;
          const store = useAppStore.getState();
          const next = detachEdges(store.nodes, store.edges, detach.ids);
          if (next !== store.edges) {
            store.pushHistory();
            store.setEdges(next);
            detach.pushed = true;
          }
        }
      }
      // A Branch never drag-connects as a node does and never splices into
      // the wire it is dropped on (it would replace its own trunk): its one
      // drop gesture is ONTO AN INPUT (owner, 2026-11-24) — lit while its dot
      // is over one, alone in the drag (`updateBranchDrop`).
      if (isKnot(rfDragged)) {
        if (draggedNodes.length === 1 && !altDetachRef.current?.pushed) updateBranchDrop(rfDragged.id);
        else clearBranchDrop();
        return;
      }
      if (rfDragged.type === 'group' || rfDragged.type === 'note') return;

      const store = useAppStore.getState();
      const draggedNode = withStorePosition(rfDragged, store.nodes);
      // Visible size, not the measured box: cost-scaled cards render bigger,
      // so the tested point must be the center the user actually sees.
      const { w: nw, h: nh } = nodeVisualSize(draggedNode, store.edges);
      const absPos = nodeAbsolutePos(draggedNode, store.nodes);
      const cx = absPos.x + nw / 2;
      const cy = absPos.y + nh / 2;

      const boxes = connectTargetBoxes(draggedNode.id, store.nodes, store.edges);
      const hoverBox = (() => {
        const id = pickDropTargetNode(cx, cy, boxes);
        return id ? boxes.find((b) => b.id === id) : undefined;
      })();
      if (hoverBox) {
        // --- Drag-connect: single-node drags only (a multi-select clump has
        // no one "connecting" node). Wins over the drop-on-edge preview.
        if (draggedNodes.length === 1) {
          const hoverId = hoverBox.id;
          const di = getInternalNode(draggedNode.id);
          const hi = getInternalNode(hoverId);
          const hoverNode = store.nodes.find((n) => n.id === hoverId);
          // Plan against the LOGICAL graph: while a group is collapsed its
          // boundary edges are rewritten onto the group node, which would
          // contract all members into one vertex and fabricate cycles. Not
          // folded through Branches/Portals (topologyEdges): a Branch's input
          // must read as taken, and a loop through a Portal as a loop.
          const logicalEdges = topologyEdges(store.nodes, unwrapGroupsOnly(store.nodes, store.edges));
          const endpoints =
            di && hi && hoverNode
              ? {
                  draggedId: draggedNode.id,
                  hoverId,
                  draggedCenterX: cx,
                  hoverCenterX: hoverBox.x + hoverBox.w / 2,
                  draggedCenterY: cy,
                  hoverCenterY: hoverBox.y + hoverBox.h / 2,
                  hoverHeight: hoverBox.h,
                  draggedInputs: mountedHandles(di, 'target', logicalEdges, hoverId),
                  draggedOutputs: mountedHandles(di, 'source', logicalEdges),
                  hoverInputs: mountedHandles(hi, 'target', logicalEdges, draggedNode.id),
                  hoverOutputs: mountedHandles(hi, 'source', logicalEdges),
                }
              : null;
          // The previous frame's plan carries the vertical step: travel since
          // the hover began moves the ring from the main input (dragConnect.ts).
          const plan = endpoints
            ? planDragConnect(endpoints, logicalEdges, connectPreviewRef.current)
            : null;
          if (plan && endpoints && hoverNode) {
            clearEdgeHighlight();
            showConnectPreview(plan);
            return;
          }
        }
        // Over a node body with nothing to connect (nothing connectable, or a
        // multi-select clump) — suppress the edge preview too. The drop
        // suppresses splicing over any node body (overNodeBody in
        // onNodeDragStop), and splicing onto a wire hidden UNDER a node would
        // be a misfire anyway; showing a highlight here would promise an
        // insertion the drop never performs.
        clearConnectPreview();
        clearEdgeHighlight();
        return;
      }
      clearConnectPreview();

      // --- Drop-on-edge preview ---
      const def = NODE_REGISTRY.get(draggedNode.data.registryType);
      if (!def || def.inputs.length === 0 || def.outputs.length === 0) {
        clearEdgeHighlight();
        return;
      }
      const radius = DROP_ON_EDGE_RADIUS / getViewport().zoom;

      // A splice that would close a loop only a Portal's hidden link makes is
      // refused at the drop (edgeInsert.ts), so it is never previewed either.
      const near = findNearestEdge(cx, cy, store.edges, getInternalNode, radius, draggedNode.id);
      updateEdgeHighlight(
        near && !spliceClosesHiddenLoop(store.nodes, store.edges, draggedNode.id, near) ? near : null,
      );
    },
    [
      clearConnectPreview,
      showConnectPreview,
      clearEdgeHighlight,
      updateEdgeHighlight,
      getInternalNode,
      getViewport,
      updateBranchDrop,
      clearBranchDrop,
    ],
  );

  // Drop-on-edge: insert dragged node between source and target
  // + Anti-overlap: nudge dropped node so it doesn't sit on top of another
  const onNodeDragStop = useCallback(
    (_event: React.MouseEvent, rfDragged: AppNode) => {
      // Where the node really landed — the store's position, which a Shift
      // axis lock may have pinned (see withStorePosition).
      const draggedNode = withStorePosition(rfDragged, useAppStore.getState().nodes);
      // Released FIRST, above everything that can throw or return early below —
      // the same rule the drag chrome follows. Leaving it set would make the 3D
      // preview permanently unclickable.
      setCanvasBusy(false);
      const store = useAppStore.getState();
      // An Alt+drag that pulled the node out already pushed this gesture's
      // undo entry, before the cut (onNodeDrag).
      const detachedEntry = altDetachRef.current?.pushed === true;
      altDetachRef.current = null;

      // A Branch released over an input (owner, 2026-11-24): wired into it
      // unless refused, and back where the drag started either way — ONE undo
      // entry with no move in it (branchActions.ts `dropBranchOnInput`).
      const branchDrop = branchDropRef.current;
      clearBranchDrop();
      const branchStart = dragStartPosRef.current;
      if (
        branchDrop && isKnot(draggedNode) && branchStart && !detachedEntry
        // A jitter is a click, never a drop.
        && Math.hypot(draggedNode.position.x - branchStart.x, draggedNode.position.y - branchStart.y) >= DRAG_HISTORY_THRESHOLD
      ) {
        dragStartPosRef.current = null;
        clearEdgeHighlight();
        clearConnectPreview();
        dropBranchOnInput(draggedNode.id, branchStart, branchDrop.socket, applyConnection);
        return;
      }

      clearEdgeHighlight();
      // Capture the drag-connect plan the preview promised, then tear the
      // preview down — the drop commits exactly what the tooltip showed.
      let connectPlan = connectPreviewRef.current;
      clearConnectPreview();
      // The graph can mutate mid-drag without a drag frame to refresh the
      // preview (Cmd+Z with the pointer held still — the keydown handler has
      // no drag guard). Committing a stale plan would insert a dangling edge
      // that persists in the store, so re-validate both endpoints — and
      // re-check acyclicity: an undo can RESTORE edges that make the captured
      // plan a cycle planDragConnect would never have offered.
      if (connectPlan) {
        const ids = new Set(store.nodes.map((n) => n.id));
        if (!ids.has(connectPlan.source) || !ids.has(connectPlan.target)) {
          connectPlan = null;
        } else if (
          wouldCreateCycle(
            topologyEdges(store.nodes, unwrapGroupsOnly(store.nodes, store.edges)),
            connectPlan.source,
            connectPlan.target,
          )
        ) {
          connectPlan = null;
        } else if (
          // …and an undo that RE-FED a Portal In the plan targets: its one
          // input is never replaced (`connectableInputs`), unless the plan's
          // source is what already feeds it.
          feedsFedKnot(store.nodes, store.edges, connectPlan.target, null, connectPlan.targetHandle)
          && !store.edges.some((e) => e.source === connectPlan!.source && e.target === connectPlan!.target)
        ) {
          connectPlan = null;
        }
      }

      // Group nodes are pure containers — they should never trigger drop-on-edge,
      // never anti-overlap-nudge, and never push history beyond what React Flow
      // already does for the position change.
      if (draggedNode.type === 'group') {
        dragStartPosRef.current = null;
        return;
      }

      // Notes are free-floating background annotations: never anti-overlap-
      // nudged (which would fling them away from the nodes they were
      // deliberately dropped over, making them seem to vanish) and never
      // spliced onto an edge. They DO take part in group membership like any
      // other node, though — a note dropped inside a frame joins it and then
      // rides the group's drags, collapse and ungroup — so this falls through
      // to the reparent step below instead of bailing out of the whole handler.
      const isNote = draggedNode.type === 'note';

      // Skip work entirely if the node didn't actually move (click without
      // drag) — UNLESS a connect preview is showing: React Flow starts drags
      // at 1px, so a sub-threshold drop can carry a plan whose tooltip/rings
      // promised a connection (stacked nodes), and discarding it would make
      // the preview lie.
      const startPos = dragStartPosRef.current;
      dragStartPosRef.current = null;
      if (startPos && !connectPlan) {
        const moved = Math.hypot(
          draggedNode.position.x - startPos.x,
          draggedNode.position.y - startPos.y,
        );
        if (moved < DRAG_HISTORY_THRESHOLD) return;
      }

      // History snapshot covers the position change plus any drag-connect or
      // drop-on-edge mutation — one undo step for the whole gesture.
      // Pushed once here (not in onNodeDragStart) so click-only events don't add no-op entries.
      // An Alt+drag detach pushed it already, before cutting the wires.
      if (!detachedEntry) store.pushHistory();

      // --- Drag-connect: commit the previewed connection ---
      if (connectPlan) {
        applyConnection({
          source: connectPlan.source,
          sourceHandle: connectPlan.sourceHandle,
          target: connectPlan.target,
          targetHandle: connectPlan.targetHandle,
        });
      }

      // applyConnection can rewrite node data (hidden-socket exposure, image
      // colorSpace flip), so re-read state and work from the FRESH dragged
      // node — building the final setNodes from the stale array would
      // silently revert those changes.
      let allNodes = useAppStore.getState().nodes;
      let freshDragged = allNodes.find((n) => n.id === draggedNode.id) ?? draggedNode;

      // Use absolute position for edge-proximity so grouped nodes compare correctly,
      // and the VISIBLE center (cost-scaled cards render bigger than their
      // measured box) so the drop tests the same point the drag preview did.
      const absPos = nodeAbsolutePos(freshDragged, allNodes);
      const { w: vw, h: vh } = nodeVisualSize(freshDragged, useAppStore.getState().edges);
      const cx = absPos.x + vw / 2;
      const cy = absPos.y + vh / 2;

      // --- Drop-on-edge insertion (a drop that just connected never also
      // splices, and neither does a drop over any node BODY — the drag
      // preview suppressed the edge highlight there, so splicing onto a wire
      // hidden under the node would commit something never previewed) ---
      const def = NODE_REGISTRY.get(freshDragged.data.registryType);
      const overNodeBody =
        connectPlan != null ||
        pickDropTargetNode(cx, cy, connectTargetBoxes(freshDragged.id, allNodes, useAppStore.getState().edges)) != null;
      // (`isNote` is redundant with `def` — a note has no registry entry — but
      // stated explicitly so the rule survives one ever gaining one.)
      // A Branch has no registry def, so it never splices here: a moved
      // Branch dropped on a wire would replace its own trunk.
      if (!isNote && !overNodeBody && def && def.inputs.length > 0 && def.outputs.length > 0) {
        const radius = DROP_ON_EDGE_RADIUS / getViewport().zoom;
        if (tryInsertOnEdge(freshDragged.id, def, cx, cy, getInternalNode, radius)) {
          // The splice WRITES the dragged node when its port was a hidden
          // param socket (exposeConnectedTarget — an Image's UV). The same
          // re-read as after applyConnection above: the reparent/nudge
          // setNodes below would otherwise put the pre-splice node back, and
          // the spliced wire would stay in the store and in the code but never
          // DRAW (its handle never mounts) until a reload. LED Display's note
          // routes every picture swap through exactly this drop — onto a wire
          // inside the group's frame, which also reparents the Image.
          allNodes = useAppStore.getState().nodes;
          freshDragged = allNodes.find((n) => n.id === draggedNode.id) ?? freshDragged;
        }
      }

      // --- Placement clean-up ---
      const GAP = 10;
      let posX = freshDragged.position.x;
      let posY = freshDragged.position.y;
      let nudged = false;
      let cascadeShifts: CascadeShift[] = [];

      if (connectPlan) {
        // Drag-connect drop: snap beside the node it just wired to —
        // connecting handles aligned, a wire's length apart — then MAKE ROOM:
        // the connected pair stays fixed (the alignment is the point of the
        // gesture) and everything they overlap is pushed out, knock-on pushes
        // rippling outward (overlapCascade.ts). The dragged node itself is
        // never nudged off its alignment.
        const hoverId =
          connectPlan.mode === 'feed-hover' ? connectPlan.target : connectPlan.source;
        const di = getInternalNode(freshDragged.id);
        const hi = getInternalNode(hoverId);
        if (di && hi) {
          const { dx, dy } = connectSnapOffset(connectPlan, di, hi);
          posX += dx;
          posY += dy;
          nudged = true;
        }
        const placedAbs = {
          x: absPos.x + (posX - freshDragged.position.x),
          y: absPos.y + (posY - freshDragged.position.y),
        };
        cascadeShifts = resolveOverlapCascade(
          makeRoomBoxes(allNodes, freshDragged.id, placedAbs, hoverId, useAppStore.getState().edges),
          GAP,
        );
      } else if (!isNote && !isKnot(freshDragged)) {
        // (A Branch is a dot on the wires: it never makes room, and
        // makeRoomBoxes never moves one either.)
        // --- Make room: the dropped node stays EXACTLY where it was released,
        // and whatever it landed on moves out from under it (plain moves and
        // drop-on-edge splices) — the drag-connect drop's own rule above,
        // knock-ons included (overlapCascade.ts). The drop used to nudge the
        // DROPPED node off what it covered instead, and that read as a jump
        // with no cause: a large opaque card (an Image) hides the small node
        // under it, so nothing visible was in the way (owner report,
        // 2026-11-21). Visible boxes, any parent: what is pushed is what is
        // seen, and every shift is reparented like a drag below.
        cascadeShifts = resolveOverlapCascade(
          makeRoomBoxes(allNodes, freshDragged.id, absPos, freshDragged.id, useAppStore.getState().edges),
          GAP,
        );
      }

      // --- Group attachment: if the dragged node lands inside a group's
      // bounds, attach it; if it lands outside its current parent, detach it.
      // React Flow doesn't reparent on its own, so this is the only place that
      // mutates parentId based on drag.
      const finalPosX = nudged ? posX : freshDragged.position.x;
      const finalPosY = nudged ? posY : freshDragged.position.y;
      const { node: updatedNode, targetGroupId, parentChanged } =
        reparentedNode(freshDragged, allNodes, finalPosX, finalPosY);
      if (!nudged && !parentChanged && cascadeShifts.length === 0) return;

      // Cascade deltas are absolute-space, applied to local positions — a
      // delta is parent-invariant, so grouped neighbors shift correctly too.
      // Every shifted node gets the SAME position→membership reconciliation a
      // user drag gets (reparentedNode): a member pushed out of its group
      // frame detaches — otherwise it would invisibly vanish on collapse and
      // ride the group's drags from a distance — and a free node pushed
      // inside a frame attaches.
      const shiftById = new Map(cascadeShifts.map((s) => [s.id, s]));
      const newParents = new Set<string>();
      if (parentChanged && targetGroupId) newParents.add(targetGroupId);
      const updated: AppNode[] = allNodes.map((n) => {
        if (n.id === freshDragged.id) return updatedNode;
        const s = shiftById.get(n.id);
        if (!s) return n;
        const { node: shifted, targetGroupId: g, parentChanged: pc } =
          reparentedNode(n, allNodes, n.position.x + s.dx, n.position.y + s.dy);
        if (pc && g) newParents.add(g);
        return shifted;
      });

      liftChildrenAfterParents(updated, newParents);

      store.setNodes(updated);
    },
    [clearEdgeHighlight, clearConnectPreview, applyConnection, getInternalNode, getViewport, clearBranchDrop],
  );

  // Multi-node drag: React Flow fires this for selection drags (instead of
  // onNodeDragStop per-node). Apply group attachment to every dragged node in
  // one commit so a box-selected clump dropped onto a group all reparents
  // together rather than only one landing inside.
  const onSelectionDragStop = useCallback(
    (_event: React.MouseEvent, rfDragged: AppNode[]) => {
      const store = useAppStore.getState();
      const allNodes = store.nodes;
      const draggedNodes = rfDragged.map((n) => withStorePosition(n, allNodes));
      const draggedById = new Map<string, AppNode>(draggedNodes.map((n) => [n.id, n]));

      // Each node's local position in the drag event is already the post-drag
      // position; the reparent helper expects that same coordinate as the
      // final local. Skip group containers — they're moved, not attached.
      const replacements = new Map<string, AppNode>();
      const newParents = new Set<string>();
      let anyParentChanged = false;
      for (const dragged of draggedNodes) {
        // Group containers are moved, not attached. Notes DO attach, like any
        // other member (they're only exempt from nudging and edge-splicing).
        if (dragged.type === 'group') continue;
        const { node: updatedNode, targetGroupId, parentChanged } =
          reparentedNode(dragged, allNodes, dragged.position.x, dragged.position.y);
        // A selection-drag doesn't pick up a new parent if the dropped group
        // is itself part of the selection — that would nest the group inside
        // one of its own peers being moved, causing a parent-loop.
        if (targetGroupId && draggedById.has(targetGroupId)) continue;
        replacements.set(dragged.id, updatedNode);
        if (parentChanged) {
          anyParentChanged = true;
          if (targetGroupId) newParents.add(targetGroupId);
        }
      }

      store.pushHistory();
      if (!anyParentChanged) return;

      const updated: AppNode[] = allNodes.map((n) => replacements.get(n.id) ?? n);

      liftChildrenAfterParents(updated, newParents);

      store.setNodes(updated);
    },
    [],
  );

  // True for the whole of a connection drag: `fs-connecting` on the canvas
  // root switches the hover lift off while a wire sweeps across the nodes
  // (NodeBase.css).
  const [connecting, setConnecting] = useState(false);

  // Track whether a connection attempt succeeded; if not, open add-node menu
  const connectSucceeded = useRef(false);
  const pendingSourceRef = useRef<DroppedPin | null>(null);

  // The wire a reconnect is moving (onReconnectStart), so a Branch's own
  // feed may be dropped back on it (isValidConnection).
  const reconnectingEdgeRef = useRef<string | null>(null);
  // …and its undo entry (`startReconnect`), for `finishReconnect`.
  const reconnectMarkRef = useRef<ReconnectMark | null>(null);

  /**
   * React Flow asks this for every socket a dragged wire snaps to, and refuses
   * the snap (the socket reads invalid, the release makes nothing) when it
   * answers false. The refusals: a wire into a Branch or a Portal In that something
   * ALREADY feeds (branchWire.ts `feedsFedKnot`) — a Branch's one input is
   * never replaced, since every wire it fans out to would silently change
   * source (owner, 2026-11-23). Every other connection keeps today's rules.
   */
  const isValidConnection = useCallback((connection: Connection | Edge) => {
    const { nodes, edges } = useAppStore.getState();
    // …and a wire that would close a loop only a Portal's HIDDEN link makes
    // (an exit feeding something upstream of its own entrance) — read on the
    // drawn wires plus every live link, a pill socket as its member. ONE
    // function (portalWire.ts `connectionRefused`), so a refused RECONNECT's
    // release (`finishReconnect` → `reconnectRefused`) keeps its wire for
    // exactly the sockets refused here.
    return !connectionRefused(nodes, edges, connection, reconnectingEdgeRef.current);
  }, []);

  const onConnectStart = useCallback(
    (_event: MouseEvent | TouchEvent, params: { nodeId: string | null; handleId: string | null; handleType: string | null }) => {
      setCanvasBusy(true);
      // The wire is about to sweep the pointer across the whole window; see
      // setConnectChrome for what WebKit paints without this.
      setConnectChrome(true);
      connectSucceeded.current = false;
      setConnecting(true);
      // NB: deliberately NO clearSocketTapTooltip() here — a bare touch tap on
      // a socket ALSO starts a connection (every handle is isConnectableStart),
      // so clearing on connect-start would dismiss the tooltip the tap itself
      // just popped. Stale tap labels during wire drags are handled at the
      // handle level instead: reveal turning on clears the tap (TypedHandle).
      // BOTH ends of a wire open the add-node menu, so both are tracked. Only
      // `source` was, which is why pulling from an INPUT socket opened the menu
      // and then added a loose, unwired node: the pin was discarded here, three
      // functions before anything could have used it.
      if ((params.handleType === 'source' || params.handleType === 'target')
        && params.nodeId && params.handleId) {
        pendingSourceRef.current = {
          nodeId: params.nodeId,
          handleId: params.handleId,
          handleType: params.handleType,
        };
      } else {
        pendingSourceRef.current = null;
      }
    },
    [],
  );

  const onConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent, connectionState: FinalConnectionState) => {
      // Cleared up front, above every early return below: this function has
      // several, and a missed reset would leave the canvas permanently unable
      // to highlight a node again — and would strand the 3D preview inert, or
      // (the chrome) the whole app unselectable.
      setCanvasBusy(false);
      setConnectChrome(false);
      setConnecting(false);
      const pending = pendingSourceRef.current;
      pendingSourceRef.current = null;
      if (connectSucceeded.current) return;
      // If this connection was initiated from an edge disconnect, don't open the menu
      if (isEdgeDisconnecting) {
        setEdgeDisconnecting(false);
        return;
      }
      // Dropped ON a socket (or within CONNECTION_RADIUS of one), but no edge
      // was made — the connection was rejected as invalid: wrong direction,
      // self-connect, or a cycle. React Flow sets `toHandle` for the snapped
      // handle regardless of validity, so it distinguishes "aimed at a socket
      // and missed" from "let go over empty canvas". Only the latter is a
      // request to add a node; popping the menu over the socket the user was
      // aiming at is just noise on top of a failed connect.
      if (connectionState.toHandle) return;
      // Connection dropped on empty space — open add-node menu with source pin info
      const clientX = 'clientX' in event ? event.clientX : event.changedTouches[0].clientX;
      const clientY = 'clientY' in event ? event.clientY : event.changedTouches[0].clientY;
      openContextMenu(clientX, clientY, 'canvas', undefined, undefined, {
        // NAMED, never positional: `sourceHandleType` decides which WAY the
        // menu's connect runs, and an edge authored out of an input renders as
        // nothing while the store keeps it and codegen still emits it.
        sourceNodeId: pending?.nodeId,
        sourceHandleId: pending?.handleId,
        sourceHandleType: pending?.handleType,
      });
    },
    [openContextMenu],
  );

  // Track whether a reconnect was successful (dropped on a valid handle)
  const reconnectSuccessful = useRef(false);

  const onConnect: OnConnect = useCallback(
    (connection: Connection) => {
      // A pending wire can outlive its node (a Branch out whose Branch went
      // in an undo): refused before the undo entry, writing nothing.
      if (!connectionNodesExist(useAppStore.getState().nodes, connection.source, connection.target)) return;
      connectSucceeded.current = true;
      useAppStore.getState().pushHistory();
      applyConnection(connection);
      // A drag that started as an edge disconnect ended in a successful
      // connect — onConnectEnd's early-return would leave the flag set and
      // silently swallow the NEXT empty-space drop's AddNodeMenu.
      setEdgeDisconnecting(false);
    },
    [applyConnection],
  );

  // A socket picked from the ATTACH list (menus/AttachMenu.tsx): one undo
  // entry, then the same commit a dragged wire gets.
  const onAttach = useCallback(
    (connection: Connection) => {
      useAppStore.getState().pushHistory();
      applyConnection(connection);
    },
    [applyConnection],
  );

  // Also the selection rectangle's menu: a right-click on it is a canvas one.
  const onPaneContextMenu = useCallback(
    (event: MouseEvent | React.MouseEvent) => {
      event.preventDefault();
      openContextMenu(event.clientX, event.clientY, 'canvas');
    },
    [openContextMenu]
  );

  // React Flow error 008 ("Couldn't create edge for … handle id") is ALWAYS a
  // bug — the missing-useUpdateNodeInternals trap CLAUDE.md documents — with
  // ONE deliberate exception: edges into a DORMANT Output section, whose
  // unmounted handles are the visibility rule's steady state. Unscoped, a
  // sleeping section floods the dev console at frame rate on every pan (the
  // edge position selector re-runs per internal store write) and buries the
  // real 008s; blanket 008 suppression would hide the real bug class.
  //
  // The scope is the EDGE, not the handle. `edgeIdFromError008` reads the id
  // React Flow names (and refuses a message about the SOURCE side), and
  // `outputEdgeIsDormant` resolves it to the node the wire lands on and asks
  // whether THAT node's binding is asleep. Keying on the handle could only ask
  // "is this material index dormant on ANY Output", which excused a genuine
  // 008 about an awake section whenever some other Output's section with the
  // same number happened to be sleeping.
  const onFlowError = useCallback((code: string, message: string) => {
    if (code === '008') {
      const edgeId = edgeIdFromError008(message);
      if (edgeId !== null && outputEdgeIsDormant(useAppStore.getState(), edgeId)) {
        return;
      }
    }
    // Everything else keeps React Flow's default reporting: warn in dev,
    // silent in production.
    if (process.env.NODE_ENV === 'development') {
      console.warn(`[React Flow]: ${message}`);
    }
  }, []);

  const onNodeContextMenu = useCallback(
    (event: React.MouseEvent, node: AppNode) => {
      event.preventDefault();
      // macOS's Ctrl+click IS this event, so Ctrl here is the Attach gesture
      // (see onNodeClick) — on a node that has an output to attach.
      if (event.ctrlKey && previewableOutputs(node).length > 0) {
        openContextMenu(event.clientX, event.clientY, 'attach', node.id);
        return;
      }
      const menuType =
        node.type === 'group'
          ? 'group'
          : node.type === 'note'
            ? 'note'
            : NODE_MENU_TYPES[node.data.registryType] ?? 'node';
      // The NODE is the whole scope now: one Output node is one material, so
      // the `data-material-index` walk that used to pick a SECTION out of a
      // stack has nothing left to choose between (see ShaderSettingsMenu).
      openContextMenu(event.clientX, event.clientY, menuType, node.id);
    },
    [openContextMenu]
  );

  const onEdgeContextMenu = useCallback(
    (event: React.MouseEvent, edge: Edge) => {
      event.preventDefault();
      openContextMenu(event.clientX, event.clientY, 'edge', undefined, edge.id);
    },
    [openContextMenu]
  );

  // Alt/⌥+click on a wire deletes it (Unreal's gesture; a wire's ✕ and X do
  // the same once it is selected) — through removeEdge, the ONE single-wire
  // path: one undo entry and the study's `edge-disconnect`.
  const onEdgeClick = useCallback(
    (event: React.MouseEvent, edge: Edge) => {
      if (!event.altKey) return;
      event.stopPropagation();
      removeEdge(edge.id);
    },
    [removeEdge]
  );

  // Double-click a wire → a BRANCH there, on the nearest point of its drawn
  // curve (owner, 2026-11-24: routing points were removed, "allow to also
  // double click to place"; branchActions.ts `branchIntoWireAt`): the wire
  // split, the consumer side at its old array index, ONE undo entry. Nothing
  // on a collapsed pill's wire (`branchRefusal`), and never while a wire is
  // being dragged (a Branch out, item 6) — an edge is no node, so the label
  // peek never sees it.
  const onEdgeDoubleClick = useCallback(
    (event: React.MouseEvent, edge: Edge) => {
      event.stopPropagation();
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (flowStore.getState().connection.inProgress) return;
      branchIntoWireAt(
        edge.id,
        screenToFlowPosition({ x: event.clientX, y: event.clientY }),
        getInternalNode,
      );
    },
    [flowStore, screenToFlowPosition, getInternalNode]
  );

  // Drag-to-delete: track reconnect start + save history
  const onReconnectStart = useCallback((_event: React.MouseEvent, edge: Edge) => {
    reconnectSuccessful.current = false;
    reconnectingEdgeRef.current = edge.id;
    // Dragging an edge END off its socket is a disconnect gesture, but React
    // Flow still runs the connection lifecycle for it (onConnectStart/End) — so
    // flag it exactly like the edge-body drag-to-disconnect does. Otherwise
    // releasing on empty canvas pops the AddNodeMenu on top of the disconnect.
    setEdgeDisconnecting(true);
    // The undo entry, remembered so a release a fed Branch refuses can take
    // it back (branchActions.ts `finishReconnect`).
    reconnectMarkRef.current = startReconnect(edge.id);
  }, []);

  // Drag-to-delete: handle successful reconnect
  const onReconnect = useCallback(
    (oldEdge: Edge, newConnection: Connection) => {
      reconnectSuccessful.current = true;
      const currentEdges = useAppStore.getState().edges;
      setEdges(reconnectEdge(oldEdge, newConnection, currentEdges) as AppEdge[]);
      // Reconnecting onto a drag-revealed hidden socket must expose it too —
      // under onReconnectStart's pushHistory, same one-undo-step contract as
      // a fresh connect.
      exposeConnectedTarget(newConnection.target, newConnection.targetHandle);
    },
    [setEdges]
  );

  // Drag-to-delete: if reconnect failed (dropped on empty space), delete the
  // edge — but a release ON a fed Branch, which refused it, keeps the wire and
  // spends no undo entry (a refusal changes nothing; branchActions.ts).
  const onReconnectEnd = useCallback(
    (_event: MouseEvent | TouchEvent, edge: Edge, _handleType: unknown, connectionState: FinalConnectionState) => {
      reconnectingEdgeRef.current = null;
      const mark = reconnectMarkRef.current;
      reconnectMarkRef.current = null;
      if (mark && mark.edgeId === edge.id) {
        finishReconnect(mark, reconnectSuccessful.current, connectionState);
      } else if (!reconnectSuccessful.current) {
        removeEdge(edge.id);
      }
      reconnectSuccessful.current = true;
      // Clear the disconnect flag AFTER onConnectEnd has run this tick (it reads
      // the flag to suppress the AddNodeMenu, and the two callbacks' firing
      // order isn't guaranteed), so the next genuine empty-canvas wire drop
      // still opens the menu.
      requestAnimationFrame(() => setEdgeDisconnecting(false));
    },
    [removeEdge]
  );

  // What a drag shows at a screen point, for HTML5 dragover and the touch
  // tile drag alike: the drag-connect plan, else the nearest edge the drop
  // would splice — never both, and no edge for a tile that cannot splice.
  const previewTileAt = useCallback(
    (payload: TilePayload | null, clientX: number, clientY: number) => {
      if (payload && (previewTileConnect(payload, clientX, clientY) || !tileCanSplice(payload))) {
        clearEdgeHighlight();
        return;
      }
      const pos = screenToFlowPosition({ x: clientX, y: clientY });
      const radius = DROP_ON_EDGE_RADIUS / getViewport().zoom;
      updateEdgeHighlight(
        findNearestEdge(pos.x, pos.y, useAppStore.getState().edges, getInternalNode, radius),
      );
    },
    [previewTileConnect, clearEdgeHighlight, screenToFlowPosition, updateEdgeHighlight, getInternalNode, getViewport],
  );

  // Content browser drag-and-drop: allow drop on canvas. The tile comes from
  // tileDrag's module record — dataTransfer is unreadable during dragover.
  const onDragOver = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    previewTileAt(getHtml5TileDrag(), event.clientX, event.clientY);
  }, [previewTileAt]);

  // A placed preset/texture shows its frame's TOP-RIGHT corner — where the
  // asset's last node sits, the one an Output wire leaves from (owner,
  // 2026-10-17). A corner already in view moves nothing, so a press that lands
  // on screen never shifts the canvas; otherwise the view PANS (the zoom is
  // kept) and keeps the corner clear of the canvas chrome. A frame later, so
  // the group has rendered.
  const revealLibraryCorner = useCallback(
    (groupId: string) => {
      requestAnimationFrame(() => {
        const group = useAppStore.getState().nodes.find((n) => n.id === groupId);
        const el = canvasRef.current;
        const rect = el?.getBoundingClientRect();
        if (!group || !el || !rect || rect.width <= 0 || rect.height <= 0) return;
        const chrome = [...el.querySelectorAll('.node-editor__cost-overlay, .node-editor__file-btns')].map((c) => {
          const r = c.getBoundingClientRect();
          return { x: r.left - rect.left, y: r.top - rect.top, w: r.width, h: r.height };
        });
        const corner = { x: group.position.x + groupFrameSize(group).w, y: group.position.y };
        const next = revealCornerViewport(corner, getViewport(), { w: rect.width, h: rect.height }, chrome);
        if (next) void setViewport(next, { duration: VIEW_GLIDE_MS });
      });
    },
    [getViewport, setViewport],
  );

  // Place a node/group/texture at the given screen point. Shared by both the
  // HTML5 onDrop path (desktop) and the touch tileDrag path (iPad/phone).
  const placeTilePayload = useCallback(
    (payload: TilePayload, clientX: number, clientY: number, activate = false, fromKey = false) => {
      // Capture the drag-connect plan the drag preview promised (set by HTML5
      // dragover or the touch move stream). Guards: only PHANTOM plans belong
      // to a tile gesture (a live node-drag preview must not be hijacked),
      // and click/Enter activation never previewed anything, so a plan found
      // there is stale by definition (e.g. a swallowed dragend) — drop it.
      const captured = connectPreviewRef.current;
      const tilePlan =
        !activate &&
        captured &&
        (captured.source === TILE_PHANTOM_ID || captured.target === TILE_PHANTOM_ID)
          ? captured
          : null;
      clearConnectPreview();
      const position = screenToFlowPosition({ x: clientX, y: clientY });

      // A PRESSED preset/texture wires into every Output socket it feeds that
      // is still EMPTY, and lands beside the Output (utils/libraryAutoWire.ts).
      // Which sockets are free depends on the asset, so the store decides once
      // the library has loaded — no free socket means the usual scattered add.
      // Press only: a drag lands where it was aimed and is never wired.
      const state = useAppStore.getState();
      const wireTarget =
        activate && (payload.kind === 'preset' || payload.kind === 'texture')
          ? libraryWireOutput(state.nodes, state.edges)
          : null;

      // Eval telemetry: which ready-made asset (or palette node) was placed.
      // Node-kind drops ALSO produce a node-add via addNode — this event is
      // the "came from the palette" marker, not a duplicate count. A group
      // asset (preset, texture, saved group) logs once it has LANDED, with
      // how many graph nodes it brought (`nodes`, counted as `snapshot.nodes`
      // counts them): it adds no `node-add`, so without this a session built
      // on one preset read as two nodes of work. A wired press also says how
      // many Output wires it brought (`wired`); they are deliberately not
      // `edge-connect`s — the participant drew none of them, and `connects`
      // counts their own wiring.
      const isGroupAsset = payload.kind !== 'node';
      const logAssetDrop = (wired: number) => {
        let nodes: number | undefined;
        if (isGroupAsset && isEvalSessionActive()) {
          const now = useAppStore.getState();
          nodes = Math.max(0, countProject(now.nodes, now.edges).nodes - countProject(state.nodes, state.edges).nodes);
        }
        evalLog('asset-drop', {
          kind: payload.kind,
          id: payload.kind === 'node' ? payload.nodeType : payload.id,
          ...(nodes !== undefined ? { nodes } : {}),
          ...(wired > 0 ? { wired } : {}),
        });
      };
      // A 1/2/3+click add (`fromKey`) came from no palette: its node-add is
      // the whole record, like an Add-node menu pick. A PORTAL tile logs only
      // once its add has happened (below): a Portal Out of a portal that is
      // gone adds nothing, and must not read as a palette drop.
      const portalTile = payload.kind === 'node' && (payload.nodeType === TUNNEL_IN_TYPE || payload.nodeType === TUNNEL_OUT_TYPE);
      if (!isGroupAsset && !fromKey && !portalTile) logAssetDrop(0);

      // A DRAGGED group lands with its frame's top-right corner on the pointer
      // or finger; a click/Enter add keeps the top-left at its scattered
      // centre point (`GroupDropAnchor`, store/useAppStore.ts) — except a
      // Preset or Texture, whose top-right corner lands there either way, so
      // the end of the chain that feeds an Output is the end that shows.
      const anchor: GroupDropAnchor = activate ? 'top-left' : 'top-right';
      if (payload.kind === 'savedGroup') {
        useAppStore.getState().instantiateSavedGroup(payload.id, position, { anchor });
        logAssetDrop(0);
        return;
      }
      if (wireTarget && (payload.kind === 'texture' || payload.kind === 'preset')) {
        // Top-right corner a gap LEFT of the Output, tops level, so the
        // asset's last node sits beside the channels it feeds.
        const out = absoluteNodePosition(wireTarget, new Map(state.nodes.map((n) => [n.id, n])));
        const beside = { x: out.x - LIBRARY_WIRE_GAP, y: out.y };
        const place =
          payload.kind === 'texture' ? state.instantiateBuiltinTexture : state.instantiateBuiltinPreset;
        void place(payload.id, position, 'top-right', { outputId: wireTarget.id, beside }).then((placed) => {
          logAssetDrop(placed?.wired ?? 0);
          if (placed) revealLibraryCorner(placed.groupId);
        });
        return;
      }
      if (payload.kind === 'texture' || payload.kind === 'preset') {
        const place =
          payload.kind === 'texture' ? state.instantiateBuiltinTexture : state.instantiateBuiltinPreset;
        void place(payload.id, position, 'top-right').then((placed) => {
          logAssetDrop(0);
          if (placed) revealLibraryCorner(placed.groupId);
        });
        return;
      }

      // The asset bar's Note tile: the Add menu's own action (NoteTileCard).
      if (payload.nodeType === NOTE_TILE_TYPE) {
        useAppStore.getState().addNote(position);
        return;
      }
      // A search's portal tiles (PortalTileCard): the Add menu's own portal
      // actions — a Portal In ("portal N"), or a Portal Out of the tile's
      // portal — each one undo entry, centred where it lands.
      if (payload.nodeType === TUNNEL_IN_TYPE) {
        addPortalIn(position);
        if (!fromKey) logAssetDrop(0);
        return;
      }
      if (payload.nodeType === TUNNEL_OUT_TYPE) {
        const added = typeof payload.link === 'string' ? addPortalOut(payload.link, position) : null;
        if (added !== null && !fromKey) logAssetDrop(0);
        return;
      }

      const def = NODE_REGISTRY.get(payload.nodeType);
      if (!def) return;
      const cost = freshNodeCost(def.type) ?? 0;
      const currentNodes = useAppStore.getState().nodes;

      // A singleton type that is already on the canvas is not added twice —
      // the gesture becomes "take me to it" (singletonNodes.ts). Deliberately
      // BEFORE the drag-connect commit below: the plan was previewed against a
      // phantom id for a node that is not going to exist, so committing it
      // would wire the previewed socket to nothing. Clearing the preview is
      // what stops the highlight outliving the gesture.
      const existingSingleton = findSingletonNode(currentNodes, def.type);
      if (existingSingleton) {
        clearConnectPreview();
        focusNode(fitView, currentNodes, existingSingleton.id);
        return;
      }

      let newNodeId: string | undefined;
      if (def.type === 'output') {
        // A second Output is legal and arrives INACTIVE (utils/sdfPartition.ts
        // `activeSink`): the graph's first Output drives by the fallback
        // rule, any later one waits for its preview socket to be clicked.
        const newNode: AppNode = {
          id: generateId(),
          type: 'output',
          position,
          data: { registryType: 'output', label: 'Output', cost: 0 } as OutputNodeData,
        };
        addNode(newNode);
        newNodeId = newNode.id;
      } else {
        // Property auto-naming (one sequence shared with AddNodeMenu and the
        // convert-to-uniform action, so tile drops can't mint duplicates) plus
        // a random colour for colour nodes. A running lesson waiting for THIS
        // type lays its own values on top (`wantedNodeValues`), so the node is
        // the one "Do it for me" would have added — the ramp its caption
        // describes, not a plain black→white one.
        const values = {
          ...initialNodeValues(def, currentNodes),
          ...wantedNodeValues(useAppStore.getState().tutorial, def.type),
        };
        const newNode = {
          id: generateId(),
          type: getFlowNodeType(def),
          position,
          data: { registryType: def.type, label: def.label, cost, values } as ShaderNodeData,
        } as AppNode;
        addNode(newNode);
        newNodeId = newNode.id;
      }

      if (!newNodeId) return;

      // --- Drag-connect: commit the previewed plan against the real node id.
      // Rides addNode's pushHistory — add + connect + snap = one undo step.
      if (tilePlan) {
        const source = tilePlan.source === TILE_PHANTOM_ID ? newNodeId : tilePlan.source;
        const target = tilePlan.target === TILE_PHANTOM_ID ? newNodeId : tilePlan.target;
        const liveIds = new Set(useAppStore.getState().nodes.map((n) => n.id));
        if (liveIds.has(source) && liveIds.has(target)) {
          applyConnection({
            source,
            sourceHandle: tilePlan.sourceHandle,
            target,
            targetHandle: tilePlan.targetHandle,
          });
          scheduleTileConnectSnap(newNodeId, tilePlan);
          return;
        }
      }

      // --- Drop-on-edge insertion. DRAG drops never splice under a node
      // body (the drag preview suppressed the edge highlight there, so
      // nothing was promised); click/Enter adds showed no preview either way
      // and keep their historical unconditional splice at canvas centre. ---
      if (def.inputs.length > 0 && def.outputs.length > 0) {
        const overNodeBody =
          !activate &&
          pickDropTargetNode(
            position.x,
            position.y,
            connectTargetBoxes(newNodeId, useAppStore.getState().nodes, useAppStore.getState().edges),
          ) != null;
        if (!overNodeBody) {
          const radius = DROP_ON_EDGE_RADIUS / getViewport().zoom;
          tryInsertOnEdge(newNodeId, def, position.x, position.y, getInternalNode, radius);
        }
      }
    },
    [
      screenToFlowPosition,
      addNode,
      getInternalNode,
      getViewport,
      fitView,
      clearConnectPreview,
      applyConnection,
      scheduleTileConnectSnap,
      revealLibraryCorner,
    ],
  );
  useEffect(() => {
    placeTileRef.current = placeTilePayload;
  }, [placeTilePayload]);

  // Parse a dropped CSV on the host and place a Data node at the drop point.
  // Parsing stays here (the sandboxed preview iframe can't read files); the data
  // travels onward only as validated numbers baked into the node payload.
  const placeCsvFile = useCallback(
    (file: File, clientX: number, clientY: number) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = parseCsv(String(reader.result ?? ''));
        if (!res.ok) {
          const lang = useAppStore.getState().language;
          window.alert(
            fillTemplate(t('Could not load {name}:\n{error}', lang), {
              name: `“${file.name}”`,
              error: fillTemplate(t(res.errorKey, lang), res.errorParams),
            }),
          );
          return;
        }
        const position = screenToFlowPosition({ x: clientX, y: clientY });
        // Over-wide CSVs prompt the user (cancel / place as-is / transpose)
        // rather than dropping a Data node with an unwieldy number of outputs.
        if (res.data.columns.length > COLUMN_WARN_THRESHOLD) {
          useAppStore.getState().enqueueCsvImport({
            id: generateId(),
            fileName: file.name,
            columnCount: res.data.columns.length,
            rowCount: res.data.rowCount,
            parsed: res.data,
            position,
          });
          return;
        }
        const cost = getBaseCosts().dataNode ?? 2;
        // Eval telemetry: this node came from a FILE the participant dropped,
        // not from the palette — the node-add alone cannot say which.
        evalLog('asset-drop', { kind: 'file', id: 'dataNode' });
        addNode({
          id: generateId(),
          type: 'shader',
          position,
          data: makeDataNodeData(res.data, cost, file.name),
        } as AppNode);
      };
      reader.onerror = () => window.alert(
        t('Could not read {name}.', useAppStore.getState().language).replace('{name}', () => `“${file.name}”`),
      );
      reader.readAsText(file);
    },
    [screenToFlowPosition, addNode],
  );

  /**
   * The drop's convert-or-keep decision, asked ONCE per drop (not per file).
   * A remembered answer skips the dialog entirely.
   */
  const askConvertMode = useCallback(
    async (count: number, fileName: string): Promise<ImageImportChoice> => {
      const pref = useAppStore.getState().imageConvertMode;
      if (pref === 'always') return 'convert';
      if (pref === 'never') return 'keep';
      const choice = await new Promise<ImageImportChoice>((resolve) => {
        convertResolver.current = resolve;
        setConvertAsk({ count, fileName });
      });
      return choice;
    },
    [],
  );

  const resolveConvertAsk = useCallback((choice: ImageImportChoice, remember: boolean) => {
    if (remember) {
      useAppStore.getState().setImageConvertMode(choice === 'convert' ? 'always' : 'never');
    }
    setConvertAsk(null);
    const resolver = convertResolver.current;
    convertResolver.current = null;
    resolver?.(choice);
  }, []);

  /**
   * Re-encode one dropped image on the host (strips metadata, bounds the
   * payload) and place its Image node; a limit hit raises the LimitModal.
   * Removes the file's in-flight `ghostId` whatever happens. Awaitable, so a
   * multi-file drop can queue the encodes.
   */
  const placeImageFile = useCallback(
    async (
      file: File,
      clientX: number,
      clientY: number,
      ghostId: string,
      mode: ImageConvertMode,
      dropId: string,
      /** Set when the drop also carried a model: the orientation decided against THAT model. */
      droppedModelOrientation: Promise<'gltf' | undefined> | null = null,
    ): Promise<ImageDropReport | null> => {
      const position = screenToFlowPosition({ x: clientX, y: clientY });
      if (isSvgFile(file)) {
        setImportGhosts((g) => g.filter((x) => x.id !== ghostId));
        window.alert(
          t('Could not load {name}:\nSVG images can\'t be imported — export it as PNG or WebP first.', useAppStore.getState().language)
            .replace('{name}', () => `“${file.name}”`),
        );
        return null;
      }
      try {
        const store = useAppStore.getState();
        const ignore = store.ignoreImageLimits;
        const deviceCap = resolveDeviceTextureDim(store.selectedHeadsetId, store.costProfiles);
        const deviceLabel = resolveDeviceBudget(store.selectedHeadsetId, store.costProfiles).label;
        const res = await encodeImageFile(file, ignore, deviceCap, mode);
        if (!res.ok) {
          if (res.reason === 'too-large' || res.reason === 'pixels') {
            store.enqueueLimitNotice({
              id: generateId(),
              kind: res.reason === 'pixels' ? 'image-too-many-pixels' : 'image-too-large',
              fileName: file.name,
              detail: res.width && res.height ? `${res.width}×${res.height}` : undefined,
              file,
              position,
              convert: mode === 'convert',
              dropId,
            });
          } else {
            window.alert(
              t('Could not load {name} as an image.', useAppStore.getState().language)
                .replace('{name}', () => `“${file.name}”`),
            );
          }
          return null;
        }

        // "Match the model" for a picture that came WITH a model: stored for
        // that model, decided from its own bytes (utils/droppedModelOrientation.ts)
        // — awaited here, before the budget check, so the check and the add
        // below stay one synchronous step.
        const withModel = droppedModelOrientation ? { orientation: await droppedModelOrientation } : null;

        // Stash the pre-snap payload BEFORE anything can bail out: the record
        // is content-keyed, so writing it for a drop the user later cancels
        // costs one LRU slot and nothing else — whereas deferring it past the
        // total-cap notice would leave every "Add anyway" image permanently
        // un-revertible (the notice carries no blob). If the stash is refused,
        // resolveImageDrop discards the snap instead of shipping it.
        const { payload, origin } = resolveImageDrop(res, file.name, (p) =>
          stashImageOrigin(p, Date.now()),
        );

        // What this image tells the drop's one note (utils/imageImportNote.ts).
        // The WebP line: the user asked to optimize and it didn't happen — a
        // WebP request on WebKit comes back as PNG, so a dropped .png can land
        // as .jpg and look like nothing occurred — or a REMEMBERED "no", which
        // is invisible by construction and would otherwise look like the
        // feature being broken. `hideImageConvertNotice` silences only that
        // line; the budget lines (N5) are caps, and caps announce themselves.
        const convertNote: ConvertNoteReason | null = store.hideImageConvertNotice
          ? null
          : mode === 'convert' && !res.webpAvailable
            ? 'no-webp'
            : mode === 'keep' && store.imageConvertMode === 'never'
              ? 'preference'
              : null;
        const report = imageDropReport(res, payload, convertNote);

        // Per-image budget met — now check the whole-project image budget,
        // per instance (PROJECT_IMAGE_BUDGET_COUNT: every export still carries
        // one copy per node).
        if (exceedsImageBudgetAdding(useAppStore.getState().nodes, [payload.dataUrl], ignore)) {
          store.enqueueLimitNotice({
            id: generateId(),
            kind: 'image-total-cap',
            fileName: file.name,
            file,
            position,
            convert: mode === 'convert',
            // Carry the finished encode so "Add anyway" places exactly this
            // payload instead of re-encoding at the relaxed dimension cap —
            // provenance included, or the override would drop the revert.
            // The report rides along too, so "Add anyway" can post this
            // image's N5 lines once it is really placed.
            encoded: { ...payload, origin, report },
            dropId,
          });
          return null;
        }
        // The creation-time snapshot (`data.cost`); the live badge — and the
        // footprint layoutEngine reserves for the card — price through
        // nodeCostPoints, which applies the same size rule, so the snapshot
        // agrees with both from the start.
        const cost = imageNodeCost(getCost('imageNode'), payload.width, payload.height);
        // "Match the model": over a glTF model's own UVs the picture is
        // stored the glTF way — decided now, from the LIVE store (the `store`
        // above is the pre-encode snapshot), and never revisited; a picture
        // dropped WITH a model was decided against that model above.
        // Eval telemetry: a picture dropped from a FILE (see the CSV drop).
        evalLog('asset-drop', { kind: 'file', id: 'imageNode' });
        addNode({
          id: generateId(),
          type: 'shader',
          position,
          data: makeImageNodeFromEncode(
            payload,
            cost,
            file.name,
            origin,
            withModel ? withModel.orientation : filePictureOrientation(useAppStore.getState()),
          ),
        } as AppNode);
        // Device-aware downscale notice (informational; the node is already
        // placed). Only when the source exceeded the target headset's texture
        // cap, the user hasn't opted out of size limits, and hasn't hidden it.
        //
        // Deliberately NOT re-gated on "the dimensions changed at all": the
        // power-of-two snap touches an axis on most images, and this is a
        // BLOCKING modal — it would fire on nearly every drop. The snap is
        // reported non-modally instead, in the node's settings menu. For the
        // same reason the reported final size is the PRE-snap one: this
        // dialog is about the device cap, and "downscaled to 2048×1024" would
        // be a lie about an axis the snap rounded up.
        if (
          !ignore &&
          !store.hideImageDownscaleWarning &&
          Math.max(res.sourceWidth, res.sourceHeight) > deviceCap
        ) {
          store.enqueueLimitNotice({
            id: generateId(),
            kind: 'image-device-downscaled',
            fileName: file.name,
            downscale: {
              deviceLabel,
              cap: deviceCap,
              sourceW: res.sourceWidth,
              sourceH: res.sourceHeight,
              finalW: res.original?.width ?? payload.width,
              finalH: res.original?.height ?? payload.height,
            },
          });
        }
        return report;
      } finally {
        setImportGhosts((g) => g.filter((x) => x.id !== ghostId));
      }
    },
    [screenToFlowPosition, addNode],
  );

  /**
   * Place picture files as Image nodes: the ONE queue behind a file drop on
   * the canvas and a picture handed over from a dialog (`fs:place-pictures`).
   *
   * Images are imported ONE AT A TIME. Each import is a decode plus one or
   * two canvas encodes; firing N concurrently piles N encoders onto the same
   * main thread, so a five-image drop compounded into one long freeze instead
   * of a visible cascade.
   *
   * The in-flight ghosts go up for ALL of them immediately, before the first
   * encode blocks — an image import takes a few hundred ms and the node only
   * appears at the end, so without this the canvas looks like the drop did
   * nothing. It is the honest indicator, too: the encoders are single opaque
   * calls with no callback and no cancel, so real progress cannot be computed.
   */
  const placePictureFiles = useCallback(
    (
      images: File[],
      clientX: number,
      clientY: number,
      droppedModelOrientation: Promise<'gltf' | undefined> | null = null,
    ) => {
      const STEP = 34;
      const queued = images.map((img, i) => ({
        img,
        ghostId: generateId(),
        x: clientX + STEP * i,
        y: clientY + STEP * i,
      }));
      if (queued.length === 0) return;
      void (async () => {
        // Ask BEFORE the ghosts go up: the ghosts mean "working on it",
        // and nothing is being worked on while a dialog waits. Both
        // answers import the image — only the conversion differs.
        const choice = await askConvertMode(queued.length, queued[0].img.name);
        setImportGhosts((g) => [
          ...g,
          ...queued.map((q) => ({ id: q.ghostId, x: q.x, y: q.y, name: q.img.name })),
        ]);
        // ONE note per drop: each image reports into `reports` and the
        // lines are composed after the loop, so a batch reports once with
        // count-neutral lines instead of each image replacing the last.
        // An image refused by the budget and placed with "Add anyway"
        // reports under the same `dropId`, merging into this note rather
        // than replacing it — in either order.
        const dropId = generateId();
        const reports: ImageDropReport[] = [];
        for (const q of queued) {
          const r = await placeImageFile(q.img, q.x, q.y, q.ghostId, choice, dropId, droppedModelOrientation);
          if (r) reports.push(r);
        }
        useAppStore.getState().showImageDropReports(dropId, reports);
      })();
    },
    [placeImageFile, askConvertMode],
  );

  // A picture handed over from a dialog ("Use the picture itself" in the
  // generator): the same queue as a drop, at the spot named or the middle of
  // the view. Only real picture Files are taken — the event is the app's own,
  // but nothing here trusts its payload's shape.
  useEffect(() => {
    const onPlace = (e: Event) => {
      const detail = (e as CustomEvent<PlacePicturesDetail | null>).detail;
      const files = Array.isArray(detail?.files)
        ? detail.files.filter((f): f is File => f instanceof File && isImageFile(f)).slice(0, 8)
        : [];
      if (files.length === 0) return;
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return;
      const at = detail?.at;
      const spot = at && Number.isFinite(at.x) && Number.isFinite(at.y)
        ? flowToScreenPosition({ x: at.x, y: at.y })
        : { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      placePictureFiles(files, spot.x, spot.y);
    };
    window.addEventListener(PLACE_PICTURES_EVENT, onPlace);
    return () => window.removeEventListener(PLACE_PICTURES_EVENT, onPlace);
  }, [placePictureFiles, flowToScreenPosition]);

  /**
   * Bring OS files into the document: a DROP on the canvas (at the pointer) or
   * a PICK from either Import button (at the middle of the view;
   * utils/fileImport.ts). ONE partition and one set of rules, so a dropped and
   * a picked file always land the same way — each `.csv` becomes a Data node,
   * each picture an Image node, and a 3D model is not placed on the canvas at
   * all but handed to the 3D preview's own model path
   * (utils/previewModelDrop.ts). A pick also takes palettes and device
   * profiles, and says which files it cannot open; a drop ignores those.
   */
  const importFiles = useCallback(
    (list: File[], clientX: number, clientY: number, how: 'drop' | 'pick') => {
      const lang = useAppStore.getState().language;
      const csvs: File[] = [];
      const images: File[] = [];
      const models: File[] = [];
      // A `.zip` export or a shader script (.js/.mjs/.tsl) is a *project* —
      // importing it REPLACES the whole graph, so it can't be combined with
      // the loose data-file appends below (they would race the replace and
      // be lost).
      const projects: File[] = [];
      // The pick's own kinds: palettes, .json (a device profile or a palette)
      // and what nothing here reads. The embed has no 3D view and no Palettes
      // dialog, so a picked model or palette is one it cannot open there.
      const palettes: File[] = [];
      const jsons: File[] = [];
      const others: File[] = [];
      const embedded = isEmbedMode();
      // Partitioned ONCE and mutually exclusively (utils/fileImport.ts: the csv
      // test wins, a model is tested before a picture), so a mixed batch
      // places everything and no file can match twice.
      for (const f of list) {
        const kind = importFileKind(f);
        if (kind === 'csv') csvs.push(f);
        else if (kind === 'shader') projects.push(f);
        else if (kind === 'model') (how === 'pick' && embedded ? others : models).push(f);
        else if (kind === 'picture') images.push(f);
        else if (how === 'drop') continue;
        else if (kind === 'palette') (embedded ? others : palettes).push(f);
        else if (kind === 'json') jsons.push(f);
        else others.push(f);
      }
      if (others.length > 0) {
        window.alert(
          fillTemplate(t('FastShaders cannot open {names} here.', lang), {
            names: others.map((f) => `“${f.name}”`).join(', '),
          }),
        );
      }

      // Project import wins and is exclusive: load exactly one and ignore
      // everything else (with a notice) rather than clobbering the imported
      // graph with appended data nodes — or losing one project to another.
      if (projects.length > 0) {
        const proj = projects[0];
        const ignored = projects.length - 1 + csvs.length + images.length + palettes.length + jsons.length;
        // Everything this import still owes once the shader half has settled:
        // the 3D model that came with it (PAIRED, so the preview never offers
        // to build a shader from it) and the "other files ignored" notice,
        // which may only follow an import that actually landed.
        const finishDrop = (ok: boolean) => {
          if (models.length > 0) requestPreviewModelLoad(models[0], { pairedWithShader: true });
          if (ok && ignored > 0) {
            window.alert(
              fillTemplate(
                t(
                  how === 'drop'
                    ? 'Loaded {name}. {n} other dropped file(s) were ignored — drop a project on its own.'
                    : 'Loaded {name}. {n} other file(s) were ignored — open a shader on its own.',
                  lang,
                ),
                { name: `“${proj.name}”`, n: ignored },
              ),
            );
          }
        };
        if (how === 'pick') {
          // A PICKED shader is already an instruction to open it: no Open or
          // Add question (that belongs to a drop).
          openDroppedShader(proj)
            .then((result) => {
              if (result === null) {
                window.alert(
                  t('{name} does not contain a shader script (.js / .mjs / .tsl).', lang)
                    .replace('{name}', () => `“${proj.name}”`),
                );
              }
              finishDrop(result !== null);
            })
            .catch((err) => {
              // Imported files are adversarial input — a failure must surface.
              if (reportZipImportError(err, proj.name)) return;
              window.alert(
                fillTemplate(t('Could not import {name}: {reason}', lang), {
                  name: `“${proj.name}”`,
                  reason: err instanceof Error ? err.message : String(err),
                }),
              );
            });
          return;
        }
        // A dropped shader ASKS first — Open or Add (utils/shaderDropRequest.ts).
        // The dialog owns the import and every message about it from here, and
        // calls back when it settles so the rest of the drop can follow; a
        // CANCELLED drop is dropped whole, model included.
        requestShaderImport(proj, 'dom', (outcome) => {
          if (outcome !== 'cancelled') finishDrop(outcome === 'imported');
        });
        return;
      }

      // No project file: csv + image appends don't conflict (each addNode is a
      // functional update). Shared cascade so multi-file drops don't overlap.
      const STEP = 34;
      let slot = 0;
      // As on the preview, only the first model is used.
      if (models.length > 0) requestPreviewModelLoad(models[0]);
      // Pictures in the same drop are stored for THIS model, not the one on
      // screen: the preview shows it only after its own read — a textured GLB
      // only after its dialog — long after they are encoded.
      const droppedModelOrientation =
        models.length > 0 && images.length > 0 ? droppedModelPictureOrientation(models[0]) : null;
      for (const csv of csvs) {
        const off = STEP * slot++;
        placeCsvFile(csv, clientX + off, clientY + off);
      }
      placePictureFiles(images, clientX + STEP * slot, clientY + STEP * slot, droppedModelOrientation);
      slot += images.length;
      // A palette opens the Palettes dialog, which reads it as its own "Open
      // file" does; a .json is a device profile or, failing that, a palette.
      for (const p of palettes) requestPaletteImport(p);
      for (const j of jsons) {
        j.text()
          .then((text) => {
            if (importCostJsonText(text, j.name, lang)) return;
            if (!embedded && looksLikePaletteFile(text)) {
              requestPaletteImport(j);
              return;
            }
            window.alert(
              fillTemplate(t('{name} is neither a device profile nor a FastShaders palette.', lang), { name: `“${j.name}”` }),
            );
          })
          .catch(() => window.alert(t('Could not read {name}.', lang).replace('{name}', () => `“${j.name}”`)));
      }
    },
    [placeCsvFile, placePictureFiles],
  );

  // An Import button's pick, at the middle of the view: the canvas's own
  // button, and the code panel's through IMPORT_FILES_EVENT.
  const importPickedFiles = useCallback(
    (picked: File[]) => {
      if (picked.length === 0) return;
      const rect = canvasRef.current?.getBoundingClientRect();
      const x = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
      const y = rect ? rect.top + rect.height / 2 : window.innerHeight / 2;
      importFiles(picked, x, y, 'pick');
    },
    [importFiles],
  );
  const onImportFileChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const picked = Array.from(e.target.files ?? []);
      e.target.value = '';
      importPickedFiles(picked);
    },
    [importPickedFiles],
  );
  useEffect(() => {
    const onImport = (e: Event) => importPickedFiles(importFilesOf(e));
    window.addEventListener(IMPORT_FILES_EVENT, onImport);
    return () => window.removeEventListener(IMPORT_FILES_EVENT, onImport);
  }, [importPickedFiles]);

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      clearEdgeHighlight();

      // OS file drop (a real file from disk), through the one path a picked
      // file takes too (`importFiles`). Checked first because
      // dataTransfer.files is only populated for genuine file drops, never
      // for the app's internal tile drags.
      const files = event.dataTransfer.files;
      if (files && files.length > 0) {
        // A drop carrying OS files is never a tile drag — any live tile
        // payload record or connect preview is stale (a swallowed dragend
        // can leave both armed) and must be healed here, or the next
        // palette interaction would inherit a plan it never previewed.
        clearConnectPreview();
        endHtml5TileDrag();

        // A benchmark complexity .json isn't a graph file — the canvas doesn't
        // import it (drops are restricted to the cost bar + code panel). Point
        // the user at the right target instead of silently ignoring it.
        // Read here rather than subscribed, so the drop handler's deps don't move.
        const lang = useAppStore.getState().language;
        if (files.length === 1 && /\.json$/i.test(files[0].name)) {
          window.alert(t('Drop a benchmark complexity.json on the cost bar (top-right) or the code panel to reprice nodes.', lang));
          return;
        }
        importFiles(Array.from(files), event.clientX, event.clientY, 'drop');
        // A real file drop never doubles as a tile drag — swallow it even when
        // nothing matched instead of falling through to the getData branches.
        return;
      }

      // Saved-group drag payload takes precedence over a regular node-type drag
      // (the two payloads can't both be set at once but we check this one first
      // so the regular path doesn't accidentally swallow it).
      const savedGroupId = event.dataTransfer.getData(SAVED_GROUP_DRAG_TYPE);
      if (savedGroupId) {
        placeTilePayload({ kind: 'savedGroup', id: savedGroupId }, event.clientX, event.clientY);
        return;
      }
      const textureId = event.dataTransfer.getData(BUILTIN_TEXTURE_DRAG_TYPE);
      if (textureId) {
        placeTilePayload({ kind: 'texture', id: textureId }, event.clientX, event.clientY);
        return;
      }
      const presetId = event.dataTransfer.getData(BUILTIN_PRESET_DRAG_TYPE);
      if (presetId) {
        placeTilePayload({ kind: 'preset', id: presetId }, event.clientX, event.clientY);
        return;
      }
      const nodeType = event.dataTransfer.getData('application/reactflow-type');
      if (!nodeType) {
        // Unrecognized drop — tear down any preview armed during its dragover.
        clearConnectPreview();
        return;
      }
      // A Portal Out tile names its portal beside the type (PortalTileCard).
      const link = nodeType === TUNNEL_OUT_TYPE ? event.dataTransfer.getData(PORTAL_LINK_DRAG_TYPE) : '';
      placeTilePayload(link ? { kind: 'node', nodeType, link } : { kind: 'node', nodeType }, event.clientX, event.clientY);
    },
    [clearEdgeHighlight, clearConnectPreview, placeTilePayload, importFiles],
  );


  // Pick a contrast color for the canvas-scoped badge text + 1-channel edges
  // (black on light bg, an eased-down white on dark). Same value drives both,
  // so they always flip together when the user picks a new background.
  // `canvasInkColor`, not `getContrastColor`: pure white wires on a dark
  // backdrop glare and read as brighter than the nodes they connect — see that
  // function for why only the white end is eased.
  const contrastColor = canvasInkColor(nodeEditorBgColor);
  const contrastShadow = canvasInkShadow(contrastColor);
  // The dot-grid color is a React Flow PROP (SVG fill), so tokens.css can't
  // reach it — flip it here, following the CANVAS backdrop (subtle either way).
  const gridColor = canvasGridColor(contrastColor);
  // NB no `--canvas-bg` here: the canvas color is applied directly to the React
  // Flow root. Publishing it as a var invited chrome (the asset bar) to tint
  // itself with the user's canvas pick, which it must not do.
  /**
   * How far the SELECTED cards overhang React Flow's selection rectangle on the
   * right and bottom, in flow px — cost-scaled nodes paint larger than the box
   * it measures. A difference of UNIONS, never a per-node max; NodeEditor.css.
   * Keyed on `costVersion` too: a device change or a dropped profile rescales
   * every card (its price, and the budget it is a share of) without touching
   * `nodes`, and the rectangle must follow the cards.
   */
  const costVersion = useAppStore((s) => s.costVersion);
  const selectionOverflow = useMemo(() => {
    let measuredR = -Infinity, measuredB = -Infinity;
    let visualR = -Infinity, visualB = -Infinity;
    for (const n of nodes) {
      if (!n.selected) continue;
      const p = nodeAbsolutePos(n, nodes);
      const m = getNodeSize(n);
      const v = nodeVisualSize(n, edges);
      measuredR = Math.max(measuredR, p.x + m.w);
      measuredB = Math.max(measuredB, p.y + m.h);
      visualR = Math.max(visualR, p.x + v.w);
      visualB = Math.max(visualB, p.y + v.h);
    }
    if (!Number.isFinite(measuredR)) return { dr: 0, db: 0 };
    return {
      dr: Math.max(0, visualR - measuredR),
      db: Math.max(0, visualB - measuredB),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- costVersion is the cache key for the module-level price table and device budget nodeVisualSize reads
  }, [nodes, edges, costVersion]);

  const canvasCssVars = {
    '--node-cost-text': contrastColor,
    '--node-cost-text-shadow': contrastShadow,
  } as React.CSSProperties;

  const canvasRef = useRef<HTMLDivElement>(null);

  // Keyboard navigation: Tab cycles nodes (canvas-scoped), arrows move the
  // focused node, Cmd/Ctrl+arrows walk the graph, Alt+arrows cycle panes. It
  // runs in CAPTURE phase so it can stand in front of React Flow's own node
  // onKeyDown rather than firing alongside it — see useKeyboardNav.ts.
  useKeyboardNav({ drawToolActive });


  // The bare canvas keys: Shift+A and Space open the Add-node menu at the
  // centre, F frames the SELECTION (nothing selected: the whole graph), A
  // selects every visible node. docs/dev/canvas-interaction.md, "F frames…".
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      // An ALLOW-list: the press must land on the canvas or nowhere (body).
      // In Chromium Monaco types through a div carrying an EditContext, which
      // the typing guard did not know until 2026-10-11, so these keys leaked
      // out of the code panel. The guard counts it now; this stays as defence
      // in depth, since a deny-list only excludes the surfaces someone knew of.
      const target = e.target instanceof Element ? e.target : null;
      const onCanvas = target ? canvasRef.current?.contains(target) === true : true;
      const unfocused = target === document.body || target === document.documentElement;
      if (!onCanvas && !unfocused) return;
      // `body` is also where focus falls when a focused element inside an open
      // dialog goes away, so the allow-list alone lets A select every node and
      // Space open the Add-node menu (stealing the dialog's focus) behind it
      // (measured 2026-10-11, Feedback dialog). The accelerators' guard, verbatim.
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // No canvas key under a Branch-out wire (branchOut.ts).
      if (branchOutActive()) return;
      // 1 / 2 / 3: held, the next click on empty canvas drops a constant
      // there (onPaneClick). By the key's PLACE as well as its character, so
      // a layout that types the digits with Shift arms too.
      const constType = constantKeyType(e);
      if (constType) {
        heldConstRef.current = constType;
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 'a' && !e.shiftKey) {
        e.preventDefault();
        const changes = selectAllChanges(useAppStore.getState().nodes);
        if (changes.length) useAppStore.getState().onNodesChange(changes);
        return;
      }
      if (key === 'f' && !e.shiftKey) {
        e.preventDefault();
        // ONE selected portal end: F goes on to the NEXT end of its portal
        // (owner, 2026-11-24; portalActions.ts `cyclePortalFocus`), on the
        // same glide, selection only. Anything else is framed as ever.
        if (cyclePortalFocus(fitView)) return;
        const nodesNow = useAppStore.getState().nodes;
        const selected = nodesNow.filter((n) => n.selected).map((n) => n.id);
        if (!focusNodes(fitView, nodesNow, selected)) glideFitAll(fitView);
        return;
      }
      const openAddMenuAtCentre = () => {
        const rect = canvasRef.current?.getBoundingClientRect();
        if (!rect) return;
        e.preventDefault();
        useAppStore
          .getState()
          .openContextMenu(rect.left + rect.width / 2, rect.top + rect.height / 2, 'canvas');
      };
      if (key === ' ' && !e.shiftKey) {
        // Space is "activate the focused control": never steal it from a
        // button, a link or a focused node (outputFocus.test.ts).
        const el = e.target instanceof Element ? e.target : null;
        if (el?.closest('button, [role="button"], a[href], summary, .react-flow__node')) return;
        openAddMenuAtCentre();
        return;
      }
      if (!e.shiftKey || key !== 'a') return;
      openAddMenuAtCentre();
    };
    // A held constant key is put down on its release (any guard state: a key
    // released over a dialog is still released) and when the window loses
    // focus, so it can never stay stuck.
    const onKeyUp = (e: KeyboardEvent) => {
      if (heldConstRef.current && constantKeyType(e) === heldConstRef.current) heldConstRef.current = null;
    };
    const onBlur = () => { heldConstRef.current = null; };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [fitView]);

  // Ctrl (Windows, Linux) / Cmd (macOS) + DRAG on a Branch pulls a new wire
  // out of it (owner, 2026-11-24; branchOut.ts `installBranchPull`): the
  // press is held back from the node drag, and past the slop it becomes the
  // menu's Branch out under the held button. A Ctrl/Cmd click stays Attach.
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    return installBranchPull(el);
  }, []);

  // Touch d3 cannot hear (touchAsMouse.ts): replay its node / selection-box
  // drags as the mouse events React Flow's d3-drag listens for.
  useEffect(() => {
    const el = canvasRef.current;
    if (!el || !TOUCH_UNDETECTED) return;
    return installTouchAsMouse(el);
  }, []);

  // Touch/pen long-press → context menu. We dispatch a synthetic `contextmenu`
  // MouseEvent on the original DOM target so React Flow's existing per-element
  // handlers (onPaneContextMenu / onNodeContextMenu / onEdgeContextMenu /
  // onSelectionContextMenu) route the gesture exactly as a right-click would —
  // no duplicate hit-testing here. Handles get skipped so a long-press on a
  // port doesn't pop a menu mid-connection-drag.
  useLongPress(canvasRef, (target, clientX, clientY) => {
    if (target.closest('.react-flow__handle')) return;
    const evt = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX,
      clientY,
      button: 2,
    });
    target.dispatchEvent(evt);
  });

  // Touch-drag landing pad: tiles (NodePreviewCard / SavedGroupCard /
  // TextureCard) dispatch these events on the canvas — moves drive the same
  // drag-connect / drop-on-edge previews HTML5 dragover shows, the drop
  // routes through the same placement logic as HTML5 DnD, and end (any drag
  // teardown, including HTML5 dragend) clears the previews.
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const onDropEvt = (event: Event) => {
      const detail = (event as CustomEvent<TileDropEventDetail>).detail;
      placeTilePayload(detail.payload, detail.clientX, detail.clientY, detail.activate ?? false);
    };
    const onMoveEvt = (event: Event) => {
      const detail = (event as CustomEvent<TileDropEventDetail>).detail;
      previewTileAt(detail.payload, detail.clientX, detail.clientY);
    };
    const onEndEvt = () => {
      clearConnectPreview();
      clearEdgeHighlight();
    };
    el.addEventListener(TILE_DROP_EVENT, onDropEvt);
    el.addEventListener(TILE_DRAG_MOVE_EVENT, onMoveEvt);
    el.addEventListener(TILE_DRAG_END_EVENT, onEndEvt);
    return () => {
      el.removeEventListener(TILE_DROP_EVENT, onDropEvt);
      el.removeEventListener(TILE_DRAG_MOVE_EVENT, onMoveEvt);
      el.removeEventListener(TILE_DRAG_END_EVENT, onEndEvt);
    };
  }, [placeTilePayload, previewTileAt, clearConnectPreview, clearEdgeHighlight]);
  // React Flow's d3-zoom filter refuses panning inside `.nopan`, which the
  // selection wrapper carries; drop it for the length of a middle/right press
  // so that press can still pan.
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const handler = (e: MouseEvent) => {
      if (e.button === 0) return;
      const sel = (e.target as HTMLElement).closest('.react-flow__nodesselection');
      if (sel && sel.classList.contains('nopan')) {
        sel.classList.remove('nopan');
        requestAnimationFrame(() => sel.classList.add('nopan'));
      }
    };
    el.addEventListener('mousedown', handler, true);
    return () => el.removeEventListener('mousedown', handler, true);
  }, []);

  // Wheel: horizontal always pans; vertical zooms (React Flow) or, with
  // `trackpadScroll` on, pans. A SETTING, never a device sniff —
  // docs/dev/canvas-interaction.md, "Canvas navigation".
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return; // pinch-to-zoom / explicit zoom
      // Floating chrome inside the canvas opts out, or this capture-phase
      // listener pans the graph under a wheel aimed at it (canvasWheel.test.ts).
      if ((e.target as Element | null)?.closest?.('.nowheel')) return;
      // Read at EVENT time: the listener is bound once, so a closed-over value
      // would freeze the setting at mount.
      const panVertically = useAppStore.getState().trackpadScroll;
      if (!panVertically && e.deltaX === 0) return; // → React Flow zooms
      e.preventDefault();
      e.stopImmediatePropagation();
      // This pan is a programmatic setViewport, so onMoveStart cannot tell it
      // from a glide — drop any pending zoom-button target here instead (the
      // double-tap drag and the two-finger touch path below do the same).
      zoomGlideRef.current = null;
      const vp = getViewport();
      setViewport({
        x: vp.x - e.deltaX,
        y: panVertically ? vp.y - e.deltaY : vp.y,
        zoom: vp.zoom,
      });
    };

    el.addEventListener('wheel', onWheel, { passive: false, capture: true });
    return () => el.removeEventListener('wheel', onWheel, { capture: true } as EventListenerOptions);
  }, [getViewport, setViewport]);

  // Double-tap-and-drag to pan. On a trackpad the natural "grab" gesture is
  // tap-tap-hold-drag; on touch it's the same with fingers. `panOnDrag={[1, 2]}`
  // only pans with middle/right buttons, so without this the second press
  // lands on a node (often a group) and starts a node drag instead of a canvas
  // pan. We intercept the second pointerdown in the capture phase, block React
  // Flow from seeing it, and take over the gesture by rewriting the viewport
  // ourselves. Pointer events cover mouse, trackpad, touch and pen uniformly.
  useEffect(() => {
    const el = canvasRef.current;
    // Coarse pointers pan with two fingers (the touch-nav effect below), so
    // the one-finger double-tap-drag pan is disabled there — two quick finger
    // taps would otherwise false-trigger it. Desktop/trackpad keep it.
    if (!el || isCoarsePointer) return;

    let lastDownAt = 0;
    let panning = false;
    let activePointerId = -1;
    let panStart = { x: 0, y: 0 };
    let vpStart = { x: 0, y: 0, zoom: 1 };
    const DOUBLE_MS = 300;

    const isInteractive = (target: EventTarget | null) => {
      const t = target as HTMLElement | null;
      return !!t?.closest('input, textarea, select, button, .nodrag, [contenteditable="true"]');
    };

    const onDown = (e: PointerEvent) => {
      // Draw mode owns primary-button gestures — the draw-capture handler runs
      // instead (it stopImmediatePropagation's, but bail here too in case order
      // ever changes).
      if (useAppStore.getState().drawToolActive) { lastDownAt = 0; return; }
      // An Alt press is the cut stroke's (useCutStroke), never a pan.
      if (e.altKey) { lastDownAt = 0; return; }
      // Primary button only (e.button === 0 for left-click / first-touch / pen-tip).
      if (e.button !== 0 || isInteractive(e.target)) {
        lastDownAt = 0;
        return;
      }
      const now = Date.now();
      const second = now - lastDownAt < DOUBLE_MS;
      lastDownAt = second ? 0 : now;
      if (!second) return;

      e.preventDefault();
      e.stopImmediatePropagation();
      panning = true;
      activePointerId = e.pointerId;
      panStart = { x: e.clientX, y: e.clientY };
      vpStart = getViewport();
      document.body.style.cursor = 'grabbing';
      document.body.style.userSelect = 'none';
    };

    const onMove = (e: PointerEvent) => {
      if (!panning || e.pointerId !== activePointerId) return;
      zoomGlideRef.current = null; // a user pan — see zoomGlideRef
      setViewport({
        x: vpStart.x + (e.clientX - panStart.x),
        y: vpStart.y + (e.clientY - panStart.y),
        zoom: vpStart.zoom,
      });
    };

    const onUp = (e: PointerEvent) => {
      if (!panning || e.pointerId !== activePointerId) return;
      panning = false;
      activePointerId = -1;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };

    el.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      el.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [getViewport, setViewport, isCoarsePointer]);

  // Draw mode: freehand ink capture. Same capture-phase pattern as the
  // double-tap pan — a pointerdown listener on the canvas that, when draw mode
  // is active, swallows the gesture (stopImmediatePropagation, so React Flow
  // never pans / selects / node-drags) and draws instead. Pen strokes update
  // livePathRef imperatively per move (no store write until release, so no
  // per-frame graph clone) and commit as ONE undo entry via addStroke; the
  // eraser removes strokes under the cursor, bracketed into one undo entry.
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;

    let drawing = false;
    let ptrId = -1;
    let erasing = false;
    const pts: number[] = [];
    let lastScreen = { x: 0, y: 0 };

    const isChrome = (t: EventTarget | null) =>
      !!(t as HTMLElement | null)?.closest(
        'input, textarea, select, button, .nodrag, [contenteditable="true"], .react-flow__panel',
      );
    const flow = (e: PointerEvent) => screenToFlowPosition({ x: e.clientX, y: e.clientY });
    const updateLive = () => livePathRef.current?.setAttribute('d', splinePath(strokePointPairs(pts)));

    const eraseAt = (fx: number, fy: number) => {
      const store = useAppStore.getState();
      const rad = 12 / getViewport().zoom; // eraser radius, screen px → flow units
      const hit: string[] = [];
      for (const s of store.drawings) {
        const b = strokeBounds(s.points);
        const pad = rad + s.width / 2;
        if (fx < b.minX - pad || fx > b.maxX + pad || fy < b.minY - pad || fy > b.maxY + pad) continue;
        if (distancePointToSpline(strokePointPairs(s.points), fx, fy) <= pad) hit.push(s.id);
      }
      if (hit.length) store.eraseStrokeIds(hit);
    };

    const onDown = (e: PointerEvent) => {
      const store = useAppStore.getState();
      // Only the primary finger/pen draws — a second finger is a two-finger
      // navigation gesture (handled by the touch-nav effect), never more ink.
      if (!store.drawToolActive || e.button !== 0 || !e.isPrimary || isChrome(e.target)) return;
      // The scissors' drag is a cut stroke (useCutStroke), never ink.
      if (store.drawCut) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      drawing = true;
      ptrId = e.pointerId;
      erasing = store.drawEraser;
      try { el.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
      lastScreen = { x: e.clientX, y: e.clientY };
      const p = flow(e);
      if (erasing) {
        store.beginInteraction(); // one undo entry for the whole erase gesture
        eraseAt(p.x, p.y);
      } else {
        pts.length = 0;
        pts.push(p.x, p.y);
        updateLive();
      }
    };

    const onMove = (e: PointerEvent) => {
      // Pause the stroke while a second finger navigates (pan/pinch-zoom); it
      // resumes when the nav gesture ends and the primary finger keeps moving.
      if (!drawing || e.pointerId !== ptrId || twoFingerNavRef.current) return;
      const p = flow(e);
      if (erasing) { eraseAt(p.x, p.y); return; }
      // Decimate: drop samples < 2 screen px from the last kept point, and stop
      // at the per-stroke cap.
      const dx = e.clientX - lastScreen.x, dy = e.clientY - lastScreen.y;
      if (dx * dx + dy * dy < 4) return;
      if (pts.length / 2 >= MAX_POINTS_PER_STROKE) return;
      lastScreen = { x: e.clientX, y: e.clientY };
      pts.push(p.x, p.y);
      updateLive();
    };

    const onUp = (e: PointerEvent) => {
      if (!drawing || e.pointerId !== ptrId) return;
      drawing = false;
      ptrId = -1;
      try { el.releasePointerCapture(e.pointerId); } catch { /* already released */ }
      const store = useAppStore.getState();
      if (erasing) {
        store.endInteraction();
        erasing = false;
        return;
      }
      if (pts.length >= 4) {
        store.addStroke({
          id: generateId(),
          color: store.drawColor,
          opacity: quantizeOpacity(store.drawOpacity),
          width: store.drawWidth,
          points: pts.slice(),
        } satisfies DrawStroke);
      }
      // Committed stroke now renders from the store — clear the live path.
      livePathRef.current?.setAttribute('d', '');
      pts.length = 0;
    };

    el.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      // Close a bracket the erase gesture still holds. `onUp` covers pointerup
      // AND pointercancel, so the only leak is an unmount (or an effect re-run)
      // MID-erase — and a leaked bracket is silent and permanent: pushHistory
      // hard-bails while `coalescingHistory` is true, so every later edit in
      // the session becomes unrecoverable by undo. Every other bracket owner
      // closes on unmount too (DragNumberInput, useHistoryBracket,
      // useKeyboardNav, and asOneHistoryEntry's `finally`).
      if (erasing) {
        useAppStore.getState().endInteraction();
        erasing = false;
      }
      el.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [screenToFlowPosition, getViewport]);

  // The cut stroke: Alt/⌥ + drag from empty canvas or a wire, or a drag with
  // the draw toolbar's scissors, removes every wire it crosses (one undo).
  useCutStroke({
    canvasRef, lineRef: cutLineRef, screenToFlowPosition, flowToScreenPosition, getViewport, getInternalNode,
    twoFingerNavRef, setCanvasBusy, flowStore,
  });

  // Two-finger touch navigation: pan (centroid drag) + pinch-zoom, anchored to
  // the pinch centre. On coarse pointers React Flow's own drag-to-pan is OFF
  // (panOnDrag={false}) so ONE finger is free to drag nodes/edges and marquee
  // select — but that same flag also disables React Flow's native touch
  // pan/zoom, so we re-create the two-finger gesture here (same capture-phase
  // pattern as the draw + double-tap-pan handlers). We stopImmediatePropagation
  // so a second finger cleanly takes over from any in-progress one-finger node
  // drag (its touchmoves never reach React Flow's d3-drag). One-finger touches
  // (touches.length !== 2) are ignored and flow straight through to React Flow.
  // Not attached on a mouse — desktop is untouched.
  useEffect(() => {
    const el = canvasRef.current;
    if (!el || !isCoarsePointer) return;

    let active = false;
    let d0 = 1;      // initial pinch distance
    let cx0 = 0, cy0 = 0;        // initial centroid (client)
    let z0 = 1, vpx0 = 0, vpy0 = 0;   // viewport at gesture start
    let fx = 0, fy = 0;          // flow point under the initial centroid
    const clampZ = (z: number) => Math.min(3, Math.max(0.1, z));
    const centroid = (t: TouchList) => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });
    const spread = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      active = true;
      twoFingerNavRef.current = true;
      // The first finger of this gesture may already have opened React Flow's
      // rubber band (selectionOnDrag stays ON for touch, so ONE finger on the
      // empty canvas draws a selection box). A second finger means navigation:
      // drop the band, or it keeps tracking the first finger while the view
      // pans. Its pointermove/pointerup handlers bail on a null rect.
      flowStore.setState({ userSelectionRect: null, userSelectionActive: false });
      // The first pinch finger may have landed on a socket (its pointerdown
      // fired before this touchstart could be intercepted) — dismiss the
      // tooltip it popped now that the gesture is known to be navigation.
      clearSocketTapTooltip();
      const c = centroid(e.touches);
      cx0 = c.x; cy0 = c.y;
      d0 = spread(e.touches) || 1;
      const vp = getViewport();
      z0 = vp.zoom; vpx0 = vp.x; vpy0 = vp.y;
      const f = screenToFlowPosition({ x: cx0, y: cy0 });
      fx = f.x; fy = f.y;
    };

    const onMove = (e: TouchEvent) => {
      if (!active || e.touches.length < 2) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const c = centroid(e.touches);
      const z = clampZ(z0 * (spread(e.touches) / d0));
      // screen = flow*zoom + viewport (+ container origin). Holding the flow
      // point (fx,fy) under the moving centroid gives pan+zoom without needing
      // the container origin: vp = vp0 + (centreΔ) + flowPt*(z0 − z).
      zoomGlideRef.current = null; // a user pinch/pan — see zoomGlideRef
      setViewport({
        x: vpx0 + (c.x - cx0) + fx * (z0 - z),
        y: vpy0 + (c.y - cy0) + fy * (z0 - z),
        zoom: z,
      });
    };

    const onEnd = (e: TouchEvent) => {
      if (!active) return;
      if (e.touches.length < 2) {
        active = false;
        twoFingerNavRef.current = false;
      }
    };

    el.addEventListener('touchstart', onStart, { capture: true, passive: false });
    el.addEventListener('touchmove', onMove, { capture: true, passive: false });
    el.addEventListener('touchend', onEnd, { capture: true });
    el.addEventListener('touchcancel', onEnd, { capture: true });
    return () => {
      el.removeEventListener('touchstart', onStart, { capture: true } as EventListenerOptions);
      el.removeEventListener('touchmove', onMove, { capture: true } as EventListenerOptions);
      el.removeEventListener('touchend', onEnd, { capture: true } as EventListenerOptions);
      el.removeEventListener('touchcancel', onEnd, { capture: true } as EventListenerOptions);
    };
  }, [isCoarsePointer, getViewport, setViewport, screenToFlowPosition, flowStore]);

  // The import one-liner clears itself. Keyed on the note's id so a second
  // drop restarts the clock instead of inheriting the first one's timer, and
  // the guard means a note dismissed by hand can't be cleared twice.
  useEffect(() => {
    if (!importNote) return;
    const id = importNote.id;
    // A GLB build's report is several lines and the only place the build
    // says what it did, so it stays up longer (importNoteLifetimeMs).
    const timer = window.setTimeout(() => {
      useAppStore.getState().dismissImportNote(id);
    }, importNoteLifetimeMs(importNote));
    return () => window.clearTimeout(timer);
  }, [importNote]);

  // ARMS a fit on fs:graph-imported / fs:graph-new / fs:graph-merged and fires
  // it from the [nodes] effect, once the new graph has rendered and measured
  // (docs/dev/graph-and-store.md, "An import auto-frames the canvas").
  const importFitArmedRef = useRef(false);
  const importFitTimerRef = useRef(0);
  const importFitRafRef = useRef(0);
  useEffect(() => {
    const arm = () => {
      importFitArmedRef.current = true;
      window.clearTimeout(importFitTimerRef.current);
      importFitTimerRef.current = window.setTimeout(() => {
        importFitArmedRef.current = false;
      }, IMPORT_FIT_TIMEOUT_MS);
    };
    window.addEventListener('fs:graph-imported', arm);
    // `newGraph()` called on the store directly (EvalGate's
    // `cleanSlateForStudy`) has no NEW button to frame it, so it arms here too.
    window.addEventListener('fs:graph-new', arm);
    // Nodes arrived but the DOCUMENT did not change (`commitGlbImport`,
    // `addDroppedShader`).
    window.addEventListener(GRAPH_MERGED_EVENT, arm);
    return () => {
      window.removeEventListener('fs:graph-imported', arm);
      window.removeEventListener('fs:graph-new', arm);
      window.removeEventListener(GRAPH_MERGED_EVENT, arm);
      window.clearTimeout(importFitTimerRef.current);
      cancelAnimationFrame(importFitRafRef.current);
    };
  }, []);

  useEffect(() => {
    if (!importFitArmedRef.current) return;
    importFitArmedRef.current = false;
    window.clearTimeout(importFitTimerRef.current);
    // Held in a ref and torn down only on unmount, NOT by this effect's
    // cleanup: the cost pass re-renders `nodes` inside the two-frame window.
    importFitRafRef.current = requestAnimationFrame(() => {
      importFitRafRef.current = requestAnimationFrame(() => fitView(FIT_VIEW_OPTIONS));
    });
  }, [nodes, fitView]);

  // NEW: optionally export the current shader, then reset the graph to a bare
  // Output node (one undo entry) and frame it. The export runs FIRST — it
  // reads the store imperatively at call time, so it must see the old graph.
  // That includes the export pre-flight (N1): it must finish before newGraph(),
  // which REMOVES the preview model, and its "without the 3D model" rebuild
  // reads the store too. Cancel in the size dialog ABANDONS NEW, because the
  // user asked to save first; the graph stays, and NEW can be reopened and
  // answered with "Start NEW".
  /**
   * The NEW dialog's two answers, SEPARATE since it grew a second button.
   *
   * They used to be one `startNewShader(save)`: with `save` it exported and
   * then reset, and a cancelled export pre-flight `return`ed — abandoning NEW
   * as well. That coupling is what the two-button row removes. Export Current
   * now only exports (the dialog stays open and says "Exported!"), and Start
   * NEW only resets; the user decides whether they want both, and in which
   * order.
   *
   * `false` on a cancelled pre-flight is what stops the dialog claiming a file
   * that was never written.
   */
  const exportCurrentShader = useCallback(async () => {
    const bundle = await buildShaderExportChecked({
      preflight: askExportPreflight,
      glb: glbExportUi,
      delivery: 'download',
      // A save before NEW wipes the canvas ("the whole project embedded"), so
      // it never honours the EXPORT popover's unconnected-nodes row.
      scope: 'whole',
    });
    if (!bundle) return false;
    downloadShader(bundle);
    return true;
  }, [askExportPreflight, glbExportUi]);

  const startNewShader = useCallback(
    () => {
      setNewShaderOpen(false);
      useAppStore.getState().newGraph();
      // The viewport is unchanged by the reset, so the lone Output node at the
      // origin can land off-screen. Two frames, like the tile-drop snap: the
      // first lets React commit the node, the second lets React Flow measure
      // it — fitView frames the MEASURED box, and an unmeasured node would be
      // fitted as a zero-size point at maxZoom.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => fitView(FIT_VIEW_OPTIONS)),
      );
    },
    [fitView],
  );

  return (
    <div className="node-editor" style={canvasCssVars}>
      <div
        className={`node-editor__canvas${TOUCH_UNDETECTED ? ' fs-touch-as-mouse' : ''}${drawToolActive ? ' fs-draw-active' : ''}${drawToolActive && drawEraser ? ' fs-erase-active' : ''}${drawToolActive && drawCut ? ' fs-scissors-active' : ''}${connecting ? ' fs-connecting' : ''}${previewSrcId ? ' fs-previewing' : ''}`}
        ref={canvasRef}
        // HTML5 drag wandering off the canvas (into the code editor / assets
        // bar) must tear down the live previews — dragover stops firing here,
        // so nothing else would. relatedTarget is the element being entered;
        // moves between the canvas's own children are not a leave. Safari
        // leaves relatedTarget null on dragleave (WebKit bug 66547, fixed
        // only in 2026 builds), so fall back to coordinates there — a leave
        // fired inside the canvas rect is a child-boundary crossing, and
        // clearing on it would flicker the preview every crossing.
        onDragLeave={(e) => {
          const rt = e.relatedTarget as Node | null;
          if (rt && e.currentTarget.contains(rt)) return;
          if (!rt) {
            const r = e.currentTarget.getBoundingClientRect();
            if (
              e.clientX > r.left && e.clientX < r.right &&
              e.clientY > r.top && e.clientY < r.bottom
            ) return;
          }
          clearConnectPreview();
          clearEdgeHighlight();
        }}
      >
        {/* The wires' far end, made visible: one socket per contributing
            Output on the canvas's RIGHT edge. Outside <ReactFlow> deliberately
            — the wires are clipped by `.node-editor__canvas`, so an element
            that must sit ON that clip belongs beside the canvas chrome, not
            inside the transformed viewport. */}
        {!isEmbedMode() && <PreviewRail />}
        <div className="node-editor__cost-overlay">
          {/* The study's cost-feedback condition can hide the bar entirely
              (`?costbar=off` on the /eval launch URL). Outside eval mode the
              task defaults to visible, so this is inert for normal users. */}
          {evalTask().costBarVisible && (
            <CostBar onFocusOutput={hasOutput ? focusOutput : undefined} cyclesOutputs={outputCycles} />
          )}
        </div>
        {/* Top-RIGHT chrome, immediately left of the cost pill: start a fresh
            shader. Kept well away from the bottom-left working bar — it throws
            the whole document away (undoably, and after a save offer). */}
        <div className="node-editor__file-btns">
          <button
            type="button"
            className="node-editor__new-btn"
            onClick={() => setNewShaderOpen(true)}
            title={t('Start a new shader — offers to export the current one first; can be undone with Ctrl+Z / ⌘Z', language)}
          >
            {t('New', language)}
          </button>
          {/* IMPORT: the system file picker for EVERY kind of file FastShaders
              reads (utils/fileImport.ts), each landing as a drop of it would —
              except that a picked shader is an explicit OPEN: a picked file is
              already an instruction to open it, so it never asks Open or Add
              (that question belongs to a DROP). */}
          <button
            type="button"
            className="node-editor__new-btn node-editor__import-btn"
            onClick={() => importInputRef.current?.click()}
            title={t(IMPORT_BUTTON_TITLE, language)}
          >
            {t('Import', language)}
          </button>
          <input
            ref={importInputRef}
            type="file"
            multiple
            accept={IMPORT_FILE_ACCEPT}
            style={{ display: 'none' }}
            onChange={onImportFileChange}
          />
          {/* RECENT: the last shaders worked on, kept in this browser
              (src/backup/shaderBackups.ts). Never in a study session (owner,
              2026-12-03) and never embedded — the host holds the document. */}
          {!isEvalMode() && !isEmbedMode() && (
            <button
              type="button"
              className="node-editor__new-btn node-editor__import-btn"
              onClick={() => {
                requestPersistentStorageOnce();
                setRecentOpen(true);
              }}
              title={t('Bring back one of the last shaders you worked on', language)}
            >
              {t('Recent', language)}
            </button>
          )}
        </div>
        {/* The running lesson's panel (src/tutorials), bottom-right; renders
            nothing while no lesson runs. Inside the canvas div for fitView and
            canvas-relative placement, like the file buttons above. */}
        <TutorialPanel />
        <ReactFlow
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onConnectStart={onConnectStart}
          onConnectEnd={onConnectEnd}
          onNodeDragStart={onNodeDragStart}
          onNodeDrag={onNodeDrag}
          onNodeDragStop={onNodeDragStop}
          onSelectionDragStop={onSelectionDragStop}
          onPaneContextMenu={onPaneContextMenu}
          onNodeContextMenu={onNodeContextMenu}
          onEdgeContextMenu={onEdgeContextMenu}
          onEdgeClick={onEdgeClick}
          onEdgeDoubleClick={onEdgeDoubleClick}
          onSelectionContextMenu={onPaneContextMenu}
          onNodeClick={onNodeClick}
          onPaneClick={onPaneClick}
          onReconnectStart={onReconnectStart}
          onReconnect={onReconnect}
          onReconnectEnd={onReconnectEnd}
          onDragOver={onDragOver}
          onDrop={onDrop}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          defaultEdgeOptions={DEFAULT_EDGE_OPTIONS}
          deleteKeyCode={null}
          // React Flow makes every EDGE a tab stop by default, so a graph of N
          // nodes and E edges had N+E stops before the asset bar's dozens — Tab
          // was unusable as a way of reaching a node. Nodes stay focusable;
          // edges are reached from the node they touch.
          edgesFocusable={false}
          panActivationKeyCode={null}
          edgesReconnectable
          connectionRadius={CONNECTION_RADIUS}
          isValidConnection={isValidConnection}
          // Draw mode owns the left-drag gesture: turn React Flow's rubber-band
          // selection, node dragging, and element selection OFF while drawing,
          // so a stroke never also starts (and strands) a selection box. The
          // draw-capture handler still swallows the pointerdown; these props are
          // the declarative belt-and-suspenders that actually keep RF idle.
          // ON for touch too: ONE finger dragging the empty canvas draws the
          // selection box (panOnDrag is off there, so nothing else claims that
          // gesture). The old trap — the first finger of a two-finger pan
          // opening a band before the second landed — is closed by the touch-nav
          // effect, which cancels the band on the second touchstart.
          selectionOnDrag={!drawToolActive}
          nodesDraggable={!drawToolActive}
          elementsSelectable={!drawToolActive}
          selectionMode={SelectionMode.Partial}
          // Shift+click adds to the selection (Alt+click is Preview mode,
          // Ctrl/⌘+click the Attach list).
          multiSelectionKeyCode={MULTI_SELECT_KEYS}
          // Shift MUST be released from its DEFAULT job (hold-to-marquee) for
          // the line above to work at all: while selectionKeyCode is held, the
          // Pane's onPointerDownCapture stopPropagation()s a pointerdown that
          // landed on a NODE and opens a rubber band instead — so Shift+click
          // would start a marquee rather than extend the selection.
          // Nothing is lost: selectionOnDrag already gives a modifier-free
          // marquee by left-dragging empty canvas, and `isSelecting` reads
          // `selectionKeyPressed || userSelectionActive || selectionOnDrag`.
          selectionKeyCode={null}
          // Desktop (mouse): pan with middle/right button, left is free for
          // select/move. Touch/pen (coarse): turn drag-to-pan OFF so ONE finger
          // drags nodes/edges; TWO fingers pan + pinch-zoom via the touch-nav
          // effect above.
          panOnDrag={isCoarsePointer ? false : DESKTOP_PAN_ON_DRAG}
          zoomOnScroll
          // Double-click on a wire places a Branch (onEdgeDoubleClick). React
          // Flow attaches onEdgeDoubleClick as a plain synthetic handler, so it
          // CANNOT stopPropagation the pane's native d3 `dblclick.zoom` (which
          // fires first, at an ancestor) — leaving it on would zoom the canvas
          // every time a Branch is placed.
          zoomOnDoubleClick={false}
          // Fit only when there is nothing remembered. A stored viewport means
          // the user left the canvas somewhere deliberate and the graph it was
          // measured against is still on disk (utils/viewportMemory.ts); fitting
          // over it would throw that away on every reload. Both props apply on
          // the first render only, so this reads once and never flips.
          fitView={bootViewport == null}
          defaultViewport={bootViewport ?? undefined}
          // Without a cap, fitView blows a small graph (the first-open demo)
          // up to maxZoom=3 — nodes fill the screen. 1.5 opens the canvas 2x
          // further out; larger graphs that fit below 1.5 are unaffected, and
          // manual zoom can still reach 3.
          fitViewOptions={FIT_VIEW_OPTIONS}
          onError={onFlowError}
          // Pan/zoom brackets the iframe suppression; the matching release
          // lives in `rememberViewport`, which is this gesture's own end.
          onMoveStart={onMoveStartBusy}
          onMoveEnd={rememberViewport}
          minZoom={VIEWPORT_MIN_ZOOM}
          maxZoom={VIEWPORT_MAX_ZOOM}
          proOptions={PRO_OPTIONS}
          // Embedded, the host's 3D view shows through the canvas at the
          // host's opacity (embed/embedLook.ts); elsewhere the colour itself.
          style={{ background: canvasBackground(nodeEditorBgColor, isEmbedMode()) }}
        >
          <Background
            variant={BackgroundVariant.Cross}
            gap={20}
            size={1}
            color={gridColor}
          />
          {/* Symbolic Output→preview wire. In the viewport's layer at
              z-index -1: over the group frames, behind every wire and node
              card. Clipped by the pane, so it tucks behind the code/preview
              frames. */}
          {!isEmbedMode() && <PreviewLink />}
          {/* Preview mode's straight route line — ABOVE the nodes (z 5, before
              the panels in DOM order so the canvas bar still wins). */}
          <PreviewRoute />
          {/* Muted nodes' wrapper attribute (NodeBase.css dims them). */}
          <MutedMarks />
          {/* A selected or hovered Portal's marks and ghost lines. */}
          <PortalTrace />
          <DrawingLayer livePathRef={livePathRef} />
          {/* Bottom-LEFT canvas bar: undo/redo + draw tools + view controls
              in one pill (replaces the old toolbar history group, the RF
              Controls stack, and the top-center draw toolbar). */}
          <Panel position="bottom-left" className="fs-canvas-bar nodrag nowheel">
            {/* One bordered segment holding both, split by a hairline — and
                solid-filled curved arrows rather than the ↶/↷ text glyphs,
                which rendered thin and weightless next to the other controls.
                Inline SVG, not an icon font: the app self-hosts a woff2 SUBSET
                of Inter and must run offline. */}
            <div className="fs-canvas-bar__group fs-canvas-bar__group--history">
              <button
                type="button"
                className="fs-canvas-bar__btn fs-canvas-bar__btn--history"
                onClick={() => useAppStore.getState().undo()}
                disabled={!canUndo}
                title={t('Undo (Ctrl+Z / ⌘Z)', language)}
                aria-label={t('Undo', language)}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <path d="M12.5 8c-2.65 0-5.05.99-6.9 2.6L2 7v9h9l-3.62-3.62c1.39-1.16 3.16-1.88 5.12-1.88 3.54 0 6.55 2.31 7.6 5.5l2.37-.78C21.08 11.03 17.15 8 12.5 8z" />
                </svg>
              </button>
              <button
                type="button"
                className="fs-canvas-bar__btn fs-canvas-bar__btn--history"
                onClick={() => useAppStore.getState().redo()}
                disabled={!canRedo}
                title={t('Redo (Ctrl+Shift+Z / ⇧⌘Z)', language)}
                aria-label={t('Redo', language)}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <path d="M18.4 10.6C16.55 8.99 14.15 8 11.5 8c-4.65 0-8.58 3.03-9.96 7.22L3.9 16c1.05-3.19 4.05-5.5 7.6-5.5 1.95 0 3.73.72 5.12 1.88L13 16h9V7l-3.6 3.6z" />
                </svg>
              </button>
            </div>
            <div className="fs-canvas-bar__group">
              <DrawToolbar />
              <button
                ref={bgBtnRef}
                type="button"
                className="fs-canvas-bar__btn node-editor__bg-color-btn"
                title={t('Canvas background color', language)}
                aria-label={t('Canvas background color', language)}
                onClick={() => setBgPickerOpen((o) => !o)}
              >
                <span
                  className="node-editor__bg-color-swatch"
                  style={{ background: nodeEditorBgColor }}
                />
              </button>
              {/* `history="none"`: the canvas backdrop is a PREFERENCE —
                  `setNodeEditorBgColor` writes localStorage (per theme) and the
                  store, never pushHistory — so bracketing would push an undo
                  entry that restores nothing and clear the redo stack. */}
              {bgPickerOpen && (
                <ColorPickerPopover
                  anchor={bgBtnRef.current}
                  open={bgPickerOpen}
                  onClose={closeBgPicker}
                  value={nodeEditorBgColor}
                  onPick={setNodeEditorBgColor}
                  history="none"
                />
              )}
            </div>
            <div className="fs-canvas-bar__group">
              <button
                type="button"
                className="fs-canvas-bar__btn"
                onClick={() => glideZoom(-1)}
                disabled={minZoomReached}
                title={t('Zoom out', language)}
                aria-label={t('Zoom out', language)}
              >
                −
              </button>
              <button
                type="button"
                className="fs-canvas-bar__btn"
                onClick={() => glideZoom(1)}
                disabled={maxZoomReached}
                title={t('Zoom in', language)}
                aria-label={t('Zoom in', language)}
              >
                +
              </button>
              <button
                type="button"
                className="fs-canvas-bar__btn"
                onClick={() => glideFitAll(fitView)}
                title={t('Fit view', language)}
                aria-label={t('Fit view', language)}
              >
                ⤢
              </button>
              <button
                type="button"
                className="fs-canvas-bar__btn fs-canvas-bar__btn--pan"
                onPointerDown={onPanBtnDown}
                onPointerMove={onPanBtnMove}
                onPointerUp={onPanBtnEnd}
                onPointerCancel={onPanBtnEnd}
                onLostPointerCapture={onPanBtnEnd}
                title={t('Pan the view — press and drag', language)}
                aria-label={t('Pan the view', language)}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <path d="M12 2l3.5 3.5h-2.5v5.5h5.5v-2.5l3.5 3.5-3.5 3.5v-2.5h-5.5v5.5h2.5l-3.5 3.5-3.5-3.5h2.5v-5.5h-5.5v2.5l-3.5-3.5 3.5-3.5v2.5h5.5v-5.5h-2.5z" />
                </svg>
              </button>
            </div>
          </Panel>
          <SelectionRectOffset dr={selectionOverflow.dr} db={selectionOverflow.db} />
        </ReactFlow>

        {/* The cut stroke's dashed line (useCutStroke): screen space over the
            whole canvas, inert to the pointer, empty while idle. */}
        <svg className="fs-cut-stroke" aria-hidden="true">
          <polyline ref={cutLineRef} points="" />
        </svg>

        {/* In-flight image imports. Fixed-positioned at the drop point and
            pointer-events:none, so they never intercept a drag; the pulse is
            a compositor-only transform/opacity animation, which keeps running
            while the encoder blocks the main thread. */}
        {importGhosts.map((g) => (
          <div
            key={g.id}
            className="node-editor__import-ghost"
            style={{ left: g.x, top: g.y }}
            aria-hidden="true"
          >
            <span className="node-editor__import-ghost-dot" />
            {t('Importing image…', language)}
          </div>
        ))}

        {/* Import one-liner: what happened, a "?" for why, and a dismiss.
            Top-centre — the only free edge of the canvas (NEW is top-left,
            the cost pill top-right, the tool bar bottom-left). */}
        {importNote && (
          <div className="node-editor__import-note" role="status">
            <span className="node-editor__import-note-lines">
              {importNote.lines.map((line, i) => (
                <span key={i}>{importNoteLineText(line, language)}</span>
              ))}
            </span>
            {importNoteHasConvertLine(importNote) && (
              <button
                type="button"
                className="node-editor__import-note-btn"
                onClick={() => setConvertInfoOpen(true)}
                title={t('Why?', language)}
                aria-label={t('Why?', language)}
              >
                ?
              </button>
            )}
            <button
              type="button"
              className="node-editor__import-note-btn"
              onClick={() => useAppStore.getState().dismissImportNote(importNote.id)}
              title={t('Dismiss', language)}
              aria-label={t('Dismiss', language)}
            >
              ✕
            </button>
          </div>
        )}
        <ImageConvertInfoModal open={convertInfoOpen} onClose={() => setConvertInfoOpen(false)} />

        {contextMenu.open && <ContextMenu onAttach={onAttach} />}
        <ImageImportModal request={convertAsk} onResolve={resolveConvertAsk} />
        <RecentShadersModal open={recentOpen} onClose={() => setRecentOpen(false)} />
        <NewShaderModal
          open={newShaderOpen}
          onCancel={() => setNewShaderOpen(false)}
          onExport={exportCurrentShader}
          onStartNew={startNewShader}
        />
        {exportPreflightModal}
      </div>
      <ContentBrowser />
    </div>
  );
}
