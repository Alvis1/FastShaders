/**
 * The desktop app's update walk (utils/appUpdate.ts), against a fake of the
 * four Rust commands (src-tauri/src/update.rs) and timers the test turns. The
 * real exchange needs a signed release and an installed app; what can break
 * here is the ORDER (the shader saved before the install, never after), the
 * reading of what Rust says (adversarial), and the words in both languages.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import lv from '@/i18n/lv.json';
import {
  AppUpdate,
  cleanFound,
  cleanPercent,
  cleanVersion,
  isNetworkFailure,
  updateFailure,
  updateLabel,
  updateNote,
  updateRowWords,
  updateTip,
  type UpdateBridge,
  type UpdateSaver,
  type UpdateState,
  type UpdateTimers,
} from './appUpdate';

function manualTimers() {
  const live = new Map<number, () => void>();
  let next = 1;
  const timers: UpdateTimers = {
    setInterval(fn) {
      live.set(next, fn);
      return next++;
    },
    clearInterval(id) {
      live.delete(id as number);
    },
  };
  return { timers, tick: () => [...live.values()].forEach((fn) => fn()), running: () => live.size };
}

const settle = () => new Promise<void>((r) => setTimeout(r, 0));
const never = <T>() => new Promise<T>(() => {});

function harness(over: Partial<UpdateBridge> = {}, saver: Partial<UpdateSaver> = {}) {
  const calls: string[] = [];
  const bridge: UpdateBridge = {
    check: async () => (calls.push('check'), { version: '0.3.70', current: '0.3.69', by_hand: null }),
    download: async () => void calls.push('download'),
    progress: async () => (calls.push('progress'), { got: 50, of: 200 }),
    install: () => (calls.push('install'), never()),
    ...over,
  };
  const save: UpdateSaver = {
    canKeep: () => true,
    save: async () => void calls.push('save'),
    ...saver,
  };
  const t = manualTimers();
  const u = new AppUpdate(bridge, save, t.timers);
  return { u, calls, ...t };
}

describe('reading what Rust says', () => {
  it('a version is digits and dots first, at most 32 characters', () => {
    expect(cleanVersion('0.3.70')).toBe('0.3.70');
    expect(cleanVersion('1.2.3-beta.1')).toBe('1.2.3-beta.1');
    for (const bad of ['v0.3.70', '0.3', '', '0.3.70<script>', `1.2.3${'a'.repeat(40)}`, 3, null, {}]) {
      expect(cleanVersion(bad), String(bad)).toBeNull();
    }
  });

  it('a found version needs a clean version; an unknown by_hand code still offers no Update', () => {
    expect(cleanFound(null)).toBeNull();
    expect(cleanFound({ version: 'x' })).toBeNull();
    expect(cleanFound({ version: '0.3.70', current: '0.3.69', by_hand: null })).toEqual({
      version: '0.3.70',
      current: '0.3.69',
      byHand: null,
    });
    expect(cleanFound({ version: '0.3.70', by_hand: 'portable' })?.byHand).toBe('portable');
    expect(cleanFound({ version: '0.3.70', by_hand: '<b>new</b>' })?.byHand).toBe('no-system');
    expect(cleanFound({ version: '0.3.70', current: 'junk' })?.current).toBeNull();
  });

  it('a percent needs a known size', () => {
    expect(cleanPercent({ got: 50, of: 200 })).toBe(25);
    expect(cleanPercent({ got: 500, of: 200 })).toBe(100);
    for (const bad of [null, { got: 5, of: 0 }, { got: -1, of: 9 }, { got: NaN, of: 9 }, { got: '5', of: 9 }]) {
      expect(cleanPercent(bad)).toBeNull();
    }
  });

  it("a refusal keeps Rust's code and a short detail; the network is told apart", () => {
    const f = updateFailure('check', 'E_UPDATE error sending request for url (https://github.com/…)');
    expect(f).toMatchObject({ stage: 'check', code: 'UPDATE' });
    expect(isNetworkFailure(f)).toBe(true);
    const sig = updateFailure('download', 'E_UPDATE signature verification failed');
    expect(isNetworkFailure(sig)).toBe(false);
    expect(updateFailure('install', new Error('x'.repeat(500))).detail).toHaveLength(200);
    expect(updateFailure('download', 'E_BUSY the update is on its way already').code).toBe('BUSY');
  });
});

describe('the walk', () => {
  it('check: Checking… counts its dots, then a newer version is found', async () => {
    let answer!: (v: unknown) => void;
    const { u, tick, running } = harness({ check: () => new Promise((r) => (answer = r)) });
    const done = u.check();
    expect(u.state).toBe('checking');
    expect(u.busy).toBe(true);
    const dots = [u.dots];
    tick();
    dots.push(u.dots);
    tick();
    dots.push(u.dots);
    tick();
    dots.push(u.dots);
    expect(dots).toEqual([1, 2, 3, 1]);
    answer({ version: '0.3.70', current: '0.3.69', by_hand: null });
    expect(await done).toBe('found');
    expect(u.found?.version).toBe('0.3.70');
    expect(running()).toBe(0);
  });

  it('a press while checking asks nothing more', async () => {
    let n = 0;
    const { u } = harness({ check: () => (n++, never()) });
    void u.check();
    expect(await u.check()).toBe('checking');
    expect(n).toBe(1);
  });

  it('the newest already, a copy that cannot exchange itself, and no answer', async () => {
    const a = harness({ check: async () => null });
    expect(await a.u.check()).toBe('none');
    const b = harness({ check: async () => ({ version: '0.3.70', by_hand: 'translocated' }) });
    expect(await b.u.check()).toBe('byHand');
    const c = harness({ check: () => Promise.reject('E_UPDATE error sending request') });
    expect(await c.u.check()).toBe('failed');
    expect(c.u.failure).toMatchObject({ stage: 'check', code: 'UPDATE' });
  });

  it('opening the popover again offers the check again after an answer, but keeps a found version', async () => {
    const a = harness({ check: async () => null });
    await a.u.check();
    a.u.viewed();
    expect(a.u.state).toBe('idle');
    const b = harness();
    await b.u.check();
    b.u.viewed();
    expect(b.u.state).toBe('found');
  });

  it('install: download, then the shader saved, then the install — in that order, the progress polled', async () => {
    let finish!: () => void;
    const { u, calls, tick } = harness({
      download: () => (calls.push('download'), new Promise<void>((r) => (finish = r))),
    });
    await u.check();
    const done = u.install();
    expect(u.state).toBe('downloading');
    expect(updateLabel(u, 'en')).toBe('Updating…');
    tick();
    await settle();
    expect(u.percent).toBe(25);
    expect(updateLabel(u, 'en')).toBe('Updating 25 %');
    finish();
    await settle();
    expect(u.state).toBe('installing');
    expect(calls.filter((c) => c !== 'progress')).toEqual(['check', 'download', 'save', 'install']);
    void done; // the install never answers: the app restarts
  });

  it('nothing installs before a found version', async () => {
    const { u, calls } = harness();
    expect(await u.install()).toBe(false);
    expect(calls).toEqual([]);
  });

  it('a failed download or save stops before the install', async () => {
    const a = harness({ download: () => Promise.reject('E_UPDATE signature verification failed') });
    await a.u.check();
    expect(await a.u.install()).toBe(false);
    expect(a.u.failure?.stage).toBe('download');
    expect(a.calls).not.toContain('install');

    const b = harness({}, { save: () => Promise.reject(new Error('disk full')) });
    await b.u.check();
    expect(await b.u.install()).toBe(false);
    expect(b.u.failure).toMatchObject({ stage: 'save', detail: 'disk full' });
    expect(b.calls).not.toContain('install');
  });

  it('a refused install says so, and the app stays as it was', async () => {
    const { u } = harness({ install: () => Promise.reject('E_UPDATE failed to move the new app into place') });
    await u.check();
    expect(await u.install()).toBe(false);
    expect(u.state).toBe('failed');
    expect(u.failure?.stage).toBe('install');
  });

  it('with the autosave paused it asks first; "Update anyway" goes on even if the save fails', async () => {
    const { u, calls } = harness({}, { canKeep: () => false, save: () => Promise.reject(new Error('paused')) });
    await u.check();
    expect(await u.install()).toBe(false);
    expect(u.state).toBe('unsaved');
    expect(calls).toEqual(['check']);
    void u.install(true);
    await settle();
    expect(u.state).toBe('installing');
    expect(calls.filter((c) => c !== 'progress')).toEqual(['check', 'download', 'install']);
  });
});

describe('the words', () => {
  const ui = (lv as { ui: Record<string, string> }).ui;

  function every(): Array<Pick<AppUpdate, 'state' | 'found' | 'failure' | 'dots' | 'percent'>> {
    const found = { version: '0.3.70', current: '0.3.69', byHand: null };
    const out: Array<Pick<AppUpdate, 'state' | 'found' | 'failure' | 'dots' | 'percent'>> = [];
    const states: UpdateState[] = ['idle', 'checking', 'none', 'found', 'unsaved', 'downloading', 'installing'];
    for (const state of states) out.push({ state, found, failure: null, dots: 2, percent: null });
    out.push({ state: 'downloading', found, failure: null, dots: 1, percent: 42 });
    for (const byHand of ['translocated', 'not-installed', 'portable', 'no-system'] as const) {
      out.push({ state: 'byHand', found: { ...found, byHand }, failure: null, dots: 1, percent: null });
    }
    for (const failure of [
      updateFailure('check', 'E_UPDATE error sending request'),
      updateFailure('check', 'E_UPDATE could not parse the release JSON'),
      updateFailure('download', 'E_UPDATE signature verification failed'),
      updateFailure('download', 'E_BUSY the update is on its way already'),
      updateFailure('save', new Error('disk full')),
      updateFailure('install', 'E_NONE nothing was downloaded'),
      updateFailure('install', 'E_FORBIDDEN'),
      updateFailure('install', ''),
    ]) {
      out.push({ state: 'failed', found, failure, dots: 1, percent: null });
    }
    return out;
  }

  it('every label, note and tooltip has its Latvian (nothing falls back to English)', () => {
    for (const u of every()) {
      const pairs: Array<[string | null, string | null]> = [
        [updateLabel(u, 'en'), updateLabel(u, 'lv')],
        [updateNote(u, 'en'), updateNote(u, 'lv')],
        [updateTip(u, 'en'), updateTip(u, 'lv')],
      ];
      for (const [en, lvText] of pairs) {
        if (en === null) continue;
        expect(lvText, `${u.state}: ${en}`).not.toBe(en);
      }
    }
  });

  it('every English key the module passes to t() is in lv.json', () => {
    const src = readFileSync(fileURLToPath(new URL('./appUpdate.ts', import.meta.url)), 'utf8');
    const keys = [...src.matchAll(/\bt\(\s*'([^']+)'/g)].map((m) => m[1]);
    const table = /const BY_HAND_WORDS[^=]*= \{([\s\S]*?)\n\};/.exec(src)![1];
    const leads = /const lead = \{([\s\S]*?)\}\[f\.stage\]/.exec(src)![1];
    for (const block of [table, leads]) for (const m of block.matchAll(/: '([^']+)'/g)) keys.push(m[1]);
    expect(keys.length).toBeGreaterThan(25);
    for (const k of keys) expect(ui[k], k).toBeTruthy();
  });

  it('the row says this version at rest and the newer one once known', () => {
    expect(updateRowWords({ state: 'idle', found: null }, '0.3.69', 'en')).toBe('v0.3.69');
    const found = { version: '0.3.70', current: '0.3.69', byHand: null };
    expect(updateRowWords({ state: 'found', found }, '0.3.69', 'en')).toBe('v0.3.70 is out');
    expect(updateRowWords({ state: 'found', found }, '0.3.69', 'lv')).toBe('Pieejama v0.3.70');
    expect(updateRowWords({ state: 'downloading', found }, '0.3.69', 'en')).toBe('v0.3.70');
  });

  it('a network failure names the next step, never the raw socket error', () => {
    const u = { state: 'failed' as const, found: null, failure: updateFailure('check', 'E_UPDATE error sending request: dns error') };
    expect(updateNote(u, 'en')).toBe('No answer from GitHub. Check the connection and try again.');
  });
});
