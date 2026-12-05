import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { useAppStore, VR_HEADSETS, resolveDeviceBudget } from './useAppStore';
import { getCost, setCostOverrides } from '@/utils/nodeCost';
import { setDeviceBudget } from '@/utils/budgetPoints';
import { costTableProvenance } from '@/eval/evalContext';
import complexityData from '@/registry/complexity.json';
import { makeNode, makeEdge, stubLocalStorage } from '@/test-utils';

/**
 * The Samsung Galaxy XR is the third MEASURED built-in device, bridged the
 * Steam Frame's way (steamFrameHeadset.test.ts): complexity.json is Quest 3
 * STATIC, the Galaxy XR ran MicroPlane, so each price is table ×
 * GalaxyXR-MicroPlane ÷ Quest3-MicroPlane. Unlike the Steam Frame its RAW run
 * is committed, so this suite derives from the suggestion file and checks it
 * against the raw file's own marginal points. A node the Quest 3 read as 0
 * (under MicroPlane's timer floor) has no ratio and keeps the table.
 */

const BASE = (complexityData as { costs: Record<string, number> }).costs;
const BENCH = join(process.cwd(), 'ShaderCarousel', 'benchData');
const RUN = 'galaxyxr-20261204';
const GXR = VR_HEADSETS.find((h) => h.id === 'galaxyxr')!;

type Suggestion = {
  metadata: { valid: boolean; bench: string; timingMethod: string; source: string };
  suggestions: { id: string; suggestedPoints: number }[];
};
const read = <T,>(...p: string[]) => JSON.parse(readFileSync(join(BENCH, ...p), 'utf8')) as T;

function bridged(): Record<string, number> {
  const gx = read<Suggestion>(RUN, 'shadercarousel-microplane-qualcomm-adreno-7xx-complexity-suggestion-2026-12-04T1948.json');
  const q3 = read<Suggestion>('quest3-20260723', 'shadercarousel-microplane-complexity-suggestion-2026-07-22T2136.json');
  // The bridge is only sound between two runs of ONE bench and ONE timer.
  expect(gx.metadata.valid).toBe(true);
  expect(gx.metadata.bench).toBe('microplane');
  expect(gx.metadata.timingMethod).toBe(q3.metadata.timingMethod);
  const q3Points = new Map(q3.suggestions.map((s) => [s.id, s.suggestedPoints]));
  const out: Record<string, number> = {};
  for (const s of gx.suggestions) {
    const q3p = q3Points.get(s.id);
    expect(q3p, `${s.id}: the Quest 3 MicroPlane run must have measured it too`).toBeDefined();
    if (q3p === 0) continue; // no ratio exists: the table stands
    const node = s.id.replace(/^noise_/, '');
    out[node] = Math.round(BASE[node] * s.suggestedPoints / q3p!);
  }
  return out;
}

describe('the Samsung Galaxy XR headset row', () => {
  beforeEach(() => {
    stubLocalStorage();
    useAppStore.setState({
      nodes: [makeNode('out', 'output'), makeNode('v', 'voronoi')],
      edges: [makeEdge('v', 'out', 'out', 'color')],
      costProfiles: [],
      selectedHeadsetId: 'quest3',
      totalCost: 0,
    });
  });

  afterEach(() => {
    setCostOverrides(null);
    setDeviceBudget(VR_HEADSETS[0].maxPoints);
    vi.unstubAllGlobals();
  });

  it('carries exactly the prices the committed runs bridge to', () => {
    expect(GXR.costs).toEqual(bridged());
    expect(GXR.costsBasis).toBe(RUN);
    // Quest 3 read Cell Noise as 0: no ratio, so the table's price stands.
    expect(GXR.costs).not.toHaveProperty('cellNoise');
  });

  it('the suggestion file is the committed raw run, point for point', () => {
    const gx = read<Suggestion>(RUN, 'shadercarousel-microplane-qualcomm-adreno-7xx-complexity-suggestion-2026-12-04T1948.json');
    const raw = read<{ shaders: { id: string; stats: { marginalPoints: number } }[] }>(RUN, gx.metadata.source);
    const rawPoints = new Map(raw.shaders.map((s) => [s.id, s.stats.marginalPoints]));
    for (const s of gx.suggestions) expect(rawPoints.get(s.id), s.id).toBe(s.suggestedPoints);
  });

  it('selecting it reprices the graph, and selecting Quest 3 restores the table', () => {
    useAppStore.getState().setSelectedHeadsetId('galaxyxr');
    expect(getCost('voronoi')).toBe(GXR.costs!.voronoi);
    expect(getCost('cellNoise')).toBe(BASE.cellNoise);
    expect(getCost('sin')).toBe(BASE.sin);
    expect(useAppStore.getState().totalCost).toBe(GXR.costs!.voronoi);
    useAppStore.getState().setSelectedHeadsetId('quest3');
    expect(getCost('voronoi')).toBe(BASE.voronoi);
  });

  it('resolves its own label and budget, and a study package names the run', () => {
    expect(resolveDeviceBudget('galaxyxr', [])).toMatchObject({
      label: 'Samsung Galaxy XR', maxPoints: 200, isProfile: false,
    });
    useAppStore.getState().setSelectedHeadsetId('galaxyxr');
    const p = costTableProvenance();
    expect(p.kind).toBe('measured');
    expect(p.source).toMatch(/^complexity\.json@.+\+galaxyxr-20261204$/);
  });
});
