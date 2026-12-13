/**
 * The Galea node's ONE table (a LEAF, no imports): its outputs and their
 * groups, every setting's vocabulary and decoder, and the emitted uniform
 * names. graphToCode's name claim and emission, `resolveEdgeRef`, the
 * evaluator, the card, the settings menu, the preview pump and the Rust bridge
 * (src-tauri/src/galea.rs, held to this file by desktopIpcContract.test.ts) all
 * read it here, so none of them can disagree about a string.
 *
 * The node (registry type `galeaNode`) turns an OpenBCI Galea headset's
 * biosignals into shader uniforms. Reasoning: docs/dev/node-types.md → Galea.
 */

/**
 * Every output, in the FIXED order the desktop bridge sends its values in
 * (`OUTPUTS` in galea.rs). Never reorder: the position is the wire format.
 */
export const GALEA_OUTPUTS = [
  'delta',
  'theta',
  'alpha',
  'beta',
  'gamma',
  'engagement',
  'emg',
  'emg1',
  'emg2',
  'emg3',
  'emg4',
  'emg5',
  'emg6',
  'blink',
  'eog_h',
  'eog_v',
  'eda_level',
  'eda_response',
  'hr',
  'beat',
  'beat_phase',
  'motion',
] as const;

export type GaleaOutput = (typeof GALEA_OUTPUTS)[number];

/** A `Set`, not `includes` on a cast array: a handle comes from a file. */
const OUTPUT_SET: ReadonlySet<string> = new Set(GALEA_OUTPUTS);

export function isGaleaOutput(v: unknown): v is GaleaOutput {
  return typeof v === 'string' && OUTPUT_SET.has(v);
}

/** The English socket label of each output (`portLabel` translates it). */
export const GALEA_OUTPUT_LABELS: Readonly<Record<GaleaOutput, string>> = {
  delta: 'Delta',
  theta: 'Theta',
  alpha: 'Alpha',
  beta: 'Beta',
  gamma: 'Gamma',
  engagement: 'Engagement',
  emg: 'EMG',
  emg1: 'EMG 1',
  emg2: 'EMG 2',
  emg3: 'EMG 3',
  emg4: 'EMG 4',
  emg5: 'EMG 5',
  emg6: 'EMG 6',
  blink: 'Blink',
  eog_h: 'EOG H',
  eog_v: 'EOG V',
  eda_level: 'EDA level',
  eda_response: 'EDA response',
  hr: 'Heart rate',
  beat: 'Beat',
  beat_phase: 'Beat phase',
  motion: 'Motion',
};

export type GaleaGroupId = 'eeg' | 'emg' | 'eog' | 'eda' | 'pulse' | 'motion';

export interface GaleaGroup {
  readonly id: GaleaGroupId;
  /** The row's label in the settings menu. An abbreviation, never translated. */
  readonly label: string;
  readonly outputs: readonly GaleaOutput[];
}

/** The signal groups, in menu order. Together they hold every output once. */
export const GALEA_GROUPS: readonly GaleaGroup[] = [
  { id: 'eeg', label: 'EEG', outputs: ['delta', 'theta', 'alpha', 'beta', 'gamma', 'engagement'] },
  { id: 'emg', label: 'EMG', outputs: ['emg', 'emg1', 'emg2', 'emg3', 'emg4', 'emg5', 'emg6'] },
  { id: 'eog', label: 'EOG', outputs: ['blink', 'eog_h', 'eog_v'] },
  { id: 'eda', label: 'EDA', outputs: ['eda_level', 'eda_response'] },
  { id: 'pulse', label: 'Pulse', outputs: ['hr', 'beat', 'beat_phase'] },
  { id: 'motion', label: 'Motion', outputs: ['motion'] },
];

/** The sockets a fresh node shows (alpha, emg, beat, eda_response). Every other
 *  output is hidden until chosen. Kept in TABLE order, the order every list of
 *  outputs is read, stored and drawn in. */
export const GALEA_DEFAULT_SHOWN: readonly GaleaOutput[] = ['alpha', 'emg', 'eda_response', 'beat'];

// --- Settings vocabularies --------------------------------------------------
// The FIRST entry of each is the default. Both sides decode through these
// lists (galea.rs carries the same arrays) and an unknown value is the default,
// so a file can never hand the bridge a string it has no branch for.

/** Where the values come from. SESSION-only: never on the node. */
export const GALEA_SOURCES = ['galea', 'simulated'] as const;
export type GaleaSource = (typeof GALEA_SOURCES)[number];

/** EEG: 1–40 Hz with blink removal, or the plain 1–40 Hz band. */
export const GALEA_EEG_FILTERS = ['band-blink', 'band'] as const;
export type GaleaEegFilter = (typeof GALEA_EEG_FILTERS)[number];

/** Which scalp sites the band powers average over. */
export const GALEA_EEG_REGIONS = ['all', 'frontal', 'central', 'parietal', 'occipital'] as const;
export type GaleaEegRegion = (typeof GALEA_EEG_REGIONS)[number];

/** EMG: the 20–120 Hz envelope, or on/off by a double threshold. */
export const GALEA_EMG_MODES = ['envelope', 'onoff'] as const;
export type GaleaEmgMode = (typeof GALEA_EMG_MODES)[number];

/** The mains notch. A fact about the ROOM, so a per-machine preference
 *  (utils/galeaPrefs.ts), never document data. */
export const GALEA_MAINS = ['50', '60', 'off'] as const;
export type GaleaMains = (typeof GALEA_MAINS)[number];

/** The final 1€ smoothing preset. */
export const GALEA_SMOOTHINGS = ['off', 'light', 'medium', 'heavy'] as const;
export type GaleaSmoothing = (typeof GALEA_SMOOTHINGS)[number];

/** `unit`: every output 0…1. `raw`: each in its own unit (µV, µS, bpm, °/s). */
export const GALEA_RANGES = ['unit', 'raw'] as const;
export type GaleaRange = (typeof GALEA_RANGES)[number];

/**
 * Decode one stored choice. EXACT string match or the default — never a
 * coercion: a `values` entry is adversarial (`{"toString":1}` throws inside
 * `String()`), and `Number('')`-style leniency is how a junk value turns into
 * a real setting.
 */
export function decodeGaleaChoice<T extends string>(options: readonly T[], raw: unknown): T {
  return typeof raw === 'string' && (options as readonly string[]).includes(raw) ? (raw as T) : options[0];
}

/** The settings a DOCUMENT holds (`node.data.values`): undoable and portable. */
export interface GaleaDocSettings {
  eegFilter: GaleaEegFilter;
  eegRegion: GaleaEegRegion;
  emgMode: GaleaEmgMode;
  smoothing: GaleaSmoothing;
  range: GaleaRange;
  /** The outputs the node has chosen to show (`readGaleaShown`), as a mask.
   *  Changes nothing in the stream: the signal page shows it as its ticks. */
  shown: number;
  /** The sensors the outputs are NOT made from (`readGaleaSensorsOff`), as a
   *  mask over `GALEA_SENSORS`; 0, every sensor used, by default. */
  sensorsOff: number;
  /** Each of `GALEA_BAND_GROUPS`' band (`readGaleaBand`), `[0, 0]` for the
   *  group's own: five pairs, as galea.rs `ConfigArgs::bands` takes them. */
  bands: readonly GaleaBand[];
  /** The compensation rows (`readGaleaCompensation`), `[channel, source,
   *  percent]` each, as galea.rs `ConfigArgs::compensation` takes them; none
   *  by default. */
  compensation: readonly GaleaCompRow[];
}

/** The `values` keys those settings live under, and the shown-outputs key. */
export const GALEA_VALUE_KEYS = {
  outputs: 'outputs',
  eegFilter: 'eegFilter',
  eegRegion: 'eegRegion',
  emgMode: 'emgMode',
  smoothing: 'smoothing',
  range: 'range',
  sensorsOff: 'sensorsOff',
  eegBand: 'eegBand',
  emgBand: 'emgBand',
  eogBand: 'eogBand',
  edaBand: 'edaBand',
  pulseBand: 'pulseBand',
  compensation: 'compensation',
} as const;

type ValueMap = Readonly<Record<string, unknown>> | null | undefined;

/** THE reader of a Galea node's stored settings. An absent key is the default,
 *  which is what a fresh node holds (its `values` start empty). */
export function readGaleaSettings(values: ValueMap): GaleaDocSettings {
  const v = values ?? {};
  return {
    eegFilter: decodeGaleaChoice(GALEA_EEG_FILTERS, v[GALEA_VALUE_KEYS.eegFilter]),
    eegRegion: decodeGaleaChoice(GALEA_EEG_REGIONS, v[GALEA_VALUE_KEYS.eegRegion]),
    emgMode: decodeGaleaChoice(GALEA_EMG_MODES, v[GALEA_VALUE_KEYS.emgMode]),
    smoothing: decodeGaleaChoice(GALEA_SMOOTHINGS, v[GALEA_VALUE_KEYS.smoothing]),
    range: decodeGaleaChoice(GALEA_RANGES, v[GALEA_VALUE_KEYS.range]),
    shown: galeaOutputMask(readGaleaShown(values)),
    sensorsOff: readGaleaSensorsOff(values),
    bands: GALEA_BAND_GROUPS.map((group) => readGaleaBand(values, group)),
    compensation: readGaleaCompensation(values),
  };
}

/** What the desktop bridge is handed: the document's settings, this machine's
 *  mains choice, and the outputs that carry a wire. The choices are strings
 *  from a vocabulary above; the two masks are whole numbers under
 *  `GALEA_OUTPUT_MASK`, which Rust masks again. */
export interface GaleaConfig extends GaleaDocSettings {
  mains: GaleaMains;
  /** The outputs that carry a wire, as a mask: the page shows their ticks
   *  locked on, since it can remove no wire. */
  wired: number;
}

/**
 * A document's settings as ONE value-comparable string — the preview's narrow
 * selector compares it by value — and `readGaleaDocKey`, which reads one back.
 * Every part is a vocabulary string or a mask this file wrote, so the round
 * trip is exact.
 */
export function galeaDocKey(d: GaleaDocSettings): string {
  return [
    d.eegFilter,
    d.eegRegion,
    d.emgMode,
    d.smoothing,
    d.range,
    d.shown,
    d.sensorsOff,
    bandsText(d.bands),
    encodeGaleaCompensation(d.compensation),
  ].join('|');
}

export function readGaleaDocKey(key: string): GaleaDocSettings {
  const [eegFilter, eegRegion, emgMode, smoothing, range, shown, sensorsOff, bands, compensation] = key.split('|');
  return {
    ...readGaleaSettings({ eegFilter, eegRegion, emgMode, smoothing, range, compensation }),
    shown: decodeMaskText(shown, GALEA_OUTPUT_MASK),
    sensorsOff: decodeMaskText(sensorsOff, GALEA_SENSOR_MASK),
    bands: decodeBandsText(bands),
  };
}

/** A cheap value-comparable key of a config, for effect deps and no-op bails:
 *  the six settings in `GALEA_SETTING_FIELDS` order, the three masks, the
 *  bands, then the compensation. */
export function galeaConfigKey(c: GaleaConfig): string {
  return [
    c.eegFilter,
    c.eegRegion,
    c.emgMode,
    c.mains,
    c.smoothing,
    c.range,
    c.shown,
    c.wired,
    c.sensorsOff,
    bandsText(c.bands),
    encodeGaleaCompensation(c.compensation),
  ].join('|');
}

// --- Output masks -------------------------------------------------------------
// A set of outputs crosses to Rust and the signal page as ONE whole number:
// bit i is `GALEA_OUTPUTS[i]`.

const OUTPUT_INDEX: ReadonlyMap<string, number> = new Map(GALEA_OUTPUTS.map((o, i) => [o, i]));

/** Every output's bit: 22 bits, well inside a 32-bit integer. */
export const GALEA_OUTPUT_MASK = (1 << GALEA_OUTPUTS.length) - 1;

/** The mask of a list of outputs. Anything that is not an output adds nothing. */
export function galeaOutputMask(outputs: Iterable<string>): number {
  let mask = 0;
  for (const o of outputs) {
    const i = OUTPUT_INDEX.get(o);
    if (i !== undefined) mask |= 1 << i;
  }
  return mask;
}

/** The outputs of a mask, in table order. Bits past the last output are ignored. */
export function galeaOutputsOfMask(mask: number): GaleaOutput[] {
  return GALEA_OUTPUTS.filter((_, i) => (mask & (1 << i)) !== 0);
}

/** A mask written as decimal text (a key this file made), or 0. */
function decodeMaskText(text: unknown, mask: number): number {
  return typeof text === 'string' && /^\d{1,10}$/.test(text) ? Number(text) & mask : 0;
}

/**
 * The outputs of node `nodeId` that carry a wire, as a mask. Read off the
 * DRAWN wires, as the card and the menu read them (`source` is the node). A
 * plain loop, no allocation: the preview's selector runs it on every store
 * change while the graph holds a Galea node.
 */
export function galeaWiredMask(
  edges: readonly { source: string; sourceHandle?: string | null }[],
  nodeId: string,
): number {
  let mask = 0;
  for (const e of edges) {
    if (e.source !== nodeId || typeof e.sourceHandle !== 'string') continue;
    const i = OUTPUT_INDEX.get(e.sourceHandle);
    if (i !== undefined) mask |= 1 << i;
  }
  return mask;
}

// --- Sensors -----------------------------------------------------------------
// The headset's sensors, in the order the signal page's traces come in
// (galea.rs `TRACE_COUNT`): the 24 electrode channels as a packet carries
// them, then the pulse wave, the skin conductance and the gyroscope. A set of
// sensors crosses to Rust and the page as ONE whole number: bit i is
// `GALEA_SENSORS[i]`. Never reorder: the position is the wire format.

export const GALEA_SENSORS = [
  'emg1',
  'emg2',
  'emg3',
  'emg4',
  'eog_h',
  'eog_v',
  'emg5',
  'emg6',
  'f1',
  'f2',
  'c3',
  'c4',
  'p3',
  'p4',
  'o1',
  'o2',
  'cz',
  'pz',
  'x1',
  'x2',
  'x3',
  'x4',
  'x5',
  'x6',
  'ppg',
  'eda',
  'gyro',
] as const;
export type GaleaSensor = (typeof GALEA_SENSORS)[number];

const SENSOR_INDEX: ReadonlyMap<string, number> = new Map(GALEA_SENSORS.map((s, i) => [s, i]));
/** X1–X6 feed no output, so they cannot be switched off either. */
const EXTRA_SENSORS: ReadonlySet<string> = new Set(['x1', 'x2', 'x3', 'x4', 'x5', 'x6']);

/** Every sensor an output is made from: all but X1–X6. galea.rs `SENSOR_MASK`. */
export const GALEA_SENSOR_MASK = GALEA_SENSORS.reduce((mask, s, i) => (EXTRA_SENSORS.has(s) ? mask : mask | (1 << i)), 0);

/** The stored form of a set of sensors switched off: their ids in table order,
 *  only the ones an output is made from. '' for none. */
export function encodeGaleaSensorsOff(mask: number): string {
  return GALEA_SENSORS.filter((_, i) => (mask & GALEA_SENSOR_MASK & (1 << i)) !== 0).join(',');
}

/** Longer than every sensor off at once is no value this file wrote. */
const SENSORS_OFF_MAX_CHARS = encodeGaleaSensorsOff(GALEA_SENSOR_MASK).length;

/**
 * The sensors a node's outputs are NOT made from, as a mask. Saved WITH THE
 * SHADER (owner, 2026-12-13, "B shader"), so a value a FILE holds: ONE string
 * of sensor ids (`f1,c3`). Read strictly, and junk switches nothing off: an
 * absent key, a non-string, an empty or over-long string, or any id that is
 * not a sensor an output is made from, or that comes twice, reads as 0 —
 * every sensor used. Never a coercion.
 */
export function readGaleaSensorsOff(values: ValueMap): number {
  const raw = values?.[GALEA_VALUE_KEYS.sensorsOff];
  if (typeof raw !== 'string' || raw === '' || raw.length > SENSORS_OFF_MAX_CHARS) return 0;
  let mask = 0;
  for (const id of raw.split(',')) {
    const i = SENSOR_INDEX.get(id);
    if (i === undefined || (GALEA_SENSOR_MASK & (1 << i)) === 0 || (mask & (1 << i)) !== 0) return 0;
    mask |= 1 << i;
  }
  return mask;
}

/**
 * A node's `values` with the sensors switched off set from the signal page's
 * sensor ticks (`off`, a mask), or null when that changes nothing (no write,
 * so no undo entry). None off is the key deleted, as a fresh node holds it.
 */
export function galeaValuesWithSensors(
  values: Record<string, string | number>,
  off: number,
): Record<string, string | number> | null {
  if (!Number.isInteger(off)) return null;
  const next = off & GALEA_SENSOR_MASK;
  if (next === readGaleaSensorsOff(values)) return null;
  return withGaleaChoice(values, GALEA_VALUE_KEYS.sensorsOff, encodeGaleaSensorsOff(next), '');
}

// --- Bands ---------------------------------------------------------------------
// Since 2026-12-13 (the owner's "C yes") the signal page may give five of the
// groups a frequency band of their own choosing, saved with the shader. A band
// is its two edges in TENTHS of a hertz — whole numbers, so the two sides can
// never round one apart — and crosses to Rust and the page as such
// (galea.rs `BAND_GROUPS`, `BAND_PRESETS`, `BAND_TOPS`, `valid_band`).

/** The groups with a band, in the order a band request and the CONFIG frame
 *  name them. Head motion has no filter; X1–X6 feed no output. */
export const GALEA_BAND_GROUPS = ['eeg', 'emg', 'eog', 'eda', 'pulse'] as const satisfies readonly GaleaGroupId[];
export type GaleaBandGroup = (typeof GALEA_BAND_GROUPS)[number];

/** A band: its lower and its upper edge in tenths of a hertz; a lower edge of 0
 *  is no high-pass. `[0, 0]` is the group's own band. */
export type GaleaBand = readonly [low: number, high: number];

/** A group's own band, as a stored or requested value. */
export const GALEA_OWN_BAND: GaleaBand = [0, 0];

/** Each group's own band, in tenths: what the stream ran before bands could be
 *  chosen. galea.rs `BAND_PRESETS`. */
export const GALEA_BAND_PRESETS: Readonly<Record<GaleaBandGroup, GaleaBand>> = {
  eeg: [10, 400],
  emg: [200, 1200],
  eog: [0, 100],
  eda: [0, 30],
  pulse: [5, 40],
};

/** Each group's highest upper edge, in tenths: a little below half the rate its
 *  samples come at (250 a second; EDA and the pulse 50). galea.rs `BAND_TOPS`. */
export const GALEA_BAND_TOPS: Readonly<Record<GaleaBandGroup, number>> = {
  eeg: 1200,
  emg: 1200,
  eog: 1200,
  eda: 200,
  pulse: 200,
};

/** A band is at least 1 Hz wide. galea.rs `BAND_MIN_WIDTH`. */
export const GALEA_BAND_MIN_WIDTH = 10;

/** The `values` key of each group's band. */
export const GALEA_BAND_KEYS: Readonly<Record<GaleaBandGroup, string>> = {
  eeg: GALEA_VALUE_KEYS.eegBand,
  emg: GALEA_VALUE_KEYS.emgBand,
  eog: GALEA_VALUE_KEYS.eogBand,
  eda: GALEA_VALUE_KEYS.edaBand,
  pulse: GALEA_VALUE_KEYS.pulseBand,
};

const BAND_GROUP_SET: ReadonlySet<string> = new Set(GALEA_BAND_GROUPS);

/** Whether `[low, high]` (tenths) is a band `group` may run under: whole
 *  numbers inside its range, at least 1 Hz wide. galea.rs `valid_band`. */
export function isGaleaBand(group: GaleaBandGroup, low: unknown, high: unknown): boolean {
  return (
    BAND_GROUP_SET.has(group) &&
    typeof low === 'number' &&
    typeof high === 'number' &&
    Number.isInteger(low) &&
    Number.isInteger(high) &&
    low >= 0 &&
    high <= GALEA_BAND_TOPS[group] &&
    low + GALEA_BAND_MIN_WIDTH <= high
  );
}

/** Tenths of a hertz as the node and the page write them: `5` is `0.5`, `400`
 *  is `40` — never a trailing `.0`, never a leading zero. */
export function galeaHzText(tenths: number): string {
  const whole = Math.floor(tenths / 10);
  const tenth = tenths % 10;
  return tenth === 0 ? String(whole) : `${whole}.${tenth}`;
}

const HZ_TEXT = /^(0|[1-9]\d{0,3})(?:\.([1-9]))?$/;

/** `galeaHzText` read back, or null for anything it would not have written. */
function readHzText(text: string): number | null {
  const match = HZ_TEXT.exec(text);
  return match ? Number(match[1]) * 10 + (match[2] ? Number(match[2]) : 0) : null;
}

/** A band as the node stores it: `2-30`, `0.5-4`, `0-8`. */
export function encodeGaleaBand([low, high]: GaleaBand): string {
  return `${galeaHzText(low)}-${galeaHzText(high)}`;
}

/** The longest stored band: `120-120` at most is seven characters; a stored
 *  value past this is junk before it is split. */
const BAND_MAX_CHARS = 13;

/**
 * Group `group`'s band as node `values` hold it, read STRICTLY: exactly the text
 * `encodeGaleaBand` writes, of a band the group may run under. Anything else —
 * absent, a number, a stray space, `1.50-40`, a band past the top, the group's
 * own band spelt out — is `[0, 0]`, the group's own: a `values` entry is
 * adversarial, and a half-read band would filter with numbers the file never
 * named.
 */
export function readGaleaBand(values: ValueMap, group: GaleaBandGroup): GaleaBand {
  if (!BAND_GROUP_SET.has(group)) return GALEA_OWN_BAND;
  const raw = values?.[GALEA_BAND_KEYS[group]];
  if (typeof raw !== 'string' || raw.length > BAND_MAX_CHARS) return GALEA_OWN_BAND;
  const parts = raw.split('-');
  if (parts.length !== 2) return GALEA_OWN_BAND;
  const low = readHzText(parts[0]);
  const high = readHzText(parts[1]);
  if (low === null || high === null || !isGaleaBand(group, low, high)) return GALEA_OWN_BAND;
  const own = GALEA_BAND_PRESETS[group];
  return low === own[0] && high === own[1] ? GALEA_OWN_BAND : [low, high];
}

/** Group `group`'s band in force: its own when `bands` holds `[0, 0]`. */
export function galeaBandInForce(bands: readonly GaleaBand[], group: GaleaBandGroup): GaleaBand {
  const band = bands[GALEA_BAND_GROUPS.indexOf(group)];
  return !band || (band[0] === 0 && band[1] === 0) ? GALEA_BAND_PRESETS[group] : band;
}

/** A band's edges in words, as the menu and the page print them: `2–30 Hz`. */
export function galeaBandRange([low, high]: GaleaBand): string {
  return `${galeaHzText(low)}–${galeaHzText(high)} Hz`;
}

/**
 * A node's `values` with group `group`'s band set — `[0, 0]` or the group's own
 * band spelt out is the key DELETED, as a fresh node holds it — or null when
 * that changes nothing or the band is not one the group may run under.
 */
export function galeaValuesWithBand(
  values: Record<string, string | number>,
  group: GaleaBandGroup,
  [low, high]: GaleaBand,
): Record<string, string | number> | null {
  if (!BAND_GROUP_SET.has(group)) return null;
  const own = GALEA_BAND_PRESETS[group];
  const toOwn = (low === 0 && high === 0) || (low === own[0] && high === own[1]);
  if (!toOwn && !isGaleaBand(group, low, high)) return null;
  const current = readGaleaBand(values, group);
  const asked: GaleaBand = toOwn ? GALEA_OWN_BAND : [low, high];
  if (asked[0] === current[0] && asked[1] === current[1]) return null;
  const next: Record<string, string | number> = { ...values };
  if (toOwn) delete next[GALEA_BAND_KEYS[group]];
  else next[GALEA_BAND_KEYS[group]] = encodeGaleaBand(asked);
  return next;
}

/** The bands as one key part (`0-0,20-300,…`, whole tenths), and back. */
function bandsText(bands: readonly GaleaBand[]): string {
  return bands.map(([low, high]) => `${low}-${high}`).join(',');
}

function decodeBandsText(text: unknown): GaleaBand[] {
  const parts = typeof text === 'string' ? text.split(',') : [];
  return GALEA_BAND_GROUPS.map((group, i) => {
    const match = /^(\d{1,5})-(\d{1,5})$/.exec(parts[i] ?? '');
    if (!match) return GALEA_OWN_BAND;
    const low = Number(match[1]);
    const high = Number(match[2]);
    return isGaleaBand(group, low, high) ? [low, high] : GALEA_OWN_BAND;
  });
}

// --- Compensation ----------------------------------------------------------------
// Since 2026-12-13 (the owner's "C yes") the signal page may mix a share of
// other signals into an electrode channel before anything filters it, to take
// out what leaks into it: x'[k] = x[k] + Σ percent/100 · x[source], every
// sample, always from the packet's own values (galea.rs `Config::mix`). Saved
// with the shader. A row is three whole numbers: the channel it changes (a
// place in `GALEA_SENSORS`, one of `GALEA_COMP_TARGET_MASK`'s), its source (a
// place in `GALEA_COMP_SOURCES`) and its weight in whole percent.

/** The channels compensation may change: the 18 electrode channels an output
 *  is made from (X1–X6 feed none). galea.rs `COMP_TARGET_MASK`. */
export const GALEA_COMP_TARGET_MASK = GALEA_SENSOR_MASK & (2 ** 24 - 1);

/** What a row may mix in: the 24 electrode channels as the packet carries them
 *  (X1–X6 too: an extra electrode may be a reference), then `avg`, the mean of
 *  the EEG channels the outputs are made from. Never reorder: the position is
 *  the wire format. galea.rs `COMP_SOURCE_COUNT`. */
export const GALEA_COMP_SOURCES = [...GALEA_SENSORS.slice(0, 24), 'avg'] as const;
export type GaleaCompSource = (typeof GALEA_COMP_SOURCES)[number];
/** The place of `avg` among the sources. galea.rs `COMP_AVG`. */
export const GALEA_COMP_AVG = 24;
/** The rows one channel may have. galea.rs `COMP_MAX_ROWS`. */
export const GALEA_COMP_MAX_ROWS = 4;
/** The largest weight, in percent either way. galea.rs `COMP_MAX_PERCENT`. */
export const GALEA_COMP_MAX_PERCENT = 200;

/** One row: `[channel, source, percent]`, as galea.rs `ConfigArgs::compensation`
 *  takes it. */
export type GaleaCompRow = readonly [channel: number, source: number, percent: number];
/** One row of a request, for every channel it names: `[source, percent]`. */
export type GaleaCompTerm = readonly [source: number, percent: number];

const COMP_SOURCE_INDEX: ReadonlyMap<string, number> = new Map(GALEA_COMP_SOURCES.map((s, i) => [s, i]));

/** Whether `p` is a weight a row may have: a whole percent, not 0, at most
 *  `GALEA_COMP_MAX_PERCENT` either way. galea.rs `valid_percent`. */
export function isGaleaCompPercent(p: unknown): p is number {
  return typeof p === 'number' && Number.isInteger(p) && p !== 0 && Math.abs(p) <= GALEA_COMP_MAX_PERCENT;
}

/** Whether channel `k` is one compensation may change. */
export function isGaleaCompChannel(k: unknown): k is number {
  return typeof k === 'number' && Number.isInteger(k) && k >= 0 && k < 24 && (GALEA_COMP_TARGET_MASK & (1 << k)) !== 0;
}

/**
 * Whether `rows` is a compensation exactly as galea.rs `decode_comp` keeps
 * one: each row a channel compensation may change, a source other than that
 * channel, a weight `isGaleaCompPercent` takes; rising by channel, then by
 * source (so no pair twice); at most `GALEA_COMP_MAX_ROWS` a channel.
 */
export function isGaleaCompensation(rows: readonly GaleaCompRow[]): boolean {
  let lastChannel = -1;
  let lastSource = -1;
  let filled = 0;
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 3) return false;
    const [channel, source, percent] = row;
    if (!isGaleaCompChannel(channel) || !isGaleaCompPercent(percent)) return false;
    if (typeof source !== 'number' || !Number.isInteger(source) || source < 0 || source >= GALEA_COMP_SOURCES.length) {
      return false;
    }
    if (source === channel) return false;
    if (channel < lastChannel || (channel === lastChannel && source <= lastSource)) return false;
    filled = channel === lastChannel ? filled + 1 : 1;
    if (filled > GALEA_COMP_MAX_ROWS) return false;
    lastChannel = channel;
    lastSource = source;
  }
  return true;
}

/** A compensation as the node stores it: `f1:eog_v:-32,f1:c3:10,f2:avg:-100`,
 *  rows in the order `isGaleaCompensation` holds them to. '' for none. */
export function encodeGaleaCompensation(rows: readonly GaleaCompRow[]): string {
  return rows.map(([k, s, p]) => `${GALEA_SENSORS[k]}:${GALEA_COMP_SOURCES[s]}:${p}`).join(',');
}

/** The longest row is `eog_h:eog_v:-200` and a comma, 17 characters; a stored
 *  value past every channel's every row is junk before it is split. */
const COMP_MAX_CHARS = 18 * GALEA_COMP_MAX_ROWS * 17;
const COMP_PERCENT_TEXT = /^-?[1-9]\d{0,2}$/;

/**
 * A node's compensation as its `values` hold it, read STRICTLY: exactly the text
 * `encodeGaleaCompensation` writes, of rows `isGaleaCompensation` takes.
 * Anything else — absent, a number, a stray space, `+10`, `010`, a row out of
 * order or twice, a weight of 0 or past 200, a fifth row on a channel, X1 as a
 * channel — is NO compensation at all, never part of one: a `values` entry is
 * adversarial, and a half-read table would mix with weights nobody chose.
 */
export function readGaleaCompensation(values: ValueMap): GaleaCompRow[] {
  const raw = values?.[GALEA_VALUE_KEYS.compensation];
  if (typeof raw !== 'string' || raw === '' || raw.length > COMP_MAX_CHARS) return [];
  const rows: GaleaCompRow[] = [];
  for (const text of raw.split(',')) {
    const parts = text.split(':');
    if (parts.length !== 3 || !COMP_PERCENT_TEXT.test(parts[2])) return [];
    const channel = SENSOR_INDEX.get(parts[0]);
    const source = COMP_SOURCE_INDEX.get(parts[1]);
    if (channel === undefined || source === undefined) return [];
    rows.push([channel, source, Number(parts[2])]);
  }
  return isGaleaCompensation(rows) ? rows : [];
}

/** Whether `terms` is a request's rows: at most `GALEA_COMP_MAX_ROWS`, sources
 *  in rising order (so none twice), each weight `isGaleaCompPercent`'s. */
function isGaleaCompTerms(terms: readonly GaleaCompTerm[]): boolean {
  if (!Array.isArray(terms) || terms.length > GALEA_COMP_MAX_ROWS) return false;
  let last = -1;
  for (const term of terms) {
    if (!Array.isArray(term) || term.length !== 2) return false;
    const [source, percent] = term;
    if (typeof source !== 'number' || !Number.isInteger(source) || source <= last) return false;
    if (source >= GALEA_COMP_SOURCES.length || !isGaleaCompPercent(percent)) return false;
    last = source;
  }
  return true;
}

/**
 * `rows` with every channel of `channels` (a mask) given exactly `terms` — but
 * a term whose source is that channel itself — and the others kept: what a
 * compensation request asks for. No terms clears those channels. Null when
 * the mask or the terms are not a request's (a bit past
 * `GALEA_COMP_TARGET_MASK` included).
 */
export function galeaCompensationWith(
  rows: readonly GaleaCompRow[],
  channels: number,
  terms: readonly GaleaCompTerm[],
): GaleaCompRow[] | null {
  if (!Number.isInteger(channels) || channels === 0 || (channels & ~GALEA_COMP_TARGET_MASK) !== 0) return null;
  if (!isGaleaCompTerms(terms)) return null;
  const next: GaleaCompRow[] = [];
  for (let k = 0; k < 24; k++) {
    if ((channels & (1 << k)) !== 0) {
      for (const [source, percent] of terms) if (source !== k) next.push([k, source, percent]);
    } else {
      for (const row of rows) if (row[0] === k) next.push(row);
    }
  }
  return next;
}

/**
 * A node's `values` with the compensation of the channels in `channels` set
 * to `terms` (`galeaCompensationWith`), or null when that changes nothing (no
 * write, so no undo entry) or it is no request. None at all is the key
 * deleted, as a fresh node holds it.
 */
export function galeaValuesWithCompensation(
  values: Record<string, string | number>,
  channels: number,
  terms: readonly GaleaCompTerm[],
): Record<string, string | number> | null {
  const current = readGaleaCompensation(values);
  const next = galeaCompensationWith(current, channels, terms);
  if (next === null) return null;
  const text = encodeGaleaCompensation(next);
  if (text === encodeGaleaCompensation(current)) return null;
  return withGaleaChoice(values, GALEA_VALUE_KEYS.compensation, text, '');
}

// --- What the signal page may ask for ---------------------------------------
// The signal page (src-tauri/src/galea_view.rs: a page in the web browser,
// served on this computer only) shows these six settings and may ask for a
// change of one: two small numbers — a place in this list and a place in that
// setting's vocabulary. Since 2026-12-13 (the owner's "C yes") it may also ask
// for the node's sockets to be shown or hidden, which sensors the outputs are
// made from, and a group's frequency band (`decodeGaleaAsk`). Every request is
// a few whole numbers of a fixed length, so the page can name nothing else: no
// source, no address, no wire, no start.

/**
 * The settings the page shows, in the FIXED order galea.rs sends and takes
 * them in (`SETTING_SIZES`, the CONFIG frame, `Config::indices`). Never
 * reorder: the position is the wire format.
 */
export const GALEA_SETTING_FIELDS = ['eegFilter', 'eegRegion', 'emgMode', 'mains', 'smoothing', 'range'] as const;
export type GaleaSettingField = (typeof GALEA_SETTING_FIELDS)[number];
/** The five of them a DOCUMENT holds; `mains` is this machine's preference. */
export type GaleaDocField = Exclude<GaleaSettingField, 'mains'>;

/** Each setting's vocabulary: the list its index is read against. */
export const GALEA_SETTING_OPTIONS: Readonly<Record<GaleaSettingField, readonly string[]>> = {
  eegFilter: GALEA_EEG_FILTERS,
  eegRegion: GALEA_EEG_REGIONS,
  emgMode: GALEA_EMG_MODES,
  mains: GALEA_MAINS,
  smoothing: GALEA_SMOOTHINGS,
  range: GALEA_RANGES,
};

/**
 * Decode one request: the setting and the option it names, or null when either
 * number is not a whole one inside its list. Never a coercion and never a
 * default — a request that names nothing changes nothing.
 */
export function decodeGaleaSetting(
  field: unknown,
  value: unknown,
): { field: GaleaSettingField; value: string } | null {
  if (typeof field !== 'number' || !Number.isInteger(field) || field < 0 || field >= GALEA_SETTING_FIELDS.length) {
    return null;
  }
  const name = GALEA_SETTING_FIELDS[field];
  const options = GALEA_SETTING_OPTIONS[name];
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value >= options.length) return null;
  return { field: name, value: options[value] };
}

/**
 * The first byte of a request that is not one of the six settings (whose first
 * byte is the setting's place, below 6): show exactly these sockets. Three
 * bytes follow, the output mask little-end first. galea.rs `ASK_SOCKETS`.
 */
export const GALEA_ASK_SOCKETS = 16;
/**
 * The first byte of a request for the sensors the outputs are made from: four
 * bytes follow, the mask of the sensors switched OFF (bit i is
 * `GALEA_SENSORS[i]`), little-end first. galea.rs `ASK_SENSORS`.
 */
export const GALEA_ASK_SENSORS = 17;
/**
 * The first byte of a request for one group's band: the group's place in
 * `GALEA_BAND_GROUPS`, then the lower and the upper edge in tenths of a hertz,
 * two bytes each, little-end first; `0, 0` is the group's own band again.
 * galea.rs `ASK_BAND`.
 */
export const GALEA_ASK_BAND = 18;
/**
 * The first byte of a request for compensation: the channels it is for (a mask
 * over `GALEA_SENSORS`, four bytes little-end first, only
 * `GALEA_COMP_TARGET_MASK`'s), how many rows follow (at most
 * `GALEA_COMP_MAX_ROWS`), then each row: its source's place in
 * `GALEA_COMP_SOURCES` and its weight in whole percent, two bytes little-end
 * first, signed. Sources rising; no rows clears those channels. galea.rs
 * `ASK_COMP`.
 */
export const GALEA_ASK_COMP = 19;
/** The longest request the page may make, in bytes: a compensation of four
 *  rows. galea.rs `MAX_ASK_BYTES`. */
export const GALEA_ASK_MAX_BYTES = 6 + 3 * GALEA_COMP_MAX_ROWS;

/** One request of the signal page, read. */
export type GaleaAsk =
  | { readonly kind: 'setting'; readonly field: GaleaSettingField; readonly value: string }
  | { readonly kind: 'sockets'; readonly shown: number }
  | { readonly kind: 'sensors'; readonly off: number }
  | { readonly kind: 'band'; readonly group: GaleaBandGroup; readonly band: GaleaBand }
  | { readonly kind: 'compensation'; readonly channels: number; readonly terms: readonly GaleaCompTerm[] };

/** A request that edits the NODE: every one but mains, this machine's own. */
export type GaleaNodeAsk =
  | { readonly kind: 'setting'; readonly field: GaleaDocField; readonly value: string }
  | { readonly kind: 'sockets'; readonly shown: number }
  | { readonly kind: 'sensors'; readonly off: number }
  | { readonly kind: 'band'; readonly group: GaleaBandGroup; readonly band: GaleaBand }
  | { readonly kind: 'compensation'; readonly channels: number; readonly terms: readonly GaleaCompTerm[] };

/**
 * Read one request's bytes (the SETTING frame after its tag), exactly as Rust's
 * `valid_ask` does — both are run over src-tauri/tests/galea-asks.json — or
 * null. Rust has already refused anything else; this is the second check,
 * made where the request meets the graph. Never a coercion and never a
 * default: a request that names nothing changes nothing.
 */
export function decodeGaleaAsk(bytes: ArrayLike<number>): GaleaAsk | null {
  const n = bytes.length;
  if (n < 2 || n > GALEA_ASK_MAX_BYTES) return null;
  for (let i = 0; i < n; i++) {
    const b = bytes[i];
    if (typeof b !== 'number' || !Number.isInteger(b) || b < 0 || b > 255) return null;
  }
  if (n === 2) {
    const setting = decodeGaleaSetting(bytes[0], bytes[1]);
    return setting && { kind: 'setting', ...setting };
  }
  if (n === 4 && bytes[0] === GALEA_ASK_SOCKETS) {
    const mask = bytes[1] | (bytes[2] << 8) | (bytes[3] << 16);
    return mask <= GALEA_OUTPUT_MASK ? { kind: 'sockets', shown: mask } : null;
  }
  if (n === 5 && bytes[0] === GALEA_ASK_SENSORS) {
    // The fourth byte shifted by 24 can set the sign bit: what matters is that
    // no bit lies outside the sensors an output is made from.
    const mask = bytes[1] | (bytes[2] << 8) | (bytes[3] << 16) | (bytes[4] << 24);
    return (mask & ~GALEA_SENSOR_MASK) === 0 ? { kind: 'sensors', off: mask } : null;
  }
  if (n === 6 && bytes[0] === GALEA_ASK_BAND) {
    if (bytes[1] >= GALEA_BAND_GROUPS.length) return null;
    const group = GALEA_BAND_GROUPS[bytes[1]];
    const low = bytes[2] | (bytes[3] << 8);
    const high = bytes[4] | (bytes[5] << 8);
    const own = low === 0 && high === 0;
    return own || isGaleaBand(group, low, high) ? { kind: 'band', group, band: [low, high] } : null;
  }
  if (n >= 6 && bytes[0] === GALEA_ASK_COMP) {
    // As for the sensors: the top byte can set the sign bit.
    const channels = bytes[1] | (bytes[2] << 8) | (bytes[3] << 16) | (bytes[4] << 24);
    if (channels === 0 || (channels & ~GALEA_COMP_TARGET_MASK) !== 0) return null;
    if (bytes[5] > GALEA_COMP_MAX_ROWS || n !== 6 + 3 * bytes[5]) return null;
    const terms: GaleaCompTerm[] = [];
    for (let at = 6; at < n; at += 3) {
      const word = bytes[at + 1] | (bytes[at + 2] << 8);
      terms.push([bytes[at], word >= 0x8000 ? word - 0x10000 : word]);
    }
    return isGaleaCompTerms(terms) ? { kind: 'compensation', channels, terms } : null;
  }
  return null;
}

/**
 * `values` with one choice written: the default is the key DELETED, so a node
 * set back to its defaults is the node that was never touched. A fresh object;
 * the input is never mutated.
 */
export function withGaleaChoice<V extends Record<string, string | number>>(
  values: V,
  key: string,
  value: string,
  defaultValue: string,
): Record<string, string | number> {
  const next: Record<string, string | number> = { ...values };
  if (value === defaultValue) delete next[key];
  else next[key] = value;
  return next;
}

/** A `Set`, so a name such as `constructor` is not a field. */
const DOC_FIELDS: ReadonlySet<string> = new Set(GALEA_SETTING_FIELDS.filter((name) => name !== 'mains'));

/**
 * A node's `values` with one DOCUMENT setting set to a listed option, as the
 * settings menu writes it — or null when the node already holds that choice
 * (nothing to write, so no undo entry) or the option is not in the list.
 */
export function galeaValuesWithSetting(
  values: Record<string, string | number>,
  field: GaleaDocField,
  value: string,
): Record<string, string | number> | null {
  // Rechecked at run time: the type is a promise only the compiler heard.
  if (!DOC_FIELDS.has(field)) return null;
  const options = GALEA_SETTING_OPTIONS[field];
  if (typeof value !== 'string' || !options.includes(value)) return null;
  if (decodeGaleaChoice(options, values[GALEA_VALUE_KEYS[field]]) === value) return null;
  return withGaleaChoice(values, GALEA_VALUE_KEYS[field], value, options[0]);
}

/**
 * The outputs a node has CHOSEN to show, in table order. Stored as ONE string
 * (`alpha,emg,beat,eda_response`) because a `values` entry is a string or a
 * number. An ABSENT key — every fresh node — is the default four; an empty
 * string is "none chosen"; any other type is junk and reads as the default.
 * Unknown ids are dropped and duplicates collapse.
 */
export function readGaleaShown(values: ValueMap): GaleaOutput[] {
  const raw = values?.[GALEA_VALUE_KEYS.outputs];
  if (typeof raw !== 'string') return [...GALEA_DEFAULT_SHOWN];
  const chosen = new Set(raw.split(','));
  return GALEA_OUTPUTS.filter((o) => chosen.has(o));
}

/** The stored form of a shown-outputs choice: table order, known ids only. */
export function encodeGaleaShown(shown: Iterable<string>): string {
  const chosen = new Set(shown);
  return GALEA_OUTPUTS.filter((o) => chosen.has(o)).join(',');
}

/**
 * The sockets a card DRAWS: the chosen outputs plus every output that carries
 * a wire, in table order. A wired output is always drawn — an edge whose
 * socket is not mounted stays in the store, emits code and never draws — and
 * this is DERIVED at render, never written back to the node.
 */
export function galeaDrawnOutputs(shown: readonly GaleaOutput[], wired: Iterable<string>): GaleaOutput[] {
  const set = new Set<string>(shown);
  for (const h of wired) set.add(h);
  return GALEA_OUTPUTS.filter((o) => set.has(o));
}

/**
 * A node's `values` with its shown outputs set from the signal page's socket
 * ticks (`asked`, a mask), or null when that changes nothing (no write, so no
 * undo entry). An output in `wired` keeps what the node held for it: the page
 * shows a wired socket's tick locked on, and it can hide no wired socket and
 * remove no wire — only the node's menu, where the graph is in sight, can.
 * The default choice is the key deleted, as the menu writes it.
 */
export function galeaValuesWithSockets(
  values: Record<string, string | number>,
  asked: number,
  wired: number,
): Record<string, string | number> | null {
  if (!Number.isInteger(asked) || !Number.isInteger(wired)) return null;
  const current = galeaOutputMask(readGaleaShown(values));
  const next = ((asked & ~wired) | (current & wired)) & GALEA_OUTPUT_MASK;
  if (next === current) return null;
  return withGaleaChoice(
    values,
    GALEA_VALUE_KEYS.outputs,
    encodeGaleaShown(galeaOutputsOfMask(next)),
    encodeGaleaShown(GALEA_DEFAULT_SHOWN),
  );
}

// --- Emission ----------------------------------------------------------------

/** The node's registry type: the key inside every saved `.fastshader`. */
export const GALEA_NODE_TYPE = 'galeaNode';

/**
 * The emitted variable base (`galea1_alpha`, …). A persisted contract inside
 * every exported module, so never rename it.
 */
export const GALEA_VAR_BASE = 'galea';

export function isGaleaNodeType(type: string | undefined | null): boolean {
  return type === GALEA_NODE_TYPE;
}

/** The emitted uniform name of one output, e.g. `galea1_alpha`. */
export function galeaUniformName(varName: string, output: GaleaOutput): string {
  return `${varName}_${output}`;
}

/**
 * The output an EDGE's `sourceHandle` addresses. Shared by graphToCode's
 * emission loop and `resolveEdgeRef`, so the uniforms that exist and the names
 * edges read can never disagree (a reference to an undeclared variable is a
 * ReferenceError at module load: a blank preview). A file can carry any string
 * there, so an unknown handle reads the first default socket.
 */
export function galeaOutputForHandle(handle: string | null | undefined): GaleaOutput {
  return isGaleaOutput(handle) ? handle : GALEA_DEFAULT_SHOWN[0];
}

/** Longest id first, so `emg` never wins over `emg1` nor `beat` over `beat_phase`. */
const OUTPUT_ALTERNATION = [...GALEA_OUTPUTS].sort((a, b) => b.length - a.length).join('|');

const GALEA_UNIFORM_RE = new RegExp(`^${GALEA_VAR_BASE}\\d*_(${OUTPUT_ALTERNATION})$`);

/**
 * Does this EMITTED uniform name belong to a Galea node? The pump drives
 * uniforms by name, since after a code-panel Apply the node ids are fresh but
 * the names in the code are still the names in the code. A user property
 * named `galea1_alpha` in a graph with NO Galea node matches too, so a caller
 * that HIDES things must gate on the graph really holding the node.
 */
export function isGaleaUniformName(name: string): boolean {
  return GALEA_UNIFORM_RE.test(name);
}

/** The output a Galea uniform name refers to, or null if it is not one. */
export function galeaOutputOf(name: string): GaleaOutput | null {
  const m = GALEA_UNIFORM_RE.exec(name);
  return m ? (m[1] as GaleaOutput) : null;
}

/**
 * The Galea uniform names a generated module declares, in source order. The
 * exported module's header names them: the exact properties a page has to
 * drive, since nothing in a downloaded shader talks to a headset.
 */
export function galeaUniformNamesIn(code: string): string[] {
  const re = new RegExp(
    `\\bconst\\s+(${GALEA_VAR_BASE}\\d*_(?:${OUTPUT_ALTERNATION}))\\s*=\\s*uniform\\(`,
    'g',
  );
  const out: string[] = [];
  const seen = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = re.exec(code)) !== null) {
    if (seen.has(m[1])) continue;
    seen.add(m[1]);
    out.push(m[1]);
  }
  return out;
}
