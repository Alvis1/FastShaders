import { describe, it, expect, afterEach } from 'vitest';
import {
  autoLayout, estimateNodeSize, measuredSize, socketOrder, wireInversions, drawnCostScale, COST_SCALED_TYPES,
  compareLayoutIds,
} from './layoutEngine';
import { makeNode, makeEdge } from '@/test-utils';
import { COLOR_NODE_SIZE } from '@/components/NodeEditor/nodes/ColorNode';
import type { AppNode, AppEdge } from '@/types';
import { getCostScale } from '@/utils/colorUtils';
import { getCost, setCostOverrides } from '@/utils/costTable';
import { nodeCostPoints } from '@/utils/nodeCost';
import { budgetPointsOf, setDeviceBudget } from '@/utils/budgetPoints';
import { edgePortRailHeight } from '@/components/NodeEditor/nodes/edgePorts';

/** Top edge of a node in the laid-out graph. */
function topOf(nodes: AppNode[], id: string): number {
  const n = nodes.find((x) => x.id === id);
  if (!n) throw new Error(`no node ${id}`);
  return n.position.y;
}

/** Group laid-out nodes into ranks by their x (left edge), left→right. */
function ranks(nodes: AppNode[]): AppNode[][] {
  const byX = new Map<number, AppNode[]>();
  for (const n of nodes) {
    const key = Math.round(n.position.x);
    (byX.get(key) ?? byX.set(key, []).get(key)!).push(n);
  }
  return [...byX.keys()].sort((a, b) => a - b).map((k) => byX.get(k)!);
}

describe('autoLayout — top-edge alignment', () => {
  it('lays a straight chain on one flat top baseline', () => {
    const nodes = ['a', 'b', 'c', 'd'].map((id) => makeNode(id, 'mul'));
    const edges = [
      makeEdge('a', 'out', 'b', 'a'),
      makeEdge('b', 'out', 'c', 'a'),
      makeEdge('c', 'out', 'd', 'a'),
    ];
    const laid = autoLayout(nodes, edges);
    const tops = ['a', 'b', 'c', 'd'].map((id) => topOf(laid, id));
    // Every node on the single path shares one top baseline.
    for (const t of tops) expect(t).toBeCloseTo(tops[0], 5);
  });

  it('keeps the spine top flat even when node heights differ along it', () => {
    // uv is a tall designer-sized node (~105px body); mul is a compact operator.
    const nodes: AppNode[] = [
      makeNode('a', 'mul'),
      makeNode('b', 'uv'),
      makeNode('c', 'mul'),
      makeNode('d', 'mul'),
      makeNode('branch', 'mul'),
    ];
    const edges: AppEdge[] = [
      makeEdge('a', 'out', 'b', 'a'),
      makeEdge('b', 'out', 'c', 'a'),
      makeEdge('c', 'out', 'd', 'a'),
      makeEdge('branch', 'out', 'c', 'b'), // side branch feeding the spine
    ];
    const laid = autoLayout(nodes, edges);
    const spineTops = ['a', 'b', 'c', 'd'].map((id) => topOf(laid, id));
    for (const t of spineTops) expect(t).toBeCloseTo(spineTops[0], 5);
    // The branch is not on the spine, so it stacks below the top baseline.
    expect(topOf(laid, 'branch')).toBeGreaterThan(spineTops[0]);
  });

  it('never vertically overlaps nodes that share a rank', () => {
    // A hub fanning into several consumers stacks them without overlap.
    const nodes: AppNode[] = [
      makeNode('src', 'mul'),
      makeNode('x', 'uv'),
      makeNode('y', 'mul'),
      makeNode('z', 'mul'),
    ];
    const edges: AppEdge[] = [
      makeEdge('src', 'out', 'x', 'a'),
      makeEdge('src', 'out', 'y', 'a'),
      makeEdge('src', 'out', 'z', 'a'),
    ];
    const laid = autoLayout(nodes, edges);
    for (const rank of ranks(laid)) {
      const sorted = [...rank].sort((p, q) => p.position.y - q.position.y);
      for (let i = 1; i < sorted.length; i++) {
        const prev = sorted[i - 1];
        const prevBottom = prev.position.y + estimateNodeSize(prev).height;
        expect(sorted[i].position.y).toBeGreaterThanOrEqual(prevBottom - 1e-6);
      }
    }
  });

  it('is deterministic across runs', () => {
    const build = () => {
      const nodes = ['a', 'b', 'c', 'd', 'e'].map((id) => makeNode(id, 'mul'));
      const edges = [
        makeEdge('a', 'out', 'c', 'a'),
        makeEdge('b', 'out', 'c', 'b'),
        makeEdge('c', 'out', 'd', 'a'),
        makeEdge('c', 'out', 'e', 'a'),
      ];
      return autoLayout(nodes, edges);
    };
    const first = build();
    const second = build();
    expect(second.map((n) => n.position)).toEqual(first.map((n) => n.position));
  });

  it('flows left-to-right: a feeds b so a sits left of b', () => {
    const nodes = [makeNode('a', 'mul'), makeNode('b', 'mul')];
    const edges = [makeEdge('a', 'out', 'b', 'a')];
    const laid = autoLayout(nodes, edges);
    expect(topOf(laid, 'a')).toBeCloseTo(topOf(laid, 'b'), 5); // one baseline
    expect(laid.find((n) => n.id === 'a')!.position.x).toBeLessThan(
      laid.find((n) => n.id === 'b')!.position.x,
    );
  });

  it('returns the input unchanged for an empty graph', () => {
    expect(autoLayout([], [])).toEqual([]);
  });
});

describe('estimateNodeSize', () => {
  it('gives a tall designer-sized node a larger footprint than a compact op', () => {
    const uv = estimateNodeSize(makeNode('uv', 'uv'));
    const mul = estimateNodeSize(makeNode('m', 'mul'));
    expect(uv.height).toBeGreaterThan(mul.height);
  });

  it('grows a chainable node once it has three or more operands', () => {
    const base = estimateNodeSize(makeNode('a', 'add'), 2);
    const grown = estimateNodeSize(makeNode('a', 'add'), 5);
    expect(grown.height).toBeGreaterThan(base.height);
  });

  it('sizes noise nodes as PreviewNodes (96px canvas), not compact shader cards', () => {
    // The registry def drives the flow type, so even a stub with type 'shader'
    // resolves perlin → the PreviewNode footprint.
    const perlin = estimateNodeSize(makeNode('p', 'perlin'));
    expect(perlin.height).toBeGreaterThanOrEqual(120);
    expect(perlin.width).toBeGreaterThanOrEqual(100);
    const voronoi = estimateNodeSize(makeNode('v', 'voronoi'));
    expect(voronoi.height).toBeGreaterThanOrEqual(120);
  });

  it('sizes the fixed-footprint component types', () => {
    // Square, and tied to the component's own constant — a hardcoded number
    // here is what let auto-layout drift from the rendered swatch before.
    const color = estimateNodeSize(makeNode('c', 'color'));
    expect(color).toEqual({ width: COLOR_NODE_SIZE, height: COLOR_NODE_SIZE });
    const clock = estimateNodeSize(makeNode('t', 'time'));
    expect(clock.height).toBeGreaterThan(70);
    const sin = estimateNodeSize(makeNode('s', 'sin'));
    expect(sin.height).toBeGreaterThan(100); // 72px canvas + header + port row
    const out = estimateNodeSize(makeNode('o', 'output'));
    expect(out.width).toBeGreaterThanOrEqual(140);
  });
});

describe('estimateNodeSize — art drawn above the rows', () => {
  it('a Color Ramp reserves its strip on top of its rows', () => {
    const ramp = estimateNodeSize(makeNode('c', 'colorRamp'));
    // Two rows (Factor+Color, Alpha), no glyph, + the 18px strip (.shader-node__ramp-strip 12 + margins).
    expect(ramp.height).toBeGreaterThanOrEqual(20 + 2 * 16 + 8 + 18);
  });

  it('a Color Ramp and an RGB Curves node are reserved at least as WIDE as their art', () => {
    // A title-length width put the ramp at the 72px floor while its 96px strip
    // rendered the card 110px wide — out past the right edge of every recipe
    // frame that ends in one. The cost scale only ever grows a card.
    expect(estimateNodeSize(makeNode('c', 'colorRamp')).width).toBeGreaterThanOrEqual(96 + 12 + 2);
    expect(estimateNodeSize(makeNode('k', 'rgbCurves')).width).toBeGreaterThanOrEqual(72 + 12 + 2);
  });

  it('an RGB Curves node reserves its 62px curves art on top of its rows', () => {
    const curves = estimateNodeSize(makeNode('k', 'rgbCurves'));
    // Two rows (Color in+out, Factor), no glyph, + .shader-node__curves-art 56 + margins.
    expect(curves.height).toBeGreaterThanOrEqual(20 + 2 * 16 + 8 + 62);
  });

  it('a type out of a file named after an Object.prototype member has a FINITE footprint', () => {
    for (const type of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
      const s = estimateNodeSize(makeNode('x', type));
      expect(Number.isFinite(s.width) && Number.isFinite(s.height), type).toBe(true);
    }
  });
});

describe('a card is laid out at the price it is DRAWN at', () => {
  // Every cost-scaled card prices itself LIVE (`useLiveNodeCost` →
  // `nodeCostPoints`), while `data.cost` is a creation snapshot nothing
  // restamps. Sized by the snapshot, an RGB Curves node dropped from the
  // palette (1) and then bent (drawn at 40) was reserved ~20px short, and
  // Organize put the next card's cost badge on top of it.
  afterEach(() => {
    setCostOverrides(null);
    setDeviceBudget(200);
  });
  const withCost = (n: AppNode, cost: number): AppNode => {
    (n.data as { cost: number }).cost = cost;
    return n;
  };
  const bent = (cost: number) => withCost(makeNode('k', 'rgbCurves', { curveC: '0 0,0.25 0.15,0.75 0.85,1 1' }), cost);
  const measured = (n: AppNode): AppNode => Object.assign(n, { measured: { width: 100, height: 80 } });
  /** What the card's own `useCostChrome` scales by: the live price as budget points. */
  const drawnAt = (raw: number) => getCostScale(budgetPointsOf(raw));

  it('a bent RGB Curves node is reserved at its baking price, whatever its snapshot says', () => {
    const drawn = drawnAt(nodeCostPoints(bent(1), []));
    expect(drawn).toBeGreaterThan(drawnAt(1));
    expect(estimateNodeSize(bent(1))).toEqual(estimateNodeSize(bent(40)));
    expect(measuredSize(measured(bent(1)))).toEqual({ width: 100 * drawn, height: 80 * drawn });
  });

  it('so is every other cost-scaled card (Preview, Clock, MathPreview, Sound) — they price live too', () => {
    // The noise card drew its creation-time snapshot until 2026-10-23, and was
    // reserved by it; under the Steam Frame row that kept the shipped price.
    const perlin = (cost: number) => withCost(makeNode('p', 'perlin'), cost);
    const live = drawnAt(getCost('perlin'));
    expect(live).toBeGreaterThan(1);
    expect(estimateNodeSize(perlin(80)).width).toBeCloseTo(111 * live, 5);
    expect(estimateNodeSize(perlin(0))).toEqual(estimateNodeSize(perlin(80)));
    const asPreview = (n: AppNode): AppNode => Object.assign(n, { type: 'preview' });
    expect(measuredSize(measured(asPreview(perlin(0))))).toEqual({ width: 100 * live, height: 80 * live });
    // A device's table reprices the reservation with no edit to the node.
    setCostOverrides({ perlin: 25 });
    expect(estimateNodeSize(perlin(80)).width).toBeCloseTo(111 * drawnAt(25), 5);
  });

  it('every card that scales itself is in the ONE set the hit boxes read — the Sound card too', () => {
    expect([...COST_SCALED_TYPES].sort()).toEqual(['clock', 'galea', 'mathPreview', 'preview', 'shader', 'sound']);
    // Sound is 0 in the shipped table, so only a profile that prices it shows a difference.
    const sound = Object.assign(makeNode('s', 'soundNode'), { type: 'sound', measured: { width: 100, height: 80 } }) as AppNode;
    expect(measuredSize(sound)).toEqual({ width: 100, height: 80 });
    setCostOverrides({ soundNode: 40 });
    expect(measuredSize(sound)).toEqual({ width: 100 * drawnAt(40), height: 80 * drawnAt(40) });
  });

  it('grows a card by its share of the device budget — under the 200-point devices, exactly the old table-point rule', () => {
    // Before the display went to 100 the rule read TABLE points over an 80-point
    // span; the share of a 200-point budget over the 40-point span is the same
    // number, so no size on the default devices moved.
    for (const type of ['perlin', 'fbm', 'sin', 'imageNode', 'mul', 'voronoi']) {
      const raw = getCost(type);
      expect(drawnCostScale(makeNode('n', type), []), type).toBeCloseTo(1 + Math.min(raw / 80, 1) * 0.35, 12);
    }
    // A stricter device makes the same node a bigger share of its frame.
    const perlin = makeNode('p', 'perlin');
    const at200 = drawnCostScale(perlin, []);
    setDeviceBudget(100);
    expect(drawnCostScale(perlin, [])).toBeGreaterThan(at200);
    expect(drawnCostScale(perlin, [])).toBeCloseTo(1 + Math.min(getCost('perlin') / 40, 1) * 0.35, 12);
  });

  it('the canvas hit box prices a grown variadic fold by its wires; the layout by two operands', () => {
    const add = makeNode('m', 'add');
    const wires = ['a', 'b', 'c', 'd'].map((h, i) => makeEdge(`x${i}`, 'out', 'm', h));
    expect(drawnCostScale(add, wires)).toBeCloseTo(drawnAt(3 * getCost('add')), 12);
    expect(drawnCostScale(add, [])).toBeCloseTo(drawnAt(getCost('add')), 12);
  });
});

describe('estimateNodeSize — the Output node', () => {
  const output = (data: Record<string, unknown> = {}) => {
    const n = makeNode('o', 'output');
    (n.data as Record<string, unknown>) = { ...n.data, ...data };
    return n;
  };
  const ROW = 18;

  it('counts one row per exposed channel plus ONE for the mesh picker', () => {
    const three = estimateNodeSize(output({ exposedPorts: ['color', 'emissive', 'normal'] })).height;
    const four = estimateNodeSize(output({ exposedPorts: ['color', 'emissive', 'normal', 'opacity'] })).height;
    expect(four - three).toBe(ROW);
    // The picker row is the +1: three channels measure FOUR rows of chrome.
    expect(three).toBe(34 + 4 * ROW);
  });

  it('reserves the mesh row even with no model and no target — dagre overlaps on the short side', () => {
    // A pure estimate cannot see the session's loaded model, and the picker
    // renders for every plain Output once one is. Over-measuring a model-less
    // document by 18px is the safe direction.
    const bare = estimateNodeSize(output({ exposedPorts: ['color'] })).height;
    expect(bare).toBe(34 + 2 * ROW);
  });

  it('is unaffected by a legacy stacked `materials` array — one node is one material', () => {
    const stacked = { exposedPorts: ['color'], materials: [{ meshTargets: ['A'] }, { meshTargets: ['B'] }] };
    expect(estimateNodeSize(output(stacked)).height).toBe(estimateNodeSize(output({ exposedPorts: ['color'] })).height);
  });

  it('floors the channel rows at the incoming-edge count, and the picker sits ON TOP of that floor', () => {
    const one = estimateNodeSize(output({ exposedPorts: ['color'] }), 1).height;
    const five = estimateNodeSize(output({ exposedPorts: ['color'] }), 5).height;
    expect(five - one).toBe(4 * ROW);
    expect(five).toBe(34 + 6 * ROW);
  });
});

describe('estimateNodeSize — the Image node', () => {
  // Restates layoutEngine's private constants on purpose: HEADER_H 20, the
  // thumbnail's 126 and the empty slot's 54 (ShaderNode.css caps), plus the
  // 8px padding. The ROW_H term is GONE: the node draws no port rows since
  // 2026-09-19 — its sockets ride the card's border — so the body is the
  // picture, floored by the rail those sockets need (`edgePortRailHeight`,
  // read from the renderer's own module, never restated here). The card is
  // scaled by the price it is DRAWN at — its live price, which for a node with
  // no stored resolution is the table entry — never the `data.cost` snapshot,
  // as the share of the device's budget the card's own chrome grows by.
  const s = getCostScale(budgetPointsOf(getCost('imageNode')));
  const RAIL = edgePortRailHeight(6, 5); // the Image node's 6 inputs / 5 outputs
  const withImage = (id = 'i') =>
    makeNode(id, 'imageNode', { imageB64: 'data:image/png;base64,AAAA', fileName: 'x.png' });
  const exposing = (n: AppNode, ports: string[]) => {
    (n.data as { exposedPorts?: string[] }).exposedPorts = ports;
    return n;
  };

  it('counts the thumbnail and its filename, with no row per output', () => {
    // 20 header + max(RAIL, 12 filename + 126 thumb + 8).
    expect(estimateNodeSize(withImage()).height).toBeCloseTo((20 + Math.max(RAIL, 12 + 126 + 8)) * s, 5);
  });

  it('an empty node is floored by the socket rail, and is smaller than one with an image', () => {
    // 54 + 8 is under the rail, so the FLOOR is what the empty node measures —
    // which is the whole point of the floor: five sockets must fit.
    const empty = estimateNodeSize(makeNode('e', 'imageNode')).height;
    expect(empty).toBeCloseTo((20 + RAIL) * s, 5);
    expect(empty).toBeLessThan(estimateNodeSize(withImage()).height);
  });

  it('exposing a param changes nothing — an exposed socket is a rail slot, not a row', () => {
    const base = estimateNodeSize(withImage()).height;
    expect(estimateNodeSize(exposing(withImage(), ['uv', 'tileX', 'tileY'])).height).toBe(base);
    const all = ['uv', 'tileX', 'tileY', 'offsetX', 'offsetY', 'dir'];
    expect(estimateNodeSize(exposing(withImage(), all)).height).toBe(base);
  });

  it('is at least as wide as the thumbnail it will draw', () => {
    expect(estimateNodeSize(withImage()).width).toBeGreaterThanOrEqual(192 * s);
  });
});

describe('socketOrder + wireInversions — the layout reads sockets top to bottom', () => {
  // Mix Two Colors: two Colors feed Mix's A and B, a Fresnel its Factor (the
  // BOTTOM socket). dagre floats the Fresnel (the costlier spine) to the top
  // and every wire into the Mix crosses (owner, 2026-10-20).
  const rows: Record<string, string[]> = { mix: ['a', 'b', 't'], out: ['color'] };
  const typeOf: Record<string, string> = { c1: 'color', c2: 'color', f: 'fresnel', m: 'mix', o: 'out' };
  const rank = (target: string, handle: string | null | undefined) =>
    (rows[typeOf[target]] ?? []).indexOf(handle ?? '') >>> 0;
  const edges = [
    makeEdge('f', 'facing', 'm', 't'),
    makeEdge('c2', 'out', 'm', 'b'),
    makeEdge('c1', 'out', 'm', 'a'),
  ];
  const root = [makeEdge('m', 'out', 'o', 'color')];

  it('keys every feeder by the socket it reaches, top socket first', () => {
    const order = socketOrder([...edges, ...root], root, rank);
    expect([...order.keys()]).toEqual(['m', 'c1', 'c2', 'f']);
  });

  it('counts a pair of wires into one node that arrives upside down — and only those', () => {
    const at = (id: string, y: number) => ({ ...makeNode(id, typeOf[id]), position: { x: 0, y } }) as AppNode;
    const upsideDown = [at('f', 0), at('c1', 100), at('c2', 200), at('m', 0)];
    expect(wireInversions(upsideDown, edges, rank)).toBe(2); // f above both of A's and B's feeders
    const inOrder = [at('c1', 0), at('c2', 100), at('f', 200), at('m', 0)];
    expect(wireInversions(inOrder, edges, rank)).toBe(0);
    // Two wires from ONE node never cross each other, whatever their sockets.
    expect(wireInversions([at('c1', 0), at('m', 0)], [makeEdge('c1', 'out', 'm', 'a'), makeEdge('c1', 'out', 'm', 'b')], rank)).toBe(0);
  });

  it('a laid-out graph fed the order lands with the feeders in socket order', () => {
    const nodes = ['c1', 'c2', 'f', 'm'].map((id) => makeNode(id, typeOf[id]));
    const laid = autoLayout(nodes, edges, { nodesep: 10, ranksep: 30 }, socketOrder([...edges, ...root], root, rank));
    expect(wireInversions(laid, edges, rank)).toBe(0);
  });
});

describe('compareLayoutIds — ids in the order they were minted', () => {
  // A generated id is node_<ms>_<counter>; as plain strings node_T_100 sorted
  // before node_T_99, so a parse whose ids crossed 99 → 100 was laid out
  // differently (codeGroupBuilder.test.ts failed in CI on that, 2026-12-16).
  const id = (c: number) => `node_1797375196123_${c}`;
  const sign = (x: number) => Math.sign(x);

  it('reads a run of digits as a number', () => {
    expect(compareLayoutIds(id(99), id(100))).toBeLessThan(0);
    expect(compareLayoutIds(id(100), id(99))).toBeGreaterThan(0);
    expect(compareLayoutIds(id(999), id(1000))).toBeLessThan(0);
    expect(compareLayoutIds(id(7), id(7))).toBe(0);
    const shuffled = [104, 99, 100, 95, 1000, 101, 999, 98];
    expect([...shuffled].map(id).sort(compareLayoutIds)).toEqual([...shuffled].sort((a, b) => a - b).map(id));
  });

  it('is exactly the plain string order where the digit runs are the same length', () => {
    const ids = ['a', 'b', 'n1', 'n2', 'n9', 'node_1_10', 'node_1_11', 'node_2_10', 'builtin-preset-node_5_12',
      'builtin-texture-node_5_12', 'o#m01', 'o#m02', 'x-y', 'x_y', 'X', ''];
    for (const a of ids) {
      for (const b of ids) {
        if (a.replace(/\d/g, '0') !== b.replace(/\d/g, '0')) continue; // same shape, same digit lengths
        expect(sign(compareLayoutIds(a, b)), `${a} vs ${b}`).toBe(sign(a < b ? -1 : a > b ? 1 : 0));
      }
    }
  });

  it('is a total order on anything a file can name', () => {
    // A sort comparator must be antisymmetric and transitive, or Array#sort
    // may answer differently per engine. Ids are adversarial strings.
    const ids = ['', '0', '00', '7', '07', '007', 'a', 'a0', 'a00', 'a1', 'a01', 'a10', 'a2', 'a_1', 'a-1', '1a', '10a',
      'node_1_99', 'node_1_100', 'node_01_99', 'node_1_99_', 'node_1_99a', 'zz', '\u00e9', '9'.repeat(40), '9'.repeat(41)];
    for (const a of ids) {
      expect(compareLayoutIds(a, a)).toBe(0);
      for (const b of ids) {
        if (a !== b) expect(compareLayoutIds(a, b), `${a} vs ${b}`).not.toBe(0);
        expect(sign(compareLayoutIds(a, b)) + sign(compareLayoutIds(b, a)), `${a} vs ${b}`).toBe(0);
        for (const c of ids) {
          if (compareLayoutIds(a, b) < 0 && compareLayoutIds(b, c) < 0) {
            expect(compareLayoutIds(a, c), `${a} < ${b} < ${c}`).toBeLessThan(0);
          }
        }
      }
    }
  });

  it('two equal branches: the one minted first leads, across 99 → 100 as anywhere else', () => {
    // Two Floats into one Add: equally long, equally priced paths, so the
    // spine's tie-break picks the feeder — by the ids. Positions are read by
    // ARRAY place, so the two namings compare. makeNode labels a card with its
    // id, and a longer label is a wider card: every card here gets one label.
    const node = (nodeId: string, type: string): AppNode => {
      const n = makeNode(nodeId, type);
      return { ...n, data: { ...n.data, label: 'n' } } as AppNode;
    };
    const lay = (first: number) => {
      const [x, y, m] = [first, first + 1, first + 2].map(id);
      const nodes = [node(x, 'float'), node(y, 'float'), node(m, 'add')];
      const edges = [makeEdge(x, 'out', m, 'a'), makeEdge(y, 'out', m, 'b')];
      return autoLayout(nodes, edges).map((n) => n.position);
    };
    expect(lay(99)).toEqual(lay(1099));
    expect(lay(999)).toEqual(lay(1099));
  });
});
