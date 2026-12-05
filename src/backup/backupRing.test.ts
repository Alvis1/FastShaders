import { describe, it, expect } from 'vitest';
import {
  BACKUP_MAX_RECORDS,
  BACKUP_MAX_TEXT_CHARS,
  docKey,
  fnv1aText,
  mayHoldSameShader,
  meshKey,
  orphanKeys,
  parseBackupEntry,
  parseDocRecord,
  parseRing,
  planRing,
  ringValue,
  type BackupEntry,
} from './backupRing';

const DIGEST_A = 'a'.repeat(64);
const DIGEST_B = 'b'.repeat(64);

function entry(id: string, savedAt: number, extra: Partial<BackupEntry> = {}): BackupEntry {
  return {
    docId: `doc-${id}-0000`,
    name: `Shader ${id}`,
    savedAt,
    nodeCount: 3,
    textHash: fnv1aText(id),
    mesh: null,
    lesson: false,
    ...extra,
  };
}

const ids = (list: BackupEntry[]) => list.map((e) => e.docId);

describe('planRing', () => {
  it('keeps the current shader plus the three before it', () => {
    expect(BACKUP_MAX_RECORDS).toBe(4);
    const ring = [entry('d', 40), entry('c', 30), entry('b', 20), entry('a', 10)];
    const next = planRing(ring, entry('e', 50), []);
    expect(ids(next)).toEqual(ids([entry('e', 50), entry('d', 40), entry('c', 30), entry('b', 20)]));
  });

  it('replaces the incoming document\'s own older record instead of adding one', () => {
    const ring = [entry('b', 20), entry('a', 10)];
    const next = planRing(ring, entry('a', 30, { name: 'renamed' }), []);
    expect(next).toHaveLength(2);
    expect(next[0]).toMatchObject({ docId: entry('a', 0).docId, name: 'renamed', savedAt: 30 });
  });

  it('never evicts a protected id (the document on the canvas), even when it is the oldest', () => {
    const ring = [entry('d', 40), entry('c', 30), entry('b', 20), entry('a', 10)];
    const next = planRing(ring, entry('e', 50), [entry('a', 0).docId]);
    expect(ids(next)).toContain(entry('a', 0).docId);
    expect(ids(next)).not.toContain(entry('b', 0).docId);
    expect(next).toHaveLength(4);
  });

  it('evicts lesson records before real work, oldest lesson first', () => {
    const ring = [
      entry('l2', 45, { lesson: true }),
      entry('l1', 35, { lesson: true }),
      entry('b', 20),
      entry('a', 10),
    ];
    const next = planRing(ring, entry('e', 50), []);
    expect(ids(next)).toEqual(ids([entry('e', 50), entry('l2', 45), entry('b', 20), entry('a', 10)]));
  });

  it('returns newest first and never more than the cap', () => {
    const ring = Array.from({ length: 9 }, (_, i) => entry(`x${i}`, i));
    const next = planRing(ring, entry('new', 100), []);
    expect(next).toHaveLength(4);
    expect(next.map((e) => e.savedAt)).toEqual([100, 8, 7, 6]);
  });

  it('drops only the records the caller CONFIRMED hold the same shader', () => {
    const ring = [entry('b', 20), entry('a', 10, { textHash: fnv1aText('same') })];
    const incoming = entry('c', 30, { textHash: fnv1aText('same') });
    // A hash match alone keeps both (FNV collides); a compared one drops the older.
    expect(ids(planRing(ring, incoming, []))).toHaveLength(3);
    const confirmed = new Set([entry('a', 0).docId]);
    expect(ids(planRing(ring, incoming, [], 4, confirmed))).toEqual(ids([incoming, entry('b', 20)]));
    // …never a protected one (the document on the canvas).
    expect(ids(planRing(ring, incoming, [entry('a', 0).docId], 4, confirmed))).toHaveLength(3);
  });

  it('a record may hold the same shader only with the same hash AND the same model', () => {
    const a = entry('a', 1, { textHash: fnv1aText('t'), mesh: { name: 'm.glb', digest: DIGEST_A } });
    expect(mayHoldSameShader(a, { ...a, docId: 'other-doc-1' })).toBe(true);
    expect(mayHoldSameShader(a, { ...a, mesh: { name: 'm.glb', digest: DIGEST_B } })).toBe(false);
    expect(mayHoldSameShader(a, { ...a, mesh: null })).toBe(false);
    expect(mayHoldSameShader(a, { ...a, textHash: fnv1aText('u') })).toBe(false);
  });

  it('a smaller max (the quota retry) keeps the incoming record', () => {
    const ring = [entry('b', 20), entry('a', 10)];
    const next = planRing(ring, entry('c', 30), [], 2);
    expect(ids(next)).toEqual(ids([entry('c', 30), entry('b', 20)]));
  });
});

describe('orphanKeys', () => {
  it('drops documents and models the ring no longer names, and leaves unknown keys', () => {
    const ring = [entry('a', 1, { mesh: { name: 'm.glb', digest: DIGEST_A } })];
    const keys = [
      'ring',
      docKey(entry('a', 0).docId),
      docKey(entry('gone', 0).docId),
      meshKey(DIGEST_A),
      meshKey(DIGEST_B),
      'something-else',
      42,
    ];
    expect(orphanKeys(keys, ring)).toEqual([docKey(entry('gone', 0).docId), meshKey(DIGEST_B)]);
  });

  it('a model whose digest is null keeps no mesh key alive', () => {
    const ring = [entry('a', 1, { mesh: { name: 'm.glb', digest: null } })];
    expect(orphanKeys([meshKey(DIGEST_A)], ring)).toEqual([meshKey(DIGEST_A)]);
  });
});

describe('parseRing / parseBackupEntry (stored data is adversarial)', () => {
  it('round-trips what this build writes', () => {
    const ring = [entry('b', 20, { mesh: { name: 'm.glb', digest: DIGEST_A } }), entry('a', 10, { lesson: true })];
    expect(parseRing(structuredClone(ringValue(ring)))).toEqual(ring);
  });

  it('reads anything that is not a version-1 ring as empty', () => {
    for (const raw of [undefined, null, 0, 'ring', [], {}, { v: 2, entries: [] }, { v: 1, entries: 'x' }, { v: 1 }]) {
      expect(parseRing(raw)).toEqual([]);
    }
  });

  it('drops every entry with a field this build does not write, without throwing', () => {
    const good = entry('a', 1);
    const bad: unknown[] = [
      null,
      'x',
      [],
      { ...good, docId: 'Has Spaces!' },
      { ...good, docId: 'short' },
      { ...good, docId: { toString: 1 } },
      { ...good, name: 7 },
      { ...good, name: 'x'.repeat(201) },
      { ...good, savedAt: Number.NaN },
      { ...good, savedAt: -1 },
      { ...good, savedAt: '10' },
      { ...good, nodeCount: 1.5 },
      { ...good, nodeCount: -1 },
      { ...good, textHash: 'nope' },
      { ...good, lesson: 'true' },
      { ...good, mesh: { name: 'm.glb', digest: 'A'.repeat(64) } },
      { ...good, mesh: { name: '', digest: null } },
      { ...good, mesh: 'm.glb' },
      { ...good, mesh: undefined },
      Object.defineProperty({ ...good }, 'name', { get() { throw new Error('boom'); }, enumerable: true }),
    ];
    for (const raw of bad) expect(parseBackupEntry(raw)).toBeNull();
    // `good` first: the parser reads at most 16 entries.
    expect(parseRing({ v: 1, entries: [good, ...bad.slice(0, 15)] })).toEqual([good]);
  });

  it('keeps the first of two entries with one id, and reads at most 16', () => {
    const many = Array.from({ length: 30 }, (_, i) => entry(`n${i}`, i));
    expect(parseRing({ v: 1, entries: many })).toHaveLength(16);
    const dup = [entry('a', 5, { name: 'first' }), entry('a', 9, { name: 'second' })];
    expect(parseRing({ v: 1, entries: dup }).map((e) => e.name)).toEqual(['first']);
  });
});

describe('parseDocRecord', () => {
  it('reads only a non-empty string within the cap', () => {
    expect(parseDocRecord({ v: 1, text: 'abc' })).toBe('abc');
    expect(parseDocRecord({ v: 1, text: '' })).toBeNull();
    expect(parseDocRecord({ v: 2, text: 'abc' })).toBeNull();
    expect(parseDocRecord({ v: 1, text: 5 })).toBeNull();
    expect(parseDocRecord('abc')).toBeNull();
    expect(parseDocRecord({ v: 1, text: 'x'.repeat(BACKUP_MAX_TEXT_CHARS + 1) })).toBeNull();
  });
});

describe('fnv1aText', () => {
  it('is stable, carries the length, and tells close texts apart', () => {
    expect(fnv1aText('hello')).toBe(fnv1aText('hello'));
    expect(fnv1aText('hello')).toMatch(/^[0-9a-f]{8}:5$/);
    expect(fnv1aText('hello')).not.toBe(fnv1aText('hellp'));
  });
});
