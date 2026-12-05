import { useCallback, useRef } from 'react';
import { fullscreenElement } from '@/components/inputs/colorPickerModel';

/**
 * A modal dialog keeps the keyboard and the pointer: while it is open,
 * everything OUTSIDE it is inert — no focus, no Tab stop, no pointer. A dialog
 * attaches the returned ref to its outermost element, the backdrop:
 *
 *     const inertOutside = useInertOutside();
 *     …<div ref={inertOutside} className="csv-import-modal__backdrop">
 *
 * The hold lives as long as that element is in the page, so a dialog that
 * renders only while open (every one here) needs nothing else, and one that
 * moves (into the fullscreened 3D view and back) is held again where it lands.
 *
 * "Outside" is every element beside the backdrop or beside one of its
 * ancestors, up to `<body>`'s children, as they are when the dialog opens. So
 * it holds wherever the dialog is drawn: a portal on `document.body` (`#root`
 * and the other portals go inert), inside the fullscreened 3D view (the view's
 * own controls and the whole app around it), or inside the app (the CSV and
 * limit dialogs). An element that was already inert is left to its owner, and
 * one added later — a list or popover the dialog itself put on `<body>` —
 * stays live.
 *
 * Dialogs overlap (Details over the consent, the intro right after Agree, the
 * picture question over a drop), so ONE stack decides: the newest dialog that
 * can be SEEN is in charge. Everything outside it is inert, the other open
 * dialogs too, and the one under it wakes when it closes. While an element is
 * fullscreen only that element's subtree is drawn, so a dialog outside it
 * (the CSV and limit dialogs live in the app, not in the view) is not in
 * charge until fullscreen ends — otherwise the view would freeze around a
 * question nobody can see.
 *
 * Tab walked out of every dialog until 2026-12-04: from the consent to EXPORT
 * (a package with no consent record), from the intro into the toolbar, and
 * from New into the canvas behind it (26 of 30 presses).
 */

interface Hold {
  readonly el: HTMLElement;
  /** What was outside the dialog when it opened. */
  readonly outside: readonly HTMLElement[];
}

const holds: Hold[] = [];
/** The elements a hold made inert: the only ones a release may wake. */
const madeInert = new Set<HTMLElement>();
/** The document whose fullscreen changes re-settle the holds, while any is held. */
let followed: Document | null = null;

/** Every element beside `el` or beside one of its ancestors, up to `<body>`'s children. */
export function outsideOf(el: Element): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (let node: Element = el; node.parentElement; node = node.parentElement) {
    const parent: Element = node.parentElement;
    for (const sibling of Array.from(parent.children)) {
      // `inert` is an HTMLElement property: an SVG sibling has none to set.
      if (sibling !== node && typeof (sibling as HTMLElement).inert === 'boolean') out.push(sibling as HTMLElement);
    }
    if (parent.tagName === 'BODY') break;
  }
  return out;
}

/** The hold in charge: the newest whose dialog can be seen — inside the
 *  fullscreen element while one is fullscreen, anywhere otherwise. */
export function holdInCharge<H extends { readonly el: Node }>(
  list: readonly H[],
  fullscreen: { contains(node: Node | null): boolean } | null,
): H | undefined {
  for (let i = list.length - 1; i >= 0; i--) {
    if (!fullscreen || fullscreen.contains(list[i].el)) return list[i];
  }
  return undefined;
}

function settle(): void {
  const top = holdInCharge(holds, typeof document === 'undefined' ? null : fullscreenElement());
  const want = new Set<HTMLElement>();
  if (top) {
    for (const e of top.outside) if (e.isConnected && !e.contains(top.el)) want.add(e);
    // Every other open dialog, including one that opened later but cannot be
    // seen (a limit notice raised under the fullscreened view): Tab would
    // otherwise reach a question that is not on screen.
    for (const h of holds) {
      if (h !== top && h.el.isConnected && !h.el.contains(top.el) && !top.el.contains(h.el)) want.add(h.el);
    }
  }
  for (const e of madeInert) {
    if (want.has(e)) continue;
    e.inert = false;
    madeInert.delete(e);
  }
  for (const e of want) {
    if (madeInert.has(e) || e.inert) continue;
    e.inert = true;
    madeInert.add(e);
  }
  followFullscreen(holds.length > 0);
}

function followFullscreen(on: boolean): void {
  if (on && !followed && typeof document !== 'undefined') {
    followed = document;
    followed.addEventListener('fullscreenchange', settle);
    followed.addEventListener('webkitfullscreenchange', settle);
  } else if (!on && followed) {
    followed.removeEventListener('fullscreenchange', settle);
    followed.removeEventListener('webkitfullscreenchange', settle);
    followed = null;
  }
}

/** Hold everything outside `el` inert (while it is the dialog in charge); the
 *  returned release lets go once — a second call does nothing. */
export function holdInertOutside(el: HTMLElement): () => void {
  const hold: Hold = { el, outside: outsideOf(el) };
  holds.push(hold);
  settle();
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    holds.splice(holds.indexOf(hold), 1);
    settle();
  };
}

/** A ref for a modal dialog's outermost element (its backdrop): everything
 *  outside that element is inert while it is in the page. One element at a
 *  time — the ref follows the element it was last attached to. */
export function useInertOutside(): (el: HTMLElement | null) => void {
  const release = useRef<(() => void) | null>(null);
  return useCallback((el: HTMLElement | null) => {
    release.current?.();
    release.current = el ? holdInertOutside(el) : null;
  }, []);
}
