import { memo, useEffect, useMemo, useRef, useSyncExternalStore, type CSSProperties } from 'react';
import { valueNum } from '@/utils/valueCoerce';
import { Position, useStore, type NodeProps } from '@xyflow/react';
import { useRemeasureNode } from './useRemeasureNode';
import type { ShaderFlowNode, NodeCategory } from '@/types';
import { NODE_REGISTRY } from '@/registry/nodeRegistry';
import { useAppStore } from '@/store/useAppStore';
import { CAT_HEX } from '@/utils/colorUtils';
import { Points } from '@/components/Points/Points';
import { useCostChrome, useLiveNodeCost, useRemeasureOnScale } from './useCostChrome';
import { TypedHandle } from '../handles/TypedHandle';
import { DragNumberInput } from '../inputs/DragNumberInput';
import { makeConnectionRevealSelector, REVEAL_TEMP_OPACITY } from './connectionReveal';
import { SoundNodeButton } from './SoundNodeButton';
import { NodeTitle } from './NodeTitle';
import { useHeaderTip } from './headerTip';
// One label rule for "what is arriving on this input", shared with ShaderNode
// (whose stylesheet also owns .shader-node__edge-val and the arm light). The
// hook carries the whole two-step subscription — including the unwrapped-edge
// rule that keeps a feeder inside a collapsed group from degrading every wired
// param to a grey ellipsis.
import { useWiredLabels } from './ShaderNode';
import { LiveEdgeValue } from './LiveEdgeValue';
import { useFrameLoop } from '@/hooks/useFrameLoop';
import { SOUND_DEFAULT_VALUES } from '@/utils/soundSettings';
import { readSoundLevels, subscribeSound, getSoundStatus } from '@/utils/soundSession';
import { portLabel } from '@/i18n';
import {
  SOUND_BODY_W,
  SOUND_BODY_H,
  MIC_PARAM_TOPS,
  MIC_CHIP_H,
  SOUND_METER_TOP,
  MIC_METER_H,
  SOUND_BTN_TOP,
  MIC_OUT_TOPS,
  MIC_PAD_X,
} from './soundGeometry';
import './SoundNode.css';
import { NODE_BORDER_WIDTH } from './nodeFrame';

/**
 * The Sound node — its own React Flow component rather than a ShaderNode.
 *
 * It hears a microphone, any other audio INPUT device (which is how a loopback
 * driver like BlackHole / VB-Cable is reached), or the machine's own output via
 * a tab/window/screen share (the source is picked in the settings menu). There
 * is exactly one analyser behind it, which is why this node is a singleton on
 * the canvas — see `components/NodeEditor/singletonNodes.ts` and
 * docs/dev/node-types.md.
 *
 * WHY its own component: ShaderNode derives socket positions from in-flow ROWS,
 * so the layout is whatever the row helper produces — which is why this node
 * kept fighting it (settings paired with outputs by index, and filtering inputs
 * to the exposed ones re-flowed the whole card). Every node that looks
 * deliberate — Time, the noise family — is a component like this one: header
 * plus fixed content, with every handle ABSOLUTELY POSITIONED at a chosen
 * offset. Nothing a socket does can then move anything else.
 *
 * Geometry lives in soundGeometry.ts — shared with the asset-browser tile and
 * the auto-layout footprint, so a redesign here can't strand a stale replica.
 */

export const SoundNode = memo(function SoundNode({ id, data, selected }: NodeProps<ShaderFlowNode>) {
  const def = NODE_REGISTRY.get(data.registryType);
  // Early return above the hooks is safe: flowTypes.ts remounts the card when
  // its node's registryType changes.
  if (!def) return null;
  const headerTip = useHeaderTip(def);

  const varName = useAppStore((s) => s.nodeVarNames[id]);
  const language = useAppStore((s) => s.language);
  const updateNodeData = useAppStore((s) => s.updateNodeData);
  const catHex = CAT_HEX[def.category as NodeCategory] ?? CAT_HEX.unknown;
  // Priced LIVE under the selected device's table, never the creation-time
  // `data.cost` snapshot (useLiveNodeCost says why). Sound is 0 in the shipped
  // table, so the badge shows only under a profile that prices it.
  const cost = useLiveNodeCost(id, data);
  const { costColor, headerTextColor, costTextColor, costScale, points } = useCostChrome(cost);
  useRemeasureOnScale(id, costScale);

  // Opt-in parameter sockets, same rules as the noise nodes' pos/scale: hidden
  // until ticked in Node Settings, revealed dimmed while a wire is dragged
  // nearby, permanent once a connection lands.
  const updateNodeInternals = useRemeasureNode();
  const revealHidden = useStore(useMemo(() => makeConnectionRevealSelector(id, true), [id]));
  const exposed = useMemo(() => new Set(data.exposedPorts ?? []), [data.exposedPorts]);

  // Params that currently carry an edge, AND the value arriving on each. A
  // wired value overrides the stored number (the codegen rule), so the chip
  // must not keep offering to edit it — but it used to say the literal word
  // "wired", which tells you less than the wire itself already did. Show the
  // NUMBER instead, through the exact label ShaderNode puts on a connected
  // input (live value, inferred `min…max` range, or `…` when underivable).
  const wiredLabels = useWiredLabels(id);

  // React Flow only knows a handle's bounds after a re-measure, so a socket
  // that mounts on exposure needs this or edges into it never render.
  const mountedKey = [...exposed].sort().join(',') + (revealHidden ? '|R' : '');
  useEffect(() => {
    updateNodeInternals(id);
  }, [id, mountedKey, updateNodeInternals]);

  // Live input level, drawn on the node itself. Reads `readSoundLevels()` off the
  // session rather than being fed by the preview's pump: the session is a
  // module singleton in the parent document, so the meter keeps working while
  // the shader is mid-rebuild — and the node can answer "is it hearing
  // anything?" without the preview panel being open at all.
  const status = useSyncExternalStore(subscribeSound, getSoundStatus, getSoundStatus);
  // The loop exists only while a capture is live or starting: an idle Sound
  // node puts nothing on the frame ticker. While live, the meter steps on the
  // shared ticker's frames (utils/frameTicker, 15 Hz) and is skipped — the
  // analyser read with it — while off-screen or collapsed away.
  const live = status === 'on' || status === 'starting';
  const meterRef = useRef<HTMLSpanElement>(null);
  // Visibility is asked of the meter's TRACK, not the fill: the fill rests at
  // scaleX(0), and the observer measures the transformed box.
  const meterTrackRef = useRef<HTMLDivElement>(null);
  useFrameLoop(
    live,
    meterTrackRef,
    () => {
      // Last transform actually written, so a meter parked at one value costs
      // nothing.
      let drawn: string | null = null;
      return () => {
        const el = meterRef.current;
        if (!el) return;
        // scaleX rather than width: transform-only, so the compositor handles
        // it and the meter never triggers layout inside the viewport.
        const next = `scaleX(${readSoundLevels().level.toFixed(3)})`;
        if (next === drawn) return;
        drawn = next;
        el.style.transform = next;
      };
    },
    [],
    // Back to rest, so a stopped meter never freezes at its last reading.
    { onStop: () => { const fill = meterRef.current; if (fill) fill.style.transform = 'scaleX(0)'; } },
  );

  return (
    <div
      className={`node-base sound-node ${selected ? 'node-base--selected' : ''}`}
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

      <div className="sound-node__body" style={{ width: SOUND_BODY_W, height: SOUND_BODY_H }}>
        {def.inputs.map((inp, i) => {
          const show = exposed.has(inp.id) || revealHidden;
          const wiredInfo = wiredLabels.get(inp.id);
          const top = MIC_PARAM_TOPS[i] ?? MIC_PARAM_TOPS[MIC_PARAM_TOPS.length - 1];
          return (
            <div key={inp.id}>
              {show && (
                <TypedHandle
                  type="target"
                  position={Position.Left}
                  id={inp.id}
                  dataType={inp.dataType}
                  label={inp.label}
                  reveal={revealHidden}
                  style={{
                    top,
                    ...(exposed.has(inp.id) ? null : { opacity: REVEAL_TEMP_OPACITY }),
                  }}
                />
              )}
              {/* title = the same label the socket tooltip shows (through the
                  same portLabel i18n lookup), so a bare number box is still
                  identifiable without exposing the port. */}
              <div
                className="shader-node__param-row"
                style={{ top, height: MIC_CHIP_H, left: MIC_PAD_X, right: MIC_PAD_X }}
                title={portLabel(inp.label ?? inp.id, language)}
              >
                {wiredInfo ? (
                  // Read-only, so PLAIN TEXT with no plate — the same rule that
                  // separates derived from editable everywhere else on a node
                  // (see .shader-node__op-val in ShaderNode.css). Blue marks a
                  // live evaluated value as opposed to an inferred range,
                  // matching ShaderNode's connected-input labels exactly.
                  <LiveEdgeValue className="shader-node__param-wired shader-node__edge-val" {...wiredInfo} />
                ) : (
                  <DragNumberInput
                    compact
                    value={valueNum(data.values?.[inp.id] ?? SOUND_DEFAULT_VALUES[inp.id] ?? 0)}
                    onChange={(v) => updateNodeData(id, { values: { ...data.values, [inp.id]: String(v) } })}
                  />
                )}
              </div>
            </div>
          );
        })}


        <div
          ref={meterTrackRef}
          className={`shader-node__level-meter${status === 'on' ? '' : ' shader-node__level-meter--idle'}`}
          style={{ top: SOUND_METER_TOP, height: MIC_METER_H, left: MIC_PAD_X, right: MIC_PAD_X }}
        >
          <span className="shader-node__level-meter-fill" ref={meterRef} />
        </div>

        <div className="shader-node__arm-wrap" style={{ top: SOUND_BTN_TOP }}>
          <SoundNodeButton nodeId={id} values={data.values} />
        </div>

        {def.outputs.map((out, i) => (
          <TypedHandle
            key={out.id}
            type="source"
            position={Position.Right}
            id={out.id}
            dataType={out.dataType}
            label={out.label}
            style={{ top: MIC_OUT_TOPS[i] ?? MIC_OUT_TOPS[MIC_OUT_TOPS.length - 1] }}
          />
        ))}
      </div>
    </div>
  );
});
