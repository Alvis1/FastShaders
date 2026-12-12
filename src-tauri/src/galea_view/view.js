'use strict';
/*
 * The Galea signal page's script (galea_view.rs serves it, compiled in).
 *
 * It reads one long response of binary frames and draws them: every output
 * the node's sockets hold, every sensor's trace, each electrode's health. It
 * may ask for one of the Galea node's six filter settings to change, with two
 * bytes; FastShaders decides. It can start nothing and reach nothing else:
 * the page's policy allows its own two files and its own server.
 *
 * Every frame is a tag byte and fixed-width numbers. Nothing the headset
 * sends arrives as text, and nothing here builds markup from data: every
 * string on the page is one of this file's own, set as text.
 */

// ------------------------------------------------------------------ words
const LANG = new URLSearchParams(location.search).get('lang') === 'lv' ? 'lv' : 'en';
/* LV-BEGIN */
const LV = {
  "Galea signals": "Galea signāli",
  "Pause": "Pauzēt",
  "Resume": "Turpināt",
  "Space": "Atstarpe",
  "Trace type": "Līknes veids",
  "Filtered": "Filtrēts",
  "Raw": "Nefiltrēts",
  "Time window": "Laika logs",
  "Filters": "Filtri",
  "The Galea node’s own settings. A change made here changes the node in FastShaders, and so what the shader gets.": "Mezgla “Galea” iestatījumi. Ja tos maina šeit, tie mainās arī mezglā programmā FastShaders, tātad mainās arī tas, ko saņem ēnotājs.",
  "They can be changed while signals are arriving.": "Tos var mainīt, kamēr pienāk dati.",
  "EEG filter": "EEG filtrs",
  "EEG region": "EEG apgabals",
  "EMG filter": "EMG filtrs",
  "Mains": "Elektrotīkls",
  "Smoothing": "Gludināšana",
  "Range": "Diapazons",
  "1–40 Hz + blink removal": "1–40 Hz + mirkšķu noņemšana",
  "All": "Visi",
  "Frontal": "Pieres",
  "Central": "Centrālais",
  "Parietal": "Paura",
  "Occipital": "Pakauša",
  "20–120 Hz envelope": "20–120 Hz apliecēja",
  "On-off": "Ieslēgts/izslēgts",
  "Off": "Izslēgts",
  "Light smoothing": "Viegla",
  "Medium": "Vidēja",
  "Heavy": "Stipra",
  "Raw units": "Mērvienības",
  "Outputs": "Izejas",
  "What the node’s sockets hold. The small chart is the last 10 seconds.": "Mezgla ligzdu vērtības. Mazajā diagrammā redzamas pēdējās 10 sekundes.",
  "Signals": "Signāli",
  "One row per sensor, the newest value on the right, each row with its own scale. Point at a trace to read a value. Raw shows what the filters take out.": "Katram sensoram sava rinda, jaunākā vērtība ir labajā pusē, un katrai rindai ir sava skala. Novietojiet rādītāju uz līknes, lai nolasītu vērtību. “Nefiltrēts” parāda, ko filtri noņem.",
  "Channels": "Kanāli",
  "Each electrode over the last second": "Katrs elektrods pēdējās sekundes laikā",
  "Channel": "Kanāls",
  "Status": "Stāvoklis",
  "Offset, mV": "Nobīde, mV",
  "Raw, µV": "Nefiltrēts, µV",
  "Filtered, µV": "Filtrēts, µV",
  "Mains noise": "Tīkla dūkoņa",
  "OK": "Labi",
  "Noisy": "Trokšņains",
  "No signal": "Nav signāla",
  "At the limit": "Pie robežas",
  "The channel looks usable": "Kanāls izskatās lietojams",
  "More than half of this channel is mains hum: the electrode is probably not touching the skin well": "Vairāk nekā pusi šī kanāla signāla veido elektrotīkla dūkoņa: elektrods, visticamāk, slikti pieguļ ādai",
  "The filtered signal is larger than brain activity gets: movement, or a loose electrode": "Filtrētais signāls ir lielāks, nekā spēj radīt smadzeņu darbība: kustība vai vaļīgs elektrods",
  "The channel does not change at all": "Kanāla signāls nemaz nemainās",
  "The amplifier is at the end of its range: the electrode is probably not touching the skin": "Pastiprinātājs ir sasniedzis sava diapazona galu: elektrods, visticamāk, nepieskaras ādai",
  "EEG (brain)": "EEG (smadzenes)",
  "EMG (facial muscles)": "EMG (sejas muskuļi)",
  "EOG (eyes)": "EOG (acis)",
  "Extra inputs X1–X6": "Papildu ieejas X1–X6",
  "Pulse (PPG)": "Pulss (PPG)",
  "EDA (skin conductance)": "EDA (ādas vadītspēja)",
  "Head motion": "Galvas kustība",
  "10 Hz low-pass": "10 Hz zemfrekvenču filtrs",
  "3 Hz low-pass": "3 Hz zemfrekvenču filtrs",
  "mains {n} Hz removed": "bez {n} Hz tīkla dūkoņas",
  "raw, offset removed for display": "nefiltrēts, nobīde noņemta tikai attēlošanai",
  "Theta": "Tēta",
  "Alpha": "Alfa",
  "Engagement": "Iesaiste",
  "Blink": "Mirkšķis",
  "EDA level": "EDA līmenis",
  "EDA response": "EDA reakcija",
  "Heart rate": "Sirds ritms",
  "Beat": "Sitiens",
  "Beat phase": "Sitiena fāze",
  "Motion": "Kustība",
  "share of 1–4 Hz power; also movement": "1–4 Hz jaudas daļa; arī kustība",
  "share of 4–8 Hz power": "4–8 Hz jaudas daļa",
  "8–13 Hz; rises when you close your eyes": "8–13 Hz; pieaug, kad aizver acis",
  "share of 13–30 Hz power": "13–30 Hz jaudas daļa",
  "30–40 Hz; picks up muscle noise too": "30–40 Hz; uztver arī muskuļu troksni",
  "beta / (alpha + theta)": "beta / (alfa + tēta)",
  "the strongest site: clench your jaw, raise your brows": "stiprākā vieta: sakodiet zobus, paceliet uzacis",
  "site {n}": "{n}. vieta",
  "a short pulse that fades": "īss impulss, kas izdziest",
  "left and right; rests at the middle": "pa kreisi un pa labi; miera stāvoklī ir vidū",
  "up and down; rests at the middle": "uz augšu un uz leju; miera stāvoklī ir vidū",
  "slow arousal level, over minutes": "lēns uzbudinājuma līmenis, mainās minūšu laikā",
  "a startle or a deep breath: a bump after 1–3 s": "izbīlis vai dziļa ieelpa: kāpums pēc 1–3 s",
  "40–180 beats a minute": "40–180 sitieni minūtē",
  "a pulse on every heartbeat": "impulss katrā sirdspukstā",
  "ramps from 0 to 1 between beats": "starp sitieniem pieaug no 0 līdz 1",
  "turn or nod your head": "pagrieziet vai pamājiet ar galvu",
  "Streaming": "Saņem datus",
  "Simulated signals": "Simulēti signāli",
  "Paused": "Pauzēts",
  "Searching for the headset…": "Meklē ierīci…",
  "Connecting…": "Savienojas…",
  "No data arriving": "Dati nepienāk",
  "Not connected": "Nav savienots",
  "Not a private network address": "Nav lokālā tīkla adrese",
  "No headset found": "Ierīce nav atrasta",
  "The headset is not ready": "Ierīce nav gatava",
  "Connection failed": "Savienojums neizdevās",
  "FastShaders is not answering": "FastShaders neatbild",
  "{n} packets/s": "{n} paketes/s",
  "battery {n} %": "akumulators {n} %",
  "Nothing is streaming. Press the light on the Galea node in FastShaders.": "Dati pašlaik nepienāk. Nospiediet lampiņu uz mezgla “Galea” programmā FastShaders.",
  "Simulated signals, not a headset. A few channels are faulty on purpose, to show each status.": "Simulēti signāli, nevis ierīce. Dažos kanālos traucējumi ir ar nolūku, lai parādītu katru stāvokli.",
  "This page has lost FastShaders. If FastShaders was closed, open it and choose Signals… on the Galea node again: this page cannot find a FastShaders that was started later.": "Šī lapa ir zaudējusi saikni ar FastShaders. Ja FastShaders tika aizvērts, atveriet to un mezglā “Galea” vēlreiz izvēlieties “Signāli…”: šī lapa nevar atrast vēlāk palaistu FastShaders.",
  "now": "tagad",
  "{t} s ago": "pirms {t} s",
  "no data": "nav datu",
  "{a} to {b}": "no {a} līdz {b}"
};
/* LV-END */
const said = (text) => (LANG === 'lv' && Object.prototype.hasOwnProperty.call(LV, text) ? LV[text] : text);
/** A string of this page, in the page's language. */
const t = (text) => said(text);
/** Marks a string a table holds, said later through `said`. */
const T = (text) => text;

// ------------------------------------------------------------------ the wire
// Tags and sizes: galea.rs `FRAME_*` (the app's contract test holds both).
const FRAME_STATE = 1, FRAME_VALUES = 2, FRAME_END = 3, FRAME_SIGNALS = 4, FRAME_QUALITY = 5,
  FRAME_RAW = 6, FRAME_CONFIG = 7, FRAME_IDLE = 8;
const OUTPUT_COUNT = 22, TRACE_COUNT = 27, EXG_COUNT = 24, QUALITY_FIELDS = 5;
const FRAME_BYTES = new Map([
  [FRAME_STATE, 10],
  [FRAME_VALUES, 1 + 4 * OUTPUT_COUNT],
  [FRAME_END, 2],
  [FRAME_SIGNALS, 1 + 8 * TRACE_COUNT],
  [FRAME_QUALITY, 1 + 4 * QUALITY_FIELDS * EXG_COUNT],
  [FRAME_RAW, 1 + 8 * EXG_COUNT],
  [FRAME_CONFIG, 8],
  [FRAME_IDLE, 1],
]);
const STATE_SEARCHING = 1, STATE_CONNECTING = 2, STATE_STREAMING = 3, STATE_SILENT = 4;
const SOURCE_SIMULATED = 1;
/** The six settings in a CONFIG frame's order, each with its choices in its
 *  vocabulary's order (galea.rs `SETTING_SIZES`). */
const SETTINGS = [
  { label: T('EEG filter'), options: [T('1–40 Hz + blink removal'), '1–40 Hz'] },
  { label: T('EEG region'), options: [T('All'), T('Frontal'), T('Central'), T('Parietal'), T('Occipital')] },
  { label: T('EMG filter'), options: [T('20–120 Hz envelope'), T('On-off')] },
  { label: T('Mains'), options: ['50 Hz', '60 Hz', T('Off')] },
  { label: T('Smoothing'), options: [T('Off'), T('Light smoothing'), T('Medium'), T('Heavy')] },
  { label: T('Range'), options: ['0–1', T('Raw units')] },
];
const SET_EEG_FILTER = 0, SET_EEG_REGION = 1, SET_EMG_MODE = 2, SET_MAINS = 3, SET_RANGE = 5;
const MAINS_HZ = [50, 60, 0];
/** "Light" alone would be a lamp; the smoothing preset is shown by this word. */
const SHOWN_AS = new Map([[T('Light smoothing'), LANG === 'lv' ? 'Viegla' : 'Light']]);
const shown = (text) => SHOWN_AS.get(text) || said(text);

// Electrode sites and abbreviations: never translated. A SIGNALS frame's order.
const NAMES = [
  'EMG 1', 'EMG 2', 'EMG 3', 'EMG 4', 'EOG H', 'EOG V', 'EMG 5', 'EMG 6',
  'F1', 'F2', 'C3', 'C4', 'P3', 'P4', 'O1', 'O2', 'Cz', 'Pz',
  'X1', 'X2', 'X3', 'X4', 'X5', 'X6',
  'PPG', 'EDA', 'Gyro',
];
const GROUPS = [
  { label: T('EEG (brain)'), color: 's1', rowH: 30, min: 10, unit: 'µV', mode: 'centred', filter: '1–40 Hz', exg: true, traces: [8, 9, 10, 11, 12, 13, 14, 15, 16, 17] },
  { label: T('EMG (facial muscles)'), color: 's2', rowH: 32, min: 10, unit: 'µV', mode: 'centred', filter: '20–120 Hz', exg: true, traces: [0, 1, 2, 3, 6, 7] },
  { label: T('EOG (eyes)'), color: 's3', rowH: 44, min: 25, unit: 'µV', mode: 'centred', filter: '0.3–10 Hz', exg: true, traces: [4, 5] },
  { label: T('Extra inputs X1–X6'), color: 'ink2', rowH: 26, min: 10, unit: 'µV', mode: 'centred', filter: '20–120 Hz', exg: true, traces: [18, 19, 20, 21, 22, 23] },
  { label: T('Pulse (PPG)'), color: 's5', rowH: 60, min: 2, unit: '', mode: 'centred', filter: '0.5–4 Hz', exg: false, traces: [24] },
  { label: T('EDA (skin conductance)'), color: 's4', rowH: 60, min: 0.1, unit: 'µS', mode: 'range', filter: T('3 Hz low-pass'), exg: false, traces: [25] },
  { label: T('Head motion'), color: 's6', rowH: 60, min: 20, unit: '°/s', mode: 'zero', filter: '', exg: false, traces: [26] },
];
/** The outputs in a VALUES frame's order, by group. */
const OUTPUT_GROUPS = [
  { id: 'eeg', label: T('EEG (brain)'), color: 's1', outputs: [
    ['Delta', T('share of 1–4 Hz power; also movement')],
    [T('Theta'), T('share of 4–8 Hz power')],
    [T('Alpha'), T('8–13 Hz; rises when you close your eyes')],
    ['Beta', T('share of 13–30 Hz power')],
    ['Gamma', T('30–40 Hz; picks up muscle noise too')],
    [T('Engagement'), T('beta / (alpha + theta)')],
  ] },
  { id: 'emg', label: T('EMG (facial muscles)'), color: 's2', outputs: [
    ['EMG', T('the strongest site: clench your jaw, raise your brows')],
    ['EMG 1', 1], ['EMG 2', 2], ['EMG 3', 3], ['EMG 4', 4], ['EMG 5', 5], ['EMG 6', 6],
  ] },
  { id: 'eog', label: T('EOG (eyes)'), color: 's3', outputs: [
    [T('Blink'), T('a short pulse that fades')],
    ['EOG H', T('left and right; rests at the middle')],
    ['EOG V', T('up and down; rests at the middle')],
  ] },
  { id: 'eda', label: T('EDA (skin conductance)'), color: 's4', outputs: [
    [T('EDA level'), T('slow arousal level, over minutes')],
    [T('EDA response'), T('a startle or a deep breath: a bump after 1–3 s')],
  ] },
  { id: 'pulse', label: T('Pulse (PPG)'), color: 's5', outputs: [
    [T('Heart rate'), T('40–180 beats a minute')],
    [T('Beat'), T('a pulse on every heartbeat')],
    [T('Beat phase'), T('ramps from 0 to 1 between beats')],
  ] },
  { id: 'motion', label: T('Head motion'), color: 's6', outputs: [
    [T('Motion'), T('turn or nod your head')],
  ] },
];
const STATUS = [
  ['●', 'good', T('OK'), T('The channel looks usable')],
  ['▲', 'warn', T('Mains noise'), T('More than half of this channel is mains hum: the electrode is probably not touching the skin well')],
  ['▲', 'warn', T('Noisy'), T('The filtered signal is larger than brain activity gets: movement, or a loose electrode')],
  ['■', 'crit', T('No signal'), T('The channel does not change at all')],
  ['■', 'crit', T('At the limit'), T('The amplifier is at the end of its range: the electrode is probably not touching the skin')],
];
const END_WORDS = new Map([
  [1, T('Not a private network address')],
  [2, T('No headset found')],
  [3, T('The headset is not ready')],
  [4, T('Connection failed')],
]);

// ------------------------------------------------------------------ helpers
const $ = (selector) => document.querySelector(selector);
const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};
function readTokens() {
  const style = getComputedStyle(document.documentElement), tokens = {};
  for (const key of ['plane', 'surface', 'ink', 'ink2', 'grid', 'axis', 's1', 's2', 's3', 's4', 's5', 's6', 'good', 'warn', 'crit']) {
    tokens[key] = style.getPropertyValue('--' + key).trim();
  }
  return tokens;
}
let K = readTokens();
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { K = readTokens(); });
/** A number in about four digits, a dot whatever the language. */
function fmt(v) {
  const a = Math.abs(v);
  return a >= 10000 ? (v / 1000).toFixed(1) + 'k' : a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : a >= 1 ? v.toFixed(2) : v.toFixed(3);
}

// ------------------------------------------------------------------ what is kept
// One column per frame, about sixty a second; the longest window is 20 s.
const FRAME_HZ = 60, MAX_S = 20, COLS = FRAME_HZ * MAX_S, SPARK_COLS = FRAME_HZ * 10;
const sig = {
  low: new Float32Array(TRACE_COUNT * COLS).fill(NaN),
  high: new Float32Array(TRACE_COUNT * COLS).fill(NaN),
  rawLow: new Float32Array(EXG_COUNT * COLS).fill(NaN),
  rawHigh: new Float32Array(EXG_COUNT * COLS).fill(NaN),
  head: 0,
  gap: true,
};
const out = { v: new Float32Array(OUTPUT_COUNT * COLS).fill(NaN), head: 0, gap: true, last: new Float32Array(OUTPUT_COUNT) };
/** The column `back` frames before the newest. */
const column = (head, back) => (head - 1 - back + 2 * COLS) % COLS;

const view = {
  linked: false,        // the stream to FastShaders is open
  lostSince: 0,         // when it last broke (0: never, or it is up)
  lastBytes: 0,
  session: false,       // a Galea session runs
  state: 0,
  pps: 0,
  battery: -1,
  end: 0,               // why the last session ended
  config: null,         // [source, six setting indices]
  quality: null,        // per EXG channel [status, offset, raw, filtered, share]
  raw: false,
  paused: false,
  win: 10,
};

function signalGap() {
  if (sig.gap) return;
  for (let trace = 0; trace < TRACE_COUNT; trace++) {
    sig.low[trace * COLS + sig.head] = NaN;
    sig.high[trace * COLS + sig.head] = NaN;
    if (trace < EXG_COUNT) {
      sig.rawLow[trace * COLS + sig.head] = NaN;
      sig.rawHigh[trace * COLS + sig.head] = NaN;
    }
  }
  sig.head = (sig.head + 1) % COLS;
  sig.gap = true;
}
function outputGap() {
  if (out.gap) return;
  for (let i = 0; i < OUTPUT_COUNT; i++) out.v[i * COLS + out.head] = NaN;
  out.head = (out.head + 1) % COLS;
  out.gap = true;
}
function gap() { signalGap(); outputGap(); }

// ------------------------------------------------------------------ frames
const finite = (v) => (Number.isFinite(v) ? v : NaN);

function onFrame(tag, data) {
  switch (tag) {
    case FRAME_STATE: {
      const state = data.getUint8(1);
      if (state !== view.state) gap();
      view.session = true;
      view.state = state;
      view.pps = finite(data.getFloat32(2, true));
      view.battery = finite(data.getFloat32(6, true));
      if (state !== STATE_STREAMING) view.quality = null;
      break;
    }
    case FRAME_VALUES: {
      view.session = true;
      for (let i = 0; i < OUTPUT_COUNT; i++) out.last[i] = finite(data.getFloat32(1 + 4 * i, true));
      if (view.paused || view.state !== STATE_STREAMING) break;
      for (let i = 0; i < OUTPUT_COUNT; i++) out.v[i * COLS + out.head] = out.last[i];
      out.head = (out.head + 1) % COLS;
      out.gap = false;
      break;
    }
    case FRAME_END:
      view.session = false;
      view.state = 0;
      view.end = data.getUint8(1);
      view.config = null;
      view.quality = null;
      out.last.fill(0);
      gap();
      showConfig();
      fillTable();
      break;
    case FRAME_SIGNALS: {
      if (view.paused) break;
      for (let trace = 0; trace < TRACE_COUNT; trace++) {
        sig.low[trace * COLS + sig.head] = finite(data.getFloat32(1 + 8 * trace, true));
        sig.high[trace * COLS + sig.head] = finite(data.getFloat32(5 + 8 * trace, true));
        if (trace < EXG_COUNT) {
          sig.rawLow[trace * COLS + sig.head] = NaN;
          sig.rawHigh[trace * COLS + sig.head] = NaN;
        }
      }
      sig.head = (sig.head + 1) % COLS;
      sig.gap = false;
      break;
    }
    case FRAME_RAW: {
      // The raw ranges of the column the SIGNALS frame before it wrote.
      if (view.paused || sig.gap) break;
      const at = column(sig.head, 0);
      for (let k = 0; k < EXG_COUNT; k++) {
        sig.rawLow[k * COLS + at] = finite(data.getFloat32(1 + 8 * k, true));
        sig.rawHigh[k * COLS + at] = finite(data.getFloat32(5 + 8 * k, true));
      }
      break;
    }
    case FRAME_QUALITY: {
      const rows = [];
      for (let k = 0; k < EXG_COUNT; k++) {
        const row = [];
        for (let f = 0; f < QUALITY_FIELDS; f++) row.push(finite(data.getFloat32(1 + 4 * (k * QUALITY_FIELDS + f), true)));
        rows.push(row);
      }
      view.quality = rows;
      fillTable();
      break;
    }
    case FRAME_CONFIG: {
      const config = [data.getUint8(1)];
      for (let i = 0; i < SETTINGS.length; i++) {
        const value = data.getUint8(2 + i);
        config.push(value < SETTINGS[i].options.length ? value : 0);
      }
      view.session = true;
      view.config = config;
      showConfig();
      break;
    }
    default:
      break;
  }
}

/** Bytes as they arrive, cut into frames by each tag's fixed size. False
 *  when a tag is not one of this page's: the stream is not what it should be. */
let pending = new Uint8Array(0);
function feed(chunk) {
  let bytes = chunk;
  if (pending.length) {
    bytes = new Uint8Array(pending.length + chunk.length);
    bytes.set(pending);
    bytes.set(chunk, pending.length);
  }
  let at = 0;
  while (at < bytes.length) {
    const size = FRAME_BYTES.get(bytes[at]);
    if (size === undefined) return false;
    if (at + size > bytes.length) break;
    onFrame(bytes[at], new DataView(bytes.buffer, bytes.byteOffset + at, size));
    at += size;
  }
  pending = bytes.slice(at);
  return true;
}

let stopStream = null;
async function connect() {
  const abort = new AbortController();
  stopStream = () => abort.abort();
  try {
    const response = await fetch('stream', { cache: 'no-store', signal: abort.signal });
    if (!response.ok || !response.body) throw new Error('refused');
    const reader = response.body.getReader();
    view.linked = true;
    view.lostSince = 0;
    view.lastBytes = performance.now();
    pending = new Uint8Array(0);
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      view.lastBytes = performance.now();
      if (!feed(value)) { abort.abort(); break; }
    }
  } catch (_) {
    // The stream broke or was refused: tried again below.
  }
  stopStream = null;
  if (view.linked || !view.lostSince) view.lostSince = performance.now();
  view.linked = false;
  view.session = false;
  view.state = 0;
  view.config = null;
  view.quality = null;
  out.last.fill(0);
  gap();
  showConfig();
  setTimeout(connect, 1500);
}
// The app sends a frame at least once a second; four silent seconds are a
// stream that hangs.
setInterval(() => {
  if (view.linked && stopStream && performance.now() - view.lastBytes > 4000) stopStream();
}, 1000);

/** Ask FastShaders to set one of the node's filters. The page shows the
 *  choice once the app's CONFIG frame confirms it. */
let asked = 0;
async function ask(field, value) {
  const mine = ++asked;
  try {
    await fetch('set', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: new Uint8Array([field, value]),
    });
  } catch (_) {
    // Shown below: the control goes back to what is in force.
  }
  // Not confirmed in time (refused, or the app is busy): what is in force.
  setTimeout(() => { if (mine === asked) showConfig(); }, 1500);
}

// ------------------------------------------------------------------ header
document.documentElement.lang = LANG;
document.title = t('Galea signals');
$('#title').textContent = t('Galea signals');

const pauseBtn = el('button', null, t('Pause'));
pauseBtn.setAttribute('aria-pressed', 'false');
pauseBtn.title = t('Space');
const seg = el('span', 'seg');
seg.setAttribute('role', 'group');
seg.setAttribute('aria-label', t('Trace type'));
const filteredBtn = el('button', null, t('Filtered')), rawBtn = el('button', null, t('Raw'));
filteredBtn.setAttribute('aria-pressed', 'true');
rawBtn.setAttribute('aria-pressed', 'false');
seg.append(filteredBtn, rawBtn);
const winLabel = el('label', null, t('Time window') + ' '), winSelect = el('select');
for (const seconds of [5, 10, 20]) winSelect.append(new Option(seconds + ' s', String(seconds)));
winSelect.value = '10';
winLabel.append(winSelect);
$('#ctl').append(pauseBtn, seg, winLabel);

function setPaused(paused) {
  view.paused = paused;
  pauseBtn.setAttribute('aria-pressed', String(paused));
  pauseBtn.textContent = paused ? t('Resume') : t('Pause');
  if (!paused) gap();
}
pauseBtn.addEventListener('click', () => setPaused(!view.paused));
addEventListener('keydown', (event) => {
  if (event.code !== 'Space' || event.repeat) return;
  if (/^(SELECT|INPUT|BUTTON|SUMMARY)$/.test(document.activeElement.tagName)) return;
  event.preventDefault();
  setPaused(!view.paused);
});

// ------------------------------------------------------------------ filters card
const filtersCard = el('section', 'card');
filtersCard.append(
  el('h2', null, t('Filters')),
  el('p', 'sub', t('The Galea node’s own settings. A change made here changes the node in FastShaders, and so what the shader gets.') + ' ' + t('They can be changed while signals are arriving.')),
);
const filterGrid = el('div', 'filters');
const selects = SETTINGS.map((setting, field) => {
  const id = 'set' + field;
  const label = el('label', null, said(setting.label));
  label.htmlFor = id;
  const select = el('select');
  select.id = id;
  setting.options.forEach((option, value) => select.append(new Option(shown(option), String(value))));
  select.disabled = true;
  select.addEventListener('change', () => {
    const value = Number(select.value);
    if (Number.isInteger(value) && value >= 0 && value < setting.options.length) ask(field, value);
  });
  filterGrid.append(label, select);
  return select;
});
filtersCard.append(filterGrid);
$('#left').append(filtersCard);

// ------------------------------------------------------------------ outputs card
const outsCard = el('section', 'card');
const outsTitle = el('h2', null, t('Outputs'));
outsCard.append(outsTitle, el('p', 'sub', t('What the node’s sockets hold. The small chart is the last 10 seconds.')));
const outputs = [], notes = {};
OUTPUT_GROUPS.forEach((group, g) => {
  const head = el('div', g ? 'gh' : 'gh first'), swatch = el('span', 'sw'), note = el('span', 'note');
  swatch.style.background = 'var(--' + group.color + ')';
  head.append(swatch, el('b', null, said(group.label)), note);
  notes[group.id] = note;
  outsCard.append(head);
  for (const [label, hint] of group.outputs) {
    const row = el('div', 'row'), name = el('div'), meter = el('div', 'meter'), fill = el('i'), canvas = el('canvas'), value = el('div', 'val', '0.00');
    const hintText = typeof hint === 'number' ? t('site {n}').replace('{n}', String(hint)) : said(hint);
    name.append(el('span', 'name', said(label)), el('span', 'hint', hintText));
    fill.style.background = 'var(--' + group.color + ')';
    meter.append(fill);
    meter.setAttribute('role', 'meter');
    meter.setAttribute('aria-label', said(label));
    meter.setAttribute('aria-valuemin', '0');
    meter.setAttribute('aria-valuemax', '1');
    row.append(name, meter, canvas, value);
    outsCard.append(row);
    const d = window.devicePixelRatio || 1;
    canvas.width = 104 * d;
    canvas.height = 24 * d;
    const c = canvas.getContext('2d');
    c.setTransform(d, 0, 0, d, 0, 0);
    outputs.push({ fill, value, meter, c, color: group.color, lo: 0, hi: 1 });
  }
});
$('#left').append(outsCard);

function drawOutputs() {
  const unit = !view.config || view.config[1 + SET_RANGE] === 0;
  for (let i = 0; i < outputs.length; i++) {
    const o = outputs[i], c = o.c;
    // In raw units a row has no fixed range: it is drawn over what it held.
    let lo = 0, hi = 1;
    if (!unit) {
      lo = Infinity; hi = -Infinity;
      for (let k = 0; k < SPARK_COLS; k++) {
        const v = out.v[i * COLS + column(out.head, k)];
        if (v === v) { if (v < lo) lo = v; if (v > hi) hi = v; }
      }
      if (!(lo <= hi)) { lo = 0; hi = 1; }
      if (hi - lo < 1e-6) { hi = lo + 1; }
    }
    const v = view.session ? out.last[i] : 0;
    const share = Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
    o.fill.style.width = (share * 100).toFixed(1) + '%';
    o.value.textContent = unit ? v.toFixed(2) : fmt(v);
    o.meter.setAttribute('aria-valuenow', share.toFixed(2));
    c.clearRect(0, 0, 104, 24);
    c.strokeStyle = K.grid; c.lineWidth = 1;
    c.beginPath(); c.moveTo(0, 22.5); c.lineTo(104, 22.5); c.stroke();
    c.strokeStyle = K[o.color]; c.lineWidth = 1.5; c.lineJoin = 'round';
    c.beginPath();
    let pen = false;
    for (let k = SPARK_COLS - 1; k >= 0; k--) {
      const value = out.v[i * COLS + column(out.head, k)];
      if (!(value === value)) { pen = false; continue; }
      const x = (1 - k / (SPARK_COLS - 1)) * 103 + 0.5;
      const y = 22 - Math.min(1, Math.max(0, (value - lo) / (hi - lo))) * 20;
      if (pen) c.lineTo(x, y); else { c.moveTo(x, y); pen = true; }
    }
    c.stroke();
  }
}

// ------------------------------------------------------------------ traces
const sigsCard = el('section', 'card');
sigsCard.append(
  el('h2', null, t('Signals')),
  el('p', 'sub', t('One row per sensor, the newest value on the right, each row with its own scale. Point at a trace to read a value. Raw shows what the filters take out.')),
);
$('#right').append(sigsCard);

const GUT = 138, AXH = 18;
class Panel {
  constructor(group, first) {
    this.group = group;
    this.rows = group.traces.map((trace) => ({ trace, name: NAMES[trace], scale: null }));
    this.rowH = group.rowH;
    this.hover = null;
    const head = el('div', first ? 'ph first' : 'ph'), swatch = el('span', 'sw');
    swatch.style.background = 'var(--' + group.color + ')';
    this.note = el('span', 'f');
    head.append(swatch, el('b', null, said(group.label)), this.note);
    this.wrap = el('div', 'cw');
    this.canvas = el('canvas');
    this.tip = el('div', 'tip');
    this.wrap.append(this.canvas, this.tip);
    sigsCard.append(head, this.wrap);
    this.ctx = this.canvas.getContext('2d');
    this.canvas.addEventListener('mousemove', (event) => {
      const box = this.canvas.getBoundingClientRect();
      this.hover = { x: event.clientX - box.left, y: event.clientY - box.top };
    });
    this.canvas.addEventListener('mouseleave', () => { this.hover = null; this.tip.style.display = 'none'; });
    new ResizeObserver(() => this.resize()).observe(this.wrap);
    this.resize();
    this.say();
  }
  /** Whether this panel draws the raw ranges now. */
  raw() { return view.raw && this.group.exg; }
  low(trace, back) { return (this.raw() ? sig.rawLow : sig.low)[trace * COLS + column(sig.head, back)]; }
  high(trace, back) { return (this.raw() ? sig.rawHigh : sig.high)[trace * COLS + column(sig.head, back)]; }
  /** What was done to the signal before it was drawn. */
  say() {
    if (this.raw()) { this.note.textContent = t('raw, offset removed for display'); return; }
    const parts = [];
    if (this.group.filter) parts.push(said(this.group.filter));
    const hz = this.group.exg && view.config ? MAINS_HZ[view.config[1 + SET_MAINS]] : 0;
    if (hz) parts.push(t('mains {n} Hz removed').replace('{n}', String(hz)));
    this.note.textContent = parts.join(' · ');
  }
  resize() {
    const d = window.devicePixelRatio || 1;
    this.w = Math.max(320, this.wrap.clientWidth);
    this.h = this.rows.length * this.rowH + AXH;
    this.canvas.style.height = this.h + 'px';
    this.canvas.width = Math.round(this.w * d);
    this.canvas.height = Math.round(this.h * d);
    this.ctx.setTransform(d, 0, 0, d, 0, 0);
  }
  /** Twice a second: each row's scale, from what is on screen. */
  scale() {
    const count = view.win * FRAME_HZ, mode = this.group.mode, min = this.group.min;
    for (const row of this.rows) {
      let lo = Infinity, hi = -Infinity;
      const sizes = [];
      for (let k = 0; k < count; k += 2) {
        const a = this.low(row.trace, k), b = this.high(row.trace, k);
        if (!(a === a) || !(b === b)) continue;
        if (a < lo) lo = a;
        if (b > hi) hi = b;
        sizes.push(Math.max(Math.abs(a), Math.abs(b)));
      }
      if (!sizes.length) { row.scale = null; continue; }
      if (mode === 'centred') {
        sizes.sort((x, y) => x - y);
        const half = Math.max(min, 1.6 * sizes[Math.floor(sizes.length * 0.98)]);
        row.scale = { lo: -half, hi: half, half };
      } else {
        const pad = Math.max((hi - lo) * 0.12, min / 2 - (hi - lo) / 2);
        row.scale = mode === 'zero' ? { lo: 0, hi: Math.max(hi + pad, min) } : { lo: lo - pad, hi: hi + pad };
      }
    }
  }
  draw() {
    const c = this.ctx, W = this.w, PW = W - GUT - 6, H = this.rows.length * this.rowH, win = view.win, count = win * FRAME_HZ;
    c.clearRect(0, 0, W, this.h);
    c.lineWidth = 1; c.strokeStyle = K.grid;
    c.beginPath();
    for (let s = 0; s <= win; s += win > 10 ? 2 : 1) {
      const x = Math.round(GUT + (1 - s / win) * PW) + 0.5;
      c.moveTo(x, 0); c.lineTo(x, H);
    }
    for (let i = 1; i <= this.rows.length; i++) { c.moveTo(0, i * this.rowH + 0.5); c.lineTo(W, i * this.rowH + 0.5); }
    c.stroke();
    c.fillStyle = K.ink2; c.font = '11px system-ui,sans-serif'; c.textAlign = 'center'; c.textBaseline = 'alphabetic';
    const now = t('now');
    for (let s = 0; s <= win; s += win > 5 ? 2 : 1) {
      if (s) c.fillText('−' + s + ' s', GUT + (1 - s / win) * PW, H + 13);
      else { c.textAlign = 'right'; c.fillText(now, GUT + PW, H + 13); c.textAlign = 'center'; }
    }
    c.textAlign = 'left';
    const two = this.rowH >= 30, colour = K[this.group.color];
    this.rows.forEach((row, i) => {
      const top = i * this.rowH, mid = top + this.rowH / 2;
      const health = view.quality && row.trace < EXG_COUNT ? view.quality[row.trace] : null;
      c.fillStyle = K.ink; c.font = '600 12px system-ui,sans-serif';
      c.fillText(row.name, 6, two ? top + 13 : mid + 4);
      const status = health ? STATUS[health[0]] : null;
      if (status) {
        c.font = '10px system-ui,sans-serif'; c.fillStyle = K[status[1]];
        c.fillText(status[0], 50, two ? top + 12 : mid + 3);
        c.fillStyle = K.ink2; c.font = '11px system-ui,sans-serif';
        c.fillText(said(status[2]), 62, two ? top + 13 : mid + 4, GUT - 68);
      }
      const scale = row.scale;
      if (!scale) return;
      c.fillStyle = K.ink2; c.font = '11px system-ui,sans-serif';
      const unit = this.group.unit ? ' ' + this.group.unit : '';
      const text = scale.half !== undefined ? '±' + fmt(scale.half) + unit : t('{a} to {b}').replace('{a}', fmt(scale.lo)).replace('{b}', fmt(scale.hi)) + unit;
      if (two) c.fillText(text, 6, top + 26, GUT - 12);
      else if (!status) { c.textAlign = 'right'; c.fillText(text, GUT - 8, mid + 4); c.textAlign = 'left'; }
      const lo = scale.lo, span = scale.hi - scale.lo, y0 = top + 2, yh = this.rowH - 4;
      const yOf = (v) => { const y = y0 + (1 - (v - lo) / span) * yh; return y < y0 ? y0 : y > y0 + yh ? y0 + yh : y; };
      c.strokeStyle = colour; c.lineWidth = 1.5; c.lineJoin = 'round';
      c.beginPath();
      let pen = false, last = 0;
      for (let k = count - 1; k >= 0; k--) {
        const a = this.low(row.trace, k), b = this.high(row.trace, k);
        if (!(a === a) || !(b === b)) { pen = false; continue; }
        const x = GUT + (1 - k / count) * PW, ya = yOf(a), yb = yOf(b);
        // A column is a range: the line runs through both its ends, the
        // nearer one first.
        const first = !pen || Math.abs(ya - last) <= Math.abs(yb - last) ? ya : yb, second = first === ya ? yb : ya;
        if (pen) c.lineTo(x, first); else { c.moveTo(x, first); pen = true; }
        if (second !== first) c.lineTo(x, second);
        last = second;
      }
      c.stroke();
    });
    const hover = this.hover;
    if (hover && hover.x > GUT && hover.x < GUT + PW && hover.y < H) {
      const row = this.rows[Math.min(this.rows.length - 1, Math.floor(hover.y / this.rowH))];
      const back = Math.min(count - 1, Math.max(0, Math.round((1 - (hover.x - GUT) / PW) * count)));
      const a = this.low(row.trace, back), b = this.high(row.trace, back);
      const x = Math.round(hover.x) + 0.5;
      c.strokeStyle = K.axis; c.lineWidth = 1;
      c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke();
      const unit = this.group.unit ? ' ' + this.group.unit : '';
      let reading = t('no data');
      if (a === a && b === b) {
        reading = fmt(a) === fmt(b) ? fmt(a) + unit : t('{a} to {b}').replace('{a}', fmt(a)).replace('{b}', fmt(b)) + unit;
      }
      this.tip.textContent = row.name + ' · ' + t('{t} s ago').replace('{t}', (back / FRAME_HZ).toFixed(2)) + ' · ' + reading;
      this.tip.style.display = 'block';
      this.tip.style.left = Math.min(hover.x, W - 230) + 'px';
      this.tip.style.top = hover.y + 'px';
    } else this.tip.style.display = 'none';
  }
}
const panels = GROUPS.map((group, i) => new Panel(group, i === 0));
setInterval(() => panels.forEach((panel) => panel.scale()), 500);

function setRaw(raw) {
  view.raw = raw;
  rawBtn.setAttribute('aria-pressed', String(raw));
  filteredBtn.setAttribute('aria-pressed', String(!raw));
  panels.forEach((panel) => { panel.say(); panel.scale(); });
}
rawBtn.addEventListener('click', () => setRaw(true));
filteredBtn.addEventListener('click', () => setRaw(false));
winSelect.addEventListener('change', () => {
  const seconds = Number(winSelect.value);
  view.win = seconds === 5 || seconds === 20 ? seconds : 10;
  panels.forEach((panel) => panel.scale());
});

// ------------------------------------------------------------------ channel table
const tableCard = el('section', 'card'), details = el('details'), table = el('table'), thead = el('thead'), headRow = el('tr'), tbody = el('tbody');
details.open = true;
details.append(el('summary', null, t('Channels')), el('p', 'sub', t('Each electrode over the last second')));
for (const title of [t('Channel'), t('Status'), t('Offset, mV'), t('Raw, µV'), t('Filtered, µV'), t('Mains noise')]) headRow.append(el('th', null, title));
thead.append(headRow);
table.append(thead, tbody);
details.append(table);
tableCard.append(details);
$('#right').append(tableCard);
// In the panels' order: the brain first.
const tableOrder = GROUPS.filter((group) => group.exg).flatMap((group) => group.traces);
const tableRows = tableOrder.map((trace) => {
  const tr = el('tr');
  for (let i = 0; i < 6; i++) tr.append(el('td', null, i ? '–' : NAMES[trace]));
  tbody.append(tr);
  return tr;
});
function fillTable() {
  tableOrder.forEach((trace, i) => {
    const cells = tableRows[i].children, row = view.quality ? view.quality[trace] : null;
    const status = row ? STATUS[row[0]] : null;
    cells[1].textContent = '';
    if (status) cells[1].append(el('span', 'ic ' + status[1], status[0]), document.createTextNode(said(status[2])));
    else cells[1].textContent = '–';
    cells[1].title = status ? said(status[3]) : '';
    cells[2].textContent = row && row[1] === row[1] ? (row[1] / 1000).toFixed(2) : '–';
    cells[3].textContent = row && row[2] === row[2] ? fmt(row[2]) : '–';
    cells[4].textContent = row && row[3] === row[3] ? fmt(row[3]) : '–';
    cells[5].textContent = row && row[4] >= 0 ? Math.round(row[4] * 100) + ' %' : '–';
  });
}

// ------------------------------------------------------------------ what is in force
/** The filter controls, the notes and the titles, from the last CONFIG frame. */
function showConfig() {
  const config = view.config;
  const live = !!config && view.linked;
  selects.forEach((select, field) => {
    select.disabled = !live;
    if (config) select.value = String(config[1 + field]);
  });
  const option = (field) => (config ? shown(SETTINGS[field].options[config[1 + field]]) : '');
  notes.eeg.textContent = config ? option(SET_EEG_FILTER) + ' · ' + option(SET_EEG_REGION) : '';
  notes.emg.textContent = option(SET_EMG_MODE);
  notes.eog.textContent = config ? t('10 Hz low-pass') : '';
  notes.eda.textContent = config ? t('3 Hz low-pass') : '';
  notes.pulse.textContent = config ? '0.5–4 Hz' : '';
  outsTitle.textContent = t('Outputs') + (config ? ', ' + option(SET_RANGE) : '');
  panels.forEach((panel) => panel.say());
}

const banner = $('#banner');
let bannerText = null;
function showBanner(kind, text) {
  if (text === bannerText) return;
  bannerText = text;
  banner.textContent = '';
  banner.hidden = !text;
  if (text) banner.append(el('span', 'ic ' + kind, kind === 'crit' ? '■' : kind === 'warn' ? '▲' : '●'), el('span', null, text));
}

function connLine() {
  const conn = $('#conn');
  conn.textContent = '';
  const say = (kind, glyph, strong, rest) => conn.append(el('span', 'ic ' + kind, glyph), el('b', null, strong), document.createTextNode(rest || ''));
  const now = performance.now();
  if (!view.linked) {
    // A first attempt is given a moment before the page says it is alone.
    if (view.lostSince && now - view.lostSince > 3000) {
      showBanner('crit', t('This page has lost FastShaders. If FastShaders was closed, open it and choose Signals… on the Galea node again: this page cannot find a FastShaders that was started later.'));
      say('crit', '■', t('FastShaders is not answering'));
    }
    return;
  }
  if (!view.session) {
    showBanner('warn', t('Nothing is streaming. Press the light on the Galea node in FastShaders.'));
    const why = END_WORDS.get(view.end);
    say('warn', '▲', t('Not connected'), why ? ' · ' + said(why) : '');
    return;
  }
  const simulated = !!view.config && view.config[0] === SOURCE_SIMULATED;
  showBanner('good', simulated && view.state === STATE_STREAMING ? t('Simulated signals, not a headset. A few channels are faulty on purpose, to show each status.') : '');
  let rest = '';
  if (view.state === STATE_STREAMING && view.pps === view.pps) rest += ' · ' + t('{n} packets/s').replace('{n}', String(Math.round(view.pps)));
  if (view.battery >= 0) rest += ' · ' + t('battery {n} %').replace('{n}', String(Math.round(view.battery)));
  if (view.state === STATE_STREAMING) say('good', '●', view.paused ? t('Paused') : simulated ? t('Simulated signals') : t('Streaming'), rest);
  else if (view.state === STATE_SILENT) say('warn', '▲', t('No data arriving'), rest);
  else if (view.state === STATE_CONNECTING) say('warn', '▲', t('Connecting…'), rest);
  else if (view.state === STATE_SEARCHING) say('warn', '▲', t('Searching for the headset…'), rest);
  else say('warn', '▲', t('Not connected'), rest);
}
setInterval(connLine, 500);

// ------------------------------------------------------------------ go
let frame = 0;
function loop() {
  panels.forEach((panel) => panel.draw());
  if (++frame % 2 === 0) drawOutputs();
  requestAnimationFrame(loop);
}
showConfig();
connLine();
requestAnimationFrame(loop);
connect();
