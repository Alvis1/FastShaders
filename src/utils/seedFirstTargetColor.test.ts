/**
 * The mesh picker's FIRST mesh seeds a random Colour (owner, 2026-12-07:
 * "when a new output is created and an object is assigned — assign a random
 * color"), so a freshly targeted Output visibly shades its mesh at once.
 */
import { describe, it, expect } from 'vitest';
import { makeNode } from '@/test-utils';
import type { AppNode } from '@/types';
import {
  assignMeshTargetsAcross,
  randomMaterialColor,
  seedFirstTargetColor,
  addedMaterialContributes,
  outputMaterials,
} from './outputMaterials';

const out = (id: string, data: Record<string, unknown> = {}, values: Record<string, string | number> = {}): AppNode => {
  const n = makeNode(id, 'output', values);
  Object.assign(n.data, data);
  return n;
};

const assign = (nodes: AppNode[], id: string, names: string[], wired = false, color = '#3366cc') =>
  seedFirstTargetColor(nodes, assignMeshTargetsAcross(nodes, id, names), id, wired, color);

const colorOf = (nodes: AppNode[], id: string) =>
  (nodes.find((n) => n.id === id)!.data as { values?: Record<string, unknown> }).values?.color;

describe('randomMaterialColor', () => {
  it('is a #rrggbb colour, never grey, near black or near white', () => {
    let seed = 1;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 500; i++) {
      const c = randomMaterialColor(rand);
      expect(c).toMatch(/^#[0-9a-f]{6}$/);
      const [r, g, b] = [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16));
      expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeGreaterThan(40);
      expect(Math.max(r, g, b)).toBeGreaterThan(110);
      expect(Math.min(r, g, b)).toBeLessThan(200);
    }
  });

  it('survives a junk random source', () => {
    for (const r of [NaN, Infinity, -1, 2]) expect(randomMaterialColor(() => r)).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe('seedFirstTargetColor', () => {
  it('a fresh Output given its first mesh gets the colour, and then contributes', () => {
    const nodes = [out('a'), out('b')];
    const next = assign(nodes, 'b', ['Body']);
    expect(colorOf(next, 'b')).toBe('#3366cc');
    expect(colorOf(next, 'a')).toBeUndefined();
    expect(addedMaterialContributes(outputMaterials(next.find((n) => n.id === 'b')!)[0], false)).toBe(true);
  });

  it('keeps the other values', () => {
    const next = assign([out('b', {}, { roughness: 0.3 })], 'b', ['Body']);
    expect((next[0].data as { values: Record<string, unknown> }).values).toEqual({ roughness: 0.3, color: '#3366cc' });
  });

  it('never when Colour is wired, already stored or hidden', () => {
    expect(colorOf(assign([out('b')], 'b', ['Body'], true), 'b')).toBeUndefined();
    expect(colorOf(assign([out('b', {}, { color: '#112233' })], 'b', ['Body']), 'b')).toBe('#112233');
    // Another channel's value does not count: it is the COLOUR that is unset.
    expect(colorOf(assign([out('b', {}, { roughness: 0.5 })], 'b', ['Body']), 'b')).toBe('#3366cc');
    expect(colorOf(assign([out('b', { exposedPorts: ['roughness'] })], 'b', ['Body']), 'b')).toBeUndefined();
  });

  it('only on the FIRST mesh: adding a second, or a move between nodes that already shade, seeds nothing', () => {
    const nodes = [out('b', { meshTargets: ['Body'] })];
    expect(colorOf(assign(nodes, 'b', ['Body', 'Trim']), 'b')).toBeUndefined();
  });

  it('unticking everything seeds nothing, and a no-op returns the same array', () => {
    const nodes = [out('b', { meshTargets: ['Body'] })];
    expect(colorOf(assign(nodes, 'b', []), 'b')).toBeUndefined();
    const same = [out('b')];
    expect(assign(same, 'b', [])).toBe(same);
  });

  it('a malformed colour is never written', () => {
    expect(colorOf(assign([out('b')], 'b', ['Body'], false, 'red'), 'b')).toBeUndefined();
  });
});
