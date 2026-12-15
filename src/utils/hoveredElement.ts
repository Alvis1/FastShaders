/**
 * The element the MOUSE is over, app-wide — a LEAF: no store, no React.
 *
 * Read by the undo key (hooks/useSyncEngine.ts, `undoKeyGoesToField`), which
 * the mouse decides rather than the focus. ONE capture `pointerover` listener
 * on the window, installed on first use: over the 3D view the answer is the
 * preview IFRAME (the parent sees nothing inside it), and once the pointer
 * leaves the window it is `null` — unknown, so the focus decides.
 */

let hovered: Element | null = null;
let installed = false;

function onOver(e: PointerEvent): void {
  hovered = e.target instanceof Element ? e.target : null;
}

function onOut(e: PointerEvent): void {
  if (e.relatedTarget == null) hovered = null;
}

/** Start tracking (idempotent). */
export function trackHoveredElement(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('pointerover', onOver, true);
  window.addEventListener('pointerout', onOut, true);
}

/** The element under the mouse, `null` when unknown. Detached ones read as unknown. */
export function hoveredElement(): Element | null {
  return hovered && hovered.isConnected ? hovered : null;
}
