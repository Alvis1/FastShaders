import { describe, it, expect, afterEach, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { holdInCharge, holdInertOutside, outsideOf } from './useInertOutside';

/**
 * A modal dialog keeps the keyboard: everything outside the dialog in charge
 * is inert. Tab walked out of every dialog until 2026-12-04 — from the consent
 * to EXPORT, from the intro into the toolbar, from New into the canvas.
 */

/** Just enough of an element for the hold: a tree, `inert`, `contains`. */
class FakeElement {
  inert = false;
  parentElement: FakeElement | null = null;
  readonly children: FakeElement[] = [];
  constructor(readonly tagName: string, readonly name: string = tagName) {}
  append(...kids: FakeElement[]): this {
    for (const k of kids) {
      k.parentElement = this;
      this.children.push(k);
    }
    return this;
  }
  remove(): void {
    const p = this.parentElement;
    if (!p) return;
    p.children.splice(p.children.indexOf(this), 1);
    this.parentElement = null;
  }
  contains(node: unknown): boolean {
    for (let x = node as FakeElement | null; x; x = x.parentElement) if (x === this) return true;
    return false;
  }
  get isConnected(): boolean {
    let x: FakeElement = this;
    while (x.parentElement) x = x.parentElement;
    return x.tagName === 'HTML';
  }
}

const listeners = new Map<string, Set<() => void>>();
const doc = { fullscreenElement: null as FakeElement | null };

/** The app's page: `#root` as the layout, holding the toolbar and the 3D view
 *  (the element it fullscreens: its controls and the stage frame), beside a
 *  script on `<body>`. The CSV and limit dialogs mount straight into the
 *  layout, beside the toolbar, as AppLayout's overlays do. */
function page() {
  vi.stubGlobal('HTMLElement', FakeElement);
  vi.stubGlobal('document', {
    get fullscreenElement() { return doc.fullscreenElement; },
    addEventListener: (type: string, fn: () => void) => { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type)!.add(fn); },
    removeEventListener: (type: string, fn: () => void) => { listeners.get(type)?.delete(fn); },
  });
  const html = new FakeElement('HTML');
  const body = new FakeElement('BODY');
  const root = new FakeElement('DIV', '#root');
  const toolbar = new FakeElement('DIV', 'toolbar');
  const view = new FakeElement('DIV', '3D view');
  const controls = new FakeElement('DIV', 'view controls');
  const stage = new FakeElement('IFRAME', 'stage');
  html.append(new FakeElement('HEAD'), body.append(root.append(toolbar, view.append(controls, stage)), new FakeElement('SCRIPT')));
  return { body, root, toolbar, view, controls, stage };
}

/** A dialog drawn into `host`: backdrop → panel → button. */
function dialog(host: FakeElement, name: string) {
  const button = new FakeElement('BUTTON', `${name} button`);
  const backdrop = new FakeElement('DIV', name).append(new FakeElement('DIV', `${name} panel`).append(button));
  host.append(backdrop);
  return { backdrop, button };
}

const asEl = (e: FakeElement) => e as unknown as HTMLElement;
const inertOf = (...els: FakeElement[]) => els.map((e) => e.inert);
const fullscreen = (el: FakeElement | null) => {
  doc.fullscreenElement = el;
  for (const fn of [...(listeners.get('fullscreenchange') ?? [])]) fn();
};

// Every hold a test takes is let go afterwards — the stack is module state
// and the suite runs with isolate: false. A release lets go once, so this is
// safe after a test that released its own. Released BEFORE the globals are
// restored: the last release detaches the fullscreen listener from the stub.
const taken: Array<() => void> = [];
const hold = (el: FakeElement) => {
  const release = holdInertOutside(asEl(el));
  taken.push(release);
  return release;
};

afterEach(() => {
  for (const release of taken.splice(0)) release();
  doc.fullscreenElement = null;
  listeners.clear();
  vi.unstubAllGlobals();
});

describe('holdInertOutside', () => {
  it('a dialog on <body>: the app and every other body child go inert, the dialog stays live; closing wakes them', () => {
    const p = page();
    const other = new FakeElement('DIV', 'another portal');
    p.body.append(other);
    const d = dialog(p.body, 'New');
    const release = hold(d.backdrop);
    expect(inertOf(p.root, other)).toEqual([true, true]);
    expect(inertOf(d.backdrop, d.button)).toEqual([false, false]);
    release();
    expect(inertOf(p.root, other)).toEqual([false, false]);
  });

  it('overlapping dialogs: the newest is in charge, the one under it is inert and wakes when it closes', () => {
    const p = page();
    const consent = dialog(p.body, 'consent');
    hold(consent.backdrop);
    const details = dialog(p.body, 'Details');
    const closeDetails = hold(details.backdrop);
    expect(inertOf(p.root, consent.backdrop, details.backdrop)).toEqual([true, true, false]);
    closeDetails();
    details.backdrop.remove();
    expect(inertOf(p.root, consent.backdrop)).toEqual([true, false]);
  });

  it('the dialog under the newest may close first: the newest stays in charge and the app stays inert', () => {
    const p = page();
    const under = dialog(p.body, 'finish');
    const closeUnder = hold(under.backdrop);
    const top = dialog(p.body, 'questionnaire');
    const closeTop = hold(top.backdrop);
    closeUnder();
    under.backdrop.remove();
    expect(inertOf(p.root, top.backdrop)).toEqual([true, false]);
    closeTop();
    expect(p.root.inert).toBe(false);
  });

  it('two dialogs mounted in one commit: the second (drawn on top) is in charge, never both inert', () => {
    const p = page();
    const a = dialog(p.body, 'A');
    const b = dialog(p.body, 'B');
    hold(a.backdrop);
    hold(b.backdrop);
    expect(inertOf(a.backdrop, b.backdrop, p.root)).toEqual([true, false, true]);
  });

  it('a dialog inside the fullscreened 3D view: the view\'s controls and the rest of the app go inert, its ancestors stay live', () => {
    const p = page();
    doc.fullscreenElement = p.view;
    const d = dialog(p.view, 'model drop');
    hold(d.backdrop);
    expect(inertOf(p.controls, p.stage, p.toolbar)).toEqual([true, true, true]);
    expect(inertOf(p.view, p.root, d.backdrop)).toEqual([false, false, false]);
  });

  it('a dialog outside the fullscreen element cannot be seen, so it holds nothing until fullscreen ends', () => {
    const p = page();
    doc.fullscreenElement = p.view;
    const csv = dialog(p.root, 'CSV');
    hold(csv.backdrop);
    expect(inertOf(p.view, p.controls, p.toolbar)).toEqual([false, false, false]);
    fullscreen(null);
    expect(inertOf(p.view, p.toolbar, csv.backdrop)).toEqual([true, true, false]);
  });

  it('a later dialog that cannot be seen is kept from Tab while the visible one is in charge', () => {
    const p = page();
    doc.fullscreenElement = p.view;
    const drop = dialog(p.view, 'model drop');
    hold(drop.backdrop);
    // Raised under the fullscreened view, into the layout: not outside the
    // model drop's dialog when that opened, so only the stack keeps it inert.
    const limit = dialog(p.root, 'limit');
    hold(limit.backdrop);
    expect(inertOf(limit.backdrop, drop.backdrop, p.toolbar)).toEqual([true, false, true]);
  });

  it('an element added after the dialog opened (a list it put on <body>) stays live, also after a dialog above it closes', () => {
    const p = page();
    const palettes = dialog(p.body, 'Palettes');
    hold(palettes.backdrop);
    const list = new FakeElement('DIV', 'its list');
    p.body.append(list);
    const above = dialog(p.body, 'above');
    const closeAbove = hold(above.backdrop);
    expect(list.inert).toBe(true);
    closeAbove();
    above.backdrop.remove();
    expect(inertOf(list, palettes.backdrop, p.root)).toEqual([false, false, true]);
  });

  it('an element already inert is its owner\'s: never taken, never woken', () => {
    const p = page();
    p.toolbar.inert = true;
    const release = hold(dialog(p.root, 'CSV').backdrop);
    release();
    expect(p.toolbar.inert).toBe(true);
  });

  it('a release lets go ONCE: a second call cannot wake the app under another dialog', () => {
    const p = page();
    const a = hold(dialog(p.body, 'A').backdrop);
    hold(dialog(p.body, 'B').backdrop);
    a();
    a();
    expect(p.root.inert).toBe(true);
  });

  it('follows fullscreen only while something is held', () => {
    const p = page();
    const release = hold(dialog(p.body, 'A').backdrop);
    expect(listeners.get('fullscreenchange')?.size).toBe(1);
    expect(listeners.get('webkitfullscreenchange')?.size).toBe(1);
    release();
    expect(listeners.get('fullscreenchange')?.size).toBe(0);
    expect(listeners.get('webkitfullscreenchange')?.size).toBe(0);
  });
});

describe('outsideOf and holdInCharge', () => {
  it('outside is every sibling along the path up to <body>\'s children, never an ancestor', () => {
    const p = page();
    const d = dialog(p.view, 'in the view');
    const names = outsideOf(asEl(d.backdrop)).map((e) => (e as unknown as FakeElement).name);
    expect(names).toEqual(['view controls', 'stage', 'toolbar', 'SCRIPT']);
  });

  it('the newest visible hold is in charge', () => {
    const p = page();
    const inView = { el: asEl(dialog(p.view, 'v').backdrop) };
    const inApp = { el: asEl(dialog(p.root, 'o').backdrop) };
    expect(holdInCharge([inView, inApp], null)).toBe(inApp);
    expect(holdInCharge([inView, inApp], asEl(p.view))).toBe(inView);
    expect(holdInCharge([inApp], asEl(p.view))).toBeUndefined();
  });
});

const SRC = join(__dirname, '..', '..');

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? sources(join(dir, e.name))
      : /\.tsx?$/.test(e.name) && !e.name.endsWith('.test.ts')
        ? [join(dir, e.name)]
        : [],
  );
}

describe('every modal dialog holds', () => {
  const files = sources(SRC).map((f) => ({ path: relative(SRC, f), text: readFileSync(f, 'utf8') }));
  /** `ref={inertOutside}` right before the backdrop's class — the hook's ref, or useStudyDialog's. */
  const HELD = /<div\s+ref=\{inertOutside\}\s+className="[^"]*backdrop/g;

  it('each file that draws an aria-modal dialog takes the hold and puts it on its backdrop', () => {
    // The JSX attribute, not the canvas's `[aria-modal="true"]` selector strings.
    const modal = files.filter((f) => /\saria-modal=("true"|\{)/.test(f.text));
    expect(modal.length).toBeGreaterThan(20);
    for (const f of modal) {
      expect(f.text, f.path).toMatch(/const inertOutside = (useInertOutside\(\)|useStudyDialog\()/);
      expect(f.text.match(HELD)?.length ?? 0, f.path).toBeGreaterThan(0);
    }
  });

  it('every dialog backdrop in the app carries it — the overview\'s two modals too; the intro stage\'s copies are pictures', () => {
    let backdrops = 0;
    for (const f of files) {
      const all = (f.text.match(/className="[^"]*backdrop[^"]*"/g) ?? []).filter((c) => !c.includes('fs-intro__backdrop'));
      backdrops += all.length;
      expect(f.text.match(HELD)?.length ?? 0, f.path).toBe(all.length);
    }
    expect(backdrops).toBeGreaterThan(25);
    for (const p of ['components/Graphs/GraphModal.tsx', 'components/Graphs/DesignerModal.tsx']) {
      expect(files.find((f) => f.path === p)!.text, p).toMatch(HELD);
    }
  });

  it('useStudyDialog hands its dialogs the hook\'s ref', () => {
    const helper = files.find((f) => f.path === 'eval/studyDialog.ts')!.text;
    expect(helper).toMatch(/const inertOutside = useInertOutside\(\);[\s\S]*return inertOutside;\s*\}\s*$/);
  });

  it('nothing else writes #root\'s inert: one stack decides', () => {
    expect(files.filter((f) => /\broot\.inert\s*=/.test(f.text)).map((f) => f.path)).toEqual([]);
  });
});
