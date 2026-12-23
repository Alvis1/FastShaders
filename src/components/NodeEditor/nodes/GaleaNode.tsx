import { memo, useEffect, useMemo, useSyncExternalStore, type CSSProperties } from 'react';
import { Position, type NodeProps } from '@xyflow/react';
import { useRemeasureNode } from './useRemeasureNode';
import type { ShaderFlowNode, NodeCategory } from '@/types';
import { NODE_REGISTRY } from '@/registry/nodeRegistry';
import { useAppStore } from '@/store/useAppStore';
import { CAT_HEX } from '@/utils/colorUtils';
import { t } from '@/i18n';
import { Points } from '@/components/Points/Points';
import { useCostChrome, useLiveNodeCost, useRemeasureOnScale } from './useCostChrome';
import { TypedHandle } from '../handles/TypedHandle';
import { GaleaNodeButton } from './GaleaNodeButton';
import { NodeTitle } from './NodeTitle';
import { useHeaderTip } from './headerTip';
import {
  GALEA_OUTPUT_LABELS,
  galeaDrawnOutputs,
  readGaleaShown,
  type GaleaOutput,
} from '@/utils/galeaOutputs';
import { getGaleaStatus, isGaleaActive, subscribeGalea, type GaleaStatus } from '@/utils/galeaSession';
import { galeaStateLabel } from '@/utils/galeaStatusMessage';
import {
  GALEA_BODY_W,
  GALEA_BTN_TOP,
  GALEA_DOT_SIZE,
  GALEA_DOT_TOP,
  galeaBodyHeight,
  galeaOutTop,
} from './galeaGeometry';
// The body is `.sound-node__body` as well: SoundNode.css places the sockets.
import './SoundNode.css';
import './GaleaNode.css';
import { NODE_BORDER_WIDTH } from './nodeFrame';

/**
 * The Galea node — biosignals from an OpenBCI Galea headset as shader
 * uniforms. Its own React Flow component with every handle ABSOLUTELY placed,
 * for the reason SoundNode.tsx gives: nothing a socket does can then move
 * anything else. Geometry lives in galeaGeometry.ts, shared with the palette
 * tile and the auto-layout footprint.
 *
 * The face is as bare as Sound's: the arm light (the ONE control that can
 * start a stream — GaleaNodeButton), a status dot under it, and the output
 * sockets down the right edge. Every choice is in the settings menu
 * (menus/GaleaNodeSettings.tsx).
 *
 * WHICH sockets are drawn is `values.outputs` plus every output that carries a
 * wire (`galeaDrawnOutputs`): a wired output is always drawn — derived here,
 * never written back — because an edge whose socket is not mounted stays in
 * the store, emits code and never draws. There is one stream and one headset,
 * so the node is a singleton (components/NodeEditor/singletonNodes.ts).
 */

/** The status dot's class for a stream state. */
function dotClass(status: GaleaStatus): string {
  if (status === 'on') return ' is-streaming';
  if (status === 'silent' || (!isGaleaActive(status) && status !== 'off')) return ' is-trouble';
  if (isGaleaActive(status)) return ' is-waiting';
  return '';
}

export const GaleaNode = memo(function GaleaNode({ id, data, selected }: NodeProps<ShaderFlowNode>) {
  const def = NODE_REGISTRY.get(data.registryType);
  // Early return above the hooks is safe: flowTypes.ts remounts the card when
  // its node's registryType changes.
  if (!def) return null;
  const headerTip = useHeaderTip(def);

  const varName = useAppStore((s) => s.nodeVarNames[id]);
  const language = useAppStore((s) => s.language);
  const catHex = CAT_HEX[def.category as NodeCategory] ?? CAT_HEX.unknown;
  // Priced LIVE, never from the `data.cost` snapshot (useLiveNodeCost). Galea
  // is 0 in the shipped table: a uniform read costs the shader nothing.
  const cost = useLiveNodeCost(id, data);
  const { costColor, headerTextColor, costTextColor, costScale, points } = useCostChrome(cost);
  useRemeasureOnScale(id, costScale);

  // The output sockets that carry a wire, as ONE string so the selector
  // compares by value (`s.edges` changes identity on every graph edit). Read
  // off the DRAWN wires: this card is only on screen while its own wires are.
  const wiredKey = useAppStore((s) => {
    let key = '';
    for (const e of s.edges) {
      if (e.source === id && typeof e.sourceHandle === 'string') key += `${e.sourceHandle},`;
    }
    return key;
  });
  const shown = useMemo(() => readGaleaShown(data.values), [data.values]);
  const drawn: GaleaOutput[] = useMemo(() => galeaDrawnOutputs(shown, wiredKey.split(',')), [shown, wiredKey]);

  // A socket that mounts when an output is ticked needs a re-measure, or wires
  // into it never render (React Flow only knows a handle's bounds after one).
  const updateNodeInternals = useRemeasureNode();
  const drawnKey = drawn.join(',');
  useEffect(() => {
    updateNodeInternals(id);
  }, [id, drawnKey, updateNodeInternals]);

  const status = useSyncExternalStore(subscribeGalea, getGaleaStatus, getGaleaStatus);
  const labelOf = new Map(def.outputs.map((o) => [o.id, o.label ?? o.id]));

  return (
    <div
      className={`node-base galea-node ${selected ? 'node-base--selected' : ''}`}
      style={
        {
          background: 'var(--node-bg)',
          border: `${NODE_BORDER_WIDTH} solid ${catHex}`,
          transform: `scale(${costScale})`,
          transformOrigin: 'top left',
        } as CSSProperties
      }
    >
      {cost > 0 && (
        <span className="node-base__cost-badge" style={{ color: costTextColor }}><Points value={points} /></span>
      )}

      <div className="node-base__header" style={{ background: costColor }} {...headerTip}>
        <NodeTitle text={varName ?? data.label} style={{ color: headerTextColor }} bare={headerTip !== null} />
      </div>

      <div className="sound-node__body" style={{ width: GALEA_BODY_W, height: galeaBodyHeight(drawn.length) }}>
        <div className="shader-node__arm-wrap" style={{ top: GALEA_BTN_TOP }}>
          <GaleaNodeButton values={data.values} />
        </div>

        <span
          className={`galea-node__dot${dotClass(status)}`}
          style={{ top: GALEA_DOT_TOP, width: GALEA_DOT_SIZE, height: GALEA_DOT_SIZE }}
          title={galeaStateLabel(status, language)}
          role="status"
          aria-label={`${t('Galea', language)}: ${galeaStateLabel(status, language)}`}
        />

        {drawn.map((out, i) => (
          <TypedHandle
            key={out}
            type="source"
            position={Position.Right}
            id={out}
            dataType="float"
            label={labelOf.get(out) ?? GALEA_OUTPUT_LABELS[out]}
            style={{ top: galeaOutTop(i) }}
          />
        ))}
      </div>
    </div>
  );
});
