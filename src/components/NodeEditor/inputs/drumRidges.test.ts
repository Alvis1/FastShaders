import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DRAG_PX_PER_RIDGE, PRESS_TURN, ridgeFractions } from './drumRidges';

/**
 * The rolling switch a number box is drawn as (owner, 2026-12-04, from a
 * sketch: "the stripes animate like it would be rolled but they do not roll in
 * front of the numbers, the area is always clear"). The geometry is pure, so
 * the promises are pinned here; the CSS half — a box that never clips its own
 * shadow, sides that keep the arrows' widths, a roller that never grows while
 * its plate may (the owner's second pass, same day) — is read from the
 * stylesheet.
 */

const TURNS = Array.from({ length: 241 }, (_, i) => -3 + i / 40); // −3 … +3 pitches

describe('the drum\'s ridges', () => {
  it('rest as the sketch draws them: three ridges a side, mirrored, crowding toward the outline', () => {
    const left = ridgeFractions(0, -1);
    const right = ridgeFractions(0, 1);
    expect(left).toHaveLength(3);
    expect(right).toHaveLength(3);
    // Mirror images of each other.
    right.forEach((f, i) => expect(f).toBeCloseTo(1 - left[left.length - 1 - i], 9));
    // Gaps grow from the outline (left band's 0) toward the plate (its 1).
    const gaps = [left[0], left[1] - left[0], left[2] - left[1], 1 - left[2]];
    for (let i = 1; i < gaps.length; i++) expect(gaps[i]).toBeGreaterThan(gaps[i - 1]);
  });

  it('never leave their band, whatever the turn — so nothing ever crosses the number', () => {
    for (const turn of TURNS) {
      for (const side of [-1, 1] as const) {
        const f = ridgeFractions(turn, side);
        expect(f.length).toBeLessThanOrEqual(4);
        expect(f.length).toBeGreaterThanOrEqual(3);
        for (const x of f) {
          expect(x).toBeGreaterThan(0);
          expect(x).toBeLessThan(1);
        }
        expect([...f].sort((a, b) => a - b)).toEqual(f);
      }
    }
  });

  it('roll RIGHT as the turn grows (a drag to the right raises the value)', () => {
    for (const turn of TURNS) {
      for (const side of [-1, 1] as const) {
        const a = ridgeFractions(turn, side);
        const b = ridgeFractions(turn + 0.01, side);
        // A ridge that stays in view moves right: match each ridge of `b` to the
        // nearest one of `a` on its left.
        for (const x of b) {
          const from = a.filter((y) => y < x).pop();
          if (from !== undefined) expect(x - from).toBeLessThan(0.08);
        }
      }
    }
  });

  it('show the same picture after a whole pitch, and at rest for a non-finite turn', () => {
    for (const turn of [0, 0.25, 0.5, 0.9]) {
      for (const side of [-1, 1] as const) {
        const a = ridgeFractions(turn, side);
        const b = ridgeFractions(turn + 1, side);
        expect(b).toHaveLength(a.length);
        b.forEach((x, i) => expect(x).toBeCloseTo(a[i], 9));
      }
    }
    expect(ridgeFractions(Number.NaN, 1)).toEqual(ridgeFractions(0, 1));
    expect(ridgeFractions(Number.POSITIVE_INFINITY, -1)).toEqual(ridgeFractions(0, -1));
  });

  it('turn visibly one way per press, and slowly enough under a drag not to strobe', () => {
    // A third of a pitch reads as one direction; a half would read as either.
    expect(PRESS_TURN).toBeGreaterThan(0);
    expect(PRESS_TURN).toBeLessThan(0.5);
    // A pointer event a few px apart must move the drum well under half a pitch.
    expect(8 / DRAG_PX_PER_RIDGE).toBeLessThan(0.5);
  });
});

describe('DragNumberInput.css — a switch that never grows', () => {
  const css = readFileSync(join(__dirname, 'DragNumberInput.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rule = (selector: string): string => {
    const at = css.indexOf(`${selector} {`);
    expect(at, `${selector} is gone`).toBeGreaterThanOrEqual(0);
    return css.slice(at, css.indexOf('}', at));
  };

  it('never clips: the shadow hangs below the box, and a wide plate stands in front of the sides', () => {
    expect(rule('.drag-num')).not.toMatch(/overflow\s*:/);
    expect(rule('.drag-num')).toMatch(/position:\s*relative/);
    expect(rule('.drag-num__value')).not.toMatch(/overflow\s*:/);
    // In FRONT of the ridged sides — and that z-index stays inside the switch.
    expect(rule('.drag-num__plate')).toMatch(/z-index:\s*1/);
    expect(rule('.drag-num')).toMatch(/isolation:\s*isolate/);
  });

  it('keeps the step arrows\' widths for its sides', () => {
    expect(rule('.drag-num__side')).toMatch(/width:\s*16px/);
    expect(rule('.drag-num--compact .drag-num__side')).toMatch(/width:\s*6px/);
    expect(rule('.drag-num--small .drag-num__side')).toMatch(/width:\s*6px/);
    const touch = css.slice(css.indexOf('@media (pointer: coarse)'));
    expect(touch).toMatch(/\.drag-num:not\(\.drag-num--compact\):not\(\.drag-num--small\) \.drag-num__side \{\s*width:\s*28px;/);
    expect(touch).toMatch(/\.drag-num--compact \.drag-num__side,\s*\.drag-num--small \.drag-num__side \{\s*width:\s*10px;/);
  });

  it('never extends the ROLLER, only the plate (owner, 2026-12-04)', () => {
    // The slot is a SET width on a node and the rest of a fixed box elsewhere: nothing in it sizes the roller.
    expect(rule('.drag-num__value')).toMatch(/min-width:\s*0/);
    expect(rule('.drag-num--compact .drag-num__value')).toMatch(/width:\s*calc\(18px \* var\(--node-text-scale, 1\)\)/);
    // The plate: the slot plus its two edges at least, as wide as its text otherwise, centred so it overhangs both
    // sides alike — and never squeezed back into the slot.
    expect(rule('.drag-num__plate')).toMatch(/min-width:\s*calc\(100% \+ 2px\)/);
    expect(rule('.drag-num__plate')).toMatch(/flex:\s*none/);
    expect(rule('.drag-num__value')).toMatch(/justify-content:\s*center/);
  });

  it('casts a shallow shadow edge to edge, in the node shadows\' ink, with no blur', () => {
    expect(rule('.drag-num--compact')).toMatch(/--drum-shadow:\s*var\(--shadow-node-ink\)/);
    expect(rule('.drag-num__shadow')).toMatch(/fill:\s*var\(--drum-shadow\)/);
    // Edge to edge (owner, 2026-12-04): from the box's OUTER left edge, across its whole border box.
    expect(rule('.drag-num__shadow')).toMatch(/left:\s*-1px/);
    expect(rule('.drag-num__shadow')).toMatch(/width:\s*calc\(100% \+ 2px\)/);
    // An eighth of the box's height in every variant: shallower than the first cut's sixth (owner, "make the
    // shadow shallower"), a fuller curve than the second's twelfth ("slightly increase the bulge").
    expect(rule('.drag-num')).toMatch(/--drum-shadow-depth:\s*3px/);
    expect(rule('.drag-num')).toMatch(/height:\s*24px/);
    expect(rule('.drag-num--compact')).toMatch(/--drum-shadow-depth:\s*calc\(1\.5px \* var\(--node-text-scale, 1\)\)/);
    expect(rule('.drag-num--compact')).toMatch(/height:\s*calc\(12px \* var\(--node-text-scale, 1\)\)/);
    expect(rule('.drag-num--small')).toMatch(/--drum-shadow-depth:\s*2px/);
    expect(rule('.drag-num--small')).toMatch(/height:\s*16px/);
    expect(css).not.toMatch(/drop-shadow|blur\(/);
  });

  it('the Output\'s value column is one switch wide, sides and shadow shown', () => {
    const out = readFileSync(join(__dirname, '../nodes/OutputNode.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(out).not.toMatch(/\.drag-num__(side|shadow)[^{]*\{[^}]*display:\s*none/);
    // 2 × 6px sides + the outline's 2 × 1px + the 18px slot.
    expect(out).toMatch(/\.output-node__val \{[^}]*width:\s*calc\(14px \+ 18px \* var\(--node-text-scale, 1\)\)/);
  });
});
