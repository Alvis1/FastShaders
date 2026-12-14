import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  GALEA_IP_MAX_LENGTH,
  armGalea,
  configureGalea,
  disarmGalea,
  galeaArmIntent,
  galeaAvailable,
  galeaIpUsable,
  getGaleaInfo,
  getGaleaIp,
  getGaleaMains,
  getGaleaSource,
  getGaleaStatus,
  isGaleaActive,
  openGaleaView,
  readGaleaValues,
  resetGaleaSessionForTest,
  setGaleaIp,
  setGaleaMains,
  setGaleaAskSink,
  setGaleaWired,
  setGaleaSource,
  subscribeGalea,
  type GaleaDesktopBridge,
  type GaleaStartArgs,
} from './galeaSession';
import {
  GALEA_END_BAD_ADDRESS,
  GALEA_END_NOT_FOUND,
  GALEA_END_NOT_READY,
  GALEA_END_REPLACED,
  GALEA_END_SOCKET,
  GALEA_END_STOPPED,
  GALEA_FRAME_END,
  GALEA_FRAME_SETTING,
  GALEA_FRAME_STATE,
  GALEA_FRAME_VALUES,
  GALEA_STATE_CONNECTING,
  GALEA_STATE_SEARCHING,
  GALEA_STATE_SILENT,
  GALEA_STATE_STREAMING,
} from './desktopIpc';
import {
  GALEA_ASK_BAND,
  GALEA_ASK_SENSORS,
  GALEA_ASK_SOCKETS,
  GALEA_DEFAULT_SHOWN,
  GALEA_OUTPUTS,
  GALEA_SETTING_FIELDS,
  GALEA_SETTING_OPTIONS,
  galeaOutputMask,
  readGaleaSettings,
  type GaleaConfig,
  type GaleaNodeAsk,
} from './galeaOutputs';
import { GALEA_MAINS_KEY } from './galeaPrefs';

/**
 * The Galea session's consent model, driven through a FAKE desktop bridge.
 *
 * The owner's rule: "the arm light is the ONLY path that starts a connection: a
 * real click, never an effect, message, store subscription or anything a loaded
 * `.fastshader` can reach. Changing a setting never starts one; it only
 * reconfigures a running one." What this file can hold to that:
 *
 *   - a build with no desktop bridge (every web build, the embed) and a study
 *     session send NOTHING, whatever is called;
 *   - with nothing running, no setter, no configure and no frame starts one;
 *   - the generation token: a frame, a rejection or an END of a session that
 *     was stopped or replaced changes nothing;
 *   - where to connect (source, address) is module state and is never sent
 *     anywhere but the start command;
 *   - and, by a source sweep, that `armGalea` has exactly ONE caller.
 */

interface FakeBridge extends GaleaDesktopBridge {
  starts: GaleaStartArgs[];
  configures: Array<{ session: number; config: GaleaConfig }>;
  stops: number[];
  views: string[];
  /** Makes the next `view` reject (the browser could not be opened). */
  failNextView: boolean;
  channels: Array<(message: unknown) => void>;
  /** Deliver one frame on the channel of the i-th start (default: the last). */
  send(frame: Uint8Array, index?: number): void;
  failNextStart: unknown;
  noChannel: boolean;
  present: boolean;
}

const NO_FAILURE = Symbol('no failure');

function fakeBridge(): FakeBridge {
  const fake: FakeBridge = {
    starts: [],
    configures: [],
    stops: [],
    views: [],
    failNextView: false,
    channels: [],
    failNextStart: NO_FAILURE,
    noChannel: false,
    present: true,
    available: () => fake.present,
    channel(onMessage) {
      if (fake.noChannel) return null;
      fake.channels.push(onMessage);
      return { id: fake.channels.length };
    },
    start(args) {
      fake.starts.push(args);
      if (fake.failNextStart !== NO_FAILURE) {
        const error = fake.failNextStart;
        fake.failNextStart = NO_FAILURE;
        return Promise.reject(error);
      }
      return Promise.resolve(null);
    },
    configure(args) {
      fake.configures.push(args);
      return Promise.resolve(null);
    },
    stop(args) {
      fake.stops.push(args.session);
      return Promise.resolve(null);
    },
    view(args) {
      fake.views.push(args.lang);
      if (fake.failNextView) {
        fake.failNextView = false;
        return Promise.reject(new Error('E_FAILED'));
      }
      return Promise.resolve(null);
    },
    send(frame, index = fake.channels.length - 1) {
      fake.channels[index](frame.buffer.slice(frame.byteOffset, frame.byteOffset + frame.byteLength));
    },
  };
  return fake;
}

function stateFrame(state: number, pps = 0, battery = -1): Uint8Array {
  const bytes = new Uint8Array(10);
  bytes[0] = GALEA_FRAME_STATE;
  bytes[1] = state;
  const view = new DataView(bytes.buffer);
  view.setFloat32(2, pps, true);
  view.setFloat32(6, battery, true);
  return bytes;
}

function valuesFrame(values: (i: number) => number): Uint8Array {
  const bytes = new Uint8Array(1 + 4 * GALEA_OUTPUTS.length);
  bytes[0] = GALEA_FRAME_VALUES;
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < GALEA_OUTPUTS.length; i++) view.setFloat32(1 + 4 * i, values(i), true);
  return bytes;
}

/** A SETTING frame: the signal page asked for option `value` of setting `field`. */
const settingFrame = (field: number, value: number) => new Uint8Array([GALEA_FRAME_SETTING, field, value]);
/** A SETTING frame carrying the page's socket ticks, as an output mask. */
const socketsFrame = (mask: number) =>
  new Uint8Array([GALEA_FRAME_SETTING, GALEA_ASK_SOCKETS, mask & 0xff, (mask >> 8) & 0xff, (mask >> 16) & 0xff]);
/** A SETTING frame carrying the page's sensor ticks, as the mask of the sensors left out. */
const sensorsFrame = (off: number) =>
  new Uint8Array([GALEA_FRAME_SETTING, GALEA_ASK_SENSORS, off & 0xff, (off >> 8) & 0xff, (off >> 16) & 0xff, (off >>> 24) & 0xff]);
/** What a sink was handed, as `field value`, `sockets <mask>`, `sensors <mask>`, `band <group> <low>-<high>` or `compensation <mask> <source>:<percent>,…`. */
const said = (ask: GaleaNodeAsk): [string, string] =>
  ask.kind === 'setting'
    ? [ask.field, ask.value]
    : ask.kind === 'sockets'
      ? ['sockets', String(ask.shown)]
      : ask.kind === 'sensors'
        ? ['sensors', String(ask.off)]
        : ask.kind === 'band'
          ? [`band ${ask.group}`, `${ask.band[0]}-${ask.band[1]}`]
          : [`compensation ${ask.channels}`, ask.terms.map(([s, p]) => `${s}:${p}`).join(',')];
/** A SETTING frame carrying the page's band for group `group` (its place in GALEA_BAND_GROUPS), in tenths of a hertz. */
const bandFrame = (group: number, low: number, high: number) =>
  new Uint8Array([GALEA_FRAME_SETTING, GALEA_ASK_BAND, group, low & 0xff, low >> 8, high & 0xff, high >> 8]);

const endFrame = (reason: number) => new Uint8Array([GALEA_FRAME_END, reason]);
const DOC = readGaleaSettings({});
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const allZero = () => [...readGaleaValues()].every((v) => v === 0);

let fake: FakeBridge;

beforeEach(() => {
  fake = fakeBridge();
  resetGaleaSessionForTest(fake);
});

afterEach(() => {
  resetGaleaSessionForTest(null);
  vi.unstubAllGlobals();
});

describe('where the build cannot stream, nothing is ever sent', () => {
  it('the REAL bridge is unavailable outside the desktop app: armGalea returns false', () => {
    // This suite runs as a web build (`__FS_DESKTOP__` is false), so the real
    // bridge is what every hosted page and the embed have.
    resetGaleaSessionForTest(null);
    expect(galeaAvailable()).toBe(false);
    expect(armGalea(DOC)).toBe(false);
    expect(getGaleaStatus()).toBe('off');
    expect(galeaArmIntent()).toBe(false);
  });

  it('even with a Tauri object on the page, a web BUILD invokes no command', () => {
    // `available` needs both halves: the desktop build AND the injected
    // bridge. A page that merely defines `window.__TAURI__` gets nothing.
    const invoke = vi.fn(() => Promise.resolve(null));
    class Channel {
      onmessage: unknown = null;
    }
    vi.stubGlobal('window', { __TAURI__: { core: { invoke, Channel } } });
    resetGaleaSessionForTest(null);
    const available = galeaAvailable();
    const armed = armGalea(DOC);
    setGaleaSource('simulated');
    setGaleaIp('192.168.1.20');
    setGaleaMains('60');
    configureGalea(readGaleaSettings({ range: 'raw' }));
    disarmGalea();
    const calls = invoke.mock.calls.length;
    vi.unstubAllGlobals();
    expect(available).toBe(false);
    expect(armed).toBe(false);
    expect(calls).toBe(0);
  });

  it('a bridge that reports itself absent starts nothing, whatever is called', () => {
    fake.present = false;
    expect(galeaAvailable()).toBe(false);
    expect(armGalea(DOC)).toBe(false);
    setGaleaSource('simulated');
    setGaleaIp('10.0.0.5');
    setGaleaMains('off');
    configureGalea(DOC);
    disarmGalea();
    expect(fake.starts).toEqual([]);
    expect(fake.configures).toEqual([]);
    expect(fake.stops).toEqual([]);
    expect(fake.channels).toEqual([]);
  });

  it('a study session refuses on every build, the desktop app included', () => {
    resetGaleaSessionForTest(fake, () => true);
    expect(fake.available()).toBe(true);
    expect(galeaAvailable()).toBe(false);
    expect(armGalea(DOC)).toBe(false);
    setGaleaSource('simulated');
    expect(armGalea(DOC)).toBe(false);
    expect(fake.starts).toEqual([]);
    expect(fake.channels).toEqual([]);
    expect(getGaleaStatus()).toBe('off');
  });

  it('the study flag in the app is isEvalMode, and nothing but a test can swap it', () => {
    const src = readFileSync(path.resolve(__dirname, 'galeaSession.ts'), 'utf8');
    expect(src).toContain('let inStudy: () => boolean = isEvalMode;');
    expect(src).toContain('inStudy = study ?? isEvalMode;');
    expect(src.split('inStudy =').length - 1).toBe(1);
  });
});

describe('only armGalea starts a stream', () => {
  it('with nothing running, no setter and no configure sends anything', () => {
    setGaleaSource('simulated');
    setGaleaSource('galea');
    setGaleaIp('192.168.1.20');
    setGaleaIp('');
    setGaleaMains('60');
    setGaleaMains('50');
    configureGalea(readGaleaSettings({ emgMode: 'onoff', range: 'raw' }));
    disarmGalea();
    expect(fake.starts).toEqual([]);
    expect(fake.configures).toEqual([]);
    expect(fake.stops).toEqual([]);
    expect(getGaleaStatus()).toBe('off');
  });

  it('arm sends ONE start carrying the session, the source, the address and the config', () => {
    setGaleaIp('192.168.1.20');
    expect(
      armGalea(
        readGaleaSettings({
          eegRegion: 'frontal',
          smoothing: 'heavy',
          sensorsOff: 'o1,eda',
          emgBand: '30-100',
          compensation: 'f1:eog_v:-32,f2:avg:-100',
        }),
      ),
    ).toBe(true);
    expect(fake.starts).toHaveLength(1);
    const start = fake.starts[0];
    expect(start.source).toBe('galea');
    expect(start.ip).toBe('192.168.1.20');
    expect(start.config).toEqual({
      eegFilter: 'band-blink',
      eegRegion: 'frontal',
      emgMode: 'envelope',
      smoothing: 'heavy',
      range: 'unit',
      shown: galeaOutputMask(GALEA_DEFAULT_SHOWN),
      mains: '50',
      wired: 0,
      sensorsOff: (1 << 14) | (1 << 25),
      // Five pairs in tenths of a hertz, as galea.rs ConfigArgs::bands takes them.
      bands: [[0, 0], [300, 1000], [0, 0], [0, 0], [0, 0]],
      // Rows of three whole numbers, as galea.rs ConfigArgs::compensation takes them.
      compensation: [
        [8, 5, -32],
        [9, 24, -100],
      ],
    });
    expect(Number.isInteger(start.session) && start.session > 0).toBe(true);
    expect(start.onEvent).not.toBeNull();
    expect(getGaleaStatus()).toBe('starting');
    expect(galeaArmIntent()).toBe(true);
  });

  it('a second arm while one runs is not a second start', () => {
    expect(armGalea(DOC)).toBe(true);
    expect(armGalea(DOC)).toBe(false);
    fake.send(stateFrame(GALEA_STATE_STREAMING, 250));
    expect(armGalea(DOC)).toBe(false);
    expect(fake.starts).toHaveLength(1);
  });

  it('the simulated source is sent NO address, whatever the field holds', () => {
    setGaleaIp('192.168.1.20');
    setGaleaSource('simulated');
    armGalea(DOC);
    expect(fake.starts[0].source).toBe('simulated');
    expect(fake.starts[0].ip).toBe('');
  });

  it('every session gets a fresh token, also across a reset', () => {
    armGalea(DOC);
    disarmGalea();
    armGalea(DOC);
    const [a, b] = fake.starts.map((s) => s.session);
    expect(b).toBeGreaterThan(a);
    const next = fakeBridge();
    resetGaleaSessionForTest(next);
    armGalea(DOC);
    expect(next.starts[0].session).toBeGreaterThan(b);
  });

  it('armGalea has exactly ONE caller in the app: the arm light', () => {
    // The sweep that makes the sentence above true for the whole source tree:
    // an effect, a message handler or a store subscription that called it
    // would be a second path.
    const root = path.resolve(__dirname, '..');
    const callers: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) {
          walk(full);
        } else if (/\.tsx?$/.test(name) && !/\.test\.ts$/.test(name)) {
          const code = readFileSync(full, 'utf8')
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/^\s*\/\/.*$/gm, '');
          if (/\barmGalea\s*\(/.test(code)) callers.push(path.relative(root, full));
        }
      }
    };
    walk(root);
    expect(callers.sort()).toEqual([
      path.join('components', 'NodeEditor', 'nodes', 'GaleaNodeButton.tsx'),
      path.join('utils', 'galeaSession.ts'),
    ]);
    // And in the button it runs inside the click handler, nowhere else.
    const button = readFileSync(path.join(root, 'components', 'NodeEditor', 'nodes', 'GaleaNodeButton.tsx'), 'utf8');
    expect(button.match(/\barmGalea\(/g)).toHaveLength(1);
    expect(button).toMatch(/onClick=\{[\s\S]*?armGalea\(settings\)[\s\S]*?\}\}/);
    expect(button).not.toMatch(/useEffect|useLayoutEffect/);
  });

  it('the preview pump and the settings menu cannot start one: neither imports armGalea', () => {
    const root = path.resolve(__dirname, '..');
    for (const rel of [
      path.join('components', 'Preview', 'useGaleaPump.ts'),
      path.join('components', 'NodeEditor', 'menus', 'GaleaNodeSettings.tsx'),
      path.join('components', 'NodeEditor', 'nodes', 'GaleaNode.tsx'),
      path.join('components', 'Preview', 'ShaderPreview.tsx'),
    ]) {
      const imports = readFileSync(path.join(root, rel), 'utf8').match(/import\s*\{[^}]*\}\s*from\s*'[^']*galeaSession'/g) ?? [];
      for (const statement of imports) expect(statement, rel).not.toMatch(/\barmGalea\b/);
    }
  });

  it('the start command is named in ONE module, the session', () => {
    const root = path.resolve(__dirname, '..');
    const users: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.tsx?$/.test(name) && !/\.test\.ts$/.test(name) && /\bGALEA_START\b|'galea_start'/.test(readFileSync(full, 'utf8'))) {
          users.push(path.relative(root, full));
        }
      }
    };
    walk(root);
    expect(users.sort()).toEqual([path.join('utils', 'desktopIpc.ts'), path.join('utils', 'galeaSession.ts')]);
  });
});

describe('a setting reconfigures a running stream and never starts one', () => {
  it('configure is sent once per CHANGED config, for the running session', () => {
    armGalea(DOC);
    const session = fake.starts[0].session;
    configureGalea(DOC);
    expect(fake.configures).toEqual([]);
    configureGalea(readGaleaSettings({ emgMode: 'onoff' }));
    configureGalea(readGaleaSettings({ emgMode: 'onoff' }));
    expect(fake.configures).toHaveLength(1);
    expect(fake.configures[0].session).toBe(session);
    expect(fake.configures[0].config.emgMode).toBe('onoff');
    expect(fake.starts).toHaveLength(1);
  });

  it('mains reaches a running stream as a configure, with the node\'s last settings', () => {
    armGalea(readGaleaSettings({ range: 'raw' }));
    setGaleaMains('60');
    expect(fake.configures).toHaveLength(1);
    expect(fake.configures[0].config).toMatchObject({ mains: '60', range: 'raw' });
    setGaleaMains('60');
    expect(fake.configures).toHaveLength(1);
    expect(fake.starts).toHaveLength(1);
  });

  it('after a stop, a later configure is silent', () => {
    armGalea(DOC);
    disarmGalea();
    configureGalea(readGaleaSettings({ range: 'raw' }));
    setGaleaMains('off');
    setGaleaWired(5);
    expect(fake.configures).toEqual([]);
  });

  it('the wired sockets are kept while idle, told at the start, and reach a running stream', () => {
    setGaleaWired(galeaOutputMask(['alpha']));
    expect(fake.configures).toEqual([]);
    expect(fake.starts).toEqual([]);
    armGalea(DOC);
    expect(fake.starts[0].config.wired).toBe(4);
    setGaleaWired(galeaOutputMask(['alpha', 'motion']));
    setGaleaWired(galeaOutputMask(['alpha', 'motion']));
    expect(fake.configures).toHaveLength(1);
    expect(fake.configures[0].config).toMatchObject({ wired: 4 | (1 << 21), eegFilter: 'band-blink' });
    // No bit past the outputs, and a number that is no mask is none.
    setGaleaWired(1 << 22);
    expect(fake.configures[fake.configures.length - 1].config.wired).toBe(0);
    setGaleaWired(5);
    setGaleaWired(NaN);
    expect(fake.configures[fake.configures.length - 1].config.wired).toBe(0);
    expect(fake.starts).toHaveLength(1);
  });

  it('a new destination MOVES a running stream (a replacing start) and starts none when idle', () => {
    setGaleaSource('simulated');
    expect(fake.starts).toEqual([]);
    armGalea(DOC);
    setGaleaSource('galea');
    expect(fake.starts).toHaveLength(2);
    expect(fake.starts[1].source).toBe('galea');
    expect(fake.starts[1].session).toBeGreaterThan(fake.starts[0].session);
    setGaleaIp('10.1.2.3');
    expect(fake.starts).toHaveLength(3);
    expect(fake.starts[2].ip).toBe('10.1.2.3');
    // An address typed while the simulated source runs moves nothing.
    setGaleaSource('simulated');
    const count = fake.starts.length;
    setGaleaIp('10.9.9.9');
    expect(fake.starts).toHaveLength(count);
  });

  it('an unchanged source or address sends nothing', () => {
    armGalea(DOC);
    setGaleaSource('galea');
    setGaleaIp('');
    expect(fake.starts).toHaveLength(1);
  });
});

/**
 * The signal page ("Signals…" in the node's menu) is a page in the web browser
 * that Rust serves on this computer only. Opening it is ONE command that
 * carries a language and nothing else, and what the page may ask for arrives
 * as a SETTING frame of the running session: one filter setting, by two small
 * numbers. Neither is a way to connect.
 */
describe('the signal page watches a stream and never starts one', () => {
  it('opening it with nothing running is one command, and sends nothing else at all', async () => {
    expect(await openGaleaView('en')).toBe(true);
    expect(fake.views).toEqual(['en']);
    expect(fake.starts).toEqual([]);
    expect(fake.configures).toEqual([]);
    expect(fake.stops).toEqual([]);
    expect(fake.channels).toEqual([]);
    expect(getGaleaStatus()).toBe('off');
    expect(galeaArmIntent()).toBe(false);
  });

  it('opening it over a running stream neither restarts nor reconfigures it', async () => {
    armGalea(DOC);
    fake.send(stateFrame(GALEA_STATE_STREAMING, 250));
    expect(await openGaleaView('lv')).toBe(true);
    expect(fake.views).toEqual(['lv']);
    expect(fake.starts).toHaveLength(1);
    expect(fake.configures).toEqual([]);
    expect(fake.stops).toEqual([]);
  });

  it('it does not open where the build cannot stream, or in a study session', async () => {
    fake.present = false;
    expect(await openGaleaView('en')).toBe(false);
    resetGaleaSessionForTest(fake, () => true);
    fake.present = true;
    expect(await openGaleaView('en')).toBe(false);
    expect(fake.views).toEqual([]);
  });

  it('the command carries one of two languages, whatever it was handed', async () => {
    for (const language of ['lv', 'en', '', 'de', 'lv&x=1', '../', 'LV']) await openGaleaView(language);
    expect(fake.views).toEqual(['lv', 'en', 'en', 'en', 'en', 'en', 'en']);
  });

  it('a browser that did not open reads as not opened, and is no error', async () => {
    fake.failNextView = true;
    expect(await openGaleaView('en')).toBe(false);
    expect(await openGaleaView('en')).toBe(true);
  });

  it('a request for a node setting goes to the registered sink by NAME, from the closed lists', () => {
    const asked: Array<[string, string]> = [];
    setGaleaAskSink((ask) => asked.push(said(ask)));
    armGalea(DOC);
    fake.send(stateFrame(GALEA_STATE_STREAMING, 250));
    fake.send(settingFrame(0, 1));
    fake.send(settingFrame(1, 4));
    fake.send(settingFrame(2, 1));
    fake.send(settingFrame(4, 3));
    fake.send(settingFrame(5, 1));
    fake.send(settingFrame(5, 0));
    fake.send(socketsFrame(galeaOutputMask(['alpha', 'motion'])));
    fake.send(socketsFrame(0));
    fake.send(sensorsFrame((1 << 8) | (1 << 26)));
    fake.send(sensorsFrame(0));
    fake.send(bandFrame(1, 300, 1000));
    fake.send(bandFrame(4, 0, 0));
    expect(asked).toEqual([
      ['eegFilter', 'band'],
      ['eegRegion', 'occipital'],
      ['emgMode', 'onoff'],
      ['smoothing', 'heavy'],
      ['range', 'raw'],
      ['range', 'unit'],
      ['sockets', String(4 | (1 << 21))],
      ['sockets', '0'],
      ['sensors', String((1 << 8) | (1 << 26))],
      ['sensors', '0'],
      ['band emg', '300-1000'],
      ['band pulse', '0-0'],
    ]);
    // A request is not a start, a stop or — by itself — a configure: the node
    // edit the sink makes is what reconfigures (the preview pump's effect).
    expect(fake.starts).toHaveLength(1);
    expect(fake.configures).toEqual([]);
    expect(fake.stops).toEqual([]);
  });

  it('a request for Mains sets this machine\'s preference and reconfigures the running stream', () => {
    const asked: unknown[] = [];
    setGaleaAskSink((ask) => asked.push(ask));
    armGalea(DOC);
    const session = fake.starts[0].session;
    fake.send(stateFrame(GALEA_STATE_STREAMING, 250));
    fake.send(settingFrame(GALEA_SETTING_FIELDS.indexOf('mains'), 1));
    expect(getGaleaMains()).toBe('60');
    expect(fake.configures).toEqual([{ session, config: { ...fake.starts[0].config, mains: '60' } }]);
    // The same request again changes nothing and sends nothing.
    fake.send(settingFrame(GALEA_SETTING_FIELDS.indexOf('mains'), 1));
    expect(fake.configures).toHaveLength(1);
    // Mains is not the node's: the sink never hears of it.
    expect(asked).toEqual([]);
    expect(fake.starts).toHaveLength(1);
  });

  it('a request that names nothing in the lists changes nothing', () => {
    const asked: unknown[] = [];
    setGaleaAskSink((ask) => asked.push(ask));
    armGalea(DOC);
    fake.send(stateFrame(GALEA_STATE_STREAMING, 250));
    for (const frame of [
      settingFrame(GALEA_SETTING_FIELDS.length, 0),
      settingFrame(255, 0),
      ...GALEA_SETTING_FIELDS.map((name, field) => settingFrame(field, GALEA_SETTING_OPTIONS[name].length)),
      settingFrame(0, 255),
      new Uint8Array([GALEA_FRAME_SETTING, 0]),
      new Uint8Array([GALEA_FRAME_SETTING, 0, 1, 0]),
      new Uint8Array([GALEA_FRAME_SETTING]),
      // Sockets: a bit past the outputs, one byte short, one long.
      socketsFrame(1 << 22),
      new Uint8Array([GALEA_FRAME_SETTING, GALEA_ASK_SOCKETS, 4, 0]),
      new Uint8Array([GALEA_FRAME_SETTING, GALEA_ASK_SOCKETS, 4, 0, 0, 0]),
      // Sensors: X1 (no output is made from it), the top bit, one byte short, one long.
      sensorsFrame(1 << 18),
      sensorsFrame(1 << 31),
      new Uint8Array([GALEA_FRAME_SETTING, GALEA_ASK_SENSORS, 0, 1, 0]),
      new Uint8Array([GALEA_FRAME_SETTING, GALEA_ASK_SENSORS, 0, 1, 0, 0, 0]),
      // Bands: a sixth group, an edge past EDA's top, under 1 Hz wide, one byte short, one long.
      bandFrame(5, 0, 0),
      bandFrame(3, 0, 201),
      bandFrame(0, 10, 19),
      new Uint8Array([GALEA_FRAME_SETTING, GALEA_ASK_BAND, 0, 10, 0, 40]),
      new Uint8Array([GALEA_FRAME_SETTING, GALEA_ASK_BAND, 0, 10, 0, 40, 1, 0]),
    ]) {
      fake.send(frame);
    }
    expect(asked).toEqual([]);
    expect(getGaleaMains()).toBe('50');
    expect(fake.configures).toEqual([]);
    expect(fake.starts).toHaveLength(1);
  });

  it('a stopped or replaced session\'s request is dropped', () => {
    const asked: unknown[] = [];
    setGaleaAskSink((ask) => asked.push(ask));
    armGalea(DOC);
    fake.send(stateFrame(GALEA_STATE_STREAMING, 250));
    setGaleaSource('simulated'); // a replacing start: channel 1
    fake.send(settingFrame(0, 1), 0);
    fake.send(settingFrame(3, 2), 0);
    fake.send(socketsFrame(1), 0);
    fake.send(sensorsFrame(1), 0);
    disarmGalea();
    fake.send(settingFrame(0, 1), 1);
    fake.send(settingFrame(3, 2), 1);
    fake.send(socketsFrame(1), 1);
    expect(asked).toEqual([]);
    expect(getGaleaMains()).toBe('50');
    expect(fake.starts).toHaveLength(2);
    expect(getGaleaStatus()).toBe('off');
  });

  it('with no sink registered a node request does nothing, and a sink that throws breaks nothing', () => {
    armGalea(DOC);
    fake.send(stateFrame(GALEA_STATE_STREAMING, 250));
    expect(() => fake.send(settingFrame(0, 1))).not.toThrow();
    expect(() => fake.send(socketsFrame(1))).not.toThrow();
    setGaleaAskSink(() => {
      throw new Error('no node');
    });
    expect(() => fake.send(settingFrame(0, 1))).not.toThrow();
    expect(() => fake.send(socketsFrame(1))).not.toThrow();
    fake.send(valuesFrame(() => 0.5));
    expect(readGaleaValues()[0]).toBe(0.5);
    expect(getGaleaStatus()).toBe('on');
  });

  it('the page\'s way in can start nothing, and each end of it has ONE caller', () => {
    const root = path.resolve(__dirname, '..');
    const code = (rel: string) =>
      readFileSync(path.join(root, rel), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
    // The store-aware half that writes a node setting names no way to connect.
    const forbidden = /\barmGalea\b|\bdisarmGalea\b|\bsetGaleaSource\b|\bsetGaleaIp\b|\binvokeDesktop\b|\btauriBridge\b|\bGALEA_START\b|\bGALEA_CONFIGURE\b|\bGALEA_STOP\b|\bgaleaSession\b/;
    const edit = code(path.join('utils', 'galeaViewEdit.ts'));
    expect(edit).not.toMatch(forbidden);
    expect([...edit.matchAll(/from '([^']+)'/g)].map((m) => m[1]).sort()).toEqual([
      './galeaOutputs',
      '@/store/useAppStore',
      '@/types',
    ]);
    // In the session, a SETTING frame reaches exactly `applyAsk`, which sets
    // Mains or calls the sink: no start, no source, no address.
    const session = code(path.join('utils', 'galeaSession.ts'));
    expect(session).toMatch(
      /case GALEA_FRAME_SETTING: \{\s*if \(bytes\.length < SETTING_FRAME_MIN_BYTES \|\| bytes\.length > SETTING_FRAME_MAX_BYTES\) return;\s*applyAsk\(bytes\.subarray\(1\)\);\s*return;\s*\}/,
    );
    expect(session).toContain('const SETTING_FRAME_MAX_BYTES = 1 + GALEA_ASK_MAX_BYTES;');
    const apply = session.slice(session.indexOf('function applyAsk('), session.indexOf('function onFrame('));
    expect(apply).toContain('const asked = decodeGaleaAsk(bytes);');
    expect(apply).not.toMatch(/\bstart\(|\barmGalea\b|\bsetGaleaSource\b|\bsetGaleaIp\b|\brestartIfRunning\b|\bbridge\./);
    // Who calls what, over every source file.
    const callers = (pattern: RegExp): string[] => {
      const found: string[] = [];
      const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
          const full = path.join(dir, name);
          if (statSync(full).isDirectory()) walk(full);
          else if (/\.tsx?$/.test(name) && !/\.test\.ts$/.test(name) && pattern.test(code(path.relative(root, full)))) {
            found.push(path.relative(root, full));
          }
        }
      };
      walk(root);
      return found.sort();
    };
    // The page is opened from ONE place: the node's settings menu.
    expect(callers(/\bopenGaleaView\s*\(/)).toEqual([
      path.join('components', 'NodeEditor', 'menus', 'GaleaNodeSettings.tsx'),
      path.join('utils', 'galeaSession.ts'),
    ]);
    const menu = readFileSync(path.join(root, 'components', 'NodeEditor', 'menus', 'GaleaNodeSettings.tsx'), 'utf8');
    expect(menu.match(/\bopenGaleaView\(/g)).toHaveLength(1);
    expect(menu).toMatch(/onClick=\{\(\) => \{\s*setViewFailed\(false\);\s*void openGaleaView\(language\)\.then\(\(opened\) => setViewFailed\(!opened\)\);\s*\}\}/);
    // The sink is registered from ONE place, the preview pump, with the ONE writer.
    expect(callers(/\bsetGaleaAskSink\s*\(/)).toEqual([
      path.join('components', 'Preview', 'useGaleaPump.ts'),
      path.join('utils', 'galeaSession.ts'),
    ]);
    expect(callers(/\bapplyGaleaViewAsk\b/)).toEqual([
      path.join('components', 'Preview', 'useGaleaPump.ts'),
      path.join('utils', 'galeaViewEdit.ts'),
    ]);
    const pump = code(path.join('components', 'Preview', 'useGaleaPump.ts'));
    expect(pump).toMatch(
      /useEffect\(\(\) => \{\s*setGaleaAskSink\(applyGaleaViewAsk\);\s*return \(\) => setGaleaAskSink\(null\);\s*\}, \[\]\);/,
    );
    // The wired mask is handed over from ONE place too, and starts nothing.
    expect(callers(/\bsetGaleaWired\s*\(/)).toEqual([
      path.join('components', 'Preview', 'useGaleaPump.ts'),
      path.join('utils', 'galeaSession.ts'),
    ]);
  });
});

describe('the address is checked before anything is sent', () => {
  it('a non-private address is refused at arm: no channel, no start', () => {
    for (const text of ['8.8.8.8', '127.0.0.1', 'localhost', '192.168.1.20:2390', '192.168.1', ' 192.168.1.20', 'galea.local']) {
      const local = fakeBridge();
      resetGaleaSessionForTest(local);
      setGaleaIp(text);
      expect(armGalea(DOC), text).toBe(false);
      expect(local.starts, text).toEqual([]);
      expect(local.channels, text).toEqual([]);
      expect(getGaleaStatus(), text).toBe('bad-address');
      expect(galeaArmIntent(), text).toBe(false);
    }
  });

  it('redirecting a running stream to a bad address STOPS the stream it would have replaced', () => {
    armGalea(DOC);
    const first = fake.starts[0].session;
    fake.send(stateFrame(GALEA_STATE_STREAMING, 250));
    fake.send(valuesFrame(() => 0.5));
    setGaleaIp('1.2.3.4');
    expect(fake.starts).toHaveLength(1);
    expect(fake.stops).toEqual([first]);
    expect(getGaleaStatus()).toBe('bad-address');
    expect(allZero()).toBe(true);
    // The old channel is dead: its frames change nothing now.
    fake.send(valuesFrame(() => 0.9), 0);
    fake.send(stateFrame(GALEA_STATE_STREAMING, 250), 0);
    expect(allZero()).toBe(true);
    expect(getGaleaStatus()).toBe('bad-address');
  });

  it('galeaIpUsable: empty means search, a private address is taken, the rest is not', () => {
    expect(galeaIpUsable('')).toBe(true);
    expect(galeaIpUsable('192.168.4.1')).toBe(true);
    expect(galeaIpUsable('169.254.10.10')).toBe(true);
    expect(galeaIpUsable('172.32.0.1')).toBe(false);
    expect(galeaIpUsable('0.0.0.0')).toBe(false);
  });

  it('the field keeps a bounded text and a non-string is the empty field', () => {
    setGaleaIp('9'.repeat(500));
    expect(getGaleaIp().length).toBe(GALEA_IP_MAX_LENGTH);
    for (const junk of [null, undefined, 5, {}, { toString: 1 }, ['10.0.0.1']]) {
      setGaleaIp('10.0.0.1');
      setGaleaIp(junk);
      expect(getGaleaIp(), JSON.stringify(junk)).toBe('');
    }
  });

  it('an unknown source is the default, never a third destination', () => {
    setGaleaSource('simulated');
    for (const junk of ['Simulated', 'file', '', null, 5, { toString: 1 }]) {
      setGaleaSource('simulated');
      setGaleaSource(junk);
      expect(getGaleaSource(), JSON.stringify(junk)).toBe('galea');
    }
  });

  it('no channel means no start, and the status says failed', () => {
    fake.noChannel = true;
    expect(armGalea(DOC)).toBe(false);
    expect(fake.starts).toEqual([]);
    expect(getGaleaStatus()).toBe('failed');
  });
});

describe('frames: the status, the numbers and the generation token', () => {
  it('follows the state frames and reports packets and battery as NUMBERS', () => {
    armGalea(DOC);
    fake.send(stateFrame(GALEA_STATE_SEARCHING));
    expect(getGaleaStatus()).toBe('searching');
    fake.send(stateFrame(GALEA_STATE_CONNECTING));
    expect(getGaleaStatus()).toBe('connecting');
    fake.send(stateFrame(GALEA_STATE_STREAMING, 249.6, 87.4));
    expect(getGaleaStatus()).toBe('on');
    expect(getGaleaInfo()).toEqual({ pps: 250, battery: 87 });
    fake.send(stateFrame(GALEA_STATE_SILENT, 0, 87));
    expect(getGaleaStatus()).toBe('silent');
    expect(isGaleaActive('silent')).toBe(true);
  });

  it('a battery outside 0…100, a negative or a non-finite one is "unknown"', () => {
    armGalea(DOC);
    for (const battery of [-1, 100.5, 1e9, NaN, Infinity]) {
      fake.send(stateFrame(GALEA_STATE_STREAMING, 250, battery));
      expect(getGaleaInfo().battery, String(battery)).toBeNull();
    }
    fake.send(stateFrame(GALEA_STATE_STREAMING, 250, 100));
    expect(getGaleaInfo().battery).toBe(100);
    fake.send(stateFrame(GALEA_STATE_STREAMING, 250, 0));
    expect(getGaleaInfo().battery).toBe(0);
  });

  it('a packet rate is clamped: never negative, NaN or unbounded', () => {
    armGalea(DOC);
    for (const [pps, shown] of [[-5, 0], [NaN, 0], [Infinity, 0], [1e12, 100000], [249.4, 249]] as const) {
      fake.send(stateFrame(GALEA_STATE_STREAMING, pps));
      expect(getGaleaInfo().pps, String(pps)).toBe(shown);
    }
  });

  it('values are taken only while streaming, in table order, and a non-finite one reads 0', () => {
    armGalea(DOC);
    fake.send(valuesFrame((i) => i / 100));
    expect(allZero()).toBe(true);
    fake.send(stateFrame(GALEA_STATE_STREAMING, 250));
    fake.send(valuesFrame((i) => (i === 3 ? NaN : i === 4 ? Infinity : i / 100)));
    const values = readGaleaValues();
    expect(values[GALEA_OUTPUTS.indexOf('alpha')]).toBeCloseTo(0.02, 6);
    expect(values[3]).toBe(0);
    expect(values[4]).toBe(0);
    expect(values[21]).toBeCloseTo(0.21, 6);
    // The SAME array for the life of the page.
    expect(readGaleaValues()).toBe(values);
  });

  it('the values go back to zero the moment the stream is not streaming', () => {
    armGalea(DOC);
    fake.send(stateFrame(GALEA_STATE_STREAMING, 250));
    fake.send(valuesFrame(() => 0.7));
    expect(allZero()).toBe(false);
    fake.send(stateFrame(GALEA_STATE_SILENT));
    expect(allZero()).toBe(true);
    fake.send(valuesFrame(() => 0.7));
    expect(allZero()).toBe(true);
  });

  it('a frame of the wrong length, an unknown tag or an unknown state is ignored', () => {
    armGalea(DOC);
    fake.send(stateFrame(GALEA_STATE_STREAMING, 250));
    fake.send(valuesFrame(() => 0.25));
    const before = [...readGaleaValues()];
    const junk: Uint8Array[] = [
      new Uint8Array(0),
      new Uint8Array([GALEA_FRAME_VALUES]),
      new Uint8Array(88).fill(GALEA_FRAME_VALUES, 0, 1),
      new Uint8Array(90).fill(GALEA_FRAME_VALUES, 0, 1),
      new Uint8Array(1024).fill(GALEA_FRAME_VALUES, 0, 1),
      new Uint8Array([GALEA_FRAME_STATE, GALEA_STATE_SILENT]),
      new Uint8Array(11).fill(GALEA_FRAME_STATE, 0, 1),
      stateFrame(0),
      stateFrame(99),
      new Uint8Array([9, 9, 9, 9]),
      new Uint8Array([0, 0]),
    ];
    for (const frame of junk) fake.send(frame);
    expect([...readGaleaValues()]).toEqual(before);
    expect(getGaleaStatus()).toBe('on');
  });

  it('a message that is not bytes at all is ignored', () => {
    armGalea(DOC);
    fake.send(stateFrame(GALEA_STATE_STREAMING, 250));
    for (const message of ['<img src=x onerror=1>', { tag: 2 }, null, undefined, 7, { toString: 1 }]) {
      expect(() => fake.channels[0](message)).not.toThrow();
    }
    expect(getGaleaStatus()).toBe('on');
    expect(allZero()).toBe(true);
  });

  it('a number-array message (Tauri\'s postMessage fallback) decodes like bytes', () => {
    armGalea(DOC);
    fake.channels[0]([...stateFrame(GALEA_STATE_STREAMING, 250, 50)]);
    expect(getGaleaStatus()).toBe('on');
    expect(getGaleaInfo()).toEqual({ pps: 250, battery: 50 });
  });

  it('an END frame ends the session with its reason, and zeros everything', () => {
    const reasons: Array<[number, string]> = [
      [GALEA_END_STOPPED, 'off'],
      [GALEA_END_BAD_ADDRESS, 'bad-address'],
      [GALEA_END_NOT_FOUND, 'not-found'],
      [GALEA_END_NOT_READY, 'not-ready'],
      [GALEA_END_SOCKET, 'failed'],
      [GALEA_END_REPLACED, 'failed'],
      [77, 'failed'],
    ];
    for (const [reason, status] of reasons) {
      const local = fakeBridge();
      resetGaleaSessionForTest(local);
      armGalea(DOC);
      local.send(stateFrame(GALEA_STATE_STREAMING, 250, 80));
      local.send(valuesFrame(() => 0.4));
      local.send(endFrame(reason));
      expect(getGaleaStatus(), String(reason)).toBe(status);
      expect(galeaArmIntent(), String(reason)).toBe(false);
      expect(allZero(), String(reason)).toBe(true);
      expect(getGaleaInfo(), String(reason)).toEqual({ pps: 0, battery: null });
      // Nothing more is taken from an ended session, and a setting sent now
      // reaches nobody.
      local.send(stateFrame(GALEA_STATE_STREAMING, 250));
      local.send(valuesFrame(() => 0.9));
      configureGalea(readGaleaSettings({ range: 'raw' }));
      expect(getGaleaStatus(), String(reason)).toBe(status);
      expect(allZero(), String(reason)).toBe(true);
      expect(local.configures, String(reason)).toEqual([]);
    }
  });

  it('after an end the light can arm again', () => {
    armGalea(DOC);
    fake.send(endFrame(GALEA_END_NOT_FOUND));
    expect(armGalea(DOC)).toBe(true);
    expect(fake.starts).toHaveLength(2);
    expect(getGaleaStatus()).toBe('starting');
  });

  it('a REPLACED session\'s frames — its END included — never touch the new one', () => {
    armGalea(DOC);
    fake.send(stateFrame(GALEA_STATE_STREAMING, 250));
    setGaleaSource('simulated');
    expect(getGaleaStatus()).toBe('starting');
    // Rust ends the old session with END_REPLACED on the OLD channel.
    fake.send(valuesFrame(() => 0.8), 0);
    fake.send(stateFrame(GALEA_STATE_SILENT), 0);
    fake.send(endFrame(GALEA_END_REPLACED), 0);
    expect(getGaleaStatus()).toBe('starting');
    expect(galeaArmIntent()).toBe(true);
    expect(allZero()).toBe(true);
    fake.send(stateFrame(GALEA_STATE_STREAMING, 250), 1);
    fake.send(valuesFrame(() => 0.3), 1);
    expect(getGaleaStatus()).toBe('on');
    expect(readGaleaValues()[0]).toBeCloseTo(0.3, 6);
  });

  it('a stopped session\'s late frames change nothing', () => {
    armGalea(DOC);
    fake.send(stateFrame(GALEA_STATE_STREAMING, 250));
    disarmGalea();
    fake.send(valuesFrame(() => 0.6));
    fake.send(stateFrame(GALEA_STATE_STREAMING, 250));
    fake.send(endFrame(GALEA_END_SOCKET));
    expect(getGaleaStatus()).toBe('off');
    expect(allZero()).toBe(true);
  });
});

describe('disarm and failures', () => {
  it('disarm sends the stop for the running session, zeros the values and reads off', () => {
    armGalea(DOC);
    const session = fake.starts[0].session;
    fake.send(stateFrame(GALEA_STATE_STREAMING, 250, 60));
    fake.send(valuesFrame(() => 1));
    disarmGalea();
    expect(fake.stops).toEqual([session]);
    expect(getGaleaStatus()).toBe('off');
    expect(allZero()).toBe(true);
    expect(getGaleaInfo()).toEqual({ pps: 0, battery: null });
    expect(galeaArmIntent()).toBe(false);
  });

  it('disarm is idempotent and clears a failure back to off without sending anything', () => {
    armGalea(DOC);
    fake.send(endFrame(GALEA_END_NOT_FOUND));
    expect(getGaleaStatus()).toBe('not-found');
    disarmGalea();
    disarmGalea();
    expect(getGaleaStatus()).toBe('off');
    expect(fake.stops).toEqual([]);
  });

  it('a rejected start reads failed — or bad-address when Rust says so', async () => {
    fake.failNextStart = 'E_FORBIDDEN';
    armGalea(DOC);
    await flush();
    expect(getGaleaStatus()).toBe('failed');
    expect(galeaArmIntent()).toBe(false);

    fake.failNextStart = 'E_BAD_ADDRESS: not a private address';
    armGalea(DOC);
    await flush();
    expect(getGaleaStatus()).toBe('bad-address');
  });

  it('a rejection of a session that was already replaced is ignored', async () => {
    fake.failNextStart = new Error('late');
    armGalea(DOC);
    setGaleaSource('simulated');
    fake.send(stateFrame(GALEA_STATE_STREAMING, 250), 1);
    await flush();
    expect(getGaleaStatus()).toBe('on');
    expect(galeaArmIntent()).toBe(true);
  });

  it('a stop or configure the bridge rejects is swallowed, never an unhandled rejection', async () => {
    fake.stop = () => Promise.reject(new Error('gone'));
    fake.configure = () => Promise.reject(new Error('gone'));
    armGalea(DOC);
    configureGalea(readGaleaSettings({ range: 'raw' }));
    disarmGalea();
    await flush();
    expect(getGaleaStatus()).toBe('off');
  });
});

describe('subscribers and the mains preference', () => {
  it('notifies on a change and not on a repeat', () => {
    let calls = 0;
    const off = subscribeGalea(() => {
      calls += 1;
    });
    setGaleaSource('simulated');
    setGaleaSource('simulated');
    expect(calls).toBe(1);
    armGalea(DOC);
    expect(calls).toBe(2);
    fake.send(stateFrame(GALEA_STATE_STREAMING, 250, 50));
    const afterState = calls;
    fake.send(stateFrame(GALEA_STATE_STREAMING, 250, 50));
    expect(calls).toBe(afterState);
    // A values frame is read by the pump's own loop: it wakes no component.
    fake.send(valuesFrame(() => 0.1));
    expect(calls).toBe(afterState);
    off();
    disarmGalea();
    expect(calls).toBe(afterState);
  });

  it('the info snapshot keeps its identity until a number changes', () => {
    armGalea(DOC);
    fake.send(stateFrame(GALEA_STATE_STREAMING, 250, 50));
    const a = getGaleaInfo();
    fake.send(stateFrame(GALEA_STATE_STREAMING, 250, 50));
    expect(getGaleaInfo()).toBe(a);
    fake.send(stateFrame(GALEA_STATE_STREAMING, 251, 50));
    expect(getGaleaInfo()).not.toBe(a);
  });

  it('mains is read from fs:galeaMains on first use and written on a change, validated both ways', () => {
    const stored = new Map<string, string>([[GALEA_MAINS_KEY, '60']]);
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: (k: string, v: string) => void stored.set(k, v),
    });
    resetGaleaSessionForTest(fake);
    const first = getGaleaMains();
    setGaleaMains('off');
    const written = stored.get(GALEA_MAINS_KEY);
    setGaleaMains('110');
    const afterJunk = stored.get(GALEA_MAINS_KEY);
    const decoded = getGaleaMains();

    const junk: string[] = [];
    for (const value of ['', '55', ' 60', '60.0', 'OFF', '{"toString":1}']) {
      stored.set(GALEA_MAINS_KEY, value);
      resetGaleaSessionForTest(fake);
      junk.push(getGaleaMains());
    }
    vi.unstubAllGlobals();

    expect(first).toBe('60');
    expect(written).toBe('off');
    // An unknown choice is the default, stored as the default.
    expect(decoded).toBe('50');
    expect(afterJunk).toBe('50');
    expect(junk).toEqual(['50', '50', '50', '50', '50', '50']);
  });

  it('with no storage at all the default holds and a change still applies for the session', () => {
    resetGaleaSessionForTest(fake);
    expect(getGaleaMains()).toBe('50');
    setGaleaMains('60');
    expect(getGaleaMains()).toBe('60');
  });
});
