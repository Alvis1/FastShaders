/**
 * The Galea SIGNAL WINDOW's data: whether the window is open, and — only while
 * it is — the last ten seconds of every sensor's trace, of every output, and
 * each EXG channel's health. Session state outside the store, as the session
 * itself is (utils/galeaSession.ts): looking at signals is never an edit, an
 * undo entry or part of a saved document, and nothing here is ever stored.
 *
 * The numbers come from the desktop bridge's SIGNALS and QUALITY frames
 * (src-tauri/src/galea.rs `Monitor`) and from the VALUES frames the node's
 * uniforms already read; `galeaSession.ts` is the ONE writer. This module
 * cannot start, stop or reach a stream: it imports no session and no bridge.
 * The window is components/Modals/GaleaMonitorModal.tsx.
 *
 * Everything a frame holds is a number, and every number is checked on the way
 * in: what is not finite is a gap in a trace, and a status that is not one of
 * the five codes is "unknown" — nothing here is ever shown as text the device
 * chose.
 */
import {
  GALEA_EXG_COUNT,
  GALEA_QUALITY_FIELDS,
  GALEA_QUALITY_FLAT,
  GALEA_QUALITY_MAINS,
  GALEA_QUALITY_NOISY,
  GALEA_QUALITY_OK,
  GALEA_QUALITY_RAILED,
  GALEA_TRACE_COUNT,
} from './desktopIpc';
import { GALEA_OUTPUTS } from './galeaOutputs';

export type GaleaTraceGroupId = 'eeg' | 'emg' | 'eog' | 'extra' | 'pulse' | 'eda' | 'motion';

/**
 * Every trace's name, in the order a SIGNALS frame carries them (`TRACE_COUNT`
 * in galea.rs): the 24 EXG channels as the packet holds them, then the pulse
 * wave, the skin conductance and the head's rotation rate. Electrode sites and
 * abbreviations — never translated.
 */
export const GALEA_TRACE_NAMES: readonly string[] = [
  'EMG 1', 'EMG 2', 'EMG 3', 'EMG 4', 'EOG H', 'EOG V', 'EMG 5', 'EMG 6',
  'F1', 'F2', 'C3', 'C4', 'P3', 'P4', 'O1', 'O2', 'Cz', 'Pz',
  'X1', 'X2', 'X3', 'X4', 'X5', 'X6',
  'PPG', 'EDA', 'Gyro',
];

/**
 * How a row finds its vertical scale. `centred`: about zero, as wide as what
 * the row holds. `range`: from its smallest to its largest value. `zero`: from
 * zero up.
 */
export type GaleaTraceMode = 'centred' | 'range' | 'zero';

export interface GaleaTraceGroup {
  readonly id: GaleaTraceGroupId;
  /** English; the window passes it through `t()`. */
  readonly label: string;
  /** What the bridge did to the signal before it was drawn. English, `t()`. */
  readonly filter: string;
  readonly unit: string;
  readonly mode: GaleaTraceMode;
  /** The smallest span a row is ever drawn at, so resting noise stays small. */
  readonly minSpan: number;
  /** Indices into `GALEA_TRACE_NAMES`, top row first. */
  readonly traces: readonly number[];
}

/** The window's rows, top to bottom. Together they hold every trace once. */
export const GALEA_TRACE_GROUPS: readonly GaleaTraceGroup[] = [
  { id: 'eeg', label: 'EEG', filter: '1–40 Hz', unit: 'µV', mode: 'centred', minSpan: 20, traces: [8, 9, 10, 11, 12, 13, 14, 15, 16, 17] },
  { id: 'emg', label: 'EMG', filter: '20–120 Hz', unit: 'µV', mode: 'centred', minSpan: 10, traces: [0, 1, 2, 3, 6, 7] },
  { id: 'eog', label: 'EOG', filter: '0.3–10 Hz', unit: 'µV', mode: 'centred', minSpan: 50, traces: [4, 5] },
  { id: 'extra', label: 'X1–X6', filter: '20–120 Hz', unit: 'µV', mode: 'centred', minSpan: 10, traces: [18, 19, 20, 21, 22, 23] },
  { id: 'pulse', label: 'Pulse', filter: '0.5–4 Hz', unit: '', mode: 'centred', minSpan: 2, traces: [24] },
  { id: 'eda', label: 'EDA', filter: '3 Hz low-pass', unit: 'µS', mode: 'range', minSpan: 0.1, traces: [25] },
  { id: 'motion', label: 'Motion', filter: '', unit: '°/s', mode: 'zero', minSpan: 20, traces: [26] },
];

/** Ten seconds of columns: a SIGNALS frame is one column, about sixty a second. */
export const GALEA_MONITOR_COLUMNS = 600;

export type GaleaQualityStatus = 'ok' | 'mains' | 'noisy' | 'flat' | 'railed';

const STATUS_OF: ReadonlyMap<number, GaleaQualityStatus> = new Map([
  [GALEA_QUALITY_OK, 'ok'],
  [GALEA_QUALITY_MAINS, 'mains'],
  [GALEA_QUALITY_NOISY, 'noisy'],
  [GALEA_QUALITY_FLAT, 'flat'],
  [GALEA_QUALITY_RAILED, 'railed'],
]);

/** One EXG channel's health over about the last second. */
export interface GaleaChannelQuality {
  /** null: a code this build does not know. */
  readonly status: GaleaQualityStatus | null;
  /** The electrode offset, µV. */
  readonly offset: number;
  /** How far the raw signal spreads about that offset, µV. */
  readonly rawSpread: number;
  /** The same for the filtered signal the outputs read, µV. */
  readonly filteredSpread: number;
  /** The share of the channel's signal that is mains hum, 0…1; null when no
   *  mains frequency is chosen. */
  readonly mainsShare: number | null;
}

/** What the window draws from. The SAME arrays for as long as it is open. */
export interface GaleaMonitorData {
  /** Per trace its columns, trace-major: `[trace * COLUMNS + column]`. NaN is
   *  a gap. A column is the trace's smallest and largest value in one frame. */
  readonly low: Float32Array;
  readonly high: Float32Array;
  /** Per output its columns, output-major, in `GALEA_OUTPUTS` order. */
  readonly outputs: Float32Array;
  /** The column the NEXT frame writes; the newest is the one before it. */
  head: number;
  outputHead: number;
}

let open = false;
let paused = false;
let data: GaleaMonitorData | null = null;
let quality: readonly GaleaChannelQuality[] | null = null;
/** True when the newest column is a gap, so a silent stream writes ONE gap. */
let broken = true;
let outputsBroken = true;
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

function freshData(): GaleaMonitorData {
  return {
    low: new Float32Array(GALEA_TRACE_COUNT * GALEA_MONITOR_COLUMNS).fill(NaN),
    high: new Float32Array(GALEA_TRACE_COUNT * GALEA_MONITOR_COLUMNS).fill(NaN),
    outputs: new Float32Array(GALEA_OUTPUTS.length * GALEA_MONITOR_COLUMNS).fill(NaN),
    head: 0,
    outputHead: 0,
  };
}

/** useSyncExternalStore subscribe: open, paused and the channel health. */
export function subscribeGaleaMonitor(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** useSyncExternalStore snapshot. */
export function galeaMonitorOpen(): boolean {
  return open;
}

/** useSyncExternalStore snapshot. */
export function galeaMonitorPaused(): boolean {
  return paused;
}

/** useSyncExternalStore snapshot: the SAME array until a QUALITY frame
 *  arrives; null until the first one. */
export function getGaleaQuality(): readonly GaleaChannelQuality[] | null {
  return quality;
}

/** The traces, or null while the window is closed. */
export function getGaleaMonitorData(): GaleaMonitorData | null {
  return data;
}

/**
 * Open or close the window's DATA. Called by `galeaSession.ts` alone
 * (`openGaleaMonitor` / `closeGaleaMonitor`), which also tells a running
 * stream. Opening starts from empty traces; closing lets them go.
 */
export function setGaleaMonitorOpen(next: boolean): void {
  if (next === open) return;
  open = next;
  paused = false;
  data = next ? freshData() : null;
  quality = null;
  broken = true;
  outputsBroken = true;
  emit();
}

/** Freeze or resume the picture. Frames that arrive while paused are dropped,
 *  and resuming leaves a gap where they would have been. */
export function setGaleaMonitorPaused(next: boolean): void {
  if (next === paused || !open) return;
  paused = next;
  if (!next) breakGaleaTraces();
  emit();
}

/** The stream stopped, fell silent or was paused: end every line here, once. */
export function breakGaleaTraces(): void {
  if (data === null) return;
  if (!broken) {
    for (let trace = 0; trace < GALEA_TRACE_COUNT; trace++) {
      const at = trace * GALEA_MONITOR_COLUMNS + data.head;
      data.low[at] = NaN;
      data.high[at] = NaN;
    }
    data.head = (data.head + 1) % GALEA_MONITOR_COLUMNS;
    broken = true;
  }
  if (!outputsBroken) {
    for (let output = 0; output < GALEA_OUTPUTS.length; output++) {
      data.outputs[output * GALEA_MONITOR_COLUMNS + data.outputHead] = NaN;
    }
    data.outputHead = (data.outputHead + 1) % GALEA_MONITOR_COLUMNS;
    outputsBroken = true;
  }
}

/**
 * One SIGNALS frame's numbers: `GALEA_TRACE_COUNT` pairs of f32 LE (low, high)
 * starting at `offset`. The caller has checked the frame's length. A pair that
 * is not two finite numbers in order is a gap in that trace.
 */
export function ingestGaleaSignals(view: DataView, offset: number): void {
  if (data === null || paused) return;
  for (let trace = 0; trace < GALEA_TRACE_COUNT; trace++) {
    const low = view.getFloat32(offset + 8 * trace, true);
    const high = view.getFloat32(offset + 8 * trace + 4, true);
    const ok = Number.isFinite(low) && Number.isFinite(high) && low <= high;
    const at = trace * GALEA_MONITOR_COLUMNS + data.head;
    data.low[at] = ok ? low : NaN;
    data.high[at] = ok ? high : NaN;
  }
  data.head = (data.head + 1) % GALEA_MONITOR_COLUMNS;
  broken = false;
}

/** The outputs of one VALUES frame (already finite: galeaSession.ts). */
export function ingestGaleaOutputs(values: Float32Array): void {
  if (data === null || paused) return;
  const count = Math.min(values.length, GALEA_OUTPUTS.length);
  for (let output = 0; output < count; output++) {
    data.outputs[output * GALEA_MONITOR_COLUMNS + data.outputHead] = values[output];
  }
  data.outputHead = (data.outputHead + 1) % GALEA_MONITOR_COLUMNS;
  outputsBroken = false;
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

/**
 * One QUALITY frame's numbers: per EXG channel five f32 LE — status code,
 * offset, raw spread, filtered spread, mains share — starting at `offset`. The
 * caller has checked the frame's length.
 */
export function ingestGaleaQuality(view: DataView, offset: number): void {
  if (!open || paused) return;
  const next: GaleaChannelQuality[] = [];
  for (let k = 0; k < GALEA_EXG_COUNT; k++) {
    const at = offset + 4 * GALEA_QUALITY_FIELDS * k;
    const share = view.getFloat32(at + 16, true);
    next.push({
      status: STATUS_OF.get(view.getFloat32(at, true)) ?? null,
      offset: finiteOr(view.getFloat32(at + 4, true), 0),
      rawSpread: Math.max(0, finiteOr(view.getFloat32(at + 8, true), 0)),
      filteredSpread: Math.max(0, finiteOr(view.getFloat32(at + 12, true), 0)),
      mainsShare: Number.isFinite(share) && share >= 0 ? Math.min(1, share) : null,
    });
  }
  quality = next;
  emit();
}

// --- What the window draws: pure, so a test can hold it ----------------------

/** The smallest of 1, 2 or 5 × 10ⁿ that is at least `value`: a scale that
 *  moves in steps, so a row does not breathe with every sample. */
export function niceCeil(value: number): number {
  if (!(value > 0) || !Number.isFinite(value)) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const lead = value / power;
  // The division can land a hair off a whole lead (0.3 / 0.1), hence the slack.
  const step = lead <= 1 + 1e-9 ? 1 : lead <= 2 + 1e-9 ? 2 : lead <= 5 + 1e-9 ? 5 : 10;
  return step * power;
}

/** The smallest and largest value a row holds. `lo > hi` when it holds none. */
export interface GaleaSpan {
  readonly lo: number;
  readonly hi: number;
}

/** What one ring row holds: the columns `[row * COLUMNS, (row + 1) * COLUMNS)`
 *  of `low` and `high`, gaps skipped. */
export function galeaRowSpan(low: Float32Array, high: Float32Array, row: number): GaleaSpan {
  let lo = Infinity;
  let hi = -Infinity;
  const base = row * GALEA_MONITOR_COLUMNS;
  for (let i = base; i < base + GALEA_MONITOR_COLUMNS; i++) {
    const a = low[i];
    const b = high[i];
    // NaN fails both comparisons: a gap moves neither end.
    if (a < lo) lo = a;
    if (b > hi) hi = b;
  }
  return { lo, hi };
}

/** The value at a row's bottom edge and at its top edge. */
export interface GaleaTraceScale {
  readonly min: number;
  readonly max: number;
}

/** A trace row's vertical scale for what it holds (see `GaleaTraceMode`). An
 *  empty row gets the scale of its smallest span. */
export function galeaTraceScale(mode: GaleaTraceMode, minSpan: number, span: GaleaSpan): GaleaTraceScale {
  const empty = !(span.lo <= span.hi);
  if (mode === 'centred') {
    const reach = empty ? 0 : Math.max(Math.abs(span.lo), Math.abs(span.hi));
    const a = niceCeil(Math.max(minSpan, reach));
    return { min: -a, max: a };
  }
  if (mode === 'zero') {
    return { min: 0, max: niceCeil(Math.max(minSpan, empty ? 0 : span.hi)) };
  }
  if (empty) return { min: 0, max: niceCeil(minSpan) };
  // A window on a grid of its own step, so it moves in jumps, not with the signal.
  const step = niceCeil(Math.max(minSpan, span.hi - span.lo));
  const min = Math.floor(span.lo / step) * step;
  return { min, max: span.hi > min + step ? min + 2 * step : min + step };
}

/** An OUTPUT row's scale: 0…1 while every value fits it (the node's "0–1"
 *  range), −1…1 for a signed one, else a window on what the row holds (raw
 *  units). */
export function galeaOutputScale(span: GaleaSpan): GaleaTraceScale {
  if (!(span.lo <= span.hi)) return { min: 0, max: 1 };
  if (span.lo >= 0 && span.hi <= 1) return { min: 0, max: 1 };
  if (span.lo >= -1 && span.hi <= 1) return { min: -1, max: 1 };
  return galeaTraceScale('range', 1, span);
}

/** A number as the window prints it: three significant places at most, a dot
 *  whatever the locale, "–" for what is not a number. */
export function formatGaleaNumber(value: number): string {
  if (!Number.isFinite(value)) return '–';
  const size = Math.abs(value);
  if (size >= 100) return value.toFixed(0);
  if (size >= 10) return value.toFixed(1);
  return value.toFixed(2);
}

/** A scale as the window prints it beside its row. */
export function formatGaleaScale(mode: GaleaTraceMode, scale: GaleaTraceScale, unit: string): string {
  const tail = unit === '' ? '' : ` ${unit}`;
  const trim = (v: number) => String(Number(v.toPrecision(3)));
  if (mode === 'centred') return `±${trim(scale.max)}${tail}`;
  return `${trim(scale.min)}…${trim(scale.max)}${tail}`;
}

/** Tests only: back to the boot state, listeners gone. */
export function resetGaleaMonitorForTest(): void {
  open = false;
  paused = false;
  data = null;
  quality = null;
  broken = true;
  outputsBroken = true;
  listeners.clear();
}
