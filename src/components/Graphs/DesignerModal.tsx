/**
 * Embeds the standalone Node Designer (node-designer.html) in a modal, deep-linked
 * to one node type, so node-editor.html's overview table and the designer read as
 * one tool: click a designable node's preview → design its glyph right there.
 *
 * Only reachable for rows whose def has `getFlowNodeType(def) === 'shader'` —
 * those are the ones the designer's glyph path can actually edit. GraphsPage owns
 * that routing decision; see the `designable` flag there.
 *
 * DO NOT ADD `sandbox` TO THE IFRAME. The designer is first-party and REQUIRES
 * same-origin privileges: it persists UI state under localStorage `nd:*` keys and
 * saves glyphs through the dev-server `/__nd/glyphs` endpoint. A `sandbox`
 * attribute without `allow-same-origin` would silently break its save path (writes
 * would appear to succeed and land nowhere); a sandbox WITH `allow-same-origin`
 * plus `allow-scripts` is not a boundary at all. There is nothing to harden here —
 * the frame runs the same code the top-level page does.
 */
import { useModalKeys } from '@/components/Modals/useModalKeys';
import { useInertOutside } from '@/components/Modals/useInertOutside';
// The Graphs-page modal chrome, shared with GraphModal — one class set for
// both (`gm__`), so the two headers cannot drift apart again.
import './GraphModal.css';

export interface DesignerModalProps {
  /** Registry node type — the designer's `?node=` deep-link target. */
  type: string;
  /** Human label for the header (def.label). */
  label: string;
  onClose: () => void;
}

/**
 * Resolve node-designer.html against the app's base path. Base is '/FastShaders/'
 * on the web but '/' in the desktop profile, and the page can be served from a
 * non-http scheme (tauri://) — so mirror resolveAssetUrl() in
 * src/engine/tslToPreviewHTML.ts rather than hardcoding either base.
 */
function designerUrl(type: string): string {
  const base = import.meta.env.BASE_URL;
  const path = `node-designer.html?node=${encodeURIComponent(type)}`;
  if (typeof window === 'undefined') return `${base}${path}`;
  return new URL(`${base}${path}`, window.location.href).href;
}

export function DesignerModal({ type, label, onClose }: DesignerModalProps) {
  // Mirrors GraphModal's Escape handling so both modals close identically.
  useModalKeys(true, (e) => {
    if (e.key === 'Escape') onClose();
  });
  // The overview page behind it is inert: Tab walked from Close out to the
  // page's search field.
  const inertOutside = useInertOutside();

  return (
    <div ref={inertOutside} className="gm__backdrop gm__backdrop--full" onClick={onClose}>
      <div className="gm__panel gm__panel--full" onClick={(e) => e.stopPropagation()}>
        <header className="gm__head">
          <div className="gm__titles">
            <h2 className="gm__title">{label}</h2>
            <span className="gm__sub">{type}</span>
          </div>
          {/* Saving a glyph rewrites src/.../glyphs/customGlyphs.ts, which is in
              THIS page's module graph (NodePreviewCard → NodeGlyph → customGlyphs),
              so Vite HMR repaints the row previews behind the modal on save. */}
          <span className="gm__aside">Node Designer · saved glyphs hot-reload the table behind this modal</span>
          <button className="gm__close" onClick={onClose} title="Close (Esc)">
            ✕
          </button>
        </header>

        <iframe
          className="gm__frame"
          src={designerUrl(type)}
          title={`Node Designer — ${label}`}
        />
      </div>
    </div>
  );
}
