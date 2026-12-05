/**
 * The shader backups' RING — which records the IndexedDB database keeps — as
 * pure functions (src/backup/shaderBackups.ts does the I/O).
 *
 * The database `fastshaders-backups` has ONE object store with three kinds of
 * key, so every write is one transaction through the shared idbSafe helpers:
 *   - `ring`            — the index: `{ v: 1, entries: BackupEntry[] }`;
 *   - `doc:<docId>`     — `{ v: 1, text }`, a FASTSHADERS_PROJECT_V1 block
 *                          (exactly what an exported `.js` embeds, with empty
 *                          code), restored through the import path;
 *   - `mesh:<sha-256>`  — `{ name, bytes }`, the model (previewMeshCache's record
 *                          shape), stored once however many documents use it.
 *
 * It keeps the CURRENT document plus the three before it (owner, 2026-12-03:
 * "current + 3"). Everything read back is adversarial — any script on this
 * origin can write the database — so `parseRing` validates every field and
 * drops what does not fit, and a document's text goes only through
 * `extractProjectState` and the import's sanitizers.
 */

import { fnv1a32Hex } from '@/utils/payloadDigest';

export const BACKUP_DB_NAME = 'fastshaders-backups';
export const BACKUP_DB_VERSION = 1;
export const BACKUP_STORE = 'backups';
export const RING_KEY = 'ring';

/** The current document plus the three before it. */
export const BACKUP_MAX_RECORDS = 4;
/** A record above this many characters is not kept (the web autosave tops out near 5 M). */
export const BACKUP_MAX_TEXT_CHARS = 32_000_000;
/** What the ring parser reads at most, whatever the stored index claims. */
const MAX_PARSED_ENTRIES = 16;
const MAX_NAME_CHARS = 200;

const DIGEST_RE = /^[0-9a-f]{64}$/;
const DOC_ID_RE = /^[0-9a-z-]{8,64}$/;
const HASH_RE = /^[0-9a-f]{8}:[0-9]{1,9}$/;

export interface BackupEntry {
  docId: string;
  /** The shader name when it was kept — DATA, rendered as text. */
  name: string;
  /** When its content last changed (ms since the epoch). */
  savedAt: number;
  nodeCount: number;
  /** `fnv1aText` of the stored text: change detection only, never trust. */
  textHash: string;
  /** The model it showed: `digest` null when the model could not be kept. */
  mesh: { name: string; digest: string | null } | null;
  /** Made by a lesson takeover: evicted before anything else. */
  lesson: boolean;
}

export const docKey = (docId: string): string => `doc:${docId}`;
export const meshKey = (digest: string): string => `mesh:${digest}`;

/** The app's one FNV-1a (utils/payloadDigest.ts) plus the length. Change detection only. */
export function fnv1aText(text: string): string {
  return `${fnv1a32Hex(text)}:${text.length}`;
}

function readField(obj: object, key: string): unknown {
  try {
    return (obj as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}

function parseMesh(raw: unknown): BackupEntry['mesh'] | undefined {
  if (raw === null) return null;
  if (!raw || typeof raw !== 'object') return undefined;
  const name = readField(raw, 'name');
  const digest = readField(raw, 'digest');
  if (typeof name !== 'string' || name.length === 0 || name.length > MAX_NAME_CHARS) return undefined;
  if (digest !== null && !(typeof digest === 'string' && DIGEST_RE.test(digest))) return undefined;
  return { name, digest };
}

/** One stored entry, or null when any field is not what this build writes. */
export function parseBackupEntry(raw: unknown): BackupEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const docId = readField(raw, 'docId');
  const name = readField(raw, 'name');
  const savedAt = readField(raw, 'savedAt');
  const nodeCount = readField(raw, 'nodeCount');
  const textHash = readField(raw, 'textHash');
  const lesson = readField(raw, 'lesson');
  const mesh = parseMesh(readField(raw, 'mesh'));
  if (typeof docId !== 'string' || !DOC_ID_RE.test(docId)) return null;
  if (typeof name !== 'string' || name.length > MAX_NAME_CHARS) return null;
  if (typeof savedAt !== 'number' || !Number.isFinite(savedAt) || savedAt < 0) return null;
  if (typeof nodeCount !== 'number' || !Number.isInteger(nodeCount) || nodeCount < 0 || nodeCount > 1e6) return null;
  if (typeof textHash !== 'string' || !HASH_RE.test(textHash)) return null;
  if (typeof lesson !== 'boolean') return null;
  if (mesh === undefined) return null;
  return { docId, name, savedAt, nodeCount, textHash, mesh, lesson };
}

/** The stored index, newest first. Anything unreadable reads as an empty ring. */
export function parseRing(raw: unknown): BackupEntry[] {
  if (!raw || typeof raw !== 'object' || readField(raw, 'v') !== 1) return [];
  const list = readField(raw, 'entries');
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: BackupEntry[] = [];
  for (const item of list.slice(0, MAX_PARSED_ENTRIES)) {
    const e = parseBackupEntry(item);
    if (!e || seen.has(e.docId)) continue;
    seen.add(e.docId);
    out.push(e);
  }
  return out.sort((a, b) => b.savedAt - a.savedAt);
}

export function ringValue(entries: readonly BackupEntry[]): { v: 1; entries: BackupEntry[] } {
  return { v: 1, entries: [...entries] };
}

/** A stored document's text, or null. */
export function parseDocRecord(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object' || readField(raw, 'v') !== 1) return null;
  const text = readField(raw, 'text');
  return typeof text === 'string' && text.length > 0 && text.length <= BACKUP_MAX_TEXT_CHARS ? text : null;
}

/**
 * Same text hash and same model: the two records MAY hold one shader. Only a
 * CANDIDATE — FNV collides for real, so the caller compares the stored texts
 * before it calls one a duplicate (`planRing`'s `duplicates`).
 */
export function mayHoldSameShader(a: BackupEntry, b: BackupEntry): boolean {
  return a.textHash === b.textHash && (a.mesh?.digest ?? null) === (b.mesh?.digest ?? null)
    && (a.mesh?.name ?? null) === (b.mesh?.name ?? null);
}

/**
 * The ring after `incoming` is written: its own older entry replaced, every
 * record in `duplicates` dropped — ids whose stored text the caller COMPARED
 * equal to the incoming one (Cmd+Z after NEW or a restore brings the previous
 * shader back under the new document's id, and two slots for one shader would
 * push a real one out) — then the oldest evicted until at most `max` are left:
 * lesson records first, and never `incoming` or a `protect`ed id (the document
 * on the canvas).
 */
export function planRing(
  entries: readonly BackupEntry[],
  incoming: BackupEntry,
  protect: readonly string[],
  max: number = BACKUP_MAX_RECORDS,
  duplicates: ReadonlySet<string> = new Set(),
): BackupEntry[] {
  const keep = new Set([incoming.docId, ...protect]);
  let next = [
    incoming,
    ...entries.filter((e) => e.docId !== incoming.docId && (keep.has(e.docId) || !duplicates.has(e.docId))),
  ];
  while (next.length > max) {
    const victims = next.filter((e) => !keep.has(e.docId));
    if (victims.length === 0) break;
    const lessons = victims.filter((e) => e.lesson);
    const pool = lessons.length > 0 ? lessons : victims;
    const victim = pool.reduce((a, b) => (b.savedAt < a.savedAt ? b : a));
    next = next.filter((e) => e !== victim);
  }
  return next.sort((a, b) => b.savedAt - a.savedAt);
}

/**
 * Every `doc:` and `mesh:` key the ring no longer names — evicted documents,
 * models nothing uses, and leftovers of a write that died half way. Keys this
 * build does not know are left alone.
 */
export function orphanKeys(keys: readonly unknown[], ring: readonly BackupEntry[]): string[] {
  const docs = new Set(ring.map((e) => docKey(e.docId)));
  const meshes = new Set<string>();
  for (const e of ring) if (e.mesh?.digest) meshes.add(meshKey(e.mesh.digest));
  const out: string[] = [];
  for (const k of keys) {
    if (typeof k !== 'string') continue;
    if (k.startsWith('doc:') && !docs.has(k)) out.push(k);
    else if (k.startsWith('mesh:') && !meshes.has(k)) out.push(k);
  }
  return out;
}
