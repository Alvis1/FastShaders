import { useEffect, useRef, useSyncExternalStore, type CSSProperties } from 'react';
import { useAppStore } from '@/store/useAppStore';
import { t, portLabel, type Language } from '@/i18n';
import { fillTemplate } from '@/utils/fillTemplate';
import { GALEA_EXG_COUNT } from '@/utils/desktopIpc';
import { GALEA_GROUPS, GALEA_OUTPUTS, GALEA_OUTPUT_LABELS } from '@/utils/galeaOutputs';
import {
  GALEA_MONITOR_COLUMNS,
  GALEA_TRACE_GROUPS,
  GALEA_TRACE_NAMES,
  formatGaleaNumber,
  formatGaleaScale,
  galeaMonitorPaused,
  galeaOutputScale,
  galeaRowSpan,
  galeaTraceScale,
  getGaleaMonitorData,
  getGaleaQuality,
  setGaleaMonitorPaused,
  subscribeGaleaMonitor,
  type GaleaChannelQuality,
  type GaleaMonitorData,
  type GaleaQualityStatus,
  type GaleaTraceMode,
  type GaleaTraceScale,
} from '@/utils/galeaMonitor';
import { getGaleaInfo, getGaleaSource, getGaleaStatus, isGaleaActive, subscribeGalea } from '@/utils/galeaSession';
import { galeaStateLabel } from '@/utils/galeaStatusMessage';
import { useModalKeys } from './useModalKeys';
import { useInertOutside } from './useInertOutside';
import './CsvImportModal.css';
import './GaleaMonitorModal.css';

/**
 * The Galea SIGNAL WINDOW — "Signals…" in the Galea node's settings menu
 * (desktop app only; never in a study session, where the node has no stream).
 *
 * A look at what the running stream carries, for checking a headset before
 * trusting a shader to it: every output over the last ten seconds, every
 * sensor's filtered signal as a scrolling trace, and each EXG channel's
 * contact health (OK, mains noise, noisy, no signal, at the limit) with the
 * numbers behind that word.
 *
 * It WATCHES and nothing else. It has no control that connects, and opening it
 * starts nothing — the node's light is the one way a stream begins
 * (utils/galeaSession.ts), so with nothing streaming the window says where
 * that light is. Its data is session state outside the store
 * (utils/galeaMonitor.ts): nothing here is an edit, an undo entry or part of a
 * saved document.
 *
 * Everything drawn is a NUMBER the bridge sent, drawn as a line or printed
 * through `toFixed`; every word on screen is this app's own.
 *
 * The traces are painted by ONE animation-frame loop of this dialog, at most
 * thirty times a second and only when a new column arrived — the dialog covers
 * the app, so it is not one of the canvas's decorative surfaces and does not
 * ride their shared ticker. The numbers beside the rows are written straight
 * to their spans a few times a second: a React render per frame would rebuild
 * the whole dialog for a digit.
 */

/** One drawn block: a title, and rows that share one canvas. */
interface Block {
  readonly key: string;
  /** English; passed through `t()`. Abbreviations come back unchanged. */
  readonly label: string;
  /** What was done to the signal. English, `t()`; '' prints nothing. */
  readonly note: string;
  readonly unit: string;
  /** null: an OUTPUT block, scaled by `galeaOutputScale`. */
  readonly mode: GaleaTraceMode | null;
  readonly minSpan: number;
  readonly rowHeight: number;
  /** Per row: its index into the traces or the outputs, and its label. */
  readonly rows: readonly { readonly index: number; readonly label: string }[];
}

const OUTPUT_INDEX: ReadonlyMap<string, number> = new Map(GALEA_OUTPUTS.map((o, i) => [o, i]));

const OUTPUT_BLOCKS: readonly Block[] = GALEA_GROUPS.map((group) => ({
  key: `out-${group.id}`,
  label: group.label,
  note: '',
  unit: '',
  mode: null,
  minSpan: 1,
  rowHeight: 18,
  rows: group.outputs.map((o) => ({ index: OUTPUT_INDEX.get(o) ?? 0, label: GALEA_OUTPUT_LABELS[o] })),
}));

const TRACE_ROW_HEIGHT: Readonly<Record<string, number>> = { eeg: 26, emg: 26, eog: 32, extra: 22, pulse: 40, eda: 40, motion: 40 };

const TRACE_BLOCKS: readonly Block[] = GALEA_TRACE_GROUPS.map((group) => ({
  key: `trace-${group.id}`,
  label: group.label,
  note: group.filter,
  unit: group.unit,
  mode: group.mode,
  minSpan: group.minSpan,
  rowHeight: TRACE_ROW_HEIGHT[group.id] ?? 26,
  rows: group.traces.map((trace) => ({ index: trace, label: GALEA_TRACE_NAMES[trace] ?? '' })),
}));

const BLOCKS: readonly Block[] = [...OUTPUT_BLOCKS, ...TRACE_BLOCKS];

/** The EXG channels in the order the window lists them (EEG, EMG, EOG, X). */
const TABLE_CHANNELS: readonly number[] = GALEA_TRACE_GROUPS.flatMap((g) => g.traces).filter((k) => k < GALEA_EXG_COUNT);
const TABLE_HALVES: readonly (readonly number[])[] = [
  TABLE_CHANNELS.slice(0, TABLE_CHANNELS.length / 2),
  TABLE_CHANNELS.slice(TABLE_CHANNELS.length / 2),
];

const STATUS_LABELS: Readonly<Record<GaleaQualityStatus, string>> = {
  ok: 'OK',
  mains: 'Mains noise',
  noisy: 'Noisy',
  flat: 'No signal',
  railed: 'At the limit',
};

const STATUS_HINTS: Readonly<Record<GaleaQualityStatus, string>> = {
  ok: 'The channel looks usable',
  mains: 'More than half of this channel is mains hum: the electrode is probably not touching the skin well',
  noisy: 'The filtered signal is larger than brain activity gets: movement, or a loose electrode',
  flat: 'The channel does not change at all',
  railed: 'The amplifier is at the end of its range: the electrode is probably not touching the skin',
};

/** At most this often is a frame painted, and are the numbers rewritten. */
const PAINT_MS = 30;
const TEXT_MS = 250;
const STYLE_MS = 1000;

function statusText(status: GaleaQualityStatus | null, language: Language): string {
  return status === null ? '–' : t(STATUS_LABELS[status], language);
}

/** A channel's rows of numbers, as the table prints them. The offset is shown
 *  in millivolts (it is thousands of times the signal), the rest in microvolts. */
function qualityCells(q: GaleaChannelQuality | undefined): [string, string, string, string] {
  if (q === undefined) return ['–', '–', '–', '–'];
  return [
    (q.offset / 1000).toFixed(1),
    formatGaleaNumber(q.rawSpread),
    formatGaleaNumber(q.filteredSpread),
    q.mainsShare === null ? '–' : `${Math.round(q.mainsShare * 100)} %`,
  ];
}

/**
 * One block's rows on its canvas. A column is the trace's smallest and largest
 * value in one frame, so the line runs to both — a spike between two frames is
 * still drawn — and a gap (NaN) ends the line.
 */
function paintBlock(
  ctx: CanvasRenderingContext2D,
  width: number,
  block: Block,
  low: Float32Array,
  high: Float32Array,
  head: number,
  scales: readonly GaleaTraceScale[],
  ink: string,
  rule: string,
): void {
  const height = block.rowHeight * block.rows.length;
  ctx.clearRect(0, 0, width, height);
  ctx.lineWidth = 1;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = rule;
  ctx.beginPath();
  for (let r = 1; r < block.rows.length; r++) {
    const y = r * block.rowHeight + 0.5;
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();
  const step = (width - 1) / (GALEA_MONITOR_COLUMNS - 1);
  const pad = 2;
  const inner = block.rowHeight - 2 * pad;
  ctx.strokeStyle = ink;
  for (let r = 0; r < block.rows.length; r++) {
    const base = block.rows[r].index * GALEA_MONITOR_COLUMNS;
    const scale = scales[r];
    const span = scale.max - scale.min;
    if (!(span > 0)) continue;
    const top = r * block.rowHeight + pad;
    const yOf = (v: number) => top + inner * (1 - Math.min(1, Math.max(0, (v - scale.min) / span)));
    ctx.beginPath();
    let last = NaN;
    for (let i = 0; i < GALEA_MONITOR_COLUMNS; i++) {
      // `head` is the column the next frame writes: the OLDEST one.
      const at = base + ((head + i) % GALEA_MONITOR_COLUMNS);
      const lo = low[at];
      const hi = high[at];
      if (lo !== lo || hi !== hi) {
        last = NaN;
        continue;
      }
      const x = i * step + 0.5;
      const yHi = yOf(hi);
      const yLo = yOf(lo);
      if (last !== last) {
        ctx.moveTo(x, yHi);
        ctx.lineTo(x, yLo);
        last = yLo;
      } else if (Math.abs(yHi - last) <= Math.abs(yLo - last)) {
        ctx.lineTo(x, yHi);
        ctx.lineTo(x, yLo);
        last = yLo;
      } else {
        ctx.lineTo(x, yLo);
        ctx.lineTo(x, yHi);
        last = yHi;
      }
    }
    ctx.stroke();
  }
}

/** The arrays a block reads, and where their newest column is. */
function sourceOf(block: Block, data: GaleaMonitorData): { low: Float32Array; high: Float32Array; head: number } {
  return block.mode === null
    ? { low: data.outputs, high: data.outputs, head: data.outputHead }
    : { low: data.low, high: data.high, head: data.head };
}

function scalesOf(block: Block, low: Float32Array, high: Float32Array): GaleaTraceScale[] {
  return block.rows.map((row) => {
    const span = galeaRowSpan(low, high, row.index);
    return block.mode === null ? galeaOutputScale(span) : galeaTraceScale(block.mode, block.minSpan, span);
  });
}

function BlockView({ block, index, language, quality, canvases, texts }: {
  block: Block;
  index: number;
  language: Language;
  quality: readonly GaleaChannelQuality[] | null;
  canvases: (HTMLCanvasElement | null)[];
  texts: (HTMLSpanElement | null)[][];
}) {
  const rows = block.rows.length;
  const grid: CSSProperties = { gridTemplateRows: `auto repeat(${rows}, ${block.rowHeight}px)` };
  const isTrace = block.mode !== null;
  return (
    <div className="galea-monitor__block" style={grid}>
      <div className="galea-monitor__block-head">
        <span className="galea-monitor__block-title">{t(block.label, language)}</span>
        {block.note !== '' && <span>{t(block.note, language)}</span>}
      </div>
      {block.rows.map((row, r) => {
        const q = isTrace && row.index < GALEA_EXG_COUNT ? quality?.[row.index] : undefined;
        const status = q?.status ?? null;
        return (
          <span
            key={`n${row.index}`}
            className="galea-monitor__name"
            style={{ gridRow: r + 2 }}
            title={isTrace ? undefined : portLabel(row.label, language)}
          >
            {isTrace && row.index < GALEA_EXG_COUNT && (
              <span
                className={`galea-monitor__dot${status === null ? '' : ` is-${status}`}`}
                title={status === null ? undefined : t(STATUS_HINTS[status], language)}
                role="img"
                aria-label={statusText(status, language)}
              />
            )}
            {isTrace ? row.label : portLabel(row.label, language)}
          </span>
        );
      })}
      <canvas
        ref={(el) => {
          canvases[index] = el;
        }}
        className="galea-monitor__canvas"
        style={{ gridRow: `2 / span ${rows}`, height: rows * block.rowHeight }}
        aria-hidden
      />
      {block.rows.map((row, r) => (
        <span
          key={`s${row.index}`}
          ref={(el) => {
            (texts[index] ??= [])[r] = el;
          }}
          className="galea-monitor__scale"
          style={{ gridRow: r + 2 }}
        />
      ))}
    </div>
  );
}

export function GaleaMonitorModal({ onClose }: { onClose: () => void }) {
  const language = useAppStore((s) => s.language);
  const status = useSyncExternalStore(subscribeGalea, getGaleaStatus, getGaleaStatus);
  const info = useSyncExternalStore(subscribeGalea, getGaleaInfo, getGaleaInfo);
  const source = useSyncExternalStore(subscribeGalea, getGaleaSource, getGaleaSource);
  const paused = useSyncExternalStore(subscribeGaleaMonitor, galeaMonitorPaused, galeaMonitorPaused);
  const quality = useSyncExternalStore(subscribeGaleaMonitor, getGaleaQuality, getGaleaQuality);

  const inertOutside = useInertOutside();
  const panelRef = useRef<HTMLDivElement>(null);
  const canvasesRef = useRef<(HTMLCanvasElement | null)[]>([]);
  const textsRef = useRef<(HTMLSpanElement | null)[][]>([]);

  // Every key but Tab stops here, in the capture phase: the canvas binds
  // Delete, Cmd+Z and its bare letters on the window, and none of them may
  // edit the graph behind this window.
  useModalKeys(true, (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== 'Tab') e.stopPropagation();
  }, true);

  useEffect(() => {
    panelRef.current?.focus();
  }, []);

  useEffect(() => {
    const canvases = canvasesRef.current;
    const texts = textsRef.current;
    const panel = panelRef.current;
    /** Per block: the canvas's size in CSS px, as the observer last saw it. */
    const widths: number[] = BLOCKS.map(() => 0);
    const written: string[][] = BLOCKS.map(() => []);
    let dirty = true;
    let ink = '#000';
    let rule = '#ccc';
    let paintedAt = -Infinity;
    let textAt = -Infinity;
    let styleAt = -Infinity;
    let paintedHead = -1;
    let paintedOutputHead = -1;

    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver((entries) => {
            for (const entry of entries) {
              const i = canvases.indexOf(entry.target as HTMLCanvasElement);
              if (i >= 0) widths[i] = Math.floor(entry.contentRect.width);
            }
            dirty = true;
          });
    canvases.forEach((canvas, i) => {
      if (!canvas) return;
      widths[i] = Math.floor(canvas.clientWidth);
      observer?.observe(canvas);
    });

    let raf = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (now - paintedAt < PAINT_MS) return;
      const data = getGaleaMonitorData();
      if (data === null) return;
      if (now - styleAt >= STYLE_MS && panel) {
        // The theme can change under an open window; the two colours follow.
        styleAt = now;
        const style = getComputedStyle(panel);
        const nextInk = style.getPropertyValue('--text-primary').trim() || ink;
        const nextRule = style.getPropertyValue('--border-subtle').trim() || rule;
        if (nextInk !== ink || nextRule !== rule) dirty = true;
        ink = nextInk;
        rule = nextRule;
      }
      if (!dirty && data.head === paintedHead && data.outputHead === paintedOutputHead) return;
      paintedAt = now;
      paintedHead = data.head;
      paintedOutputHead = data.outputHead;
      dirty = false;
      const writeText = now - textAt >= TEXT_MS;
      if (writeText) textAt = now;
      const ratio = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
      BLOCKS.forEach((block, i) => {
        const canvas = canvases[i];
        const width = widths[i];
        if (!canvas || width < 8) return;
        const { low, high, head } = sourceOf(block, data);
        const scales = scalesOf(block, low, high);
        const pixelWidth = Math.round(width * ratio);
        const pixelHeight = Math.round(block.rowHeight * block.rows.length * ratio);
        if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
        if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        paintBlock(ctx, width, block, low, high, head, scales, ink, rule);
        if (!writeText) return;
        block.rows.forEach((row, r) => {
          const span = texts[i]?.[r];
          if (!span) return;
          let next: string;
          if (block.mode === null) {
            // An output prints its newest value: the column before the head.
            const newest = (head + GALEA_MONITOR_COLUMNS - 1) % GALEA_MONITOR_COLUMNS;
            next = formatGaleaNumber(low[row.index * GALEA_MONITOR_COLUMNS + newest]);
          } else {
            next = formatGaleaScale(block.mode, scales[r], block.unit);
          }
          if (written[i][r] !== next) {
            written[i][r] = next;
            span.textContent = next;
          }
        });
      });
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      observer?.disconnect();
    };
  }, []);

  const active = isGaleaActive(status);
  const parts = [galeaStateLabel(status, language)];
  if (active) {
    if (info.pps > 0) parts.push(fillTemplate(t('{n} packets/s', language), { n: info.pps }));
    if (info.battery !== null) parts.push(fillTemplate(t('battery {n} %', language), { n: info.battery }));
  }

  return (
    <div ref={inertOutside} className="csv-import-modal__backdrop" onClick={onClose}>
      <div
        ref={panelRef}
        className="csv-import-modal__panel galea-monitor"
        role="dialog"
        aria-modal
        aria-labelledby="galea-monitor-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="galea-monitor__head">
          <span className="csv-import-modal__title" id="galea-monitor-title">
            {t('Galea signals', language)}
          </span>
          <span className="galea-monitor__status" role="status">
            {parts.join(' · ')}
          </span>
          <button
            type="button"
            className="csv-import-modal__button"
            aria-pressed={paused}
            title={t('Freeze the picture to look at it. The stream and the shader keep running', language)}
            onClick={() => setGaleaMonitorPaused(!paused)}
          >
            {t(paused ? 'Resume' : 'Pause', language)}
          </button>
          <button type="button" className="csv-import-modal__button" onClick={onClose}>
            {t('Close', language)}
          </button>
        </div>
        {!active && (
          <div className="csv-import-modal__message">
            {t('Nothing is streaming. Close this window and press the light on the Galea node.', language)}
          </div>
        )}
        {/* The simulated headset is worn well but for one example of each
            trouble (galea.rs, `Simulator`): without this line its four marked
            channels read as a fault of the app. */}
        {active && source === 'simulated' && (
          <div className="csv-import-modal__message">
            {t('Simulated signals, not a headset. A few channels are faulty on purpose, to show each status.', language)}
          </div>
        )}
        <div className="galea-monitor__body">
          <section className="galea-monitor__column galea-monitor__column--outputs" aria-label={t('Outputs', language)}>
            <div className="galea-monitor__section">
              <span className="galea-monitor__section-title">{t('Outputs', language)}</span>
              <span>{t('What the node’s sockets hold, over the last 10 seconds', language)}</span>
            </div>
            {OUTPUT_BLOCKS.map((block, i) => (
              <BlockView
                key={block.key}
                block={block}
                index={i}
                language={language}
                quality={null}
                canvases={canvasesRef.current}
                texts={textsRef.current}
              />
            ))}
          </section>
          <section className="galea-monitor__column galea-monitor__column--signals" aria-label={t('Signals', language)}>
            <div className="galea-monitor__section">
              <span className="galea-monitor__section-title">{t('Signals', language)}</span>
              <span>{t('Every sensor after its filter, over the last 10 seconds. Each row has its own scale', language)}</span>
            </div>
            {TRACE_BLOCKS.map((block, i) => (
              <BlockView
                key={block.key}
                block={block}
                index={OUTPUT_BLOCKS.length + i}
                language={language}
                quality={quality}
                canvases={canvasesRef.current}
                texts={textsRef.current}
              />
            ))}
          </section>
          <section className="galea-monitor__channels" aria-label={t('Channels', language)}>
            <div className="galea-monitor__section">
              <span className="galea-monitor__section-title">{t('Channels', language)}</span>
              <span>{t('Each electrode over the last second', language)}</span>
            </div>
            <div className="galea-monitor__tables">
              {TABLE_HALVES.map((half, h) => (
                <table key={h} className="galea-monitor__table">
                  <thead>
                    <tr>
                      <th scope="col">{t('Channel', language)}</th>
                      <th scope="col">{t('Status', language)}</th>
                      <th scope="col" title={t('The steady voltage on the electrode. A large one is normal', language)}>
                        {t('Offset, mV', language)}
                      </th>
                      <th scope="col" title={t('How far the unfiltered signal moves about its offset', language)}>
                        {t('Raw, µV', language)}
                      </th>
                      <th scope="col" title={t('How far the filtered signal moves: what the outputs are made of', language)}>
                        {t('Filtered, µV', language)}
                      </th>
                      <th scope="col" title={t('How much of the channel is mains hum', language)}>
                        {t('Mains', language)}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {half.map((k) => {
                      const q = quality?.[k];
                      const cells = qualityCells(q);
                      const channelStatus = q?.status ?? null;
                      return (
                        <tr key={k}>
                          <th scope="row">{GALEA_TRACE_NAMES[k]}</th>
                          <td
                            className="galea-monitor__status-cell"
                            title={channelStatus === null ? undefined : t(STATUS_HINTS[channelStatus], language)}
                          >
                            <span className={`galea-monitor__dot${channelStatus === null ? '' : ` is-${channelStatus}`}`} aria-hidden />
                            {statusText(channelStatus, language)}
                          </td>
                          {cells.map((cell, c) => (
                            <td key={c} className="galea-monitor__number">
                              {cell}
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
