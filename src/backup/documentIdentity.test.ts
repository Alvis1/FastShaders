import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  claimDocumentLock,
  DOCUMENT_ID_KEY,
  isDocumentId,
  isStudyDocumentId,
  mintDocumentId,
  persistDocumentId,
  readStoredDocumentId,
  releaseDocumentLock,
  setCurrentDocumentId,
} from './documentIdentity';
import { stubLocalStorage, stubWebLocks } from '@/test-utils';

afterEach(() => {
  // Restore BEFORE asserting anything (stubGlobalRestore.test.ts).
  vi.unstubAllGlobals();
  setCurrentDocumentId(null);
  releaseDocumentLock();
});

describe('document ids', () => {
  it('mints UUID-shaped ids, and study ones carry their mark', () => {
    const a = mintDocumentId(false);
    const b = mintDocumentId(false);
    expect(isDocumentId(a)).toBe(true);
    expect(a).not.toBe(b);
    expect(isStudyDocumentId(a)).toBe(false);
    const s = mintDocumentId(true);
    expect(isDocumentId(s)).toBe(true);
    expect(isStudyDocumentId(s)).toBe(true);
  });

  it('validates a stored id and never coerces one', () => {
    for (const bad of [' 12345678', '12345678 ', 'ABCDEFGH', '١٢٣٤٥٦٧٨٩', 'short', 'a'.repeat(65), 'has/slash1', '']) {
      stubLocalStorage({ [DOCUMENT_ID_KEY]: bad });
      expect(readStoredDocumentId()).toBeNull();
      vi.unstubAllGlobals();
    }
    stubLocalStorage({ [DOCUMENT_ID_KEY]: 'study-0f8a1c2e-0000' });
    expect(readStoredDocumentId()).toBe('study-0f8a1c2e-0000');
  });

  it('reads null where storage throws', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); } });
    expect(readStoredDocumentId()).toBeNull();
  });

  it('persists the current id only once there is one', () => {
    const store = stubLocalStorage();
    persistDocumentId();
    expect(store[DOCUMENT_ID_KEY]).toBeUndefined();
    setCurrentDocumentId('0f8a1c2e-1111');
    persistDocumentId();
    expect(store[DOCUMENT_ID_KEY]).toBe('0f8a1c2e-1111');
  });
});

/**
 * The two-tab lock, under a lock manager ordered as the spec orders it
 * (stubWebLocks): a release takes effect a step later, so a claim that let go
 * of its lock first and asked for it again in the same task was refused.
 */
describe('the document lock', () => {
  const lock = (id: string) => `fs:doc:${id}`;
  const A = '0f8a1c2e-aaaa';
  const B = '0f8a1c2e-bbbb';
  const C = '0f8a1c2e-cccc';
  const D = '0f8a1c2e-dddd';

  it('holds the current document\'s lock and lets the previous one go once the next is granted', async () => {
    const locks = stubWebLocks();
    expect(await claimDocumentLock(A)).toBe(true);
    expect(locks.held()).toEqual([lock(A)]);
    expect(await claimDocumentLock(B)).toBe(true);
    await locks.settle();
    expect(locks.held()).toEqual([lock(B)]);
  });

  it('a claim of the document just left, in the same task, finds the lock its own (a failed restore putting its document back)', async () => {
    const locks = stubWebLocks();
    expect(await claimDocumentLock(A)).toBe(true);
    const next = claimDocumentLock(B);
    const back = claimDocumentLock(A);
    expect(await back).toBe(true);
    await next;
    await locks.settle();
    // The overtaken claim's lock was let go as it arrived.
    expect(locks.held()).toEqual([lock(A)]);
  });

  it('overlapping claims leave only the latest document\'s lock held', async () => {
    const locks = stubWebLocks();
    await claimDocumentLock(A);
    expect(await Promise.all([B, C, D].map((id) => claimDocumentLock(id)))).toEqual([true, true, true]);
    await locks.settle();
    expect(locks.held()).toEqual([lock(D)]);
  });

  it("a document another tab holds is refused, and this tab's lock stays until a fresh one is granted", async () => {
    const locks = stubWebLocks();
    await claimDocumentLock(A);
    locks.holdElsewhere(lock(B));
    expect(await claimDocumentLock(B)).toBe(false);
    await locks.settle();
    expect(locks.held()).toEqual([lock(A), lock(B)]);
    expect(await claimDocumentLock(C)).toBe(true);
    await locks.settle();
    expect(locks.held()).toEqual([lock(B), lock(C)]);
  });

  it('a repeated claim waits on the request already made', async () => {
    const locks = stubWebLocks();
    const first = claimDocumentLock(A);
    expect(claimDocumentLock(A)).toBe(first);
    expect(await first).toBe(true);
    await locks.settle();
    expect(locks.held()).toEqual([lock(A)]);
  });

  it('releaseDocumentLock lets go of the lock held', async () => {
    const locks = stubWebLocks();
    await claimDocumentLock(A);
    releaseDocumentLock();
    await locks.settle();
    expect(locks.held()).toEqual([]);
  });

  it('without Web Locks (an insecure context) every claim is ours', async () => {
    vi.stubGlobal('navigator', {});
    expect(await claimDocumentLock(A)).toBe(true);
  });
});
