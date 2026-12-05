import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NodePreviewCard } from './NodePreviewCard';
import { NodeVisual } from './nodes/NodeVisual';
import { PortValueCell } from './nodes/ShaderNode';
import { NODE_REGISTRY } from '@/registry/nodeRegistry';

/**
 * A DISPLAY COPY of a node draws the real number switch (one node, one look)
 * but must not BE one: the palette tiles, the node-editor.html overview (the
 * same tiles) and the intro window's cards and menus. Their wrappers are
 * pointer-events: none, which stops the pointer and never the keyboard, so
 * every switch's two side buttons were Tab stops — on every tile of the
 * palette — until each copy passed DragNumberInput's `inert`. The Node
 * Designer's stage (NodeVisual `interactive`) and the canvas stay live.
 */

/**
 * What a keyboard can reach INSIDE a tile's markup: a focusable control that is
 * neither `tabindex="-1"` nor disabled, or anything with a tab index of 0 or
 * more. The tile itself (the first tag, `role="button"`) is the one stop a
 * tile has.
 */
function stopsInside(html: string): string[] {
  const inner = html.replace(/^<[^>]*>/, '');
  const stops: string[] = [];
  for (const m of inner.matchAll(/<(button|input|select|textarea|a|iframe)\b[^>]*>/g)) {
    const tag = m[0];
    if (m[1] === 'a' && !/\shref=/.test(tag)) continue;
    if (/\stabindex="-1"/.test(tag) || /\sdisabled(=|\s|>|\/)/.test(tag)) continue;
    stops.push(tag.slice(0, 90));
  }
  for (const m of inner.matchAll(/<[a-z]+\b[^>]*\stabindex="\d+"[^>]*>/g)) stops.push(m[0].slice(0, 90));
  return stops;
}

/** Every number switch in `html`: its root's classes and its side buttons. */
function switches(html: string) {
  return {
    roots: html.match(/<span class="drag-num [^"]*"/g) ?? [],
    sides: html.match(/<button class="drag-num__side[^"]*"[^>]*>/g) ?? [],
  };
}

const live = (html: string) => {
  const { roots, sides } = switches(html);
  expect(roots.length).toBeGreaterThan(0);
  for (const r of roots) expect(r).not.toContain('drag-num--inert');
  for (const b of sides) expect(b).not.toContain('tabindex');
};

describe('display copies draw their number switches inert', () => {
  it('every palette tile: each switch marked inert, and nothing inside the tile a Tab stop', () => {
    let tilesWithSwitches = 0;
    for (const def of NODE_REGISTRY.values()) {
      const html = renderToStaticMarkup(createElement(NodePreviewCard, { def, onDragStart: () => {} }));
      expect(html, def.type).toMatch(/^<div class="node-preview-card"[^>]*role="button"[^>]*tabindex="0"/);
      expect(stopsInside(html), def.type).toEqual([]);
      const { roots, sides } = switches(html);
      if (roots.length > 0) tilesWithSwitches++;
      for (const r of roots) expect(r, def.type).toContain('drag-num--inert');
      expect(sides.length, def.type).toBe(roots.length * 2);
    }
    // Every kind of card that draws one was reached (shader rows, Math, Time,
    // Sound, the three Outputs), not a sweep that passes on nothing.
    expect(tilesWithSwitches).toBeGreaterThan(20);
  });

  it('the Node Designer stage keeps them live: NodeVisual `interactive`', () => {
    const chrome = { catColor: '#000', costColor: '#fff', costTextColor: '#000', costScale: 1, cost: 0, headerTextColor: '#000' };
    const float = { ...chrome, def: NODE_REGISTRY.get('float')! };
    live(renderToStaticMarkup(createElement(NodeVisual, { ...float, interactive: true })));
    const copy = switches(renderToStaticMarkup(createElement(NodeVisual, float)));
    expect(copy.roots.length).toBeGreaterThan(0);
    for (const r of copy.roots) expect(r).toContain('drag-num--inert');
    // The Slider's range input: a stop on the stage, none on a copy.
    const slider = { ...chrome, def: NODE_REGISTRY.get('slider')! };
    const range = (html: string) => html.match(/<input type="range"[^>]*>/)?.[0] ?? '';
    expect(range(renderToStaticMarkup(createElement(NodeVisual, { ...slider, interactive: true })))).not.toContain('tabindex');
    expect(range(renderToStaticMarkup(createElement(NodeVisual, slider)))).toContain('tabindex="-1"');
  });

  it('the canvas cell (ShaderNode\'s PortValueCell) is live unless a replica says otherwise', () => {
    const cell = { justify: 'center', top: 0, dataType: 'float' as const, connected: false, edge: null, swatch: null, value: 0.5, onNumber: () => {} };
    live(renderToStaticMarkup(createElement(PortValueCell, cell)));
    const { roots, sides } = switches(renderToStaticMarkup(createElement(PortValueCell, { ...cell, inert: true })));
    expect(roots).toHaveLength(1);
    expect(roots[0]).toContain('drag-num--inert');
    for (const b of sides) expect(b).toContain('tabindex="-1"');
  });

  it('the overview\'s graph viewer draws the REAL canvas nodes, so its whole graph is inert', () => {
    // GraphModal (node-editor.html) renders through the canvas's own nodeTypes;
    // React Flow takes the pointer off those nodes, never the keyboard, and the
    // viewer empties the store it wrote on close. Its viewport goes inert: every
    // node and wire. The pane ABOVE it in the tree pans and zooms, so it stays live.
    const modal = readFileSync(join(__dirname, '..', 'Graphs', 'GraphModal.tsx'), 'utf8');
    expect(modal).toMatch(/<div className="gm__flow" ref=\{flowRef\}>/);
    expect(modal).toMatch(
      /const viewport = flowRef\.current\?\.querySelector<HTMLElement>\('\.react-flow__viewport'\);\s*if \(viewport\) viewport\.inert = true;/,
    );
    // The class is React Flow's: a rename in an upgrade would make the graph
    // live again with nothing failing, so the installed build must still draw
    // the pane around the viewport and both renderers inside it.
    const rf = readFileSync(join(__dirname, '..', '..', '..', 'node_modules', '@xyflow', 'react', 'dist', 'esm', 'index.mjs'), 'utf8');
    expect(rf).toContain('className: "react-flow__viewport ');
    expect(rf).toMatch(/jsxs\(Viewport, \{ children: \[jsx\(EdgeRenderer, [\s\S]*?jsx\(NodeRenderer, /);
    expect(rf).toMatch(/children: jsxs\(Pane, \{/);
  });

  it('every switch the intro window draws itself is inert (its cards are the tiles\' own components)', () => {
    const dir = join(__dirname, '..', '..', 'intro');
    let found = 0;
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.tsx'))) {
      const src = readFileSync(join(dir, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      for (const el of src.match(/<DragNumberInput\b[\s\S]*?\/>/g) ?? []) {
        found++;
        expect(el, f).toMatch(/\sinert[\s/]/);
      }
    }
    expect(found).toBeGreaterThan(2);
  });
});
