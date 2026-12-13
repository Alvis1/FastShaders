'use strict';
/*
 * The Galea signal page's script (galea_view.rs serves it, compiled in).
 *
 * It reads one long response of binary frames and draws them as one band per
 * signal group: the group's filters, the outputs it makes (what the node's
 * sockets hold) and a trace row per sensor. A click on a row opens that
 * sensor's numbers and a larger trace at the bottom. The rows are as tall as
 * the window allows, so the whole list is in sight where it can be.
 *
 * It may ask for one of the Galea node's six filter settings to change, with
 * two bytes, or for the node's unwired sockets to be shown or hidden, with
 * four; FastShaders decides. It can start nothing, remove no wire and reach
 * nothing else: the page's policy allows its own two files and its own
 * server. What is folded or picked here is this page's alone and is
 * forgotten with it.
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
  "Settings": "Iestatījumi",
  "Close": "Aizvērt",
  "Show or hide the rows": "Rādīt vai paslēpt rindas",
  "Numbers and a larger trace": "Skaitļi un lielāka līkne",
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
  "One row per sensor, the newest value on the right, each row with its own scale. Point at a trace to read a value; click a row for that sensor’s numbers and a larger trace. Raw shows what the filters take out.": "Katram sensoram sava rinda, jaunākā vērtība ir labajā pusē, un katrai rindai ir sava skala. Novietojiet rādītāju uz līknes, lai nolasītu vērtību; noklikšķiniet uz rindas, lai redzētu šī sensora skaitļus un lielāku līkni. “Nefiltrēts” parāda, ko filtri noņem.",
  "Each electrode over the last second": "Katrs elektrods pēdējās sekundes laikā",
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
  "{a} to {b}": "no {a} līdz {b}",
  "Sockets": "Ligzdas",
  "Show socket": "Rādīt ligzdu",
  "Show this output as a socket on the Galea node.": "Rādīt šo izeju kā ligzdu mezglā “Galea”.",
  "Show or hide all of this group’s sockets on the Galea node. A socket with a wire stays.": "Rādīt vai paslēpt visas šīs grupas ligzdas mezglā “Galea”. Ligzda ar savienojumu paliek.",
  "This socket has a wire, so it stays. Only the node’s menu in FastShaders can remove its wires.": "Šai ligzdai ir savienojums, tāpēc tā paliek. Savienojumus var noņemt tikai mezgla izvēlnē programmā FastShaders.",
  "Use sensor": "Izmantot sensoru",
  "Use this sensor: the outputs are made from it. Its trace and its health are shown either way.": "Izmantot šo sensoru: no tā veido izejas. Tā līkni un stāvokli rāda jebkurā gadījumā.",
  "X1–X6 feed no output, so there is nothing to switch.": "Ieejas X1–X6 nedod datus nevienai izejai, tāpēc šeit nav ko pārslēgt.",
  "Use all or none of this group’s sensors.": "Izmantot visus vai nevienu no šīs grupas sensoriem.",
  "{n} of {m} sensors are used": "Izmanto {n} no {m} sensoriem",
  "None of the sensors this output is made from is used, so it reads 0.": "Netiek izmantots neviens no sensoriem, no kuriem veido šo izeju, tāpēc tā rāda 0."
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
  [FRAME_CONFIG, 20],
  [FRAME_IDLE, 1],
]);
const STATE_SEARCHING = 1, STATE_CONNECTING = 2, STATE_STREAMING = 3, STATE_SILENT = 4;
/** Every output's bit in a mask: bit i is the i-th value of a VALUES frame. */
const OUTPUT_MASK = (1 << OUTPUT_COUNT) - 1;
/** The first byte of a request for the sockets: galea.rs `ASK_SOCKETS`. */
const ASK_SOCKETS = 16;
/** The first byte of a request for the sensors the outputs are made from:
 *  galea.rs `ASK_SENSORS`. Four bytes follow, the sensors left OUT. */
const ASK_SENSORS = 17;
/** Every sensor an output is made from, a bit per trace in a SIGNALS frame's
 *  order: all but X1–X6 (galea.rs `SENSOR_MASK`). */
const SENSOR_MASK = 0x703ffff;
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
/** The band a setting's control sits in. The other three settings act on the
 *  whole stream and sit in the top bar. */
const SETTING_BAND = new Map([[SET_EEG_FILTER, 'eeg'], [SET_EEG_REGION, 'eeg'], [SET_EMG_MODE, 'emg']]);
const MAINS_HZ = [50, 60, 0];
/** "Light" alone would be a lamp; the smoothing preset is shown by this word. */
const SHOWN_AS = new Map([[T('Light smoothing'), LANG === 'lv' ? 'Viegla' : 'Light']]);
const shown = (text) => SHOWN_AS.get(text) || said(text);
/** The EEG electrodes of each region, as traces, in the EEG region setting's
 *  order (galea.rs `EegRegion::channels`): the band outputs average over the
 *  region's electrodes that are used. */
const REGION_TRACES = [
  [8, 9, 10, 11, 12, 13, 14, 15, 16, 17],
  [8, 9],
  [10, 11, 16],
  [12, 13, 17],
  [14, 15],
];
/** The traces each output is made from, in a VALUES frame's order; null is
 *  the EEG region's electrodes. With none of them used, the output reads 0. */
const OUTPUT_TRACES = [
  null, null, null, null, null, null,
  [0, 1, 2, 3, 6, 7], [0], [1], [2], [3], [6], [7],
  [5], [4], [5],
  [25], [25],
  [24], [24], [24],
  [26],
];

// Electrode sites and abbreviations: never translated. A SIGNALS frame's order.
const NAMES = [
  'EMG 1', 'EMG 2', 'EMG 3', 'EMG 4', 'EOG H', 'EOG V', 'EMG 5', 'EMG 6',
  'F1', 'F2', 'C3', 'C4', 'P3', 'P4', 'O1', 'O2', 'Cz', 'Pz',
  'X1', 'X2', 'X3', 'X4', 'X5', 'X6',
  'PPG', 'EDA', 'Gyro',
];
/** The bands, top to bottom: a signal group's sensors, and how they are drawn.
 *  `filter` is what the Filtered trace went through; `exg` marks electrode
 *  channels, which also have a raw trace and health numbers. */
const GROUPS = [
  { id: 'eeg', label: T('EEG (brain)'), color: 's1', min: 10, unit: 'µV', mode: 'centred', filter: '1–40 Hz', exg: true, traces: [8, 9, 10, 11, 12, 13, 14, 15, 16, 17] },
  { id: 'emg', label: T('EMG (facial muscles)'), color: 's2', min: 10, unit: 'µV', mode: 'centred', filter: '20–120 Hz', exg: true, traces: [0, 1, 2, 3, 6, 7] },
  { id: 'eog', label: T('EOG (eyes)'), color: 's3', min: 25, unit: 'µV', mode: 'centred', filter: '0.3–10 Hz', exg: true, traces: [4, 5] },
  { id: 'eda', label: T('EDA (skin conductance)'), color: 's4', min: 0.1, unit: 'µS', mode: 'range', filter: T('3 Hz low-pass'), exg: false, traces: [25] },
  { id: 'pulse', label: T('Pulse (PPG)'), color: 's5', min: 2, unit: '', mode: 'centred', filter: '0.5–4 Hz', exg: false, traces: [24] },
  { id: 'motion', label: T('Head motion'), color: 's6', min: 20, unit: '°/s', mode: 'zero', filter: '', exg: false, traces: [26] },
  { id: 'extra', label: T('Extra inputs X1–X6'), color: 'ink2', min: 10, unit: 'µV', mode: 'centred', filter: '20–120 Hz', exg: true, traces: [18, 19, 20, 21, 22, 23] },
];
/** The outputs in a VALUES frame's order, by the band that shows them.
 *  `note` is the fixed filter of a group that has no filter setting. */
const OUTPUT_GROUPS = [
  { id: 'eeg', note: '', outputs: [
    ['Delta', T('share of 1–4 Hz power; also movement')],
    [T('Theta'), T('share of 4–8 Hz power')],
    [T('Alpha'), T('8–13 Hz; rises when you close your eyes')],
    ['Beta', T('share of 13–30 Hz power')],
    ['Gamma', T('30–40 Hz; picks up muscle noise too')],
    [T('Engagement'), T('beta / (alpha + theta)')],
  ] },
  { id: 'emg', note: '', outputs: [
    ['EMG', T('the strongest site: clench your jaw, raise your brows')],
    ['EMG 1', 1], ['EMG 2', 2], ['EMG 3', 3], ['EMG 4', 4], ['EMG 5', 5], ['EMG 6', 6],
  ] },
  { id: 'eog', note: T('10 Hz low-pass'), outputs: [
    [T('Blink'), T('a short pulse that fades')],
    ['EOG H', T('left and right; rests at the middle')],
    ['EOG V', T('up and down; rests at the middle')],
  ] },
  { id: 'eda', note: T('3 Hz low-pass'), outputs: [
    [T('EDA level'), T('slow arousal level, over minutes')],
    [T('EDA response'), T('a startle or a deep breath: a bump after 1–3 s')],
  ] },
  { id: 'pulse', note: '0.5–4 Hz', outputs: [
    [T('Heart rate'), T('40–180 beats a minute')],
    [T('Beat'), T('a pulse on every heartbeat')],
    [T('Beat phase'), T('ramps from 0 to 1 between beats')],
  ] },
  { id: 'motion', note: '', outputs: [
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
/** A share: a number held between 0 and 1. */
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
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
  shown: 0,             // the outputs the node shows, a mask
  wired: 0,             // the outputs that carry a wire, a mask
  sensorsOff: 0,        // the sensors the outputs are not made from, a mask
  quality: null,        // per EXG channel [status, offset, raw, filtered, share]
  raw: false,
  paused: false,
  win: 10,
};

// Nothing is drawn again until something it shows has changed.
let stale = true, outStale = true;
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { K = readTokens(); stale = true; outStale = true; });

function signalGap() {
  if (sig.gap) return;
  stale = true;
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
  outStale = true;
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
      if (state !== STATE_STREAMING && view.quality) { view.quality = null; showHealth(); }
      break;
    }
    case FRAME_VALUES: {
      view.session = true;
      for (let i = 0; i < OUTPUT_COUNT; i++) out.last[i] = finite(data.getFloat32(1 + 4 * i, true));
      outStale = true;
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
      showHealth();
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
      stale = true;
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
      stale = true;
      break;
    }
    case FRAME_QUALITY: {
      const channels = [];
      for (let k = 0; k < EXG_COUNT; k++) {
        const fields = [];
        for (let f = 0; f < QUALITY_FIELDS; f++) fields.push(finite(data.getFloat32(1 + 4 * (k * QUALITY_FIELDS + f), true)));
        channels.push(fields);
      }
      view.quality = channels;
      showHealth();
      break;
    }
    case FRAME_CONFIG: {
      const config = [data.getUint8(1)];
      for (let i = 0; i < SETTINGS.length; i++) {
        const value = data.getUint8(2 + i);
        config.push(value < SETTINGS[i].options.length ? value : 0);
      }
      view.shown = data.getUint32(2 + SETTINGS.length, true) & OUTPUT_MASK;
      view.wired = data.getUint32(6 + SETTINGS.length, true) & OUTPUT_MASK;
      view.sensorsOff = data.getUint32(10 + SETTINGS.length, true) & SENSOR_MASK;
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
  showHealth();
  setTimeout(connect, 1500);
}
// The app sends a frame at least once a second; four silent seconds are a
// stream that hangs.
setInterval(() => {
  if (view.linked && stopStream && performance.now() - view.lastBytes > 4000) stopStream();
}, 1000);

/** Ask FastShaders to change the node: a filter `[field, value]`, the
 *  sockets `[ASK_SOCKETS, mask in three bytes]` or the sensors
 *  `[ASK_SENSORS, mask of the sensors left out in four bytes]`. Whole numbers
 *  of a fixed length, nothing else. The page shows the change once the app's CONFIG
 *  frame confirms it. */
let asked = 0;
async function ask(bytes) {
  const mine = ++asked;
  try {
    await fetch('set', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: new Uint8Array(bytes),
    });
  } catch (_) {
    // Shown below: the control goes back to what is in force.
  }
  // Not confirmed in time (refused, or the app is busy): what is in force.
  setTimeout(() => { if (mine === asked) showConfig(); }, 1500);
}

// ------------------------------------------------------------------ the top bar
document.documentElement.lang = LANG;
document.title = t('Galea signals');
$('#title').textContent = t('Galea signals');
const bar = $('#bar'), conn = $('#conn'), main = $('#main');
/** What the rows are, for whoever points at the switch or at the time axis. */
const TRACES_HINT = t('One row per sensor, the newest value on the right, each row with its own scale. Point at a trace to read a value; click a row for that sensor’s numbers and a larger trace. Raw shows what the filters take out.');
/** What a filter control changes. */
const SETTINGS_HINT = t('The Galea node’s own settings. A change made here changes the node in FastShaders, and so what the shader gets.') + ' ' + t('They can be changed while signals are arriving.');

const pauseBtn = el('button', null, t('Pause'));
pauseBtn.setAttribute('aria-pressed', 'false');
pauseBtn.title = t('Space');
const seg = el('span', 'seg');
seg.setAttribute('role', 'group');
seg.setAttribute('aria-label', t('Trace type'));
seg.title = TRACES_HINT;
const filteredBtn = el('button', null, t('Filtered')), rawBtn = el('button', null, t('Raw'));
filteredBtn.setAttribute('aria-pressed', 'true');
rawBtn.setAttribute('aria-pressed', 'false');
seg.append(filteredBtn, rawBtn);
const winSelect = el('select');
winSelect.setAttribute('aria-label', t('Time window'));
winSelect.title = t('Time window');
for (const seconds of [5, 10, 20]) winSelect.append(new Option(seconds + ' s', String(seconds)));
winSelect.value = '10';

/** One control per setting, in a CONFIG frame's order. */
const selects = SETTINGS.map((setting, field) => {
  const select = el('select');
  select.title = SETTINGS_HINT;
  setting.options.forEach((option, value) => select.append(new Option(shown(option), String(value))));
  select.disabled = true;
  select.addEventListener('change', () => {
    const value = Number(select.value);
    if (Number.isInteger(value) && value >= 0 && value < setting.options.length) ask([field, value]);
  });
  return select;
});
/** A setting's control with its name in front of it. */
function labelled(field) {
  const label = el('label', null, said(SETTINGS[field].label) + ' ');
  label.append(selects[field]);
  return label;
}
// The settings of the whole stream: beside the other controls while the bar
// has room, behind one button when it has not.
const gear = el('button', 'gear', t('Settings') + ' ▾');
gear.setAttribute('aria-expanded', 'false');
const globals = el('div', 'globals');
const streamSettings = SETTINGS.map((_, field) => field).filter((field) => !SETTING_BAND.has(field));
for (const field of streamSettings) globals.append(labelled(field));
gear.title = streamSettings.map((field) => said(SETTINGS[field].label)).join(', ');
bar.append(pauseBtn, seg, winSelect, gear, globals);

/** The connection line changed while the stream settings were open. */
let barStale = false;
function setGlobalsOpen(open) {
  globals.classList.toggle('open', open);
  gear.setAttribute('aria-expanded', String(open));
  if (!open && barStale) foldBar();
}
gear.addEventListener('click', () => setGlobalsOpen(!globals.classList.contains('open')));
addEventListener('pointerdown', (event) => {
  if (globals.classList.contains('open') && !globals.contains(event.target) && event.target !== gear) setGlobalsOpen(false);
}, true);

/** The bar's two narrower forms. The connection line gets what the controls
 *  leave; when it would be cut short, or a control would go to a second
 *  line, the three stream settings go behind "Settings" (`fold`), and if
 *  that is not enough the title and the figures go too (`tight`). Measured
 *  from the text, never a fixed width: the Latvian words are longer. */
function foldBar() {
  barStale = false;
  bar.classList.remove('fold', 'tight');
  const cut = () => conn.scrollWidth > conn.clientWidth;
  const wrapped = (last) => last.offsetTop > pauseBtn.offsetTop + 8;
  if (cut() || wrapped(globals)) {
    bar.classList.add('fold');
    if (cut() || wrapped(gear)) bar.classList.add('tight');
  } else setGlobalsOpen(false);
}
// On the window's own resize event, which runs before the frame's layout:
// folding changes the bar's height and so the list's box, and from inside
// a ResizeObserver that change reaches the row fit a frame late (the
// browser reports it as a resize loop). The bar is as wide as the window.
let barWidth = 0;
addEventListener('resize', () => {
  if (innerWidth === barWidth) return;
  barWidth = innerWidth;
  foldBar();
});

function setPaused(paused) {
  view.paused = paused;
  pauseBtn.setAttribute('aria-pressed', String(paused));
  pauseBtn.textContent = paused ? t('Resume') : t('Pause');
  if (!paused) gap();
}
pauseBtn.addEventListener('click', () => setPaused(!view.paused));

// ------------------------------------------------------------------ a trace
// A row's height is chosen so the list fits the window: between these two,
// and when even the smallest does not fit, a readable one and a scrollbar.
const ROW_MAX = 40, ROW_MIN = 14, ROW_SCROLL = 22;
/** Every sensor row, top to bottom. */
const rows = [];
/** The sensor whose details are open, or null. */
let picked = null;
/** The trace the pointer is over: `{ plot, x, clientX, clientY }`, or null. */
let hover = null;

const plots = new Map();
const plotSizes = new ResizeObserver((entries) => {
  for (const entry of entries) {
    const plot = plots.get(entry.target);
    if (plot) plot.size(entry.contentRect.width, entry.contentRect.height);
  }
});
// A window moved to another screen keeps its size and changes its pixels.
addEventListener('resize', () => plots.forEach((plot) => plot.size(plot.w, plot.h)));

/** One sensor's trace on a canvas: its row's, or the larger one. */
class Plot {
  constructor(canvas, row) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.row = row;
    this.w = 0;
    this.h = 0;
    plots.set(canvas, this);
    plotSizes.observe(canvas);
    canvas.addEventListener('mousemove', (event) => {
      const box = canvas.getBoundingClientRect();
      hover = { plot: this, x: event.clientX - box.left - canvas.clientLeft, clientX: event.clientX, clientY: event.clientY };
      stale = true;
    });
    canvas.addEventListener('mouseleave', () => {
      if (hover && hover.plot === this) hover = null;
      stale = true;
    });
  }
  size(w, h) {
    const d = window.devicePixelRatio || 1;
    this.w = w;
    this.h = h;
    this.canvas.width = Math.max(1, Math.round(w * d));
    this.canvas.height = Math.max(1, Math.round(h * d));
    this.ctx.setTransform(d, 0, 0, d, 0, 0);
    stale = true;
  }
  draw() {
    const row = this.row, c = this.ctx, W = this.w, H = this.h;
    if (!row || W < 2 || H < 2) return;
    const raw = view.raw && row.group.exg;
    const lows = raw ? sig.rawLow : sig.low, highs = raw ? sig.rawHigh : sig.high, base = row.trace * COLS;
    const win = view.win, count = win * FRAME_HZ, every = win > 10 ? 2 : 1;
    c.clearRect(0, 0, W, H);
    c.lineWidth = 1; c.strokeStyle = K.grid;
    c.beginPath();
    for (let s = every; s < win; s += every) {
      const x = Math.round((1 - s / win) * W) + 0.5;
      c.moveTo(x, 0); c.lineTo(x, H);
    }
    c.stroke();
    const scale = row.scale;
    if (scale) {
      const lo = scale.lo, span = scale.hi - scale.lo, y0 = 1, yh = H - 2;
      const yOf = (v) => { const y = y0 + (1 - (v - lo) / span) * yh; return y < y0 ? y0 : y > y0 + yh ? y0 + yh : y; };
      c.strokeStyle = K[row.group.color]; c.lineWidth = H < 22 ? 1 : 1.5; c.lineJoin = 'round';
      c.beginPath();
      let pen = false, last = 0;
      for (let k = count - 1; k >= 0; k--) {
        const at = base + column(sig.head, k), a = lows[at], b = highs[at];
        if (!(a === a) || !(b === b)) { pen = false; continue; }
        const x = (1 - k / count) * W, ya = yOf(a), yb = yOf(b);
        // A column is a range: the line runs through both its ends, the
        // nearer one first.
        const first = !pen || Math.abs(ya - last) <= Math.abs(yb - last) ? ya : yb, second = first === ya ? yb : ya;
        if (pen) c.lineTo(x, first); else { c.moveTo(x, first); pen = true; }
        if (second !== first) c.lineTo(x, second);
        last = second;
      }
      c.stroke();
    }
    if (hover && hover.plot === this) {
      const x = Math.round(hover.x) + 0.5;
      c.strokeStyle = K.axis; c.lineWidth = 1;
      c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke();
    }
  }
}

/** The value under the pointer, beside it. */
const tip = el('div', 'tip');
document.body.append(tip);
function showTip() {
  const plot = hover ? hover.plot : null, row = plot ? plot.row : null;
  if (!row || plot.w < 2) { tip.style.display = 'none'; return; }
  const count = view.win * FRAME_HZ;
  const back = Math.min(count - 1, Math.max(0, Math.round((1 - hover.x / plot.w) * count)));
  const raw = view.raw && row.group.exg, at = row.trace * COLS + column(sig.head, back);
  const a = (raw ? sig.rawLow : sig.low)[at], b = (raw ? sig.rawHigh : sig.high)[at];
  const suffix = row.group.unit ? ' ' + row.group.unit : '';
  let reading = t('no data');
  if (a === a && b === b) {
    reading = fmt(a) === fmt(b) ? fmt(a) + suffix : t('{a} to {b}').replace('{a}', fmt(a)).replace('{b}', fmt(b)) + suffix;
  }
  tip.textContent = row.name + ' · ' + t('{t} s ago').replace('{t}', (back / FRAME_HZ).toFixed(2)) + ' · ' + reading;
  tip.style.display = 'block';
  const left = Math.max(4, Math.min(hover.clientX + 10, document.documentElement.clientWidth - tip.offsetWidth - 4));
  const top = Math.max(2, hover.clientY - 30);
  tip.style.transform = 'translate(' + Math.round(left) + 'px,' + Math.round(top) + 'px)';
}

/** A row's scale in words: `±17.1 µV`, or the range it is drawn over. */
function scaleText(row) {
  const scale = row.scale;
  if (!scale) return '';
  const suffix = row.group.unit ? ' ' + row.group.unit : '';
  return (scale.half !== undefined ? '±' + fmt(scale.half) : fmt(scale.lo) + '–' + fmt(scale.hi)) + suffix;
}

/** What was done to a group's signal before it was drawn. */
function traceNote(group) {
  if (view.raw && group.exg) return t('raw, offset removed for display');
  const parts = [];
  if (group.filter) parts.push(said(group.filter));
  const hz = group.exg && view.config ? MAINS_HZ[view.config[1 + SET_MAINS]] : 0;
  if (hz) parts.push(t('mains {n} Hz removed').replace('{n}', String(hz)));
  return parts.join(' · ');
}

// ------------------------------------------------------------------ the bands
/** Where each output group starts in a VALUES frame. */
const OUTPUT_AT = new Map();
OUTPUT_GROUPS.reduce((at, set) => { OUTPUT_AT.set(set.id, at); return at + set.outputs.length; }, 0);
/** Every output's cell: its place in a VALUES frame, its number and chart. */
const cells = [];
const SPARK_W = 36, SPARK_H = 16, CELL_W = 180, CELL_GAP = 12;
/** What a socket tick does, and why a wired one does not move. */
const SHOW_HINT = t('Show this output as a socket on the Galea node.');
const WIRED_HINT = t('This socket has a wire, so it stays. Only the node’s menu in FastShaders can remove its wires.');

/** A small chart's pixels, for the screen the window is on. */
function sizeCell(cell) {
  const d = window.devicePixelRatio || 1;
  cell.canvas.width = Math.round(SPARK_W * d);
  cell.canvas.height = Math.round(SPARK_H * d);
  cell.c.setTransform(d, 0, 0, d, 0, 0);
  outStale = true;
}
// A window moved to another screen keeps its size and changes its pixels.
addEventListener('resize', () => cells.forEach(sizeCell));

/** What a group makes: a cell per output, with its socket tick and the last
 *  ten seconds. */
function buildOutputs(band, set) {
  const group = band.group;
  const grid = el('div', 'outs');
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-label', t('Outputs'));
  if (set.note) grid.title = said(set.note);
  // As wide as its cells in one row (view.css `.outs`): the cells stay on
  // the head line while it has that much room, and go under it when not.
  grid.style.flexBasis = (set.outputs.length * CELL_W + (set.outputs.length - 1) * CELL_GAP) + 'px';
  set.outputs.forEach(([label, hint], i) => {
    const cell = el('div', 'orow'), name = el('label', 'name'), canvas = el('canvas'), value = el('span', 'val', '0.00');
    const tick = el('input');
    tick.type = 'checkbox';
    tick.disabled = true;
    tick.addEventListener('change', () => { countSockets(band); askSockets(); });
    name.append(tick, el('span', null, said(label)));
    name.title = typeof hint === 'number' ? t('site {n}').replace('{n}', String(hint)) : said(hint);
    canvas.title = t('What the node’s sockets hold. The small chart is the last 10 seconds.');
    canvas.setAttribute('role', 'meter');
    canvas.setAttribute('aria-label', said(label));
    canvas.setAttribute('aria-valuemin', '0');
    canvas.setAttribute('aria-valuemax', '1');
    cell.append(name, canvas, value);
    grid.append(cell);
    const entry = { at: OUTPUT_AT.get(set.id) + i, value, canvas, c: canvas.getContext('2d'), color: group.color, tick, el: cell, name, hint: name.title };
    sizeCell(entry);
    cells.push(entry);
    band.cells.push(entry);
  });
  return grid;
}

/** A band's tick for all its sockets, with how many are shown. */
function buildSocketsTick(band) {
  const label = el('label', 'otick');
  label.title = t('Show or hide all of this group’s sockets on the Galea node. A socket with a wire stays.');
  band.sockTick = el('input');
  band.sockTick.type = 'checkbox';
  band.sockTick.disabled = true;
  band.sockCount = el('span');
  label.append(band.sockTick, band.sockCount);
  // Some or none: all on. All: every socket without a wire off.
  band.sockTick.addEventListener('change', () => {
    const free = band.cells.filter((cell) => !cell.tick.disabled);
    const on = !free.every((cell) => cell.tick.checked);
    for (const cell of free) cell.tick.checked = on;
    countSockets(band);
    askSockets();
  });
  return label;
}

/** Ask for the sockets the ticks show: one request, so one undo step. */
function askSockets() {
  let mask = 0;
  for (const cell of cells) if (cell.tick.checked) mask |= 1 << cell.at;
  ask([ASK_SOCKETS, mask & 255, (mask >> 8) & 255, (mask >> 16) & 255]);
}

/** What a sensor tick does, and why X1–X6 have none that moves. */
const USE_HINT = t('Use this sensor: the outputs are made from it. Its trace and its health are shown either way.');
const EXTRA_HINT = t('X1–X6 feed no output, so there is nothing to switch.');
/** Why an output's cell is grey. */
const UNUSED_HINT = t('None of the sensors this output is made from is used, so it reads 0.');

/** Ask for the sensors the ticks leave out: one request, so one undo step. */
function askSensors() {
  let off = 0;
  for (const row of rows) if (row.choosable && !row.use.checked) off |= 1 << row.trace;
  ask([ASK_SENSORS, off & 255, (off >> 8) & 255, (off >> 16) & 255, (off >>> 24) & 255]);
}

/** A sensor row unticked is a thin line with no trace (or back). True when
 *  it changed, so the rows are fitted again. */
function setOff(row, off) {
  if (row.off === off) return false;
  row.off = off;
  row.el.classList.toggle('off', off);
  if (hover && hover.plot === row.plot) hover = null;
  stale = true;
  return true;
}

/** A sensor tick changed here: the row, its band and the outputs at once,
 *  then the request; the next CONFIG frame says what is in force. */
function sensorsTicked(band) {
  countSensors(band);
  showUnused();
  fit();
  askSensors();
}

/** A sensor: its tick, its name, how well it sits, its trace and the
 *  trace's scale. The name is the row's button; the tick is not part of it. */
function buildRow(band, trace) {
  const row = { trace, name: NAMES[trace], group: band.group, band, scale: null, status: null, off: false };
  row.choosable = (SENSOR_MASK & (1 << trace)) !== 0;
  row.el = el('div', 'srow');
  row.use = el('input');
  row.use.type = 'checkbox';
  row.use.disabled = true;
  row.use.title = row.choosable ? USE_HINT : EXTRA_HINT;
  row.use.setAttribute('aria-label', t('Use sensor') + ' ' + row.name);
  // A tick is not a pick: the row's click opens the details, the tick's does not.
  row.use.addEventListener('click', (event) => event.stopPropagation());
  row.use.addEventListener('change', () => {
    setOff(row, !row.use.checked);
    sensorsTicked(band);
  });
  const name = el('span', 'name', row.name), canvas = el('canvas');
  name.title = t('Numbers and a larger trace');
  name.tabIndex = 0;
  name.setAttribute('role', 'button');
  name.setAttribute('aria-pressed', 'false');
  name.setAttribute('aria-label', row.name);
  row.nameEl = name;
  row.glyph = el('span', 'ic');
  row.scaleEl = el('span', 'scale');
  row.el.append(row.use, name, row.glyph, canvas, row.scaleEl);
  row.plot = new Plot(canvas, row);
  row.el.addEventListener('click', () => pick(picked === row ? null : row));
  name.addEventListener('keydown', (event) => {
    if (event.target !== name) return;
    if (event.key === 'Enter' || event.key === ' ') {
      // Space on a row picks it; everywhere else it pauses.
      event.preventDefault();
      event.stopPropagation();
      pick(picked === row ? null : row);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const open = rows.filter((other) => !other.band.closed);
      const next = open[open.indexOf(row) + (event.key === 'ArrowDown' ? 1 : -1)];
      if (!next) return;
      event.preventDefault();
      next.nameEl.focus();
      if (picked) pick(next);
    }
  });
  rows.push(row);
  return row;
}

const bands = GROUPS.map((group) => {
  // The extra inputs feed no output: their rows start folded away.
  const band = { group, closed: group.id === 'extra', rows: [], cells: [], sockTick: null, sockCount: null };
  // The band's sensor tick: all, none or some of its sensors used.
  band.useTick = el('input');
  band.useTick.type = 'checkbox';
  band.useTick.disabled = true;
  band.useTick.title = group.id === 'extra' ? EXTRA_HINT : t('Use all or none of this group’s sensors.');
  band.useTick.setAttribute('aria-label', band.useTick.title);
  // Some or none: all on. All: all off.
  band.useTick.addEventListener('change', () => {
    const free = band.rows.filter((row) => row.choosable && !row.use.disabled);
    const on = !free.every((row) => row.use.checked);
    for (const row of free) {
      row.use.checked = on;
      setOff(row, !on);
    }
    sensorsTicked(band);
  });
  band.el = el('section', 'group');
  band.el.setAttribute('aria-label', said(group.label));
  band.head = el('div', 'ghead');
  const ident = el('span', 'ident'), swatch = el('span', 'sw');
  band.fold = el('button', 'tw');
  band.arrow = el('span', 'arrow');
  swatch.style.background = 'var(--' + group.color + ')';
  band.fold.append(band.arrow, swatch, el('b', null, said(group.label)));
  band.sum = el('span', 'sum');
  ident.append(band.useTick, band.fold, band.sum);
  const controls = el('span', 'gctl');
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', t('Filters'));
  SETTINGS.forEach((setting, field) => {
    if (SETTING_BAND.get(field) !== group.id) return;
    // A filter's choices say what it is; a region's "All" does not.
    if (field === SET_EEG_REGION) controls.append(labelled(field));
    else {
      selects[field].setAttribute('aria-label', said(setting.label));
      controls.append(selects[field]);
    }
  });
  band.note = el('span', 'fnote');
  controls.append(band.note);
  band.head.append(ident, controls);
  const set = OUTPUT_GROUPS.find((entry) => entry.id === group.id);
  if (set) band.head.append(buildSocketsTick(band), buildOutputs(band, set));
  const list = el('div', 'sensors');
  list.setAttribute('role', 'group');
  list.setAttribute('aria-label', t('Signals'));
  for (const trace of group.traces) {
    const row = buildRow(band, trace);
    band.rows.push(row);
    list.append(row.el);
  }
  band.el.append(band.head, list);
  main.append(band.el);
  band.fold.addEventListener('click', () => { setClosed(band, !band.closed); fit(); });
  return band;
});

/** Each trace's row. */
const ROW_AT = [];
for (const row of rows) ROW_AT[row.trace] = row;

function setClosed(band, closed) {
  band.closed = closed;
  band.el.classList.toggle('closed', closed);
  band.fold.setAttribute('aria-expanded', String(!closed));
  band.arrow.textContent = closed ? '▸' : '▾';
  if (hover && hover.plot.row && hover.plot.row.band === band && hover.plot !== big) hover = null;
  stale = true;
}

// One time axis for every row, under the traces.
const ticks = el('div', 'ticks'), axis = el('div', 'axis');
axis.title = TRACES_HINT;
axis.append(el('span'), el('span'), el('span'), ticks, el('span', 'pad'));
main.append(axis);
function showAxis() {
  ticks.textContent = '';
  const win = view.win;
  for (let s = 0; s < win; s += win / 5) {
    const tick = el('span', s ? 'tick' : 'tick now', s ? '−' + s + ' s' : t('now'));
    tick.style.right = (s / win) * 100 + '%';
    ticks.append(tick);
  }
}

/** The tallest rows with which the whole list is in sight. */
let reveal = false;
function fit() {
  const root = document.documentElement.style;
  // Trying a smaller row makes the list shorter for a moment, and the
  // browser then moves a list scrolled to its end: it is put back after.
  const top = main.scrollTop;
  const fits = (h) => { root.setProperty('--rowh', h + 'px'); return main.scrollHeight <= main.clientHeight; };
  if (!fits(ROW_MAX)) {
    if (fits(ROW_MIN)) {
      let lo = ROW_MIN, hi = ROW_MAX;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (fits(mid)) lo = mid; else hi = mid;
      }
      fits(lo);
    } else fits(ROW_SCROLL);
  }
  if (main.scrollTop !== top) main.scrollTop = top;
  if (reveal && picked) picked.el.scrollIntoView({ block: 'nearest' });
  reveal = false;
}
// The list's own box changes with the window, the banner and the details;
// a head line changes when its controls wrap. Nothing here changes either.
const fitter = new ResizeObserver(fit);
fitter.observe(main);
bands.forEach((band) => fitter.observe(band.head));

/** Twice a second: each row's scale, from what is on screen. */
function rescale() {
  const count = view.win * FRAME_HZ;
  for (const row of rows) {
    const group = row.group, raw = view.raw && group.exg;
    const lows = raw ? sig.rawLow : sig.low, highs = raw ? sig.rawHigh : sig.high, base = row.trace * COLS;
    let lo = Infinity, hi = -Infinity;
    const sizes = [];
    for (let k = 0; k < count; k += 2) {
      const at = base + column(sig.head, k), a = lows[at], b = highs[at];
      if (!(a === a) || !(b === b)) continue;
      if (a < lo) lo = a;
      if (b > hi) hi = b;
      sizes.push(Math.max(Math.abs(a), Math.abs(b)));
    }
    if (!sizes.length) row.scale = null;
    else if (group.mode === 'centred') {
      sizes.sort((x, y) => x - y);
      const half = Math.max(group.min, 1.6 * sizes[Math.floor(sizes.length * 0.98)]);
      row.scale = { lo: -half, hi: half, half };
    } else {
      const pad = Math.max((hi - lo) * 0.12, group.min / 2 - (hi - lo) / 2);
      row.scale = group.mode === 'zero' ? { lo: 0, hi: Math.max(hi + pad, group.min) } : { lo: lo - pad, hi: hi + pad };
    }
    row.scaleEl.textContent = scaleText(row);
  }
  bigScale.textContent = picked ? scaleText(picked) : '';
  stale = true;
}
setInterval(rescale, 500);

function drawOutputs() {
  const fixed = !view.config || view.config[1 + SET_RANGE] === 0;
  for (const o of cells) {
    const c = o.c, i = o.at;
    // In raw units an output has no fixed range: it is drawn over what it held.
    let lo = 0, hi = 1;
    if (!fixed) {
      lo = Infinity; hi = -Infinity;
      for (let k = 0; k < SPARK_COLS; k++) {
        const v = out.v[i * COLS + column(out.head, k)];
        if (v === v) { if (v < lo) lo = v; if (v > hi) hi = v; }
      }
      if (!(lo <= hi)) { lo = 0; hi = 1; }
      if (hi - lo < 1e-6) { hi = lo + 1; }
    }
    const v = view.session ? out.last[i] : 0;
    const share = clamp01((v - lo) / (hi - lo));
    o.value.textContent = fixed ? v.toFixed(2) : fmt(v);
    o.canvas.setAttribute('aria-valuenow', share.toFixed(2));
    // One small chart is the history and the meter: the line is the last
    // ten seconds, the bar at its right end is the value now.
    const floor = SPARK_H - 1.5, rise = SPARK_H - 3, lineW = SPARK_W - 4, colour = K[o.color];
    c.clearRect(0, 0, SPARK_W, SPARK_H);
    c.strokeStyle = K.grid; c.lineWidth = 1;
    c.beginPath(); c.moveTo(0, SPARK_H - 0.5); c.lineTo(SPARK_W, SPARK_H - 0.5); c.stroke();
    const line = new Path2D(), area = new Path2D();
    let pen = false, lastX = 0;
    for (let k = SPARK_COLS - 1; k >= 0; k--) {
      const value = out.v[i * COLS + column(out.head, k)];
      if (!(value === value)) {
        if (pen) area.lineTo(lastX, floor);
        pen = false;
        continue;
      }
      const x = (1 - k / (SPARK_COLS - 1)) * lineW + 0.5;
      const y = floor - clamp01((value - lo) / (hi - lo)) * rise;
      if (pen) { line.lineTo(x, y); area.lineTo(x, y); } else { line.moveTo(x, y); area.moveTo(x, floor); area.lineTo(x, y); pen = true; }
      lastX = x;
    }
    if (pen) area.lineTo(lastX, floor);
    c.fillStyle = colour;
    c.globalAlpha = 0.22; c.fill(area); c.globalAlpha = 1;
    c.strokeStyle = colour; c.lineWidth = 1.2; c.lineJoin = 'round'; c.stroke(line);
    c.fillRect(SPARK_W - 2.5, floor - share * rise, 2.5, share * rise + 1);
  }
}

// ------------------------------------------------------------------ one sensor's details
const insp = $('#insp');
const inspName = el('span', 'id'), inspGroup = el('span', 'dim'), inspStatus = el('span'), inspWhy = el('span', 'dim'), inspNums = el('span', 'nums');
inspNums.title = t('Each electrode over the last second');
/** Offset, raw spread, filtered spread and mains share: the value of each. */
const numCells = [t('Offset, mV'), t('Raw, µV'), t('Filtered, µV'), t('Mains noise')].map((label) => {
  const pair = el('span', null, label), value = el('b', null, '–');
  pair.append(value);
  inspNums.append(pair);
  return value;
});
const inspHead = el('div', 'ihead'), closeBtn = el('button', 'x', '×');
closeBtn.title = t('Close') + ' (Esc)';
closeBtn.setAttribute('aria-label', t('Close'));
inspHead.append(inspName, inspGroup, inspStatus, inspWhy, inspNums);
const bigRow = el('div', 'bigrow'), bigCanvas = el('canvas'), bigScale = el('span', 'scale');
bigRow.append(bigCanvas, bigScale);
insp.append(inspHead, closeBtn, bigRow);
const big = new Plot(bigCanvas, null);

/** The details of the picked sensor, from the last health frame. */
function showPicked() {
  const row = picked;
  if (!row) return;
  const health = view.quality && row.trace < EXG_COUNT ? view.quality[row.trace] : null, status = row.status;
  const note = traceNote(row.group);
  inspName.textContent = row.name;
  inspGroup.textContent = said(row.group.label) + (note ? ' · ' + note : '');
  inspStatus.textContent = '';
  if (status) inspStatus.append(el('span', 'ic ' + status[1], status[0]), document.createTextNode(said(status[2])));
  inspWhy.textContent = status ? said(status[3]) : '';
  // Only an electrode channel has these numbers.
  inspNums.hidden = row.trace >= EXG_COUNT;
  numCells[0].textContent = health && health[1] === health[1] ? (health[1] / 1000).toFixed(2) : '–';
  numCells[1].textContent = health && health[2] === health[2] ? fmt(health[2]) : '–';
  numCells[2].textContent = health && health[3] === health[3] ? fmt(health[3]) : '–';
  numCells[3].textContent = health && health[4] >= 0 ? Math.round(health[4] * 100) + ' %' : '–';
}

/** Open a sensor's details, or close them with null. */
function pick(row) {
  if (picked) {
    picked.el.classList.remove('sel');
    picked.nameEl.setAttribute('aria-pressed', 'false');
  }
  // The details take their room from the list: keep the picked row in sight.
  reveal = !!row && !picked;
  picked = row;
  big.row = row;
  insp.hidden = !row;
  if (row) {
    row.el.classList.add('sel');
    row.nameEl.setAttribute('aria-pressed', 'true');
    showPicked();
  }
  bigScale.textContent = row ? scaleText(row) : '';
  if (hover && hover.plot === big) hover = null;
  stale = true;
}
/** Close the details and give the keyboard back to the row they were of. */
function unpick() {
  const row = picked;
  if (!row) return;
  const held = insp.contains(document.activeElement) || document.activeElement === document.body;
  pick(null);
  if (held) row.nameEl.focus();
}
closeBtn.addEventListener('click', unpick);

addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (globals.classList.contains('open')) { setGlobalsOpen(false); gear.focus(); }
    else unpick();
    return;
  }
  if (event.code !== 'Space' || event.repeat) return;
  const active = document.activeElement;
  if (active && /^(SELECT|INPUT|BUTTON|SUMMARY)$/.test(active.tagName)) return;
  event.preventDefault();
  setPaused(!view.paused);
});

function setRaw(raw) {
  view.raw = raw;
  rawBtn.setAttribute('aria-pressed', String(raw));
  filteredBtn.setAttribute('aria-pressed', String(!raw));
  showConfig();
  rescale();
}
rawBtn.addEventListener('click', () => setRaw(true));
filteredBtn.addEventListener('click', () => setRaw(false));
winSelect.addEventListener('change', () => {
  const seconds = Number(winSelect.value);
  view.win = seconds === 5 || seconds === 20 ? seconds : 10;
  showAxis();
  rescale();
});

// ------------------------------------------------------------------ what is in force
/** How well each sensor sits, on its row and counted on its band's head. */
function showHealth() {
  for (const row of rows) {
    const health = view.quality && row.trace < EXG_COUNT ? view.quality[row.trace] : null;
    const status = (health && STATUS[health[0]]) || null;
    row.status = status;
    row.glyph.textContent = status ? status[0] : '';
    row.glyph.className = status ? 'ic ' + status[1] : 'ic';
    row.glyph.title = status ? said(status[2]) + ': ' + said(status[3]) : '';
    row.nameEl.setAttribute('aria-label', status ? row.name + ', ' + said(status[2]) : row.name);
  }
  for (const band of bands) countSensors(band);
  showPicked();
}

/** A band's head: its sensor tick (all, none or some, a dash), how many of
 *  its sensors are used, and how many of the used ones are in trouble —
 *  folded or not. An unused sensor keeps its own mark on its row. */
function countSensors(band) {
  const known = !!view.config;
  const choosable = band.rows.filter((row) => row.choosable);
  const used = choosable.filter((row) => row.use.checked).length, all = choosable.length;
  band.useTick.checked = known && all > 0 && used === all;
  band.useTick.indeterminate = known && used > 0 && used < all;
  band.useTick.disabled = choosable.every((row) => row.use.disabled);
  const lines = [];
  band.sum.textContent = '';
  if (all) {
    band.sum.append(document.createTextNode((known ? used : '–') + '/' + all));
    if (known) lines.push(t('{n} of {m} sensors are used').replace('{n}', String(used)).replace('{m}', String(all)));
  }
  for (const kind of ['warn', 'crit']) {
    const bad = band.rows.filter((row) => !row.off && row.status && row.status[1] === kind);
    if (!bad.length) continue;
    band.sum.append(el('span', 'ic ' + kind, bad[0].status[0]), document.createTextNode(String(bad.length)));
    for (const row of bad) lines.push(row.name + ': ' + said(row.status[2]));
  }
  band.sum.title = lines.join('\n');
}

/** Each sensor tick from the last CONFIG frame: used unless the node leaves
 *  it out. Nothing is ticked while nothing says what the node uses. */
function showSensors(live) {
  let moved = false;
  for (const row of rows) {
    const used = !!view.config && (view.sensorsOff & (1 << row.trace)) === 0;
    row.use.checked = row.choosable && used;
    row.use.disabled = !live || !row.choosable;
    if (setOff(row, row.choosable && !!view.config && !used)) moved = true;
  }
  for (const band of bands) countSensors(band);
  showUnused();
  if (moved) fit();
}

/** An output none of whose sensors is ticked reads 0: its cell is grey and
 *  its name says why. */
function showUnused() {
  const config = view.config;
  const region = config ? REGION_TRACES[config[1 + SET_EEG_REGION]] || REGION_TRACES[0] : null;
  for (const cell of cells) {
    const traces = OUTPUT_TRACES[cell.at] || region;
    const unused = !!config && !traces.some((trace) => ROW_AT[trace].use.checked);
    cell.el.classList.toggle('unused', unused);
    cell.name.title = cell.hint + (unused ? '\n' + UNUSED_HINT : '');
  }
}

/** A band's sockets tick: on, off or some (a dash), and the count beside it. */
function countSockets(band) {
  const known = !!view.config;
  const on = band.cells.filter((cell) => cell.tick.checked).length, all = band.cells.length;
  band.sockCount.textContent = t('Sockets') + ' ' + (known ? on : '–') + '/' + all;
  band.sockTick.checked = known && on === all;
  band.sockTick.indeterminate = known && on > 0 && on < all;
  band.sockTick.disabled = band.cells.every((cell) => cell.tick.disabled);
}

/** Each socket tick from the last CONFIG frame: shown, and locked on when
 *  it carries a wire. Nothing is ticked while nothing says what the node shows. */
function showSockets(live) {
  for (const cell of cells) {
    const bit = 1 << cell.at, wired = !!view.config && (view.wired & bit) !== 0;
    cell.tick.checked = !!view.config && (wired || (view.shown & bit) !== 0);
    cell.tick.disabled = !live || wired;
    cell.tick.title = wired ? WIRED_HINT : SHOW_HINT;
    cell.tick.setAttribute('aria-label', t('Show socket'));
    cell.el.classList.toggle('wired', wired);
  }
  for (const band of bands) if (band.sockTick) countSockets(band);
}

/** The filter controls, the socket ticks and each band's note, from the last
 *  CONFIG frame. */
function showConfig() {
  const config = view.config;
  const live = !!config && view.linked;
  selects.forEach((select, field) => {
    select.disabled = !live;
    if (config) select.value = String(config[1 + field]);
  });
  showSockets(live);
  showSensors(live);
  for (const band of bands) {
    const note = traceNote(band.group);
    band.note.textContent = note;
    // The note is not drawn in a narrow window: it is said here as well.
    band.fold.title = t('Show or hide the rows') + (note ? '\n' + note : '');
  }
  showPicked();
  stale = true;
  outStale = true;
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

let connKey = null;
/** The connection line: a mark, the state, and the figures after it. */
function sayConn(kind, glyph, strong, rest) {
  const key = kind + '\n' + strong + '\n' + rest;
  if (key === connKey) return;
  connKey = key;
  conn.textContent = '';
  if (strong) conn.append(el('span', 'ic ' + kind, glyph), el('b', null, strong), el('span', 'more', rest));
  // Measuring takes the bar's narrow form off for a moment: never under the
  // open stream settings, where a dropdown may be open. Closing them does it.
  if (globals.classList.contains('open')) barStale = true;
  else foldBar();
}
function connLine() {
  const now = performance.now();
  if (!view.linked) {
    // A first attempt is given a moment before the page says it is alone.
    if (view.lostSince && now - view.lostSince > 3000) {
      showBanner('crit', t('This page has lost FastShaders. If FastShaders was closed, open it and choose Signals… on the Galea node again: this page cannot find a FastShaders that was started later.'));
      sayConn('crit', '■', t('FastShaders is not answering'), '');
    } else sayConn('', '', '', '');
    return;
  }
  if (!view.session) {
    showBanner('warn', t('Nothing is streaming. Press the light on the Galea node in FastShaders.'));
    const why = END_WORDS.get(view.end);
    sayConn('warn', '▲', t('Not connected'), why ? ' · ' + said(why) : '');
    return;
  }
  const simulated = !!view.config && view.config[0] === SOURCE_SIMULATED;
  showBanner('good', simulated && view.state === STATE_STREAMING ? t('Simulated signals, not a headset. A few channels are faulty on purpose, to show each status.') : '');
  let rest = '';
  if (view.state === STATE_STREAMING && view.pps === view.pps) rest += ' · ' + t('{n} packets/s').replace('{n}', String(Math.round(view.pps)));
  if (view.battery >= 0) rest += ' · ' + t('battery {n} %').replace('{n}', String(Math.round(view.battery)));
  if (view.state === STATE_STREAMING) sayConn('good', '●', view.paused ? t('Paused') : simulated ? t('Simulated signals') : t('Streaming'), rest);
  else if (view.state === STATE_SILENT) sayConn('warn', '▲', t('No data arriving'), rest);
  else if (view.state === STATE_CONNECTING) sayConn('warn', '▲', t('Connecting…'), rest);
  else if (view.state === STATE_SEARCHING) sayConn('warn', '▲', t('Searching for the headset…'), rest);
  else sayConn('warn', '▲', t('Not connected'), rest);
}
setInterval(connLine, 500);

// ------------------------------------------------------------------ go
let frame = 0;
function loop() {
  if (stale) {
    stale = false;
    for (const row of rows) if (!row.band.closed && !row.off) row.plot.draw();
    if (picked) big.draw();
    showTip();
  }
  if (++frame % 2 === 0 && outStale) {
    outStale = false;
    drawOutputs();
  }
  requestAnimationFrame(loop);
}
bands.forEach((band) => setClosed(band, band.closed));
showAxis();
showConfig();
showHealth();
connLine();
foldBar();
fit();
requestAnimationFrame(loop);
connect();
