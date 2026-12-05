import { useContext, type CSSProperties } from 'react';
import type { NodeDefinition } from '@/types';
import { getTypeColor } from '@/utils/colorUtils';
import { intLiteral } from '@/engine/intPromotion';
import { getColormap, colormapGradientCss } from '@/utils/colormaps';
import { ColorRampStrip } from './ColorRampArt';
import { CurvesArt } from './CurvesArt';
import { formatNodeLabel } from '@/i18n';
import { socketTooltip } from '../handles/TypedHandle';
import { CardSocketLabels } from '../cardSocketLabels';
import { useAppStore } from '@/store/useAppStore';
import { useDeviceBudget } from '@/hooks/useDeviceBudget';
import { toBudgetPoints } from '@/utils/budgetPoints';
import { Points } from '@/components/Points/Points';
import { buildRows, visiblePortRows, rowHoldsInt, outputRowLabel, ImageCardPicture, IMAGE_EMPTY_HINT_PLAIN, PortValueCell } from './ShaderNode';
import { DragNumberInput } from '../inputs/DragNumberInput';
import { PaletteColorPicker } from '@/components/inputs/PaletteColorPicker';
import { NODE_BORDER_WIDTH } from './nodeFrame';
import {
  NodeGlyph,
  hasNodeGlyph,
  usesOperatorLayout,
  nodeBox,
  nodeSockets,
  outputSocketKey,
  nodeTextScale,
  nodeJustify,
  nodeScale,
  nodeArtStyle,
  type GlyphDesign,
} from './glyphs/NodeGlyph';
import { NodeTitle } from './NodeTitle';
import { effectiveNodeDef } from '@/utils/exposedPorts';
import { edgePortOffset, edgePortRailHeight, usesEdgePorts } from './edgePorts';

/** A freshly dropped node has nothing exposed. Module-scope so
 *  effectiveNodeDef's identity-stable fast path (every node but the ramp and
 *  image nodes comes back by identity) holds across renders. */
const NO_EXPOSED: string[] = [];

/**
 * NodeVisual — THE static replica of the live ShaderNode, shared by every
 * surface that previews a node without running it:
 *
 *   · the asset-browser cards (NodePreviewCard → ShaderCardContent)
 *   · the node-editor.html overview table (which renders those same cards)
 *   · the Node Designer's stage (node-designer.html), which renders THIS
 *     component with the draft design — so what the designer shows is, by
 *     construction, what the editor draws. The designer used to carry its own
 *     hand-written DOM/CSS mimic of ShaderNode, and every drift incident
 *     (missing dataviz nodes, the blank colormap, "not precise" spacing) was
 *     that copy going stale.
 *
 * Same classes, same CSS files, same buildRows, same designer-override
 * helpers, real DragNumberInput. ShaderNode itself stays the live
 * implementation (React Flow handles, store wiring); this component mirrors
 * its markup per NODE_DESIGN_REQUIREMENTS — change them together.
 *
 * Inert by default (cards wrap it in pointer-events:none). That wrapper stops
 * the pointer, never the keyboard, so every widget is made inert itself too:
 * the colour swatch is a span, every number switch `inert` (no edit box, no
 * step, no Tab stop) and the Slider's range out of the Tab order — or each
 * palette tile and intro card would put them in the Tab order. With `interactive`, the designer's widgets
 * accept input and the glyph/art/socket elements opt back into pointer events
 * so the designer's drag gestures can reach them (the designer binds those by
 * delegation on its stage).
 */

/** One input socket's preview state (Node Designer's "Preview states"). */
export interface PortPreviewState {
  /** 'un' = unconnected (editable value) · 'live' = connected, live value
   *  (blue) · 'inf' = connected, inferred range (gray). */
  mode: 'un' | 'live' | 'inf';
  /** Channel count of the arriving edge (1–4) — drives the body stack. */
  ch: number;
  /** Value / range text shown beside the socket while connected. */
  val: string;
}

export interface NodeVisualProps {
  def: NodeDefinition;
  catColor: string;
  costColor: string;
  costTextColor: string;
  costScale: number;
  /** The node's price in TABLE points (utils/budgetPoints.ts) — what the
   *  badge's `> 0` test reads, as on the canvas card. */
  cost: number;
  /** The figure the badge PRINTS, in budget points (useCostChrome's
   *  `points`). Absent → `cost` divided by the selected device's budget here,
   *  so a caller holding only the table price still prints the share of 100. */
  points?: number;
  headerTextColor: string;
  /** Draft design override (Node Designer) — replaces the saved CUSTOM_GLYPHS
   *  entry outright. Absent → the saved design, exactly like the app. */
  design?: GlyphDesign;
  /** Header label override (the designer shows the bilingual display label). */
  headerText?: string;
  /** Per-input preview states. Missing key = unconnected. */
  portStates?: Record<string, PortPreviewState>;
  /** Display values overriding def.defaultValues (designer scrubbing). */
  values?: Record<string, string | number>;
  /** Live value edits (designer). Absent → widgets are display-only. */
  onValueChange?: (key: string, value: number | string) => void;
  /** Designer mode: widgets accept input; glyph/art/sockets get pointer
   *  events + data attributes for the designer's delegated gestures. */
  interactive?: boolean;
  /** Socket-drag snap ruler along the left/right border (designer). */
  snapCol?: 'l' | 'r' | null;
  wrapClassName?: string;
  cardClassName?: string;
}

const noop = () => {};
/** Node-body stack: px down per extra channel layer (mirrors ShaderNode). */
const STACK_STEP_Y = 3;

/** Static socket dot with the live handle's exact classes/geometry.
 *  data-port/data-io let the designer's delegated drag/click gestures
 *  identify sockets without owning the DOM. Under `CardSocketLabels` it also
 *  carries the canvas handle's name label (`data-tooltip`, TypedHandle's
 *  text), which the canvas's hover and label-peek rules show. */
const StaticHandle = ({ side, dataType, port, label, style }: {
  side: 'left' | 'right';
  dataType: Parameters<typeof getTypeColor>[0];
  port: string;
  label?: string;
  style?: CSSProperties;
}) => {
  const labelled = useContext(CardSocketLabels);
  const language = useAppStore((s) => s.language);
  return (
    <span
      className={`react-flow__handle react-flow__handle-${side} typed-handle`}
      title={label}
      data-port={port}
      data-io={side === 'left' ? 'in' : 'out'}
      data-tooltip={labelled ? socketTooltip(label ?? port, dataType, null, language) : undefined}
      style={{ background: getTypeColor(dataType), ...style }}
    />
  );
};

/** Connected-input value label — the SAME element ShaderNode renders. */
const EdgeVal = ({ state }: { state: PortPreviewState }) => (
  <span
    className="shader-node__edge-val"
    style={state.mode === 'live' ? { color: '#2D6CDF' } : undefined}
    title={state.mode === 'live' ? 'live edge value' : 'inferred range'}
  >
    {state.val || '…'}
  </span>
);

export function NodeVisual({
  def: rawDef,
  catColor,
  costColor,
  costTextColor,
  costScale,
  cost,
  points,
  headerTextColor,
  design,
  headerText,
  portStates,
  values,
  onValueChange,
  interactive = false,
  snapCol = null,
  wrapClassName = '',
  cardClassName = '',
}: NodeVisualProps) {
  const language = useAppStore((s) => s.language);
  // Unconditional (a hook): re-renders on a device change like the canvas card.
  const deviceBudget = useDeviceBudget();
  const shownPoints = points ?? toBudgetPoints(cost, deviceBudget);
  // A replica shows the node AS IT LANDS ON THE CANVAS: nothing exposed, so
  // the opt-in ramp-colour sockets of Data Stripes / Data Viz are hidden here
  // exactly as ShaderNode hides them on a fresh node. Applied INSIDE the
  // replica rather than by each caller — the asset card did it and the Node
  // Designer stage did not, so the designer showed two extra sockets (as
  // number rows, no less) that the palette tile and the canvas never draw.
  // The same holds for the Image node's opt-in params (GLB Phase 4): a replica
  // shows none, exactly like a freshly added canvas node — before the shared
  // filter a tile drew six param rows with number boxes. Its effective def has
  // no inputs, so it draws the empty slot with its five channel sockets spread
  // along the right border (the EDGE-PORT layout, nodes/edgePorts.ts).
  const def = effectiveNodeDef(rawDef, NO_EXPOSED);
  const box = nodeBox(def.type, design);
  const textScale = nodeTextScale(def.type, design);
  const sockets = nodeSockets(def.type, design);
  const justify = nodeJustify(def.type, design);
  const gScale = nodeScale(def.type, design);
  const dv = def.defaultValues ?? {};

  const stateOf = (id: string): PortPreviewState | null => portStates?.[id] ?? null;
  const connected = (id: string) => (stateOf(id)?.mode ?? 'un') !== 'un';

  // Multi-channel stack: appears only when multi-channel data ARRIVES on a
  // connected input — widest count wins, N channels read as N total cards
  // (mirrors ShaderNode's inChannels).
  let inCh = 1;
  for (const inp of def.inputs) {
    const s = stateOf(inp.id);
    if (s && s.mode !== 'un') inCh = Math.max(inCh, Math.min(Math.max(s.ch, 1), 4));
  }
  const stackLayerCount = Math.min(inCh, 4) - 1;

  // Mirrors ShaderNode's wrapper (cost scale) + card (border/width/text) split.
  const wrapStyle: CSSProperties = {
    position: 'relative',
    width: 'fit-content',
    transform: `scale(${costScale})`,
    transformOrigin: 'top left',
  };
  const nodeStyle: CSSProperties = {
    background: 'var(--node-bg)',
    border: `${NODE_BORDER_WIDTH} solid ${catColor}`,
  };
  if (box.width) {
    // The authored width is the PREFERRED width and `min-content` the floor —
    // identical to ShaderNode, on EVERY surface: the node keeps its designed
    // width while the content fits and widens only when it cannot. Cards used
    // to take the width as a floor only and GROW to keep a long name on one
    // line, which is how a 47px design rendered as a ~95px tile beside a 47px
    // canvas node; with NodeTitle wrapping at one balanced seam the title is
    // two rows at most, so the floor-only branch had nothing left to protect.
    // Spelled min-content-as-WIDTH, authored-as-FLOOR for WebKit's sake — the
    // same reason ShaderNode gives (the wrapper and the stack layers must
    // track the card's real width).
    nodeStyle.width = 'min-content';
    nodeStyle.minWidth = box.width;
  }
  if (textScale !== 1) (nodeStyle as Record<string, string | number>)['--node-text-scale'] = textScale;
  // While stacked, the card drops its own shadow — only the deepest layer
  // casts the single group shadow (no shadow between cards).
  if (stackLayerCount > 0) nodeStyle.boxShadow = 'none';

  const calcTop = (off: number) => `calc(50% ${off < 0 ? '-' : '+'} ${Math.abs(off)}px)`;
  const num = (k: string) => Number(values?.[k] ?? dv[k] ?? 0);
  const change = onValueChange ?? noop;
  const interactiveStyle: CSSProperties | undefined = interactive ? { pointerEvents: 'auto' } : undefined;

  /**
   * The swatch an UNWIRED colour port shows — the replica's half of what
   * ShaderNode's `colorSwatch` renders, and the one helper behind all three
   * colour sites here (operator operand, colour ROW, designer-detached
   * operand), so the seed chain (stored → registry default → red) cannot drift
   * between them.
   *
   * The REAL picker only under `interactive` (the Node Designer's stage);
   * everywhere else — asset tiles, the node-editor overview — an inert `<span>`
   * carrying the SAME `.palette-swatch` classes, which is the
   * OutputCardContent precedent for a card that must show a real widget
   * without being one.
   *
   * Not "always the picker, made inert by the card's pointer-events: none
   * wrapper": that wrapper stops the pointer but not the keyboard, so every
   * colour row on every palette tile would become a tab stop that opens a real
   * popover from a static replica. Not "keep the old read-only colour input"
   * either — `readOnly` is not honoured there, and the two elements paint their
   * fill differently (UA swatch vs `background`), which is exactly the drift
   * the one-node-one-look rule forbids.
   *
   * `history="none"`: the designer's `onValueChange` writes its own
   * session-only preview model, never the graph, so bracketing here would push
   * a dead undo entry and wipe the redo stack on every pick.
   */
  const colorSwatch = (key: string) => {
    const hex = String(values?.[key] ?? dv[key] ?? '#ff0000');
    return interactive ? (
      <PaletteColorPicker
        className="shader-node__input-color"
        history="none"
        value={hex}
        onPick={(pick) => change(key, pick)}
      />
    ) : (
      <span className="palette-swatch shader-node__input-color" style={{ background: hex }} />
    );
  };

  /** Offset card layers behind the node body (channels − 1, so N-ch = N
   *  cards). Deeper layers paint first (z −1, −2, −3) so every layer's bottom
   *  strip stays visible; the deepest carries the single group shadow. */
  const stackLayers = stackLayerCount > 0
    ? [...Array(stackLayerCount).keys()].map((k) => (
        <div
          key={`stack-${k}`}
          className="node-base__stack"
          style={{
            transform: `translateY(${(k + 1) * STACK_STEP_Y}px)`,
            zIndex: -(k + 1),
            borderColor: catColor,
            ...(k === stackLayerCount - 1 ? { boxShadow: 'var(--shadow-node)' } : null),
          }}
        />
      ))
    : null;

  const snapColEl = snapCol ? (
    <div className={`nd-snapcol nd-snapcol--${snapCol}`} />
  ) : null;

  const cardClass = `node-base${stackLayerCount > 0 ? ' node-base--stacked' : ''}${cardClassName ? ` ${cardClassName}` : ''}`;

  // Header string, computed once so the visible text and its `title` can never
  // disagree (the header clamps at two lines — see NodeBase.css).
  const titleText =
    headerText ??
    (def.type === 'property_float'
      ? String(dv.name ?? def.label)
      : formatNodeLabel(def.label, def.type, language, false));

  const header = (
    <>
      {cost > 0 && (
        <span className="node-base__cost-badge" style={{ color: costTextColor }}><Points value={shownPoints} /></span>
      )}
      <div className="node-base__header" style={{ background: costColor }}>
        <NodeTitle text={titleText} style={{ color: headerTextColor }} />
      </div>
    </>
  );

  // ── Operator layout (2-input glyph nodes) ──
  if (usesOperatorLayout(def, design)) {
    const BODY_H = box.height ?? Math.max(52, Math.round(34 * gScale) + 10);
    const DEF_OFF = [-12.5, 12.5];
    const offOf = (id: string, i: number) => sockets[id] ?? DEF_OFF[i] ?? 0;
    const outOff = sockets['out'] ?? 0;
    return (
      <div className={`${wrapClassName}`.trim()} style={wrapStyle}>
        {stackLayers}
        <div className={cardClass} style={nodeStyle}>
          {header}
          <div className="shader-node__op" style={{ height: BODY_H, ...(box.width ? { minWidth: 0 } : null) }}>
            {/* `append` is the one glyphless node in this layout, so the art
                wrapper (and the designer's glyph drag hook) must not mount for
                it — an empty `data-nd-glyph` box would offer a gesture that
                moves nothing. */}
            {hasNodeGlyph(def.type, design) && (
              <div className="shader-node__op-glyph" data-nd-glyph={interactive ? '' : undefined} style={interactiveStyle}>
                <NodeGlyph type={def.type} size={34} design={design} />
              </div>
            )}
            {/* ShaderNode's own cell — the wire → colour swatch → number box
                branch is imported, not mirrored, so the canvas and every
                preview surface cannot disagree about what a port shows. */}
            {def.inputs.map((inp, i) => {
              const s = stateOf(inp.id);
              return (
                <PortValueCell
                  key={`v-${inp.id}`}
                  justify={justify}
                  top={BODY_H / 2 + offOf(inp.id, i)}
                  dataType={inp.dataType}
                  connected={!!s && s.mode !== 'un'}
                  edge={s && <EdgeVal state={s} />}
                  swatch={colorSwatch(inp.id)}
                  value={num(inp.id)}
                  onNumber={(v) => change(inp.id, v)}
                  hideValue={inp.hideValue === true}
                  inert={!interactive}
                />
              );
            })}
            {def.inputs.map((inp, i) => (
              <StaticHandle key={`h-${inp.id}`} side="left" dataType={inp.dataType} port={inp.id} label={inp.label}
                style={{ top: `${BODY_H / 2 + offOf(inp.id, i)}px` }} />
            ))}
            {def.outputs[0] && (
              <StaticHandle side="right" dataType={def.outputs[0].dataType} port={def.outputs[0].id} label={def.outputs[0].label}
                style={{ top: `${BODY_H / 2 + outOff}px` }} />
            )}
            {snapColEl}
          </div>
        </div>
      </div>
    );
  }

  // ── Rows layout (ShaderNode's rows branch) ──
  const rows = buildRows(def);
  /** ShaderNode's edge-port flag, read from the SAME predicate. */
  const edgePorts = usesEdgePorts(def.type);
  /** Drop rows that draw nothing — THE SAME function ShaderNode uses, not a
   *  copy of the rule: without it the asset tiles and the Designer stage hang
   *  an empty port row below the card exactly as the canvas did. An edge-port
   *  node has no rows at all, exactly as on the canvas. */
  const visibleRows = edgePorts ? [] : visiblePortRows(rows, sockets, def.outputs);
  /** A row's right half — ShaderNode's `rowOutput`: the socket, preceded by
   *  its label only where {@link outputRowLabel} records a #8 exception, under
   *  ONE not-moved condition. `dynamic` is false: a replica never carries the
   *  Data node's per-instance `dynamicOutputs`. */
  const rowOutput = (output: (typeof def.outputs)[number] | null) => {
    if (!output || sockets[outputSocketKey(def.outputs, output)] != null) return null;
    const outLabel = outputRowLabel(def.type, output, false, language);
    return (
      <>
        {outLabel != null && <span className="shader-node__out-label">{outLabel}</span>}
        <StaticHandle side="right" dataType={output.dataType} port={output.id} label={output.label} />
      </>
    );
  };
  return (
    <div className={`${wrapClassName}`.trim()} style={wrapStyle}>
      {stackLayers}
      {/* (soundNode never reaches NodeVisual — its flow type is 'sound', and every
          mic surface renders through SoundNode/SoundCardContent instead.) */}
      <div className={cardClass} style={nodeStyle}>
        {header}
        {/* (The Image node's empty slot moved INSIDE the port region below,
            where ShaderNode also draws it — the edge-port sockets are centred
            on that region, so the picture has to be in it.) */}
        {/* Colormap: the node's ART is its real ramp — same gradient helper as
            the canvas node, the settings menu and the picker, so no surface
            can show a different map. Designer dx/dy/scale move/grow it as a
            purely visual transform (nodeArtStyle). */}
        {def.type === 'colormap' && (
          <div
            className="shader-node__colormap-strip"
            data-nd-art={interactive ? '' : undefined}
            style={{
              // reverse/levels included, exactly as ShaderNode passes them —
              // one gradient helper is only "one picture" if every caller
              // hands it the same arguments.
              background: colormapGradientCss(
                getColormap(values?.map ?? dv.map),
                Number(values?.reverse ?? dv.reverse ?? 0) >= 0.5,
                Math.floor(Number(values?.levels ?? dv.levels ?? 0)),
              ),
              ...nodeArtStyle(def.type, design),
              ...interactiveStyle,
            }}
          />
        )}
        {/* Color Ramp: the same strip as the canvas node (ColorRampArt), moved
            by the designer's dx/dy/scale like the colormap ramp. */}
        {def.type === 'colorRamp' && (
          <ColorRampStrip
            stops={values?.stops}
            interp={values?.interp}
            dataNdArt={interactive ? '' : undefined}
            style={{ ...nodeArtStyle(def.type, design), ...interactiveStyle }}
          />
        )}
        {/* RGB Curves: the same curves as the canvas node (CurvesArt). */}
        {def.type === 'rgbCurves' && (
          <CurvesArt
            curveC={values?.curveC}
            curveR={values?.curveR}
            curveG={values?.curveG}
            curveB={values?.curveB}
            extend={values?.extend}
            dataNdArt={interactive ? '' : undefined}
            style={{ ...nodeArtStyle(def.type, design), ...interactiveStyle }}
          />
        )}
        <div
          className={`shader-node__region${edgePorts ? ' shader-node__edge-region' : ''}`}
          style={{
            position: 'relative',
            // ShaderNode's floor, same helper: a column of edge ports stays
            // inside the body even when the node's content is shorter than it.
            ...(edgePorts ? { minHeight: edgePortRailHeight(rawDef.inputs.length, def.outputs.length) } : null),
            ...(box.height ? { height: box.height } : null),
          }}
        >
          {hasNodeGlyph(def.type, design) && (
            <div className="shader-node__glyph" data-nd-glyph={interactive ? '' : undefined} style={interactiveStyle}>
              <NodeGlyph type={def.type} size={30} design={design} />
            </div>
          )}

          {/* Image node: ShaderNode's own picture block. A tile carries no
              payload, so it draws the ONE empty slot ShaderNode draws for a
              payload-less node, with no filename; the intro window's stage
              passes a real one in `values`. The empty slot's hover text is the
              PLAIN statement: a replica has no settings menu, and on the Node
              Designer stage (drawn hit-testable) the canvas hint's
              "Right-click the node…" would open only the browser's menu. */}
          {def.type === 'imageNode' && <ImageCardPicture values={values} language={language} emptyHint={IMAGE_EMPTY_HINT_PLAIN} />}

          {/* EDGE PORTS — ShaderNode's rail, inert. Indexed against the node's
              FULL port lists (`rawDef`, not the exposure-filtered `def`) for
              the same reason the canvas does it: a socket's slot is a property
              of the node, not of what happens to be exposed, so the replica
              and the live node put the same socket in the same place. A
              replica exposes nothing, so only the outputs draw. */}
          {edgePorts &&
            def.outputs.map((out, i) => (
              <StaticHandle
                key={`ep-out-${out.id}`}
                side="right"
                dataType={out.dataType}
                port={out.id}
                label={out.label}
                style={{ top: calcTop(sockets[outputSocketKey(def.outputs, out)] ?? edgePortOffset(i, def.outputs.length)) }}
              />
            ))}

          <div className="node-base__body">
            {visibleRows.map((row, i) => {
              const inputMoved = row.input ? sockets[row.input.id] != null : false;
              const state = row.input ? stateOf(row.input.id) : null;
              const isConnected = row.input ? connected(row.input.id) : false;
              const showInlineValue = row.input && !row.settingKey && !isConnected && row.input.hideValue !== true;
              if (inputMoved) {
                return (
                  <div key={i} className="node-base__row shader-node__row">
                    <div className="shader-node__left" />
                    <div className="shader-node__right">{rowOutput(row.output)}</div>
                  </div>
                );
              }
              return (
                <div key={i} className="node-base__row shader-node__row">
                  <div className="shader-node__left">
                    {row.input && (
                      <StaticHandle side="left" dataType={row.input.dataType} port={row.input.id} label={row.input.label} />
                    )}
                    {row.input && isConnected && state && <EdgeVal state={state} />}
                    {def.type === 'slider' && row.settingKey === 'value' && (
                      <input type="range" className="shader-node__slider nodrag"
                        min={num('min')} max={Number(values?.max ?? dv.max ?? 1)} step={0.01}
                        value={num('value')}
                        onChange={interactive ? (e) => change('value', Number(e.target.value)) : noop}
                        readOnly={!interactive}
                        tabIndex={interactive ? undefined : -1} />
                    )}
                    {row.settingKey && row.settingType === 'number' && !isConnected && !(def.type === 'slider' && row.settingKey === 'value') && (
                      <DragNumberInput
                        compact
                        inert={!interactive}
                        step={rowHoldsInt(def, row) ? 1 : undefined}
                        value={num(row.settingKey)}
                        onChange={(v) => change(row.settingKey!, rowHoldsInt(def, row) ? intLiteral(v) : v)}
                      />
                    )}
                    {/* Colour row — the same swatch a colour OPERAND gets;
                        see `colorSwatch` for the interactive/inert split. */}
                    {row.settingKey && row.settingType === 'color' && colorSwatch(row.settingKey)}
                    {(row.settingType === 'vec3' || row.settingType === 'vec2') && row.vecBaseKey && (
                      <span className="shader-node__vec-group">
                        {(row.settingType === 'vec3' ? ['x', 'y', 'z'] : ['x', 'y']).map((a) => (
                          <DragNumberInput key={a} compact inert={!interactive} value={num(`${row.vecBaseKey}_${a}`)} onChange={(v) => change(`${row.vecBaseKey}_${a}`, v)} />
                        ))}
                      </span>
                    )}
                    {showInlineValue && (
                      <DragNumberInput
                        compact
                        inert={!interactive}
                        step={row.input!.dataType === 'int' ? 1 : undefined}
                        value={num(row.input!.id)}
                        onChange={(v) => change(row.input!.id, row.input!.dataType === 'int' ? intLiteral(v) : v)}
                      />
                    )}
                  </div>
                  <div className="shader-node__right">{rowOutput(row.output)}</div>
                </div>
              );
            })}
          </div>

          {/* Detached (designer-moved) inputs: value follows its socket */}
          {def.inputs.map((inp) => {
            const off = sockets[inp.id];
            if (off == null) return null;
            const s = stateOf(inp.id);
            return (
              <div key={`mv-${inp.id}`} style={{ display: 'contents' }}>
                {/* Same cell as the operator layout above — ShaderNode's. */}
                <PortValueCell
                  justify={justify}
                  top={calcTop(off)}
                  dataType={inp.dataType}
                  connected={!!s && s.mode !== 'un'}
                  edge={s && <EdgeVal state={s} />}
                  swatch={colorSwatch(inp.id)}
                  value={num(inp.id)}
                  onNumber={(v) => change(inp.id, v)}
                  hideValue={inp.hideValue === true}
                  inert={!interactive}
                />
                <StaticHandle side="left" dataType={inp.dataType} port={inp.id} label={inp.label} style={{ top: calcTop(off) }} />
              </div>
            );
          })}
          {/* An edge-port node placed every socket in the rail above, designer
              override included — reaching here too mounts `out` TWICE, at the
              identical `top`. The Image node is designable, and the Designer's
              corner drag rewrites `sockets.out` on any height change, so this
              is reachable while authoring even without dragging a socket. */}
          {!edgePorts && def.outputs.map((out) => {
            const off = sockets[outputSocketKey(def.outputs, out)];
            if (off == null) return null;
            return (
              <StaticHandle key={`mo-${out.id}`} side="right" dataType={out.dataType} port={out.id} label={out.label}
                style={{ top: calcTop(off) }} />
            );
          })}
          {snapColEl}
        </div>
      </div>
    </div>
  );
}
