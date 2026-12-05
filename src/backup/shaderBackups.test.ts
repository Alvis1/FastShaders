import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import {
  useAppStore,
  cancelPendingGraphSave,
  flushPendingGraphSave,
  setGraphPersistence,
} from '@/store/useAppStore';
import {
  startShaderBackups,
  stopShaderBackups,
  backupWritesSettled,
  listShaderBackups,
  restoreShaderBackup,
  clearShaderBackups,
} from './shaderBackups';
import { currentDocumentId, DOCUMENT_ID_KEY } from './documentIdentity';
import { BACKUP_MAX_RECORDS, RING_KEY, docKey } from './backupRing';
import { importShaderText } from '@/engine/projectImport';
import { embedProjectState, type FastShadersProject } from '@/engine/fastShadersProject';
import { createPreviewMesh, type PreviewMesh } from '@/utils/previewMesh';
import { HISTORY_IDLE, makeNode, makeRealPng, stubLocalStorage, stubWebLocks } from '@/test-utils';

/* ── a small in-memory IndexedDB: one store, transactions that roll back ── */

interface FakeIdb {
  /** The backups database's one store (every other database gets its own map). */
  data: Map<unknown, unknown>;
  puts: number;
  /** The next N readwrite transactions fail their first put with QuotaExceededError. */
  quotaTx: number;
}

function installFakeIdb(): FakeIdb {
  const fake: FakeIdb = { data: new Map(), puts: 0, quotaTx: 0 };
  // The model cache (`fastshaders`) writes too — NEW clears the model — so
  // each database keeps its own data, and only the backups' writes are counted.
  const makeTx = (dbName: string, data: Map<unknown, unknown>, mode: string) => {
    const backups = dbName === 'fastshaders-backups';
    const before = new Map(data);
    const failQuota = backups && mode === 'readwrite' && fake.quotaTx > 0;
    if (failQuota) fake.quotaTx--;
    let pending = 0;
    let done = false;
    const tx: Record<string, unknown> & {
      oncomplete?: () => void;
      onerror?: (ev: unknown) => void;
      onabort?: () => void;
      error: unknown;
    } = { error: null };
    const rollback = () => {
      data.clear();
      before.forEach((v, k) => data.set(k, v));
    };
    const settle = () =>
      setTimeout(() => {
        if (!done && pending === 0) {
          done = true;
          tx.oncomplete?.();
        }
      }, 0);
    const request = (run: () => unknown) => {
      const req: { result?: unknown; error?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
      pending++;
      setTimeout(() => {
        if (done) return;
        try {
          req.result = run();
        } catch (e) {
          done = true;
          rollback();
          req.error = e;
          tx.error = e;
          tx.onerror?.({ target: req });
          return;
        }
        try {
          req.onsuccess?.();
        } catch {
          done = true;
          rollback();
          tx.onabort?.();
          return;
        }
        pending--;
        settle();
      }, 0);
      return req;
    };
    const store = {
      get: (k: unknown) => request(() => structuredClone(data.get(k))),
      getAllKeys: () => request(() => [...data.keys()]),
      put: (v: unknown, k: unknown) =>
        request(() => {
          if (failQuota) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
          if (backups) fake.puts++;
          data.set(k, structuredClone(v));
        }),
      delete: (k: unknown) => request(() => { data.delete(k); }),
      clear: () => request(() => { data.clear(); }),
    };
    tx.objectStore = () => store;
    settle();
    return tx;
  };
  const others = new Map<string, Map<unknown, unknown>>();
  vi.stubGlobal('indexedDB', {
    open(name: string) {
      let data = fake.data;
      if (name !== 'fastshaders-backups') {
        if (!others.has(name)) others.set(name, new Map());
        data = others.get(name)!;
      }
      const db = {
        objectStoreNames: { contains: () => true },
        createObjectStore() {},
        transaction: (_store: string, mode: string) => makeTx(name, data, mode),
        close() {},
      };
      const req: { result?: unknown; onsuccess?: () => void; onupgradeneeded?: () => void } = {};
      setTimeout(() => {
        req.result = db;
        req.onsuccess?.();
      }, 0);
      return req;
    },
  });
  return fake;
}

/* ── helpers ─────────────────────────────────────────────────────────── */

const tick = () => new Promise<void>((r) => queueMicrotask(r));

function glbMesh(name: string, fill = 0): PreviewMesh {
  const b = new Uint8Array(64).fill(fill);
  b.set([0x67, 0x6c, 0x54, 0x46], 0);
  const r = createPreviewMesh(name, b);
  if (!('mesh' in r)) throw new Error('fixture');
  return r.mesh;
}

/** Work on the canvas: a new graph plus the undo entry an edit records. */
function work(name: string, ids: string[]): void {
  useAppStore.getState().pushHistory();
  useAppStore.setState({
    shaderName: name,
    nodes: ids.map((id, i) => (i === 0 ? makeNode(id, 'output') : makeNode(id, 'sin'))),
    edges: [],
  });
}

function block(name: string, nodeId: string): string {
  const project: FastShadersProject = {
    version: 1,
    shaderName: name,
    graph: { nodes: [makeNode(nodeId, 'output'), makeNode(`${nodeId}-2`, 'sin')], edges: [] },
    preview: {},
    ui: {},
  };
  return embedProjectState('', project);
}

let fake: FakeIdb;
let ls: Record<string, string>;

beforeEach(async () => {
  await tick();
  ls = stubLocalStorage();
  fake = installFakeIdb();
  setGraphPersistence(true);
  useAppStore.setState({
    shaderName: 'Boot shader',
    nodes: [makeNode('boot-a', 'output'), makeNode('boot-b', 'sin')],
    edges: [],
    drawings: [],
    shaderPalettes: [],
    previewMesh: null,
    tutorial: null,
    past: [],
    future: [],
    ...HISTORY_IDLE,
  });
});

afterEach(async () => {
  // Restore first (stubGlobalRestore.test.ts), then let queued writes finish.
  stopShaderBackups();
  cancelPendingGraphSave();
  vi.unstubAllGlobals();
  await backupWritesSettled().catch(() => {});
});

afterAll(() => {
  useAppStore.setState({
    nodes: [], edges: [], drawings: [], shaderPalettes: [], past: [], future: [],
    previewMesh: null, previewMeshInventory: null, tutorial: null, shaderName: 'My Shader',
  });
});

/* ── the tests ───────────────────────────────────────────────────────── */

describe('shader backups', () => {
  it('NEW keeps the shader the last session left (a restored graph counts as work)', async () => {
    startShaderBackups({ restoredGraph: true });
    const bootId = currentDocumentId();
    useAppStore.getState().newGraph();
    const list = await listShaderBackups();
    expect(list.entries).toHaveLength(1);
    expect(list.entries[0]).toMatchObject({ docId: bootId, name: 'Boot shader', nodeCount: 2, mesh: null });
    expect(list.currentId).not.toBe(bootId);
  });

  it('the untouched demo graph is never kept, an edited one is', async () => {
    startShaderBackups({ restoredGraph: false });
    useAppStore.getState().newGraph();
    expect((await listShaderBackups()).entries).toHaveLength(0);
    work('Edited', ['e1', 'e2', 'e3']);
    useAppStore.getState().newGraph();
    const list = await listShaderBackups();
    expect(list.entries.map((e) => e.name)).toEqual(['Edited']);
  });

  it("an opened file's own undo entry is not work: opened and closed untouched, it is not kept", async () => {
    startShaderBackups({ restoredGraph: false });
    importShaderText(block('Opened', 'op'));
    await tick();
    useAppStore.getState().newGraph();
    expect((await listShaderBackups()).entries).toHaveLength(0);
    importShaderText(block('Opened again', 'op2'));
    await tick();
    useAppStore.getState().pushHistory(); // an edit
    useAppStore.getState().newGraph();
    expect((await listShaderBackups()).entries.map((e) => e.name)).toEqual(['Opened again']);
  });

  it('keeps the shader on the canvas plus the three before it, newest first', async () => {
    startShaderBackups({ restoredGraph: false });
    for (let i = 1; i <= 6; i++) {
      work(`S${i}`, [`n${i}a`, `n${i}b`]);
      useAppStore.getState().newGraph();
      await backupWritesSettled();
    }
    work('Current', ['cur-a', 'cur-b']);
    const list = await listShaderBackups();
    expect(list.entries).toHaveLength(BACKUP_MAX_RECORDS);
    expect(list.entries.map((e) => e.name)).toEqual(['Current', 'S6', 'S5', 'S4']);
    expect(list.entries[0].docId).toBe(list.currentId);
    // Evicted documents leave nothing behind.
    const docKeys = [...fake.data.keys()].filter((k) => String(k).startsWith('doc:'));
    expect(docKeys).toHaveLength(BACKUP_MAX_RECORDS);
  });

  it('an unchanged shader is not written again', async () => {
    startShaderBackups({ restoredGraph: true });
    work('Worked', ['w1', 'w2']);
    await listShaderBackups();
    const puts = fake.puts;
    expect(puts).toBeGreaterThan(0);
    useAppStore.setState({ nodes: [...useAppStore.getState().nodes] }); // same content
    await listShaderBackups();
    expect(fake.puts).toBe(puts);
  });

  it('keeps the model once, and a restore brings graph, name and model back', async () => {
    startShaderBackups({ restoredGraph: false });
    const mesh = glbMesh('teapot.glb', 7);
    useAppStore.setState({ previewMesh: mesh });
    work('With model', ['m-a', 'm-b', 'm-c']);
    useAppStore.getState().newGraph();
    const [kept] = (await listShaderBackups()).entries;
    expect(kept.mesh?.name).toBe('teapot.glb');
    expect(kept.mesh?.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(useAppStore.getState().previewMesh).toBeNull();

    expect(await restoreShaderBackup(kept.docId)).toBe('restored');
    const s = useAppStore.getState();
    expect(s.shaderName).toBe('With model');
    expect(s.nodes.map((n) => n.id)).toEqual(['m-a', 'm-b', 'm-c']);
    expect(s.previewMesh?.name).toBe('teapot.glb');
    expect(Array.from(s.previewMesh!.bytes)).toEqual(Array.from(mesh.bytes));
    // The restored shader carries on under a NEW id: the record stays a restore point.
    expect(currentDocumentId()).not.toBe(kept.docId);
  });

  it('restore, then Cmd+Z: the restored backup is not overwritten', async () => {
    startShaderBackups({ restoredGraph: false });
    work('Kept', ['k1', 'k2']);
    useAppStore.getState().newGraph();
    const [kept] = (await listShaderBackups()).entries;
    work('Working', ['w1', 'w2', 'w3']);
    expect(await restoreShaderBackup(kept.docId)).toBe('restored');
    useAppStore.getState().undo(); // the previous graph is back on the canvas
    useAppStore.setState({ isUndoRedo: false });
    const list = await listShaderBackups();
    const record = list.entries.find((e) => e.docId === kept.docId);
    expect(record).toMatchObject({ name: 'Kept', nodeCount: 2 });
    expect(list.currentId).not.toBe(kept.docId);
  });

  it('one shader never takes two slots: identical content keeps the newer record only', async () => {
    startShaderBackups({ restoredGraph: false });
    work('Older', ['o1', 'o2']);
    useAppStore.getState().newGraph();
    await backupWritesSettled(); // the replacement settles before the next edit
    work('Same', ['s1', 's2']);
    useAppStore.getState().newGraph();
    await backupWritesSettled();
    work('Same', ['s1', 's2']); // the same shader again, under another document
    useAppStore.getState().newGraph();
    const names = (await listShaderBackups()).entries.map((e) => e.name);
    expect(names).toEqual(['Same', 'Older']);
  });

  it('pictures stored once in the backup come back on every Image node', async () => {
    startShaderBackups({ restoredGraph: false });
    const png = `data:image/png;base64,${Buffer.from(makeRealPng(4, 4, [255, 0, 0, 255])).toString('base64')}`;
    useAppStore.getState().pushHistory();
    useAppStore.setState({
      shaderName: 'Pictures',
      nodes: [
        makeNode('out', 'output'),
        makeNode('img1', 'imageNode', { imageB64: png }),
        makeNode('img2', 'imageNode', { imageB64: png }),
      ],
      edges: [],
    });
    useAppStore.getState().newGraph();
    const [kept] = (await listShaderBackups()).entries;
    const stored = fake.data.get(docKey(kept.docId)) as { text: string };
    // Stored ONCE: the second node carries a reference, not the payload.
    expect(stored.text.split(png.slice(0, 120)).length - 1).toBe(1);
    expect(await restoreShaderBackup(kept.docId)).toBe('restored');
    const byId = new Map(useAppStore.getState().nodes.map((n) => [n.id, n]));
    for (const id of ['img1', 'img2']) {
      expect((byId.get(id)!.data as unknown as { values: { imageB64: string } }).values.imageB64).toBe(png);
    }
  });

  it('a restore keeps the shader it replaces first', async () => {
    startShaderBackups({ restoredGraph: false });
    work('First', ['f1', 'f2']);
    useAppStore.getState().newGraph();
    const [first] = (await listShaderBackups()).entries;
    work('Second', ['s1', 's2']);
    expect(await restoreShaderBackup(first.docId)).toBe('restored');
    const names = (await listShaderBackups()).entries.map((e) => e.name).sort();
    expect(names).toEqual(['First', 'Second']);
  });

  it('a record that cannot be read is refused and the canvas is left alone', async () => {
    startShaderBackups({ restoredGraph: true });
    useAppStore.getState().newGraph();
    const [kept] = (await listShaderBackups()).entries;
    fake.data.set(docKey(kept.docId), { v: 1, text: 'not a project block' });
    work('Canvas', ['c1', 'c2']);
    const before = useAppStore.getState().nodes;
    const id = currentDocumentId();
    expect(await restoreShaderBackup(kept.docId)).toBe('unreadable');
    expect(useAppStore.getState().nodes).toBe(before);
    expect(currentDocumentId()).toBe(id);
  });

  it('a restore that fails as it is opened keeps the document on the canvas, its id and its lock', async () => {
    const locks = stubWebLocks();
    startShaderBackups({ restoredGraph: true });
    await locks.settle(); // the boot document's lock granted before NEW moves on
    useAppStore.getState().newGraph();
    const [kept] = (await listShaderBackups()).entries;
    work('Canvas', ['c1', 'c2']);
    await locks.settle();
    const id = currentDocumentId();
    expect(locks.held()).toEqual([`fs:doc:${id}`]);
    const before = useAppStore.getState().nodes;
    // The import throws while it reads the block: the image-limit preference is
    // the one store value its read phase consults (applyProjectToStore).
    const real = useAppStore.getState;
    const read = vi.spyOn(useAppStore, 'getState').mockImplementation(
      () =>
        new Proxy(real(), {
          get(target, key, receiver) {
            if (key === 'ignoreImageLimits') throw new Error('read failed');
            return Reflect.get(target, key, receiver);
          },
        }),
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let outcome: string;
    try {
      outcome = await restoreShaderBackup(kept.docId);
    } finally {
      read.mockRestore();
      warn.mockRestore();
    }
    expect(outcome).toBe('unreadable');
    expect(useAppStore.getState().nodes).toBe(before);
    expect(currentDocumentId()).toBe(id);
    // Once every lock step has run: the same id (a refused claim would have
    // minted another), its lock still this tab's, and the restore's lock let go.
    await locks.settle();
    expect(currentDocumentId()).toBe(id);
    expect(locks.held()).toEqual([`fs:doc:${id}`]);
  });

  it('a damaged ring reads as empty instead of failing', async () => {
    startShaderBackups({ restoredGraph: false });
    fake.data.set(RING_KEY, { v: 1, entries: [{ docId: '../../etc', name: { toString: 1 } }] });
    const list = await listShaderBackups();
    expect(list.entries).toEqual([]);
    expect(list.available).toBe(true);
  });

  it('storage full: retries once with one record fewer', async () => {
    startShaderBackups({ restoredGraph: false });
    for (let i = 1; i <= 4; i++) {
      work(`Q${i}`, [`q${i}a`, `q${i}b`]);
      useAppStore.getState().newGraph();
      await backupWritesSettled();
    }
    expect((await listShaderBackups()).entries).toHaveLength(4);
    fake.quotaTx = 1;
    work('Q5', ['q5a', 'q5b']);
    useAppStore.getState().newGraph();
    const list = await listShaderBackups();
    expect(list.entries.map((e) => e.name)).toEqual(['Q5', 'Q4', 'Q3']);
  });

  it("a study shader left on this machine is never kept, and the study's clean slate empties the ring", async () => {
    ls[DOCUMENT_ID_KEY] = 'study-0f8a1c2e-2222';
    startShaderBackups({ restoredGraph: true });
    expect(currentDocumentId()).toBe('study-0f8a1c2e-2222');
    work('Participant', ['p1', 'p2']);
    useAppStore.getState().newGraph();
    expect((await listShaderBackups()).entries).toHaveLength(0);

    work('Mine', ['x1', 'x2']);
    useAppStore.getState().newGraph();
    expect((await listShaderBackups()).entries).toHaveLength(1);
    await clearShaderBackups();
    expect((await listShaderBackups()).entries).toHaveLength(0);
  });

  it('the document id is written by the same step that writes fs:graph', async () => {
    startShaderBackups({ restoredGraph: true });
    useAppStore.getState().newGraph();
    expect(ls[DOCUMENT_ID_KEY]).toBeUndefined();
    flushPendingGraphSave();
    expect(ls['fs:graph']).toBeDefined();
    expect(ls[DOCUMENT_ID_KEY]).toBe(currentDocumentId());
  });

  it('without IndexedDB the list says so and nothing throws', async () => {
    vi.stubGlobal('indexedDB', undefined);
    startShaderBackups({ restoredGraph: true });
    useAppStore.getState().newGraph();
    const list = await listShaderBackups();
    expect(list).toMatchObject({ entries: [], available: false });
  });
});
