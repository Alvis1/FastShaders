/**
 * The number box the MOUSE is over, and the arrow keys it takes (owner,
 * 2026-12-07; DragNumberInput, the step is dragNumberStep.ts
 * `arrowNumberStep`). A LEAF: no store, no React.
 *
 * A box registers itself on pointerenter (never for a touch, which cannot
 * hover) and leaves on pointerleave or unmount. ONE window capture listener
 * hands it the keys it `wants`, stopped there so React Flow's own node handler
 * never also moves the selection. useKeyboardNav's listener is a window
 * capture one REGISTERED FIRST, so it runs before this one and must stand down
 * by asking `numberKeyTaken` — or a focused node moved AND its hovered number
 * changed on the same press.
 */

export interface HoveredNumberBox {
  /** Whether this box takes this key now (a bare arrow, not editing, no text control focused…). */
  wants(e: KeyboardEvent): boolean;
  take(e: KeyboardEvent): void;
  /** An arrow was released: the key run is over. */
  keyUp(): void;
}

let current: HoveredNumberBox | null = null;
let installed = false;

function onKeyDown(e: KeyboardEvent): void {
  const box = current;
  if (!box || !box.wants(e)) return;
  e.preventDefault();
  e.stopPropagation();
  box.take(e);
}

function onKeyUp(e: KeyboardEvent): void {
  if (e.key.startsWith('Arrow')) current?.keyUp();
}

function install(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
}

export function hoverNumberBox(box: HoveredNumberBox): void {
  current = box;
  install();
}

export function leaveNumberBox(box: HoveredNumberBox): void {
  if (current === box) current = null;
}

/** True when the hovered number box takes this key (useKeyboardNav's stand-down). */
export function numberKeyTaken(e: KeyboardEvent): boolean {
  return current?.wants(e) ?? false;
}
