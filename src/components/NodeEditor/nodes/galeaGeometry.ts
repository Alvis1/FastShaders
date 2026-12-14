/**
 * The Galea node's geometry — ONE module, no imports, read by every surface
 * that draws the node (soundGeometry.ts is its twin, and says why):
 *
 *   - GaleaNode.tsx          (the live canvas node)
 *   - NodePreviewCard.tsx    (GaleaCardContent, the palette tile and the
 *                             node-editor.html overview)
 *   - engine/layoutEngine    (the auto-layout footprint; a node-env module that
 *                             must not import a component)
 *
 * Layout: header, then a body holding the arm light with a small status dot
 * under it, and the output sockets down the RIGHT edge at the Sound node's
 * pitch. Nothing else is on the face: every choice lives in the settings menu.
 *
 * Unlike Sound the socket COUNT varies (the menu's Outputs lists choose which
 * of the 22 are drawn), so the body height is a function of that count. The
 * light and the dot never move: the body only grows downward, and never below
 * the height the four default sockets need. A socket's place depends only on
 * its INDEX among the drawn ones (table order), so ticking an output can move
 * the sockets below it — GaleaNode re-measures on the drawn set, and the wires
 * follow.
 *
 * Every `*_TOP` is a CENTRE in px from the top of the BODY (not the card), as
 * in soundGeometry.ts: the arm wrap and the handles carry
 * `transform: translateY(-50%)`.
 */

/** Outer card width, border-box. The Sound node's: the 40px light is the face. */
export const GALEA_W = 68;
/** Inner body width: GALEA_W minus the two 1.5px borders. */
export const GALEA_BODY_W = GALEA_W - 3;
/** Header strip height (node-base__header, single line): layout footprint. */
export const GALEA_HEADER_H = 18;

/** Centre of the first output socket. */
export const GALEA_OUT_FIRST = 12;
/** Distance between socket centres: the Sound node's, which keeps a 6px gap
 *  between sockets at the 12px coarse-pointer size. */
export const GALEA_OUT_PITCH = 18;
/** Body kept under the last socket's centre, so its disc stays inside the card
 *  at the coarse-pointer size (Sound keeps the same 8). */
export const GALEA_OUT_BOTTOM_PAD = 8;

/** How many sockets the node can ever draw: the output table's length. A count
 *  from anywhere else is clamped to it, so a height can never be unbounded. */
export const GALEA_MAX_OUTPUTS = 22;
/** How many sockets a fresh node draws (the four default outputs). */
export const GALEA_DEFAULT_OUTPUTS = 4;

/** Centre of the arm light (the circle is sized in ShaderNode.css, 40px). */
export const GALEA_BTN_TOP = 33;
/** Diameter of the status dot. */
export const GALEA_DOT_SIZE = 6;
/** Centre of the status dot, under the light. */
export const GALEA_DOT_TOP = 62;

/** The socket count as the geometry reads it: a whole number in 0…22. */
function clampCount(count: number): number {
  if (!Number.isFinite(count)) return 0;
  return Math.max(0, Math.min(GALEA_MAX_OUTPUTS, Math.floor(count)));
}

/** Centre of the i-th drawn output socket. */
export function galeaOutTop(index: number): number {
  return GALEA_OUT_FIRST + clampCount(index) * GALEA_OUT_PITCH;
}

/** The body height the socket column alone needs for `count` sockets. */
function columnHeight(count: number): number {
  const n = clampCount(count);
  return n === 0 ? 0 : galeaOutTop(n - 1) + GALEA_OUT_BOTTOM_PAD;
}

/**
 * The shortest body: what the four default sockets need. A node showing fewer
 * keeps this height, so the face (light and dot) always has the same room.
 */
export const GALEA_MIN_BODY_H = columnHeight(GALEA_DEFAULT_OUTPUTS);

/** Body height for a node drawing `count` output sockets. */
export function galeaBodyHeight(count: number): number {
  return Math.max(GALEA_MIN_BODY_H, columnHeight(count));
}
