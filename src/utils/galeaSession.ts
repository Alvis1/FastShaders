/**
 * The live GALEA SESSION: module state for the Galea node's ONE stream. Not in
 * the store, so it never rides undo, the autosave or the project embed.
 *
 * `armGalea` is the only path that starts a connection, and its ONE caller is
 * the node's arm light, on a real click — never an effect, a message handler,
 * a store subscription or anything a loaded `.fastshader` can reach: in this
 * app a node's presence in a restored graph IS its execution, so the gesture
 * is the whole consent model (soundSession.ts, which this file follows).
 * Changing a setting never starts a stream; it only reconfigures a running
 * one — and Source and IP, which decide WHERE the app connects, are held here
 * and nowhere else, so no file can name a destination.
 *
 * The stream itself is Rust's (src-tauri/src/galea.rs): the webview never
 * opens a socket. A web page and the embed have no bridge, so `armGalea`
 * returns without doing anything there, and a study session refuses on every
 * build (docs/dev/eval-mode.md). Reasoning: docs/dev/node-types.md → Galea.
 *
 * The SIGNAL PAGE (`openGaleaView`, "Signals…" in the node's menu) is a page
 * in the web browser that Rust serves on this computer only
 * (src-tauri/src/galea_view.rs). It watches the running stream, and it may ask
 * for a change of one filter setting, or (since 2026-12-13) for the node's
 * unwired sockets to be shown or hidden. A request arrives here as a SETTING
 * frame of the running session — a few whole numbers, read against the closed
 * vocabularies (`decodeGaleaAsk`). The page can therefore never start a
 * stream, name a source or an address, or remove a wire: nothing in this file
 * acts on a frame that way, and a setting only reconfigures a stream that is
 * running. This module imports no store, so the node is edited by whoever
 * registered for it (`setGaleaAskSink`).
 */
import { isEvalMode } from '@/eval/evalArm';
import {
  GALEA_CONFIGURE,
  GALEA_END_BAD_ADDRESS,
  GALEA_END_NOT_FOUND,
  GALEA_END_NOT_READY,
  GALEA_END_STOPPED,
  GALEA_FRAME_END,
  GALEA_FRAME_SETTING,
  GALEA_FRAME_STATE,
  GALEA_FRAME_VALUES,
  GALEA_START,
  GALEA_STATE_CONNECTING,
  GALEA_STATE_SEARCHING,
  GALEA_STATE_SILENT,
  GALEA_STATE_STREAMING,
  GALEA_STOP,
  GALEA_VIEW,
  desktopBytes,
} from './desktopIpc';
import { isGaleaAddress } from './galeaAddress';
import {
  GALEA_ASK_MAX_BYTES,
  GALEA_MAINS,
  GALEA_OUTPUT_MASK,
  GALEA_OUTPUTS,
  GALEA_SOURCES,
  decodeGaleaAsk,
  decodeGaleaChoice,
  galeaConfigKey,
  type GaleaConfig,
  type GaleaDocSettings,
  type GaleaNodeAsk,
  type GaleaMains,
  type GaleaSource,
} from './galeaOutputs';
import { readStoredGaleaMains, writeStoredGaleaMains } from './galeaPrefs';
import { createDesktopChannel, errorText, hasDesktopBridge, invokeDesktop } from './tauriBridge';

/**
 * `off` — nothing running. `starting` — the start command is on its way.
 * `searching` / `connecting` / `on` / `silent` — what Rust reports while a
 * session runs (`silent`: connected, but no packet for a while). The rest are
 * how a session ENDED without being asked to: the typed address is not a
 * private one, no headset answered the search, the headset refused, or the
 * socket failed.
 */
export type GaleaStatus =
  | 'off'
  | 'starting'
  | 'searching'
  | 'connecting'
  | 'on'
  | 'silent'
  | 'bad-address'
  | 'not-found'
  | 'not-ready'
  | 'failed';

/** Statuses in which a session exists (the arm light then means "stop"). */
const ACTIVE: ReadonlySet<GaleaStatus> = new Set(['starting', 'searching', 'connecting', 'on', 'silent']);

export function isGaleaActive(s: GaleaStatus): boolean {
  return ACTIVE.has(s);
}

/** What the status line prints beside the state. `battery` is null until the
 *  headset reported one. Numbers only: nothing the device sends is text. */
export interface GaleaInfo {
  readonly pps: number;
  readonly battery: number | null;
}

/** The commands' arguments, as galea.rs takes them. */
export interface GaleaStartArgs {
  session: number;
  source: GaleaSource;
  ip: string;
  config: GaleaConfig;
  onEvent: unknown;
}

/**
 * What the session needs from Tauri. One method per command, so each call site
 * names its command constant (desktopIpcContract.test.ts resolves them), and a
 * test drives the whole protocol with a fake (the tauriTransport.ts pattern).
 */
export interface GaleaDesktopBridge {
  available(): boolean;
  channel(onMessage: (message: unknown) => void): unknown | null;
  start(args: GaleaStartArgs): Promise<unknown>;
  configure(args: { session: number; config: GaleaConfig }): Promise<unknown>;
  stop(args: { session: number }): Promise<unknown>;
  /** Open the signal page in the web browser, in that language. */
  view(args: { lang: string }): Promise<unknown>;
}

export const tauriGaleaBridge: GaleaDesktopBridge = {
  // Both halves: a desktop BUILD, and the wrapper's bridge really injected (a
  // desktop bundle opened in a plain browser has none).
  available: () => __FS_DESKTOP__ && hasDesktopBridge(),
  channel: createDesktopChannel,
  start: (args) => invokeDesktop(GALEA_START, { ...args }),
  configure: (args) => invokeDesktop(GALEA_CONFIGURE, { ...args }),
  stop: (args) => invokeDesktop(GALEA_STOP, { ...args }),
  view: (args) => invokeDesktop(GALEA_VIEW, { ...args }),
};

let bridge: GaleaDesktopBridge = tauriGaleaBridge;
/** Is this a study session? `isEvalMode` in the app, always; a test swaps it
 *  (the flag is sampled once at module init, so nothing else can move it). */
let inStudy: () => boolean = isEvalMode;

const STATE_STATUS: ReadonlyMap<number, GaleaStatus> = new Map([
  [GALEA_STATE_SEARCHING, 'searching'],
  [GALEA_STATE_CONNECTING, 'connecting'],
  [GALEA_STATE_STREAMING, 'on'],
  [GALEA_STATE_SILENT, 'silent'],
]);

/** END reasons that are a status of their own; any other reason (a socket
 *  error, a code this build does not know) reads `failed`. */
const END_STATUS: ReadonlyMap<number, GaleaStatus> = new Map([
  [GALEA_END_STOPPED, 'off'],
  [GALEA_END_BAD_ADDRESS, 'bad-address'],
  [GALEA_END_NOT_FOUND, 'not-found'],
  [GALEA_END_NOT_READY, 'not-ready'],
]);

const STATE_FRAME_BYTES = 10;
const VALUES_FRAME_BYTES = 1 + 4 * GALEA_OUTPUTS.length;
/** `[tag, request…]`: what the signal page asked for, its request 2 to
 *  `GALEA_ASK_MAX_BYTES` bytes long (`decodeGaleaAsk` reads it exactly). */
const SETTING_FRAME_MIN_BYTES = 3;
const SETTING_FRAME_MAX_BYTES = 1 + GALEA_ASK_MAX_BYTES;
/** The longest text the IP field keeps: a dotted quad is 15, and anything
 *  longer is refused by the parser anyway. A cap, so a paste is not unbounded. */
export const GALEA_IP_MAX_LENGTH = 40;
/** A packet rate above this is not a reading (the headset sends 250 a second). */
const MAX_PPS = 100000;

let status: GaleaStatus = 'off';
/** Monotonic session id, the generation token: Rust takes it as a u32, acts on
 *  a configure or stop only for the session it names, and every frame handler
 *  below is bound to one. */
let lastSession = 0;
/** The session Rust was asked to run and that has not ended, or null. */
let running: number | null = null;
/** WHERE to connect — SESSION-only (see the header). */
let source: GaleaSource = GALEA_SOURCES[0];
let ip = '';
/** Read from `fs:galeaMains` on first use, so importing this module reads no
 *  storage. */
let mains: GaleaMains | null = null;
/** The node's settings the running session was last given, for a restart. */
let lastDoc: GaleaDocSettings | null = null;
/** The config key last SENT, so an unchanged setting sends nothing. */
let sentKey = '';
/** The node's outputs that carry a wire, as a mask (`setGaleaWired`). Only the
 *  signal page reads it, to lock those ticks on. */
let wired = 0;

const values = new Float32Array(GALEA_OUTPUTS.length);
const NO_INFO: GaleaInfo = { pps: 0, battery: null };
let info: GaleaInfo = NO_INFO;

/**
 * Who edits the node when the signal page asks for it: a function that changes
 * the Galea node as the settings menu does. Registered by the app
 * (components/Preview/useGaleaPump.ts → utils/galeaViewEdit.ts), because this
 * module imports no store. With none registered a request does nothing.
 */
export type GaleaAskSink = (ask: GaleaNodeAsk) => void;
let askSink: GaleaAskSink | null = null;

export function setGaleaAskSink(sink: GaleaAskSink | null): void {
  askSink = sink;
}

const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

function setStatus(next: GaleaStatus): void {
  if (next === status) return;
  status = next;
  emit();
}

function setInfo(pps: number, battery: number | null): void {
  if (pps === info.pps && battery === info.battery) return;
  info = pps === 0 && battery === null ? NO_INFO : { pps, battery };
  emit();
}

/** useSyncExternalStore subscribe: status, info, source, IP and mains. */
export function subscribeGalea(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** useSyncExternalStore snapshot — a string, so it compares by value. */
export function getGaleaStatus(): GaleaStatus {
  return status;
}

/** useSyncExternalStore snapshot — the SAME object until a number changes. */
export function getGaleaInfo(): GaleaInfo {
  return info;
}

/**
 * Can this build start a stream at all? Only the desktop app (the stream is
 * Rust's), and never in a study session. Everything else — every web build,
 * the embed — shows the node with a light that explains instead of connecting.
 */
export function galeaAvailable(): boolean {
  return bridge.available() && !inStudy();
}

export function getGaleaSource(): GaleaSource {
  return source;
}

export function getGaleaIp(): string {
  return ip;
}

export function getGaleaMains(): GaleaMains {
  if (mains === null) mains = readStoredGaleaMains();
  return mains;
}

/** Is the text in the IP field usable: empty (search for the headset) or a
 *  private address. The simulated source reads no address at all. */
export function galeaIpUsable(text: string): boolean {
  return text === '' || isGaleaAddress(text);
}

/**
 * The live values, in `GALEA_OUTPUTS` order — the SAME array for the life of
 * the page, all zero whenever nothing is streaming. Read it; never write it.
 */
export function readGaleaValues(): Float32Array {
  return values;
}

/** Nothing is streaming (any more): the outputs read zero. */
function zeroValues(): void {
  values.fill(0);
}

/**
 * The signal page asked for something. The bytes are read against the closed
 * lists (`decodeGaleaAsk`), and a request naming nothing in them is dropped.
 * Mains is this machine's preference, so it is set here; every other request
 * is the node's, and goes to the registered sink. No path can start a stream:
 * `setGaleaMains` and a node edit only reconfigure the one that is running.
 */
function applyAsk(bytes: Uint8Array): void {
  const asked = decodeGaleaAsk(bytes);
  if (asked === null) return;
  let ask: GaleaNodeAsk = asked.kind === 'sockets' ? asked : { kind: 'sockets', shown: 0 };
  if (asked.kind === 'setting') {
    const field = asked.field;
    if (field === 'mains') {
      setGaleaMains(asked.value);
      return;
    }
    ask = { kind: 'setting', field, value: asked.value };
  }
  try {
    askSink?.(ask);
  } catch {
    // A frame handler runs outside React: a throw here would be unhandled.
  }
}

function onFrame(session: number, message: unknown): void {
  // A frame of a session that ended or was replaced: its numbers describe a
  // stream the user already left.
  if (session !== running) return;
  let bytes: Uint8Array;
  try {
    bytes = desktopBytes(message);
  } catch {
    return;
  }
  if (bytes.length < 2) return;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  switch (bytes[0]) {
    case GALEA_FRAME_STATE: {
      if (bytes.length !== STATE_FRAME_BYTES) return;
      const next = STATE_STATUS.get(bytes[1]);
      if (next === undefined) return;
      const pps = view.getFloat32(2, true);
      const battery = view.getFloat32(6, true);
      setInfo(
        Number.isFinite(pps) && pps > 0 ? Math.min(MAX_PPS, Math.round(pps)) : 0,
        Number.isFinite(battery) && battery >= 0 && battery <= 100 ? Math.round(battery) : null,
      );
      if (next !== 'on') zeroValues();
      setStatus(next);
      return;
    }
    case GALEA_FRAME_VALUES: {
      if (bytes.length !== VALUES_FRAME_BYTES || status !== 'on') return;
      for (let i = 0; i < values.length; i++) {
        const v = view.getFloat32(1 + 4 * i, true);
        values[i] = Number.isFinite(v) ? v : 0;
      }
      return;
    }
    case GALEA_FRAME_SETTING: {
      if (bytes.length < SETTING_FRAME_MIN_BYTES || bytes.length > SETTING_FRAME_MAX_BYTES) return;
      applyAsk(bytes.subarray(1));
      return;
    }
    case GALEA_FRAME_END: {
      running = null;
      lastDoc = null;
      zeroValues();
      setInfo(0, null);
      setStatus(END_STATUS.get(bytes[1]) ?? 'failed');
      return;
    }
    default:
      return;
  }
}

function currentConfig(doc: GaleaDocSettings): GaleaConfig {
  return { ...doc, mains: getGaleaMains(), wired };
}

/** Ask Rust for a new session with the current source, address and settings. A
 *  session already running is REPLACED by Rust (it stops the old stream). */
function start(doc: GaleaDocSettings): boolean {
  const previous = running;
  /** A start that is never sent must still end the session it was to replace. */
  const refuse = (next: GaleaStatus): false => {
    running = null;
    lastDoc = null;
    zeroValues();
    setInfo(0, null);
    if (previous !== null) bridge.stop({ session: previous }).catch(() => {});
    setStatus(next);
    return false;
  };
  // Refused here as well as in Rust, so a mistyped address says so at once.
  if (source === 'galea' && !galeaIpUsable(ip)) return refuse('bad-address');
  const session = ++lastSession;
  const config = currentConfig(doc);
  let channel: unknown | null = null;
  try {
    channel = bridge.channel((message) => onFrame(session, message));
  } catch {
    channel = null;
  }
  if (channel === null) return refuse('failed');
  running = session;
  lastDoc = doc;
  sentKey = galeaConfigKey(config);
  zeroValues();
  setInfo(0, null);
  setStatus('starting');
  // The simulated source is sent no address: it opens no socket.
  const args: GaleaStartArgs = { session, source, ip: source === 'galea' ? ip : '', config, onEvent: channel };
  bridge.start(args).catch((e: unknown) => {
    // The command rejects only when it sent no END frame of its own (Tauri
    // refused the arguments, or the caller is not the main window).
    if (running !== session) return;
    running = null;
    lastDoc = null;
    zeroValues();
    setInfo(0, null);
    setStatus(errorText(e).startsWith('E_BAD_ADDRESS') ? 'bad-address' : 'failed');
  });
  return true;
}

/**
 * Start a stream. MUST be called from the arm light's click (see the header).
 * Returns whether a start was sent. A no-op where the build cannot stream and
 * while a session is already running — a redundant call is not a second start.
 */
export function armGalea(doc: GaleaDocSettings): boolean {
  if (!galeaAvailable()) return false;
  if (running !== null) return false;
  return start(doc);
}

/**
 * Stop the stream: Rust sends the headset its stop command and the values go
 * back to zero. Idempotent, and it also clears a failure back to `off`.
 */
export function disarmGalea(): void {
  const session = running;
  running = null;
  lastDoc = null;
  zeroValues();
  setInfo(0, null);
  if (session !== null) bridge.stop({ session }).catch(() => {});
  setStatus('off');
}

/** True while the user wants a stream: from the click until it stops or fails. */
export function galeaArmIntent(): boolean {
  return running !== null;
}

/** A change of destination while a session runs moves the running session;
 *  with none running it only stores the choice. Never a way to start one. */
function restartIfRunning(): void {
  if (running === null || lastDoc === null) return;
  start(lastDoc);
}

/** Choose the source. SESSION-only. Redirects a running stream; starts none. */
export function setGaleaSource(next: unknown): void {
  const decoded = decodeGaleaChoice(GALEA_SOURCES, next);
  if (decoded === source) return;
  source = decoded;
  emit();
  restartIfRunning();
}

/** Set the address the IP field holds ('' = search). SESSION-only. Redirects
 *  a running Galea stream; starts none. */
export function setGaleaIp(next: unknown): void {
  const text = typeof next === 'string' ? next.slice(0, GALEA_IP_MAX_LENGTH) : '';
  if (text === ip) return;
  ip = text;
  emit();
  if (source === 'galea') restartIfRunning();
}

/** Choose the mains frequency (a per-machine preference, utils/galeaPrefs.ts)
 *  and hand it to a running stream. */
export function setGaleaMains(next: unknown): void {
  const decoded = decodeGaleaChoice(GALEA_MAINS, next);
  if (decoded === getGaleaMains()) return;
  mains = decoded;
  writeStoredGaleaMains(decoded);
  emit();
  if (lastDoc !== null) configureGalea(lastDoc);
}

/**
 * Which of the node's outputs carry a wire (a mask). Kept here whether or not
 * a stream runs, so a start tells the signal page at once; a running stream is
 * handed it. Starts nothing: it changes only what the page shows locked.
 */
export function setGaleaWired(mask: number): void {
  const next = Number.isInteger(mask) ? mask & GALEA_OUTPUT_MASK : 0;
  if (next === wired) return;
  wired = next;
  if (lastDoc !== null) configureGalea(lastDoc);
}

/**
 * Hand the node's current settings to the RUNNING stream. With none running it
 * does nothing — which is what lets the preview call it from an effect.
 */
export function configureGalea(doc: GaleaDocSettings): void {
  if (running === null) return;
  lastDoc = doc;
  const config = currentConfig(doc);
  const key = galeaConfigKey(config);
  if (key === sentKey) return;
  sentKey = key;
  bridge.configure({ session: running, config }).catch(() => {});
}

/**
 * Open the signal page in the web browser ("Signals…" in the node's menu).
 * Rust serves it on this computer only, at an address made anew each time the
 * server starts, and opens the browser itself: this side never learns the
 * address. The page watches the running stream (with none running it says so)
 * and connects to nothing, so opening it never starts a stream. Refused where
 * the build cannot stream and in a study session, like the stream itself.
 * Resolves to whether the page was opened.
 */
export function openGaleaView(language: string): Promise<boolean> {
  if (!galeaAvailable()) return Promise.resolve(false);
  // Two languages exist; anything else is English (Rust reads it the same way).
  const lang = language === 'lv' ? 'lv' : 'en';
  try {
    return bridge.view({ lang }).then(
      () => true,
      () => false,
    );
  } catch {
    return Promise.resolve(false);
  }
}

/** Tests only: swap the Tauri bridge for a fake (and, optionally, the study
 *  flag) and put the session back to its boot state. Pass null to restore the
 *  real bridge and the real flag. The session counter is NOT reset: a token is
 *  never reused. */
export function resetGaleaSessionForTest(
  fake: GaleaDesktopBridge | null,
  study: (() => boolean) | null = null,
): void {
  bridge = fake ?? tauriGaleaBridge;
  inStudy = study ?? isEvalMode;
  status = 'off';
  running = null;
  source = GALEA_SOURCES[0];
  ip = '';
  mains = null;
  lastDoc = null;
  sentKey = '';
  wired = 0;
  info = NO_INFO;
  zeroValues();
  listeners.clear();
  askSink = null;
}
