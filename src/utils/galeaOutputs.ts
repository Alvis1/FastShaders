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

/** Whether the signal window is open: only then does the bridge build and
 *  send the traces and the sensor health (utils/galeaMonitor.ts). SESSION
 *  state, like Source — never on the node. */
export const GALEA_MONITORS = ['off', 'on'] as const;
export type GaleaMonitoring = (typeof GALEA_MONITORS)[number];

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
}

/** The `values` keys those settings live under, and the shown-outputs key. */
export const GALEA_VALUE_KEYS = {
  outputs: 'outputs',
  eegFilter: 'eegFilter',
  eegRegion: 'eegRegion',
  emgMode: 'emgMode',
  smoothing: 'smoothing',
  range: 'range',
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
  };
}

/** What the desktop bridge is handed: the document's settings, this machine's
 *  mains choice, and whether the signal window is open. Strings only, each
 *  from a vocabulary above. */
export interface GaleaConfig extends GaleaDocSettings {
  mains: GaleaMains;
  monitor: GaleaMonitoring;
}

/** A cheap value-comparable key of a config, for effect deps and no-op bails. */
export function galeaConfigKey(c: GaleaConfig): string {
  return [c.eegFilter, c.eegRegion, c.emgMode, c.mains, c.smoothing, c.range, c.monitor].join('|');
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
