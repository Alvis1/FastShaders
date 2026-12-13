import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  GALEA_ASK_MAX_BYTES,
  GALEA_ASK_SENSORS,
  GALEA_ASK_SOCKETS,
  GALEA_DEFAULT_SHOWN,
  GALEA_EEG_FILTERS,
  GALEA_EEG_REGIONS,
  GALEA_EMG_MODES,
  GALEA_GROUPS,
  GALEA_MAINS,
  GALEA_NODE_TYPE,
  GALEA_OUTPUTS,
  GALEA_OUTPUT_LABELS,
  GALEA_OUTPUT_MASK,
  GALEA_RANGES,
  GALEA_SENSORS,
  GALEA_SENSOR_MASK,
  GALEA_SETTING_FIELDS,
  GALEA_SETTING_OPTIONS,
  GALEA_SMOOTHINGS,
  GALEA_SOURCES,
  GALEA_VALUE_KEYS,
  GALEA_VAR_BASE,
  decodeGaleaAsk,
  decodeGaleaChoice,
  encodeGaleaSensorsOff,
  encodeGaleaShown,
  decodeGaleaSetting,
  galeaConfigKey,
  galeaDocKey,
  galeaDrawnOutputs,
  galeaOutputMask,
  galeaOutputsOfMask,
  galeaOutputForHandle,
  galeaOutputOf,
  galeaUniformName,
  galeaUniformNamesIn,
  galeaValuesWithSensors,
  galeaValuesWithSetting,
  galeaValuesWithSockets,
  galeaWiredMask,
  isGaleaNodeType,
  isGaleaOutput,
  isGaleaUniformName,
  readGaleaDocKey,
  readGaleaSensorsOff,
  readGaleaSettings,
  readGaleaShown,
  type GaleaAsk,
} from './galeaOutputs';
import { NODE_REGISTRY } from '@/registry/nodeRegistry';

/**
 * The Galea node's ONE table. Its output ORDER is a wire format (the desktop
 * bridge sends 22 floats in it, held to galea.rs by desktopIpcContract.test.ts)
 * and its ids are inside every exported module, so both are pinned as
 * literals. Every decoder is driven with what a `.fastshader` can store: a
 * `values` entry is adversarial, and an unknown choice must be the DEFAULT —
 * never a third behaviour, never a throw.
 */

/** Values that are not a string, plus strings that only look like an option. */
const JUNK: unknown[] = [
  undefined, null, 0, 1, NaN, true, false, {}, [], ['band'], { toString: 1 }, Symbol('raw'),
  '', ' ', 'BAND', 'band ', ' band', 'Band', 'raw\n', 'unit,raw', '0', 'constructor', '__proto__', 'toString',
];

describe('the output table', () => {
  it('is the 22 outputs of the spec, in wire order', () => {
    expect(GALEA_OUTPUTS).toEqual([
      'delta', 'theta', 'alpha', 'beta', 'gamma', 'engagement',
      'emg', 'emg1', 'emg2', 'emg3', 'emg4', 'emg5', 'emg6',
      'blink', 'eog_h', 'eog_v',
      'eda_level', 'eda_response',
      'hr', 'beat', 'beat_phase',
      'motion',
    ]);
    expect(new Set(GALEA_OUTPUTS).size).toBe(22);
  });

  it('every id is a legal identifier tail: lowercase ASCII, digits and underscores', () => {
    // It is pasted into an emitted variable name.
    for (const o of GALEA_OUTPUTS) expect(o, o).toMatch(/^[a-z][a-z0-9_]*$/);
  });

  it('the groups hold every output exactly once, in table order', () => {
    expect(GALEA_GROUPS.map((g) => g.id)).toEqual(['eeg', 'emg', 'eog', 'eda', 'pulse', 'motion']);
    expect(GALEA_GROUPS.flatMap((g) => g.outputs)).toEqual([...GALEA_OUTPUTS]);
  });

  it('every output has a label, and the registry carries the same sockets', () => {
    expect(Object.keys(GALEA_OUTPUT_LABELS).sort()).toEqual([...GALEA_OUTPUTS].sort());
    const def = NODE_REGISTRY.get('galeaNode')!;
    expect(def.type).toBe(GALEA_NODE_TYPE);
    expect(def.inputs).toEqual([]);
    expect(def.outputs.map((o) => o.id)).toEqual([...GALEA_OUTPUTS]);
    expect(def.outputs.map((o) => o.label)).toEqual(GALEA_OUTPUTS.map((o) => GALEA_OUTPUT_LABELS[o]));
    for (const o of def.outputs) expect(o.dataType, o.id).toBe('float');
    // No `defaultValues`: on this node a default choice is an ABSENT key.
    expect(def.defaultValues).toBeUndefined();
    expect(def.tslFunction).toBe('');
  });

  it('the defaults are alpha, emg, beat and eda_response, kept in table order', () => {
    expect(new Set(GALEA_DEFAULT_SHOWN)).toEqual(new Set(['alpha', 'emg', 'beat', 'eda_response']));
    expect([...GALEA_DEFAULT_SHOWN]).toEqual(GALEA_OUTPUTS.filter((o) => GALEA_DEFAULT_SHOWN.includes(o)));
  });

  it('isGaleaOutput takes only an own id', () => {
    for (const o of GALEA_OUTPUTS) expect(isGaleaOutput(o)).toBe(true);
    for (const v of JUNK) expect(isGaleaOutput(v)).toBe(false);
    for (const v of ['Alpha', 'alpha ', 'emg7', 'emg0', 'eog', 'hasOwnProperty']) expect(isGaleaOutput(v), v).toBe(false);
  });
});

describe('the setting vocabularies', () => {
  it('are the spec\'s options with the default FIRST', () => {
    expect(GALEA_SOURCES).toEqual(['galea', 'simulated']);
    expect(GALEA_EEG_FILTERS).toEqual(['band-blink', 'band']);
    expect(GALEA_EEG_REGIONS).toEqual(['all', 'frontal', 'central', 'parietal', 'occipital']);
    expect(GALEA_EMG_MODES).toEqual(['envelope', 'onoff']);
    expect(GALEA_MAINS).toEqual(['50', '60', 'off']);
    expect(GALEA_SMOOTHINGS).toEqual(['off', 'light', 'medium', 'heavy']);
    expect(GALEA_RANGES).toEqual(['unit', 'raw']);
  });

  it('decodeGaleaChoice: an exact option or the default, and never a throw', () => {
    for (const options of [GALEA_SOURCES, GALEA_EEG_FILTERS, GALEA_EEG_REGIONS, GALEA_EMG_MODES, GALEA_MAINS, GALEA_SMOOTHINGS, GALEA_RANGES]) {
      for (const o of options) expect(decodeGaleaChoice(options, o)).toBe(o);
      for (const v of JUNK) {
        expect(() => decodeGaleaChoice(options, v)).not.toThrow();
        expect(decodeGaleaChoice(options, v)).toBe(options[0]);
      }
    }
    // A number that prints like an option is not that option.
    expect(decodeGaleaChoice(GALEA_MAINS, 60)).toBe('50');
  });

  it('readGaleaSettings: a fresh node, null and junk all read as the defaults', () => {
    const shown = galeaOutputMask(GALEA_DEFAULT_SHOWN);
    const defaults = { eegFilter: 'band-blink', eegRegion: 'all', emgMode: 'envelope', smoothing: 'off', range: 'unit', shown, sensorsOff: 0 };
    expect(readGaleaSettings({})).toEqual(defaults);
    expect(readGaleaSettings(null)).toEqual(defaults);
    expect(readGaleaSettings(undefined)).toEqual(defaults);
    for (const v of JUNK) {
      expect(readGaleaSettings({ eegFilter: v, eegRegion: v, emgMode: v, smoothing: v, range: v })).toEqual(defaults);
    }
    expect(readGaleaSettings({ eegFilter: 'band', eegRegion: 'occipital', emgMode: 'onoff', smoothing: 'heavy', range: 'raw' }))
      .toEqual({ eegFilter: 'band', eegRegion: 'occipital', emgMode: 'onoff', smoothing: 'heavy', range: 'raw', shown, sensorsOff: 0 });
    // The shown outputs are the stored list's mask: none, junk, a choice.
    expect(readGaleaSettings({ outputs: '' }).shown).toBe(0);
    expect(readGaleaSettings({ outputs: 7 }).shown).toBe(shown);
    expect(readGaleaSettings({ outputs: 'motion,delta,bogus' }).shown).toBe((1 << 21) | 1);
  });

  it('reads no key a file could use to name a destination', () => {
    const read = readGaleaSettings({ source: 'simulated', ip: '10.0.0.5', mains: '60', address: '10.0.0.5', port: 9 });
    expect(Object.keys(read).sort()).toEqual(['eegFilter', 'eegRegion', 'emgMode', 'range', 'sensorsOff', 'shown', 'smoothing']);
    expect(Object.values(GALEA_VALUE_KEYS)).not.toContain('source');
    expect(Object.values(GALEA_VALUE_KEYS)).not.toContain('ip');
    expect(Object.values(GALEA_VALUE_KEYS)).not.toContain('mains');
  });

  it('galeaConfigKey moves with every setting and with nothing else', () => {
    const base = { ...readGaleaSettings({}), mains: '50' as const, wired: 0 };
    const keys = new Set([galeaConfigKey(base)]);
    const variants = [
      { ...base, eegFilter: 'band' as const },
      { ...base, eegRegion: 'frontal' as const },
      { ...base, emgMode: 'onoff' as const },
      { ...base, mains: '60' as const },
      { ...base, smoothing: 'light' as const },
      { ...base, range: 'raw' as const },
      { ...base, shown: 0 },
      { ...base, wired: 1 },
      { ...base, sensorsOff: 1 },
    ];
    for (const v of variants) keys.add(galeaConfigKey(v));
    expect(keys.size).toBe(10);
    expect(galeaConfigKey({ ...base })).toBe(galeaConfigKey(base));
  });

  it('a document key reads back to the very settings it was made from', () => {
    const docs = [
      readGaleaSettings({}),
      readGaleaSettings({ outputs: '' }),
      readGaleaSettings({ eegFilter: 'band', eegRegion: 'occipital', emgMode: 'onoff', smoothing: 'heavy', range: 'raw', outputs: 'motion' }),
      { ...readGaleaSettings({}), shown: GALEA_OUTPUT_MASK },
      readGaleaSettings({ sensorsOff: 'emg1,f1,o2,ppg,eda,gyro' }),
      { ...readGaleaSettings({}), sensorsOff: GALEA_SENSOR_MASK },
    ];
    for (const doc of docs) expect(readGaleaDocKey(galeaDocKey(doc))).toEqual(doc);
    // Junk in a key is the defaults, and a mask no bigger than the outputs.
    expect(readGaleaDocKey('')).toEqual({ ...readGaleaSettings({}), shown: 0 });
    // Both masks by one rule: at most ten digits, then only the bits of the table.
    expect(readGaleaDocKey('a|b|c|d|e|999999999').shown).toBe(999999999 & GALEA_OUTPUT_MASK);
    expect(readGaleaDocKey('a|b|c|d|e|4294967295').shown).toBe(GALEA_OUTPUT_MASK);
    expect(readGaleaDocKey('a|b|c|d|e|16777215').shown).toBe(GALEA_OUTPUT_MASK);
    for (const junk of ['99999999999', '-1', '1e3', '0x10', ' 1', '1.5', '']) {
      expect(readGaleaDocKey(`a|b|c|d|e|${junk}`).shown, junk).toBe(0);
    }
    // The sensors the same way: never X1–X6, never a bit past the gyroscope.
    expect(readGaleaDocKey('a|b|c|d|e|0|4294967295').sensorsOff).toBe(GALEA_SENSOR_MASK);
    expect(readGaleaDocKey('a|b|c|d|e|0|-1').sensorsOff).toBe(0);
    expect(readGaleaDocKey('a|b|c|d|e|0|1e3').sensorsOff).toBe(0);
  });
});

/**
 * The signal page (a page in the web browser, src-tauri/src/galea_view.rs) may
 * ask for a change of ONE filter setting, as two small numbers. These are the
 * lists those numbers are read against, and the write a request turns into.
 */
describe('what the signal page may ask for', () => {
  it('the six settings are the config\'s own, in the config key\'s order, each with its vocabulary', () => {
    expect([...GALEA_SETTING_FIELDS]).toEqual(['eegFilter', 'eegRegion', 'emgMode', 'mains', 'smoothing', 'range']);
    expect(Object.keys(GALEA_SETTING_OPTIONS).sort()).toEqual([...GALEA_SETTING_FIELDS].sort());
    // No source, no address, no output list: nothing that says where to connect.
    for (const name of GALEA_SETTING_FIELDS) expect(['source', 'ip', 'outputs']).not.toContain(name);
    // The order is galeaConfigKey's: a config written through the lists reads back in place.
    const config = { ...readGaleaSettings({}), mains: '50' as const, wired: 0 };
    expect(galeaConfigKey(config).split('|').slice(0, 6)).toEqual(GALEA_SETTING_FIELDS.map((name) => GALEA_SETTING_OPTIONS[name][0]));
  });

  it('decodes a request to a setting and one of its options, and anything else to nothing', () => {
    expect(decodeGaleaSetting(0, 1)).toEqual({ field: 'eegFilter', value: 'band' });
    expect(decodeGaleaSetting(3, 2)).toEqual({ field: 'mains', value: 'off' });
    expect(decodeGaleaSetting(5, 0)).toEqual({ field: 'range', value: 'unit' });
    GALEA_SETTING_FIELDS.forEach((name, field) => {
      const options = GALEA_SETTING_OPTIONS[name];
      options.forEach((option, value) => expect(decodeGaleaSetting(field, value)).toEqual({ field: name, value: option }));
      expect(decodeGaleaSetting(field, options.length)).toBeNull();
      expect(decodeGaleaSetting(field, -1)).toBeNull();
      expect(decodeGaleaSetting(field, 0.5)).toBeNull();
    });
    for (const bad of [6, -1, 255, 1.5, NaN, Infinity, '0', null, undefined, {}, [0]]) {
      expect(decodeGaleaSetting(bad, 0)).toBeNull();
      expect(decodeGaleaSetting(0, bad)).toBeNull();
    }
    // A name that only LOOKS like an index is not one: no prototype key is read.
    expect(decodeGaleaSetting('constructor', 0)).toBeNull();
    expect(decodeGaleaSetting(0, 'length')).toBeNull();
  });

  it('a request becomes the menu\'s own write: the default is the key deleted', () => {
    const values = { outputs: 'alpha', smoothing: 'light' };
    expect(galeaValuesWithSetting(values, 'smoothing', 'heavy')).toEqual({ outputs: 'alpha', smoothing: 'heavy' });
    expect(galeaValuesWithSetting(values, 'smoothing', 'off')).toEqual({ outputs: 'alpha' });
    expect(galeaValuesWithSetting(values, 'range', 'raw')).toEqual({ outputs: 'alpha', smoothing: 'light', range: 'raw' });
    // The input is never mutated.
    expect(values).toEqual({ outputs: 'alpha', smoothing: 'light' });
  });

  it('a request for what the node already holds, or for an unlisted option, writes nothing', () => {
    expect(galeaValuesWithSetting({ smoothing: 'light' }, 'smoothing', 'light')).toBeNull();
    // An absent key IS the default.
    expect(galeaValuesWithSetting({}, 'eegFilter', 'band-blink')).toBeNull();
    // A junk stored value reads as the default too, so asking for the default leaves it alone.
    expect(galeaValuesWithSetting({ range: 'bogus' }, 'range', 'unit')).toBeNull();
    expect(galeaValuesWithSetting({}, 'range', 'bogus')).toBeNull();
    expect(galeaValuesWithSetting({}, 'eegRegion', 'toString')).toBeNull();
    // Another setting's option is not this setting's.
    expect(galeaValuesWithSetting({}, 'emgMode', 'band')).toBeNull();
  });
});

interface AskCase {
  bytes: number[];
  ok: boolean;
  means?: string;
  why: string;
}
const ASK_VECTORS = fileURLToPath(new URL('../../src-tauri/tests/galea-asks.json', import.meta.url));
const askRaw = readFileSync(ASK_VECTORS);
const askCases = (JSON.parse(askRaw.toString('utf8')) as { cases: AskCase[] }).cases;
const describeAsk = (ask: GaleaAsk): string =>
  ask.kind === 'setting'
    ? `setting ${ask.field} ${ask.value}`
    : ask.kind === 'sockets'
      ? `sockets ${galeaOutputsOfMask(ask.shown).join(',')}`
      : `sensors off ${encodeGaleaSensorsOff(ask.off)}`;

/**
 * Since 2026-12-13 the page may also show and hide the node's sockets (four
 * bytes, `GALEA_ASK_SOCKETS` and an output mask) and choose the sensors the
 * outputs are made from (five bytes, `GALEA_ASK_SENSORS` and the mask of the
 * sensors left out). Rust's `valid_ask` and `decodeGaleaAsk` are run over the
 * SAME cases.
 */
describe('a request, as Rust and the app both read it', () => {
  it('the shared cases are there, plain ASCII, and hold both verdicts', () => {
    expect(askRaw.every((b) => b < 0x80)).toBe(true);
    expect(askCases.filter((c) => c.ok).length).toBeGreaterThanOrEqual(10);
    expect(askCases.filter((c) => !c.ok).length).toBeGreaterThanOrEqual(20);
    for (const c of askCases) {
      expect(c.why.length).toBeGreaterThan(0);
      expect(c.bytes.every((b) => Number.isInteger(b) && b >= 0 && b <= 255)).toBe(true);
      expect(typeof c.means === 'string', c.why).toBe(c.ok);
    }
    expect(new Set(askCases.map((c) => c.bytes.join(','))).size).toBe(askCases.length);
  });

  it('decodeGaleaAsk is Rust valid_ask, row for row, and reads what each case means', () => {
    for (const c of askCases) {
      const read = decodeGaleaAsk(c.bytes);
      expect(read !== null, `${JSON.stringify(c.bytes)} (${c.why})`).toBe(c.ok);
      if (read) expect(describeAsk(read), c.why).toBe(c.means);
      // From a frame, as the session hands it: a byte array.
      expect(decodeGaleaAsk(Uint8Array.from(c.bytes)) !== null).toBe(c.ok);
    }
  });

  it('a sensors request is five bytes, a sockets request four and the six settings two, nothing longer', () => {
    expect(GALEA_ASK_SOCKETS).toBeGreaterThanOrEqual(GALEA_SETTING_FIELDS.length);
    expect(GALEA_ASK_SENSORS).toBeGreaterThanOrEqual(GALEA_SETTING_FIELDS.length);
    expect(GALEA_ASK_SENSORS).not.toBe(GALEA_ASK_SOCKETS);
    expect(GALEA_ASK_MAX_BYTES).toBe(5);
    expect(decodeGaleaAsk([GALEA_ASK_SOCKETS, 0xff, 0xff, 0x3f])).toEqual({ kind: 'sockets', shown: GALEA_OUTPUT_MASK });
    expect(decodeGaleaAsk([GALEA_ASK_SENSORS, 0xff, 0xff, 0x03, 0x07])).toEqual({ kind: 'sensors', off: GALEA_SENSOR_MASK });
    // The top bit is a sign bit to JavaScript: still refused, never read negative.
    expect(decodeGaleaAsk([GALEA_ASK_SENSORS, 0, 0, 0, 0x80])).toBeNull();
    // What is not a byte is no request, whatever it would mean.
    for (const bad of [[0, 0.5], [0, -1], [0, 256], [GALEA_ASK_SOCKETS, 4, 0, NaN], [NaN, 0], ['0', 0]] as unknown as number[][]) {
      expect(decodeGaleaAsk(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});

/**
 * The sensors (owner, 2026-12-13, "A both, B shader"): the page's sensor
 * ticks choose which sensors the outputs are made from, and the choice is
 * saved WITH THE SHADER as `values.sensorsOff` — so a value a file holds.
 */
describe('the sensors the outputs are made from', () => {
  it('are the signal page\'s 27 traces in wire order, all but X1–X6 choosable', () => {
    expect(GALEA_SENSORS).toEqual([
      'emg1', 'emg2', 'emg3', 'emg4', 'eog_h', 'eog_v', 'emg5', 'emg6',
      'f1', 'f2', 'c3', 'c4', 'p3', 'p4', 'o1', 'o2', 'cz', 'pz',
      'x1', 'x2', 'x3', 'x4', 'x5', 'x6',
      'ppg', 'eda', 'gyro',
    ]);
    // galea.rs SENSOR_MASK, the same number.
    expect(GALEA_SENSOR_MASK).toBe(0x703ffff);
    for (const s of GALEA_SENSORS) expect(s, s).toMatch(/^[a-z][a-z0-9_]*$/);
  });

  it('a stored list reads back to its mask, and the mask writes the same list', () => {
    expect(readGaleaSensorsOff({})).toBe(0);
    expect(readGaleaSensorsOff(null)).toBe(0);
    expect(readGaleaSensorsOff({ sensorsOff: 'f1' })).toBe(1 << 8);
    expect(readGaleaSensorsOff({ sensorsOff: 'gyro,emg1' })).toBe((1 << 26) | 1);
    expect(encodeGaleaSensorsOff((1 << 26) | 1)).toBe('emg1,gyro');
    const all = encodeGaleaSensorsOff(GALEA_SENSOR_MASK);
    expect(all.split(',')).toHaveLength(21);
    expect(readGaleaSensorsOff({ sensorsOff: all })).toBe(GALEA_SENSOR_MASK);
    GALEA_SENSORS.forEach((s, i) => {
      const choosable = (GALEA_SENSOR_MASK & (1 << i)) !== 0;
      expect(readGaleaSensorsOff({ sensorsOff: s }), s).toBe(choosable ? 1 << i : 0);
      expect(encodeGaleaSensorsOff(1 << i), s).toBe(choosable ? s : '');
    });
    // A mask past the sensors writes only the sensors.
    expect(encodeGaleaSensorsOff(-1)).toBe(all);
  });

  it('junk switches NOTHING off: every sensor stays used', () => {
    for (const v of [
      ...JUNK, 'F1', ' f1', 'f1 ', 'f1,', ',f1', 'f1,,c3', 'f1;c3', 'f1, c3', 'f1,f1', 'x1', 'f1,x6', 'emg', 'emg7',
      'all', '1', 256, `${encodeGaleaSensorsOff(GALEA_SENSOR_MASK)},f1`, 'f1,'.repeat(200),
    ]) {
      expect(readGaleaSensorsOff({ sensorsOff: v as never }), String(typeof v === 'symbol' ? 'symbol' : JSON.stringify(v))).toBe(0);
    }
  });

  it('the page\'s ticks write the list, and what the node holds already writes nothing', () => {
    expect(galeaValuesWithSensors({}, 1 << 8)).toEqual({ sensorsOff: 'f1' });
    expect(galeaValuesWithSensors({ alpha: 2 }, (1 << 25) | (1 << 4))).toEqual({ alpha: 2, sensorsOff: 'eog_h,eda' });
    // Every sensor used again is the key gone, as a fresh node holds it.
    expect(galeaValuesWithSensors({ sensorsOff: 'f1', alpha: 2 }, 0)).toEqual({ alpha: 2 });
    expect(galeaValuesWithSensors({}, 0)).toBeNull();
    expect(galeaValuesWithSensors({ sensorsOff: 'c3,f1' }, (1 << 8) | (1 << 10))).toBeNull();
    // A junk list reads as none off, so asking for none leaves it alone, and asking for one writes it clean.
    expect(galeaValuesWithSensors({ sensorsOff: 'bogus' }, 0)).toBeNull();
    expect(galeaValuesWithSensors({ sensorsOff: 'bogus' }, 1)).toEqual({ sensorsOff: 'emg1' });
    // X1–X6 are not asked for, and not a whole number is not a mask.
    expect(galeaValuesWithSensors({}, 1 << 18)).toBeNull();
    for (const bad of [0.5, NaN, Infinity, '1', null]) expect(galeaValuesWithSensors({}, bad as never)).toBeNull();
  });
});

describe('output masks', () => {
  it('bit i is the i-th output, and a mask reads back to its outputs in table order', () => {
    expect(GALEA_OUTPUT_MASK).toBe(0x3fffff);
    GALEA_OUTPUTS.forEach((o, i) => {
      expect(galeaOutputMask([o])).toBe(1 << i);
      expect(galeaOutputsOfMask(1 << i)).toEqual([o]);
    });
    expect(galeaOutputMask(GALEA_OUTPUTS)).toBe(GALEA_OUTPUT_MASK);
    expect(galeaOutputsOfMask(GALEA_OUTPUT_MASK)).toEqual([...GALEA_OUTPUTS]);
    expect(galeaOutputsOfMask(galeaOutputMask(['motion', 'delta', 'beat']))).toEqual(['delta', 'beat', 'motion']);
    // Not an output: nothing. Past the last bit: nothing.
    expect(galeaOutputMask(['bogus', 'constructor', '', 'Alpha'])).toBe(0);
    expect(galeaOutputsOfMask(1 << 22)).toEqual([]);
  });

  it('the wired mask is the node\'s own drawn wires, by their source socket', () => {
    const edges = [
      { source: 'g', sourceHandle: 'alpha' },
      { source: 'g', sourceHandle: 'alpha' },
      { source: 'g', sourceHandle: 'motion' },
      { source: 'g', sourceHandle: 'bogus' },
      { source: 'g', sourceHandle: null },
      { source: 'g' },
      { source: 'other', sourceHandle: 'beta' },
    ];
    expect(galeaWiredMask(edges, 'g')).toBe(galeaOutputMask(['alpha', 'motion']));
    expect(galeaWiredMask(edges, 'none')).toBe(0);
    expect(galeaWiredMask([], 'g')).toBe(0);
  });
});

describe('the page\'s socket ticks become the node\'s shown list', () => {
  const mask = (...outputs: string[]) => galeaOutputMask(outputs);
  const fresh = galeaOutputMask(GALEA_DEFAULT_SHOWN);

  it('an unwired socket is shown or hidden as asked, as the menu writes it', () => {
    expect(galeaValuesWithSockets({}, mask('alpha', 'theta'), 0)).toEqual({ outputs: 'theta,alpha' });
    expect(galeaValuesWithSockets({ smoothing: 'heavy' }, 0, 0)).toEqual({ smoothing: 'heavy', outputs: '' });
    // Back to the four defaults: the key deleted, a node never touched.
    expect(galeaValuesWithSockets({ outputs: 'theta' }, fresh, 0)).toEqual({});
  });

  it('a wired socket keeps what the node held for it, whatever the page asks', () => {
    // Alpha is wired and shown: asking for none leaves Alpha shown.
    expect(galeaValuesWithSockets({ outputs: 'alpha,beta' }, 0, mask('alpha'))).toEqual({ outputs: 'alpha' });
    // Motion is wired but not in the list: asking for it does not add it.
    expect(galeaValuesWithSockets({ outputs: 'beta' }, mask('beta', 'motion'), mask('motion'))).toBeNull();
    expect(galeaValuesWithSockets({ outputs: 'beta' }, mask('motion'), mask('motion'))).toEqual({ outputs: '' });
  });

  it('a request for what the node already holds, or a broken one, writes nothing', () => {
    expect(galeaValuesWithSockets({}, fresh, 0)).toBeNull();
    expect(galeaValuesWithSockets({ outputs: 'theta' }, mask('theta'), 0)).toBeNull();
    // Junk in the stored list reads as the defaults, so the defaults are no change.
    expect(galeaValuesWithSockets({ outputs: 5 }, fresh, 0)).toBeNull();
    for (const bad of [NaN, 0.5, Infinity]) {
      expect(galeaValuesWithSockets({}, bad, 0)).toBeNull();
      expect(galeaValuesWithSockets({}, 0, bad)).toBeNull();
    }
    // Bits past the last output are no outputs.
    expect(galeaValuesWithSockets({}, fresh | (1 << 22), 0)).toBeNull();
  });

  it('never returns the object it was given', () => {
    const values = { outputs: 'alpha' };
    const next = galeaValuesWithSockets(values, mask('beta'), 0);
    expect(next).not.toBe(values);
    expect(values).toEqual({ outputs: 'alpha' });
  });
});

describe('the shown-outputs list', () => {
  it('an absent key is the four defaults; an empty string is none', () => {
    expect(readGaleaShown({})).toEqual([...GALEA_DEFAULT_SHOWN]);
    expect(readGaleaShown(null)).toEqual([...GALEA_DEFAULT_SHOWN]);
    expect(readGaleaShown({ outputs: '' })).toEqual([]);
  });

  it('returns a fresh array every time', () => {
    const a = readGaleaShown({});
    a.push('motion');
    expect(readGaleaShown({})).toEqual([...GALEA_DEFAULT_SHOWN]);
  });

  it('a non-string is junk and reads as the defaults', () => {
    for (const v of JUNK.filter((x) => typeof x !== 'string')) {
      expect(() => readGaleaShown({ outputs: v })).not.toThrow();
      expect(readGaleaShown({ outputs: v })).toEqual([...GALEA_DEFAULT_SHOWN]);
    }
  });

  it('drops unknown ids, collapses duplicates and returns table order', () => {
    expect(readGaleaShown({ outputs: 'motion,alpha,zzz,alpha,<b>,__proto__, emg,delta' })).toEqual(['delta', 'alpha', 'motion']);
    expect(readGaleaShown({ outputs: ',,,' })).toEqual([]);
  });

  it('is bounded whatever the string holds: at most the 22 outputs', () => {
    const huge = Array.from({ length: 50000 }, (_, i) => (i % 2 ? 'alpha' : `x${i}`)).join(',');
    expect(readGaleaShown({ outputs: huge })).toEqual(['alpha']);
    expect(readGaleaShown({ outputs: [...GALEA_OUTPUTS, ...GALEA_OUTPUTS].join(',') })).toEqual([...GALEA_OUTPUTS]);
  });

  it('encode and read are inverses on every subset the menu can produce', () => {
    for (let mask = 0; mask < 64; mask++) {
      const subset = GALEA_OUTPUTS.filter((_, i) => (mask >> (i % 6)) & 1 && i % 3 !== 1);
      expect(readGaleaShown({ outputs: encodeGaleaShown(subset) })).toEqual(subset);
    }
    expect(encodeGaleaShown(['beat', 'alpha', 'nope', 'beat'])).toBe('alpha,beat');
    expect(encodeGaleaShown([])).toBe('');
  });

  it('a WIRED output is always drawn, in table order, and unknown handles add nothing', () => {
    expect(galeaDrawnOutputs(['alpha', 'beat'], [])).toEqual(['alpha', 'beat']);
    expect(galeaDrawnOutputs(['alpha', 'beat'], ['motion', 'delta', 'alpha'])).toEqual(['delta', 'alpha', 'beat', 'motion']);
    expect(galeaDrawnOutputs([], ['hr'])).toEqual(['hr']);
    expect(galeaDrawnOutputs(['alpha'], ['', 'bogus', 'constructor'])).toEqual(['alpha']);
    expect(galeaDrawnOutputs([], [])).toEqual([]);
  });
});

describe('emitted names', () => {
  it('the type and the variable base are persisted contracts', () => {
    expect(GALEA_NODE_TYPE).toBe('galeaNode');
    expect(GALEA_VAR_BASE).toBe('galea');
    expect(isGaleaNodeType('galeaNode')).toBe(true);
    for (const v of ['soundNode', 'galea', 'GaleaNode', '', undefined, null]) expect(isGaleaNodeType(v)).toBe(false);
  });

  it('names one uniform per output', () => {
    expect(galeaUniformName('galea1', 'alpha')).toBe('galea1_alpha');
    expect(galeaUniformName('galea12', 'eda_response')).toBe('galea12_eda_response');
  });

  it('an unknown handle reads the first default socket, so the name it resolves to exists', () => {
    for (const o of GALEA_OUTPUTS) expect(galeaOutputForHandle(o)).toBe(o);
    for (const v of [null, undefined, '', 'bogus', 'Alpha', 'out', 'constructor']) expect(galeaOutputForHandle(v)).toBe('alpha');
    expect(GALEA_DEFAULT_SHOWN[0]).toBe('alpha');
  });

  it('recognises its own uniform names — and the LONGEST id, never a prefix of it', () => {
    for (const o of GALEA_OUTPUTS) {
      expect(isGaleaUniformName(`galea1_${o}`), o).toBe(true);
      expect(galeaOutputOf(`galea1_${o}`), o).toBe(o);
      expect(galeaOutputOf(`galea_${o}`), o).toBe(o);
      expect(galeaOutputOf(`galea27_${o}`), o).toBe(o);
    }
    expect(galeaOutputOf('galea1_emg1')).toBe('emg1');
    expect(galeaOutputOf('galea1_emg')).toBe('emg');
    expect(galeaOutputOf('galea1_beat_phase')).toBe('beat_phase');
    expect(galeaOutputOf('galea1_beat')).toBe('beat');
  });

  it('refuses every near miss', () => {
    for (const name of [
      'galea1_alpha2', 'galea1_emg7', 'galea1_', 'galea1', 'galea1_Alpha', 'xgalea1_alpha', 'galea1_alpha_',
      '_galea1_alpha', 'galea1__alpha', 'galeaa_alpha', 'sound1_bass', 'galea1_bass', 'galea-1_alpha', ' galea1_alpha',
      'galea1_alpha\n', 'galea1_constructor',
    ]) {
      expect(isGaleaUniformName(name), JSON.stringify(name)).toBe(false);
      expect(galeaOutputOf(name), JSON.stringify(name)).toBeNull();
    }
  });

  it('lists the Galea uniforms a module declares, once each, in source order', () => {
    const code = [
      '  const galea1_beat = uniform(0);',
      '  const speed = uniform(1.5);',
      '  const galea1_alpha = uniform(0);',
      '  const galea2_emg1   =   uniform(0);',
      '  const galea1_alpha = uniform(0);',
      '  const galea1_hr = float(0);',
      '  const notgalea1_hr = uniform(0);',
    ].join('\n');
    expect(galeaUniformNamesIn(code)).toEqual(['galea1_beat', 'galea1_alpha', 'galea2_emg1']);
    expect(galeaUniformNamesIn('')).toEqual([]);
    expect(galeaUniformNamesIn('const sound1_bass = uniform(0);')).toEqual([]);
  });
});
