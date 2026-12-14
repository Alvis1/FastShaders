/**
 * Whether the "Galea needs the desktop app" notice is open. A LEAF: session
 * state outside the store, so opening a notice is never an edit, an undo entry
 * or part of a saved document.
 *
 * Raised by ONE gesture: a click on the Galea node's arm light in a build that
 * cannot stream (every web build and the embed). Drawn by
 * components/Modals/GaleaDesktopModal.tsx.
 */

let open = false;
const listeners = new Set<() => void>();

function set(next: boolean): void {
  if (next === open) return;
  open = next;
  for (const l of listeners) l();
}

export function showGaleaDesktopNotice(): void {
  set(true);
}

export function hideGaleaDesktopNotice(): void {
  set(false);
}

/** useSyncExternalStore subscribe. */
export function subscribeGaleaNotice(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** useSyncExternalStore snapshot. */
export function galeaDesktopNoticeOpen(): boolean {
  return open;
}
