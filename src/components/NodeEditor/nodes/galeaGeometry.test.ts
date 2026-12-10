/**
 * The Galea node's geometry, pinned as RELATIONSHIPS rather than as literals
 * (soundGeometry.test.ts is its twin). The numbers are a judgement about how
 * the node looks and may move; what must not move is what keeps the layout
 * from breaking silently on the three surfaces that read this module — the
 * canvas node, the palette tile and auto-layout's footprint.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  GALEA_W, GALEA_BODY_W, GALEA_HEADER_H, GALEA_OUT_FIRST, GALEA_OUT_PITCH, GALEA_OUT_BOTTOM_PAD,
  GALEA_MAX_OUTPUTS, GALEA_DEFAULT_OUTPUTS, GALEA_BTN_TOP, GALEA_DOT_SIZE, GALEA_DOT_TOP,
  GALEA_MIN_BODY_H, galeaOutTop, galeaBodyHeight,
} from './galeaGeometry';
import { SOUND_W, SOUND_BODY_W, SOUND_HEADER_H, MIC_OUT_TOPS, SOUND_BODY_H } from './soundGeometry';
import { GALEA_DEFAULT_SHOWN, GALEA_OUTPUTS } from '@/utils/galeaOutputs';

/** `.shader-node__sound-btn` in ShaderNode.css. */
const LIGHT_D = 40;
/** `--handle-size` at the coarse-pointer bump (tokens.css). */
const SOCKET_D = 12;

const read = (rel: string) => readFileSync(path.resolve(__dirname, rel), 'utf8');

describe('the Galea node is as compact as Sound', () => {
  it('has the Sound node\'s width, header and socket pitch', () => {
    expect(GALEA_W).toBe(SOUND_W);
    expect(GALEA_BODY_W).toBe(SOUND_BODY_W);
    expect(GALEA_BODY_W).toBe(GALEA_W - 3);
    expect(GALEA_HEADER_H).toBe(SOUND_HEADER_H);
    expect(GALEA_OUT_PITCH).toBe(MIC_OUT_TOPS[1] - MIC_OUT_TOPS[0]);
  });

  it('a fresh node is no taller than the Sound node', () => {
    expect(galeaBodyHeight(GALEA_DEFAULT_OUTPUTS)).toBeLessThanOrEqual(SOUND_BODY_H);
    expect(GALEA_MIN_BODY_H).toBe(galeaBodyHeight(GALEA_DEFAULT_OUTPUTS));
  });

  it('counts what the output table counts', () => {
    expect(GALEA_MAX_OUTPUTS).toBe(GALEA_OUTPUTS.length);
    expect(GALEA_DEFAULT_OUTPUTS).toBe(GALEA_DEFAULT_SHOWN.length);
  });
});

describe('the Galea node fits inside itself', () => {
  it('keeps every socket INSIDE the card at touch size, for every count', () => {
    for (let count = 1; count <= GALEA_MAX_OUTPUTS; count++) {
      const h = galeaBodyHeight(count);
      for (let i = 0; i < count; i++) {
        const t = galeaOutTop(i);
        expect(t - SOCKET_D / 2, `${count}: socket ${i} escapes the top`).toBeGreaterThanOrEqual(0);
        expect(t + SOCKET_D / 2, `${count}: socket ${i} escapes the bottom`).toBeLessThanOrEqual(h);
      }
    }
  });

  it('spaces the sockets evenly, with a gap between their discs', () => {
    const tops = Array.from({ length: GALEA_MAX_OUTPUTS }, (_, i) => galeaOutTop(i));
    const gaps = tops.slice(1).map((t, i) => t - tops[i]);
    expect(new Set(gaps)).toEqual(new Set([GALEA_OUT_PITCH]));
    expect(GALEA_OUT_PITCH).toBeGreaterThanOrEqual(SOCKET_D + 4);
    expect(tops[0]).toBe(GALEA_OUT_FIRST);
  });

  it('stacks the light and the status dot without a collision, inside the shortest body', () => {
    const lightTop = GALEA_BTN_TOP - LIGHT_D / 2;
    const lightBottom = GALEA_BTN_TOP + LIGHT_D / 2;
    const dotTop = GALEA_DOT_TOP - GALEA_DOT_SIZE / 2;
    const dotBottom = GALEA_DOT_TOP + GALEA_DOT_SIZE / 2;
    expect(lightTop).toBeGreaterThanOrEqual(0);
    expect(dotTop).toBeGreaterThanOrEqual(lightBottom);
    expect(dotBottom).toBeLessThanOrEqual(GALEA_MIN_BODY_H);
  });

  it('keeps the arm light the face of the node — nearly the full width', () => {
    expect(LIGHT_D).toBeLessThanOrEqual(GALEA_BODY_W);
    expect(LIGHT_D / GALEA_BODY_W).toBeGreaterThan(0.55);
  });
});

describe('the face never moves; a socket\'s place depends only on its index', () => {
  it('socket i sits at the same place whatever the count', () => {
    // The body only grows downward: `galeaOutTop` takes no count. (Ticking an
    // output above a socket does move it, by one index — the card re-measures
    // on the drawn set; see the last describe.)
    expect(galeaOutTop.length).toBe(1);
    for (let i = 0; i < GALEA_MAX_OUTPUTS; i++) {
      expect(galeaOutTop(i)).toBe(GALEA_OUT_FIRST + i * GALEA_OUT_PITCH);
    }
  });

  it('the body never shrinks below the default height, and grows by one pitch per socket after it', () => {
    for (let count = 0; count <= GALEA_DEFAULT_OUTPUTS; count++) {
      expect(galeaBodyHeight(count), String(count)).toBe(GALEA_MIN_BODY_H);
    }
    for (let count = GALEA_DEFAULT_OUTPUTS + 1; count <= GALEA_MAX_OUTPUTS; count++) {
      expect(galeaBodyHeight(count) - galeaBodyHeight(count - 1), String(count)).toBe(GALEA_OUT_PITCH);
      expect(galeaBodyHeight(count)).toBe(galeaOutTop(count - 1) + GALEA_OUT_BOTTOM_PAD);
    }
  });

  it('a count from anywhere else is clamped: the height is bounded and never NaN', () => {
    // The count is derived from `values.outputs`, which a file supplies.
    const tallest = galeaBodyHeight(GALEA_MAX_OUTPUTS);
    for (const count of [-1, -1e9, NaN, Infinity, -Infinity, 22.9, 23, 1e9]) {
      const h = galeaBodyHeight(count);
      expect(Number.isFinite(h), String(count)).toBe(true);
      expect(h, String(count)).toBeGreaterThanOrEqual(GALEA_MIN_BODY_H);
      expect(h, String(count)).toBeLessThanOrEqual(tallest);
    }
    expect(galeaBodyHeight(4.9)).toBe(galeaBodyHeight(4));
    expect(Number.isFinite(galeaOutTop(NaN))).toBe(true);
    expect(galeaOutTop(1e9)).toBe(galeaOutTop(GALEA_MAX_OUTPUTS));
  });
});

describe('every surface reads this ONE module', () => {
  it('is pure: no imports, so the node-env layout engine can read it', () => {
    expect(read('galeaGeometry.ts')).not.toMatch(/^\s*import\s/m);
  });

  it('the canvas node, the tile card and the layout engine all import it', () => {
    for (const rel of ['GaleaNode.tsx', '../NodePreviewCard.tsx', '../../../engine/layoutEngine.ts']) {
      expect(read(rel), rel).toMatch(/from '[^']*galeaGeometry'/);
    }
  });

  it('the card re-measures its handles when the DRAWN SET changes', () => {
    // A handle mounted or moved without this stays in the store, emits code
    // and simply never draws (CLAUDE.md, Graph core).
    const node = read('GaleaNode.tsx');
    expect(node).toContain('useUpdateNodeInternals');
    expect(node).toMatch(/updateNodeInternals\(id\);[\s\S]{0,80}\[[^\]]*drawnKey[^\]]*\]/);
  });

  it('no surface spells a geometry number of its own', () => {
    // A literal top or height in a component is a second geometry.
    const node = read('GaleaNode.tsx');
    expect(node).toContain('galeaBodyHeight(');
    expect(node).toContain('galeaOutTop(');
    expect(node).not.toMatch(/top:\s*\d/);
    expect(node).not.toMatch(/height:\s*\d/);
  });
});
