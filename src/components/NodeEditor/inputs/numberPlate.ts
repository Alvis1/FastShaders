import { formatFieldNumber } from '@/utils/numberField';

/**
 * What the rolling switch's PLATE prints (DragNumberInput; owner, 2026-12-04:
 * "when released then round out visually to 0.0. But if rounded then show a
 * tooltip with the original unrounded value").
 *
 * At rest a number is shown with ONE decimal — `0.0`, `1.0`, `-0.5` — or none
 * where a whole number stands on a whole-number field (a whole `step`: Int,
 * degrees, a count: `4`, never `4.0`; a typed 12.5 there still reads `12.5`),
 * so the plate keeps one width and the roller around it never grows. A figure
 * that rounding changed carries its exact value as a tooltip (`exact`, six
 * places: the `<Points>` convention). While a drag runs, and after a press on a
 * side until the pointer leaves the box (owner, 2026-12-04: "show the extra
 * decimal after a press until the pointer leaves" — one decimal would print
 * 0.5 − 0.05 as `0.5` again, a press that seemed to do nothing), the plate
 * shows at least as many places as the step moves by (`minPlaces`), and only
 * the plate widens for them.
 *
 * One exception, so a value never reads as something it is not: a NONZERO
 * value that one place would print as zero keeps places up to its first
 * significant digit (at most `MAX_PLACES`, where the edit box opens too) — an
 * SDF Output's epsilon of 0.001 reads `0.001`, never `0.0`.
 *
 * Pure: the node tests pin it (numberPlate.test.ts).
 */

/** The most places a resting plate ever prints — DragNumberInput's edit box opens at the same 4. */
export const MAX_PLACES = 4;

/** The tooltip's places for a rounded figure — `<Points>`' six. */
const EXACT_PLACES = 6;

/** A whole-number field: its step is a whole number (Int, degrees, a count). */
function wholeStep(step: number): boolean {
  return Number.isInteger(step) && step >= 1;
}

/** The places a resting plate prints `value` with (see the header). */
export function restPlaces(value: number, step: number): number {
  const places = wholeStep(step) && Number.isInteger(value) ? 0 : 1;
  if (!Number.isFinite(value) || value === 0 || Number(value.toFixed(places)) !== 0) return places;
  // A nonzero value one place prints as zero: places up to its FIRST
  // significant digit (0.005 → `0.005`; stopping at the first nonzero print
  // would have rounded it up to `0.01`).
  return Math.min(MAX_PLACES, Math.max(places, -Math.floor(Math.log10(Math.abs(value)))));
}

/**
 * `value` printed with exactly `places` decimals (`1.0`, `0.50`), never as
 * `-0.0`; EMPTY for a non-finite value, as the edit box opens — a junk stored
 * number must not read as a real one (utils/numberField.ts).
 */
export function fixedText(value: number, places: number): string {
  if (!Number.isFinite(value)) return '';
  const p = Math.min(20, Math.max(0, Math.floor(places)));
  const s = value.toFixed(p);
  return Number(s) === 0 ? (0).toFixed(p) : s;
}

export interface PlateText {
  /** What the plate prints at rest. */
  text: string;
  /** The places it was printed with (a drag shows at least as many). */
  places: number;
  /** The printed figure is not the stored number — the tooltip says what is. */
  rounded: boolean;
  /** The stored number, six places at most; equal to `text` when nothing was rounded. */
  exact: string;
}

/**
 * The plate for `value` on a field stepping by `step`: the resting rule, with
 * at least `minPlaces` places (a drag's, or a press's — the step's places).
 * `rounded` and `exact` describe the text actually printed, so a figure the
 * step's places still round (an imported 0.4036 on a 0.1 step) keeps its
 * tooltip.
 */
export function plateText(value: number, step: number, minPlaces = 0): PlateText {
  if (!Number.isFinite(value)) return { text: '', places: 0, rounded: false, exact: '' };
  const atLeast = Number.isFinite(minPlaces) ? Math.min(20, Math.max(0, Math.floor(minPlaces))) : 0;
  const places = Math.max(restPlaces(value, step), atLeast);
  const text = fixedText(value, places);
  // Relative slack, as formatPoints has it: a figure exact in decimal is rarely
  // exact in binary (0.1 + 0.2), and float noise must not earn a tooltip.
  const rounded = Math.abs(value - Number(text)) > 1e-9 * Math.max(1, Math.abs(value));
  if (!rounded) return { text, places, rounded, exact: text };
  // Below six places the figure is the number's own text (1e-7), never a "0".
  const six = formatFieldNumber(value, EXACT_PLACES);
  return { text, places, rounded, exact: Number(six) === 0 ? String(value) : six };
}
