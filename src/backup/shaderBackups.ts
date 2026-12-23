/**
 * Backups of the last shaders worked on — the CURRENT document plus the three
 * before it (owner, 2026-12-03), kept in this browser's IndexedDB
 * (`fastshaders-backups`, src/backup/backupRing.ts) and brought back from the
 * canvas's Recent button (Modals/RecentShadersModal.tsx).
 *
 * WHY: `fs:graph` is ONE slot, last writer wins, and undo lives in memory.
 * NEW or Open followed by a reload, a lesson taking over the canvas, a second
 * tab, the next person on a shared lab computer — each replaced the only copy.
 *
 * WHAT IS KEPT is the project block an export embeds (`buildProjectState`,
 * with each picture stored once) plus the model, by SHA-256, and it comes back
 * through the import path (`restoreBackupDocument`): every sanitizer an opened
 * file passes, and `createPreviewMesh` for the model.
 *
 * WHEN:
 *  - the document on the canvas is refreshed at most every 20 s while it
 *    changes, and when the tab is hidden or closed (best effort);
 *  - the OUTGOING document is snapshot synchronously by
 *    `beforeDocumentReplaced` (utils/documentReplace.ts) before any path that
 *    replaces it writes anything.
 * Only a document someone WORKED ON enters: a blank graph never does, and a
 * document counts as worked on once an undo entry (or a rename) is recorded
 * after it became current — so the demo graph, a file opened and not touched
 * (it is already a file) and a second tab's copy of the first tab's shader
 * push nothing real out of the ring. A graph restored at boot counts: it is
 * the work the last session left.
 *
 * NEVER in a study session (owner, 2026-12-03): nothing is captured, the
 * Recent button is absent, the study's documents carry a `study-` id that a
 * later normal session never backs up either, and the clean slate at Agree
 * empties the ring (eval/EvalGate.tsx), so nobody's shader is left on a lab
 * machine for the next person. Never embedded (the host holds the document):
 * App.tsx does not start this module there.
 *
 * Throw-safe like every IndexedDB cache here (utils/idbSafe.ts): a failed
 * write is a console warning, never a notice and never a broken replacement.
 * These copies live in the same browser storage as `fs:graph`, so clearing the
 * site's data, a private window closing or the browser evicting the site
 * removes them too — only Export makes a copy outside the browser.
 */

import { useAppStore } from '@/store/useAppStore';
import { buildProjectState } from '@/engine/exportShader';
import { embedProjectState, extractProjectState } from '@/engine/fastShadersProject';
import { restoreBackupDocument } from '@/engine/projectImport';
import { imagePayloadsForStorage } from '@/utils/imagePayloadRefs';
import { selectionOnlyGraphChange } from '@/utils/graphSemantics';
import { graphIsBlank } from '@/tutorials/tutorialTypes';
import { isEvalMode } from '@/eval/evalArm';
import { openDb, idbWrite, idbGet, type IdbWriteResult } from '@/utils/idbSafe';
import { meshToRecord, recordToMesh } from '@/utils/previewMeshCache';
import type { PreviewMesh } from '@/utils/previewMesh';
import { setDocumentReplaceHook, type DocumentReplaceHook } from '@/utils/documentReplace';
import {
  claimDocumentLock,
  currentDocumentId,
  isStudyDocumentId,
  mintDocumentId,
  readStoredDocumentId,
  releaseDocumentLock,
  setCurrentDocumentId,
} from './documentIdentity';
import {
  BACKUP_DB_NAME,
  BACKUP_DB_VERSION,
  BACKUP_MAX_RECORDS,
  BACKUP_MAX_TEXT_CHARS,
  BACKUP_STORE,
  RING_KEY,
  docKey,
  fnv1aText,
  mayHoldSameShader,
  meshKey,
  orphanKeys,
  parseDocRecord,
  parseRing,
  planRing,
  ringValue,
  type BackupEntry,
} from './backupRing';

type StoreState = ReturnType<typeof useAppStore.getState>;

/** The document on the canvas, as the backups see it. */
interface DocState {
  id: string;
  /** Made by a lesson takeover. */
  lesson: boolean;
  /** A study session's document: never backed up. */
  study: boolean;
  /** An undo entry or a rename was recorded after it became current. */
  touched: boolean;
  /**
   * The replacement that made it current is still landing, so its own undo
   * entry is not "worked on": `microtask` for a replacement that lands in the
   * call, `code-sync` for a bare script's graph (it arrives with the
   * code→graph pass, whose `codeSyncOutcome` ends the wait).
   */
  settling: 'no' | 'microtask' | 'code-sync';
}

/** The refresh of the document on the canvas runs at most this often. */
const REFRESH_EVERY_MS = 20_000;
/** …and never sooner than this after the change that asked for it. */
const REFRESH_MIN_DELAY_MS = 2_000;
/** A bare script whose code→graph pass never reports stops settling after this. */
const CODE_SYNC_SETTLE_MS = 30_000;

let started = false;
let unsubscribe: (() => void) | null = null;
let doc: DocState | null = null;
let dirty = false;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
let lastRefreshAt = 0;
/** docId → the text hash + model last written this session (skips unchanged writes). */
const written = new Map<string, string>();
let writeChain: Promise<void> = Promise.resolve();
let failureWarned = false;

function eligible(d: DocState): boolean {
  if (d.study || isEvalMode() || !d.touched) return false;
  const s = useAppStore.getState();
  return !graphIsBlank(s.nodes, s.edges, s.drawings);
}

/* ── the snapshot ─────────────────────────────────────────────────────── */

interface Snapshot {
  text: string;
  textHash: string;
  name: string;
  nodeCount: number;
}

/**
 * The document as an exported `.js` would embed it, with no module code: the
 * graph without selection/drag flags (as `fs:graph` stores it) and each
 * duplicated picture stored once (`imageRef`, resolved by the import).
 */
function snapshot(): Snapshot | null {
  const s = useAppStore.getState();
  const project = buildProjectState();
  const nodes = s.nodes.map(({ selected, dragging, resizing, ...n }) => n) as typeof s.nodes;
  const edges = s.edges.map(({ selected, ...e }) => e) as typeof s.edges;
  project.graph = { nodes: imagePayloadsForStorage(nodes), edges };
  const text = embedProjectState('', project);
  if (text.length > BACKUP_MAX_TEXT_CHARS) {
    warnOnce(`a shader of ${text.length} characters is too large to keep`);
    return null;
  }
  return {
    text,
    textHash: fnv1aText(text),
    name: (s.shaderName ?? '').slice(0, 200),
    nodeCount: s.nodes.length,
  };
}

const digests = new WeakMap<PreviewMesh, Promise<string | null>>();

/** SHA-256 of a model's bytes (the store key), once per model; null without WebCrypto. */
function meshDigest(mesh: PreviewMesh): Promise<string | null> {
  let p = digests.get(mesh);
  if (!p) {
    p = (async () => {
      try {
        const subtle = globalThis.crypto?.subtle;
        if (!subtle) return null;
        const buf = new Uint8Array(await subtle.digest('SHA-256', mesh.bytes));
        return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
      } catch {
        return null;
      }
    })();
    digests.set(mesh, p);
  }
  return p;
}

function warnOnce(message: string, detail?: unknown): void {
  if (failureWarned) return;
  failureWarned = true;
  console.warn(`[backups] ${message}`, detail ?? '');
}

/* ── the write ────────────────────────────────────────────────────────── */

function openBackupDb(): Promise<IDBDatabase | null> {
  return openDb(BACKUP_DB_NAME, BACKUP_DB_VERSION, BACKUP_STORE);
}

/**
 * One transaction: read the ring and every key, write the document (and its
 * model when no record holds it yet), drop what the new ring no longer names,
 * write the ring. `squeeze` is the retry after a quota refusal: one record
 * fewer, and a model not already stored is not kept.
 */
function ringWork(
  store: IDBObjectStore,
  entry: BackupEntry,
  text: string,
  mesh: PreviewMesh | null,
  protect: string[],
  squeeze: boolean,
): void {
  const write = (ring: BackupEntry[], duplicates: Set<string>, keys: unknown[]): void => {
    const total = ring.filter((e) => e.docId !== entry.docId).length + 1;
    const max = squeeze ? Math.max(1, Math.min(BACKUP_MAX_RECORDS, total) - 1) : BACKUP_MAX_RECORDS;
    const digest = entry.mesh?.digest ?? null;
    const meshStored = digest !== null && keys.includes(meshKey(digest));
    const incoming =
      squeeze && entry.mesh && digest !== null && !meshStored
        ? { ...entry, mesh: { name: entry.mesh.name, digest: null } }
        : entry;
    const next = planRing(ring, incoming, protect, max, duplicates);
    store.put({ v: 1, text }, docKey(entry.docId));
    if (mesh && incoming.mesh?.digest && !meshStored) {
      store.put(meshToRecord(mesh), meshKey(incoming.mesh.digest));
    }
    for (const k of orphanKeys(keys, next)) store.delete(k);
    store.put(ringValue(next), RING_KEY);
  };

  const ringReq = store.get(RING_KEY);
  ringReq.onsuccess = () => {
    const ring = parseRing(ringReq.result);
    // A record that may hold this very shader is a duplicate only once its
    // stored TEXT compares equal: the hash alone collides.
    const candidates = ring.filter(
      (e) => e.docId !== entry.docId && !protect.includes(e.docId) && mayHoldSameShader(e, entry),
    );
    const duplicates = new Set<string>();
    const readKeys = () => {
      const keysReq = store.getAllKeys();
      keysReq.onsuccess = () => write(ring, duplicates, keysReq.result as unknown[]);
    };
    let unread = candidates.length;
    if (unread === 0) readKeys();
    for (const c of candidates) {
      const r = store.get(docKey(c.docId));
      r.onsuccess = () => {
        if (parseDocRecord(r.result) === text) duplicates.add(c.docId);
        if (--unread === 0) readKeys();
      };
    }
  };
}

async function writeEntry(
  entry: BackupEntry,
  text: string,
  mesh: PreviewMesh | null,
): Promise<IdbWriteResult | 'no-db'> {
  const db = await openBackupDb();
  if (!db) return 'no-db';
  try {
    const cur = currentDocumentId();
    const protect = cur ? [cur] : [];
    let res = await idbWrite(db, BACKUP_STORE, (s) => ringWork(s, entry, text, mesh, protect, false));
    if (res === 'quota') {
      res = await idbWrite(db, BACKUP_STORE, (s) => ringWork(s, entry, text, mesh, protect, true));
    }
    return res;
  } finally {
    try { db.close(); } catch { /* closing */ }
  }
}

function enqueue(job: () => Promise<void>): Promise<void> {
  writeChain = writeChain.then(job).catch((e: unknown) => warnOnce('a backup write failed', e));
  return writeChain;
}

/** Snapshot `d` NOW (synchronously) and write it in the background. */
function captureNow(d: DocState): void {
  let snap: Snapshot | null;
  try {
    snap = snapshot();
  } catch (e) {
    warnOnce('the shader could not be read for a backup', e);
    return;
  }
  if (!snap) return;
  const mesh = useAppStore.getState().previewMesh;
  const docId = d.id;
  const memo = `${snap.textHash}|${mesh ? mesh.id : '-'}`;
  if (written.get(docId) === memo) return;
  written.set(docId, memo);
  const text = snap.text;
  const base = {
    docId,
    name: snap.name,
    savedAt: Date.now(),
    nodeCount: snap.nodeCount,
    textHash: snap.textHash,
    lesson: d.lesson,
  };
  void enqueue(async () => {
    const digest = mesh ? await meshDigest(mesh) : null;
    const entry: BackupEntry = { ...base, mesh: mesh ? { name: mesh.name, digest } : null };
    const res = await writeEntry(entry, text, mesh);
    if (res === 'complete') {
      failureWarned = false;
      return;
    }
    if (written.get(docId) === memo) written.delete(docId);
    if (res !== 'no-db') warnOnce(`a backup could not be written (${res})`);
  });
}

/* ── the document on the canvas ───────────────────────────────────────── */

function scheduleRefresh(): void {
  dirty = true;
  if (refreshTimer) return;
  const wait = Math.max(REFRESH_MIN_DELAY_MS, REFRESH_EVERY_MS - (Date.now() - lastRefreshAt));
  refreshTimer = setTimeout(flushNow, wait);
}

/** Refresh the document on the canvas now, if it changed since the last refresh. */
function flushNow(): void {
  if (refreshTimer) {
    clearTimeout(refreshTimer);
    refreshTimer = null;
  }
  if (!dirty) return;
  dirty = false;
  lastRefreshAt = Date.now();
  const d = doc;
  if (d && eligible(d)) captureNow(d);
}

function becomeCurrent(next: DocState): void {
  doc = next;
  setCurrentDocumentId(next.id);
  void claimDocumentLock(next.id).then((ours) => {
    if (ours || doc !== next) return;
    // Another live tab has this document open (both booted onto the stored
    // id): this tab carries on with a copy of its own.
    next.id = mintDocumentId(next.study);
    next.touched = false;
    setCurrentDocumentId(next.id);
    void claimDocumentLock(next.id);
  });
}

const hook: DocumentReplaceHook = {
  beforeReplace(reason) {
    const out = doc;
    if (out && eligible(out)) captureNow(out);
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = null;
    dirty = false;
    const study = isEvalMode();
    const next: DocState = {
      id: mintDocumentId(study),
      lesson: reason === 'lesson',
      study,
      touched: false,
      settling: 'microtask',
    };
    becomeCurrent(next);
    queueMicrotask(() => {
      if (next.settling === 'microtask') next.settling = 'no';
    });
  },
  graphArrivesLater() {
    const d = doc;
    if (!d) return;
    d.settling = 'code-sync';
    setTimeout(() => {
      if (d.settling === 'code-sync') d.settling = 'no';
    }, CODE_SYNC_SETTLE_MS);
  },
};

function onStoreChange(s: StoreState, p: StoreState): void {
  const d = doc;
  if (!d) return;
  const pastMoved = s.past !== p.past;
  const renamed = s.shaderName !== p.shaderName;
  if (d.settling === 'no' && (pastMoved || renamed)) d.touched = true;
  if (d.settling === 'code-sync' && s.codeSyncOutcome !== p.codeSyncOutcome) d.settling = 'no';
  const graphMoved =
    (s.nodes !== p.nodes || s.edges !== p.edges || s.drawings !== p.drawings || s.shaderPalettes !== p.shaderPalettes) &&
    !(
      s.drawings === p.drawings &&
      s.shaderPalettes === p.shaderPalettes &&
      selectionOnlyGraphChange(p.nodes, s.nodes, p.edges, s.edges)
    );
  if (graphMoved || renamed || pastMoved || s.previewMesh !== p.previewMesh) scheduleRefresh();
}

/**
 * Start backing up. Called ONCE by App.tsx right after the boot graph is
 * seeded — never embedded. `restoredGraph`: the boot graph is the stored one
 * (the last session's work), not the built-in demo.
 */
function onVisibility(): void {
  if (document.visibilityState === 'hidden') flushNow();
}

export function startShaderBackups(opts: { restoredGraph: boolean }): void {
  if (started) return;
  started = true;
  setDocumentReplaceHook(hook);
  unsubscribe = useAppStore.subscribe(onStoreChange);
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', flushNow);
    document.addEventListener('visibilitychange', onVisibility);
  }

  const stored = readStoredDocumentId();
  if (isEvalMode()) {
    // Nothing is captured in a study tab; the ids are minted for the documents
    // its replacements make (`study-`), and the boot one keeps whatever it was.
    const id = stored ?? mintDocumentId(false);
    doc = { id, lesson: false, study: true, touched: false, settling: 'no' };
    setCurrentDocumentId(id);
    return;
  }
  if (stored && isStudyDocumentId(stored)) {
    // A participant's shader left on this machine: never backed up.
    doc = { id: stored, lesson: false, study: true, touched: false, settling: 'no' };
    setCurrentDocumentId(stored);
    return;
  }
  becomeCurrent({
    id: stored ?? mintDocumentId(false),
    lesson: false,
    study: false,
    touched: opts.restoredGraph,
    settling: 'no',
  });
}

/**
 * The crash screen's (src/CrashScreen.tsx): a pending refresh would write the
 * graph that crashed over its shader's good copy. And a test hook: with
 * `isolate: false` a later file in the worker would inherit the hook, the
 * subscription and the timer.
 */
export function stopShaderBackups(): void {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = null;
  unsubscribe?.();
  unsubscribe = null;
  setDocumentReplaceHook(null);
  if (typeof window !== 'undefined') {
    window.removeEventListener('pagehide', flushNow);
    document.removeEventListener('visibilitychange', onVisibility);
  }
  started = false;
  doc = null;
  dirty = false;
  lastRefreshAt = 0;
  failureWarned = false;
  written.clear();
  setCurrentDocumentId(null);
  releaseDocumentLock();
}

/** Test hook: resolves once every queued backup write has finished. */
export function backupWritesSettled(): Promise<void> {
  return writeChain;
}

/* ── the Recent list ──────────────────────────────────────────────────── */

export interface BackupListing {
  /** Newest first. */
  entries: BackupEntry[];
  /** The record of the document on the canvas, if it has one. */
  currentId: string | null;
  /** False when this browser gives the page no IndexedDB. */
  available: boolean;
}

/** Whether this page offers backups at all (started, not a study tab). */
export function backupsOffered(): boolean {
  return started && !isEvalMode();
}

/** The ring, after the document on the canvas has been refreshed. */
export async function listShaderBackups(): Promise<BackupListing> {
  flushNow();
  await writeChain;
  const currentId = currentDocumentId();
  const db = await openBackupDb();
  if (!db) return { entries: [], currentId, available: false };
  try {
    return { entries: parseRing(await idbGet(db, BACKUP_STORE, RING_KEY)), currentId, available: true };
  } finally {
    try { db.close(); } catch { /* closing */ }
  }
}

export type BackupRestoreOutcome = 'restored' | 'restored-without-model' | 'unreadable' | 'unavailable';

/**
 * Bring a backup back as the document on the canvas. The document it replaces
 * is backed up first (`beforeDocumentReplaced`), so a restore can itself be
 * undone from the list; Cmd+Z undoes the graph as after any Open. The restored
 * shader carries on under a NEW id, so the record stays as it was: adopting
 * its id, a restore followed by Cmd+Z wrote the previous shader over the very
 * backup just restored.
 */
export async function restoreShaderBackup(docId: string): Promise<BackupRestoreOutcome> {
  if (!backupsOffered() || docId === currentDocumentId()) return 'unavailable';
  const db = await openBackupDb();
  if (!db) return 'unavailable';
  let read: { entry: BackupEntry; text: string; mesh: PreviewMesh | null } | null = null;
  try {
    read = await readBackup(db, docId);
  } finally {
    try { db.close(); } catch { /* closing */ }
  }
  if (!read) return 'unreadable';
  const parsed = extractProjectState(read.text);
  if (!parsed) return 'unreadable';
  const before = doc;
  try {
    restoreBackupDocument(read.text, parsed, read.mesh);
  } catch (e) {
    // The import reads the whole block before it writes, so the canvas is
    // as it was — and so must the id be, or the next refresh would write this
    // graph over the record that could not be opened. Its lock is still this
    // tab's: a claim lets the previous one go only once the new one is
    // granted (claimDocumentLock), so this claim, in the same task, keeps it.
    if (before) becomeCurrent(before);
    warnOnce('a backup could not be opened', e);
    return 'unreadable';
  }
  return read.entry.mesh && !read.mesh ? 'restored-without-model' : 'restored';
}

async function readBackup(
  db: IDBDatabase,
  docId: string,
): Promise<{ entry: BackupEntry; text: string; mesh: PreviewMesh | null } | null> {
  const entry = parseRing(await idbGet(db, BACKUP_STORE, RING_KEY)).find((e) => e.docId === docId);
  if (!entry) return null;
  const text = parseDocRecord(await idbGet(db, BACKUP_STORE, docKey(docId)));
  if (text === null) return null;
  const mesh = entry.mesh?.digest
    ? recordToMesh(await idbGet(db, BACKUP_STORE, meshKey(entry.mesh.digest)))
    : null;
  return { entry, text, mesh };
}

/** Empty the ring: the study clean slate (eval/EvalGate.tsx). */
export async function clearShaderBackups(): Promise<void> {
  written.clear();
  await writeChain;
  const db = await openBackupDb();
  if (!db) return;
  try {
    await idbWrite(db, BACKUP_STORE, (s) => { s.clear(); });
  } finally {
    try { db.close(); } catch { /* closing */ }
  }
}

/** Remembers that the browser was asked to keep this site's storage. */
export const PERSIST_ASKED_KEY = 'fs:storagePersistAsked';

/**
 * Ask the browser ONCE (per browser) to keep this site's storage, from the
 * click that first opens the Recent list: Firefox shows its permission prompt
 * there, where it has a reason; Chrome and Safari decide silently.
 */
export function requestPersistentStorageOnce(): void {
  try {
    if (localStorage.getItem(PERSIST_ASKED_KEY) === '1') return;
    localStorage.setItem(PERSIST_ASKED_KEY, '1');
  } catch {
    return;
  }
  try {
    void navigator.storage?.persist?.().catch(() => false);
  } catch {
    /* no StorageManager */
  }
}
