import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getEditorDefinitions, getFlowNodeType } from '@/registry/nodeRegistry';
import { hiddenOptionalCategories, DEFAULT_OPTIONAL_CATEGORIES } from '@/registry/optionalCategories';
import { isNodeHiddenFromEditor } from '@/registry/editorVisibility';

/**
 * Why the asset strip is NOT virtualized, stated as a test rather than as a
 * comment nobody re-reads — the `previewFitBounds` precedent of pinning a
 * known flaw so the trade stays deliberate instead of being rediscovered.
 *
 * Virtualizing it has now been proposed and declined three times (2026-09-08
 * being the third), every time for the SAME reason, and the reason is not
 * "nobody got round to it": the strip's tile SCALE is derived from the tallest
 * tile in the whole library, and that height is MEASURED by sweeping
 * `strip.children`. So the zoom every tile renders at depends on every tile
 * being mounted. Mount a subset and the sweep returns a smaller maximum, the
 * zoom comes out too large, and the genuinely tallest tile is clipped by the
 * strip's own `overflow-y: hidden` the moment it scrolls in — which is exactly
 * the defect STRIP_CHROME_V and the `zoomForHeight` seam term each document
 * having already shipped once, silently, because a clipped tile looks like a
 * tile with a short caption rather than like a bug.
 *
 * The mark is also monotonic (`Math.max` after the first measurement), so a
 * windowed strip does not merely start wrong — it walks: every scroll that
 * reveals a taller tile grows the mark and rescales all 78 tiles under the
 * pointer.
 *
 * WHAT WOULD SETTLE IT (in rough order of how much it buys per unit of risk):
 *
 *  1. Make the per-card cost lazy instead of windowing at all. The expensive
 *     part of a tile is `FitNodeHeading`'s ResizeObserver plus the NodeVisual
 *     replica underneath it, and BOTH live in NodePreviewCard.tsx /
 *     NodeVisual.tsx — not in ContentBrowser. HALF of this is now DONE and is
 *     as far as it goes on its own: the 76 observers became one shared
 *     observer (2026-09-09), which is a session-long saving that touches no
 *     layout. The REPLICA half does not follow, and the reason is worth
 *     stating because this entry used to imply it did: an IntersectionObserver
 *     that leaves an off-screen tile as an empty box keeps the strip's child
 *     COUNT intact but not its HEIGHTS, and the sweep is a maximum over
 *     heights — so the genuinely tallest tile, if it has never been on screen,
 *     is missed exactly as it would be by windowing. Reserving each blanked
 *     tile's height first requires knowing it, which is option 2. So option 1
 *     is not a way around the coupling; it is a way to pay less per tile once
 *     the coupling is broken.
 *  2. Cache the measured natural height PER DEF TYPE, keyed by everything the
 *     measurement depends on (language, fonts-ready, the customGlyphs design
 *     set). With that, a mounted tile is no longer required to know how tall
 *     it is, the sweep can read slot heights instead of card heights, and
 *     windowing becomes expressible. Needs an invalidation story; a stale
 *     entry reintroduces the clipping above.
 *  3. Derive the tallest tile from DATA. Attempted and abandoned: a card's
 *     height is `FitNodeHeading`'s normalized box, i.e. a function of the
 *     replica's DOM-measured natural width/height (text metrics, title
 *     wrapping at NodeTitle's balanced seam, socket rows, glyph art), which is
 *     browser-only for the 62 `shader` cards. The fixed-geometry modules
 *     (micGeometry, audioGeometry, clockFace) are pure and would give exact
 *     answers, but they cover 2 of 78 tiles.
 *
 * None of 1-3 is verifiable in this suite: the vitest env is `node`, so there
 * is no layout, no ResizeObserver and no IntersectionObserver to drive any of
 * it against. Whoever attempts it needs a browser and should re-measure the
 * numbers this file pins below.
 */

const SRC = readFileSync(join(__dirname, 'ContentBrowser.tsx'), 'utf8');

/** The high-water measurement effect — the thing that couples scale to mounts. */
const SWEEP = SRC.slice(
  SRC.indexOf('const strip = scrollRef.current;'),
  SRC.indexOf('Live gesture state'),
);

describe('content browser — the boot cost, stated', () => {
  // Measured from the registry rather than from the DOM, so the number moves
  // when the library does. These are what an optimization has to beat; re-run
  // this file after any attempt and put the new figures in the commit.
  const booted = getEditorDefinitions(hiddenOptionalCategories(DEFAULT_OPTIONAL_CATEGORIES));
  // The counts follow editorVisibility.json, never a literal: the Image node
  // ships HIDDEN there (GLB Phase 4) and is a `shader`-flow card, so ticking
  // "In editor" for it adds one to each figure below. release.yml runs
  // `npm test` before it builds, so a count that held only while hidden would
  // block the unhide (it did: three literals here failed the moment it ran).
  const img = isNodeHiddenFromEditor('imageNode') ? 0 : 1;

  it('mounts one inert replica per default-visible node definition', () => {
    // The default tab is 'all' with an empty query, so `filteredDefs` is the
    // whole editor set narrowed by the optional categories (Textures and
    // Distance fields are OFF by default). Presets and textures are lazy and
    // contribute nothing until their tab opens or a query is typed.
    // 76: the Raymarch Output moved from the optional Distance fields family
    // into `output` on 2026-09-09 (a sink belongs with the sinks), which made
    // this 78 — and on 2026-09-16 it and Ray Direction became that family's
    // COMPANIONS (registry/optionalCategories.ts), withheld with it while the
    // switch is off, which is the default here. `img` is the Texture node,
    // which the GLB work unhid (registry/editorVisibility.json), so this count
    // follows the FILE rather than a literal. 77 with the Splat Output
    // (2026-09-25), which is always offered — not a Distance-fields companion;
    // 78 with Brightness/Contrast (2026-10-01); 79 with Fresnel (2026-10-09);
    // 80 with Color Ramp (2026-10-09); 81 with RGB Curves (2026-10-09);
    // 82 with Height to Normal (2026-11-20); 83 with Galea (2026-12-10).
    expect(booted.length).toBe(83 + img);
  });

  it(`observes ${81 + img} elements through ONE shared ResizeObserver`, () => {
    // NodePreviewCard wraps every branch except `color` in FitNodeHeading; the
    // colour cards need no heading normalization (they have no header), so they
    // escape it. The count of OBSERVED ELEMENTS is unchanged — what changed
    // (2026-09-09) is that they share a single observer instead of registering
    // one per card in the browser's observation loop for the whole session
    // (76: the boot set minus the two colour cards; 77 with Fresnel, 78 with
    // Color Ramp, 79 with RGB Curves, 2026-10-09; 80 with Height to Normal,
    // 2026-11-20; 81 with Galea, 2026-12-10).
    const observed = booted.filter((d) => getFlowNodeType(d) !== 'color');
    expect(observed.length).toBe(81 + img);
    const card = readFileSync(join(__dirname, 'NodePreviewCard.tsx'), 'utf8');
    expect((card.match(/new ResizeObserver\(/g) ?? []).length).toBe(1);
    expect(card).toContain('return observeCardSize(el, measure);');
    // A per-card `disconnect()` would be the tell that the old shape is back.
    expect(card).not.toContain('ro.disconnect()');
  });

  it('mounts eight CPU noise thumbnails and one clock among them', () => {
    // The `preview` cards each rasterize a noise field on the CPU at mount —
    // the priciest single item in the boot set, and the one most worth making
    // lazy first if option 1 above is ever taken.
    const byFlow = (f: string) => booted.filter((d) => getFlowNodeType(d) === f).length;
    expect(byFlow('preview')).toBe(8);
    expect(byFlow('clock')).toBe(1);
    // 61: Ray Direction is a ShaderNode-rendered def withheld with Distance
    // fields (its companion, off by default) — 62 before 2026-09-16. The
    // Texture node (`img`) is ShaderNode-rendered too, so it lands here.
    // 62 with Brightness/Contrast (2026-10-01); 63 with Fresnel (2026-10-09);
    // 64 with Color Ramp (2026-10-09); 65 with RGB Curves (2026-10-09);
    // 66 with Height to Normal (2026-11-20).
    expect(byFlow('shader')).toBe(66 + img);
  });
});

describe('content browser — why windowing is blocked', () => {
  it('derives the tile scale by sweeping every mounted child', () => {
    // This line IS the blocker. It reads the strip's DOM children, so the
    // answer is only correct while every tile is mounted.
    expect(SWEEP).toMatch(/for \(const child of Array\.from\(strip\.children\)/);
    expect(SWEEP).toMatch(/getBoundingClientRect\(\)\.height \/ z/);
  });

  it('keeps that mark monotonic, so an under-measured strip walks as it scrolls', () => {
    expect(SWEEP).toMatch(/measuredRef\.current \? Math\.max\(current, tallest\)/);
  });

  it('has not grown a windowing mechanism while the sweep still reads the DOM', () => {
    // The failure this guards is silent by construction: a virtualized strip
    // renders, scrolls and passes every other check — it is only the TALLEST
    // tile, on whichever tab happens to hold it, that comes back clipped by a
    // few pixels of caption. So fail loudly on the combination instead.
    //
    // If you are here because this test failed: you added windowing without
    // decoupling the measurement. Take option 1 or 2 from the header, then
    // rewrite this test to pin whatever replaced the sweep.
    const windowed = /IntersectionObserver/.test(SRC);
    const sweepsDom = /Array\.from\(strip\.children\)/.test(SRC);
    expect(windowed && sweepsDom).toBe(false);
  });
});
