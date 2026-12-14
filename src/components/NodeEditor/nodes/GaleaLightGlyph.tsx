/**
 * The picture on the Galea node's round light: the signal page in small
 * (owner, 2026-12-14), three traces one above the other, as the page draws
 * its sensor rows: a quick brain wave on top, a muscle row that is flat until
 * a burst at its right end, and an eye row that is flat but for one slow bump
 * at the left. The burst and the bump sit at opposite ends so that at 26 px
 * the picture still reads as three lines, never one knot in the middle.
 *
 * ONE copy for every surface that draws the light: the canvas node's button
 * (GaleaNodeButton) and the inert light of its palette tile and overview card
 * (NodePreviewCard's GaleaCardContent), so the two cannot drift apart.
 *
 * It is drawn in one dark ink, never the page's group colours. The light's own
 * colour is the reading — green, amber, the red blink, grey — and three more
 * colours on it would compete with that. The ink is the same in both themes,
 * as the light's colours are (GaleaNode.css). `aria-hidden`: the button's
 * name and title say what it does.
 */
export function GaleaLightGlyph() {
  return (
    <svg className="galea-node__glyph" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M2 6.5 L4 4.9 L6 7.8 L8 5.1 L10 7.6 L12 4.8 L14 7.9 L16 5.3 L18 7.4 L20 5 L22 6.6" />
      <path d="M2 12 H13.5 L14.6 10 L15.7 14 L16.8 9.8 L17.9 14.2 L19 10.4 L20.1 13.4 L21 12 H22" />
      <path d="M2 18 H5.5 C7.6 18 7.9 15.6 9.7 15.6 C11.5 15.6 11.8 18 13.9 18 H22" />
    </svg>
  );
}
