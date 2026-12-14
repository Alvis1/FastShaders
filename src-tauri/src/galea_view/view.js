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
 * two bytes, for the node's unwired sockets to be shown or hidden, with four,
 * for the sensors its outputs are made from, with five, or for a group's
 * frequency band, with six; FastShaders decides. It can start nothing, remove
 * no wire and reach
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
  "{band} + blink removal": "{band} + mirkšķu noņemšana",
  "All": "Visi",
  "Frontal": "Pieres",
  "Central": "Centrālais",
  "Parietal": "Paura",
  "Occipital": "Pakauša",
  "{band} envelope": "{band} apliecēja",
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
  "{hz} Hz low-pass": "{hz} Hz zemfrekvenču filtrs",
  "Custom: {band}": "Sava josla: {band}",
  "Custom band…": "Sava frekvenču josla…",
  "Frequency band": "Frekvenču josla",
  "From, Hz": "No, Hz",
  "To, Hz": "Līdz, Hz",
  "From 0 to {top} Hz, at least 1 Hz apart, one decimal at most": "No 0 līdz {top} Hz, robežas vismaz 1 Hz attālumā, ne vairāk kā viens cipars aiz punkta",
  "Changed from the default": "Atšķiras no noklusējuma",
  "Back to the default band": "Atpakaļ uz noklusējuma joslu",
  "Its frequencies are outside the EEG band, so it reads close to 0.": "Tās frekvences ir ārpus EEG joslas, tāpēc tā rāda gandrīz 0.",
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
  "None of the sensors this output is made from is used, so it reads 0.": "Netiek izmantots neviens no sensoriem, no kuriem veido šo izeju, tāpēc tā rāda 0.",
  "EEG avg": "EEG vid.",
  "Write it as {s} − 30% EOG V + 10% C3": "Rakstiet tā: {s} − 30% EOG V + 10% C3",
  "The left side can only be {s}.": "Kreisajā pusē var būt tikai {s}.",
  "Name the signal after its share, as 30% EOG V.": "Aiz daļas uzrakstiet signāla nosaukumu, piemēram, 30% EOG V.",
  "“{x}” is not a signal. Write a sensor’s name as the list shows it, or EEG avg.": "“{x}” nav signāls. Rakstiet sensora nosaukumu tā, kā to rāda saraksts, vai EEG vid.",
  "{s} cannot take a share of itself.": "{s} nevar ņemt daļu pats no sevis.",
  "{x} is there twice.": "{x} ir uzrakstīts divreiz.",
  "Whole percents only, as 32%.": "Tikai veseli procenti, piemēram, 32%.",
  "0 % does nothing: leave it out.": "0 % neko nemaina: izlaidiet to.",
  "At most 200 % a signal.": "Ne vairāk kā 200 % no katra signāla.",
  "At most 4 signals.": "Ne vairāk kā 4 signāli.",
  "Compensation": "Kompensācija",
  "A share of other signals added or taken away before any filter, to take out what leaks into this sensor. A change made here changes the node in FastShaders.": "Citu signālu daļa, ko pieskaita vai atņem pirms jebkura filtra, lai noņemtu to, kas no tiem iekļūst šajā sensorā. Ja to maina šeit, mainās arī mezgls programmā FastShaders.",
  "The same rows as one line, as F1 − 30% EOG V + 10% C3. Enter applies it.": "Tās pašas rindas kā viena formula, piemēram, F1 − 30% EOG V + 10% C3. Nospiediet Enter, lai to piemērotu.",
  "As a formula": "Kā formula",
  "+ Add a signal": "+ Pievienot signālu",
  "Average reference": "Vidējā atsauce",
  "Clear": "Notīrīt",
  "Add a row: 10 % of another signal taken away. Then set the share.": "Pievienot rindu, kas atņem 10 % cita signāla. Pēc tam iestatiet daļu.",
  "Take away the mean of the EEG sensors in use: what all of them pick up.": "Atņemt izmantoto EEG sensoru vidējo: to, ko uztver visi sensori.",
  "Give every other used sensor of this group these rows, without the EOG rows: each sensor picks up the eyes differently. A sensor never takes a share of itself.": "Iestatīt šīs rindas arī pārējiem izmantotajiem šīs grupas sensoriem, bez EOG rindām: katrs sensors acu kustības uztver citādi. Sensors nekad neņem daļu pats no sevis.",
  "Remove this sensor’s compensation.": "Noņemt šī sensora kompensāciju.",
  "Share, %": "Daļa, %",
  "Minus takes away, plus adds: −200 % to +200 %, whole percents.": "Mīnuss atņem, pluss pieskaita: no −200 % līdz +200 %, veselos procentos.",
  "Signal": "Signāls",
  "Remove this row": "Noņemt šo rindu",
  "From −200 % to +200 %, whole percents.": "No −200 % līdz +200 %, veselos procentos.",
  "Grey line: the trace without compensation.": "Pelēkā līnija: līkne bez kompensācijas.",
  "Blink removal runs on this sensor as well.": "Šim sensoram darbojas arī mirkšķu noņemšana.",
  "Same for all {g}": "Tāpat visiem {g} sensoriem"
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
  FRAME_RAW = 6, FRAME_CONFIG = 7, FRAME_IDLE = 8, FRAME_BEFORE = 10;
const OUTPUT_COUNT = 22, TRACE_COUNT = 27, EXG_COUNT = 24, QUALITY_FIELDS = 5;
/** The compensation rows one channel may have: galea.rs `COMP_MAX_ROWS`. */
const COMP_MAX_ROWS = 4;
const FRAME_BYTES = new Map([
  [FRAME_STATE, 10],
  [FRAME_VALUES, 1 + 4 * OUTPUT_COUNT],
  [FRAME_END, 2],
  [FRAME_SIGNALS, 1 + 8 * TRACE_COUNT],
  [FRAME_QUALITY, 1 + 4 * QUALITY_FIELDS * EXG_COUNT],
  [FRAME_RAW, 1 + 8 * EXG_COUNT],
  // The source, the six settings, three masks, five bands, then every
  // electrode channel's four compensation slots of three bytes.
  [FRAME_CONFIG, 40 + EXG_COUNT * COMP_MAX_ROWS * 3],
  [FRAME_IDLE, 1],
  [FRAME_BEFORE, 1 + 8 * EXG_COUNT],
]);
const STATE_SEARCHING = 1, STATE_CONNECTING = 2, STATE_STREAMING = 3, STATE_SILENT = 4;
/** Every output's bit in a mask: bit i is the i-th value of a VALUES frame. */
const OUTPUT_MASK = (1 << OUTPUT_COUNT) - 1;
/** The first byte of a request for the sockets: galea.rs `ASK_SOCKETS`. */
const ASK_SOCKETS = 16;
/** The first byte of a request for the sensors the outputs are made from:
 *  galea.rs `ASK_SENSORS`. Four bytes follow, the sensors left OUT. */
const ASK_SENSORS = 17;
/** The first byte of a request for one group's band: galea.rs `ASK_BAND`.
 *  The group's place in BAND_GROUPS follows, then the lower and the upper
 *  edge in tenths of a hertz, two bytes each, low byte first; 0, 0 is the
 *  group's own band. */
const ASK_BAND = 18;
/** The first byte of a request for compensation: galea.rs `ASK_COMP`. The
 *  channels it is for follow (a mask, four bytes, low byte first), then how
 *  many rows, then each row: its source and its weight in whole percent, two
 *  bytes, low byte first, signed. Every channel in the mask gets those rows. */
const ASK_COMP = 19;
/** The channels compensation may change: the 18 electrode channels an output
 *  is made from (galea.rs `COMP_TARGET_MASK`). */
const COMP_TARGET_MASK = 0x3ffff;
/** The sources after the 24 electrode channels: the mean of the EEG channels
 *  the outputs are made from (galea.rs `COMP_AVG`). */
const COMP_AVG = 24;
/** The largest weight, in percent either way: galea.rs `COMP_MAX_PERCENT`. */
const COMP_MAX_PERCENT = 200;
/** The groups with a band, in a band request's and a CONFIG frame's order,
 *  each one's own band and its highest upper edge, all in tenths of a hertz
 *  (galea.rs `BAND_GROUPS`, `BAND_PRESETS`, `BAND_TOPS`). */
const BAND_GROUPS = ['eeg', 'emg', 'eog', 'eda', 'pulse'];
const BAND_PRESETS = [[10, 400], [200, 1200], [0, 100], [0, 30], [5, 40]];
const BAND_TOPS = [1200, 1200, 1200, 200, 200];
/** A band is at least 1 Hz wide: galea.rs `BAND_MIN_WIDTH`. */
const BAND_MIN_WIDTH = 10;
/** On their way to this page the EOG traces also lose their electrode offset,
 *  below this many tenths of a hertz: galea.rs `EOG_VIEW_HZ`. */
const EOG_VIEW_TENTHS = 3;
/** Delta to Gamma's own bands, in hertz: galea.rs `BANDS`. A chosen EEG band
 *  does not move them. */
const EEG_OUTPUT_BANDS = [[1, 4], [4, 8], [8, 13], [13, 30], [30, 40]];
/** The option of a filter control that opens the band fields. */
const CUSTOM = 'custom';
/** Every sensor an output is made from, a bit per trace in a SIGNALS frame's
 *  order: all but X1–X6 (galea.rs `SENSOR_MASK`). */
const SENSOR_MASK = 0x703ffff;
const SOURCE_SIMULATED = 1;
/** The six settings in a CONFIG frame's order, each with its choices in its
 *  vocabulary's order (galea.rs `SETTING_SIZES`). */
// `{band}` is the group's band in force (`bandWords`): 1–40 Hz and 20–120 Hz
// unless a band was chosen.
const SETTINGS = [
  { label: T('EEG filter'), options: [T('{band} + blink removal'), '{band}'] },
  { label: T('EEG region'), options: [T('All'), T('Frontal'), T('Central'), T('Parietal'), T('Occipital')] },
  { label: T('EMG filter'), options: [T('{band} envelope'), T('On-off')] },
  { label: T('Mains'), options: ['50 Hz', '60 Hz', T('Off')] },
  { label: T('Smoothing'), options: [T('Off'), T('Light smoothing'), T('Medium'), T('Heavy')] },
  { label: T('Range'), options: ['0–1', T('Raw units')] },
];
const SET_EEG_FILTER = 0, SET_EEG_REGION = 1, SET_EMG_MODE = 2, SET_MAINS = 3, SET_RANGE = 5;
/** The band a setting's control sits in. The other three settings act on the
 *  whole stream and sit in the top bar. */
const SETTING_BAND = new Map([[SET_EEG_FILTER, 'eeg'], [SET_EEG_REGION, 'eeg'], [SET_EMG_MODE, 'emg']]);
/** The setting whose control is also its group's band control. A group with
 *  a band and none of these gets a band control of its own. */
const FILTER_SETTING = new Map([['eeg', SET_EEG_FILTER], ['emg', SET_EMG_MODE]]);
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
 *  `filter` is what the Filtered trace went through, for a group with no
 *  frequency band of its own (a group with one: its band, `filterWords`);
 *  `exg` marks electrode channels, which also have a raw trace and health
 *  numbers. */
const GROUPS = [
  { id: 'eeg', label: T('EEG (brain)'), color: 's1', min: 10, unit: 'µV', mode: 'centred', exg: true, traces: [8, 9, 10, 11, 12, 13, 14, 15, 16, 17] },
  { id: 'emg', label: T('EMG (facial muscles)'), color: 's2', min: 10, unit: 'µV', mode: 'centred', exg: true, traces: [0, 1, 2, 3, 6, 7] },
  { id: 'eog', label: T('EOG (eyes)'), color: 's3', min: 25, unit: 'µV', mode: 'centred', exg: true, traces: [4, 5] },
  { id: 'eda', label: T('EDA (skin conductance)'), color: 's4', min: 0.1, unit: 'µS', mode: 'range', exg: false, traces: [25] },
  { id: 'pulse', label: T('Pulse (PPG)'), color: 's5', min: 2, unit: '', mode: 'centred', exg: false, traces: [24] },
  { id: 'motion', label: T('Head motion'), color: 's6', min: 20, unit: '°/s', mode: 'zero', filter: '', exg: false, traces: [26] },
  { id: 'extra', label: T('Extra inputs X1–X6'), color: 'ink2', min: 10, unit: 'µV', mode: 'centred', filter: '20–120 Hz', exg: true, traces: [18, 19, 20, 21, 22, 23] },
];
/** The outputs in a VALUES frame's order, by the band that shows them. */
const OUTPUT_GROUPS = [
  { id: 'eeg', outputs: [
    ['Delta', T('share of 1–4 Hz power; also movement')],
    [T('Theta'), T('share of 4–8 Hz power')],
    [T('Alpha'), T('8–13 Hz; rises when you close your eyes')],
    ['Beta', T('share of 13–30 Hz power')],
    ['Gamma', T('30–40 Hz; picks up muscle noise too')],
    [T('Engagement'), T('beta / (alpha + theta)')],
  ] },
  { id: 'emg', outputs: [
    ['EMG', T('the strongest site: clench your jaw, raise your brows')],
    ['EMG 1', 1], ['EMG 2', 2], ['EMG 3', 3], ['EMG 4', 4], ['EMG 5', 5], ['EMG 6', 6],
  ] },
  { id: 'eog', outputs: [
    [T('Blink'), T('a short pulse that fades')],
    ['EOG H', T('left and right; rests at the middle')],
    ['EOG V', T('up and down; rests at the middle')],
  ] },
  { id: 'eda', outputs: [
    [T('EDA level'), T('slow arousal level, over minutes')],
    [T('EDA response'), T('a startle or a deep breath: a bump after 1–3 s')],
  ] },
  { id: 'pulse', outputs: [
    [T('Heart rate'), T('40–180 beats a minute')],
    [T('Beat'), T('a pulse on every heartbeat')],
    [T('Beat phase'), T('ramps from 0 to 1 between beats')],
  ] },
  { id: 'motion', outputs: [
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
  // A compensated channel's Filtered trace without its compensation.
  beforeLow: new Float32Array(EXG_COUNT * COLS).fill(NaN),
  beforeHigh: new Float32Array(EXG_COUNT * COLS).fill(NaN),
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
  bands: BAND_GROUPS.map(() => [0, 0]), // each group's band in tenths of a hertz; [0, 0] its own
  comp: Array.from({ length: EXG_COUNT }, () => []), // each channel's [source, percent] rows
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
      sig.beforeLow[trace * COLS + sig.head] = NaN;
      sig.beforeHigh[trace * COLS + sig.head] = NaN;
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
          sig.beforeLow[trace * COLS + sig.head] = NaN;
          sig.beforeHigh[trace * COLS + sig.head] = NaN;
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
    case FRAME_BEFORE: {
      // As RAW: the column the SIGNALS frame before it wrote. Sent only while
      // some channel is compensated; one without compensation reads 0, 0.
      if (view.paused || sig.gap) break;
      const at = column(sig.head, 0);
      for (let k = 0; k < EXG_COUNT; k++) {
        sig.beforeLow[k * COLS + at] = finite(data.getFloat32(1 + 8 * k, true));
        sig.beforeHigh[k * COLS + at] = finite(data.getFloat32(5 + 8 * k, true));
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
      // A band no group may run under, or a group's own spelt out, is its own.
      view.bands = BAND_GROUPS.map((_, g) => {
        const band = [data.getUint16(14 + SETTINGS.length + 4 * g, true), data.getUint16(16 + SETTINGS.length + 4 * g, true)];
        return validBand(g, band) && !sameBand(band, BAND_PRESETS[g]) ? band : [0, 0];
      });
      // Each channel's four slots: a source and a weight, or 255 when empty.
      // A slot that is no row this channel may have is left out.
      view.comp = Array.from({ length: EXG_COUNT }, (_, k) => {
        const rows = [];
        for (let slot = 0; slot < COMP_MAX_ROWS; slot++) {
          const at = 40 + 3 * (k * COMP_MAX_ROWS + slot);
          const source = data.getUint8(at), percent = data.getInt16(at + 1, true);
          if (compChannel(k) && source <= COMP_AVG && source !== k && validPercent(percent)) rows.push([source, percent]);
        }
        return rows;
      });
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
 *  sockets `[ASK_SOCKETS, mask in three bytes]`, the sensors
 *  `[ASK_SENSORS, mask of the sensors left out in four bytes]`, a band
 *  `[ASK_BAND, group, two edges in two bytes each]` or a compensation
 *  `[ASK_COMP, mask in four bytes, n, n × (source, weight in two bytes)]`.
 *  Whole numbers whose first bytes fix the length, nothing else. The page
 *  shows the change once the app's CONFIG frame confirms it. */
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

// ------------------------------------------------------------------ bands of frequencies
/** Whether `[low, high]` (tenths of a hertz) is a band group `g` may run
 *  under: whole numbers inside its range, at least 1 Hz wide (galea.rs
 *  `valid_band`). */
const validBand = (g, [low, high]) =>
  Number.isInteger(low) && Number.isInteger(high) && low >= 0 && high <= BAND_TOPS[g] && low + BAND_MIN_WIDTH <= high;
const sameBand = (a, b) => a[0] === b[0] && a[1] === b[1];
const isOwn = (band) => band[0] === 0 && band[1] === 0;
/** Tenths of a hertz as text: 5 is `0.5`, 400 is `40`. */
const hzText = (tenths) => (tenths % 10 ? (tenths / 10).toFixed(1) : String(tenths / 10));
/** A band in words: `8 Hz low-pass` with no lower edge, else `2–30 Hz`. */
function rangeWords([low, high]) {
  return low === 0 ? t('{hz} Hz low-pass').replace('{hz}', hzText(high)) : hzText(low) + '–' + hzText(high) + ' Hz';
}
/** Group `g`'s band in force: the node's, or its own. */
const bandInForce = (g) => (isOwn(view.bands[g]) ? BAND_PRESETS[g] : view.bands[g]);
/** What group `g`'s band is called: its own band's words, or `Custom: …`. */
function bandWords(g) {
  return isOwn(view.bands[g]) ? rangeWords(BAND_PRESETS[g]) : t('Custom: {band}').replace('{band}', rangeWords(view.bands[g]));
}
/** What a group's Filtered trace went through on its way here. */
function filterWords(group) {
  const g = BAND_GROUPS.indexOf(group.id);
  if (g < 0) return group.filter ? said(group.filter) : '';
  const [low, high] = bandInForce(g);
  return rangeWords([group.id === 'eog' ? Math.max(low, EOG_VIEW_TENTHS) : low, high]);
}
/** Tenths of a hertz from a field: `2`, `0.5`, `2,5` (one decimal at most), or null. */
function tenths(text) {
  const m = /^(\d{1,3})(?:[.,](\d))?$/.exec(text.trim());
  return m ? Number(m[1]) * 10 + (m[2] ? Number(m[2]) : 0) : null;
}
/** Ask for group `g`'s band, [0, 0] for its own: one request, so one undo step. */
function askBand(g, [low, high]) {
  ask([ASK_BAND, g, low & 255, low >> 8, high & 255, high >> 8]);
}

/** A setting's option as its control shows it: `{band}` is its group's band. */
function optionText(field, value) {
  const text = shown(SETTINGS[field].options[value]), g = BAND_GROUPS.indexOf(SETTING_BAND.get(field));
  return g < 0 ? text : text.replace('{band}', bandWords(g));
}

/** One control per setting, in a CONFIG frame's order. */
const selects = SETTINGS.map((setting, field) => {
  const select = el('select');
  select.title = SETTINGS_HINT;
  setting.options.forEach((_, value) => select.append(new Option(optionText(field, value), String(value))));
  select.disabled = true;
  select.addEventListener('change', () => {
    if (select.value === CUSTOM) { openBand(SETTING_BAND.get(field)); return; }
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
    /** A scale of its own; a row's plot draws at the row's. */
    this.scale = null;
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
    const scale = this.scale || row.scale;
    if (scale) {
      const lo = scale.lo, span = scale.hi - scale.lo, y0 = 1, yh = H - 2;
      const yOf = (v) => { const y = y0 + (1 - (v - lo) / span) * yh; return y < y0 ? y0 : y > y0 + yh ? y0 + yh : y; };
      const trace = (los, his, color, width) => {
        c.strokeStyle = color; c.lineWidth = width; c.lineJoin = 'round';
        c.beginPath();
        let pen = false, last = 0;
        for (let k = count - 1; k >= 0; k--) {
          const at = base + column(sig.head, k), a = los[at], b = his[at];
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
      };
      // The larger trace of a compensated sensor: grey without it, behind.
      if (this === big && beforeShown(row)) trace(sig.beforeLow, sig.beforeHigh, K.ink2, 1);
      trace(lows, highs, K[row.group.color], H < 22 ? 1 : 1.5);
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

/** Whether a sensor's larger trace draws its line without compensation. */
function beforeShown(row) {
  return !view.raw && !!view.config && compChannel(row.trace) && view.comp[row.trace].length > 0;
}

/** A row's scale in words: `±17.1 µV`, or the range it is drawn over. */
function scaleText(row, scale = row.scale) {
  if (!scale) return '';
  const suffix = row.group.unit ? ' ' + row.group.unit : '';
  return (scale.half !== undefined ? '±' + fmt(scale.half) : fmt(scale.lo) + '–' + fmt(scale.hi)) + suffix;
}

/** What was done to a group's signal before it was drawn. */
function traceNote(group) {
  if (view.raw && group.exg) return t('raw, offset removed for display');
  const parts = [];
  const filter = filterWords(group);
  if (filter) parts.push(filter);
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
  band.outs = grid;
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
const CUT_HINT = t('Its frequencies are outside the EEG band, so it reads close to 0.');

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
  // A compensated sensor: how many rows, after its name.
  row.compEl = el('span', 'cmark');
  name.append(row.compEl);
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

/** What a band's fields and its ↺ do. */
const BAND_HINT = SETTINGS_HINT;
/**
 * A group's band controls: the mark and ↺ shown while a band of its own
 * choosing is in force, the group's filter control (its setting's, with
 * "Custom band…" added, or one of its own naming the band) and two fields,
 * from and to, shown while a band is chosen or being chosen. Only the fields'
 * check and a request leave them; the next CONFIG frame says what is in force.
 */
function buildBand(band, controls) {
  const g = BAND_GROUPS.indexOf(band.group.id);
  band.bandAt = g;
  band.editing = false;  // the fields were opened here, by "Custom band…"
  band.typed = false;    // the fields hold text not yet checked
  band.asked = false;    // a band typed here is asked for, not yet confirmed
  band.mark = el('span', 'mark');
  band.mark.title = t('Changed from the default');
  band.reset = el('button', 'reset', '↺');
  band.reset.title = t('Back to the default band');
  band.reset.setAttribute('aria-label', t('Back to the default band'));
  band.reset.addEventListener('click', () => {
    band.editing = false;
    band.typed = false;
    band.asked = false;
    askBand(g, [0, 0]);
  });
  const field = FILTER_SETTING.get(band.group.id);
  if (field === undefined) {
    band.bandSelect = el('select');
    band.bandSelect.title = BAND_HINT;
    band.bandSelect.setAttribute('aria-label', t('Frequency band'));
    band.bandSelect.append(new Option('', 'own'), new Option(t('Custom band…'), CUSTOM));
    band.bandSelect.disabled = true;
    band.bandSelect.addEventListener('change', () => { if (band.bandSelect.value === CUSTOM) openBand(band.group.id); });
  } else {
    band.bandSelect = selects[field];
    band.bandSelect.append(new Option(t('Custom band…'), CUSTOM));
  }
  band.bandBox = el('span', 'bandf');
  band.from = el('input');
  band.to = el('input');
  band.msg = el('span', 'msg');
  band.msg.setAttribute('role', 'status');
  for (const [input, label] of [[band.from, t('From, Hz')], [band.to, t('To, Hz')]]) {
    input.type = 'text';
    input.inputMode = 'decimal';
    input.maxLength = 5;
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.title = BAND_HINT;
    input.setAttribute('aria-label', label);
    input.addEventListener('input', () => { band.typed = true; });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') commitBand(band);
      else if (event.key === 'Escape') {
        // Back to what is in force; fields opened here and never used close.
        event.stopPropagation();
        band.typed = false;
        band.editing = false;
        showBand(band, !!view.config && view.linked);
        if (band.bandBox.hidden) band.bandSelect.focus();
      }
    });
  }
  // Checked once the keyboard leaves both fields (or on Enter): one request
  // for the two edges, so one undo step.
  band.bandBox.addEventListener('focusout', (event) => {
    if (!band.bandBox.contains(event.relatedTarget)) commitBand(band);
  });
  band.bandBox.append(band.from, '–', band.to, ' Hz', band.msg);
  // A press on ↺ is not a band typed and left: never both, one undo step.
  band.reset.addEventListener('pointerdown', () => { band.typed = false; });
  controls.append(band.mark, band.reset);
  // The fields follow the filter control: a setting's is placed with it.
  if (field === undefined) controls.append(band.bandSelect, band.bandBox);
}

/** "Custom band…": the fields open on the band in force, ready to type. */
function openBand(id) {
  const band = bands.find((entry) => entry.group.id === id);
  band.editing = true;
  // Every control back to what is in force: the dropdown leaves "Custom band…".
  showConfig();
  band.from.focus();
  band.from.select();
}

/** The fields' band, checked as Rust will check it: asked for when it is one
 *  the group may run under, and otherwise kept as typed, with the reason. */
function commitBand(band) {
  if (!band.typed) return;
  const g = band.bandAt, low = tenths(band.from.value), high = tenths(band.to.value);
  const ok = low !== null && high !== null && validBand(g, [low, high]);
  band.bandBox.classList.toggle('bad', !ok);
  band.msg.textContent = ok ? '' : t('From 0 to {top} Hz, at least 1 Hz apart, one decimal at most').replace('{top}', hzText(BAND_TOPS[g]));
  if (!ok) return;
  band.typed = false;
  // The group's own band typed in is the fields' work undone: they close.
  const own = sameBand([low, high], BAND_PRESETS[g]);
  if (own) band.editing = false;
  band.asked = !own;
  askBand(g, own ? [0, 0] : [low, high]);
}

/** A group's band controls from the last CONFIG frame. */
function showBand(band, live) {
  const g = band.bandAt, chosen = !!view.config && !isOwn(view.bands[g]);
  // The band typed here is in force: the fields stay because it is chosen,
  // and close when anything (↺, the app's undo, the node's Reset) ends it.
  if (chosen && band.asked) band.asked = band.editing = false;
  band.mark.hidden = !chosen;
  band.reset.hidden = !chosen;
  band.reset.disabled = !live;
  if (FILTER_SETTING.get(band.group.id) === undefined) {
    band.bandSelect.options[0].textContent = bandWords(g);
    band.bandSelect.value = 'own';
    band.bandSelect.disabled = !live;
  }
  band.bandBox.hidden = !(chosen || band.editing);
  band.from.disabled = band.to.disabled = !live;
  if (!band.typed) {
    const [low, high] = bandInForce(g);
    band.from.value = hzText(low);
    band.to.value = hzText(high);
    band.bandBox.classList.remove('bad');
    band.msg.textContent = '';
  }
}

const bands = GROUPS.map((group) => {
  // The extra inputs feed no output: their rows start folded away.
  const band = { group, closed: group.id === 'extra', rows: [], cells: [], sockTick: null, sockCount: null, outs: null };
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
  if (BAND_GROUPS.includes(group.id)) buildBand(band, controls);
  SETTINGS.forEach((setting, field) => {
    if (SETTING_BAND.get(field) !== group.id) return;
    // A filter's choices say what it is; a region's "All" does not.
    if (field === SET_EEG_REGION) controls.append(labelled(field));
    else {
      selects[field].setAttribute('aria-label', said(setting.label));
      controls.append(selects[field]);
      if (FILTER_SETTING.get(group.id) === field) controls.append(band.bandBox);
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

/** A trace's scale over what is on screen of `pairs` (low and high arrays). */
function scaleOver(group, base, pairs) {
  const count = view.win * FRAME_HZ;
  let lo = Infinity, hi = -Infinity;
  const sizes = [];
  for (const [lows, highs] of pairs) {
    for (let k = 0; k < count; k += 2) {
      const at = base + column(sig.head, k), a = lows[at], b = highs[at];
      if (!(a === a) || !(b === b)) continue;
      if (a < lo) lo = a;
      if (b > hi) hi = b;
      sizes.push(Math.max(Math.abs(a), Math.abs(b)));
    }
  }
  if (!sizes.length) return null;
  if (group.mode === 'centred') {
    sizes.sort((x, y) => x - y);
    const half = Math.max(group.min, 1.6 * sizes[Math.floor(sizes.length * 0.98)]);
    return { lo: -half, hi: half, half };
  }
  const pad = Math.max((hi - lo) * 0.12, group.min / 2 - (hi - lo) / 2);
  return group.mode === 'zero' ? { lo: 0, hi: Math.max(hi + pad, group.min) } : { lo: lo - pad, hi: hi + pad };
}

/** Twice a second: each row's scale, from what is on screen. The larger
 *  trace of a compensated sensor takes in its grey line too. */
function rescale() {
  for (const row of rows) {
    const raw = view.raw && row.group.exg;
    row.scale = scaleOver(row.group, row.trace * COLS, [raw ? [sig.rawLow, sig.rawHigh] : [sig.low, sig.high]]);
    row.scaleEl.textContent = scaleText(row);
  }
  big.scale = picked && beforeShown(picked)
    ? scaleOver(picked.group, picked.trace * COLS, [[sig.low, sig.high], [sig.beforeLow, sig.beforeHigh]])
    : null;
  bigScale.textContent = picked ? scaleText(picked, big.scale || picked.scale) : '';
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

// ------------------------------------------------------------------ compensation
// A share of other signals added to or taken from an electrode channel before
// any filter, to take out what leaks into it (an eye movement on F1, the
// reference on every EEG electrode). Rows, or the same rows as one formula
// line. Each change is one request, so one undo step in FastShaders.

/** Whether trace `k` is a channel compensation may change. */
function compChannel(k) {
  return k >= 0 && k < EXG_COUNT && (COMP_TARGET_MASK & (1 << k)) !== 0;
}
/** A weight a row may have: a whole percent, not 0, at most 200 either way. */
function validPercent(p) {
  return Number.isInteger(p) && p !== 0 && Math.abs(p) <= COMP_MAX_PERCENT;
}
function sourceName(s) {
  return s === COMP_AVG ? t('EEG avg') : NAMES[s];
}
/** A channel's rows as one line: `F1 − 32% EOG V + 10% C3`. */
function formulaText(k, list) {
  return NAMES[k] + list.map(([s, p]) => (p < 0 ? ' − ' : ' + ') + Math.abs(p) + '% ' + sourceName(s)).join('');
}
/** A name as a formula may write it: letters and digits only, any case, so
 *  `EOG V`, `eog_v` and `EOGV` are one. */
const nameKey = (text) => text.toLowerCase().replace(/[\s_.]/g, '');
const SOURCE_KEYS = new Map();
NAMES.slice(0, EXG_COUNT).forEach((name, s) => SOURCE_KEYS.set(nameKey(name), s));
for (const word of ['EEG avg', 'avg', 'EEG average', 'average', 'EEG mean', 'mean', 'EEG vidējais', 'vidējais', t('EEG avg')]) {
  SOURCE_KEYS.set(nameKey(word), COMP_AVG);
}
const TERM = /^(?:(\d{1,4}(?:\.\d{1,4})?)\s*(%)?\s*\*?\s*)?(.+)$/;

/**
 * A formula line read into channel `k`'s rows, or what to write instead. The
 * line is only ever read here: what is asked for is the rows, as numbers.
 * Takes `F1 - 30% EOG V`, `F1 - 0.3*EOGV`, `F1 = F1 − 0.3·EOG V`, `- 30% EOG V`
 * and a comma for the decimal point.
 */
function parseFormula(text, k) {
  const me = NAMES[k];
  const syntax = { error: t('Write it as {s} − 30% EOG V + 10% C3').replace('{s}', me) };
  let line = text.replace(/[−–—]/g, '-').replace(/[·×⋅]/g, '*').replace(/(\d),(\d)/g, '$1.$2').trim();
  const sides = line.split('=');
  if (sides.length > 2) return syntax;
  if (sides.length === 2) {
    if (nameKey(sides[0]) !== nameKey(me)) return { error: t('The left side can only be {s}.').replace('{s}', me) };
    line = sides[1].trim();
    if (nameKey(line.split(/[+-]/)[0]) !== nameKey(me)) return syntax;
  }
  const terms = [];
  for (let at = 0; at < line.length;) {
    let sign = 0;
    if (line[at] === '+' || line[at] === '-') {
      sign = line[at] === '-' ? -1 : 1;
      at++;
    }
    let end = at;
    while (end < line.length && line[end] !== '+' && line[end] !== '-') end++;
    const body = line.slice(at, end).trim();
    if (!body) return syntax;
    terms.push({ sign, body });
    at = end;
  }
  const list = [];
  for (const [i, term] of terms.entries()) {
    if (/^[\d.]+\s*%?$/.test(term.body)) return { error: t('Name the signal after its share, as 30% EOG V.') };
    const m = TERM.exec(term.body);
    if (!m) return syntax;
    const name = m[3].trim(), source = SOURCE_KEYS.get(nameKey(name));
    // The sensor itself, first and as it is: the line as it is written.
    if (i === 0 && !term.sign && !m[1] && nameKey(name) === nameKey(me)) continue;
    if (i === 0 && !term.sign && !m[1] && source !== undefined) return { error: t('The left side can only be {s}.').replace('{s}', me) };
    if (source === undefined) return { error: t('“{x}” is not a signal. Write a sensor’s name as the list shows it, or EEG avg.').replace('{x}', name) };
    if (source === k) return { error: t('{s} cannot take a share of itself.').replace('{s}', me) };
    if (list.some((row) => row[0] === source)) return { error: t('{x} is there twice.').replace('{x}', sourceName(source)) };
    let p = m[1] === undefined ? 100 : Number(m[1]) * (m[2] ? 1 : 100);
    if (Math.abs(p - Math.round(p)) > 1e-6) return { error: t('Whole percents only, as 32%.') };
    p = Math.round(p) * (term.sign || 1);
    if (p === 0) return { error: t('0 % does nothing: leave it out.') };
    if (Math.abs(p) > COMP_MAX_PERCENT) return { error: t('At most 200 % a signal.') };
    list.push([source, p]);
  }
  if (list.length > COMP_MAX_ROWS) return { error: t('At most 4 signals.') };
  return { rows: list.sort((a, b) => a[0] - b[0]) };
}

/** Ask for every channel in `mask` to get exactly `list`'s rows (a channel
 *  never takes a share of itself: Rust leaves that row out). One request. */
function askComp(mask, list) {
  const sorted = [...list].sort((a, b) => a[0] - b[0]);
  if (!mask || (mask & ~COMP_TARGET_MASK) !== 0 || sorted.length > COMP_MAX_ROWS) return;
  for (const [i, [source, percent]] of sorted.entries()) {
    if (source > COMP_AVG || !validPercent(percent) || (i && sorted[i - 1][0] === source)) return;
  }
  const bytes = [ASK_COMP, mask & 255, (mask >> 8) & 255, (mask >> 16) & 255, (mask >>> 24) & 255, sorted.length];
  for (const [source, percent] of sorted) bytes.push(source, percent & 255, (percent >> 8) & 255);
  ask(bytes);
}

const compBox = el('div', 'comp'), compHead = el('div', 'chead');
const compTitle = el('b', null, t('Compensation'));
compTitle.title = t('A share of other signals added or taken away before any filter, to take out what leaks into this sensor. A change made here changes the node in FastShaders.');
const compNote = el('span', 'dim'), compMsg = el('span', 'msg');
compMsg.setAttribute('role', 'status');
compHead.append(compTitle, compNote, compMsg);
const compRows = el('div', 'crows');
const formLine = el('div', 'cform'), formula = el('input'), formMsg = el('span', 'msg');
formula.type = 'text';
formula.id = 'formula';
formula.maxLength = 120;
formula.autocomplete = 'off';
formula.spellcheck = false;
formula.title = t('The same rows as one line, as F1 − 30% EOG V + 10% C3. Enter applies it.');
formMsg.setAttribute('role', 'status');
const formLabel = el('label', null, t('As a formula'));
formLabel.htmlFor = 'formula';
formLine.append(formLabel, formula, formMsg);
const compBtns = el('div', 'cbtns');
const addBtn = el('button', null, t('+ Add a signal')), avgBtn = el('button', null, t('Average reference'));
const allBtn = el('button'), clearBtn = el('button', null, t('Clear'));
addBtn.title = t('Add a row: 10 % of another signal taken away. Then set the share.');
avgBtn.title = t('Take away the mean of the EEG sensors in use: what all of them pick up.');
allBtn.title = t('Give every other used sensor of this group these rows, without the EOG rows: each sensor picks up the eyes differently. A sensor never takes a share of itself.');
clearBtn.title = t('Remove this sensor’s compensation.');
compBtns.append(addBtn, avgBtn, allBtn, clearBtn);
compBox.append(compHead, compRows, formLine, compBtns);
insp.append(compBox);

/** What the picked channel's controls show: `lines` are the rows' controls,
 *  `shape` the channel and how many rows they were built for, `typed` the
 *  formula holding text not yet read. */
const comp = { lines: [], shape: '', typed: false };

/** The picked channel's rows in force, and its bit. */
const compOf = () => (picked && view.config ? view.comp[picked.trace] : []);
const compBit = () => 1 << picked.trace;

/** Channel `k`'s rows in force with row `i` set to `[source, percent]`. */
function askRow(i, source, percent) {
  const list = compOf().map((row) => [...row]);
  list[i] = [source, percent];
  askComp(compBit(), list);
}

/** A weight as typed: `-32`, `−32 %`, `+5`; null for anything else. */
function readPercent(text) {
  const m = /^\s*([+\-−]?)\s*(\d{1,3})\s*%?\s*$/.exec(text);
  return m ? (m[1] && m[1] !== '+' ? -1 : 1) * Number(m[2]) : null;
}
const signed = (p) => (p < 0 ? '−' : '+') + Math.abs(p);

/** One row's controls: its weight typed or dragged, its source, ×. */
function buildCompLine() {
  const line = { typing: false, dragging: false, timer: 0, optKey: '' };
  line.el = el('div', 'crow');
  line.num = el('input');
  line.num.type = 'text';
  line.num.maxLength = 6;
  line.num.autocomplete = 'off';
  line.num.setAttribute('aria-label', t('Share, %'));
  line.num.title = t('Minus takes away, plus adds: −200 % to +200 %, whole percents.');
  line.source = el('select');
  line.source.setAttribute('aria-label', t('Signal'));
  line.slider = el('input');
  line.slider.type = 'range';
  line.slider.min = String(-COMP_MAX_PERCENT);
  line.slider.max = String(COMP_MAX_PERCENT);
  line.slider.step = '1';
  line.slider.setAttribute('aria-label', t('Share, %'));
  line.del = el('button', 'reset', '×');
  line.del.title = t('Remove this row');
  line.del.setAttribute('aria-label', t('Remove this row'));
  const index = () => comp.lines.indexOf(line);
  const commit = (p) => {
    const i = index(), row = compOf()[i];
    if (!row) return;
    if (!validPercent(p)) {
      compMsg.textContent = p === 0 ? t('0 % does nothing: leave it out.') : t('From −200 % to +200 %, whole percents.');
      line.num.classList.add('bad');
      return;
    }
    compMsg.textContent = '';
    line.num.classList.remove('bad');
    if (p !== row[1]) askRow(i, row[0], p);
  };
  line.num.addEventListener('input', () => { line.typing = true; });
  line.num.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { line.typing = false; commit(readPercent(line.num.value)); }
    else if (event.key === 'Escape') { event.stopPropagation(); line.typing = false; showComp(); }
  });
  line.num.addEventListener('focusout', () => { if (line.typing) { line.typing = false; commit(readPercent(line.num.value)); } });
  // The slider shows its share as it moves, and asks once it is let go: one
  // undo step per drag, and the keys' run of steps is one too.
  line.slider.addEventListener('input', () => {
    line.dragging = true;
    line.num.value = signed(Number(line.slider.value));
  });
  line.slider.addEventListener('change', () => {
    clearTimeout(line.timer);
    line.timer = setTimeout(() => {
      line.dragging = false;
      const p = Number(line.slider.value);
      if (p === 0) { compMsg.textContent = t('0 % does nothing: leave it out.'); showComp(); return; }
      commit(p);
    }, 300);
  });
  line.source.addEventListener('change', () => {
    const i = index(), row = compOf()[i];
    if (row) askRow(i, Number(line.source.value), row[1]);
  });
  line.del.addEventListener('click', () => {
    const i = index();
    askComp(compBit(), compOf().filter((_, j) => j !== i));
  });
  line.el.append(line.num, el('span', 'dim', '%'), line.source, line.slider, line.del);
  return line;
}

/** Row `i` of channel `k` from `list`, unless it is being typed or dragged. */
function fillCompLine(line, k, list, i, live) {
  const [source, percent] = list[i];
  // A source no other row has: each signal once.
  const taken = new Set(list.filter((_, j) => j !== i).map((row) => row[0]));
  const free = [];
  for (let s = 0; s <= COMP_AVG; s++) if (s !== k && !taken.has(s)) free.push(s);
  const key = free.join(',');
  if (key !== line.optKey) {
    line.optKey = key;
    line.source.textContent = '';
    for (const s of free) line.source.append(new Option(sourceName(s), String(s)));
  }
  line.source.value = String(source);
  if (!line.typing && !line.dragging) {
    line.num.value = signed(percent);
    line.num.classList.remove('bad');
    line.slider.value = String(percent);
  }
  line.num.disabled = line.source.disabled = line.slider.disabled = line.del.disabled = !live;
}

/** The ± mark on each compensated sensor's row, and the picked sensor's
 *  compensation, from the last CONFIG frame. */
function showComp() {
  for (const row of rows) {
    const list = view.config && compChannel(row.trace) ? view.comp[row.trace] : [];
    row.compEl.textContent = list.length ? '±' + list.length : '';
    row.compEl.title = list.length ? formulaText(row.trace, list) : '';
  }
  const on = !!picked && compChannel(picked.trace);
  compBox.hidden = !on;
  if (!on) return;
  const k = picked.trace, list = compOf(), live = !!view.config && view.linked;
  const shape = k + ':' + list.length;
  if (shape !== comp.shape) {
    comp.shape = shape;
    comp.lines = list.map(() => buildCompLine());
    compRows.textContent = '';
    for (const line of comp.lines) compRows.append(line.el);
  }
  comp.lines.forEach((line, i) => fillCompLine(line, k, list, i, live));
  if (!comp.typed) {
    formula.value = formulaText(k, list);
    formula.classList.remove('bad');
    formMsg.textContent = '';
  }
  formula.disabled = !live;
  const notes = [];
  if (list.length && !view.raw) notes.push(t('Grey line: the trace without compensation.'));
  // F1 and F2 are the blink filter's: it runs on what this leaves.
  if ((k === 8 || k === 9) && view.config && view.config[1 + SET_EEG_FILTER] === 0) notes.push(t('Blink removal runs on this sensor as well.'));
  compNote.textContent = notes.join(' ');
  const eeg = picked.group.id === 'eeg';
  const avg = list.find((row) => row[0] === COMP_AVG);
  avgBtn.hidden = !eeg;
  avgBtn.disabled = !live || (!!avg && avg[1] === -100) || (!avg && list.length >= COMP_MAX_ROWS);
  addBtn.disabled = !live || list.length >= COMP_MAX_ROWS;
  clearBtn.disabled = !live || !list.length;
  allBtn.textContent = t('Same for all {g}').replace('{g}', picked.group.id.toUpperCase());
  allBtn.disabled = !live || !othersMask();
}

/** The other used sensors of the picked sensor's group: what "Same for all"
 *  gives the picked one's rows to. The picked one keeps its own. */
function othersMask() {
  let mask = 0;
  for (const row of picked.band.rows) {
    if (row.trace !== picked.trace && compChannel(row.trace) && row.use.checked) mask |= 1 << row.trace;
  }
  return mask;
}

/** The eye channels. How much of the eyes a sensor picks up depends on where
 *  it sits, so "Same for all" never copies an EOG row (owner, 2026-12-14:
 *  F1's −30 % EOG V given to every EEG sensor ADDED the eyes to the ones that
 *  pick up little of them). */
const EYE_SOURCES = GROUPS.find((group) => group.id === 'eog').traces;
/** The picked sensor's rows as "Same for all" gives them: without the EOG rows. */
const sharedRows = () => compOf().filter((row) => !EYE_SOURCES.includes(row[0]));

/** The first of the likely sources no row has yet: the eyes, then for an EEG
 *  sensor the EEG mean, then any other channel. */
function nextSource(k, list) {
  const taken = new Set(list.map((row) => row[0]));
  const order = [5, 4];
  if (picked.group.id === 'eeg') order.push(COMP_AVG);
  for (let s = 0; s <= COMP_AVG; s++) order.push(s);
  return order.find((s) => s !== k && !taken.has(s));
}

addBtn.addEventListener('click', () => {
  const list = compOf();
  if (list.length >= COMP_MAX_ROWS) return;
  askComp(compBit(), [...list, [nextSource(picked.trace, list), -10]]);
});
avgBtn.addEventListener('click', () => askComp(compBit(), [...compOf().filter((row) => row[0] !== COMP_AVG), [COMP_AVG, -100]]));
allBtn.addEventListener('click', () => askComp(othersMask(), sharedRows()));
clearBtn.addEventListener('click', () => askComp(compBit(), []));

/** The formula line read and asked for, or kept as typed with what to write. */
function applyFormula() {
  if (!comp.typed || !picked) return;
  const read = parseFormula(formula.value, picked.trace);
  formula.classList.toggle('bad', !!read.error);
  formMsg.textContent = read.error || '';
  if (read.error) return;
  comp.typed = false;
  if (formulaText(picked.trace, read.rows) === formulaText(picked.trace, compOf())) showComp();
  else askComp(compBit(), read.rows);
}
formula.addEventListener('input', () => { comp.typed = true; });
formula.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') applyFormula();
  else if (event.key === 'Escape') { event.stopPropagation(); comp.typed = false; showComp(); }
});
formula.addEventListener('focusout', applyFormula);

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
  big.scale = null;
  comp.typed = false;
  showComp();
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

/** An output none of whose sensors is ticked reads 0, and a band output
 *  outside the EEG band close to it: its cell is grey and its name says why. */
function showUnused() {
  const config = view.config, eeg = bandInForce(BAND_GROUPS.indexOf('eeg'));
  const region = config ? REGION_TRACES[config[1 + SET_EEG_REGION]] || REGION_TRACES[0] : null;
  for (const cell of cells) {
    const traces = OUTPUT_TRACES[cell.at] || region;
    const unused = !!config && !traces.some((trace) => ROW_AT[trace].use.checked);
    // Delta…Gamma keep their own bands: one wholly outside the EEG band reads close to 0.
    const own = EEG_OUTPUT_BANDS[cell.at];
    const cut = !!config && !unused && !!own && (eeg[1] <= own[0] * 10 || eeg[0] >= own[1] * 10);
    cell.el.classList.toggle('unused', unused || cut);
    cell.name.title = cell.hint + (unused ? '\n' + UNUSED_HINT : cut ? '\n' + CUT_HINT : '');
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
    SETTINGS[field].options.forEach((_, value) => { select.options[value].textContent = optionText(field, value); });
    if (config) select.value = String(config[1 + field]);
  });
  for (const band of bands) {
    if (band.bandBox) showBand(band, live);
    // A group with no filter setting says its outputs' band where they are.
    if (band.outs && band.bandSelect && FILTER_SETTING.get(band.group.id) === undefined) {
      band.outs.title = rangeWords(bandInForce(band.bandAt));
    }
  }
  showSockets(live);
  showSensors(live);
  showComp();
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
