/**
 * Protocol 4 (embed/embedPanes.ts, embed/EmbedBridge.tsx): what an embedded
 * FastShaders shows beside its canvas, as the host asks — the TSL code pane
 * and the optional libraries (Textures, SDF, Presets 2), which the full app
 * switches from a toolbar the embed does not have.
 *
 *   - the leaf's rules: the stored split read as adversarial, the drag's
 *     bounds, a host's settings read field by field (only booleans, only the
 *     listed libraries, never a prototype key), a listener told only of a
 *     change;
 *   - the bridge MOUNTED (react-dom on a stand-in container, the technique of
 *     embedBridgeMounted.test.ts): a settings message applied at once and
 *     answered with what is shown, the store's own switches and keys written,
 *     junk answered and applied nowhere, another origin ignored, and nothing
 *     posted unasked.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useAppStore } from '@/store/useAppStore';
import { OPTIONAL_CATEGORIES, OPTIONAL_CATEGORY_KEYS } from '@/registry/optionalCategories';
import { stubLocalStorage } from '@/test-utils';
import { EmbedBridge } from './EmbedBridge';
import {
  EMBED_CODE_SPLIT_DEFAULT,
  clampEmbedCodeSplit,
  embedCodeShown,
  embedCodeSplit,
  embedGraphHidden,
  embedLayout,
  hostSettings,
  setEmbedCodeShown,
  setEmbedLayout,
  subscribeEmbedPanes,
  type EmbedLayout,
} from './embedPanes';

const read = (rel: string): string => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const IDS = OPTIONAL_CATEGORIES as readonly string[];

describe('the leaf', () => {
  it('imports nothing', () => {
    expect(read('./embedPanes.ts')).not.toMatch(/^\s*import\s/m);
  });

  it('reads the stored split as adversarial: a number from 0.2 to 0.85, else the default', () => {
    expect(embedCodeSplit(null)).toBe(EMBED_CODE_SPLIT_DEFAULT);
    expect(embedCodeSplit('')).toBe(EMBED_CODE_SPLIT_DEFAULT);
    expect(embedCodeSplit('0.5')).toBe(0.5);
    expect(embedCodeSplit('0.2')).toBe(0.2);
    expect(embedCodeSplit('0.85')).toBe(0.85);
    for (const junk of ['0.1', '0.9', '1', 'NaN', 'Infinity', 'abc', '{}', '0x1']) expect(embedCodeSplit(junk), junk).toBe(EMBED_CODE_SPLIT_DEFAULT);
  });

  it('bounds a drag so each side keeps its least px, and a span too narrow for both keeps the canvas', () => {
    expect(clampEmbedCodeSplit(0.5, 1200)).toBe(0.5);
    expect(clampEmbedCodeSplit(0.99, 1200)).toBe(0.75); // 300 px of code at 1200
    expect(clampEmbedCodeSplit(0.01, 1200)).toBe(0.2);
    expect(clampEmbedCodeSplit(0.01, 600)).toBe(0.4); // 240 px of canvas at 600
    expect(clampEmbedCodeSplit(0.6, 400)).toBe(0.6); // too narrow for both: the canvas's least
    expect(clampEmbedCodeSplit(Number.NaN, 1200)).toBe(EMBED_CODE_SPLIT_DEFAULT);
    expect(clampEmbedCodeSplit(0.99, 0)).toBe(0.85);
  });

  it('takes a host\'s settings field by field: booleans only, only the listed libraries, no prototype keys', () => {
    expect(hostSettings(null, IDS)).toEqual({ libraries: {} });
    expect(hostSettings('code', IDS)).toEqual({ libraries: {} });
    expect(hostSettings({ code: true }, IDS)).toEqual({ code: true, libraries: {} });
    expect(hostSettings({ code: 1, libraries: [true] }, IDS)).toEqual({ libraries: {} });
    expect(hostSettings({ libraries: { presets2: true, texture: 'yes', sdf: false, nodes: true } }, IDS)).toEqual({ libraries: { presets2: true, sdf: false } });
    const hostile = JSON.parse('{"libraries": {"__proto__": {"presets2": true}, "constructor": true}}');
    expect(hostSettings(hostile, IDS)).toEqual({ libraries: {} });
    // inherited keys are not the message's own
    expect(hostSettings({ libraries: Object.create({ texture: true }) }, IDS)).toEqual({ libraries: {} });
  });

  it('takes a layout only as one of the three, beside protocol 4\'s code', () => {
    expect(hostSettings({ layout: 'code' }, IDS)).toEqual({ layout: 'code', libraries: {} });
    expect(hostSettings({ layout: 'both', code: false }, IDS)).toEqual({ layout: 'both', code: false, libraries: {} });
    for (const junk of ['Code', 'all', '', 1, true, null, {}, ['code'], 'toString', '__proto__']) {
      expect(hostSettings({ layout: junk }, IDS), String(junk)).toEqual({ libraries: {} });
    }
  });

  it('has three layouts, the canvas alone until asked, and protocol 4\'s switch is both or graph', () => {
    expect(embedLayout()).toBe('graph');
    expect(embedCodeShown()).toBe(false);
    try {
      setEmbedLayout('code');
      expect(embedLayout()).toBe('code');
      expect(embedCodeShown()).toBe(true);
      setEmbedLayout('nonsense' as EmbedLayout);
      expect(embedLayout()).toBe('code'); // junk is no layout
      setEmbedCodeShown(true);
      expect(embedLayout()).toBe('both');
      setEmbedCodeShown(false);
      expect(embedLayout()).toBe('graph');
    } finally {
      setEmbedLayout('graph');
    }
  });

  it('calls the graph hidden under the code alone, never in the other layouts', () => {
    try {
      expect(embedGraphHidden()).toBe(false);
      setEmbedLayout('both');
      expect(embedGraphHidden()).toBe(false);
      setEmbedLayout('code');
      expect(embedGraphHidden()).toBe(true);
    } finally {
      setEmbedLayout('graph');
    }
  });

  it('a graph hidden under the code takes no key: the accelerators, the bare canvas keys and the keyboard walk ask first', () => {
    // Under the code alone the focus sits on a button or the page, where A selected every node
    // and X / Delete removed them, unseen (found 2026-12-16).
    const editor = read('../components/NodeEditor/NodeEditor.tsx');
    const nav = read('../components/NodeEditor/useKeyboardNav.ts');
    expect(editor).toContain("import { embedGraphHidden, subscribeEmbedPanes } from '@/embed/embedPanes';");
    expect(nav).toContain("import { embedGraphHidden } from '@/embed/embedPanes';");
    // the part of a handler before the first key it acts on
    const head = (src: string, start: string, end: string): string => {
      const from = src.indexOf(start);
      expect(from, start).toBeGreaterThan(-1);
      const to = src.indexOf(end, from);
      expect(to, end).toBeGreaterThan(from);
      return src.slice(from, to);
    };
    const GUARD = 'if (embedGraphHidden()) return;';
    expect(head(editor, 'const handler = (e: KeyboardEvent) => {', "if (e.key === 'Escape'")).toContain(GUARD);
    expect(head(editor, 'const onKey = (e: KeyboardEvent) => {\n      if (isTypingTarget(e.target)) return;', 'const constType')).toContain(GUARD);
    expect(head(nav, 'const onKeyDown = (e: KeyboardEvent) => {', 'const active = document.activeElement')).toContain(GUARD);
    expect(read('../utils/frameTicker.ts')).toMatch(/const graphHidden = embedGraphHidden\(\);[\s\S]*if \(graphHidden \|\| \(s\.el !== null && offscreen\.has\(s\.el\)\)\) s\.hidden\?\.\(t\);/);
  });

  it('the import note, all a file dropped on the code pane is told, is drawn on the page while the graph is hidden', () => {
    // Under the code alone the note stood in the hidden canvas: a drop's Add parked its nodes in
    // the graph and nothing on screen said so (found 2026-12-16).
    const editor = read('../components/NodeEditor/NodeEditor.tsx');
    expect(editor).toContain('const graphHidden = useSyncExternalStore(subscribeEmbedPanes, embedGraphHidden, () => false);');
    expect(editor).toMatch(/function portalIf\(out: boolean, el: ReactElement\) \{\s*return out \? createPortal\(el, document\.body\) : el;/);
    expect(editor).toContain("{importNote && portalIf(graphHidden,\n          <div className={`node-editor__import-note${graphHidden ? ' node-editor__import-note--over-code' : ''}`} role=\"status\">");
    expect(read('../components/NodeEditor/NodeEditor.css')).toMatch(/\.node-editor__import-note--over-code \{[^}]*position: fixed;[^}]*z-index: var\(--z-menu\);/);
  });

  it('tells its listeners of a change only', () => {
    const heard = vi.fn();
    const off = subscribeEmbedPanes(heard);
    try {
      setEmbedCodeShown(false);
      expect(heard).not.toHaveBeenCalled();
      setEmbedCodeShown(true);
      setEmbedCodeShown(true);
      expect(embedCodeShown()).toBe(true);
      expect(heard).toHaveBeenCalledTimes(1);
    } finally {
      setEmbedCodeShown(false);
      off();
    }
    expect(heard).toHaveBeenCalledTimes(2);
    setEmbedCodeShown(true);
    expect(heard).toHaveBeenCalledTimes(2); // unsubscribed
    setEmbedCodeShown(false);
  });
});

const ORIGIN = 'http://host.test';

interface Posted {
  type: string;
  [key: string]: unknown;
}

describe('the bridge', () => {
  let posts: Posted[] = [];
  let root: Root | null = null;
  let stored: Record<string, string> = {};
  let before: ReturnType<typeof useAppStore.getState>['optionalCategories'];

  const send = (data: unknown, origin = ORIGIN) => {
    window.dispatchEvent(Object.assign(new Event('message'), { data, origin, source: window.parent }));
  };
  const answers = () => posts.filter((m) => m.type === 'superwxr:settings');
  const turns = async (n = 10) => {
    for (let i = 0; i < n; i++) await new Promise<void>((r) => setImmediate(r));
  };

  beforeEach(async () => {
    posts = [];
    before = useAppStore.getState().optionalCategories;
    useAppStore.setState({ optionalCategories: { texture: false, sdf: false, presets2: false } });
    setEmbedCodeShown(false);
    // the bridge's trailing broadcast is a timer, never fired here: these tests are about settings alone
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false);
    stored = stubLocalStorage();
    vi.stubGlobal(
      'window',
      Object.assign(new EventTarget(), {
        parent: { postMessage: (m: Posted, origin: string) => { if (origin === ORIGIN) posts.push(m); } },
        location: { origin: ORIGIN, href: `${ORIGIN}/?embed=1`, search: '?embed=1' },
        HTMLIFrameElement: class {},
      }),
    );
    root = createRoot({
      nodeType: 1,
      tagName: 'DIV',
      namespaceURI: null,
      addEventListener() {},
      removeEventListener() {},
      ownerDocument: { addEventListener() {}, removeEventListener() {} },
    } as unknown as Element);
    root.render(createElement(EmbedBridge));
    await turns();
  });

  afterEach(async () => {
    root?.unmount();
    root = null;
    await turns(3);
    vi.unstubAllGlobals();
    vi.useRealTimers();
    setEmbedCodeShown(false);
    useAppStore.setState({ optionalCategories: before });
  });

  it('says protocol 5 and posts no settings unasked', () => {
    expect(posts[0]).toEqual({ type: 'superwxr:ready', protocol: 5 });
    expect(answers()).toEqual([]);
  });

  it('shows the code pane and switches libraries at once, writing the store\'s own keys, and answers', () => {
    send({ type: 'superwxr:settings', code: true, libraries: { presets2: true, texture: true } });
    expect(embedCodeShown()).toBe(true);
    expect(useAppStore.getState().optionalCategories).toEqual({ texture: true, sdf: false, presets2: true });
    expect(stored[OPTIONAL_CATEGORY_KEYS.presets2]).toBe('1');
    expect(stored[OPTIONAL_CATEGORY_KEYS.texture]).toBe('1');
    expect(stored[OPTIONAL_CATEGORY_KEYS.sdf]).toBeUndefined(); // never written: it did not change
    expect(answers()).toEqual([{ type: 'superwxr:settings', code: true, layout: 'both', libraries: { texture: true, sdf: false, presets2: true } }]);

    send({ type: 'superwxr:settings', code: false, libraries: { texture: false } });
    expect(embedCodeShown()).toBe(false);
    expect(useAppStore.getState().optionalCategories.texture).toBe(false);
    expect(stored[OPTIONAL_CATEGORY_KEYS.texture]).not.toBe('1');
    expect(answers()[answers().length - 1]).toEqual({ type: 'superwxr:settings', code: false, layout: 'graph', libraries: { texture: false, sdf: false, presets2: true } });
  });

  it('takes a layout (protocol 5), which wins over code beside it, and answers with both words', () => {
    send({ type: 'superwxr:settings', layout: 'code' });
    expect(embedLayout()).toBe('code');
    expect(answers()[answers().length - 1]).toEqual({ type: 'superwxr:settings', code: true, layout: 'code', libraries: { texture: false, sdf: false, presets2: false } });
    send({ type: 'superwxr:settings', layout: 'graph', code: true });
    expect(embedLayout()).toBe('graph');
    send({ type: 'superwxr:settings', layout: 'both' });
    expect(embedLayout()).toBe('both');
    send({ type: 'superwxr:settings', layout: 'sideways' }); // junk: unchanged, answered
    expect(embedLayout()).toBe('both');
    expect(answers()[answers().length - 1]).toMatchObject({ code: true, layout: 'both' });
  });

  it('an empty or junk settings message changes nothing and is answered with what is shown', () => {
    send({ type: 'superwxr:settings' });
    send({ type: 'superwxr:settings', code: 'yes', libraries: { presets2: 1, other: true } });
    send({ type: 'superwxr:settings', libraries: JSON.parse('{"__proto__": {"texture": true}}') });
    expect(embedCodeShown()).toBe(false);
    expect(useAppStore.getState().optionalCategories).toEqual({ texture: false, sdf: false, presets2: false });
    expect(Object.keys(stored)).toEqual([]);
    expect(answers()).toHaveLength(3);
    for (const a of answers()) expect(a).toEqual({ type: 'superwxr:settings', code: false, layout: 'graph', libraries: { texture: false, sdf: false, presets2: false } });
  });

  it('a message from another origin is ignored', () => {
    send({ type: 'superwxr:settings', code: true, libraries: { presets2: true } }, 'http://elsewhere.test');
    expect(embedCodeShown()).toBe(false);
    expect(useAppStore.getState().optionalCategories.presets2).toBe(false);
    expect(answers()).toEqual([]);
  });
});
