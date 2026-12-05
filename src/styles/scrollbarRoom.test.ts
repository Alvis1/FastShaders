import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * A right-click menu that scrolls must grow by its scrollbar, never scroll
 * sideways. Two engines got this wrong in two different ways (2026-12-01):
 *
 * - FIREFOX (the Windows report: "squeezed so scrollbars appear horizontally,
 *   although there is enough space") leaves an `overflow: auto` scrollbar out
 *   of a fit-to-content width, so Windows' ~17px bar landed INSIDE the width
 *   the rows had asked for. reset.css reserves the room there with
 *   `scrollbar-gutter: stable`, under a Firefox-only `@supports`, for a LIST
 *   of selectors — a renamed class drops out of that list with no error, and
 *   no browser this suite or CI can run shows it. Hence the first test.
 *
 * - WEBKIT (Safari, the macOS desktop app) lays the list's rows out at their
 *   width from BEFORE the scrollbar appeared whenever the menu's flex box
 *   carries a `min-width` — a 6px horizontal scroll on every menu held at
 *   260px that also scrolled. The floor is the list's own content instead
 *   (`.context-menu__list::before`). Hence the second.
 *
 * The CSS is read as text: the suite runs under node, with no layout engine.
 */

const SRC = join(__dirname, '..');
const decomment = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');

function cssFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) cssFiles(p, out);
    else if (entry.endsWith('.css')) out.push(p);
  }
  return out;
}

/** The body of the first rule whose selector is exactly `selector`. */
function ruleBody(css: string, selector: string): string | null {
  const at = css.indexOf(`${selector} {`);
  if (at < 0) return null;
  const open = css.indexOf('{', at);
  return css.slice(open + 1, css.indexOf('}', open));
}

describe('scrollbar room', () => {
  const reset = decomment(readFileSync(join(SRC, 'styles/reset.css'), 'utf8'));

  it('Firefox reserves the gutter on boxes that every stylesheet still defines', () => {
    const block = /@supports \(-moz-appearance: none\) \{([\s\S]*?)\{\s*scrollbar-gutter: stable;\s*\}\s*\}/.exec(reset);
    expect(block, 'the Firefox-only gutter block in reset.css').not.toBeNull();
    const selectors = block![1].split(',').map((s) => s.trim()).filter(Boolean);
    expect(selectors).toContain('.context-menu__list');

    const others = cssFiles(SRC)
      .filter((f) => !f.endsWith(join('styles', 'reset.css')))
      .map((f) => decomment(readFileSync(f, 'utf8')))
      .join('\n');
    for (const sel of selectors) {
      // Every class in the selector must be one some OTHER stylesheet styles —
      // the box it names has to exist for the reservation to land anywhere.
      for (const cls of sel.match(/\.[\w-]+/g) ?? []) {
        expect(others, `${sel}: ${cls} is styled nowhere else — renamed?`).toMatch(
          new RegExp(`\\${cls}(?![\\w-])`),
        );
      }
    }
  });

  it('the context menu floor is the list content, never a min-width on the flex box', () => {
    const menuCss = decomment(
      readFileSync(join(SRC, 'components/NodeEditor/menus/ContextMenu.css'), 'utf8'),
    );
    const menu = ruleBody(menuCss, '.context-menu');
    expect(menu).not.toBeNull();
    expect(menu).toMatch(/display: flex;/);
    expect(menu, 'a min-width here is the WebKit sideways-scroll trap').not.toMatch(/min-width:/);
    expect(menu).toMatch(/--menu-floor: 258px;/);

    const floor = ruleBody(menuCss, '.context-menu__list::before');
    expect(floor).not.toBeNull();
    expect(floor).toMatch(/width: var\(--menu-floor\);/);
    // No other rule may put a min-width back on the shell either (the touch
    // media query used to).
    expect(menuCss).not.toMatch(/\.context-menu \{[^}]*min-width:/);
  });
});
