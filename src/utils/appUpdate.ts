/**
 * The desktop app updates itself: the update row at the top of the
 * FastShaders popover (components/Layout/UpdateRow.tsx) walks this ONE
 * object's states. Rust does the work with Tauri's updater
 * (src-tauri/src/update.rs): it asks the newest GitHub release's latest.json,
 * takes a package only with the release key's signature for the version
 * announced, exchanges the app where it stands and starts it again — nothing
 * to install by hand, and macOS does not ask to allow the app again.
 *
 * The page names nothing: no address, no version, no file. It presses, reads
 * what Rust says as adversarial (`cleanFound`, `cleanPercent`), and saves the
 * shader before the app goes (on Windows the install ends the app at once).
 *
 *   idle ─ check() → checking ─→ none     (this is the newest)       ─ viewed() → idle
 *                             ├→ failed   (no answer, or a refusal)   ─ viewed() → idle
 *                             ├→ byHand   (newer one out; this copy cannot exchange itself)
 *                             └→ found ─ install() → downloading → installing → the app starts again
 *                                      └→ unsaved (autosave is off) ─ install(true) → downloading …
 *
 * `viewed()` is the popover opening: Up to date and a failure answer ONE
 * press, so the next look offers the check again; a version that was found
 * stays found. Nothing is asked of the network before a press.
 *
 * Store-free (the row hands it the saver), so it runs under node; its words
 * are built per language at render by the functions at the end.
 */
import { invokeDesktop, errorText } from './tauriBridge';
import {
  UPDATE_BY_HAND_CODES,
  UPDATE_CHECK,
  UPDATE_DOWNLOAD,
  UPDATE_INSTALL,
  UPDATE_PROGRESS,
  parseDesktopError,
} from './desktopIpc';
import { fillTemplate } from './fillTemplate';
import { t, type Language } from '@/i18n';

export type ByHandCode = (typeof UPDATE_BY_HAND_CODES)[number];

export type UpdateState =
  | 'idle'
  | 'checking'
  | 'none'
  | 'failed'
  | 'byHand'
  | 'found'
  | 'unsaved'
  | 'downloading'
  | 'installing';

export interface UpdateFound {
  version: string;
  current: string | null;
  byHand: ByHandCode | null;
}

export type UpdateStage = 'check' | 'download' | 'save' | 'install';

export interface UpdateFailure {
  stage: UpdateStage;
  /** Rust's `E_` code without the prefix, or null for an unstructured error. */
  code: string | null;
  /** Rust's or the system's own words, at most 200 characters. */
  detail: string;
}

/** The four Rust commands; `tauriUpdateBridge` is the app's, a test's own in the unit tests. */
export interface UpdateBridge {
  check(): Promise<unknown>;
  download(): Promise<unknown>;
  progress(): Promise<unknown>;
  install(): Promise<unknown>;
}

export function tauriUpdateBridge(): UpdateBridge {
  return {
    check: () => invokeDesktop<unknown>(UPDATE_CHECK),
    download: () => invokeDesktop<unknown>(UPDATE_DOWNLOAD),
    progress: () => invokeDesktop<unknown>(UPDATE_PROGRESS),
    install: () => invokeDesktop<unknown>(UPDATE_INSTALL),
  };
}

/** What keeps the shader across the restart (UpdateRow.tsx: the autosave). */
export interface UpdateSaver {
  /** False when the autosave cannot write this session, so a restart would lose the work since. */
  canKeep(): boolean;
  /** Write the pending autosave now; rejects when it could not. */
  save(): Promise<void>;
}

export interface UpdateTimers {
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(id: unknown): void;
}

const VERSION_RE = /^\d+\.\d+\.\d+[0-9A-Za-z.+-]*$/;

/** A version as Rust said it: digits and dots first, at most 32 characters, else null. */
export function cleanVersion(v: unknown): string | null {
  return typeof v === 'string' && v.length <= 32 && VERSION_RE.test(v) ? v : null;
}

/** What a check found, read as adversarial, or null when nothing newer is out. */
export function cleanFound(said: unknown): UpdateFound | null {
  if (!said || typeof said !== 'object') return null;
  const o = said as Record<string, unknown>;
  const version = cleanVersion(o.version);
  if (!version) return null;
  const why = o.by_hand;
  const byHand =
    why === null || why === undefined
      ? null
      : ((UPDATE_BY_HAND_CODES as readonly unknown[]).includes(why) ? (why as ByHandCode) : 'no-system');
  return { version, current: cleanVersion(o.current), byHand };
}

/** How far the download is, 0 to 100, or null while the server has not said the package's size. */
export function cleanPercent(said: unknown): number | null {
  if (!said || typeof said !== 'object') return null;
  const { got, of } = said as Record<string, unknown>;
  if (typeof got !== 'number' || typeof of !== 'number') return null;
  if (!Number.isFinite(got) || !Number.isFinite(of) || of <= 0 || got < 0) return null;
  return Math.min(100, Math.floor((got / of) * 100));
}

/** Rust's refusal (or a thrown error) as a failure of `stage`. */
export function updateFailure(stage: UpdateStage, err: unknown): UpdateFailure {
  const parsed = parseDesktopError(err);
  const raw = parsed ? (parsed.detail ?? '') : errorText(err);
  return { stage, code: parsed?.code ?? null, detail: raw.replace(/\s+/g, ' ').trim().slice(0, 200) };
}

/** True when the failure is the network's: nothing to fix but the connection. */
export function isNetworkFailure(f: UpdateFailure): boolean {
  return (
    (f.stage === 'check' || f.stage === 'download') &&
    f.code === 'UPDATE' &&
    /error sending request|dns|connect|timed? ?out|network|unreachable|tcp/i.test(f.detail)
  );
}

const DOTS_MS = 400;
const POLL_MS = 300;

export class AppUpdate {
  state: UpdateState = 'idle';
  found: UpdateFound | null = null;
  failure: UpdateFailure | null = null;
  /** Of "Checking…": 1 to 3. */
  dots = 3;
  percent: number | null = null;
  /** Bumped on every change, for `useSyncExternalStore`. */
  revision = 0;

  private listeners = new Set<() => void>();
  private timer: unknown = null;

  constructor(
    private readonly bridge: UpdateBridge,
    private readonly saver: UpdateSaver,
    private readonly timers: UpdateTimers = globalThis,
  ) {}

  get busy(): boolean {
    return this.state === 'checking' || this.state === 'downloading' || this.state === 'installing';
  }

  /** Subscribe to changes; answers the unsubscribe. */
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  private say(): void {
    this.revision++;
    for (const fn of [...this.listeners]) {
      try {
        fn();
      } catch (err) {
        console.error('[FastShaders] update', err);
      }
    }
  }

  private stopTimer(): void {
    if (this.timer !== null) this.timers.clearInterval(this.timer);
    this.timer = null;
  }

  private set(state: UpdateState, more: Partial<Pick<AppUpdate, 'found' | 'failure' | 'dots' | 'percent'>> = {}): void {
    this.stopTimer();
    Object.assign(this, more);
    this.state = state;
    this.say();
  }

  private fail(stage: UpdateStage, err: unknown): false {
    this.set('failed', { failure: updateFailure(stage, err) });
    return false;
  }

  /** The popover is looked at again: an answer already given makes room for the next check. */
  viewed(): void {
    if (this.state === 'none' || this.state === 'failed') this.set('idle', { failure: null });
  }

  /** Ask GitHub. Resolves the state it ended in; never rejects. */
  async check(): Promise<UpdateState> {
    if (this.busy) return this.state;
    this.set('checking', { failure: null, dots: 1 });
    this.timer = this.timers.setInterval(() => {
      this.dots = (this.dots % 3) + 1;
      this.say();
    }, DOTS_MS);
    try {
      const found = cleanFound(await this.bridge.check());
      if (!found) this.set('none', { found: null });
      else this.set(found.byHand ? 'byHand' : 'found', { found });
    } catch (err) {
      this.fail('check', err);
    }
    return this.state;
  }

  /**
   * Download what was found, save the shader, exchange the app and start it
   * again. Resolves false when that did not happen (the state says why); when
   * it does happen the page is gone before anything resolves. `anyway`: the
   * answer to `unsaved` — go on although the autosave cannot write.
   */
  async install(anyway = false): Promise<boolean> {
    if (this.state !== 'found' && !(this.state === 'unsaved' && anyway)) return false;
    if (!anyway && !this.saver.canKeep()) {
      this.set('unsaved');
      return false;
    }
    this.set('downloading', { percent: null, failure: null });
    let looking = false;
    this.timer = this.timers.setInterval(() => {
      if (looking) return;
      looking = true;
      this.bridge.progress().then(
        (said) => {
          looking = false;
          const percent = cleanPercent(said);
          if (this.state === 'downloading' && percent !== this.percent) {
            this.percent = percent;
            this.say();
          }
        },
        () => {
          looking = false; // the download's own answer says what went wrong
        },
      );
    }, POLL_MS);
    try {
      await this.bridge.download();
    } catch (err) {
      return this.fail('download', err);
    }
    this.set('installing');
    // The shader first, as a close flushes it: on Windows the install ends the
    // app there and then, and on macOS the restart skips the close's flush.
    try {
      await this.saver.save();
    } catch (err) {
      if (!anyway) return this.fail('save', err);
    }
    try {
      await this.bridge.install(); // the app goes here: an answer is a refusal
    } catch (err) {
      return this.fail('install', err);
    }
    return this.fail('install', new Error('the app did not restart'));
  }
}

// --- Words ---------------------------------------------------------------------

/** The button's word. */
export function updateLabel(u: Pick<AppUpdate, 'state' | 'dots' | 'percent'>, lang: Language): string {
  switch (u.state) {
    case 'checking':
      return `${t('Checking', lang)}${'.'.repeat(u.dots)}`;
    case 'none':
      return t('Up to date', lang);
    case 'found':
    case 'byHand':
      return t('Update', lang);
    case 'unsaved':
      return t('Update anyway', lang);
    case 'downloading':
      return u.percent === null ? t('Updating…', lang) : `${t('Updating', lang)} ${u.percent} %`;
    case 'installing':
      return t('Restarting…', lang);
    default:
      return t('Check for updates', lang);
  }
}

/** What stands left of the button: this version at rest, the newer one once it is known. */
export function updateRowWords(u: Pick<AppUpdate, 'state' | 'found'>, version: string, lang: Language): string {
  const f = u.found;
  if (f && (u.state === 'found' || u.state === 'byHand' || u.state === 'unsaved')) {
    return fillTemplate(t('v{version} is out', lang), { version: f.version });
  }
  if (f && (u.state === 'downloading' || u.state === 'installing')) return `v${f.version}`;
  return `v${version}`;
}

const BY_HAND_WORDS: Record<ByHandCode, string> = {
  translocated: 'Move FastShaders into Applications, open it from there, then update.',
  'not-installed': 'This is a development build: it cannot update itself.',
  portable: 'The portable copy cannot update itself: download the new zip from GitHub.',
  'no-system': 'There are no updates for this system.',
};

function failureWords(f: UpdateFailure, lang: Language): string {
  if (isNetworkFailure(f)) return t('No answer from GitHub. Check the connection and try again.', lang);
  const detail =
    f.code === 'NONE'
      ? t('Check for updates again.', lang)
      : f.code === 'BUSY'
        ? t('It is downloading already.', lang)
        : f.code === 'FORBIDDEN'
          ? t('Only the main window can update FastShaders.', lang)
          : f.detail || t('no reason given', lang);
  const lead = {
    check: 'Could not check for updates: {detail}',
    download: 'The download failed: {detail}',
    save: 'Your shader could not be saved, so nothing was updated: {detail}',
    install: 'The update could not be installed: {detail}',
  }[f.stage];
  return fillTemplate(t(lead, lang), { detail });
}

/** The line under the row — the next step, or what went wrong — or null when the row says it all. */
export function updateNote(u: Pick<AppUpdate, 'state' | 'found' | 'failure'>, lang: Language): string | null {
  switch (u.state) {
    case 'found':
      return t('Update downloads it, saves your shader and restarts FastShaders.', lang);
    case 'byHand':
      return u.found?.byHand ? t(BY_HAND_WORDS[u.found.byHand], lang) : null;
    case 'unsaved':
      return t('Autosave is off in this session. Export the shader first, or the changes since it stopped are lost.', lang);
    case 'failed':
      return u.failure ? failureWords(u.failure, lang) : null;
    default:
      return null;
  }
}

/** The button's tooltip. */
export function updateTip(u: Pick<AppUpdate, 'state' | 'found'>, lang: Language): string {
  const version = u.found?.version ?? '';
  switch (u.state) {
    case 'checking':
      return t('Asking GitHub…', lang);
    case 'none':
      return t('This is the newest version. Press to check again.', lang);
    case 'found':
      return fillTemplate(t('Download v{version}, save the shader and restart', lang), { version });
    case 'byHand':
      return u.found?.byHand ? t(BY_HAND_WORDS[u.found.byHand], lang) : '';
    case 'unsaved':
      return t('Update now: the changes since autosave stopped are lost', lang);
    case 'downloading':
      return fillTemplate(t('Downloading v{version}…', lang), { version });
    case 'installing':
      return t('Saving the shader, then restarting…', lang);
    default:
      return t('Ask GitHub whether a newer FastShaders is out', lang);
  }
}
