import { memo, useContext, useEffect, useRef, useCallback, useState, type RefObject } from 'react';
import type { NodeDefinition, NodeCategory, PortDefinition } from '@/types';
import { socketTooltip } from './handles/TypedHandle';
import { startTileDrag, tileGhostZoom, tileActivationProps } from './tileDrag';
import { getTypeColor, CATEGORY_COLORS, hexToRgb01 } from '@/utils/colorUtils';
import { getFlowNodeType, displayDescription } from '@/registry/nodeRegistry';
import { formatNodeLabel, nodeDescription, portLabel, t } from '@/i18n';
import { useAssetTooltip } from './AssetTooltip';
import { fillTemplate } from '@/utils/fillTemplate';
import { useAppStore } from '@/store/useAppStore';
import { wantedNodeType } from '@/tutorials/tutorialRun';
import { NodeVisual, type NodeVisualProps } from './nodes/NodeVisual';
import { CardSocketLabels } from './cardSocketLabels';
import { NodeTitle } from './nodes/NodeTitle';
import { useCostChrome, useSinkBadgeClass } from './nodes/useCostChrome';
import { useBudgetPoints } from '@/hooks/useDeviceBudget';
import { Points } from '@/components/Points/Points';
import { DragNumberInput } from './inputs/DragNumberInput';
import { nodeTextScale } from './nodes/glyphs/NodeGlyph';
import { WaveformSvg, type WaveformDynamicRefs } from './nodes/WaveformSvg';
import { handleTop } from './nodes/PreviewNode';
import { renderNoisePreview, type NoiseType } from '@/utils/noisePreview';
import { freshNodeCost } from '@/utils/nodeCost';
import {
  SOUND_BODY_W, SOUND_BODY_H, MIC_PARAM_TOPS, MIC_CHIP_H,   SOUND_METER_TOP, MIC_METER_H, SOUND_BTN_TOP, MIC_OUT_TOPS, MIC_PAD_X,
} from './nodes/soundGeometry';
import { ClockFaceSvg } from './nodes/ClockFaceSvg';
import { useFitText } from '@/hooks/useFitText';
import { OUTPUT_DEFAULT_EXPOSED, MARCH_DEFAULT_EXPOSED, SPLAT_DEFAULT_EXPOSED } from '@/utils/exposedPorts';
import {
  COLOR_NODE_SIZE,
  LABEL_MAX_PX as COLOR_LABEL_MAX_PX,
  LABEL_MIN_PX as COLOR_LABEL_MIN_PX,
} from './nodes/ColorNode';
import './nodes/ColorNode.css';
import {
  PIXEL_PORTS as OUTPUT_PIXEL_PORTS,
  VERTEX_PORTS as OUTPUT_VERTEX_PORTS,
  OUTPUT_FLOAT_VALUE_PORTS,
  OUTPUT_COLOR_VALUE_PORTS,
  OUTPUT_EMPTY_COLOR,
} from './nodes/OutputNode';
import './nodes/ClockNode.css';
import './nodes/SoundNode.css';
import './nodes/GaleaNode.css';
import {
  GALEA_BODY_W,
  GALEA_BTN_TOP,
  GALEA_DOT_SIZE,
  GALEA_DOT_TOP,
  galeaBodyHeight,
  galeaOutTop,
} from './nodes/galeaGeometry';
import { GALEA_DEFAULT_SHOWN } from '@/utils/galeaOutputs';
import { GaleaLightGlyph } from './nodes/GaleaLightGlyph';
import './nodes/OutputNode.css';
import { MARCH_NODE_CONFIG, type MarchNodeConfig } from './nodes/RaymarchOutputNode';
import { SPLAT_NODE_CONFIG, SPLAT_OWN_COLOUR_KEY } from './nodes/SplatOutputNode';
import { OutputTitle } from './nodes/OutputTitle';
import './NodePreviewCard.css';
import { NODE_BORDER_WIDTH } from './nodes/nodeFrame';

interface NodePreviewCardProps {
  def: NodeDefinition;
  onDragStart: (event: React.DragEvent, def: NodeDefinition) => void;
}

export interface ContentProps {
  def: NodeDefinition;
  catColor: string;
  // The cost-driven looks — header fill, badge colour, card scale — are judged
  // in BUDGET points (useCostChrome), as on the canvas.
  costColor: string;
  costTextColor: string;
  costScale: number;
  /** In TABLE points; the badge prints it as the selected device's budget
   *  points (CardCostBadge, NodeVisual). */
  cost: number;
  headerTextColor: string;
}

/* ============================================================
 * FitNodeHeading — uniform heading size, true proportions
 * ============================================================ */

/** Scales the exact ShaderNode replica uniformly so every asset card shows
 *  the HEADING at the same visual font size: the factor normalizes the
 *  title's effective size (9px x node text-scale x cost-scale) to a common
 *  target, so node widths/heights vary with their true proportions while the
 *  headers all read identically. Width/height caps keep extreme designs
 *  inside the drawer (those render with a smaller heading, still
 *  proportional). The scale is uniform — an undistorted miniature. */
// Target title size (pre 0.67 tile-zoom). 10px = --font-size-xs, matching the
// Textures-tab card headers, so every asset card's heading reads identically.
const CARD_HEADING_PX = 10;
/** The title size the normalizer's arithmetic assumes: `.node-base__title`'s
 *  `calc(9px * var(--node-text-scale, 1))` (NodeBase.css), which is what
 *  CardShell and NodeVisual render. A card whose heading is a DIFFERENT
 *  element must divide its own size by this and pass the ratio as `textScale`,
 *  or the normalization misses by exactly that ratio — see the output branch. */
const CARD_TITLE_BASE_PX = 9;
/** `.output-node__title` is a flat 10px (OutputNode.css) with no
 *  --node-text-scale hook, so the Output replica needs the ratio below. */
const OUTPUT_TITLE_PX = 10;
const CARD_NODE_MAX_W = 300;
const CARD_NODE_MAX_H = 270;
/**
 * Counter-scale for the colour swatch, the one card with NO header for
 * FitNodeHeading to normalize against. `.node-preview-card` carries
 * `zoom: 0.67`, so 1/0.67 renders the real COLOR_NODE_SIZE swatch at the size
 * it has on the canvas. Keep the two in step.
 *
 * This is a RATIO against the card's OWN zoom, and the ratio is what surfaces
 * must preserve — NOT the absolute swatch size. A surface that wants bigger
 * tiles multiplies the card's zoom from an ANCESTOR (node-editor.html's
 * overview sets `zoom: var(--gp-preview-zoom)` on `.gp__preview`), and an
 * ancestor zoom scales this wrapper by exactly the same factor as every other
 * tile — the swatch keeps its size *relative to its neighbours* with no
 * per-surface compensation. Re-deriving this constant per surface would
 * therefore make things WORSE, pinning the swatch at 56px while its neighbours
 * grew. The one thing that does break it is a surface that OVERRIDES
 * `.node-preview-card`'s own `zoom` instead of multiplying it; that is why
 * `assetCardGeometry.test.ts` fails on a `zoom` declaration aimed at a card
 * class from any other stylesheet. Only a change to the 0.67 itself requires
 * touching this number.
 */
const CARD_COLOR_SCALE = 1.5;
/**
 * ONE ResizeObserver for every asset card, not one per card.
 *
 * `FitNodeHeading` wraps every tile but the two colour swatches, so a boot on
 * the default 'all' tab used to register 76 separate observers — each its own
 * entry in the browser's observation loop, alive for the whole session. A
 * single observer can watch any number of elements and hands them back in ONE
 * batched callback, so the 76 registrations become 1 and the per-frame
 * bookkeeping goes with them.
 *
 * Behaviour is deliberately unchanged: each element keeps its own callback, so
 * every card still measures and re-renders exactly as before. This does NOT
 * address the virtualization finding — the replica render is the larger half of
 * that cost, and it cannot be windowed while the strip's tile scale is a
 * maximum over every mounted child (see contentBrowserVirtual.test.ts). It
 * removes the half that can be removed without touching that coupling.
 *
 * The observer is never disconnected. Once every card has unobserved it holds
 * nothing and costs nothing, where tearing it down and rebuilding it on each
 * tab switch would be pure churn.
 */
let cardSizeObserver: ResizeObserver | null = null;
const cardSizeCallbacks = new Map<Element, () => void>();

function observeCardSize(el: Element, onResize: () => void): () => void {
  cardSizeCallbacks.set(el, onResize);
  if (!cardSizeObserver) {
    cardSizeObserver = new ResizeObserver((entries) => {
      // `entry.target` is the observed element, so one callback fans out to
      // exactly the cards that actually changed.
      for (const entry of entries) cardSizeCallbacks.get(entry.target)?.();
    });
  }
  cardSizeObserver.observe(el);
  return () => {
    cardSizeCallbacks.delete(el);
    cardSizeObserver?.unobserve(el);
  };
}

function FitNodeHeading({ visualScale, textScale, children }: { visualScale: number; textScale: number; children: React.ReactNode }) {
  const innerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.offsetWidth, h = el.offsetHeight;
      setSize((s) => (s && s.w === w && s.h === h ? s : { w, h }));
    };
    measure();
    return observeCardSize(el, measure);
  }, []);
  // visual size includes the replica's own cost-scale transform
  const vw = size ? Math.max(1, size.w * visualScale) : 0;
  const vh = size ? Math.max(1, size.h * visualScale) : 0;
  // heading-normalizing factor, clamped by the drawer-safety caps
  let f = CARD_HEADING_PX / (CARD_TITLE_BASE_PX * Math.max(0.1, textScale) * Math.max(0.1, visualScale));
  if (vw) f = Math.min(f, CARD_NODE_MAX_W / vw);
  if (vh) f = Math.min(f, CARD_NODE_MAX_H / vh);
  return (
    <div style={{ width: vw ? vw * f : undefined, height: vh ? vh * f : undefined, overflow: 'visible' }}>
      <div ref={innerRef} style={{ width: 'fit-content', transform: `scale(${f})`, transformOrigin: 'top left' }}>
        {children}
      </div>
    </div>
  );
}

/* ============================================================
 * ShaderCardContent — EXACT static replica of the live ShaderNode
 * ============================================================ */

/** `portStates` draws an input as wired (its arriving value in place of the
 *  number box), `values` shows stored values in place of the defaults and
 *  `headerText` the name the canvas header shows (a Property node's own name)
 *  — all off on a tile, which shows a fresh node; the intro passes them for
 *  the nodes of a graph it stages. */
export function ShaderCardContent(props: ContentProps & Pick<NodeVisualProps, 'portStates' | 'values' | 'headerText'>) {
  // The replica itself lives in NodeVisual — ONE component shared by these
  // cards, the node-editor.html overview (which renders these same cards) and
  // the Node Designer's stage, so every preview surface draws a node with the
  // same code the spec pins to ShaderNode. Rendered inert here — the card
  // wrapper has pointer-events: none; the authored width is the preferred
  // width with min-content as the floor, exactly as on the canvas — the title
  // wraps at one balanced seam (NodeTitle), never into mid-word fragments.
  // A tile shows the node as it will land on the canvas: opt-in parameter
  // sockets (Data Stripes / Data Viz's ramp colours) are hidden on a fresh
  // drop, so the replica must hide them too or the tile advertises a socket
  // the dropped node does not have.
  return (
    <NodeVisual
      {...props}
      def={props.def}
      wrapClassName="node-preview-card__node"
      cardClassName="node-preview-card__node--exact"
    />
  );
}


/* ============================================================
 * CardShell — shared card frame (badge, header, output handle)
 * ============================================================ */

function canvasCtx(canvas: HTMLCanvasElement | null) {
  return canvas?.getContext('2d') ?? null;
}

/**
 * A card's socket dot — the SAME element NodeVisual's StaticHandle renders:
 * React Flow's own handle classes plus `.typed-handle`, and NOTHING else.
 *
 * That class set is what makes the node's own stylesheet position it. Every
 * fixed-geometry node (`.clock-node`, `.sound-node`, `.preview-node`,
 * `.math-preview-node`, `.output-node`) places its live sockets with rules
 * like `.clock-node__canvas-wrap > .react-flow__handle`, so a card dot that
 * sits in the SAME wrapper element lands in the same place by construction.
 * The card's retired `--right-abs`/`--left-abs` twins hardcoded `top: 50%` of
 * the whole card instead, which is how the Time tile's socket ended up half a
 * header-height below the node's (which centres on the clock FACE).
 */
function CardSocket({ side, dataType, style, port }: {
  side: 'left' | 'right';
  dataType: Parameters<typeof getTypeColor>[0];
  style?: React.CSSProperties;
  /** The port this dot stands for — what a labelled socket names (below). */
  port?: PortDefinition;
}) {
  const labelled = useContext(CardSocketLabels);
  const language = useAppStore((s) => s.language);
  return (
    <span
      className={`react-flow__handle react-flow__handle-${side} typed-handle`}
      style={{ background: getTypeColor(dataType), ...style }}
      aria-hidden="true"
      {...(labelled && port
        ? {
            'data-handleid': port.id,
            'data-tooltip': socketTooltip(port.label, dataType, null, language),
          }
        : {})}
    />
  );
}

export { CardSocketLabels };

/**
 * A card's cost badge: `cost` arrives in TABLE points (ContentProps) and is
 * printed as the selected device's budget points through <Points>, in the
 * colour the card's chrome judged from those same budget points. Absent at a
 * price of 0, as on the canvas. A component so its budget hook is called
 * unconditionally while the badge itself is not.
 */
function CardCostBadge({ cost, color, className = 'node-base__cost-badge' }: { cost: number; color: string; className?: string }) {
  const points = useBudgetPoints(cost);
  if (!(cost > 0)) return null;
  return (
    <span className={className} style={{ color }}>
      <Points value={points} />
    </span>
  );
}

/**
 * `nodeClassName` carries the LIVE node's own class (`clock-node`,
 * `preview-node`, …) onto the card frame. Not decoration: those stylesheets
 * are where the node's geometry lives — socket insets, wrapper padding, the
 * face size — so a card that omits the class silently falls back to whatever
 * the card layer happens to say, which is exactly the drift this dispatch
 * keeps producing.
 */
function CardShell({ def, catColor, costColor, costTextColor, costScale, cost, headerTextColor, hideOutput, nodeClassName, children }: ContentProps & { children: React.ReactNode; hideOutput?: boolean; nodeClassName?: string }) {
  const language = useAppStore((s) => s.language);
  return (
    <div
      className={`node-base node-preview-card__node${nodeClassName ? ` ${nodeClassName}` : ''}`}
      style={{ background: 'var(--node-bg)', border: `${NODE_BORDER_WIDTH} solid ${catColor}`, transform: `scale(${costScale})`, transformOrigin: 'top left' }}
    >
      <CardCostBadge cost={cost} color={costTextColor} />

      {/* NodeTitle, not a hand-written span: it is the ONE renderer of
          `.node-base__title`, so these five hand-written cards (math preview,
          preview, clock, sound, output) wrap by the same rule as the canvas and
          as every NodeVisual-drawn tile beside them — at most two lines, broken
          at the one balanced seam splitTitle picks, with the full name on
          `title`. Rendering the span here instead gave them mid-word fragments
          the moment a three-word label or a longer Latvian translation landed. */}
      <div className="node-base__header" style={{ background: costColor }}>
        <NodeTitle text={formatNodeLabel(def.label, def.type, language, false)} style={{ color: headerTextColor }} />
      </div>

      {children}

      {/* hideOutput: for content that places its own per-port handles (the mic
          replica) or puts the socket in a wrapper of its own (the clock's
          face) — this generic centre dot would render as an extra, phantom
          output on top of them. */}
      {def.outputs[0] && !hideOutput && (
        <CardSocket side="right" dataType={def.outputs[0].dataType} port={def.outputs[0]} />
      )}
    </div>
  );
}

/* ============================================================
 * MathCardContent — waveform plot (static)
 * ============================================================ */

/** `xWired` draws X as connected (no number box, as MathPreviewNode does) and
 *  `dynamicRefs` lets a surface move the wave — both off on a tile; the
 *  intro window's stage passes them for a Sin fed by Time (src/intro/). */
export function MathCardContent(props: ContentProps & { xWired?: boolean; dynamicRefs?: WaveformDynamicRefs }) {
  const { def, xWired = false, dynamicRefs } = props;

  // MathPreviewNode's own classes and its own stylesheet — plot size, row
  // padding and both socket insets all come from MathPreviewNode.css, so the
  // tile cannot hold a stale twin of any of them. The plot itself is the
  // node's OWN renderer (WaveformSvg) at phase 0 — the tile used to repaint
  // a private canvas copy of the same picture.
  return (
    <CardShell {...props} nodeClassName="math-preview-node" hideOutput>
      <div className="math-preview-node__canvas-wrap">
        <WaveformSvg
          func={def.type === 'cos' ? Math.cos : Math.sin}
          funcLabel={def.type}
          phase={0}
          showReadout
          dynamicRefs={dynamicRefs}
        />
        {/* Both sockets on the plot's zero line, as MathPreviewNode places
            them (hideOutput above drops the generic centre dot). */}
        {def.inputs[0] && <CardSocket side="left" dataType={def.inputs[0].dataType} port={def.inputs[0]} />}
        {def.outputs[0] && <CardSocket side="right" dataType={def.outputs[0].dataType} port={def.outputs[0]} />}
      </div>

      {/* The canvas node's bottom row: the editable X value (MathPreviewNode
          renders the number whenever `x` is unconnected — which is always
          true on a palette tile). The tile used to lack the widget and was
          shorter than the node by the row's height. */}
      <div className="math-preview-node__port-row">
        <div className="math-preview-node__left">
          {!xWired && <DragNumberInput compact inert value={0} onChange={() => {}} />}
        </div>
      </div>
    </CardShell>
  );
}

/* ============================================================
 * NoiseCardContent — CPU noise pattern (static)
 * ============================================================ */

/** `exposedPorts` draws the parameter sockets a wire made visible (PreviewNode
 *  places them with the same `handleTop`), and `canvasRef` lets a surface
 *  repaint the picture — both off on a tile, which shows a fresh node; the
 *  intro window's stage passes them for a noise fed by a wire (src/intro/). */
export function NoiseCardContent(props: ContentProps & {
  exposedPorts?: readonly string[];
  canvasRef?: RefObject<HTMLCanvasElement>;
}) {
  const { def, exposedPorts = [] } = props;
  const ownCanvasRef = useRef<HTMLCanvasElement>(null);
  const canvasRef = props.canvasRef ?? ownCanvasRef;

  useEffect(() => {
    const ctx = canvasCtx(canvasRef.current);
    if (!ctx) return;

    // A fresh node: `pos` unwired, i.e. Position's window (null).
    const imageData = renderNoisePreview(
      def.type as NoiseType,
      96,
      def.defaultValues ?? {},
      null,
    );
    ctx.putImageData(imageData, 0, 0);
  }, [def.type, def.defaultValues]);

  // PreviewNode's own classes — the 96px pixelated canvas and its wrapper
  // padding are defined once, in PreviewNode.css.
  return (
    <CardShell {...props} nodeClassName="preview-node">
      <div className="preview-node__canvas-wrap">
        <canvas
          ref={canvasRef}
          width={96}
          height={96}
          className="preview-node__canvas"
        />
      </div>
      {exposedPorts.map((key, i) => (
        <CardSocket
          key={key}
          side="left"
          dataType={key === 'pos' ? 'vec3' : 'float'}
          port={{ id: key, label: key, dataType: key === 'pos' ? 'vec3' : 'float' }}
          style={{ top: handleTop(i, exposedPorts.length) }}
        />
      ))}
    </CardShell>
  );
}

/* ============================================================
 * ClockCardContent — static clock face
 * ============================================================ */

/** `handRef` lets a surface turn the hand (`applyClockFrame`) — off on a tile;
 *  the intro window's stage passes it (src/intro/). */
export function ClockCardContent(props: ContentProps & { handRef?: RefObject<SVGGElement> }) {
  // Phase 0 — the same hand position a Time node shows the instant it lands
  // on the canvas (ClockNode integrates from phaseRef = 0). This used to seed
  // from Date.now(), so the tile pointed somewhere arbitrary and no two
  // surfaces agreed. The face is the node's OWN renderer (ClockFaceSvg).
  //
  // hideOutput + the socket INSIDE the canvas wrap: ClockNode centres its
  // output on the clock FACE, not on the node (ClockNode.css explains why), so
  // the generic centre dot sat half a header-height too low on the tile.
  return (
    <CardShell {...props} nodeClassName="clock-node" hideOutput>
      <div className="clock-node__canvas-wrap">
        <ClockFaceSvg phase={0} handRef={props.handRef} />
        {props.def.outputs[0] && (
          <CardSocket side="right" dataType={props.def.outputs[0].dataType} port={props.def.outputs[0]} />
        )}
      </div>
      {/* The canvas node's speed row — always present there, so the tile shows
          it too or the two stop being the same node. Same stacked `×` over a
          centred box; `inert`, as the card's pointer-events: none stops the
          pointer but not the keyboard. */}
      <div className="clock-node__speed-row">
        <span className="clock-node__speed-x">×</span>
        <DragNumberInput
          compact
          inert
          value={Number(props.def.defaultValues?.speed ?? 1)}
          onChange={() => {}}
        />
      </div>
    </CardShell>
  );
}


/* ============================================================
 * SoundCardContent — inert replica of the Sound node (SoundNode)
 * ============================================================ */

function SoundCardContent(props: ContentProps) {
  const { def } = props;
  // Geometry comes from nodes/soundGeometry.ts — the SAME constants SoundNode.tsx
  // and the auto-layout footprint read, so the tile cannot drift from the node
  // (docs/dev/node-types.md, Sound).
  return (
    <CardShell {...props} nodeClassName="sound-node" hideOutput>
      <div className="sound-node__body" style={{ width: SOUND_BODY_W, height: SOUND_BODY_H }}>
        {def.inputs.map((inp, i) => (
          <div
            key={inp.id}
            className="shader-node__param-row"
            style={{ top: MIC_PARAM_TOPS[i] ?? 0, height: MIC_CHIP_H, left: MIC_PAD_X, right: MIC_PAD_X }}
          >
            {/* A real widget, so the tile matches the live node pixel for
                pixel, made `inert`: the card's pointer-events: none stops the
                pointer but not the keyboard. */}
            <DragNumberInput
              compact
              inert
              value={Number(def.defaultValues?.[inp.id] ?? 0)}
              onChange={() => {}}
            />
          </div>
        ))}
        {/* Always idle here: a tile has no session to read, and a meter drawn
            at some resting level would read as signal. */}
        <div
          className="shader-node__level-meter shader-node__level-meter--idle"
          style={{ top: SOUND_METER_TOP, height: MIC_METER_H, left: MIC_PAD_X, right: MIC_PAD_X }}
        >
          <span className="shader-node__level-meter-fill" />
        </div>
        {/* Inert: a plain div, never a <button>. A palette tile must not become
            another way to open a capture — armSound has exactly two click paths
            and this is not one of them. */}
        <div className="shader-node__arm-wrap" style={{ top: SOUND_BTN_TOP }}>
          {/* --inert stands in for :disabled, which a <div> can never match —
              a tile's arm light is never armable, so it must read grey like the
              unwired canvas node rather than the enabled green. */}
          <div className="shader-node__sound-btn shader-node__sound-btn--inert" aria-hidden="true" />
        </div>
        {def.outputs.map((out, i) => (
          <CardSocket key={out.id} side="right" dataType={out.dataType} style={{ top: MIC_OUT_TOPS[i] ?? 0 }} />
        ))}
      </div>
    </CardShell>
  );
}

/* ============================================================
 * GaleaCardContent — inert replica of the Galea node (GaleaNode)
 * ============================================================ */

function GaleaCardContent(props: ContentProps) {
  // A fresh node's face: the four default sockets, at galeaGeometry.ts's own
  // positions — the constants GaleaNode.tsx and the auto-layout footprint read.
  return (
    <CardShell {...props} nodeClassName="galea-node" hideOutput>
      <div className="sound-node__body" style={{ width: GALEA_BODY_W, height: galeaBodyHeight(GALEA_DEFAULT_SHOWN.length) }}>
        {/* Inert: a plain div, never a <button>. A palette tile must not become
            a way to start a stream — armGalea has exactly ONE click path, the
            light on the canvas node. Grey, as a light that cannot be armed is;
            the same picture of the signal page as the canvas node's light. */}
        <div className="shader-node__arm-wrap" style={{ top: GALEA_BTN_TOP }}>
          <div className="shader-node__sound-btn shader-node__sound-btn--inert galea-node__light" aria-hidden="true">
            <GaleaLightGlyph />
          </div>
        </div>
        <span
          className="galea-node__dot"
          style={{ top: GALEA_DOT_TOP, width: GALEA_DOT_SIZE, height: GALEA_DOT_SIZE }}
          aria-hidden="true"
        />
        {GALEA_DEFAULT_SHOWN.map((out, i) => (
          <CardSocket key={out} side="right" dataType="float" style={{ top: galeaOutTop(i) }} />
        ))}
      </div>
    </CardShell>
  );
}

/* ============================================================
 * OutputCardContent — static replica of the OutputNode
 * ============================================================ */

export function OutputCardContent({
  def, cost, costColor, costTextColor, headerTextColor, exposedPorts = OUTPUT_DEFAULT_EXPOSED, wired, ordinal, meshRow,
}: ContentProps & {
  /** The channels shown — a fresh node's set unless a surface depicts a node
   *  whose user exposed more (the node's right-click menu does that). */
  exposedPorts?: readonly string[];
  /** Channel → the value text arriving on its wire. A wired row shows that
   *  text where the stored-value widget was, as OutputNode's `rowWidget` does.
   *  The cell is the node's FIXED 20px one, so the text should be formatted
   *  the way OutputNode formats it: `edgeValueLabel(…, { compact: true })`. */
  wired?: Readonly<Record<string, string>>;
  /** The `_01` suffix the canvas header carries on a document with several
   *  Outputs (OutputNode's `plans.ordinals`), for a surface depicting one. */
  ordinal?: string;
  /** The mesh row OutputNode shows once a model is on screen (its picker), in
   *  the node's own `.output-node__mesh-row` slot. A tile has no model, so
   *  none. */
  meshRow?: React.ReactNode;
}) {
  // The labels follow the UI language like the canvas node's do (OutputNode.tsx).
  const language = useAppStore((s) => s.language);
  const badgeClass = useSinkBadgeClass(cost);
  // The Output node is the one flow type with NO branch in this dispatch, so it
  // used to fall through to the generic ShaderCardContent — which, from a def
  // with 7 inputs and no defaultValues, drew SEVEN editable number boxes,
  // including ones for the colour and vec3 channels. Clicking the same row in
  // the overview table then opened GraphModal, which renders the REAL
  // OutputNode: uppercase header, two labelled shader sections, a divider, and
  // only the DEFAULT-exposed channels with no number widgets anywhere. Card and
  // modal were unrecognizable as the same node.
  //
  // Mirrors OutputNode.tsx's markup and reuses its stylesheet outright, so the
  // two can only differ by the handles being inert dots here. It shows the
  // default-exposed channel set — what a freshly placed Output node looks like.
  const exposed = new Set<string>(exposedPorts);
  const section = (ids: string[]) => def.inputs.filter((p) => ids.includes(p.id) && exposed.has(p.id));
  // The stored-value widget cell, mirroring a FRESH node's unwired state:
  // unset color swatch, float channels at their material defaults. Real
  // widget markup (the classes ARE the look), rendered inert — a palette
  // tile must not be another place to edit a value, and a <span> wrapper
  // with pointer-events: none is what a card can honestly do (the mic tile's
  // inert-arm-light precedent).
  const valueCell = (portId: string) => {
    const arriving = wired?.[portId];
    if (arriving !== undefined) {
      // LiveEdgeValue's span for a still wire — plain text, no fill.
      return <span className="shader-node__edge-val output-node__val">{arriving}</span>;
    }
    if (portId in OUTPUT_COLOR_VALUE_PORTS) {
      // A tile depicts a FRESH Output node — nothing wired, nothing stored —
      // which is exactly graphToCode's red-fallback state, so Color shows the
      // red the dropped node will actually render (see OUTPUT_EMPTY_COLOR).
      const bg =
        portId === 'color' ? OUTPUT_EMPTY_COLOR : OUTPUT_COLOR_VALUE_PORTS[portId];
      return (
        <span className="palette-swatch output-node__val" style={{ background: bg }} />
      );
    }
    if (portId in OUTPUT_FLOAT_VALUE_PORTS) {
      return (
        <span className="output-node__val node-preview-card__inert">
          <DragNumberInput compact inert value={OUTPUT_FLOAT_VALUE_PORTS[portId]} onChange={() => {}} />
        </span>
      );
    }
    return null;
  };
  const rows = (ports: typeof def.inputs) =>
    ports.map((port) => (
      <div key={port.id} className="output-node__row">
        {/* Real handle classes inside the real row: `.output-node__row
            .react-flow__handle-left` in OutputNode.css owns the inset and the
            vertical centring, so the tile can't restate either. */}
        <CardSocket side="left" dataType={port.dataType} port={port} />
        {valueCell(port.id)}
        <span className="output-node__port-label">{portLabel(port.label, language)}</span>
      </div>
    ));

  const vertexRows = section(OUTPUT_VERTEX_PORTS);
  return (
    <div className="output-node node-preview-card__node" style={{ background: 'var(--node-bg)', border: `${NODE_BORDER_WIDTH} solid var(--cat-output)` }}>
      <CardCostBadge cost={cost} color={costTextColor} className={badgeClass} />
      <div className="output-node__header" style={{ background: costColor }}>
        <span className="output-node__title" style={{ color: headerTextColor }}>{formatNodeLabel(def.label, def.type, language, false)}{ordinal ?? ''}</span>
      </div>
      {/* The card shows ONE material, wrapped in the canvas node's own
          `.output-node__material` block so the permanently-connected preview
          socket centres on the section exactly as it does live (one socket per
          material — the multimesh node stacks more of these). Decorative
          there and inert here, so the card carries the same element — the mic
          card's arm-light precedent: a replica that silently drops a visible
          part of the node is exactly the drift these cards keep reintroducing. */}
      <div className="output-node__material">
        <span className="output-node__preview-socket" aria-hidden="true" />
        {meshRow && <div className="output-node__mesh-row">{meshRow}</div>}
        <div className="output-node__section">
          <div className="output-node__section-label">{t('Pixel Shader', language)}</div>
          <div className="output-node__ports">{rows(section(OUTPUT_PIXEL_PORTS))}</div>
        </div>
        {/* SUB-divider: this separates the two halves of ONE material, which is
            what `__divider` now means on the node only BETWEEN materials (and it
            is the node's red frame colour). The card shows one material. Only
            when a vertex channel is shown, as on the node (`vertex.length > 0`). */}
        {vertexRows.length > 0 && (
          <>
            <div className="output-node__subdivider" />
            <div className="output-node__section">
              <div className="output-node__section-label">{t('Vertex Shader', language)}</div>
              <div className="output-node__ports">{rows(vertexRows)}</div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/* ============================================================
 * SinkCardContent — the Raymarch and Splat Outputs, in the Output's chrome
 * ============================================================ */

// Only the DEFAULT-exposed sockets, like the Output card: the rest live in
// the node's right-click menu (utils/exposedPorts).
const MARCH_CARD_EXPOSED = new Set<string>(MARCH_DEFAULT_EXPOSED);
const SPLAT_CARD_EXPOSED = new Set<string>(SPLAT_DEFAULT_EXPOSED);

interface SinkCardProps extends ContentProps {
  config: MarchNodeConfig;
  exposed: ReadonlySet<string>;
  /** The live node's class list and frame colour. */
  className: string;
  frame: string;
  /** The colour cell of a FRESH node (nothing wired, nothing stored). */
  colorCell: React.ReactNode;
}

// Mirrors the live sink node's markup and reuses OutputNode.css outright (the
// Output card's rule), rendered inert at the registry defaults.
function SinkCardContent({
  def, cost, costColor, costTextColor, headerTextColor, config, exposed, className, frame, colorCell,
}: SinkCardProps) {
  const language = useAppStore((s) => s.language);
  const defaults = def.defaultValues ?? {};
  const cell = (portId: string) => {
    if (config.colorPorts.includes(portId)) return colorCell;
    const setting = config.settings[portId];
    if (setting && portId in defaults) {
      return (
        <span className="output-node__val node-preview-card__inert">
          <DragNumberInput compact inert value={Number(defaults[portId])} decimals={setting.decimals} onChange={() => {}} />
        </span>
      );
    }
    return <span className="output-node__val" />;
  };
  const rows = (ids: string[]) =>
    def.inputs.filter((p) => ids.includes(p.id) && exposed.has(p.id)).map((port) => (
      <div key={port.id} className="output-node__row">
        <CardSocket side="left" dataType={port.dataType} />
        {cell(port.id)}
        <span className="output-node__port-label">{portLabel(port.label, language)}</span>
      </div>
    ));
  return (
    <div className={className} style={{ background: 'var(--node-bg)', border: `${NODE_BORDER_WIDTH} solid ${frame}` }}>
      <CardCostBadge cost={cost} color={costTextColor} />
      <div className="output-node__header" style={{ background: costColor }}>
        <OutputTitle title={config.title} type={def.type} original={config.original} language={language} color={headerTextColor} />
      </div>
      <div className="output-node__material">
        <span className="output-node__preview-socket" aria-hidden="true" />
        {config.sections.filter((section) => section.ports.some((p) => exposed.has(p))).map((section, i) => (
          <div key={section.label}>
            {i > 0 && <div className="output-node__subdivider" />}
            <div className="output-node__section">
              <div className="output-node__section-label">{t(section.label, language)}</div>
              <div className="output-node__ports">{rows(section.ports)}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function MarchOutputCardContent(props: ContentProps) {
  return (
    <SinkCardContent
      {...props}
      config={MARCH_NODE_CONFIG}
      exposed={MARCH_CARD_EXPOSED}
      className="output-node output-node--sdf node-preview-card__node"
      frame="var(--cat-sdf)"
      colorCell={<span className="palette-swatch output-node__val" style={{ background: '#ffffff' }} />}
    />
  );
}

function SplatOutputCardContent(props: ContentProps) {
  const language = useAppStore((s) => s.language);
  return (
    <SinkCardContent
      {...props}
      config={SPLAT_NODE_CONFIG}
      exposed={SPLAT_CARD_EXPOSED}
      className="output-node output-node--splat node-preview-card__node"
      frame="var(--cat-output)"
      // "Own colour": every splat keeps the colour it was captured with.
      colorCell={<span className="palette-swatch palette-swatch--unset output-node__val" title={t(SPLAT_OWN_COLOUR_KEY, language)} />}
    />
  );
}

/* ============================================================
 * ColorCardContent — color circle with contrast-aware label
 * ============================================================ */

export function ColorCardContent({ def, cost, costTextColor, hex: shownHex }: {
  def: NodeDefinition;
  cost: number;
  costTextColor: string;
  /** The colour a surface depicting a REAL node shows (its stored `hex`);
   *  absent, the registry default a tile shows. */
  hex?: string;
}) {
  const hex = shownHex ?? String(def.defaultValues?.hex ?? '#ff0000');
  const [r, g, b] = hexToRgb01(hex);
  const labelColor = 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45
    ? 'rgba(0,0,0,0.7)' : 'rgba(255,255,255,0.85)';
  // Mirrors the canvas node: the constant is a circle, the named uniform a
  // rounded rectangle labelled with its default property name.
  const isProperty = def.type === 'property_color';
  const label = isProperty ? String(def.defaultValues?.name ?? 'color1') : 'Color';
  // Same shrink-to-fit the canvas swatch uses — the swatch is a fixed square
  // (its socket rides the perimeter), so a long name has to fit INSIDE it.
  const labelRef = useFitText<HTMLSpanElement>(label, COLOR_LABEL_MAX_PX, COLOR_LABEL_MIN_PX);

  return (
    // Real `.color-node` classes at the real COLOR_NODE_SIZE, counter-scaled to
    // undo the strip's zoom. The card used to carry a PARALLEL class set with
    // its own 84px / 2px / 15px numbers — reverse-engineered to land near the
    // canvas swatch after the zoom, i.e. two number sets to keep in step by
    // hand — and, because it re-implemented the label too, it silently lacked
    // every rule ColorNode.css added for long names (wrap-anywhere, clip at the
    // rim, the useFitText shrink), so a long property name spilled across the
    // tile while the canvas kept it inside the swatch.
    <div
      className="node-preview-card__color-scale"
      style={{
        width: COLOR_NODE_SIZE * CARD_COLOR_SCALE,
        height: COLOR_NODE_SIZE * CARD_COLOR_SCALE,
        transform: `scale(${CARD_COLOR_SCALE})`,
      }}
    >
      <div
        className={`color-node${isProperty ? ' color-node--rect' : ''}`}
        style={{ width: COLOR_NODE_SIZE, height: COLOR_NODE_SIZE, background: hex }}
      >
        <CardCostBadge cost={cost} color={costTextColor} />
        <span ref={labelRef} className="color-node__label" style={{ color: labelColor }}>
          {label}
        </span>
        {/* The swatch's socket RIDES ITS PERIMETER (ColorNode.tsx), so it is
            placed by that node's own formula at the unconnected angle 0 — the
            card's generic right-edge dot landed ~2px off it in both axes,
            since the perimeter point is measured from the swatch's content
            box, not its border box. */}
        {def.outputs[0] && (
          <CardSocket
            side="right"
            dataType={def.outputs[0].dataType}
            style={{
              left: COLOR_NODE_SIZE,
              top: COLOR_NODE_SIZE / 2,
              right: 'auto',
              bottom: 'auto',
              transform: 'translate(-50%, -50%)',
            }}
          />
        )}
      </div>
    </div>
  );
}

/* ============================================================
 * NodePreviewCard — main component with type dispatch
 * ============================================================ */

/**
 * A fresh node's card chrome — frame colour, header colour, price and the
 * cost scale — exactly as a tile draws it. Exported for the intro
 * (`src/intro/`), which stages these same cards at canvas size.
 */
export function useCardChrome(def: NodeDefinition): ContentProps {
  // A FRESH node's price — the number the node shows once dropped (a fresh RGB Curves node is its identity form) —
  // in table points, under the selected device's table.
  const cost = freshNodeCost(def.type) ?? 0;
  // The canvas cards' own chrome rule: header, badge colour and scale judged
  // in budget points, the header mixed into the themed card. Its device
  // subscription is also what re-renders this tile when a device change
  // reprices it.
  const { costColor, costTextColor, costScale, headerTextColor } = useCostChrome(cost);
  const catColor = CATEGORY_COLORS[def.category as NodeCategory] ?? 'var(--type-any)';
  return { def, catColor, costColor, costTextColor, costScale, cost, headerTextColor };
}

export const NodePreviewCard = memo(function NodePreviewCard({ def, onDragStart }: NodePreviewCardProps) {
  const language = useAppStore((s) => s.language);
  // The tile a running lesson's current step asks for (src/tutorials). A
  // boolean selector: only the two tiles whose answer flips re-render.
  const wanted = useAppStore((s) => wantedNodeType(s.tutorial) === def.type);
  const flowType = getFlowNodeType(def);
  const shared = useCardChrome(def);
  const { tooltip, tooltipHandlers } = useAssetTooltip(
    nodeDescription(displayDescription(def), def.type, language),
  );

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
      const tile = e.currentTarget as HTMLElement;
      startTileDrag(
        e.nativeEvent,
        { kind: 'node', nodeType: def.type },
        `<div class="node-preview-card" style="zoom: ${tileGhostZoom(tile)}">${tile.innerHTML}</div>`,
      );
    },
    [def.type],
  );

  return (
    <div
      className="node-preview-card"
      data-fs-tutorial-want={wanted ? '' : undefined}
      draggable
      onDragStart={(e) => onDragStart(e, def)}
      onPointerDown={onPointerDown}
      {...tileActivationProps(
        { kind: 'node', nodeType: def.type },
        fillTemplate(t('Add {name} node', language), { name: formatNodeLabel(def.label, def.type, language, false) }),
      )}
      {...tooltipHandlers}
    >
      {tooltip}
      {flowType === 'color' ? (
        <ColorCardContent def={def} cost={shared.cost} costTextColor={shared.costTextColor} />
      ) : flowType === 'mathPreview' ? (
        <FitNodeHeading visualScale={shared.costScale} textScale={1}><MathCardContent {...shared} /></FitNodeHeading>
      ) : flowType === 'preview' ? (
        <FitNodeHeading visualScale={shared.costScale} textScale={1}><NoiseCardContent {...shared} /></FitNodeHeading>
      ) : flowType === 'clock' ? (
        <FitNodeHeading visualScale={shared.costScale} textScale={1}><ClockCardContent {...shared} /></FitNodeHeading>
      ) : flowType === 'sound' ? (
        <FitNodeHeading visualScale={shared.costScale} textScale={1}><SoundCardContent {...shared} /></FitNodeHeading>
      ) : flowType === 'galea' ? (
        <FitNodeHeading visualScale={shared.costScale} textScale={1}><GaleaCardContent {...shared} /></FitNodeHeading>
      ) : flowType === 'raymarchOutput' ? (
        <FitNodeHeading visualScale={shared.costScale} textScale={OUTPUT_TITLE_PX / CARD_TITLE_BASE_PX}><MarchOutputCardContent {...shared} /></FitNodeHeading>
      ) : flowType === 'splatOutput' ? (
        <FitNodeHeading visualScale={shared.costScale} textScale={OUTPUT_TITLE_PX / CARD_TITLE_BASE_PX}><SplatOutputCardContent {...shared} /></FitNodeHeading>
      ) : flowType === 'output' ? (
        // textScale carries the Output header's own type size: its heading is
        // `.output-node__title` (10px), not the 9px `.node-base__title` the
        // normalizer assumes, so passing 1 here overshot by 10/9 and rendered
        // this card 11% larger than every neighbour in the overview table.
        <FitNodeHeading visualScale={shared.costScale} textScale={OUTPUT_TITLE_PX / CARD_TITLE_BASE_PX}><OutputCardContent {...shared} /></FitNodeHeading>
      ) : (
        <FitNodeHeading visualScale={shared.costScale} textScale={nodeTextScale(def.type)}><ShaderCardContent {...shared} /></FitNodeHeading>
      )}
    </div>
  );
});
