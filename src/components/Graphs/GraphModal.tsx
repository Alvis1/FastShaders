/**
 * Read-only graph viewer for the node-editor.html overview page.
 *
 * Populates the zustand store with the subject's nodes/edges on open and clears
 * it on close — ShaderNode reads `s.nodes`/`s.edges`/`s.nodeVarNames` to derive
 * the edge values it renders, so a detached <ReactFlow> alone wouldn't paint
 * correctly. Safe ONLY because the entry's first import, `nodeEditorBootstrap`,
 * disables graph autosave — see that file.
 *
 * The graph is a PICTURE: React Flow's viewport — every node and every wire —
 * is inert, while the pane under it still pans and zooms. These are the REAL
 * canvas nodes, not display copies, and React Flow drops the pointer on a node
 * that is neither selectable nor draggable, but never the keyboard: Tab
 * reached every number switch's sides, a group's collapse button, the
 * Output's colour swatch and preview socket and a Note's text, and each wrote
 * the store, which this viewer empties on close (2026-12-04).
 */
import { useEffect, useMemo, useRef } from 'react';
import { ReactFlow, ReactFlowProvider, Background, BackgroundVariant } from '@xyflow/react';
import { useAppStore } from '@/store/useAppStore';
// The shared registry — see flowTypes.ts for why this is imported rather than
// mirrored here. Registering the REAL SoundNode is safe for the
// "armSound has exactly two click paths" rule: the node's arm light is one of
// those two paths, and it gates itself on the node being wired — every graph
// this modal shows is either a single edge-less node or a built-in
// texture/preset (none contain a Sound node), so the light renders disabled.
import { nodeTypes, edgeTypes } from '@/components/NodeEditor/flowTypes';
import { useModalKeys } from '@/components/Modals/useModalKeys';
import { useInertOutside } from '@/components/Modals/useInertOutside';
import { isPassThroughNode } from '@/utils/passThrough';
import type { AppNode, AppEdge } from '@/types';
import './GraphModal.css';

export interface GraphModalProps {
  title: string;
  subtitle?: string;
  nodes: AppNode[];
  edges: AppEdge[];
  /** Optional TSL source shown in a collapsible panel under the graph. */
  code?: string;
  onClose: () => void;
}

export function GraphModal({ title, subtitle, nodes, edges, code, onClose }: GraphModalProps) {
  const setNodes = useAppStore((s) => s.setNodes);
  const setEdges = useAppStore((s) => s.setEdges);

  // Feed the store so ShaderNode's edge-value derivation sees the same graph
  // React Flow is rendering. Cleared on unmount.
  useEffect(() => {
    setNodes(nodes);
    setEdges(edges);
    return () => {
      setNodes([]);
      setEdges([]);
    };
  }, [nodes, edges, setNodes, setEdges]);

  useModalKeys(true, (e) => {
    if (e.key === 'Escape') onClose();
  });
  // The overview page behind it is inert: Tab walked from Close out to the
  // page's search field.
  const inertOutside = useInertOutside();

  // React Flow's own layer class, found the way React Flow finds its label
  // layer (`domNode.querySelector`). Nodes, wires and edge labels all live in
  // it; the pane that pans and zooms is its parent, so it stays live.
  const flowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const viewport = flowRef.current?.querySelector<HTMLElement>('.react-flow__viewport');
    if (viewport) viewport.inert = true;
  }, []);

  const nodeCount = useMemo(() => nodes.filter((n) => n.type !== 'group' && !isPassThroughNode(n)).length, [nodes]);
  const groupCount = useMemo(() => nodes.filter((n) => n.type === 'group').length, [nodes]);

  return (
    <div ref={inertOutside} className="gm__backdrop" onClick={onClose}>
      <div className="gm__panel" onClick={(e) => e.stopPropagation()}>
        <header className="gm__head">
          <div className="gm__titles">
            <h2 className="gm__title">{title}</h2>
            {subtitle && <span className="gm__sub">{subtitle}</span>}
          </div>
          <span className="gm__aside">
            {nodeCount} node{nodeCount === 1 ? '' : 's'}
            {groupCount > 0 && ` · ${groupCount} group${groupCount === 1 ? '' : 's'}`}
            {` · ${edges.length} edge${edges.length === 1 ? '' : 's'}`}
          </span>
          <button className="gm__close" onClick={onClose} title="Close (Esc)">
            ✕
          </button>
        </header>

        <div className="gm__flow" ref={flowRef}>
          <ReactFlowProvider>
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              nodesDraggable={false}
              nodesConnectable={false}
              elementsSelectable={false}
              nodesFocusable={false}
              edgesFocusable={false}
              fitView
              fitViewOptions={{ padding: 0.2 }}
              proOptions={{ hideAttribution: true }}
            >
              <Background variant={BackgroundVariant.Dots} gap={16} size={1} />
            </ReactFlow>
          </ReactFlowProvider>
        </div>

        {code && (
          <details className="gm__code">
            <summary>TSL source ({code.split('\n').length} lines)</summary>
            <pre>{code}</pre>
          </details>
        )}
      </div>
    </div>
  );
}
