import type { AppNode, AppEdge, OutputNodeData, PortDefinition, ShaderNodeData } from '@/types';
import { NODE_REGISTRY } from '@/registry/nodeRegistry';
import { findDefaultOutput, isOutputNode } from '@/utils/outputMaterials';
import { isSinkNode, isSplatOutput, hasActiveFlag, activeSink, ACTIVE_OUTPUT_KEY, SPLAT_OUTPUT_TYPE } from '@/utils/sdfPartition';
import { isSplatLit } from '@/utils/splatLight';
import { unwrapCollapsedGroupEdges, unwrapGroupsOnly } from '@/utils/edgeUtils';
import { generateEdgeId } from '@/utils/idGenerator';
import { isPassThroughNode, isTunnelIn, resolvePassThroughEndpoint } from '@/utils/passThrough';
import { isGaleaNodeType, readGaleaShown } from '@/utils/galeaOutputs';

/** The one output socket a Branch / Portal Out shows (its handle is `out`). */
const PASS_THROUGH_OUTPUTS: PortDefinition[] = [{ id: 'out', label: 'Value', dataType: 'any' }];

/**
 * PREVIEW MODE — look at ONE node's output on the 3D view.
 *
 * Right-click a node → Preview (or Alt+click it) and, for as long as the
 * mode lasts, the 3D preview renders THAT socket on the Output's Color channel
 * with every other input of the Output disabled; the canvas dims everything
 * else and draws a straight line along the route. A press anywhere else, or
 * Escape, ends it. Nothing here is an edit: the real graph, its code panel,
 * the export and the undo history are untouched throughout, because the
 * rerouting happens in a DERIVED graph that only the sync engine's
 * `previewCode` pass ever sees (`previewGraph`).
 *
 * The state itself lives in the store (`nodePreview`, session-only);
 * this module is the pure half — what a node offers to
 * preview, whether a stored target is still valid, and the rerouted graph —
 * so it is node-testable and so the sync engine, the menus, the canvas and
 * the line overlay cannot each hold their own reading of the rules.
 */

export interface NodePreviewTarget {
  /** The previewed node. */
  nodeId: string;
  /** Which of its output sockets — `outputs[0]` from Alt+click, any from the menu. */
  handleId: string;
}

/** The socket the previewed output is routed to — the plain Output's Color
 *  channel, or, while a Splat Output is the active sink, THAT node's Color
 *  socket (the same id on both, which is what lets PreviewRoute look for one
 *  handle whichever node the route ends on). */
export const PREVIEW_CHANNEL = 'color';

/**
 * The Splat Output Preview mode routes to: the ACTIVE sink when it is a Splat
 * Output (`activeSink` over UNWRAPPED edges — a feeder inside a collapsed
 * group still wires it), else null. A document with no Splat Output at all
 * never unwraps anything, so every other graph takes exactly the path it
 * always did.
 */
function activeSplatSink(nodes: readonly AppNode[], unwrapped: () => AppEdge[]): AppNode | null {
  if (!nodes.some(isSplatOutput)) return null;
  const s = activeSink(nodes, unwrapped());
  return s && isSplatOutput(s) ? s : null;
}

/**
 * The id of the node the Preview route ENDS on — what `previewGraph` routes to
 * and `PreviewRoute` draws to: the active Splat Output when a splat drives,
 * else the plain Output `findDefaultOutput` names, else null (the module then
 * feeds a synthesized Output, `PREVIEW_OUTPUT_ID`, and there is no socket on
 * the canvas to draw to).
 */
export function previewTargetId(nodes: AppNode[], edges: AppEdge[]): string | null {
  const splat = activeSplatSink(nodes, () => unwrapCollapsedGroupEdges(nodes, edges));
  return splat?.id ?? findDefaultOutput(nodes)?.id ?? null;
}

/**
 * The id of the Output node `previewGraph` SYNTHESIZES when the graph has no
 * plain Output of its own (a Raymarch-only document, or one whose Output was
 * deleted). It exists only inside the derived graph: it is never added to the
 * store and no line is drawn to it, since there is nothing on the canvas to
 * draw to — the 3D view still shows the node.
 */
export const PREVIEW_OUTPUT_ID = '__fs-preview-output';

/**
 * Surfaces a press must NOT end the mode from. The context menus (a
 * right-click on the previewed node opens one, and its Stop-preview row is
 * what the press is aimed at) with the popovers they portal out of their own
 * subtree — the ContextMenu dismiss-exempt pair — and the whole 3D pane:
 * orbiting the model IS looking at the preview, and the pane's uniform,
 * light and model controls serve the same look. The previewed node itself is
 * exempt by the caller (it is found by id, not by class).
 */
export const PREVIEW_KEEP_SELECTOR = '.context-menu, .palette-pop, .mesh-picker__pop, .shader-preview';

/**
 * The output sockets a node offers to preview, in socket order: a Data node's
 * per-column `dynamicOutputs` when it has them, else the registry definition's
 * `outputs`. Empty for the sinks (both Output kinds declare `outputs: []`),
 * groups and notes — a node with nothing to route gets no Preview row and
 * Alt+click on it falls through to ordinary selection.
 *
 * The Galea node declares 22 outputs and draws the few its menu ticks, so it
 * offers the ones it SHOWS (`values.outputs`, in table order): Alt+click then
 * previews a socket that is on the card (the first declared one, Delta, is
 * not there by default), and the menu's Preview rows and Attach's socket
 * chips are four, not twenty-two.
 */
export function previewableOutputs(node: AppNode): PortDefinition[] {
  if (node.type === 'group' || node.type === 'note') return [];
  // A Branch or Portal Out offers the value it PASSES (previewGraph resolves
  // it); a Portal In has no output socket, so Alt+click on it selects.
  if (isPassThroughNode(node)) return isTunnelIn(node) ? [] : PASS_THROUGH_OUTPUTS;
  const data = node.data as Partial<ShaderNodeData>;
  const dynamic = data.dynamicOutputs;
  if (Array.isArray(dynamic) && dynamic.length > 0) return dynamic;
  const def = NODE_REGISTRY.get(String(data.registryType ?? ''));
  const outputs = def?.outputs ?? [];
  if (isGaleaNodeType(def?.type)) {
    const shown = new Set<string>(readGaleaShown(data.values));
    return outputs.filter((p) => shown.has(p.id));
  }
  return outputs;
}

/**
 * A stored target that still names a live node AND one of its current
 * sockets, else null — the node may have been deleted (or undone away), the
 * graph replaced, or a Data node's columns re-dropped. The sync engine asks
 * this on every pass and clears a stale target, so the mode can never outlive
 * the node it is about.
 */
export function resolveNodePreview(
  nodes: readonly AppNode[],
  preview: NodePreviewTarget | null,
): NodePreviewTarget | null {
  if (!preview) return null;
  const node = nodes.find((n) => n.id === preview.nodeId);
  if (!node) return null;
  return previewableOutputs(node).some((p) => p.id === preview.handleId) ? preview : null;
}

/**
 * The DERIVED graph the 3D preview renders while a node is previewed. Three
 * rewrites, applied to copies — the store's arrays are never mutated:
 *
 *   1. Every edge INTO any sink (plain, Raymarch or Splat Output) is dropped —
 *      "disable all other inputs to the Output". Edges are unwrapped first
 *      (`unwrapCollapsedGroupEdges`), so a wire that reaches the Output
 *      through a collapsed group's boundary socket is dropped too.
 *   2. The derived graph is left with EXACTLY ONE plain Output. The anchor is
 *      `findDefaultOutput` — the flagged Output else the first, whether or not
 *      it names a mesh — because that is the node the canvas route line points
 *      at (`PreviewRoute`), so the wire on screen and the node the 3D view
 *      renders can never be two different nodes. It is replaced by a CLEAN one
 *      at the same id: no stored channel values (an exposure-gated
 *      `roughness: float(0.3)` would otherwise survive the wire removal), no
 *      binding of its own, its ACTIVE flag set so a flagged Raymarch Output
 *      cannot outrank it, and only its `materialSettings` kept — side,
 *      wireframe and the like are settings of the material, not inputs to it.
 *      **Every OTHER plain Output is REMOVED from the derived graph**, and that
 *      is what makes the mode mean what it says. One Output per material is the
 *      ordinary shape of any GLB-imported document, and each TARGETED one goes
 *      on emitting its own `parts` / `materialParts` entry however thoroughly
 *      this one is cleaned — so merely cleaning the anchor landed the previewed
 *      socket on whatever meshes that single node happened to shade while every
 *      other material carried on painting the model, with nothing on screen to
 *      say so. Removing them leaves ONE untargeted, flagged Output, so
 *      `defaultOutput`, `contributingOutputs` and `activeSink` can only name
 *      the clean node, the module carries no `parts` table at all, and the
 *      previewed socket covers the whole model whatever the document's material
 *      structure. A Raymarch Output is KEPT and only loses its flag, so
 *      `drivingMarchOutput` (unwired AND unflagged now) yields nothing and the
 *      plain Output emits. With no plain Output at all, one is synthesized
 *      under `PREVIEW_OUTPUT_ID`.
 *   3. ONE edge is added, the previewed socket → the Output's Color. Codegen's
 *      own Color rules then apply unchanged: a scalar or a vec2 is widened to
 *      `vec3(ref)`, a logic node is coerced, a colour goes straight through.
 *
 * The result is a graph like any other, so `graphToCode` needs no preview
 * branch and the emitted module is exactly what the user would get by wiring
 * the socket to Color by hand and unplugging everything else.
 *
 * A SPLAT DOCUMENT is the one exception to the anchor. While a Splat Output is
 * the ACTIVE sink the thing on screen is a Gaussian-splat scene, which a plain
 * Output cannot shade at all (loader 0.8 wraps only the splat objects, and
 * only for a module returning `splat`), so re-anchoring on a plain Output
 * would preview the node on nothing. The route ends on THAT Splat Output
 * instead, cleaned the same way — same id, no stored values (so no swatch, no
 * Opacity, no Invert, no Feather or Size), its flag set — and fed on its own
 * Color socket, set to REPLACE (utils/splatColor.ts): every splat is painted
 * with the previewed value, evaluated at its centre, rather than tinted by it,
 * since previewing a node means seeing ITS value. A LIT node stays lit with an
 * IDENTITY light (black key, white ambient: the light line is exactly 1), so a
 * previewed Normal chain still reads each splat's surface normal — dropping
 * `lit` would hand it the camera direction — while the value is not shaded. Rules 1 and 2 are unchanged (every sink edge drops, every plain
 * Output goes, any other flagged sink loses its flag). A march on a splat
 * document keeps today's treatment: while IT is the active sink, the plain
 * Output anchors, and the unwired, unflagged splat cannot drive.
 */
export function previewGraph(
  nodes: AppNode[],
  edges: AppEdge[],
  preview: NodePreviewTarget,
): { nodes: AppNode[]; edges: AppEdge[] } {
  const src = nodes.find((n) => n.id === preview.nodeId);
  if (!src) return { nodes, edges };

  let unwrappedCache: AppEdge[] | null = null;
  const unwrapped = () => (unwrappedCache ??= unwrapCollapsedGroupEdges(nodes, edges));
  const splat = activeSplatSink(nodes, unwrapped);
  const target = splat ?? findDefaultOutput(nodes);
  const outId = target?.id ?? PREVIEW_OUTPUT_ID;
  let clean: AppNode;
  if (splat) {
    clean = {
      ...splat,
      data: {
        registryType: SPLAT_OUTPUT_TYPE,
        label: NODE_REGISTRY.get(SPLAT_OUTPUT_TYPE)?.label ?? 'Splat Output',
        cost: 0,
        values: isSplatLit((splat.data as { values?: unknown }).values)
          ? { replaceColor: true, lit: true, lightColor: '#000000', ambient: '#ffffff' }
          : { replaceColor: true },
        [ACTIVE_OUTPUT_KEY]: true,
      },
    } as unknown as AppNode;
  } else {
    const settings = target ? (target.data as OutputNodeData).materialSettings : undefined;
    clean = {
      ...(target ?? { id: PREVIEW_OUTPUT_ID, type: 'output' as const, position: { x: 0, y: 0 } }),
      data: {
        registryType: 'output' as const,
        label: 'Output',
        cost: 0,
        ...(settings ? { materialSettings: settings } : {}),
        [ACTIVE_OUTPUT_KEY]: true,
      },
    } as AppNode;
  }

  /** The other plain Outputs, dropped outright (rule 2). */
  const dropped = new Set<string>();
  const previewNodes: AppNode[] = [];
  for (const n of nodes) {
    if (n.id === outId) {
      previewNodes.push(clean);
    } else if (isOutputNode(n)) {
      dropped.add(n.id);
    } else if (isSinkNode(n) && hasActiveFlag(n)) {
      const d = { ...(n.data as Record<string, unknown>) };
      delete d[ACTIVE_OUTPUT_KEY];
      previewNodes.push({ ...n, data: d } as AppNode);
    } else {
      previewNodes.push(n);
    }
  }
  if (!target) previewNodes.push(clean);

  const sinkIds = new Set(nodes.filter(isSinkNode).map((n) => n.id));
  // Edges INTO a sink go (rule 1), and so does anything hanging off a node
  // rule 2 removed — an Output declares no output port, so such an edge only
  // reaches here from a hand-edited file, but a wire to a node the derived
  // graph no longer holds is exactly the dangling reference codegen must never
  // be handed.
  const kept = unwrapped().filter(
    (e) => !sinkIds.has(e.target) && !dropped.has(e.source),
  );
  // A Branch or Portal Out is RESOLVED first: the fold in the next codegen
  // pass would drop a wire into it — the route — and the preview go blank. An
  // unfed one routes nothing: the Output shows what an unwired Color shows.
  const from = isPassThroughNode(src)
    ? resolvePassThroughEndpoint(nodes, unwrapGroupsOnly(nodes, edges), src.id, preview.handleId)
    : { source: src.id, sourceHandle: preview.handleId };
  if (!from || !nodes.some((n) => n.id === from.source)) return { nodes: previewNodes, edges: kept };
  const fromHandle = from.sourceHandle ?? 'out';
  const route: AppEdge = {
    id: generateEdgeId(from.source, fromHandle, outId, PREVIEW_CHANNEL),
    source: from.source,
    sourceHandle: fromHandle,
    target: outId,
    targetHandle: PREVIEW_CHANNEL,
    type: 'typed',
    data: { dataType: 'any' },
  };
  return { nodes: previewNodes, edges: [...kept, route] };
}
