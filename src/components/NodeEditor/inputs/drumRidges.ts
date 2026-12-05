/**
 * The ROLLING SWITCH a number box is drawn as (DragNumberInput; owner,
 * 2026-12-04, from a sketch): a drum standing on end, seen from the front,
 * whose middle is hidden behind the flat plate the number is printed on. Only
 * the drum's two sides show, as bands of ridges that crowd toward its outline
 * the way the ridges of a real cylinder do. Turning the drum slides them, and a
 * ridge that reaches the plate's edge goes BEHIND the plate — so a ridge never
 * crosses the number, whatever the turn.
 *
 * Pure: DragNumberInput draws what this returns. The sides keep the width the
 * ◂ ▸ step arrows had, so no node changes size (drumRidges.test.ts).
 */

/** Degrees between two ridges around the drum. */
export const RIDGE_PITCH_DEG = 15;

/** Where each band starts and ends, in degrees from the drum's front: the
 *  plate's edge at 15°, the drawn outline at 75°. The outline sits short of
 *  the 90° silhouette so the outermost gap is still a gap — at 90° the last
 *  ridges pile into the border (the sketch's spacing is 75°'s). */
const PLATE_EDGE_DEG = 15;
const OUTLINE_DEG = 75;

/** Pointer travel (screen px) that turns the drum one ridge pitch while a drag
 *  scrubs. Geared, not rolled 1:1: at a drum this small, contact rolling would
 *  pass more than a pitch between two pointer events and the ridges would
 *  strobe backwards. Screen px like the drag's own steps (one per 10 px), so
 *  the zoom changes neither. */
export const DRAG_PX_PER_RIDGE = 24;

/** How far a press on a side turns the drum, in pitches: a third, so the
 *  ridges visibly move ONE way (half a pitch would read as either way). */
export const PRESS_TURN = 1 / 3;

const rad = (deg: number) => (deg * Math.PI) / 180;

/**
 * Where the ridges of one side band are, for a drum turned `turn` ridge
 * pitches (a whole pitch is the same picture again; a non-finite turn is the
 * resting one). Fractions of the band's width from its LEFT edge, ascending.
 * `side` −1 is the left band (its outline at 0, the plate at 1), +1 the right
 * (the plate at 0, its outline at 1).
 *
 * A positive turn moves the drum's face to the RIGHT — the way a drag to the
 * right raises the value — so on the left band the ridges travel toward the
 * plate and slip behind it, and on the right band they come out from behind it
 * and travel to the outline. A ridge ON an edge is left out: the outline and
 * the plate's edge are drawn as lines of their own.
 */
export function ridgeFractions(turn: number, side: -1 | 1): number[] {
  const phase = Number.isFinite(turn) ? turn - Math.floor(turn) : 0;
  const lo = side < 0 ? -OUTLINE_DEG : PLATE_EDGE_DEG;
  const hi = side < 0 ? -PLATE_EDGE_DEG : OUTLINE_DEG;
  const sinLo = Math.sin(rad(lo));
  const span = Math.sin(rad(hi)) - sinLo;
  const out: number[] = [];
  for (let k = Math.floor(lo / RIDGE_PITCH_DEG) - 1; k <= Math.ceil(hi / RIDGE_PITCH_DEG); k++) {
    const deg = (k + phase) * RIDGE_PITCH_DEG;
    if (deg <= lo + 1e-6 || deg >= hi - 1e-6) continue;
    out.push((Math.sin(rad(deg)) - sinLo) / span);
  }
  return out;
}
