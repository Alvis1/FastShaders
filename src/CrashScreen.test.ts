import { readFileSync } from 'node:fs';
import { isValidElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CrashScreen, storedGraphFile } from './CrashScreen';
import { DOCUMENT_ID_KEY, setCurrentDocumentId } from './backup/documentIdentity';
import { extractProjectState } from './engine/fastShadersProject';
import lv from './i18n/lv.json';
import { flushPendingGraphSave, setGraphPersistence, useAppStore } from './store/useAppStore';
import { HISTORY_IDLE, makeNode, stubLocalStorage } from './test-utils';

const ID = '0b8f6c1e-2d3a-4f5b-8c7d-9e0f1a2b3c4d';
/** A file just opened over it, not stored yet. */
const OPENED = '7c1d2e3f-4a5b-4c6d-8e7f-0a1b2c3d4e5f';

/** The app crashed over a stored shader with this document id: what is stored now. */
function crashOver(id: string, onCanvas = id): Record<string, string> {
  const stored = stubLocalStorage({ 'fs:graph': 'the last good one', [DOCUMENT_ID_KEY]: id });
  setCurrentDocumentId(onCanvas); // the crash forgets it again
  new CrashScreen({ children: null }).componentDidCatch();
  return stored;
}

afterEach(() => {
  setGraphPersistence(true);
  useAppStore.setState({ nodes: [], edges: [], language: 'en', ...HISTORY_IDLE });
  flushPendingGraphSave();
  vi.unstubAllGlobals();
});

describe('a crash', () => {
  it('stops the autosave, so the graph that crashed never replaces the stored one', () => {
    const edit = () => {
      useAppStore.setState({ nodes: [makeNode('a', 'add')] });
      flushPendingGraphSave();
    };
    const stored = crashOver(ID);
    edit();
    expect(stored['fs:graph']).toBe('the last good one');
    setGraphPersistence(true); // the same edit does reach storage while the save is on
    edit();
    expect(stored['fs:graph']).toContain('"add"');
  });

  it('while a file replaces the stored shader makes the next boot a new document, so Recent offers that shader', () => {
    expect(crashOver(ID, OPENED)).toEqual({ 'fs:graph': 'the last good one' });
  });

  it("of any other kind keeps the id, or each one would take another of Recent's four places", () => {
    expect(crashOver(ID)[DOCUMENT_ID_KEY]).toBe(ID);
  });

  it("keeps a study session's id, which is what keeps it out of Recent", () => {
    expect(crashOver(`study-${ID}`, `study-${OPENED}`)[DOCUMENT_ID_KEY]).toBe(`study-${ID}`);
  });
});

describe('the words on it', () => {
  it('are in the language of the app, every one of them', () => {
    const texts = (drawn: ReactNode): string[] => {
      if (typeof drawn === 'string') return [drawn.trim()];
      if (Array.isArray(drawn)) return drawn.flatMap(texts);
      return isValidElement<{ children?: ReactNode }>(drawn) ? texts(drawn.props.children) : [];
    };
    const screen = (language: 'en' | 'lv') => {
      useAppStore.setState({ language });
      const crashed = new CrashScreen({ children: null });
      crashed.state = { failed: true, saved: false };
      return texts(crashed.render());
    };
    const english = screen('en');
    expect(english.length, 'three sentences, the title and three buttons').toBeGreaterThanOrEqual(7);
    const latvian: Record<string, string> = lv.ui;
    expect(screen('lv')).toEqual(english.map((text) => latvian[text] ?? `no Latvian for: ${text}`));
  });
});

describe('Start empty', () => {
  it('is a new document, or its first edit would write over the copy Recent has of the saved shader', () => {
    const stored = stubLocalStorage({ 'fs:graph': 'the broken one', 'fs:shaderName': 'Mine', [DOCUMENT_ID_KEY]: ID });
    const reload = vi.fn();
    vi.stubGlobal('window', { location: { reload } });
    new CrashScreen({ children: null })['startEmpty']();
    expect(Object.keys(stored)).toEqual(['fs:graph']);
    expect(JSON.parse(stored['fs:graph']).nodes).toHaveLength(1);
    expect(reload).toHaveBeenCalledOnce();
  });
});

describe("a study's clean slate", () => {
  it("is stored at once: a crash stops the save, and the previous user's shader would come back", () => {
    const gate = readFileSync(new URL('./eval/EvalGate.tsx', import.meta.url), 'utf8');
    const slate = gate.slice(gate.indexOf('function cleanSlateForStudy'), gate.indexOf('export function EvalGate'));
    expect(slate.trimEnd()).toMatch(/flushPendingGraphSave\(\);\n}$/);
  });
});

describe('the file the crash screen saves', () => {
  it('opens again', () => {
    const node = makeNode('a', 'add', { a: 'ends a comment */' });
    const { name, text } = storedGraphFile(JSON.stringify({ nodes: [node], edges: [] }), 'Mine');
    expect(name).toMatch(/\.js$/);
    const project = extractProjectState(text)?.project;
    expect(project?.shaderName).toBe('Mine');
    expect(project?.graph.nodes).toEqual([node]);
  });

  it('is the stored text itself when that is no graph', () => {
    expect(storedGraphFile('{"nodes":[', 'Mine').text).toBe('{"nodes":[');
  });
});
