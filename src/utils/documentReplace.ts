/**
 * "The document on the canvas is about to be REPLACED" — the ONE chokepoint the
 * shader backups (src/backup/shaderBackups.ts) hang off. A LEAF: the store and
 * engine/projectImport.ts call it, and neither may import the backup module
 * (it reads the store and builds the project block through exportShader.ts,
 * which would close an import cycle — the reason `announceTutorialTakeover`
 * re-spells its event literal).
 *
 * Every path that throws the current graph away for another one calls
 * `beforeDocumentReplaced` FIRST, before its first store or storage write:
 * `newGraph`, the lesson takeover, `applyProjectToStore` (every Open, Import,
 * zip, Work-folder open, GLB restore), a bare script's import, Mesh with
 * Materials, a splat's Clear graph and a backup's own restore. A subscription
 * that saw `documentEpoch` move would run too late — `applyProjectToStore`
 * rewrites the tuned uniforms and drops the model before the epoch moves, so
 * a snapshot taken there pairs the old graph with the new file's settings.
 * `documentReplace.test.ts` holds every one of those functions to the call.
 *
 * ONE replacement per task: a backup's restore calls it and then goes through
 * `applyProjectToStore`, which calls it again — the second call, in the same
 * synchronous run, would see a document half replaced. So the first call wins
 * and later ones are ignored until a microtask has passed.
 *
 * The zip import and the GLB restore do NOT call it themselves: their model
 * swap is the import's first write (`importShaderText`'s `beforeWrite`), made
 * after this call and after the file has been read whole — so a file that
 * throws while it is read leaves the model, the canvas and the backups'
 * document as they were.
 */

export type DocumentReplaceReason =
  | 'new'
  | 'import'
  | 'restore'
  | 'model-materials'
  | 'splat'
  | 'lesson';

export interface DocumentReplaceHook {
  /** Synchronous: snapshot the outgoing document now, before anything is written. */
  beforeReplace(reason: DocumentReplaceReason): void;
  /** The incoming graph lands later (a bare script's code→graph pass). */
  graphArrivesLater(): void;
}

let hook: DocumentReplaceHook | null = null;
let replacing = false;

/** Installed once by the backup module at boot; null in tests, the embed and node-editor.html. */
export function setDocumentReplaceHook(next: DocumentReplaceHook | null): void {
  hook = next;
}

export function beforeDocumentReplaced(reason: DocumentReplaceReason): void {
  if (replacing) return;
  replacing = true;
  queueMicrotask(() => { replacing = false; });
  if (!hook) return;
  // A backup must never break the replacement the user asked for.
  try {
    hook.beforeReplace(reason);
  } catch (e) {
    console.warn('[backups] the outgoing shader could not be kept', e);
  }
}

/** A bare script's import: its graph arrives with the code→graph pass, not now. */
export function documentGraphArrivesLater(): void {
  try {
    hook?.graphArrivesLater();
  } catch {
    /* see beforeDocumentReplaced */
  }
}
