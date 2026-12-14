import { memo, useEffect, useMemo, useRef } from 'react';
import { ViewportPortal, useStoreApi } from '@xyflow/react';
import { useAppStore } from '@/store/useAppStore';
import { getLiveUpstreamSet } from '@/engine/cpuEvaluator';
import { linkLabelText } from '@/components/NodeEditor/nodes/sectionLabelText';
import { nodeEl } from '@/components/NodeEditor/nodeElement';
import { resolveWireTargets, wireTargetsKey } from './previewWires';
import { RAIL_INSET, railY } from './previewRailGeometry';
import {
  linkArrows, linkPath, paneSpaceTransform, pickLinkAt, rectCenter, viewportOf,
  type LinkWire, type Pt,
} from './previewLinkGeometry';
import { setLivePreviewWires } from './previewLinkHit';
import './PreviewLink.css';

/**
 * Purely decorative, non-interactive "symbolic edges" that tie the graph's
 * Output nodes to the 3D preview window — ONE WIRE PER CONTRIBUTING OUTPUT
 * NODE, each leaving that node's own preview socket, so a multi-material
 * document visibly feeds the viewer once per material and a plain single-Output
 * shader keeps the one quiet wire it always had.
 *
 * (It was one wire per material SECTION of a single stacked Output. The
 * per-material split turns that into one per NODE by construction, and the set
 * is `contributingOutputs` — the same one emission reads — so the canvas can
 * neither draw a wire from a node the module ignores nor miss one it emits.)
 *
 * DEPTH: over the group frames, under every wire and every node card. The SVG
 * is portalled into React Flow's VIEWPORT (`ViewportPortal`) at `z-index: -1`:
 * the group frames are pinned at -1 too (GroupNode.css) and come EARLIER in
 * the DOM, the canvas wires and the node cards sit at 0 and up, so the wire
 * paints over a frame exactly as a canvas wire does and still tucks behind
 * the cards. (Until 2026-12-11 it was a z -1 sibling of the whole renderer,
 * under everything: an Output inside a group frame — an OPAQUE panel — lost
 * its wire up to the frame's edge, and any frame on the way to the rail cut
 * it again.) The canvas pane's `overflow: hidden` clips it at the divider.
 *
 * That clip is why each wire ends on the canvas RAIL (`previewRailGeometry`, a
 * socket per contributing Output on the pane's right edge) and no longer aims
 * at the 3D preview's centre — history in PreviewRail.tsx.
 *
 * The START endpoint is read straight off the DOM every animation frame (each
 * node's socket via its class inside that node's React Flow `data-id`
 * element), which tracks pan/zoom, node drags,
 * split-pane resizes and window resizes uniformly. The geometry is PANE
 * pixels (client rects minus the pane's own box), although the SVG sits
 * inside the transformed viewport: one `<g>` carries the inverse of the
 * viewport's pan and zoom (`paneSpaceTransform`), written the moment React
 * Flow's store moves the view and not a frame later, so the wires keep a
 * constant on-screen thickness at any zoom and end exactly on the rail, which
 * is drawn in pane pixels too.
 *
 * A wire hides ONLY when there is nothing meaningful to draw for it: its Output
 * node missing from the DOM, or rendered `display: none` (a collapsed group
 * member). It deliberately does NOT hide when the node is merely panned off
 * screen — see the tick loop.
 *
 * HOVER AND CLICK. The wire itself never receives a pointer event: it sits
 * in the viewport's layer UNDER the wires and the node cards, where a
 * hittable stroke would take presses aimed at the pane beneath it (a marquee,
 * a pan, the Add-node menu); and `isPointInStroke` falls through the wire's
 * own `stroke-dasharray` gaps. So hovering is a `pointermove` on the canvas running
 * the pure `pickLinkAt` against the endpoints this loop already has, painting a
 * hot class and a label IMPERATIVELY (a React render per pointermove is exactly
 * what this component's memo() exists to avoid), and CLICKING is React Flow's
 * own `onPaneClick` reading the same published endpoints — see previewLinkHit.
 */

/** Label offset from the pointer, and how close it may come to the pane edge. */
const LABEL_DX = 14;
const LABEL_DY = -22;
const LABEL_EDGE_PAD = 6;

/** The anchor cache's invalidation key: the contributing-id LIST, never a
 *  COUNT — two nodes swapping identity keeps the count equal while every
 *  cached element is the wrong node's. Length-prefixed so it stays injective
 *  for ids out of a `.fastshader` file, which may spell anything. */
function idsKey(wires: readonly { id: string }[]): string {
  let k = '';
  for (const w of wires) k += `${w.id.length}:${w.id};`;
  return k;
}

// memo(): rendered by NodeEditor, which re-renders every drag frame; this
// component takes no props and reads everything from its own store selectors,
// so memo is unconditionally effective. It matters more here than for the
// other canvas panels — a parent re-render NOT caused by nodes/edges
// (an open context menu, NodeEditor's own local state) re-runs
// the whole-graph selector below, which is work no notification asked for.
export const PreviewLink = memo(function PreviewLink() {
  const language = useAppStore((s) => s.language);
  // The cheap-string two-step: subscribe to a KEY, so a position-only graph
  // notify bails on Object.is and nothing re-renders; rebuild the real list
  // from getState() only when the key moves. The key is language-free (it
  // carries the label as DATA), so a language switch re-words the labels
  // through the memo's own dependency without touching the wire set.
  // The shared key — memoized on the store slices the derivation reads, so the
  // wire and the rail cost ONE walk per notify between them, not one each.
  const wireKey = useAppStore(wireTargetsKey);
  const wires = useMemo<{ id: string; label: string }[]>(
    () => resolveWireTargets(useAppStore.getState()).map((w) => ({
      id: w.id,
      label: linkLabelText(w.label, language),
    })),
    // wireKey is the cache key, not a value this reads — see above.
    [wireKey, language],
  );
  const pathCount = wires.length;
  const wiresRef = useRef(wires);
  wiresRef.current = wires;
  // Which wires MARCH: only an Output whose graph changes on its own (fed by
  // Time or Sound — the same getLiveUpstreamSet the canvas's own wires ask).
  // A still one is drawn solid with direction chevrons along it, exactly as a
  // canvas wire is (owner, 2026-10-11: "marching only animated"; 2026-10-12:
  // no arrowhead at the rail end, "the same rules as other edges"). The tick
  // writes every wire's chevrons and PreviewLink.css shows them only on a
  // still one, so a wire turning live needs no tick. One '1'/'0' per wire in wire order,
  // a primitive, so a drag notify bails on Object.is; resolveWireTargets is
  // the memo the wire key above already filled. Written as a data attribute,
  // never a class: the hover writes `--hot` into the class imperatively, and a
  // React className update would erase it.
  const liveKey = useAppStore((s) => {
    const live = getLiveUpstreamSet(s.nodes, s.edges);
    let k = '';
    for (const w of resolveWireTargets(s)) k += live.has(w.id) ? '1' : '0';
    return k;
  });

  const svgRef = useRef<SVGSVGElement>(null);
  const labelRef = useRef<HTMLDivElement>(null);
  const flowStore = useStoreApi();

  useEffect(() => {
    let raf = 0;
    // The React Flow root: the PANE's box (the wires' coordinate origin and
    // the rail's edge) and the hover's listener host. Found from the LABEL,
    // which is in the DOM from the first commit; the SVG is portalled into the
    // viewport and mounts a render later, once React Flow knows its own DOM.
    const host = labelRef.current?.closest('.react-flow') as HTMLElement | null;
    const lastDs: string[] = [];
    const lastArrows: string[] = [];
    let lastShown = '';
    // Endpoint elements are CACHED across frames — a full-DOM querySelector
    // per frame scales with node count and is pure waste while the elements
    // live. Re-resolved only when missing, detached (`!isConnected` — the
    // SplitPane collapse/remount case makes this check load-bearing), or when
    // the contributing-id LIST changes.
    let nodeEls: (HTMLElement | null)[] = [];
    let anchorEls: (HTMLElement | null)[] = [];
    let cacheKey: string | null = null;
    // What the hover and the pane click measure against: the CLIENT-space
    // endpoints of the wires this loop actually DREW. Published to the shared
    // registry so NodeEditor's onPaneClick reads exactly these numbers.
    let live: LinkWire[] = [];
    // The hot wire is tracked by ID, never by index into `live`: that array is
    // rebuilt every frame, so an index survives a change of wire set while
    // naming something else entirely — the same trap the anchor cache's
    // id-list key closes one level up.
    let hotId: string | null = null;
    let labelW = 0;

    const setShown = (svg: SVGSVGElement, shown: boolean) => {
      const v = shown ? '1' : '0';
      if (v !== lastShown) {
        lastShown = v;
        svg.style.opacity = v;
      }
    };

    /** Write wire i's path and, only when that moved, its chevrons — the
     *  arc-length walk runs on a frame where the wire changed, never on an
     *  idle one. `ends` absent blanks both. */
    const setD = (
      paths: NodeListOf<SVGPathElement>,
      arrows: NodeListOf<SVGPathElement>,
      i: number,
      ends?: { start: Pt; end: Pt },
    ) => {
      const d = ends ? linkPath(ends.start, ends.end) : '';
      if (lastDs[i] === d) return;
      lastDs[i] = d;
      paths[i].setAttribute('d', d);
      const a = ends ? linkArrows(ends.start, ends.end) : '';
      if (lastArrows[i] !== a) {
        lastArrows[i] = a;
        arrows[i]?.setAttribute('d', a);
      }
    };

    const publish = (wiresNow: LinkWire[]) => {
      live = wiresNow;
      setLivePreviewWires(wiresNow);
      // A wire can stop being DRAWN without the id list moving — collapse the
      // group holding the hovered Output and its node rect goes 0x0, so the
      // path is blanked while the set is unchanged. Without this the hot class
      // sits on an empty path and the label stays up over nothing.
      if (hotId !== null && !wiresNow.some((w) => w.id === hotId)) clearHot();
    };

    /** Drop the hover state — the hot stroke and the label. Idempotent, and
     *  the ONE way out, so the cleanup, a gesture and a miss all agree. */
    const clearHot = () => {
      if (hotId !== null) {
        svgRef.current?.querySelectorAll<SVGGElement>('.preview-link__wire')
          .forEach((g) => g.classList.remove('preview-link__wire--hot'));
        hotId = null;
      }
      const label = labelRef.current;
      if (label && !label.hidden) {
        label.hidden = true;
        label.textContent = '';
      }
    };

    // Undo the viewport's pan and zoom for everything the SVG draws: it lives
    // in the viewport's layer for its DEPTH, and its geometry stays pane
    // pixels. Read from React Flow's STORE, the state the viewport element's
    // own transform is rendered from, and written again the moment that state
    // moves (the subscription below): an animated glide (F, the zoom buttons)
    // moves the view from a frame callback that runs AFTER this component's
    // tick, so a counter written only by the tick was one frame behind and the
    // wire's far end trailed the rail by a frame's travel (measured 2026-12-11:
    // up to 23 px during a zoom glide). Compared with the ATTRIBUTE, never a
    // remembered string: a remounted <g> starts with none.
    const syncPane = (): boolean => {
      const view = viewportOf(flowStore.getState().transform);
      const paneGroup = svgRef.current?.querySelector('.preview-link__pane');
      if (!view || !paneGroup) return false;
      const counter = paneSpaceTransform(view);
      if (paneGroup.getAttribute('transform') !== counter) paneGroup.setAttribute('transform', counter);
      return true;
    };
    let lastTransform: unknown = null;
    const unsubscribeView = flowStore.subscribe((s) => {
      // The store notifies on every node drag frame too: only a NEW transform
      // array is a view change.
      if (s.transform === lastTransform) return;
      lastTransform = s.transform;
      syncPane();
    });

    const tick = () => {
      raf = requestAnimationFrame(tick);
      const svg = svgRef.current;
      if (!svg || !host) return;

      // Freeze while a splitter / asset-bar seam drag is in flight. The
      // getBoundingClientRect calls below force a SYNCHRONOUS layout, and a
      // resize gesture has already dirtied the document — so this tick would
      // pay for a full layout on every frame of every drag. The wire is
      // decorative; nobody notices it holding still for the gesture, and
      // dragChrome already stamps this flag app-wide (styles/controls.css).
      if (document.documentElement.classList.contains('fs-dragging')) return;

      const list = wiresRef.current;
      const key = idsKey(list);
      if (key !== cacheKey) {
        cacheKey = key;
        nodeEls = list.map(() => null);
        anchorEls = list.map(() => null);
        // The dedupe cache describes <path> elements that now belong to other
        // nodes, and the hover state names a wire that may no longer exist.
        lastDs.length = 0;
        lastArrows.length = 0;
        clearHot();
      }

      for (let i = 0; i < list.length; i++) {
        const el = nodeEls[i];
        if (!el || !el.isConnected) {
          nodeEls[i] = nodeEl(list[i].id);
          anchorEls[i] = null;
        }
        const a = anchorEls[i];
        if (!a || !a.isConnected) {
          // The wire leaves the node's own OUTPUT SOCKET — the permanently
          // connected dot the card draws. Reading its rect rather than
          // re-deriving the point keeps the two in step: move the socket in
          // CSS and the wire follows, with no second rule.
          anchorEls[i] = nodeEls[i]?.querySelector<HTMLElement>('.output-node__preview-socket') ?? null;
        }
      }

      // Each wire is a <g> holding its line and its chevrons; both lists are
      // in wire order, one entry per <g>.
      const paths = svg.querySelectorAll<SVGPathElement>('.preview-link__path');
      const arrows = svg.querySelectorAll<SVGPathElement>('.preview-link__arrows');
      // The dedupe cache must not outlive the elements it describes: a shrink
      // leaves stale entries past the new count, and a later regrow (an undo,
      // a re-added Output) mounts FRESH <path d=""> elements at those indices
      // — with nothing moved, the recomputed d is byte-identical to the stale
      // entry, setD would skip the write, and the regrown wire stayed
      // invisible until a pan/zoom/drag changed a coordinate.
      if (lastDs.length > paths.length) lastDs.length = paths.length;
      if (lastArrows.length > paths.length) lastArrows.length = paths.length;
      if (paths.length === 0) {
        setShown(svg, false);
        publish([]);
        return;
      }

      // The React Flow pane's box is the coordinate origin for the client →
      // pane conversion below, and its right edge carries the rail.
      // The getBoundingClientRect calls per frame ARE the tracking mechanism
      // (pan/zoom/drag/resize all land there) — don't cache those.
      const paneRect = host.getBoundingClientRect();
      // Pane not laid out yet or collapsed → hide EXPLICITLY instead of relying
      // on (0,0) falling outside it.
      if (paneRect.width < 1 || paneRect.height < 1) {
        setShown(svg, false);
        publish([]);
        return;
      }

      // Everything drawn below is pane pixels: no usable view (never, short
      // of a React Flow whose store holds something else) hides the wires
      // rather than drawing them somewhere else.
      if (!syncPane()) {
        setShown(svg, false);
        publish([]);
        return;
      }

      // Deliberately NO off-screen clamp. Panning an Output node out of view
      // used to hide the wire, which read as the preview losing its connection
      // exactly when the user had scrolled away to work elsewhere. The link is
      // a statement about the GRAPH ("this node is what the viewer renders"),
      // not about what happens to be on screen, so it stays drawn: the pane's
      // own `overflow: hidden` trims it, and the wires simply enter from
      // whichever edge the node sits behind. React Flow keeps off-screen nodes
      // mounted (`onlyRenderVisibleElements` is left at its default false), so
      // the off-pane rects above are real and the geometry stays correct.
      // Each wire ends on its own rail socket (previewRailGeometry): the pane
      // clips the SVG, so it can never reach the preview.
      const endX = paneRect.right - RAIL_INSET;

      // React writes `wiresRef` during RENDER, so for the one frame between a
      // render and its commit the list can be longer (or shorter) than the
      // paths actually in the DOM. Walk the overlap and blank the rest.
      const count = Math.min(paths.length, list.length);
      const next: LinkWire[] = [];
      for (let i = 0; i < paths.length; i++) {
        // Each wire has its OWN node, so a missing or `display: none` node (a
        // collapsed group member — the Groups convention hides members without
        // unmounting, and its rect reads 0x0) hides just that wire.
        const nodeRect = i < count ? nodeEls[i]?.getBoundingClientRect() : undefined;
        if (!nodeRect || nodeRect.width < 1) {
          setD(paths, arrows, i);
          continue;
        }
        // A socket not laid out yet (0-height, mid-mount) falls back to the
        // whole card: a 0-height rect would anchor the wire on the node's top
        // edge, and the card's centre is a frame's worth of wrong at most.
        const anchorRect = anchorEls[i]?.getBoundingClientRect();
        const startClient = rectCenter(
          anchorRect && anchorRect.height >= 1 ? anchorRect : nodeRect,
        );
        const start = { x: startClient.x - paneRect.left, y: startClient.y - paneRect.top };
        // This wire's own rail socket — client space, so the published
        // endpoints the hover and click hit-test against are the drawn ones.
        const endClient = { x: endX, y: railY(paneRect.top, paneRect.height, i, count) };
        const end = { x: endClient.x - paneRect.left, y: endClient.y - paneRect.top };
        setD(paths, arrows, i, { start, end });
        next.push({ id: list[i].id, label: list[i].label, start: startClient, end: endClient });
      }
      // `next` is dense and `paths` may carry blanked entries, so the hit test
      // and the hot class index the SAME array only while every path drew.
      // Publishing the drawn subset is what makes a hit always answer about a
      // wire the user can see; the hot class is looked up by id below.
      publish(next);
      setShown(svg, next.length > 0);
    };

    /** The <g> drawing wire `id`, or null — `live` is the DRAWN subset, so
     *  its index is not the wire index once a wire is hidden. */
    const wireFor = (id: string): SVGGElement | null => {
      const l = wiresRef.current.findIndex((w) => w.id === id);
      if (l < 0) return null;
      return svgRef.current?.querySelectorAll<SVGGElement>('.preview-link__wire')[l] ?? null;
    };

    const onMove = (e: PointerEvent) => {
      const label = labelRef.current;
      if (!host || !label) return;
      // A canvas gesture owns the pointer: a node drag, a pan, a marquee or a
      // connection drag (`fs-canvas-busy`, NodeEditor's refcounted flag), or a
      // seam drag (`fs-dragging`). Nothing is being INSPECTED mid-gesture, and
      // a label following a drag is noise on top of it.
      const root = document.documentElement.classList;
      if (root.contains('fs-canvas-busy') || root.contains('fs-dragging')) {
        clearHot();
        return;
      }
      // Live only over the PANE — which is EXACTLY the condition under which a
      // press would reach React Flow's `onPaneClick`, so the hover and the
      // click can never disagree about what is hittable. It falls out for free:
      // React Flow marks the viewport and node layers `pointer-events: none`,
      // so the pane is the target for everything except a node, an edge, a
      // floating panel or the drawing layer — over any of which a wire is not
      // clickable and so must not light up either.
      const target = e.target as Element | null;
      if (!target || !target.classList || !target.classList.contains('react-flow__pane')) {
        clearHot();
        return;
      }
      const hit = pickLinkAt(live, e.clientX, e.clientY);
      if (!hit) {
        clearHot();
        return;
      }
      if (hotId !== hit.wire.id) {
        if (hotId !== null) wireFor(hotId)?.classList.remove('preview-link__wire--hot');
        hotId = hit.wire.id;
        wireFor(hotId)?.classList.add('preview-link__wire--hot');
        label.textContent = hit.wire.label;
        label.hidden = false;
        // ONE forced layout, and only when the text changed — not per move.
        labelW = label.offsetWidth;
      }
      // The label follows the pointer, clamped inside the pane: the wires all
      // converge on the preview, which is in the OTHER column, so a hover
      // usually happens near the canvas's right edge — where `overflow:
      // hidden` would eat an unclamped label whole.
      const r = host.getBoundingClientRect();
      const maxX = Math.max(LABEL_EDGE_PAD, r.width - labelW - LABEL_EDGE_PAD);
      const x = Math.min(Math.max(e.clientX - r.left + LABEL_DX, LABEL_EDGE_PAD), maxX);
      const y = Math.min(Math.max(e.clientY - r.top + LABEL_DY, LABEL_EDGE_PAD), r.height - LABEL_EDGE_PAD);
      label.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    };

    raf = requestAnimationFrame(tick);
    // CAPTURE on the React Flow root: a bubble-phase listener can be cut off
    // by any descendant's stopPropagation (React Flow's own gesture code does
    // it), and this must see every move to know when the pointer LEAVES a
    // wire. It never preventDefaults and never stops propagation, so it cannot
    // interfere with a drag, a marquee or a connection.
    host?.addEventListener('pointermove', onMove, true);
    host?.addEventListener('pointerleave', clearHot);
    return () => {
      cancelAnimationFrame(raf);
      unsubscribeView();
      host?.removeEventListener('pointermove', onMove, true);
      host?.removeEventListener('pointerleave', clearHot);
      // Nothing imperative may outlive the canvas: the hot class would strand
      // on an element React is about to unmount anyway, but a stale registry
      // would answer a LATER pane click with wires that are no longer drawn.
      clearHot();
      setLivePreviewWires([]);
    };
  }, [flowStore]);

  return (
    <>
      {/* In the VIEWPORT's layer, for its depth: over the group frames, under
          the wires and the node cards (see DEPTH above). */}
      <ViewportPortal>
        <svg ref={svgRef} className="preview-link" aria-hidden="true" style={{ opacity: 0 }}>
          {/* Everything inside is PANE pixels: the effect writes the inverse of
              the viewport's pan and zoom here (`paneSpaceTransform`). */}
          <g className="preview-link__pane">
            {/* One <g> per wire: its line and its chevrons, so the halo, the
                opacity and the hover weight apply to them as ONE silhouette (the
                chevrons sit on the line in the same ink — two translucent
                elements would darken where they cross). */}
            {Array.from({ length: pathCount }, (_, i) => (
              <g key={i} className="preview-link__wire" data-live={liveKey[i] === '1' ? '' : undefined}>
                <path className="preview-link__path" fill="none" d="" />
                <path className="preview-link__arrows" fill="none" d="" />
              </g>
            ))}
          </g>
        </svg>
      </ViewportPortal>
      {/* The hover label. Its own HTML element rather than a `title` on the
          `<path>`: TooltipLayer resolves its host with `closest('[title]')`
          from an HTMLElement, so a title on an SVG element silently never
          opens one. `aria-hidden` because the wire is decorative and the
          Output node it names is already reachable and announced. */}
      <div ref={labelRef} className="preview-link__label" aria-hidden="true" hidden />
    </>
  );
});
