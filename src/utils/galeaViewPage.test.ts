/**
 * The Galea signal page (src-tauri/src/galea_view/: page.html, view.css,
 * view.js — compiled into the desktop app and served by galea_view.rs to the
 * web browser on this computer only) is plain browser script outside the Vite
 * build, so nothing type-checks it against the rest. This suite reads its
 * text and holds it to the three things it must agree with:
 *
 *   - galea.rs: every frame's tag and size, the states, the trace layout and
 *     the channel statuses — the page cuts the stream by these sizes, so one
 *     wrong number turns every later frame into noise — and the checks a
 *     band or a compensation row passes before the page asks for it (the
 *     page's formula reader is RUN here, on good lines and wrong ones);
 *   - utils/galeaOutputs.ts and the node's settings menu: the outputs in
 *     their order, and the six settings with their options in vocabulary
 *     order — a request is INDICES and bit places, so a list out of order
 *     would set a different filter, or show a different socket, than the one
 *     the page showed;
 *   - src/i18n/lv.json: its Latvian, word for word wherever the app already
 *     has the string, and an entry for every string it shows;
 *   - its own layout (since 2026-12-13 one band per signal group): every
 *     output and every setting has exactly one place on the page, and the
 *     sizes the script and the stylesheet both spell are the same numbers.
 *
 * What the page may and may not contain (no markup from data, no storage, two
 * fetches) is held by galea_view.rs's own test; the request path into the
 * graph by galeaSession.test.ts and galeaViewEdit.test.ts.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import * as ipc from './desktopIpc';
import {
  GALEA_ASK_BAND,
  GALEA_ASK_COMP,
  GALEA_ASK_SENSORS,
  GALEA_ASK_SOCKETS,
  GALEA_BAND_GROUPS,
  GALEA_BAND_MIN_WIDTH,
  GALEA_BAND_PRESETS,
  GALEA_BAND_TOPS,
  GALEA_COMP_AVG,
  GALEA_COMP_MAX_PERCENT,
  GALEA_COMP_MAX_ROWS,
  GALEA_COMP_TARGET_MASK,
  GALEA_GROUPS,
  GALEA_MAINS,
  GALEA_OUTPUTS,
  GALEA_OUTPUT_LABELS,
  GALEA_SENSORS,
  GALEA_SENSOR_MASK,
  GALEA_SETTING_FIELDS,
  GALEA_SETTING_OPTIONS,
  GALEA_SOURCES,
} from './galeaOutputs';
import lv from '@/i18n/lv.json';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const read = (...rel: string[]) => readFileSync(join(ROOT, ...rel), 'utf8');
const PAGE_JS = read('src-tauri', 'src', 'galea_view', 'view.js');
const PAGE_HTML = read('src-tauri', 'src', 'galea_view', 'page.html');
const PAGE_CSS = read('src-tauri', 'src', 'galea_view', 'view.css');
const GALEA_RS = read('src-tauri', 'src', 'galea.rs');
const VIEW_RS = read('src-tauri', 'src', 'galea_view.rs');
const MENU = read('src', 'components', 'NodeEditor', 'menus', 'GaleaNodeSettings.tsx');

/** The script outside its Latvian table, comments removed. */
const lvStart = PAGE_JS.indexOf('/* LV-BEGIN */');
const lvEnd = PAGE_JS.indexOf('/* LV-END */');
const CODE = (PAGE_JS.slice(0, lvStart) + PAGE_JS.slice(lvEnd))
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');

/** Every `NAME = <number>` the script declares in a `const` list. */
const NUMBERS = new Map<string, number>();
for (const m of CODE.matchAll(/\b([A-Z][A-Z0-9_]*) = (\d+)(?=[,;])/g)) NUMBERS.set(m[1], Number(m[2]));
const num = (name: string): number => {
  expect(NUMBERS.has(name), `view.js declares ${name}`).toBe(true);
  return NUMBERS.get(name)!;
};

/** `1 + 4 * A * B` over the script's own numbers. */
function evaluate(expr: string): number {
  return expr.split('+').reduce((sum, term) => {
    const product = term.split('*').reduce((p, factor) => {
      const token = factor.trim();
      const value = /^\d+$/.test(token) ? Number(token) : NUMBERS.get(token);
      expect(value, `"${token}" in "${expr}"`).not.toBeUndefined();
      return p * (value as number);
    }, 1);
    return sum + product;
  }, 0);
}

/** A `const NAME: type = <products and sums>;` of galea.rs, evaluated. */
function rust(name: string): number {
  const m = new RegExp(String.raw`const ${name}: \w+ =\s+([^;]+);`).exec(GALEA_RS);
  expect(m, `galea.rs declares ${name}`).not.toBeNull();
  // A cast (`EXG_COUNT as u8`) changes no number this test reads.
  const expr = m![1].trim().replace(/\s+as\s+\w+/g, '');
  if (/^\d+$/.test(expr)) return Number(expr);
  return expr.split('+').reduce((sum, term) => {
    return (
      sum +
      term.split('*').reduce((p, factor) => {
        const token = factor.trim();
        if (/^\d+$/.test(token)) return p * Number(token);
        if (token === 'OUTPUTS.len()') return p * GALEA_OUTPUTS.length;
        if (token === 'SETTING_SIZES.len()') return p * GALEA_SETTING_FIELDS.length;
        if (token === 'BAND_GROUPS.len()') return p * GALEA_BAND_GROUPS.length;
        return p * rust(token);
      }, 1)
    );
  }, 0);
}

/** The text of one `const NAME = [ … ];` (or `new Map([ … ]);`) table. */
function table(name: string): string {
  const at = CODE.indexOf(`const ${name} = `);
  expect(at, name).toBeGreaterThan(-1);
  const end = CODE.indexOf('\n];', at) === -1 ? Infinity : CODE.indexOf('\n];', at);
  const endMap = CODE.indexOf('\n]);', at) === -1 ? Infinity : CODE.indexOf('\n]);', at);
  return CODE.slice(at, Math.min(end, endMap));
}

/** The strings of a JS array literal's text, `T('…')` unwrapped. */
const strings = (text: string): string[] => [...text.matchAll(/'((?:\\.|[^'\\])*)'/g)].map((m) => m[1].replace(/\\'/g, "'"));

describe('the signal page reads the frames galea.rs builds', () => {
  it('every frame tag is Rust\'s, and the three the webview also gets are the app\'s', () => {
    for (const name of ['STATE', 'VALUES', 'END', 'SIGNALS', 'QUALITY', 'RAW', 'CONFIG', 'IDLE', 'BEFORE']) {
      expect(num(`FRAME_${name}`), name).toBe(rust(`FRAME_${name}`));
    }
    expect(num('FRAME_STATE')).toBe(ipc.GALEA_FRAME_STATE);
    expect(num('FRAME_VALUES')).toBe(ipc.GALEA_FRAME_VALUES);
    expect(num('FRAME_END')).toBe(ipc.GALEA_FRAME_END);
    // SETTING goes to the webview alone: the page never reads that tag.
    expect(NUMBERS.has('FRAME_SETTING')).toBe(false);
    expect([...NUMBERS.entries()].filter(([name]) => name.startsWith('FRAME_') && name !== 'FRAME_HZ').map(([, v]) => v)).not.toContain(
      ipc.GALEA_FRAME_SETTING,
    );
  });

  it('it cuts the stream by the sizes Rust writes — one per tag, none missing', () => {
    expect(num('OUTPUT_COUNT')).toBe(GALEA_OUTPUTS.length);
    expect(num('TRACE_COUNT')).toBe(rust('TRACE_COUNT'));
    expect(num('EXG_COUNT')).toBe(rust('EXG_COUNT'));
    expect(num('QUALITY_FIELDS')).toBe(rust('QUALITY_FIELDS'));
    const sizes = new Map<string, number>();
    for (const m of table('FRAME_BYTES').matchAll(/\[FRAME_(\w+), ([^\]]+)\]/g)) sizes.set(m[1], evaluate(m[2]));
    expect([...sizes.keys()].sort()).toEqual(['BEFORE', 'CONFIG', 'END', 'IDLE', 'QUALITY', 'RAW', 'SIGNALS', 'STATE', 'VALUES']);
    expect(sizes.get('VALUES')).toBe(rust('VALUES_FRAME_BYTES'));
    expect(sizes.get('SIGNALS')).toBe(rust('SIGNALS_FRAME_BYTES'));
    expect(sizes.get('QUALITY')).toBe(rust('QUALITY_FRAME_BYTES'));
    expect(sizes.get('RAW')).toBe(rust('RAW_FRAME_BYTES'));
    expect(sizes.get('CONFIG')).toBe(rust('CONFIG_FRAME_BYTES'));
    expect(sizes.get('BEFORE')).toBe(rust('BEFORE_FRAME_BYTES'));
    // The three with no named size in Rust: pinned where Rust builds them.
    expect(sizes.get('STATE')).toBe(10);
    expect(GALEA_RS).toContain('let mut frame = Vec::with_capacity(10);');
    expect(sizes.get('END')).toBe(2);
    expect(GALEA_RS).toContain('vec![FRAME_END, reason]');
    expect(sizes.get('IDLE')).toBe(1);
    expect(VIEW_RS).toMatch(/\[FRAME_IDLE\]/);
    // A tag with no size here means the stream cannot be cut: the page gives
    // up on that connection and asks again, never guessing a length.
    expect(CODE).toMatch(/const size = FRAME_BYTES\.get\(bytes\[at\]\);\s*if \(size === undefined\) return false;/);
  });

  it('the states, the simulated source and the end reasons are the bridge\'s numbers', () => {
    for (const name of ['SEARCHING', 'CONNECTING', 'STREAMING', 'SILENT']) {
      expect(num(`STATE_${name}`), name).toBe(rust(`STATE_${name}`));
    }
    expect(num('SOURCE_SIMULATED')).toBe(GALEA_SOURCES.indexOf('simulated'));
    const reasons = [...table('END_WORDS').matchAll(/\[(\d+), T\('([^']+)'\)\]/g)].map((m) => [Number(m[1]), m[2]]);
    expect(reasons).toEqual([
      [ipc.GALEA_END_BAD_ADDRESS, 'Not a private network address'],
      [ipc.GALEA_END_NOT_FOUND, 'No headset found'],
      [ipc.GALEA_END_NOT_READY, 'The headset is not ready'],
      [ipc.GALEA_END_SOCKET, 'Connection failed'],
    ]);
  });

  it('the traces are laid out as a SIGNALS frame is, and every one is drawn once', () => {
    const names = strings(table('NAMES'));
    expect(names).toHaveLength(rust('TRACE_COUNT'));
    expect(names.indexOf('PPG')).toBe(rust('TRACE_PPG'));
    expect(names.indexOf('EDA')).toBe(rust('TRACE_EDA'));
    expect(names.indexOf('Gyro')).toBe(rust('TRACE_GYRO'));
    const drawn: number[] = [];
    for (const m of table('GROUPS').matchAll(/exg: (true|false), traces: \[([\d, ]+)\]/g)) {
      const traces = m[2].split(',').map((x) => Number(x.trim()));
      // A group marked `exg` has a raw trace and health numbers.
      for (const trace of traces) expect(trace < rust('EXG_COUNT'), `trace ${trace}`).toBe(m[1] === 'true');
      drawn.push(...traces);
    }
    expect([...drawn].sort((a, b) => a - b)).toEqual(names.map((_, i) => i));
  });

  it('a channel\'s status word is the one its code means', () => {
    const rows = [...table('STATUS').matchAll(/\['.', '(\w+)', T\('([^']+)'\), T\('([^']+)'\)\]/g)].map((m) => [m[1], m[2], m[3]]);
    expect(rows.map((r) => r[1])).toEqual(['OK', 'Mains noise', 'Noisy', 'No signal', 'At the limit']);
    // Good, two warnings, two faults — and each says in a sentence what it means.
    expect(rows.map((r) => r[0])).toEqual(['good', 'warn', 'warn', 'crit', 'crit']);
    for (const row of rows) expect(row[2].length, row[1]).toBeGreaterThan(15);
    // …on the sensor's row (pointing at its mark) and, in words, in its details.
    expect(CODE).toContain("row.glyph.title = status ? said(status[2]) + ': ' + said(status[3]) : '';");
    expect(CODE).toContain("inspWhy.textContent = status ? said(status[3]) : '';");
    // A status the page does not know draws no mark: never another's.
    expect(CODE).toContain('const status = (health && STATUS[health[0]]) || null;');
    expect([rust('QUALITY_OK'), rust('QUALITY_MAINS'), rust('QUALITY_NOISY'), rust('QUALITY_FLAT'), rust('QUALITY_RAILED')]).toEqual([
      0, 1, 2, 3, 4,
    ]);
  });
});

describe('the signal page names what the app names, in the app\'s order', () => {
  it('the outputs are the node\'s 22, group by group', () => {
    const text = table('OUTPUT_GROUPS');
    const ids = [...text.matchAll(/\{ id: '(\w+)'/g)].map((m) => m[1]);
    expect(ids).toEqual(GALEA_GROUPS.map((g) => g.id));
    const perGroup = text.split(/\{ id: '\w+'/).slice(1).map((body) =>
      [...body.matchAll(/\[(?:T\()?'([^']+)'\)?, /g)].map((m) => m[1]),
    );
    expect(perGroup).toEqual(GALEA_GROUPS.map((g) => g.outputs.map((o) => GALEA_OUTPUT_LABELS[o])));
    // …which, read straight through, is a VALUES frame's order.
    expect(perGroup.flat()).toEqual(GALEA_OUTPUTS.map((o) => GALEA_OUTPUT_LABELS[o]));
  });

  it('the six settings and each one\'s options are the menu\'s, in vocabulary order', () => {
    const rows = [...table('SETTINGS').matchAll(/\{ label: T\('([^']+)'\), options: \[([^\]]+)\] \}/g)].map((m) => ({
      label: m[1],
      options: strings(m[2]),
    }));
    expect(rows.map((r) => r.label)).toEqual(['EEG filter', 'EEG region', 'EMG filter', 'Mains', 'Smoothing', 'Range']);
    expect(rows.map((r) => r.options.length)).toEqual(GALEA_SETTING_FIELDS.map((f) => GALEA_SETTING_OPTIONS[f].length));
    // The menu's own label tables, each written in its vocabulary's key order.
    const menuLabels = (name: string): string[] => {
      const m = new RegExp(String.raw`const ${name}: [^=]*= \{([\s\S]*?)\};`).exec(MENU);
      expect(m, name).not.toBeNull();
      return [...m![1].matchAll(/: '([^']+)'/g)].map((x) => x[1]);
    };
    const menuKeys = (name: string): string[] => {
      const m = new RegExp(String.raw`const ${name}: [^=]*= \{([\s\S]*?)\};`).exec(MENU);
      return [...m![1].matchAll(/(?:'([^']+)'|(\w+)): '/g)].map((x) => x[1] ?? x[2]);
    };
    const tables = ['EEG_FILTER_LABELS', 'EEG_REGION_LABELS', 'EMG_MODE_LABELS', 'MAINS_LABELS', 'SMOOTHING_LABELS', 'RANGE_LABELS'];
    tables.forEach((name, i) => {
      // The menu's table is in vocabulary order…
      expect(menuKeys(name), name).toEqual([...GALEA_SETTING_OPTIONS[GALEA_SETTING_FIELDS[i]]]);
      // …and the page's options are the same words in the same places. "Light"
      // is the one the page (like the menu's Latvian) keys as "Light smoothing".
      expect(rows[i].options, name).toEqual(menuLabels(name).map((label) => (label === 'Light' ? 'Light smoothing' : label)));
    });
    expect(CODE).toContain("const SHOWN_AS = new Map([[T('Light smoothing'), LANG === 'lv' ? 'Viegla' : 'Light']]);");
    // The mains frequencies the trace notes print are the vocabulary's.
    const hz = /const MAINS_HZ = \[([\d, ]+)\];/.exec(CODE);
    expect(hz![1].split(',').map((x) => Number(x.trim()))).toEqual(GALEA_MAINS.map((m) => (m === 'off' ? 0 : Number(m))));
    // The named places the script branches on are those settings' places.
    expect(num('SET_EEG_FILTER')).toBe(GALEA_SETTING_FIELDS.indexOf('eegFilter'));
    expect(num('SET_EEG_REGION')).toBe(GALEA_SETTING_FIELDS.indexOf('eegRegion'));
    expect(num('SET_EMG_MODE')).toBe(GALEA_SETTING_FIELDS.indexOf('emgMode'));
    expect(num('SET_MAINS')).toBe(GALEA_SETTING_FIELDS.indexOf('mains'));
    expect(num('SET_RANGE')).toBe(GALEA_SETTING_FIELDS.indexOf('range'));
  });

  it('a request is a few bytes — a setting\'s place and an option\'s, the sockets\' bits, the sensors\' or a band\'s edges — and nothing else leaves the page', () => {
    expect(CODE).toMatch(/async function ask\(bytes\) \{\s*const mine = \+\+asked;\s*try \{\s*await fetch\('set', \{\s*method: 'POST',\s*cache: 'no-store',\s*headers: \{ 'Content-Type': 'application\/octet-stream' \},\s*body: new Uint8Array\(bytes\),/);
    expect(CODE.match(/\bfetch\(/g)).toHaveLength(2);
    // Every call: a setting's two places, the sockets' kind and mask, the
    // sensors', or a band's group and its two edges.
    const calls = [...CODE.matchAll(/\bask\((?!bytes\))([^;]*)\);/g)].map((m) => m[1]);
    expect(calls).toEqual([
      '[ASK_BAND, g, low & 255, low >> 8, high & 255, high >> 8]',
      '[field, value]',
      '[ASK_SOCKETS, mask & 255, (mask >> 8) & 255, (mask >> 16) & 255]',
      '[ASK_SENSORS, off & 255, (off >> 8) & 255, (off >> 16) & 255, (off >>> 24) & 255]',
    ]);
    expect(num('ASK_BAND')).toBe(GALEA_ASK_BAND);
    expect(num('ASK_BAND')).toBe(rust('ASK_BAND'));
    expect(num('ASK_SOCKETS')).toBe(GALEA_ASK_SOCKETS);
    expect(num('ASK_SOCKETS')).toBe(rust('ASK_SOCKETS'));
    expect(num('ASK_SENSORS')).toBe(GALEA_ASK_SENSORS);
    expect(num('ASK_SENSORS')).toBe(rust('ASK_SENSORS'));
    expect(CODE).toContain('const OUTPUT_MASK = (1 << OUTPUT_COUNT) - 1;');
    // The masks are the ticks' own: one bit per cell, at its VALUES place, and
    // one per sensor left out, at its trace's place.
    expect(CODE).toContain('for (const cell of cells) if (cell.tick.checked) mask |= 1 << cell.at;');
    expect(CODE).toContain('for (const row of rows) if (row.choosable && !row.use.checked) off |= 1 << row.trace;');
    expect(CODE).toContain(`const SENSOR_MASK = 0x${GALEA_SENSOR_MASK.toString(16)};`);
    expect(CODE).toContain('row.choosable = (SENSOR_MASK & (1 << trace)) !== 0;');
    // …and a compensation: the channels' bits, how many rows, and each row's
    // source and percent, built in ONE place.
    expect(CODE).toContain('const bytes = [ASK_COMP, mask & 255, (mask >> 8) & 255, (mask >> 16) & 255, (mask >>> 24) & 255, sorted.length];');
    expect(CODE).toContain('for (const [source, percent] of sorted) bytes.push(source, percent & 255, (percent >> 8) & 255);');
    expect(CODE.match(/\bask\(bytes\);/g)).toHaveLength(1);
    expect(num('ASK_COMP')).toBe(GALEA_ASK_COMP);
    expect(num('ASK_COMP')).toBe(rust('ASK_COMP'));
    expect(CODE).toMatch(/fetch\('stream'/);
    // The page holds no address of its own and no way to name one.
    expect(PAGE_JS).not.toMatch(/https?:\/\/|\bws:\/\/|\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/);
    expect(PAGE_HTML).not.toMatch(/https?:\/\//);
  });
});

describe('the signal page is one band per signal group', () => {
  const bands = [...table('GROUPS').matchAll(/\{ id: '(\w+)', label: T\('([^']+)'\)/g)].map((m) => ({ id: m[1], label: m[2] }));
  const outputIds = [...table('OUTPUT_GROUPS').matchAll(/\{ id: '(\w+)'/g)].map((m) => m[1]);

  it('every sensor group is a band, and every output group is shown in the band of its sensors', () => {
    expect(bands.map((b) => b.id)).toEqual(['eeg', 'emg', 'eog', 'eda', 'pulse', 'motion', 'extra']);
    expect(new Set(bands.map((b) => b.id)).size).toBe(bands.length);
    // The node's own group ids: an output group with no band would be drawn nowhere.
    expect(outputIds).toEqual(GALEA_GROUPS.map((g) => g.id));
    for (const id of outputIds) expect(bands.map((b) => b.id), id).toContain(id);
    expect(CODE).toContain('const set = OUTPUT_GROUPS.find((entry) => entry.id === group.id);');
    // Each band has a name of its own to show.
    expect(new Set(bands.map((b) => b.label)).size).toBe(bands.length);
  });

  it('an output\'s cell reads its own place in a VALUES frame, whatever order the bands are drawn in', () => {
    expect(CODE).toContain('OUTPUT_GROUPS.reduce((at, set) => { OUTPUT_AT.set(set.id, at); return at + set.outputs.length; }, 0);');
    expect(CODE).toContain("const entry = { at: OUTPUT_AT.get(set.id) + i, value, canvas, c: canvas.getContext('2d'), color: group.color, tick, el: cell, name, hint: name.title };");
    expect(CODE).toContain('cells.push(entry);');
    // The CONFIG frame's two masks are read where Rust writes them: after
    // the source and the six settings.
    expect(CODE).toContain('view.shown = data.getUint32(2 + SETTINGS.length, true) & OUTPUT_MASK;');
    expect(CODE).toContain('view.wired = data.getUint32(6 + SETTINGS.length, true) & OUTPUT_MASK;');
    expect(CODE).toContain('view.sensorsOff = data.getUint32(10 + SETTINGS.length, true) & SENSOR_MASK;');
    expect(GALEA_RS).toMatch(/frame\.extend_from_slice\(&config\.indices\(\)\);\s*frame\.extend_from_slice\(&config\.shown\.to_le_bytes\(\)\);\s*frame\.extend_from_slice\(&config\.wired\.to_le_bytes\(\)\);\s*frame\.extend_from_slice\(&config\.sensors_off\.to_le_bytes\(\)\);/);
    expect(CODE).toMatch(/const v = view\.session \? out\.last\[i\] : 0;/);
    expect(CODE).toMatch(/const c = o\.c, i = o\.at;/);
  });

  it('each of the six settings has ONE control: three in their band, three in the top bar', () => {
    const placed = /const SETTING_BAND = new Map\(\[([^;]+)\]\);/.exec(CODE);
    expect(placed).not.toBeNull();
    const where = [...placed![1].matchAll(/\[(SET_\w+), '(\w+)'\]/g)].map((m) => [num(m[1]), m[2]]);
    expect(where).toEqual([
      [GALEA_SETTING_FIELDS.indexOf('eegFilter'), 'eeg'],
      [GALEA_SETTING_FIELDS.indexOf('eegRegion'), 'eeg'],
      [GALEA_SETTING_FIELDS.indexOf('emgMode'), 'emg'],
    ]);
    for (const [, band] of where) expect(bands.map((b) => b.id)).toContain(band);
    // One <select> per setting, built once from the list; a band takes the
    // ones placed in it and the bar takes every other one. The third is the
    // band control of a group whose only filter is its band (EOG, EDA, Pulse),
    // the fourth a compensation row's signal.
    expect(CODE.match(/el\('select'\)/g)).toHaveLength(4);
    expect(CODE).toContain("line.source = el('select');");
    expect(CODE).toContain('const selects = SETTINGS.map((setting, field) => {');
    expect(CODE).toContain('if (SETTING_BAND.get(field) !== group.id) return;');
    expect(CODE).toContain('const streamSettings = SETTINGS.map((_, field) => field).filter((field) => !SETTING_BAND.has(field));');
    // …and every one asks through the same two bytes.
    expect(CODE).toMatch(/if \(Number\.isInteger\(value\) && value >= 0 && value < setting\.options\.length\) ask\(\[field, value\]\);/);
    // The function, its four requests above, and the compensation's.
    expect(CODE.match(/\bask\(/g)).toHaveLength(6);
  });

  it('each output has ONE socket tick, a band one for all of them, and a wired one is locked on', () => {
    expect(CODE.match(/tick\.type = 'checkbox';/g)).toHaveLength(1);
    expect(CODE.match(/band\.sockTick\.type = 'checkbox';/g)).toHaveLength(1);
    expect(CODE).toContain('if (set) band.head.append(buildSocketsTick(band), buildOutputs(band, set));');
    // Locked on: ticked and not pressable, whatever the node lists.
    expect(CODE).toContain('cell.tick.checked = !!view.config && (wired || (view.shown & bit) !== 0);');
    expect(CODE).toContain('cell.tick.disabled = !live || wired;');
    // The band's tick changes only the ticks that are not locked.
    expect(CODE).toContain('const free = band.cells.filter((cell) => !cell.tick.disabled);');
    // Both ask through ONE function, which sends all the ticks at once.
    expect(CODE.match(/\baskSockets\(\)/g)).toHaveLength(3);
  });

  it('each sensor has ONE tick, a band one for all of them, and X1–X6 have none that moves', () => {
    expect(CODE.match(/row\.use\.type = 'checkbox';/g)).toHaveLength(1);
    expect(CODE.match(/band\.useTick\.type = 'checkbox';/g)).toHaveLength(1);
    expect(CODE).toContain('ident.append(band.useTick, band.fold, band.sum);');
    // A sensor an output is not made from is never ticked and never pressable.
    expect(CODE).toContain('row.use.checked = row.choosable && used;');
    expect(CODE).toContain('row.use.disabled = !live || !row.choosable;');
    expect(CODE).toContain('const free = band.rows.filter((row) => row.choosable && !row.use.disabled);');
    // Every tick (a row's, a band's) asks through ONE function, all ticks at once.
    expect(CODE).toMatch(/function sensorsTicked\(band\) \{[^}]*askSensors\(\);\s*\}/);
    expect(CODE.match(/\baskSensors\(\)/g)).toHaveLength(2);
    expect(CODE.match(/\bsensorsTicked\(band\)/g)).toHaveLength(3);
    // The tick is not part of the row's button, and its click is not a pick.
    expect(CODE).toContain("row.use.addEventListener('click', (event) => event.stopPropagation());");
    expect(CODE).toContain("name.setAttribute('role', 'button');");
    expect(CODE).not.toContain("row.el.setAttribute('role'");
    // The extra inputs are the traces outside the mask, and the only ones.
    const extra = /\{ id: 'extra'[^}]*traces: \[([\d, ]+)\]/.exec(table('GROUPS'));
    const outside = GALEA_SENSORS.map((_, i) => i).filter((i) => (GALEA_SENSOR_MASK & (1 << i)) === 0);
    expect(extra![1].split(',').map((x) => Number(x.trim()))).toEqual(outside);
  });

  it('an output is grey exactly when none of the sensors Rust makes it from is ticked', () => {
    const lists = (text: string): (number[] | null)[] =>
      [...text.matchAll(/null|\[([\d, ]+)\]/g)].map((m) => (m[0] === 'null' ? null : m[1].split(',').map((x) => Number(x.trim()))));
    // The regions: galea.rs `EegRegion::channels`, as traces, in the setting's order.
    const arms = /fn channels\(self\) -> &'static \[usize\] \{\s*match self \{([\s\S]*?)\n\s*\}\s*\}/.exec(GALEA_RS);
    expect(arms).not.toBeNull();
    const first = rust('EEG_FIRST_CHANNEL');
    const rustRegions = [...arms![1].matchAll(/EegRegion::(\w+) => &\[([\d, ]+)\]/g)].map((m) => ({
      name: m[1].toLowerCase(),
      traces: m[2].split(',').map((x) => first + Number(x.trim())),
    }));
    expect(rustRegions.map((r) => r.name)).toEqual([...GALEA_SETTING_OPTIONS.eegRegion]);
    expect(lists(table('REGION_TRACES').slice(table('REGION_TRACES').indexOf('[')))).toEqual(rustRegions.map((r) => r.traces));
    // The outputs, in a VALUES frame's order: what galea.rs reads each from.
    const emg = /const EMG_CHANNELS: \[usize; 6\] = \[([\d, ]+)\];/.exec(GALEA_RS)![1].split(',').map((x) => Number(x.trim()));
    const from: Record<string, number[] | null> = {
      delta: null, theta: null, alpha: null, beta: null, gamma: null, engagement: null,
      emg,
      blink: [rust('EOG_V_CHANNEL')], eog_h: [rust('EOG_H_CHANNEL')], eog_v: [rust('EOG_V_CHANNEL')],
      eda_level: [rust('TRACE_EDA')], eda_response: [rust('TRACE_EDA')],
      hr: [rust('TRACE_PPG')], beat: [rust('TRACE_PPG')], beat_phase: [rust('TRACE_PPG')],
      motion: [rust('TRACE_GYRO')],
    };
    emg.forEach((trace, i) => { from[`emg${i + 1}`] = [trace]; });
    expect(lists(table('OUTPUT_TRACES').slice(table('OUTPUT_TRACES').indexOf('[')))).toEqual(GALEA_OUTPUTS.map((o) => from[o]));
    // Each of those traces has a row, and its tick is what the cell reads.
    expect(CODE).toContain('const unused = !!config && !traces.some((trace) => ROW_AT[trace].use.checked);');
    expect(CODE).toContain("const region = config ? REGION_TRACES[config[1 + SET_EEG_REGION]] || REGION_TRACES[0] : null;");
  });

  it('what is folded or picked is this page\'s alone: no request, no storage, nothing kept', () => {
    // The Rust test sweeps the file for storage and for a third fetch; here,
    // that the two new gestures reach neither `ask` nor a fetch.
    for (const name of [
      'setClosed', 'pick', 'unpick', 'fit', 'foldBar', 'setGlobalsOpen', 'showSockets', 'countSockets', 'showConfig',
      'showSensors', 'countSensors', 'showUnused', 'setOff', 'showBand', 'openBand', 'buildBand', 'bandWords', 'filterWords',
      'showComp', 'fillCompLine', 'parseFormula', 'formulaText', 'beforeShown', 'othersMask', 'nextSource', 'readPercent',
    ]) {
      const at = CODE.indexOf(`function ${name}(`);
      expect(at, name).toBeGreaterThan(-1);
      const body = CODE.slice(at, CODE.indexOf('\n}\n', at));
      expect(body, name).not.toMatch(/\bask\(|\bfetch\(/);
    }
  });

  it('the sizes the script and the stylesheet both spell are the same', () => {
    // An output cell: its least width and the gap between two (the grid's
    // flex-basis is counted from them), and its small chart.
    expect(PAGE_CSS).toContain(`grid-template-columns: repeat(auto-fill, minmax(${num('CELL_W')}px, 1fr)); gap: 0 ${num('CELL_GAP')}px;`);
    expect(PAGE_CSS).toContain(`.orow canvas { width: ${num('SPARK_W')}px; height: ${num('SPARK_H')}px;`);
    // …a cell being its name, its chart and its number with two gaps between.
    const cell = /\.orow \{ display: grid; grid-template-columns: (\d+)px (\d+)px (\d+)px; gap: (\d+)px;/.exec(PAGE_CSS);
    expect(cell).not.toBeNull();
    const [name, chart, value, gap] = cell!.slice(1).map(Number);
    expect(chart).toBe(num('SPARK_W'));
    expect(name + chart + value + 2 * gap).toBe(num('CELL_W'));
    expect(CODE).toContain("grid.style.flexBasis = (set.outputs.length * CELL_W + (set.outputs.length - 1) * CELL_GAP) + 'px';");
    // A row's height is the one custom property the script sets.
    expect(PAGE_CSS).toMatch(/\.srow \{[^}]*height: var\(--rowh\);/);
    expect(CODE).toContain("root.setProperty('--rowh', h + 'px')");
    expect(num('ROW_MIN')).toBeLessThan(num('ROW_SCROLL'));
    expect(num('ROW_SCROLL')).toBeLessThan(num('ROW_MAX'));
    // The time axis sits under the traces: the same columns as a row, one
    // element per column (tick, name, status, trace, scale; no scale when narrow).
    expect(PAGE_CSS).toMatch(/\.srow \{ display: grid; grid-template-columns: var\(--cols\);/);
    expect(PAGE_CSS).toMatch(/\.axis \{[^}]*grid-template-columns: var\(--cols\);/);
    const cols = [...PAGE_CSS.matchAll(/--cols: ([^;]+);/g)].map((m) => m[1].trim().split(/\s+(?![^(]*\))/));
    expect(cols.map((c) => c.length)).toEqual([5, 4]);
    expect(cols.every((c) => c[0] === '18px')).toBe(true);
    expect(CODE).toContain("axis.append(el('span'), el('span'), el('span'), ticks, el('span', 'pad'));");
    expect(CODE).toContain('row.el.append(row.use, name, row.glyph, canvas, row.scaleEl);');
    // An unused sensor's row is a thin line; its trace is not drawn.
    expect(PAGE_CSS).toContain('.srow.off { height: min(var(--rowh), 17px); }');
    expect(CODE).toContain('for (const row of rows) if (!row.band.closed && !row.off) row.plot.draw();');
    // The page's parts the script fills.
    for (const id of ['bar', 'title', 'conn', 'banner', 'main', 'insp']) expect(PAGE_HTML, id).toContain(`id="${id}"`);
  });
});

/**
 * Since 2026-12-13 (step 4 of the page's design) five groups may be given a
 * frequency band of their own from the page: two fields behind "Custom
 * band…" in the group's filter control. The page checks a band as Rust does
 * before it asks, and reads the bands in force from the CONFIG frame.
 */
describe('the signal page chooses a band per group', () => {
  const tableNumbers = (name: string): number[] => [...(new RegExp(String.raw`const ${name} = (\[[^;]*\]);`).exec(CODE)?.[1] ?? '').matchAll(/\d+/g)].map((m) => Number(m[0]));

  it('the groups, their own bands, their tops and the least width are the app\'s and Rust\'s', () => {
    expect(strings(/const BAND_GROUPS = (\[[^\]]*\]);/.exec(CODE)![1])).toEqual([...GALEA_BAND_GROUPS]);
    expect(tableNumbers('BAND_PRESETS')).toEqual(GALEA_BAND_GROUPS.flatMap((g) => [...GALEA_BAND_PRESETS[g]]));
    expect(tableNumbers('BAND_TOPS')).toEqual(GALEA_BAND_GROUPS.map((g) => GALEA_BAND_TOPS[g]));
    expect(num('BAND_MIN_WIDTH')).toBe(GALEA_BAND_MIN_WIDTH);
    expect(num('BAND_MIN_WIDTH')).toBe(rust('BAND_MIN_WIDTH'));
    // The page's check is Rust's `valid_band`, edge for edge.
    expect(CODE).toContain('Number.isInteger(low) && Number.isInteger(high) && low >= 0 && high <= BAND_TOPS[g] && low + BAND_MIN_WIDTH <= high;');
    expect(GALEA_RS).toMatch(/fn valid_band\(group: usize, \[low, high\]: \[u16; 2\]\) -> bool \{\s*BAND_TOPS\.get\(group\)\.is_some_and\(\|top\| high <= \*top\)\s*&& low\s*\.checked_add\(BAND_MIN_WIDTH\)\s*\.is_some_and\(\|least\| least <= high\)/);
    // A field takes whole and one-decimal hertz only, so a band is whole tenths.
    expect(CODE).toContain("const m = /^(\\d{1,3})(?:[.,](\\d))?$/.exec(text.trim());");
  });

  it('the CONFIG frame\'s bands are read where Rust writes them, and a band no group may run under is its own', () => {
    expect(CODE).toContain('const band = [data.getUint16(14 + SETTINGS.length + 4 * g, true), data.getUint16(16 + SETTINGS.length + 4 * g, true)];');
    expect(CODE).toContain('return validBand(g, band) && !sameBand(band, BAND_PRESETS[g]) ? band : [0, 0];');
    expect(GALEA_RS).toMatch(/frame\.extend_from_slice\(&config\.sensors_off\.to_le_bytes\(\)\);\s*for \[low, high\] in config\.bands \{\s*frame\.extend_from_slice\(&low\.to_le_bytes\(\)\);\s*frame\.extend_from_slice\(&high\.to_le_bytes\(\)\);\s*\}/);
  });

  it('what the traces went through follows the band, and Delta…Gamma keep their own', () => {
    // The EOG traces lose their offset below galea.rs EOG_VIEW_HZ on the way here.
    const eogView = /const EOG_VIEW_HZ: f64 = ([\d.]+);/.exec(GALEA_RS);
    expect(eogView).not.toBeNull();
    expect(num('EOG_VIEW_TENTHS')).toBe(Math.round(Number(eogView![1]) * 10));
    const rustBands = /const BANDS: \[\(f64, f64\); 5\] = \[([\s\S]*?)\];/.exec(GALEA_RS);
    expect(rustBands).not.toBeNull();
    expect(tableNumbers('EEG_OUTPUT_BANDS')).toEqual([...rustBands![1].matchAll(/([\d.]+)/g)].map((m) => Number(m[1])));
    // Only a group with no band keeps a fixed note.
    expect([...table('GROUPS').matchAll(/\{ id: '(\w+)'[^}]*\bfilter: /g)].map((m) => m[1])).toEqual(['motion', 'extra']);
  });

  it('a band is asked for in ONE place, from a check, and ↺ asks for the group\'s own', () => {
    expect(CODE.match(/\baskBand\(/g)).toHaveLength(3); // the function, the fields' check and ↺
    expect(CODE).toContain('const own = sameBand([low, high], BAND_PRESETS[g]);');
    expect(CODE).toContain('askBand(g, own ? [0, 0] : [low, high]);');
    expect(CODE).toContain('askBand(g, [0, 0]);');
    expect(CODE).toMatch(/const ok = low !== null && high !== null && validBand\(g, \[low, high\]\);[\s\S]{0,400}if \(!ok\) return;/);
  });

  it('fields opened by "Custom band…" close once the band typed there is confirmed, so an undo in the app closes them', () => {
    // Run 6 in the desktop window (2026-12-13): the app's undo put EEG back to
    // its own band and the fields stayed open on "1–40" with no dot or ↺.
    expect(CODE).toContain('band.asked = !own;');
    expect(CODE).toMatch(/function showBand\(band, live\) \{\s*const g = band\.bandAt, chosen = [^\n]+\n(?:\s*\/\/[^\n]*\n)*\s*if \(chosen && band\.asked\) band\.asked = band\.editing = false;/);
    expect(CODE).toContain('band.bandBox.hidden = !(chosen || band.editing);');
  });
});

/**
 * Since 2026-12-13 (step 5 of the page's design) an EEG, EOG or EMG sensor
 * may take a share of other signals before any filter: rows of a source and
 * a whole percent, typed, dragged, or written as one formula line. The page
 * checks a row as Rust does before it asks, and reads the rows in force from
 * the CONFIG frame.
 */
describe('the signal page sets a compensation', () => {
  const names = strings(table('NAMES'));
  const at = (name: string) => {
    expect(names, name).toContain(name);
    return names.indexOf(name);
  };
  /** The page's own formula reader, run: the script's text from
   *  `compChannel` to `askComp`, with its numbers and its names. */
  const reader = (() => {
    const from = CODE.indexOf('function compChannel(');
    const to = CODE.indexOf('function askComp(');
    expect(from).toBeGreaterThan(-1);
    expect(to).toBeGreaterThan(from);
    const make = new Function(
      't', 'NAMES', 'EXG_COUNT', 'COMP_TARGET_MASK', 'COMP_AVG', 'COMP_MAX_PERCENT', 'COMP_MAX_ROWS',
      `${CODE.slice(from, to)}\nreturn { parseFormula, formulaText };`,
    );
    return make(
      (text: string) => text, names, num('EXG_COUNT'), GALEA_COMP_TARGET_MASK,
      num('COMP_AVG'), num('COMP_MAX_PERCENT'), num('COMP_MAX_ROWS'),
    ) as {
      parseFormula: (text: string, k: number) => { rows?: [number, number][]; error?: string };
      formulaText: (k: number, rows: [number, number][]) => string;
    };
  })();
  const F1 = at('F1'), EOG_V = at('EOG V'), C3 = at('C3'), X1 = at('X1');

  it('its numbers are the app\'s and Rust\'s, and a row is checked as Rust checks it', () => {
    expect(num('COMP_MAX_ROWS')).toBe(GALEA_COMP_MAX_ROWS);
    expect(num('COMP_MAX_ROWS')).toBe(rust('COMP_MAX_ROWS'));
    expect(num('COMP_MAX_PERCENT')).toBe(GALEA_COMP_MAX_PERCENT);
    expect(num('COMP_MAX_PERCENT')).toBe(rust('COMP_MAX_PERCENT'));
    expect(num('COMP_AVG')).toBe(GALEA_COMP_AVG);
    expect(num('COMP_AVG')).toBe(rust('COMP_AVG'));
    expect(CODE).toContain(`const COMP_TARGET_MASK = 0x${GALEA_COMP_TARGET_MASK.toString(16)};`);
    expect(CODE).toContain('return Number.isInteger(p) && p !== 0 && Math.abs(p) <= COMP_MAX_PERCENT;');
    expect(GALEA_RS).toContain('percent != 0 && (-COMP_MAX_PERCENT..=COMP_MAX_PERCENT).contains(&percent)');
    // Before it asks: the channels are ones a compensation may go to, at most
    // four rows, each source once and in range, each percent a valid one.
    expect(CODE).toContain('if (!mask || (mask & ~COMP_TARGET_MASK) !== 0 || sorted.length > COMP_MAX_ROWS) return;');
    expect(CODE).toContain('if (source > COMP_AVG || !validPercent(percent) || (i && sorted[i - 1][0] === source)) return;');
    // Every control asks through that one function.
    expect(CODE.match(/\baskComp\(/g)).toHaveLength(8);
  });

  it('the CONFIG frame\'s rows are read where Rust writes them, and an empty or bad slot is no row', () => {
    expect(CODE).toContain('const at = 40 + 3 * (k * COMP_MAX_ROWS + slot);');
    expect(CODE).toContain('const source = data.getUint8(at), percent = data.getInt16(at + 1, true);');
    expect(CODE).toContain('if (compChannel(k) && source <= COMP_AVG && source !== k && validPercent(percent)) rows.push([source, percent]);');
    // 40: the tag, the source, the six settings, three masks and five bands.
    expect(2 + GALEA_SETTING_FIELDS.length + 3 * 4 + GALEA_BAND_GROUPS.length * 4).toBe(40);
    expect(GALEA_RS).toMatch(/for \[low, high\] in config\.bands \{[^}]*\}\s*for row in config\.comp\.iter\(\)\.flatten\(\) \{\s*frame\.push\(row\.source\);\s*frame\.extend_from_slice\(&row\.percent\.to_le_bytes\(\)\);/);
  });

  it('"Same for all" gives the OTHER used sensors the rows without the EOG rows, in one request', () => {
    // Owner, 2026-12-14: how much of the eyes a sensor picks up depends on
    // where it sits, so F1's −30 % EOG V given to every EEG sensor ADDED the
    // eyes to the ones far from them. The picked sensor keeps its own rows.
    expect(CODE).toContain("allBtn.addEventListener('click', () => askComp(othersMask(), sharedRows()));");
    expect(CODE).toContain("const EYE_SOURCES = GROUPS.find((group) => group.id === 'eog').traces;");
    expect(CODE).toContain('const sharedRows = () => compOf().filter((row) => !EYE_SOURCES.includes(row[0]));');
    expect(CODE).toMatch(/function othersMask\(\) \{\s*let mask = 0;\s*for \(const row of picked\.band\.rows\) \{\s*if \(row\.trace !== picked\.trace && compChannel\(row\.trace\) && row\.use\.checked\) mask \|= 1 << row\.trace;/);
    // The EOG band's sensors are the two eye channels, as Rust numbers them.
    const eog = /\{ id: 'eog', [^\n]*traces: \[(\d+), (\d+)\] \}/.exec(CODE);
    expect(eog).not.toBeNull();
    expect(eog!.slice(1).map(Number).sort()).toEqual([at('EOG H'), EOG_V].sort());
    expect([at('EOG H'), EOG_V]).toEqual([rust('EOG_H_CHANNEL'), rust('EOG_V_CHANNEL')]);
    // With no other used sensor there is no one to give them to.
    expect(CODE).toContain('allBtn.disabled = !live || !othersMask();');
  });

  it('the grey line is the trace without compensation, drawn only on the large trace of a compensated sensor', () => {
    expect(CODE).toContain('if (this === big && beforeShown(row)) trace(sig.beforeLow, sig.beforeHigh, K.ink2, 1);');
    expect(CODE).toMatch(/function beforeShown\(row\) \{\s*return !view\.raw && !!view\.config && compChannel\(row\.trace\) && view\.comp\[row\.trace\]\.length > 0;\s*\}/);
  });

  it('the formula line reads what the rows show', () => {
    const rows = (text: string, k = F1) => reader.parseFormula(text, k).rows;
    expect(rows('F1 − 30% EOG V + 10% C3')).toEqual([[EOG_V, -30], [C3, 10]]);
    // Sorted by source, as the rows are.
    expect(rows('F1 + 10% C3 − 30% EOG V')).toEqual([[EOG_V, -30], [C3, 10]]);
    expect(rows('F1 = F1 - 0.3*EOGV')).toEqual([[EOG_V, -30]]);
    expect(rows('F1 = F1 − 0.3·EOG V')).toEqual([[EOG_V, -30]]);
    expect(rows('- 30% eog_v')).toEqual([[EOG_V, -30]]);
    expect(rows('F1 - 0,3 * EOG V')).toEqual([[EOG_V, -30]]);
    expect(rows('f1 – EEG avg')).toEqual([[GALEA_COMP_AVG, -100]]);
    expect(rows('F1 - 100% mean')).toEqual([[GALEA_COMP_AVG, -100]]);
    expect(rows('F1 - EEG vidējais')).toEqual([[GALEA_COMP_AVG, -100]]);
    expect(rows('F1 + 50% X1')).toEqual([[X1, 50]]);
    // The sensor alone (or nothing at all) is no compensation.
    expect(rows('F1')).toEqual([]);
    expect(rows('')).toEqual([]);
    // What the page writes, it reads back as the same rows.
    for (const list of [[[EOG_V, -32]], [[at('EOG H'), 7], [EOG_V, -200], [C3, 1], [GALEA_COMP_AVG, -100]], [[X1, 200]]] as [number, number][][]) {
      expect(rows(reader.formulaText(F1, list))).toEqual(list);
    }
  });

  it('a mistake in the formula is never half-read: it says what to write instead', () => {
    const error = (text: string) => reader.parseFormula(text, F1);
    for (const text of [
      'F1 - 30% F1', // itself
      'F1 - 30% EOG V - 10% EOGV', // twice
      'F1 - 32.5% EOG V', // not a whole percent
      'F1 - 0% EOG V', // nothing
      'F1 - 300% EOG V', // too much
      'F1 - 1% C3 - 1% C4 - 1% P3 - 1% P4 - 1% O1', // five rows
      'F1 - 30%', // no signal
      'F2 - 30% EOG V', // another sensor on the left
      'F2 = F2 - 30% EOG V',
      'EOG V', // a source alone, with no share
      'F1 - 30% PPG', // not an electrode channel
      'F1 - 30% EOG', // not a name
      'F1 = = F1',
      'F1 = -30% EOG V', // the sensor replaced, not compensated
      'F1 - - 30% EOG V',
    ]) {
      const read = error(text);
      expect(read.rows, text).toBeUndefined();
      expect(read.error, text).toMatch(/\S/);
    }
  });
});

describe('the signal page\'s Latvian', () => {
  const tableText = PAGE_JS.slice(lvStart, lvEnd);
  const json = /const LV = (\{[\s\S]*\});/.exec(tableText);
  const LV: Record<string, string> = json ? JSON.parse(json[1]) : {};
  /** Every string the script shows: `t('…')` now, `T('…')` through a table. */
  const used = new Set([...CODE.matchAll(/\b[tT]\(\s*'((?:\\.|[^'\\])*)'/g)].map((m) => m[1].replace(/\\'/g, "'")));
  /** Same word in both languages. */
  const shared = new Set(['OK']);

  it('is a strict JSON table: no code can hide in it', () => {
    expect(json).not.toBeNull();
    expect(Object.keys(LV).length).toBeGreaterThan(60);
    for (const [key, value] of Object.entries(LV)) {
      expect(typeof value, key).toBe('string');
      expect(value.trim(), key).not.toBe('');
    }
  });

  it('every string the page shows has an entry, and every entry is shown', () => {
    expect(used.size).toBeGreaterThan(60);
    expect([...used].filter((text) => !shared.has(text) && !(text in LV))).toEqual([]);
    expect(Object.keys(LV).filter((key) => !used.has(key))).toEqual([]);
    // A string is always a literal: the script never passes t() a variable.
    expect(CODE).not.toMatch(/\bt\(\s*[^')\s]/);
  });

  it('where the app already says a thing, the page says it the same way', () => {
    // lv.json holds several string tables; the same English may sit in more
    // than one (a socket's "Alpha", a setting's "Range"), so any of them counts.
    const tables = Object.values(lv as Record<string, unknown>).filter(
      (section): section is Record<string, unknown> => typeof section === 'object' && section !== null,
    );
    const different: string[] = [];
    let sharedWithApp = 0;
    for (const [key, value] of Object.entries(LV)) {
      const app = tables.map((section) => section[key]).filter((v): v is string => typeof v === 'string');
      if (app.length === 0) continue;
      sharedWithApp += 1;
      if (!app.includes(value)) different.push(`${key}: page "${value}", app "${app.join('" / "')}"`);
    }
    expect(different).toEqual([]);
    expect(sharedWithApp).toBeGreaterThan(25);
  });

  it('a placeholder survives translation', () => {
    for (const [key, value] of Object.entries(LV)) {
      for (const slot of key.match(/\{\w+\}/g) ?? []) expect(value, key).toContain(slot);
    }
  });
});
