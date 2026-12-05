import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MAX_PLACES, fixedText, plateText, restPlaces } from './numberPlate';

/**
 * What the rolling switch's plate prints (owner, 2026-12-04: "when released
 * then round out visually to 0.0. But if rounded then show a tooltip with the
 * original unrounded value"). Pure rule here; DragNumberInput's use of it is
 * the source guard at the end.
 */

describe('the resting plate', () => {
  it('prints ONE decimal — "0.0" — and the exact number as the tooltip when that rounded it', () => {
    expect(plateText(0, 0.1)).toEqual({ text: '0.0', places: 1, rounded: false, exact: '0.0' });
    expect(plateText(1, 0.1)).toMatchObject({ text: '1.0', rounded: false });
    expect(plateText(0.5, 0.05)).toMatchObject({ text: '0.5', rounded: false });
    expect(plateText(-0.5, 0.1)).toMatchObject({ text: '-0.5', rounded: false });
    expect(plateText(0.25, 0.05)).toEqual({ text: '0.3', places: 1, rounded: true, exact: '0.25' });
    expect(plateText(12.345, 0.1)).toEqual({ text: '12.3', places: 1, rounded: true, exact: '12.345' });
    expect(plateText(1 / 3, 0.1)).toEqual({ text: '0.3', places: 1, rounded: true, exact: '0.333333' });
  });

  it('never earns a tooltip for float noise, and never prints a negative zero', () => {
    expect(plateText(0.1 + 0.2, 0.1)).toMatchObject({ text: '0.3', rounded: false });
    expect(plateText(-0.04, 0.1).text).not.toBe('-0.0');
    expect(fixedText(-0.0001, 1)).toBe('0.0');
    expect(fixedText(-0, 2)).toBe('0.00');
  });

  it('prints a whole number bare on a whole-number field, and a fraction there as a fraction', () => {
    expect(plateText(4, 1)).toMatchObject({ text: '4', places: 0, rounded: false });
    expect(plateText(-90, 1)).toMatchObject({ text: '-90', rounded: false });
    expect(plateText(64, 1)).toMatchObject({ text: '64', rounded: false });
    // A typed 12.5 in a degrees field, a uniform bound of 0.6 (step 1): never "13" / "1".
    expect(plateText(12.5, 1)).toMatchObject({ text: '12.5', rounded: false });
    expect(plateText(0.6, 1)).toMatchObject({ text: '0.6', rounded: false });
    // A non-whole step is never a whole-number field.
    expect(plateText(4, 0.5).text).toBe('4.0');
  });

  it('never prints a NONZERO value as zero: it keeps places up to its first digit (an SDF epsilon)', () => {
    expect(plateText(0.001, 0.001)).toMatchObject({ text: '0.001', rounded: false });
    expect(plateText(0.005, 0.005)).toMatchObject({ text: '0.005', rounded: false });
    expect(plateText(0.04, 0.01)).toMatchObject({ text: '0.04', rounded: false });
    expect(plateText(-0.0025, 0.001)).toEqual({ text: '-0.003', places: 3, rounded: true, exact: '-0.0025' });
    // At most MAX_PLACES, where the edit box opens too — the tooltip still says what is stored.
    expect(MAX_PLACES).toBe(4);
    expect(restPlaces(0.00001, 0.1)).toBe(MAX_PLACES);
    expect(plateText(0.00001, 0.1)).toMatchObject({ text: '0.0000', rounded: true, exact: '0.00001' });
    expect(plateText(1e-7, 0.1).exact).toBe('1e-7');
  });

  it('is EMPTY for a junk stored number, as the edit box opens — never a real-looking 0', () => {
    for (const v of [NaN, Infinity, -Infinity]) expect(plateText(v, 0.1)).toEqual({ text: '', places: 0, rounded: false, exact: '' });
    expect(fixedText(NaN, 2)).toBe('');
  });

  it('a drag prints exactly the places it is asked for (the step\'s), so the digits do not jitter', () => {
    expect(fixedText(0.5, 2)).toBe('0.50');
    expect(fixedText(1.25, 2)).toBe('1.25');
    expect(fixedText(3, 0)).toBe('3');
  });

  it('shows at least the places a drag or a press asks for, and judges the tooltip on what it shows', () => {
    // A press on a 0.05 field (owner, 2026-12-04): 0.5 − 0.05 reads 0.45, never `0.5` again.
    expect(plateText(0.45, 0.05)).toMatchObject({ text: '0.5', rounded: true, exact: '0.45' });
    expect(plateText(0.45, 0.05, 2)).toEqual({ text: '0.45', places: 2, rounded: false, exact: '0.45' });
    expect(plateText(0.5, 0.05, 2)).toMatchObject({ text: '0.50', rounded: false });
    // The step's places can still round a figure nobody stepped to: its tooltip stays.
    expect(plateText(0.4036, 0.1, 1)).toEqual({ text: '0.4', places: 1, rounded: true, exact: '0.4036' });
    // Never FEWER places than at rest: a fraction on a whole step, a small value's first digit.
    expect(plateText(12.5, 1, 0).text).toBe('12.5');
    expect(plateText(0.001, 0.1, 1).text).toBe('0.001');
    // Junk asked for is nothing asked for.
    expect(plateText(0.45, 0.05, Number.NaN).text).toBe('0.5');
    expect(plateText(0.45, 0.05, -3).text).toBe('0.5');
  });

  it('every printed figure is a number the field reads back', () => {
    for (let k = -40; k <= 40; k++) {
      for (const v of [k / 7, k * 0.05, k * 1e-3, k * 12.5]) {
        const { text, exact } = plateText(v, 0.1);
        expect(Number.isFinite(Number(text)), `${v} → ${text}`).toBe(true);
        expect(Number.isFinite(Number(exact)), `${v} → ${exact}`).toBe(true);
      }
    }
  });
});

describe('DragNumberInput prints the plate rule', () => {
  const src = readFileSync(join(__dirname, 'DragNumberInput.tsx'), 'utf8');

  it('rests on plateText, drags and presses on the step\'s places, and puts the exact value in the tooltip only at rest', () => {
    expect(src).toContain('const plate = plateText(value, step, stepChip ? stepChip.decimals : pressPlaces ?? 0);');
    expect(src).toContain('<span className="drag-num__plate">{plate.text}</span>');
    expect(src).toMatch(/const tip = editing \|\| dragging\s*\? undefined\s*: plate\.rounded/);
    expect(src).toContain('title={tip}');
  });

  it('a press shows the step\'s places until the pointer leaves the box (owner, 2026-12-04)', () => {
    // Set by a press that CHANGED the value — never at a bound.
    const press = src.slice(src.indexOf('const pressSide = useCallback('), src.indexOf('const onRootLeave'));
    expect(press).toMatch(/if \(next === value\) return;[\s\S]*setPressPlaces\(stepDecimals\(step, 0\)\);/);
    // Ended by the pointer leaving the box — a finger's lift excepted, since a
    // finger "leaves" as it lifts — and by a press anywhere else.
    expect(src).toContain('onPointerLeave={onRootLeave}');
    expect(src).toContain("if (e.pointerType !== 'touch') setPressPlaces(null);");
    expect(src).toContain("window.addEventListener('pointerdown', onPressElsewhere, true);");
    expect(src).toContain("return () => window.removeEventListener('pointerdown', onPressElsewhere, true);");
    // A drag and an edit end them: each prints its own places.
    const edit = src.slice(src.indexOf('const startEdit = useCallback('), src.indexOf('const commitEdit'));
    const down = src.slice(src.indexOf('const onPointerDown = useCallback('), src.indexOf('const onPointerCancel'));
    expect(edit).toContain('setPressPlaces(null);');
    expect(down).toContain('setPressPlaces(null);');
  });
});
