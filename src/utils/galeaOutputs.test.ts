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
  encodeGaleaBand,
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
  galeaBandInForce,
  galeaBandRange,
  galeaHzText,
  galeaValuesWithBand,
  galeaValuesWithSensors,
  galeaValuesWithSetting,
  galeaValuesWithSockets,
  galeaWiredMask,
  isGaleaNodeType,
  isGaleaOutput,
  isGaleaUniformName,
  isGaleaBand,
  readGaleaBand,
  readGaleaDocKey,
  readGaleaSensorsOff,
  readGaleaSettings,
  readGaleaShown,
  GALEA_ASK_BAND,
  GALEA_BAND_GROUPS,
  GALEA_BAND_KEYS,
  GALEA_BAND_MIN_WIDTH,
  GALEA_BAND_PRESETS,
  GALEA_BAND_TOPS,
  GALEA_OWN_BAND,
  GALEA_ASK_COMP,
  GALEA_COMP_AVG,
  GALEA_COMP_MAX_PERCENT,
  GALEA_COMP_MAX_ROWS,
  GALEA_COMP_SOURCES,
  GALEA_COMP_TARGET_MASK,
  encodeGaleaCompensation,
  galeaCompensationWith,
  galeaValuesWithCompensation,
  isGaleaCompensation,
  readGaleaCompensation,
  type GaleaCompRow,
  type GaleaAsk,
  type GaleaBand,
  type GaleaBandGroup,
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
    const bands = GALEA_BAND_GROUPS.map(() => [0, 0]);
    const defaults = { eegFilter: 'band-blink', eegRegion: 'all', emgMode: 'envelope', smoothing: 'off', range: 'unit', shown, sensorsOff: 0, bands, compensation: [] };
    expect(readGaleaSettings({})).toEqual(defaults);
    expect(readGaleaSettings(null)).toEqual(defaults);
    expect(readGaleaSettings(undefined)).toEqual(defaults);
    for (const v of JUNK) {
      expect(readGaleaSettings({ eegFilter: v, eegRegion: v, emgMode: v, smoothing: v, range: v })).toEqual(defaults);
    }
    expect(readGaleaSettings({ eegFilter: 'band', eegRegion: 'occipital', emgMode: 'onoff', smoothing: 'heavy', range: 'raw' }))
      .toEqual({ eegFilter: 'band', eegRegion: 'occipital', emgMode: 'onoff', smoothing: 'heavy', range: 'raw', shown, sensorsOff: 0, bands, compensation: [] });
    // The shown outputs are the stored list's mask: none, junk, a choice.
    expect(readGaleaSettings({ outputs: '' }).shown).toBe(0);
    expect(readGaleaSettings({ outputs: 7 }).shown).toBe(shown);
    expect(readGaleaSettings({ outputs: 'motion,delta,bogus' }).shown).toBe((1 << 21) | 1);
  });

  it('reads no key a file could use to name a destination', () => {
    const read = readGaleaSettings({ source: 'simulated', ip: '10.0.0.5', mains: '60', address: '10.0.0.5', port: 9 });
    expect(Object.keys(read).sort()).toEqual(['bands', 'compensation', 'eegFilter', 'eegRegion', 'emgMode', 'range', 'sensorsOff', 'shown', 'smoothing']);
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
      { ...base, bands: [[0, 0], [300, 1000], [0, 0], [0, 0], [0, 0]] as GaleaBand[] },
      { ...base, bands: [[0, 0], [0, 0], [0, 0], [0, 0], [7, 30]] as GaleaBand[] },
      { ...base, compensation: [[8, 5, -32]] as GaleaCompRow[] },
      { ...base, compensation: [[8, 5, -31]] as GaleaCompRow[] },
    ];
    for (const v of variants) keys.add(galeaConfigKey(v));
    expect(keys.size).toBe(14);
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
      readGaleaSettings({ eegBand: '2-30', emgBand: '0-1', eogBand: '0.5-8', edaBand: '0-20', pulseBand: '0.7-3' }),
      readGaleaSettings({ compensation: 'f1:eog_v:-32,f1:avg:10,f2:avg:-100,pz:x6:200' }),
    ];
    for (const doc of docs) expect(readGaleaDocKey(galeaDocKey(doc))).toEqual(doc);
    expect(docs[docs.length - 1].compensation).toHaveLength(4);
    // A compensation part that is not one is none at all.
    expect(readGaleaDocKey('a|b|c|d|e|0|0|0-0|f1:eog_v:0').compensation).toEqual([]);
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
    // The bands: each pair alone, read as the node would run it; junk is the group's own.
    expect(readGaleaDocKey('a|b|c|d|e|0|0|0-0,300-1000,0-0,0-0,7-30').bands).toEqual([[0, 0], [300, 1000], [0, 0], [0, 0], [7, 30]]);
    for (const junk of ['0-0,0-1201', '0-0,300-305', '-1-40', '10-400,,', '1e1-400', '0x10-400', '10-400 ', '99999-99999']) {
      const bands = readGaleaDocKey(`a|b|c|d|e|0|0|${junk}`).bands;
      expect(bands.slice(1), junk).toEqual([[0, 0], [0, 0], [0, 0], [0, 0]]);
      if (!junk.startsWith('10-400')) expect(bands[0], junk).toEqual([0, 0]);
    }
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
      : ask.kind === 'sensors'
        ? `sensors off ${encodeGaleaSensorsOff(ask.off)}`
        : ask.kind === 'band'
          ? `band ${ask.group} ${ask.band[0] === 0 && ask.band[1] === 0 ? 'own' : encodeGaleaBand(ask.band)}`
          : `compensation ${encodeGaleaSensorsOff(ask.channels)} ${
              ask.terms.length === 0 ? 'none' : ask.terms.map(([s, p]) => `${GALEA_COMP_SOURCES[s]}:${p}`).join(',')
            }`;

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

  it('a compensation request is 6 to 18 bytes, a band request six, a sensors request five, a sockets request four and the six settings two, nothing longer', () => {
    expect(GALEA_ASK_SOCKETS).toBeGreaterThanOrEqual(GALEA_SETTING_FIELDS.length);
    expect(GALEA_ASK_SENSORS).toBeGreaterThanOrEqual(GALEA_SETTING_FIELDS.length);
    expect(GALEA_ASK_BAND).toBeGreaterThanOrEqual(GALEA_SETTING_FIELDS.length);
    expect(GALEA_ASK_COMP).toBeGreaterThanOrEqual(GALEA_SETTING_FIELDS.length);
    expect(new Set([GALEA_ASK_SOCKETS, GALEA_ASK_SENSORS, GALEA_ASK_BAND, GALEA_ASK_COMP]).size).toBe(4);
    // The longest: a compensation of four rows, three bytes each behind six.
    expect(GALEA_ASK_MAX_BYTES).toBe(18);
    expect(GALEA_ASK_MAX_BYTES).toBe(6 + 3 * GALEA_COMP_MAX_ROWS);
    // Both edges little-end first, in tenths of a hertz; 0, 0 is the group's own band.
    expect(decodeGaleaAsk([GALEA_ASK_BAND, 1, 44, 1, 232, 3])).toEqual({ kind: 'band', group: 'emg', band: [300, 1000] });
    expect(decodeGaleaAsk([GALEA_ASK_BAND, 4, 0, 0, 0, 0])).toEqual({ kind: 'band', group: 'pulse', band: [0, 0] });
    // An edge past the group's top, or a band under 1 Hz, or a group past the five, is no request.
    expect(decodeGaleaAsk([GALEA_ASK_BAND, 3, 0, 0, 201, 0])).toBeNull();
    expect(decodeGaleaAsk([GALEA_ASK_BAND, 0, 10, 0, 19, 0])).toBeNull();
    expect(decodeGaleaAsk([GALEA_ASK_BAND, 5, 0, 0, 0, 0])).toBeNull();
    expect(decodeGaleaAsk([GALEA_ASK_BAND, 0, 0, 0, 0, 0x80])).toBeNull();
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

/**
 * Since 2026-12-13 the signal page may give five groups a frequency band of
 * their own, saved WITH THE SHADER as `values.<group>Band` (`2-30`, `0.5-4`):
 * a value a file holds, so read strictly, and anything but the exact text
 * `encodeGaleaBand` writes is the group's own band.
 */
describe('the band each group is filtered to', () => {
  const OWN: GaleaBand = [0, 0];

  it('five groups, each with its own band inside its range, held as the Rust table holds them', () => {
    expect(GALEA_BAND_GROUPS).toEqual(['eeg', 'emg', 'eog', 'eda', 'pulse']);
    expect(GALEA_BAND_PRESETS).toEqual({ eeg: [10, 400], emg: [200, 1200], eog: [0, 100], eda: [0, 30], pulse: [5, 40] });
    expect(GALEA_BAND_TOPS).toEqual({ eeg: 1200, emg: 1200, eog: 1200, eda: 200, pulse: 200 });
    expect(GALEA_BAND_MIN_WIDTH).toBe(10);
    expect(GALEA_OWN_BAND).toEqual(OWN);
    for (const group of GALEA_BAND_GROUPS) {
      const [low, high] = GALEA_BAND_PRESETS[group];
      expect(isGaleaBand(group, low, high), group).toBe(true);
      expect(GALEA_BAND_KEYS[group], group).toBe(`${group}Band`);
      expect(Object.values(GALEA_VALUE_KEYS), group).toContain(GALEA_BAND_KEYS[group]);
    }
  });

  it('a band is whole tenths inside the group\'s range, at least 1 Hz wide', () => {
    expect(isGaleaBand('eeg', 0, 10)).toBe(true);
    expect(isGaleaBand('eeg', 0, 9)).toBe(false);
    expect(isGaleaBand('eeg', 1190, 1200)).toBe(true);
    expect(isGaleaBand('eeg', 0, 1201)).toBe(false);
    expect(isGaleaBand('eda', 0, 200)).toBe(true);
    expect(isGaleaBand('eda', 0, 201)).toBe(false);
    expect(isGaleaBand('pulse', 0, 201)).toBe(false);
    for (const [low, high] of [[-10, 40], [10.5, 40], [10, 40.5], [NaN, 40], [10, Infinity], ['10', 40], [10, null]]) {
      expect(isGaleaBand('eeg', low, high), `${low} ${high}`).toBe(false);
    }
    expect(isGaleaBand('motion' as GaleaBandGroup, 10, 40)).toBe(false);
  });

  it('writes hertz with at most one decimal, never a trailing .0, and reads back what it wrote', () => {
    expect([0, 5, 7, 10, 15, 400, 1195, 1200].map(galeaHzText)).toEqual(['0', '0.5', '0.7', '1', '1.5', '40', '119.5', '120']);
    expect(encodeGaleaBand([20, 300])).toBe('2-30');
    expect(encodeGaleaBand([5, 40])).toBe('0.5-4');
    expect(encodeGaleaBand([0, 80])).toBe('0-8');
    expect(galeaBandRange([20, 300])).toBe('2–30 Hz');
    // Every band of every group, on a coarse grid, reads back as itself — or as the
    // group's own band, when it is the group's own band spelt out.
    for (const group of GALEA_BAND_GROUPS) {
      const own = GALEA_BAND_PRESETS[group];
      for (let low = 0; low <= GALEA_BAND_TOPS[group]; low += 35) {
        for (let high = low + 10; high <= GALEA_BAND_TOPS[group]; high += 45) {
          const read = readGaleaBand({ [GALEA_BAND_KEYS[group]]: encodeGaleaBand([low, high]) }, group);
          const isOwn = low === own[0] && high === own[1];
          expect(read, `${group} ${low} ${high}`).toEqual(isOwn ? OWN : [low, high]);
        }
      }
    }
  });

  it('junk, a band past the range, a malformed one or the group\'s own spelt out, is the group\'s own band', () => {
    expect(readGaleaBand({}, 'eeg')).toEqual(OWN);
    expect(readGaleaBand(null, 'eeg')).toEqual(OWN);
    expect(readGaleaBand({ eegBand: '1-40' }, 'eeg')).toEqual(OWN);
    expect(readGaleaBand({ pulseBand: '0.5-4' }, 'pulse')).toEqual(OWN);
    for (const v of [
      ...JUNK, '2-30 ', ' 2-30', '2 -30', '2--30', '-2-30', '2-30-40', '2.0-30', '2-30.0', '02-30', '2-030', '2.50-30',
      '30-2', '2-2.5', '2,5-30', '2-1e2', '0x2-30', '٢-30', '2-30\n', '2–30', '2-121', 'Infinity-2', '2-'.repeat(50),
      200, [20, 300], { low: 2, high: 30 },
    ]) {
      expect(readGaleaBand({ eegBand: v as never }, 'eeg'), typeof v === 'symbol' ? 'symbol' : JSON.stringify(v)).toEqual(OWN);
    }
    // EDA and the pulse are sampled 50 times a second: nothing above 20 Hz.
    expect(readGaleaBand({ edaBand: '0-21' }, 'eda')).toEqual(OWN);
    expect(readGaleaBand({ edaBand: '0-20' }, 'eda')).toEqual([0, 200]);
    // Each group reads only its own key.
    expect(readGaleaBand({ eegBand: '2-30' }, 'emg')).toEqual(OWN);
    expect(readGaleaBand({ eegBand: '2-30' }, 'motion' as GaleaBandGroup)).toEqual(OWN);
  });

  it('the band in force is the chosen one, or the group\'s own for [0, 0]', () => {
    const bands: GaleaBand[] = [[20, 300], OWN, OWN, OWN, [7, 30]];
    expect(galeaBandInForce(bands, 'eeg')).toEqual([20, 300]);
    expect(galeaBandInForce(bands, 'emg')).toEqual(GALEA_BAND_PRESETS.emg);
    expect(galeaBandInForce(bands, 'pulse')).toEqual([7, 30]);
    expect(galeaBandInForce([], 'eda')).toEqual(GALEA_BAND_PRESETS.eda);
  });

  it('the page\'s band writes the key, the group\'s own deletes it, and what the node holds writes nothing', () => {
    expect(galeaValuesWithBand({}, 'eeg', [20, 300])).toEqual({ eegBand: '2-30' });
    expect(galeaValuesWithBand({ alpha: 2 }, 'pulse', [7, 30])).toEqual({ alpha: 2, pulseBand: '0.7-3' });
    // The group's own, as 0, 0 or spelt out, is the key gone, as a fresh node holds it.
    expect(galeaValuesWithBand({ eegBand: '2-30', alpha: 2 }, 'eeg', OWN)).toEqual({ alpha: 2 });
    expect(galeaValuesWithBand({ eegBand: '2-30' }, 'eeg', [10, 400])).toEqual({});
    expect(galeaValuesWithBand({}, 'eeg', OWN)).toBeNull();
    expect(galeaValuesWithBand({}, 'eeg', [10, 400])).toBeNull();
    expect(galeaValuesWithBand({ eegBand: '2-30' }, 'eeg', [20, 300])).toBeNull();
    // A junk band reads as the group's own: asking for the own leaves it, asking for one writes it clean.
    expect(galeaValuesWithBand({ eegBand: 'bogus' }, 'eeg', OWN)).toBeNull();
    expect(galeaValuesWithBand({ eegBand: 'bogus' }, 'eeg', [20, 300])).toEqual({ eegBand: '2-30' });
    // A band the group may not run under writes nothing.
    for (const bad of [[0, 9], [0, 1201], [-10, 40], [10.5, 40], [NaN, 40]] as GaleaBand[]) {
      expect(galeaValuesWithBand({}, 'eeg', bad), JSON.stringify(bad)).toBeNull();
    }
    expect(galeaValuesWithBand({}, 'eda', [0, 201])).toBeNull();
    expect(galeaValuesWithBand({}, 'motion' as GaleaBandGroup, [20, 300])).toBeNull();
    // Never the object it was given.
    const values = { eegBand: '2-30' };
    const next = galeaValuesWithBand(values, 'eeg', [30, 300]);
    expect(next).not.toBe(values);
    expect(values).toEqual({ eegBand: '2-30' });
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

/**
 * Compensation (owner, 2026-12-13, "C yes"): a share of other signals mixed
 * into an electrode channel before any filter, saved WITH THE SHADER as
 * `values.compensation` — so a value a file holds, read all or nothing.
 */
describe('compensation', () => {
  it('may change the 18 electrode channels an output is made from, from 24 channels and the EEG mean', () => {
    expect(GALEA_COMP_TARGET_MASK).toBe(0x3ffff);
    expect(GALEA_COMP_SOURCES).toHaveLength(25);
    expect(GALEA_COMP_SOURCES[GALEA_COMP_AVG]).toBe('avg');
    expect(GALEA_COMP_SOURCES.slice(18, 24)).toEqual(['x1', 'x2', 'x3', 'x4', 'x5', 'x6']);
    expect(GALEA_COMP_MAX_ROWS).toBe(4);
    expect(GALEA_COMP_MAX_PERCENT).toBe(200);
  });

  it('reads back exactly what it writes, rows by channel then by source', () => {
    const rows: GaleaCompRow[] = [
      [4, 5, 15],
      [8, 5, -32],
      [8, 10, 10],
      [8, 24, -100],
      [17, 23, 200],
    ];
    const text = encodeGaleaCompensation(rows);
    expect(text).toBe('eog_h:eog_v:15,f1:eog_v:-32,f1:c3:10,f1:avg:-100,pz:x6:200');
    expect(readGaleaCompensation({ compensation: text })).toEqual(rows);
    expect(encodeGaleaCompensation([])).toBe('');
    // The longest a stored value can be still reads.
    const most: GaleaCompRow[] = [];
    for (let k = 0; k < 18; k++) for (const s of [18, 19, 20, 21]) most.push([k, s, -200]);
    expect(readGaleaCompensation({ compensation: encodeGaleaCompensation(most) })).toEqual(most);
  });

  it('reads anything else as NO compensation, never part of one', () => {
    const good = 'f1:eog_v:-32,f2:avg:-100';
    expect(readGaleaCompensation({ compensation: good })).toHaveLength(2);
    for (const junk of [
      undefined,
      null,
      7,
      { toString: 1 },
      ['f1:eog_v:-32'],
      '',
      ' f1:eog_v:-32',
      'f1:eog_v:-32,',
      'f1:eog_v:-32,,f2:avg:-100',
      'f1:eog_v:+32',
      'f1:eog_v:032',
      'f1:eog_v:-0',
      'f1:eog_v:0',
      'f1:eog_v:201',
      'f1:eog_v:-201',
      'f1:eog_v:-32.5',
      'f1:eog_v:1e2',
      'f1:eog_v',
      'f1:eog_v:-32:1',
      'F1:eog_v:-32',
      'f1:f1:-32', // a channel into itself
      'x1:eog_v:-32', // X1 feeds no output
      'ppg:f1:-32', // nor is the pulse wave an electrode
      'f1:ppg:-32',
      'f1:constructor:-32',
      'constructor:f1:-32',
      'f2:avg:-100,f1:eog_v:-32', // channels out of order
      'f1:c3:10,f1:eog_v:-32', // sources out of order
      'f1:eog_v:-32,f1:eog_v:-30', // one source twice
      'f1:emg1:1,f1:emg2:1,f1:emg3:1,f1:emg4:1,f1:eog_h:1', // five rows on F1
      `${good},${'f1:eog_v:-32,'.repeat(200)}`, // past every row of every channel
    ]) {
      expect(readGaleaCompensation({ compensation: junk as never }), typeof junk === 'string' ? junk : typeof junk).toEqual([]);
    }
    expect(readGaleaCompensation(undefined)).toEqual([]);
    expect(readGaleaCompensation(null)).toEqual([]);
  });

  it('isGaleaCompensation is the rule both sides keep, rows of three whole numbers', () => {
    expect(isGaleaCompensation([])).toBe(true);
    expect(isGaleaCompensation([[8, 5, -32]])).toBe(true);
    for (const bad of [
      [[8, 5, -32, 0]],
      [[8, 5]],
      [[8.5, 5, -32]],
      [[8, 5, -32.5]],
      [[8, NaN, -32]],
      [[24, 5, -32]],
      [[-1, 5, -32]],
      [[8, 25, -32]],
      [[8, 8, -32]],
      [['8', 5, -32]],
    ] as unknown as GaleaCompRow[][]) {
      expect(isGaleaCompensation(bad), JSON.stringify(bad)).toBe(false);
    }
  });

  it('a request sets every channel it names to its rows, but a row of the channel itself', () => {
    const rows: GaleaCompRow[] = [[8, 5, -32]];
    expect(galeaCompensationWith(rows, (1 << 8) | (1 << 9), [[8, 10], [24, -100]])).toEqual([
      [8, 24, -100],
      [9, 8, 10],
      [9, 24, -100],
    ]);
    expect(galeaCompensationWith(rows, 1 << 9, [[24, -100]])).toEqual([
      [8, 5, -32],
      [9, 24, -100],
    ]);
    expect(galeaCompensationWith(rows, 1 << 8, [])).toEqual([]);
    for (const [channels, terms] of [
      [0, []],
      [1 << 18, []],
      [-1, []],
      [1.5, []],
      [1 << 8, [[5, 10], [4, 10]]],
      [1 << 8, [[5, 0]]],
      [1 << 8, [[25, 10]]],
      [1 << 8, [[1, 1], [2, 1], [3, 1], [4, 1], [5, 1]]],
    ] as Array<[number, Array<[number, number]>]>) {
      expect(galeaCompensationWith(rows, channels, terms), JSON.stringify([channels, terms])).toBeNull();
    }
  });

  it('a node\'s values: no change is no write, and none left is the key deleted', () => {
    const v = { outputs: 'alpha' };
    const once = galeaValuesWithCompensation(v, 1 << 8, [[5, -32]]);
    expect(once).toEqual({ outputs: 'alpha', compensation: 'f1:eog_v:-32' });
    expect(galeaValuesWithCompensation(once!, 1 << 8, [[5, -32]])).toBeNull();
    expect(galeaValuesWithCompensation(once!, 1 << 8, [])).toEqual({ outputs: 'alpha' });
    expect(galeaValuesWithCompensation(v, 1 << 8, [])).toBeNull();
    expect(galeaValuesWithCompensation(v, 1 << 8, [[8, 10]])).toBeNull(); // only a row of itself
    // Junk on the node is no compensation: a request replaces it, never adds to it.
    expect(galeaValuesWithCompensation({ compensation: 'f1:eog_v:0,f2:avg:-100' }, 1 << 9, [[24, -50]])).toEqual({
      compensation: 'f2:avg:-50',
    });
  });

  it('a request decodes into the channels and the rows, the weights signed', () => {
    expect(decodeGaleaAsk([GALEA_ASK_COMP, 0, 1, 0, 0, 2, 5, 224, 255, 24, 200, 0])).toEqual({
      kind: 'compensation',
      channels: 1 << 8,
      terms: [
        [5, -32],
        [24, 200],
      ],
    });
    expect(decodeGaleaAsk([GALEA_ASK_COMP, 255, 255, 3, 0, 0])).toEqual({ kind: 'compensation', channels: 0x3ffff, terms: [] });
    // The top bit is a sign bit to JavaScript: still refused, never read negative.
    expect(decodeGaleaAsk([GALEA_ASK_COMP, 0, 1, 0, 0x80, 0])).toBeNull();
  });
});
