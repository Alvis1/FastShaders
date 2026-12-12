import { describe, it, expect, beforeEach, afterEach } from 'vitest';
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
import {
  GALEA_MONITOR_COLUMNS,
  GALEA_TRACE_GROUPS,
  GALEA_TRACE_NAMES,
  breakGaleaTraces,
  formatGaleaNumber,
  formatGaleaScale,
  galeaMonitorOpen,
  galeaMonitorPaused,
  galeaOutputScale,
  galeaRowSpan,
  galeaTraceScale,
  getGaleaMonitorData,
  getGaleaQuality,
  ingestGaleaOutputs,
  ingestGaleaQuality,
  ingestGaleaSignals,
  niceCeil,
  resetGaleaMonitorForTest,
  setGaleaMonitorOpen,
  setGaleaMonitorPaused,
  subscribeGaleaMonitor,
} from './galeaMonitor';

/**
 * The Galea signal window's data (utils/galeaMonitor.ts): the rings a frame is
 * written into and the pure scale rules the window draws by. Every number in a
 * frame comes from the desktop bridge, which reads a device — so what is not a
 * finite number in order is a GAP, and a status that is not one of the five
 * codes is unknown.
 */

function signals(range: (trace: number) => [number, number]): DataView {
  const view = new DataView(new ArrayBuffer(8 * GALEA_TRACE_COUNT));
  for (let i = 0; i < GALEA_TRACE_COUNT; i++) {
    const [low, high] = range(i);
    view.setFloat32(8 * i, low, true);
    view.setFloat32(8 * i + 4, high, true);
  }
  return view;
}

function quality(fields: (channel: number) => number[]): DataView {
  const view = new DataView(new ArrayBuffer(4 * GALEA_QUALITY_FIELDS * GALEA_EXG_COUNT));
  for (let k = 0; k < GALEA_EXG_COUNT; k++) {
    fields(k).forEach((v, f) => view.setFloat32(4 * (GALEA_QUALITY_FIELDS * k + f), v, true));
  }
  return view;
}

/** The column `back` frames before the newest of one trace: [low, high]. */
function column(trace: number, back = 0): [number, number] {
  const data = getGaleaMonitorData()!;
  const at = trace * GALEA_MONITOR_COLUMNS + ((data.head + 2 * GALEA_MONITOR_COLUMNS - 1 - back) % GALEA_MONITOR_COLUMNS);
  return [data.low[at], data.high[at]];
}

beforeEach(() => resetGaleaMonitorForTest());
afterEach(() => resetGaleaMonitorForTest());

describe('the traces the window names', () => {
  it('one name per trace of a SIGNALS frame, and every trace in exactly one group', () => {
    expect(GALEA_TRACE_NAMES).toHaveLength(GALEA_TRACE_COUNT);
    expect(new Set(GALEA_TRACE_NAMES).size).toBe(GALEA_TRACE_COUNT);
    const grouped = GALEA_TRACE_GROUPS.flatMap((g) => g.traces);
    expect([...grouped].sort((a, b) => a - b)).toEqual(Array.from({ length: GALEA_TRACE_COUNT }, (_, i) => i));
  });

  it('the EXG channels sit where the packet has them (galea.rs: EMG 0–3 and 6–7, EOG 4–5, EEG 8–17, X 18–23)', () => {
    const group = (id: string) => GALEA_TRACE_GROUPS.find((g) => g.id === id)!.traces;
    expect(group('emg')).toEqual([0, 1, 2, 3, 6, 7]);
    expect(group('eog')).toEqual([4, 5]);
    expect(group('eeg')).toEqual([8, 9, 10, 11, 12, 13, 14, 15, 16, 17]);
    expect(group('extra')).toEqual([18, 19, 20, 21, 22, 23]);
    expect(group('eeg').map((k) => GALEA_TRACE_NAMES[k])).toEqual(['F1', 'F2', 'C3', 'C4', 'P3', 'P4', 'O1', 'O2', 'Cz', 'Pz']);
    expect(group('emg').map((k) => GALEA_TRACE_NAMES[k])).toEqual(['EMG 1', 'EMG 2', 'EMG 3', 'EMG 4', 'EMG 5', 'EMG 6']);
    for (const id of ['pulse', 'eda', 'motion']) expect(group(id)[0]).toBeGreaterThanOrEqual(GALEA_EXG_COUNT);
  });
});

describe('open, closed and paused', () => {
  it('closed, it holds nothing and every frame is dropped', () => {
    expect(galeaMonitorOpen()).toBe(false);
    ingestGaleaSignals(signals(() => [1, 2]), 0);
    ingestGaleaOutputs(new Float32Array(GALEA_OUTPUTS.length).fill(0.5));
    ingestGaleaQuality(quality(() => [0, 0, 0, 0, 0]), 0);
    breakGaleaTraces();
    expect(getGaleaMonitorData()).toBeNull();
    expect(getGaleaQuality()).toBeNull();
  });

  it('opening starts from empty traces; closing lets them go; a repeat notifies nobody', () => {
    let calls = 0;
    const off = subscribeGaleaMonitor(() => calls++);
    setGaleaMonitorOpen(true);
    setGaleaMonitorOpen(true);
    expect(calls).toBe(1);
    const data = getGaleaMonitorData()!;
    expect(data.low).toHaveLength(GALEA_TRACE_COUNT * GALEA_MONITOR_COLUMNS);
    expect(data.outputs).toHaveLength(GALEA_OUTPUTS.length * GALEA_MONITOR_COLUMNS);
    expect([...data.low].every(Number.isNaN)).toBe(true);
    ingestGaleaSignals(signals(() => [1, 2]), 0);
    setGaleaMonitorOpen(false);
    expect(calls).toBe(2);
    expect(getGaleaMonitorData()).toBeNull();
    setGaleaMonitorOpen(true);
    expect([...getGaleaMonitorData()!.low].every(Number.isNaN)).toBe(true);
    off();
    setGaleaMonitorOpen(false);
    expect(calls).toBe(3);
  });

  it('paused, frames are dropped; resuming leaves ONE gap where they would have been', () => {
    setGaleaMonitorOpen(true);
    ingestGaleaSignals(signals(() => [1, 2]), 0);
    setGaleaMonitorPaused(true);
    expect(galeaMonitorPaused()).toBe(true);
    const head = getGaleaMonitorData()!.head;
    ingestGaleaSignals(signals(() => [7, 8]), 0);
    ingestGaleaQuality(quality(() => [0, 0, 0, 0, 0]), 0);
    expect(getGaleaMonitorData()!.head).toBe(head);
    expect(getGaleaQuality()).toBeNull();
    setGaleaMonitorPaused(false);
    expect(column(0)).toEqual([NaN, NaN]);
    expect(column(0, 1)).toEqual([1, 2]);
    ingestGaleaSignals(signals(() => [3, 4]), 0);
    expect(column(0)).toEqual([3, 4]);
    // Pause is the window's: closed, it cannot be set, and a reopen is running.
    setGaleaMonitorOpen(false);
    setGaleaMonitorPaused(true);
    expect(galeaMonitorPaused()).toBe(false);
  });
});

describe('the rings', () => {
  beforeEach(() => setGaleaMonitorOpen(true));

  it('a frame is one column per trace, read at the offset it is given', () => {
    const view = new DataView(new ArrayBuffer(1 + 8 * GALEA_TRACE_COUNT));
    for (let i = 0; i < GALEA_TRACE_COUNT; i++) {
      view.setFloat32(1 + 8 * i, -i - 1, true);
      view.setFloat32(5 + 8 * i, i + 1, true);
    }
    ingestGaleaSignals(view, 1);
    for (const trace of [0, 13, 26]) expect(column(trace)).toEqual([-trace - 1, trace + 1]);
  });

  it('a pair that is not two finite numbers in order is a gap in that trace alone', () => {
    const bad: Record<number, [number, number]> = { 1: [NaN, 1], 2: [0, Infinity], 3: [2, 1], 4: [-Infinity, 0] };
    ingestGaleaSignals(signals((i) => bad[i] ?? [i, i]), 0);
    for (const trace of [1, 2, 3, 4]) expect(column(trace)).toEqual([NaN, NaN]);
    expect(column(0)).toEqual([0, 0]);
    expect(column(5)).toEqual([5, 5]);
  });

  it('holds the last ten seconds: the oldest column is overwritten', () => {
    for (let n = 0; n < GALEA_MONITOR_COLUMNS + 5; n++) ingestGaleaSignals(signals(() => [n, n]), 0);
    const data = getGaleaMonitorData()!;
    expect(data.head).toBe(5);
    expect(column(0)).toEqual([GALEA_MONITOR_COLUMNS + 4, GALEA_MONITOR_COLUMNS + 4]);
    // The oldest column still held is the one the next frame writes.
    expect(data.low[data.head]).toBe(5);
  });

  it('a break is ONE gap column, however often the stream says it stopped', () => {
    ingestGaleaSignals(signals(() => [1, 2]), 0);
    ingestGaleaOutputs(new Float32Array(GALEA_OUTPUTS.length).fill(0.5));
    const data = getGaleaMonitorData()!;
    breakGaleaTraces();
    breakGaleaTraces();
    breakGaleaTraces();
    expect(data.head).toBe(2);
    expect(data.outputHead).toBe(2);
    expect(column(9)).toEqual([NaN, NaN]);
    expect(column(9, 1)).toEqual([1, 2]);
    // And an empty window gets no gap at all: there is no line to end.
    setGaleaMonitorOpen(false);
    setGaleaMonitorOpen(true);
    breakGaleaTraces();
    expect(getGaleaMonitorData()!.head).toBe(0);
  });

  it('the outputs ride their own ring, in table order', () => {
    const values = new Float32Array(GALEA_OUTPUTS.length);
    values.forEach((_, i) => (values[i] = i / 10));
    ingestGaleaOutputs(values);
    const data = getGaleaMonitorData()!;
    expect(data.outputHead).toBe(1);
    expect(data.head).toBe(0);
    expect(data.outputs[GALEA_OUTPUTS.indexOf('alpha') * GALEA_MONITOR_COLUMNS]).toBeCloseTo(0.2, 6);
    expect(data.outputs[21 * GALEA_MONITOR_COLUMNS]).toBeCloseTo(2.1, 6);
  });
});

describe('the channel health', () => {
  beforeEach(() => setGaleaMonitorOpen(true));

  it('decodes each of the five codes, and anything else is unknown', () => {
    const codes = [GALEA_QUALITY_OK, GALEA_QUALITY_MAINS, GALEA_QUALITY_NOISY, GALEA_QUALITY_FLAT, GALEA_QUALITY_RAILED, 5, -1, 0.5, NaN, Infinity];
    ingestGaleaQuality(quality((k) => [codes[k] ?? 0, 0, 0, 0, 0]), 0);
    expect(getGaleaQuality()!.slice(0, codes.length).map((q) => q.status)).toEqual([
      'ok', 'mains', 'noisy', 'flat', 'railed', null, null, null, null, null,
    ]);
  });

  it('numbers that are not numbers read 0, a spread is never negative, and no mains share is null', () => {
    const rows: number[][] = [
      [0, -52000, 30, 8, 0.25],
      [0, NaN, Infinity, -Infinity, NaN],
      [0, 10, -5, -1, -1],
      [0, 10, 5, 1, 7],
    ];
    ingestGaleaQuality(quality((k) => rows[k] ?? [0, 0, 0, 0, 0]), 0);
    const read = getGaleaQuality()!;
    expect(read[0]).toEqual({ status: 'ok', offset: -52000, rawSpread: 30, filteredSpread: 8, mainsShare: 0.25 });
    expect(read[1]).toEqual({ status: 'ok', offset: 0, rawSpread: 0, filteredSpread: 0, mainsShare: null });
    expect(read[2]).toMatchObject({ rawSpread: 0, filteredSpread: 0, mainsShare: null });
    expect(read[3].mainsShare).toBe(1);
  });

  it('a new frame is a new array (the snapshot a subscriber compares), and it notifies', () => {
    let calls = 0;
    subscribeGaleaMonitor(() => calls++);
    ingestGaleaQuality(quality(() => [0, 0, 0, 0, 0]), 0);
    const first = getGaleaQuality();
    expect(getGaleaQuality()).toBe(first);
    ingestGaleaQuality(quality(() => [0, 0, 0, 0, 0]), 0);
    expect(getGaleaQuality()).not.toBe(first);
    expect(calls).toBe(2);
  });
});

describe('the scales a row is drawn at', () => {
  it('niceCeil is the next of 1, 2, 5 × 10ⁿ', () => {
    const cases: [number, number][] = [
      [0.03, 0.05], [0.1, 0.1], [0.3, 0.5], [1, 1], [1.01, 2], [2, 2], [4.9, 5], [5, 5], [5.1, 10], [20, 20], [149, 200], [501, 1000],
    ];
    for (const [value, nice] of cases) expect(niceCeil(value), String(value)).toBeCloseTo(nice, 9);
    for (const junk of [0, -3, NaN, Infinity, -Infinity]) expect(niceCeil(junk), String(junk)).toBe(1);
  });

  it('galeaRowSpan skips gaps, and an empty row has no span', () => {
    const low = new Float32Array(2 * GALEA_MONITOR_COLUMNS).fill(NaN);
    const high = new Float32Array(2 * GALEA_MONITOR_COLUMNS).fill(NaN);
    low[GALEA_MONITOR_COLUMNS + 3] = -4;
    high[GALEA_MONITOR_COLUMNS + 3] = 1;
    low[GALEA_MONITOR_COLUMNS + 9] = 0;
    high[GALEA_MONITOR_COLUMNS + 9] = 6;
    expect(galeaRowSpan(low, high, 1)).toEqual({ lo: -4, hi: 6 });
    const empty = galeaRowSpan(low, high, 0);
    expect(empty.lo <= empty.hi).toBe(false);
  });

  it('a centred row is symmetric about zero and never tighter than its smallest span', () => {
    expect(galeaTraceScale('centred', 20, { lo: -3, hi: 2 })).toEqual({ min: -20, max: 20 });
    expect(galeaTraceScale('centred', 20, { lo: -3, hi: 42 })).toEqual({ min: -50, max: 50 });
    expect(galeaTraceScale('centred', 20, { lo: -180, hi: 42 })).toEqual({ min: -200, max: 200 });
    expect(galeaTraceScale('centred', 20, { lo: Infinity, hi: -Infinity })).toEqual({ min: -20, max: 20 });
  });

  it('a zero-based row starts at zero; a range row is a window on a grid of its own step', () => {
    expect(galeaTraceScale('zero', 20, { lo: 0, hi: 3 })).toEqual({ min: 0, max: 20 });
    expect(galeaTraceScale('zero', 20, { lo: 0, hi: 130 })).toEqual({ min: 0, max: 200 });
    const window = galeaTraceScale('range', 0.1, { lo: 3.21, hi: 3.26 });
    expect(window.min).toBeCloseTo(3.2, 9);
    expect(window.max).toBeCloseTo(3.3, 9);
    // What the row holds is always inside its window.
    for (const span of [{ lo: 3.19, hi: 3.31 }, { lo: -0.4, hi: 0.4 }, { lo: 7, hi: 7 }, { lo: 0.99, hi: 1.01 }]) {
      const scale = galeaTraceScale('range', 0.1, span);
      expect(scale.min, JSON.stringify(span)).toBeLessThanOrEqual(span.lo);
      expect(scale.max, JSON.stringify(span)).toBeGreaterThanOrEqual(span.hi);
      expect(scale.max).toBeGreaterThan(scale.min);
    }
    expect(galeaTraceScale('range', 0.1, { lo: Infinity, hi: -Infinity })).toEqual({ min: 0, max: 0.1 });
  });

  it('an output row is 0…1 while everything fits it, −1…1 when signed, else a window', () => {
    expect(galeaOutputScale({ lo: Infinity, hi: -Infinity })).toEqual({ min: 0, max: 1 });
    expect(galeaOutputScale({ lo: 0, hi: 0.4 })).toEqual({ min: 0, max: 1 });
    expect(galeaOutputScale({ lo: -0.2, hi: 0.4 })).toEqual({ min: -1, max: 1 });
    const raw = galeaOutputScale({ lo: 58, hi: 71 });
    expect(raw.min).toBeLessThanOrEqual(58);
    expect(raw.max).toBeGreaterThanOrEqual(71);
  });

  it('prints numbers with a dot, three places at most, and a dash for what is not one', () => {
    expect(formatGaleaNumber(0.4567)).toBe('0.46');
    expect(formatGaleaNumber(12.345)).toBe('12.3');
    expect(formatGaleaNumber(-123.4)).toBe('-123');
    expect(formatGaleaNumber(NaN)).toBe('–');
    expect(formatGaleaNumber(Infinity)).toBe('–');
    expect(formatGaleaScale('centred', { min: -50, max: 50 }, 'µV')).toBe('±50 µV');
    expect(formatGaleaScale('zero', { min: 0, max: 200 }, '°/s')).toBe('0…200 °/s');
    expect(formatGaleaScale('range', { min: 3.2, max: 3.3000000000000003 }, 'µS')).toBe('3.2…3.3 µS');
    expect(formatGaleaScale('centred', { min: -2, max: 2 }, '')).toBe('±2');
  });
});
