import { describe, it, expect } from 'vitest';
import {
  distanceToLink,
  linkArrows,
  linkControlPoints,
  linkPath,
  paneSpaceTransform,
  viewportOf,
  pickLinkAt,
  rectCenter,
  LINK_ARROW_HALF,
  LINK_ARROW_MIN_ARC,
  LINK_HIT_RADIUS,
  type LinkWire,
  type RectLike,
} from './previewLinkGeometry';
import { ARROW_MAX, ARROW_MIN_ARC } from '@/components/NodeEditor/edges/bezierGeometry';

const rect = (left: number, top: number, right: number, bottom: number): RectLike => ({
  left, top, right, bottom,
});

/**
 * Read the curve back out of the DRAWN `d`. The same-curve pin below must
 * sample what `linkPath` actually wrote, never what `linkControlPoints`
 * returns — sampling the control points would test the hit test against
 * itself and pass with the two describing different curves.
 */
const parsePath = (d: string) => {
  const n = d.replace('M', '').replace('C', '').trim().split(/\s+/).map(Number);
  return { sx: n[0], sy: n[1], c1x: n[2], c1y: n[3], c2x: n[4], c2y: n[5], ex: n[6], ey: n[7] };
};

const cubicAt = (a: number, b: number, c: number, d: number, t: number): number => {
  const mt = 1 - t;
  return mt * mt * mt * a + 3 * mt * mt * t * b + 3 * mt * t * t * c + t * t * t * d;
};

describe('previewLinkGeometry', () => {
  describe('rectCenter', () => {
    it('returns the midpoint of a rect', () => {
      expect(rectCenter(rect(10, 20, 30, 60))).toEqual({ x: 20, y: 40 });
    });
  });

  describe('off-pane start (the Output node panned out of view)', () => {
    // The wire is deliberately NOT hidden when the Output node leaves the
    // canvas pane (see PreviewLink); the pane clips it instead. So the curve
    // must stay well-formed for start points far outside the visible box.
    it('keeps a finite, correctly-anchored curve for a start far off-screen', () => {
      const d = linkPath({ x: -4000, y: -2500 }, { x: 900, y: 400 });
      expect(d.startsWith('M -4000 -2500')).toBe(true);
      expect(d.endsWith('900 400')).toBe(true);
      expect(d).not.toMatch(/NaN|Infinity/);
    });

    it('still bows toward the preview when the node is off-screen to the RIGHT', () => {
      // dx < 0: control handles must flip sign, or the curve doubles back.
      const d = linkPath({ x: 3000, y: 200 }, { x: 900, y: 400 });
      const nums = d.match(/-?\d+(\.\d+)?/g)!.map(Number);
      const [sx, , c1x] = nums;
      expect(c1x).toBeLessThan(sx);
      expect(d).not.toMatch(/NaN|Infinity/);
    });
  });

  describe('linkPath', () => {
    it('starts at the start point and ends at the end point', () => {
      const d = linkPath({ x: 100, y: 200 }, { x: 500, y: 400 });
      expect(d.startsWith('M 100 200 ')).toBe(true);
      expect(d.endsWith(' 500 400')).toBe(true);
      expect(d).toContain('C');
    });

    it('bows the control handles outward along the horizontal span', () => {
      // start left of end: c1x > start.x, c2x < end.x (parse the C command)
      const d = linkPath({ x: 100, y: 0 }, { x: 500, y: 0 });
      const nums = d.replace('M', '').replace('C', '').trim().split(/\s+/).map(Number);
      // M sx sy  C c1x c1y c2x c2y  ex ey
      const [sx, , c1x, , c2x, , ex] = nums;
      expect(c1x).toBeGreaterThan(sx);
      expect(c2x).toBeLessThan(ex);
    });

    it('never loops on a short hop — the curve stays inside its own span', () => {
      // The reach used to floor at 40, so an Output parked within ~40px of the
      // rail overshot it and curled back, with a chevron sitting on the curl.
      // Half the span (the canvas wires' rule) cannot overshoot.
      for (const dx of [0, 6, 18, 39, 80]) {
        const p = parsePath(linkPath({ x: 300, y: 0 }, { x: 300 + dx, y: 160 }));
        for (let i = 0; i <= 32; i++) {
          const x = cubicAt(p.sx, p.c1x, p.c2x, p.ex, i / 32);
          expect(x, `dx ${dx}, t ${i / 32}`).toBeGreaterThanOrEqual(300 - 1e-9);
          expect(x, `dx ${dx}, t ${i / 32}`).toBeLessThanOrEqual(300 + dx + 1e-9);
        }
      }
    });

    it('reaches as far as a canvas wire does — half the horizontal span', () => {
      const { c1, c2 } = linkControlPoints({ x: 100, y: 0 }, { x: 500, y: 300 });
      expect(c1).toEqual({ x: 300, y: 0 });
      expect(c2).toEqual({ x: 300, y: 300 });
    });

    it('draws through the control points linkControlPoints reports', () => {
      // The two must not drift: the wire is hit-tested by arithmetic on these
      // control points, so a divergence makes it clickable where nothing is
      // drawn (and inert where it is).
      const start = { x: 120, y: 80 };
      const end = { x: 640, y: 420 };
      const { c1, c2 } = linkControlPoints(start, end);
      const p = parsePath(linkPath(start, end));
      expect([p.c1x, p.c1y, p.c2x, p.c2y]).toEqual([c1.x, c1.y, c2.x, c2.y]);
    });
  });

  describe('distanceToLink (the wire hit test)', () => {
    // The wire is not hit-tested by the DOM: it sits in the viewport's layer
    // under the wires and the node cards, where a hittable stroke would take
    // presses aimed at the pane; and isPointInStroke falls through the wire's
    // own stroke-dasharray gaps. So these numbers are the whole mechanism.

    it('reports ~0 for points sampled off the DRAWN path', () => {
      const start = { x: 120, y: 80 };
      const end = { x: 640, y: 420 };
      const p = parsePath(linkPath(start, end));

      let worst = 0;
      for (let i = 0; i <= 10; i++) {
        const t = i / 10;
        const x = cubicAt(p.sx, p.c1x, p.c2x, p.ex, t);
        const y = cubicAt(p.sy, p.c1y, p.c2y, p.ey, t);
        worst = Math.max(worst, distanceToLink(start, end, x, y));
      }
      // Sub-pixel: the path rounds to 2dp, and the solver refines past that.
      // A drifted control point would land this in the tens of px.
      expect(worst).toBeLessThan(0.5);
    });

    it('measures a real distance rather than always answering 0', () => {
      // A horizontal link is the exactly-known case: c1y = c2y = start.y, so
      // the curve IS the segment y=0, and a point 20px above the midpoint is
      // exactly 20px away.
      const start = { x: 0, y: 0 };
      const end = { x: 400, y: 0 };
      expect(distanceToLink(start, end, 200, 0)).toBeLessThan(0.5);
      expect(distanceToLink(start, end, 200, 20)).toBeCloseTo(20, 1);
      expect(distanceToLink(start, end, 200, -35)).toBeCloseTo(35, 1);
    });

    it('grows monotonically with the offset, so one hit radius is a real threshold', () => {
      const start = { x: 0, y: 0 };
      const end = { x: 400, y: 0 };
      const offsets = [0, 4, 8, 12, 24, 48, 96];
      const measured = offsets.map((o) => distanceToLink(start, end, 200, o));
      for (let i = 1; i < measured.length; i++) {
        expect(measured[i]).toBeGreaterThan(measured[i - 1]);
      }
    });

    it('stays finite for a start panned far off-screen', () => {
      // PreviewLink deliberately does not hide the wire when the Output node
      // leaves the pane; the pane clips it. The hit test must not blow up.
      const d = distanceToLink({ x: -4000, y: -2500 }, { x: 900, y: 400 }, 500, 300);
      expect(Number.isFinite(d)).toBe(true);
      expect(d).toBeGreaterThanOrEqual(0);
    });

    it('handles a vertical link, which is a straight segment', () => {
      // No floor, so dx = 0 puts both handles on the line — the hit test must
      // still find every point of it, and nothing beside it.
      const start = { x: 300, y: 0 };
      const end = { x: 300, y: 400 };
      for (const t of [0.1, 0.25, 0.5, 0.9]) {
        expect(distanceToLink(start, end, 300, 400 * t)).toBeLessThan(0.5);
      }
      expect(distanceToLink(start, end, 310, 200)).toBeCloseTo(10, 0);
    });
  });

  describe('pickLinkAt (which wire the pointer is on)', () => {
    // Every wire ends at the same point — the preview's centre — so the wires
    // of a multi-material document FAN IN and cross each other constantly.
    // These are the numbers behind both the hover highlight and the pane
    // click, and they have to agree, or a wire lights up and answers about a
    // different node.
    const wire = (id: string, sy: number): LinkWire => ({
      id,
      label: id,
      start: { x: 0, y: sy },
      end: { x: 600, y: 300 },
    });
    const a = wire('a', 0);
    const b = wire('b', 300);
    const c = wire('c', 600);

    it('answers null with no wires, and null past the radius', () => {
      expect(pickLinkAt([], 0, 0)).toBeNull();
      // b is the exactly-known case: start and end share y=300, so the curve
      // IS the segment y=300 and the distance is the vertical offset.
      expect(pickLinkAt([b], 300, 300)?.wire.id).toBe('b');
      expect(pickLinkAt([b], 300, 300 + LINK_HIT_RADIUS - 1)?.wire.id).toBe('b');
      expect(pickLinkAt([b], 300, 300 + LINK_HIT_RADIUS + 1)).toBeNull();
    });

    it('the radius is a real threshold, swept', () => {
      // Monotone in the offset (distanceToLink's own pin), so one radius is a
      // clean in/out boundary rather than a band with holes in it.
      for (const off of [0, 3, 6, 9, 11, 12]) {
        expect(pickLinkAt([b], 300, 300 + off), `offset ${off}`).not.toBeNull();
      }
      for (const off of [13, 16, 24, 48, 200]) {
        expect(pickLinkAt([b], 300, 300 + off), `offset ${off}`).toBeNull();
      }
      // A caller may widen or narrow it; the default is LINK_HIT_RADIUS.
      expect(pickLinkAt([b], 300, 340, 50)?.wire.id).toBe('b');
      expect(pickLinkAt([b], 300, 304, 2)).toBeNull();
    });

    it('picks the NEAREST, not the first in the list', () => {
      // Two wires within the radius of one point: array order is emit order,
      // so first-wins would light up whichever Output happened to be earlier.
      const near = { x: 300, y: 300 };
      const da = distanceToLink(a.start, a.end, near.x, near.y);
      const db = distanceToLink(b.start, b.end, near.x, near.y);
      expect(db).toBeLessThan(da);
      expect(pickLinkAt([a, b], near.x, near.y)?.wire.id).toBe('b');
      expect(pickLinkAt([b, a], near.x, near.y)?.wire.id).toBe('b');
    });

    it('separates wires that fan in from different Output nodes', () => {
      const all = [a, b, c];
      // Close to each wire's own start, the answer is that wire.
      expect(pickLinkAt(all, 0, 0)?.wire.id).toBe('a');
      expect(pickLinkAt(all, 0, 300)?.wire.id).toBe('b');
      expect(pickLinkAt(all, 0, 600)?.wire.id).toBe('c');
      // And at the shared END every one of them is a hit — whichever comes
      // back, it is a wire really drawn through that point.
      const hit = pickLinkAt(all, 600, 300);
      expect(hit).not.toBeNull();
      expect(hit!.distance).toBeLessThan(1);
    });

    it('reports the wire itself, so a caller paints and focuses by its id', () => {
      expect(pickLinkAt([a, b, c], 0, 600)?.wire).toBe(c);
    });
  });

  describe('linkArrows (a STILL wire\'s direction chevrons)', () => {
    /** Each chevron of the `d`, as its tip, its two arm ends and the mark it
     *  is centred on (half-way between the tip and the arms' midpoint). */
    const chevrons = (d: string) =>
      d.split('M').filter(Boolean).map((sub) => {
        const [a, tip, b] = sub.split('L').map((p) => p.split(',').map(Number));
        const base = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        return { a, tip, b, mark: [(tip[0] + base[0]) / 2, (tip[1] + base[1]) / 2] };
      });

    const start = { x: 0, y: 0 };
    const end = { x: 400, y: 200 };

    it('sits on the drawn curve, pointing toward the rail', () => {
      const marks = chevrons(linkArrows(start, end));
      expect(marks.length).toBeGreaterThan(0);
      for (const c of marks) {
        expect(distanceToLink(start, end, c.mark[0], c.mark[1])).toBeLessThan(0.5);
        // The tip leads the arms toward the end — the wire's direction.
        expect(c.tip[0]).toBeGreaterThan((c.a[0] + c.b[0]) / 2);
        // Sized from the one constant: the arms span the chevron's full height.
        expect(Math.hypot(c.a[0] - c.b[0], c.a[1] - c.b[1])).toBeCloseTo(2 * LINK_ARROW_HALF, 1);
      }
    });

    it('is an ODD count with one on the midpoint — and none on the rail end', () => {
      // The S-curve is point-symmetric about the chord's midpoint.
      const marks = chevrons(linkArrows(start, end));
      expect(marks.length % 2).toBe(1);
      const mid = marks[(marks.length - 1) / 2].mark;
      expect(mid[0]).toBeCloseTo(200, 0);
      expect(mid[1]).toBeCloseTo(100, 0);
      // The owner's report: an arrowhead where the wire meets its socket. The
      // last chevron is half a spacing short of the end, never on it.
      for (const c of marks) {
        for (const p of [c.a, c.tip, c.b]) {
          expect(Math.hypot(p[0] - end.x, p[1] - end.y)).toBeGreaterThan(30);
        }
      }
    });

    it('carries none on a wire too short for one, and none for a non-finite end', () => {
      // An Output parked beside the rail: under the old 40px reach floor this
      // hop looped past ARROW_MIN_ARC and grew a chevron on the loop.
      expect(linkArrows({ x: 0, y: 0 }, { x: ARROW_MIN_ARC / 2, y: 0 })).toBe('');
      expect(linkArrows({ x: NaN, y: 0 }, end)).toBe('');
      // The cutoff scales with the chevron, which is twice a canvas one: a
      // wire the canvas would mark is still too short for this one.
      expect(LINK_ARROW_MIN_ARC).toBe(2 * ARROW_MIN_ARC);
      expect(linkArrows({ x: 0, y: 0 }, { x: LINK_ARROW_MIN_ARC - 2, y: 0 })).toBe('');
      expect(chevrons(linkArrows({ x: 0, y: 0 }, { x: LINK_ARROW_MIN_ARC + 2, y: 0 }))).toHaveLength(1);
    });

    it('is capped for an Output panned absurdly far away', () => {
      // A restored node position need only be FINITE, and the wire starts on it.
      const d = linkArrows({ x: -1e12, y: 300 }, end);
      expect(chevrons(d).length).toBe(ARROW_MAX);
      expect(d).not.toMatch(/NaN|Infinity/);
    });
  });

  describe('pane pixels inside the viewport (the wire is drawn in the viewport layer)', () => {
    // The SVG lives in React Flow's transformed viewport for its DEPTH (over
    // the group frames, under the nodes) while its geometry stays pane pixels:
    // one <g> carries the inverse of the viewport's pan and zoom.

    it('reads React Flow\u2019s own transform triple', () => {
      // `transform: [x, y, zoom]` in the React Flow store, the state its
      // viewport element is rendered from.
      expect(viewportOf([154, 137.748, 0.251712])).toEqual({ x: 154, y: 137.748, zoom: 0.251712 });
      expect(viewportOf([-3601.5, -1276, 1.5])).toEqual({ x: -3601.5, y: -1276, zoom: 1.5 });
      expect(viewportOf([0, 0, 1])).toEqual({ x: 0, y: 0, zoom: 1 });
    });

    it('answers null for anything else, so the wire hides instead of drawing elsewhere', () => {
      for (const t of [null, undefined, [], [1, 2], [1, 2, 0], [1, 2, -1], [NaN, 0, 1], [0, Infinity, 1],
        [0, 0, NaN], ['1', 2, 1], [1, 2, '1'], [null, 0, 1], [{}, 0, 1]] as unknown[]) {
        expect(viewportOf(t as never), JSON.stringify(t)).toBeNull();
      }
    });

    it('undoes the viewport: a pane point drawn inside lands on that pane point', () => {
      // SVG applies a transform list right to left: translate, then scale.
      const m = (t: string) => /^scale\((\S+)\) translate\((\S+) (\S+)\)$/.exec(t)!.slice(1).map(Number);
      for (const v of [{ x: 154, y: 137.748, zoom: 0.251712 }, { x: -3601.5, y: -1276, zoom: 1.5 }, { x: 0, y: 0, zoom: 1 }, { x: 12345.6, y: -9876.5, zoom: 0.1 }, { x: -7, y: 3, zoom: 4 }]) {
        const [k, tx, ty] = m(paneSpaceTransform(v));
        for (const p of [{ x: 0, y: 0 }, { x: 1070, y: 377 }, { x: -250.5, y: 999.25 }]) {
          // pane -> (inside the <g>) flow units -> (the viewport's transform) pane
          const flow = { x: (p.x + tx) * k, y: (p.y + ty) * k };
          expect(flow.x * v.zoom + v.x).toBeCloseTo(p.x, 6);
          expect(flow.y * v.zoom + v.y).toBeCloseTo(p.y, 6);
        }
      }
    });
  });
});
