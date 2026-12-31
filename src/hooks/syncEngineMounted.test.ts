/**
 * The sync engine (hooks/useSyncEngine.ts) MOUNTED with the real React
 * renderer — react-dom/client on a stand-in container, the technique of
 * embed/embedBridgeMounted.test.ts — over the real store, codegen and parser.
 * It holds what only shows once the hook's effects really run:
 *
 *   - an Output's own cost badge is right even when the shader's total stands
 *     (a node wired into an Output that is not active; an Apply).
 *
 * Only `setTimeout` is faked (the autosave's); React's scheduler, microtasks
 * and the parser chunk run for real.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useAppStore, cancelPendingGraphSave, VR_HEADSETS } from '@/store/useAppStore';
import { setCostOverrides } from '@/utils/nodeCost';
import { setDeviceBudget } from '@/utils/budgetPoints';
import { useSyncEngine } from '@/hooks/useSyncEngine';
import { loadUnknownExpressionValidator } from '@/engine/unknownExpression';
import { HISTORY_IDLE, makeEdge, makeNode, stubLocalStorage } from '@/test-utils';
import type { AppEdge, AppNode } from '@/types';

const store = () => useAppStore.getState();

let root: Root | null = null;
let consoleError: ReturnType<typeof vi.spyOn>;

/** Real turns of the event loop: the parser chunk, React's scheduler, microtasks. */
const turns = async (n = 25) => {
  for (let i = 0; i < n; i++) await new Promise<void>((r) => setImmediate(r));
};
/** Until no pass is on its way and nothing moved for two rounds of turns. */
async function settle() {
  const motion = () => {
    const s = store();
    return [s.nodes, s.edges, s.code, s.codeDraft, s.totalCost, s.codeSyncRequested, s.syncInProgress];
  };
  let before = motion();
  let still = 0;
  for (let round = 0; round < 200; round++) {
    await turns();
    const now = motion();
    const moved = now.some((v, i) => v !== before[i]);
    before = now;
    still = moved || store().codeSyncRequested || store().syncInProgress ? 0 : still + 1;
    if (still >= 2) return;
  }
  throw new Error('the sync engine never settled');
}

const IDLE = {
  nodes: [] as AppNode[],
  edges: [] as AppEdge[],
  drawings: [],
  code: '',
  previewCode: '',
  codeEmitted: null,
  codeNames: null,
  codeScopes: [],
  codeNodeSpans: null,
  codeDraft: null,
  codeErrors: [],
  codeSyncOutcome: null,
  codeSyncRequested: false,
  codeSyncHistory: true,
  codeSyncImported: false,
  syncSource: 'graph' as const,
  syncInProgress: false,
  nodePreview: null,
  tutorial: null,
  totalCost: 0,
  reachableNodeCount: 0,
  past: [],
  future: [],
  ...HISTORY_IDLE,
};

/** Mount the engine on this graph, as the app does on the restored one. */
async function mount(nodes: AppNode[], edges: AppEdge[]) {
  useAppStore.setState({ ...IDLE, nodes: [], edges: [] });
  root = createRoot({
    nodeType: 1,
    tagName: 'DIV',
    namespaceURI: null,
    addEventListener() {},
    removeEventListener() {},
    ownerDocument: { addEventListener() {}, removeEventListener() {} },
  } as unknown as Element);
  root.render(createElement(function Sync() {
    useSyncEngine();
    return null;
  }));
  await turns();
  useAppStore.setState({ nodes, edges });
  await settle();
}

const output = (id: string, activeOutput: boolean): AppNode => {
  const n = makeNode(id, 'output');
  return { ...n, data: { ...n.data, activeOutput } } as AppNode;
};
const badge = (id: string) => store().nodes.find((n) => n.id === id)!.data.cost;

beforeAll(async () => {
  // Loaded once, so each pass resolves within the turns `settle` waits.
  await Promise.all([import('@/engine/codeToGraph'), loadUnknownExpressionValidator()]);
});

beforeEach(() => {
  cancelPendingGraphSave();
  setCostOverrides(null);
  setDeviceBudget(VR_HEADSETS[0].maxPoints);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false);
  stubLocalStorage();
  // React DOM's commit reads the class (focus bookkeeping).
  vi.stubGlobal('window', Object.assign(new EventTarget(), { HTMLIFrameElement: class {} }));
  consoleError = vi.spyOn(console, 'error');
});

afterEach(async () => {
  // Clean up FIRST and assert last (docs/dev/testing.md).
  root?.unmount();
  root = null;
  await turns(5);
  cancelPendingGraphSave();
  const errors = consoleError.mock.calls.slice();
  consoleError.mockRestore();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  useAppStore.setState(IDLE);
  expect(errors).toEqual([]);
});

describe('an Output\'s own cost badge', () => {
  it('counts a node wired into an Output that is NOT active: the total stands, the badge moves', async () => {
    await mount(
      [makeNode('a', 'perlin'), makeNode('b', 'perlin'), output('on', true), output('off', false)],
      [makeEdge('a', 'out', 'on', 'color')],
    );
    const total = store().totalCost;
    expect(total).toBeGreaterThan(0);
    expect([badge('on'), badge('off')]).toEqual([total, 0]);

    store().setEdges([...store().edges, makeEdge('b', 'out', 'off', 'color')]);
    await settle();
    expect(store().totalCost).toBe(total);
    expect([badge('on'), badge('off')]).toEqual([total, total]);

    // …and unwired again.
    store().setEdges(store().edges.filter((e) => e.target !== 'off'));
    await settle();
    expect([badge('on'), badge('off')]).toEqual([total, 0]);
  });

  it('is still there after an Apply that leaves the total as it was', async () => {
    await mount([makeNode('a', 'perlin'), output('on', true)], [makeEdge('a', 'out', 'on', 'color')]);
    const total = store().totalCost;
    expect(badge('on')).toBe(total);

    const base = store().code;
    store().setCode(`${base}\n// a note`, 'code', undefined, { base });
    store().requestCodeSync();
    await settle();
    expect(store().codeSyncOutcome).toMatchObject({ ok: true });
    expect(store().totalCost).toBe(total);
    expect(store().nodes.filter((n) => n.type === 'output').map((n) => n.data.cost)).toEqual([total]);
  });
});
