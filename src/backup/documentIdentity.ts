/**
 * Which DOCUMENT this tab is working on — the identity the shader backups key
 * their records by (src/backup/shaderBackups.ts). A LEAF: the store's graph
 * save imports `persistDocumentId`, so nothing here may reach the store.
 *
 * The id is minted when a document becomes current (NEW, Open, a lesson …)
 * and stored under `fs:documentId` by the SAME synchronous step that writes
 * `fs:graph` (`saveGraph`), never on its own: a reload must find the id of
 * the graph it restores (only the crash screen REMOVES it, src/CrashScreen.tsx). Written apart, two tabs mixed them up — tab B's id
 * beside tab A's graph, and A's next session then overwrote B's backup.
 *
 * A study session's documents carry `study-` (never backed up, and a leftover
 * one found by a later normal session stays out of the backups too: on a lab
 * machine it is a participant's shader).
 *
 * Two tabs never write one record: a tab holds the Web Lock `fs:doc:<id>` for
 * as long as that document is its current one, and a tab that boots onto an
 * id another live tab holds takes a fresh id instead (`claimDocumentLock`).
 */

export const DOCUMENT_ID_KEY = 'fs:documentId';
const STUDY_PREFIX = 'study-';

/** A document id: lowercase letters, digits and dashes (a UUID fits). */
export const DOCUMENT_ID_RE = /^[0-9a-z-]{8,64}$/;

export function isDocumentId(v: unknown): v is string {
  return typeof v === 'string' && DOCUMENT_ID_RE.test(v);
}

export function isStudyDocumentId(id: string): boolean {
  return id.startsWith(STUDY_PREFIX);
}

export function mintDocumentId(study: boolean): string {
  let core: string;
  try {
    core = crypto.randomUUID();
  } catch {
    // An insecure context (a LAN dev address) has no randomUUID.
    core = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  }
  return study ? `${STUDY_PREFIX}${core}` : core;
}

/** The stored id, validated — never coerced. Null when absent or not one. */
export function readStoredDocumentId(): string | null {
  try {
    const raw = localStorage.getItem(DOCUMENT_ID_KEY);
    return isDocumentId(raw) ? raw : null;
  } catch {
    return null;
  }
}

let current: string | null = null;

export function currentDocumentId(): string | null {
  return current;
}

export function setCurrentDocumentId(id: string | null): void {
  current = id;
}

/** Called by the graph save, beside `fs:graph`. A no-op until backups started. */
export function persistDocumentId(): void {
  if (current === null) return;
  try {
    localStorage.setItem(DOCUMENT_ID_KEY, current);
  } catch {
    /* quota / private mode: the graph save reports that */
  }
}

/* ── the two-tab lock ─────────────────────────────────────────────────── */

const lockName = (id: string) => `fs:doc:${id}`;

/** The lock this tab holds: its current document's, once granted. */
let held: { id: string; release: () => void } | null = null;
/** The id the LATEST claim asked for. A lock granted for any other is let go at once. */
let wanted: string | null = null;
/** Claims still waiting for the browser's answer, by id: a repeat waits on the same request. */
const pending = new Map<string, Promise<boolean>>();

function locksApi(): LockManager | null {
  try {
    return typeof navigator !== 'undefined' && navigator.locks ? navigator.locks : null;
  } catch {
    return null;
  }
}

/**
 * Hold `fs:doc:<id>` for this tab, letting go of the previous document's.
 * Resolves false only when another live tab holds it; true when it is ours,
 * or when the browser has no Web Locks (an insecure context) — then two tabs
 * may share a record, which is what every tab did before backups existed.
 *
 * The previous lock is let go only once the new one is GRANTED, never at the
 * claim. A release takes effect a step later in the browser, so a claim that
 * let go first and was then followed, in the same task, by a claim of that
 * very id — a restore that failed putting its document back — asked for a lock
 * still held, was told another tab had it, and gave the document a new id.
 * Holding on until the grant, that claim finds the lock its own. A claim
 * overtaken by a later one lets its lock go as it arrives, so no grant is kept
 * for a document that is no longer current.
 */
export function claimDocumentLock(id: string): Promise<boolean> {
  wanted = id;
  if (held?.id === id) return Promise.resolve(true);
  const asked = pending.get(id);
  if (asked) return asked;
  const locks = locksApi();
  if (!locks) return Promise.resolve(true);
  const claim = new Promise<boolean>((resolve) => {
    locks
      .request(lockName(id), { ifAvailable: true }, (lock) => {
        pending.delete(id);
        if (!lock) {
          resolve(false);
          return undefined;
        }
        if (wanted !== id) {
          // Overtaken while it waited: returning lets it go at once.
          resolve(true);
          return undefined;
        }
        return new Promise<void>((release) => {
          const previous = held;
          held = { id, release };
          previous?.release();
          resolve(true);
        });
      })
      .catch(() => {
        pending.delete(id);
        resolve(true);
      });
  });
  pending.set(id, claim);
  return claim;
}

/**
 * Let go of this tab's document lock and forget every claim: the backups
 * stopping (`stopShaderBackups`: the crash screen, and the suites, where a
 * later file in the worker would otherwise inherit the lock).
 */
export function releaseDocumentLock(): void {
  held?.release();
  held = null;
  wanted = null;
  pending.clear();
}
