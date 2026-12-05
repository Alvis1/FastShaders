import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { useAppStore, cancelPendingGraphSave } from '@/store/useAppStore';
import {
  beforeDocumentReplaced,
  setDocumentReplaceHook,
  type DocumentReplaceReason,
} from './documentReplace';
import {
  commitGlbImport,
  importShaderGlb,
  importShaderText,
  importShaderZip,
  preloadShaderImport,
  restoreBackupDocument,
  startSplatGraph,
} from '@/engine/projectImport';
import { embedProjectState, extractProjectState, type FastShadersProject } from '@/engine/fastShadersProject';
import { createPreviewMesh, type PreviewMesh } from './previewMesh';
import { buildZip } from './zipWriter';
import { HISTORY_IDLE, makeEdge, makeFastShadersGlb, makeNode } from '@/test-utils';

/**
 * Every path that replaces the document on the canvas backs the outgoing one
 * up FIRST (src/backup/shaderBackups.ts): the hook must run while the store
 * still holds the old graph and the old model, exactly once per replacement.
 */

interface Call {
  reason: DocumentReplaceReason;
  nodeIds: string[];
  mesh: PreviewMesh | null;
}

let calls: Call[] = [];
let later = 0;

function installSpy(): void {
  setDocumentReplaceHook({
    beforeReplace(reason) {
      const s = useAppStore.getState();
      calls.push({ reason, nodeIds: s.nodes.map((n) => n.id), mesh: s.previewMesh });
    },
    graphArrivesLater() {
      later++;
    },
  });
}

const tick = () => new Promise<void>((r) => queueMicrotask(r));

function glbMesh(name: string): PreviewMesh {
  const b = new Uint8Array(32);
  b.set([0x67, 0x6c, 0x54, 0x46], 0);
  const r = createPreviewMesh(name, b);
  if (!('mesh' in r)) throw new Error('fixture');
  return r.mesh;
}

function project(nodeId: string): FastShadersProject {
  return {
    version: 1,
    shaderName: 'Arriving',
    graph: { nodes: [makeNode(nodeId, 'output'), makeNode(`${nodeId}-sin`, 'sin')], edges: [] },
    preview: {},
    ui: {},
  };
}

const OLD = ['old-a', 'old-b'];

beforeEach(async () => {
  await tick(); // a previous test's replacement window closes
  calls = [];
  later = 0;
  installSpy();
  useAppStore.setState({
    nodes: [makeNode('old-a', 'mul'), makeNode('old-b', 'sin')],
    edges: [makeEdge('old-a', 'out', 'old-b', 'x')],
    drawings: [],
    shaderPalettes: [],
    previewMesh: null,
    tutorial: null,
    past: [],
    future: [],
    ...HISTORY_IDLE,
  });
});

afterEach(() => {
  setDocumentReplaceHook(null);
});

afterAll(() => {
  cancelPendingGraphSave();
  useAppStore.setState({
    nodes: [], edges: [], drawings: [], shaderPalettes: [], past: [], future: [],
    previewMesh: null, previewMeshInventory: null, tutorial: null,
  });
});

describe('beforeDocumentReplaced', () => {
  it('counts ONE replacement per task: a nested call in the same run is ignored', async () => {
    beforeDocumentReplaced('import');
    beforeDocumentReplaced('restore');
    expect(calls.map((c) => c.reason)).toEqual(['import']);
    await tick();
    beforeDocumentReplaced('new');
    expect(calls.map((c) => c.reason)).toEqual(['import', 'new']);
  });

  it('a throwing hook never breaks the replacement', () => {
    setDocumentReplaceHook({
      beforeReplace() { throw new Error('boom'); },
      graphArrivesLater() {},
    });
    const warn = console.warn;
    console.warn = () => {};
    try {
      expect(() => useAppStore.getState().newGraph()).not.toThrow();
    } finally {
      console.warn = warn;
    }
    expect(useAppStore.getState().nodes).toHaveLength(1);
  });
});

describe('every replacement backs the outgoing document up first', () => {
  it('NEW', () => {
    const mesh = glbMesh('kept.glb');
    useAppStore.setState({ previewMesh: mesh });
    useAppStore.getState().newGraph();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ reason: 'new', nodeIds: OLD });
    // Captured BEFORE newGraph removed the model.
    expect(calls[0].mesh).toBe(mesh);
    expect(useAppStore.getState().previewMesh).toBeNull();
  });

  it('Open / Import of a project block', () => {
    const mesh = glbMesh('kept.glb');
    useAppStore.setState({ previewMesh: mesh });
    importShaderText(embedProjectState('', project('in')));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ reason: 'import', nodeIds: OLD, mesh });
    expect(useAppStore.getState().nodes.map((n) => n.id)).toContain('in');
  });

  it('a bare script: the outgoing document now, and its graph announced as arriving later', async () => {
    // The converter loaded first, so nothing of this import lands after the test.
    await preloadShaderImport();
    await tick();
    importShaderText('export default function () { return {}; }');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ reason: 'import', nodeIds: OLD });
    expect(later).toBe(1);
  });

  it('Mesh with Materials, before the model is swapped', () => {
    commitGlbImport(project('glb'), glbMesh('model.glb'));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ reason: 'model-materials', nodeIds: OLD, mesh: null });
  });

  it("a splat's Clear graph", () => {
    startSplatGraph();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ reason: 'splat', nodeIds: OLD });
  });

  it('a lesson taking over a graph with work on it (after Start)', () => {
    useAppStore.getState().startTutorial('lesson-x');
    expect(calls).toHaveLength(0); // only asked so far
    useAppStore.getState().confirmTutorial();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ reason: 'lesson', nodeIds: OLD });
  });

  it('a lesson taking over a blank canvas', () => {
    useAppStore.setState({ nodes: [makeNode('only', 'output')], edges: [] });
    useAppStore.getState().startTutorial('lesson-x');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ reason: 'lesson', nodeIds: ['only'] });
  });

  it("a backup's restore: once, the model set AFTER the graph", () => {
    const text = embedProjectState('', project('back'));
    const parsed = extractProjectState(text);
    if (!parsed) throw new Error('fixture');
    const old = glbMesh('old.glb');
    const restored = glbMesh('restored.glb');
    useAppStore.setState({ previewMesh: old });
    restoreBackupDocument(text, parsed, restored);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ reason: 'restore', nodeIds: OLD, mesh: old });
    expect(useAppStore.getState().previewMesh).toBe(restored);
    expect(useAppStore.getState().nodes.map((n) => n.id)).toContain('back');
    // One undo entry, as after any Open.
    expect(useAppStore.getState().past).toHaveLength(1);
  });
});

describe('the zip import and the GLB restore swap the model as the import\'s first write', () => {
  const GLB_BYTES = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0, 12, 0, 0, 0]);
  const zip = (script: string) =>
    new File(
      [buildZip([
        { name: 'shader.js', data: new TextEncoder().encode(script) },
        { name: 'models/arriving.glb', data: GLB_BYTES },
      ]) as BlobPart],
      'export.zip',
      { type: 'application/zip' },
    );
  const glbFile = () => makeFastShadersGlb({ project: embedProjectState('', project('glb')).trim() });

  /**
   * Make the block's READ phase throw — the image-limit preference is the one
   * store value it reads before it writes (applyProjectToStore), a stand-in
   * for any sanitizer refusing an adversarial block. `reads` proves the throw
   * came from there, not from earlier.
   */
  async function withFailingRead(run: () => Promise<unknown>): Promise<{ error: unknown; reads: number }> {
    const real = useAppStore.getState;
    let reads = 0;
    const spy = vi.spyOn(useAppStore, 'getState').mockImplementation(
      () =>
        new Proxy(real(), {
          get(target, key, receiver) {
            if (key === 'ignoreImageLimits') {
              reads++;
              throw new Error('read failed');
            }
            return Reflect.get(target, key, receiver);
          },
        }),
    );
    try {
      await run();
      return { error: null, reads };
    } catch (error) {
      return { error, reads };
    } finally {
      spy.mockRestore();
    }
  }

  it('the zip: backed up with its OWN model, then the archive\'s model shown', async () => {
    const old = glbMesh('old.glb');
    useAppStore.setState({ previewMesh: old });
    await expect(importShaderZip(zip(embedProjectState('', project('zip'))))).resolves.toBe('project');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ reason: 'import', nodeIds: OLD, mesh: old });
    expect(useAppStore.getState().previewMesh?.name).toBe('arriving.glb');
    expect(useAppStore.getState().nodes.map((n) => n.id)).toContain('zip');
  });

  it('the zip: a block that throws while it is read changes nothing — model, canvas, backups', async () => {
    const old = glbMesh('old.glb');
    useAppStore.setState({ previewMesh: old });
    const { error, reads } = await withFailingRead(() => importShaderZip(zip(embedProjectState('', project('zip')))));
    expect((error as Error | null)?.message).toBe('read failed');
    expect(reads).toBe(1);
    expect(calls).toHaveLength(0);
    expect(useAppStore.getState().previewMesh).toBe(old);
    expect(useAppStore.getState().nodes.map((n) => n.id)).toEqual(OLD);
    expect(useAppStore.getState().past).toHaveLength(0);
  });

  it('the GLB restore: backed up with its OWN model, then the restored model shown', async () => {
    const old = glbMesh('old.glb');
    useAppStore.setState({ previewMesh: old });
    const r = await importShaderGlb('model.glb', glbFile());
    expect(r).toMatchObject({ ok: true, imported: 'project' });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ reason: 'import', nodeIds: OLD, mesh: old });
    const shown = useAppStore.getState().previewMesh;
    expect(shown).not.toBe(old);
    expect(shown?.name).toBe('model.glb');
    expect(useAppStore.getState().nodes.map((n) => n.id)).toContain('glb');
  });

  it('the GLB restore: a block that throws while it is read changes nothing — model, canvas, backups', async () => {
    const old = glbMesh('old.glb');
    useAppStore.setState({ previewMesh: old });
    const { error, reads } = await withFailingRead(() => importShaderGlb('model.glb', glbFile()));
    expect((error as Error | null)?.message).toBe('read failed');
    expect(reads).toBe(1);
    expect(calls).toHaveLength(0);
    expect(useAppStore.getState().previewMesh).toBe(old);
    expect(useAppStore.getState().nodes.map((n) => n.id)).toEqual(OLD);
    expect(useAppStore.getState().past).toHaveLength(0);
  });
});
