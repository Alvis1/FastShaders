import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NumberField, type NumberFieldProps } from './NumberField';
import { fieldWheelText, formatFieldNumber, parseFieldNumber, stepFieldText } from '@/utils/numberField';
import { isRoundingOnlyCommit } from '@/components/NodeEditor/menus/ParamRow';

/**
 * The app's number field (components/inputs/NumberField.tsx) and the sites that
 * must use it. Only the LUT editors' field had moved off `<input
 * type="number">`, so every other number field still drew the browser's
 * localized `0,5958`. The text rule itself is utils/numberField.test.ts; this
 * file pins what the node env can see of the component (its rendered markup)
 * and that no number field is left on the native input. The key and wheel
 * wiring is the pure `fieldKeyAction`/`fieldWheelText`, tested there.
 */

const SRC = join(__dirname, '..', '..');
const read = (rel: string) => readFileSync(join(SRC, rel), 'utf8');
/** Source with comments removed, so prose that NAMES the native input never counts as one. */
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const render = (props: Partial<NumberFieldProps>) =>
  renderToStaticMarkup(createElement(NumberField, { text: '0.5', onText: () => {}, value: 0.5, step: 0.1, ...props }));

describe('NumberField — what it renders', () => {
  it('is a TEXT input showing the caller\'s text, announced as a spinbutton with its value and range', () => {
    const html = render({ min: 0, max: 1 });
    expect(html).toContain('type="text"');
    expect(html).not.toContain('type="number"');
    expect(html).toContain('value="0.5"');
    expect(html).toContain('role="spinbutton"');
    expect(html).toContain('aria-valuenow="0.5"');
    expect(html).toContain('aria-valuemin="0"');
    expect(html).toContain('aria-valuemax="1"');
    expect(html).toMatch(/autocomplete="off"/i);
    expect(html).toMatch(/spellcheck="false"/i);
    // A text field takes a touch keyboard's autocorrect and capitalisation, which the number input never did.
    expect(html).toMatch(/autocorrect="off"/i);
    expect(html).toMatch(/autocapitalize="off"/i);
  });

  it('asks for a keypad only where its range has no negatives (iOS\'s decimal and numeric keypads have no minus)', () => {
    expect(render({ min: 0 })).toMatch(/inputmode="decimal"/i);
    expect(render({ min: 1, integer: true })).toMatch(/inputmode="numeric"/i);
    expect(render({})).toMatch(/inputmode="text"/i);
    expect(render({ min: -10 })).toMatch(/inputmode="text"/i);
  });

  it('has no spinbutton value for a junk number, and passes the site\'s own attributes through', () => {
    const html = render({ value: NaN, text: '', className: 'x-field', title: 'Min', 'aria-label': 'radius' });
    expect(html).not.toContain('aria-valuenow');
    expect(html).toContain('class="x-field"');
    expect(html).toContain('title="Min"');
    expect(html).toContain('aria-label="radius"');
  });
});

describe('every number field is the shared one', () => {
  /** Every component file under src. */
  const tsxFiles = (() => {
    const out: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name.endsWith('.tsx')) out.push(relative(SRC, p));
      }
    };
    walk(SRC);
    return out;
  })();

  it('no component renders <input type="number"> — it draws the browser\'s localized separator', () => {
    expect(tsxFiles.length).toBeGreaterThan(50);
    const offenders = tsxFiles.filter((f) => /\btype=\{?["']number["']\}?/.test(code(read(f))));
    expect(offenders).toEqual([]);
  });

  it('DragNumberInput renders it: the edit box of every number switch', () => {
    expect(code(read('components/NodeEditor/inputs/DragNumberInput.tsx'))).toContain('<NumberField');
  });

  // Every number field is the rolling switch since 2026-12-04 (owner: "Add the roller in all location where there is
  // a number"), so these reach the shared field THROUGH it — its edit box.
  it.each([
    ['components/NodeEditor/menus/menuShared.tsx', 'NumberRow (Stripes, Data Viz, Colormap, Data Range, the sink menus)'],
    ['components/Preview/ShaderPreview.tsx', 'a uniform slider\'s min and max'],
    ['components/Preview/FlySettingsMenu.tsx', 'the Fly menu\'s speed and field of view'],
    ['intro/UniformScene.tsx', 'the intro\'s copy of the uniform panel'],
  ])('%s renders the switch (%s)', (rel) => {
    const src = code(read(rel));
    expect(src).toContain('<DragNumberInput');
    expect(src).not.toContain('<NumberField');
  });

  it('a PREFERENCE site\'s switch never opens the graph\'s history bracket', () => {
    // beginInteraction empties the redo stack: a uniform bound, a Fly setting and the intro's picture are not graph
    // state, so their switch says history="none" (the colour picker's rule, `history` there).
    for (const rel of ['components/Preview/ShaderPreview.tsx', 'components/Preview/FlySettingsMenu.tsx', 'intro/UniformScene.tsx']) {
      const src = code(read(rel));
      const switches = src.match(/<DragNumberInput\b[\s\S]*?\/>/g) ?? [];
      expect(switches.length, rel).toBeGreaterThan(0);
      for (const el of switches) expect(el, rel).toContain('history="none"');
    }
    // Every bracket the switch opens (a drag, a run of arrow keys) goes through openBracket, which a preference site skips.
    expect(code(read('components/NodeEditor/inputs/DragNumberInput.tsx'))).toMatch(/const openBracket = useCallback\(\(\) => \{\s*if \(dragRef\.current\.bracketed \|\| history !== 'bracket'\) return;/);
  });

  it('a display copy is INERT: the intro\'s switches open no box, step nothing and take no Tab stop', () => {
    const switches = code(read('intro/UniformScene.tsx')).match(/<DragNumberInput\b[\s\S]*?\/>/g) ?? [];
    expect(switches.length).toBeGreaterThan(0);
    for (const el of switches) expect(el).toMatch(/\sinert\s/);
    const drag = code(read('components/NodeEditor/inputs/DragNumberInput.tsx'));
    expect(drag).toContain('if (editing || inert) return;'); // no press: no drag, no edit box
    expect(drag).toContain('onPointerDown={inert ? undefined : onPress}'); // a side steps nothing
    expect(drag).toContain('tabIndex={inert ? -1 : undefined}'); // nor takes the focus
    expect(drag).toContain("'.drag-num:not(.drag-num--typed):not(.drag-num--inert)'"); // nor gets Tab's hand-off
  });

  it('a switch\'s side names follow the UI language, in a memoized card too: subscribed, never read once', () => {
    for (const rel of ['components/NodeEditor/inputs/DragNumberInput.tsx', 'components/NodeEditor/menus/lutEditorGestures.tsx']) {
      const src = code(read(rel));
      expect(src, rel).toContain('const language = useAppStore((s) => s.language);');
      expect(src, rel).not.toContain('getState().language');
      const sides = src.match(/<DrumSide\b[^\n]*\/>/g) ?? [];
      expect(sides.length, rel).toBe(2);
      for (const el of sides) expect(el, rel).toContain('language={language}');
    }
  });

  it('the text rule has ONE home: utils/numberField.ts', () => {
    for (const fn of ['parseFieldNumber', 'formatFieldNumber']) {
      const homes = [...tsxFiles, ...walkTs()].filter((f) => new RegExp(`function ${fn}\\b`).test(read(f)));
      expect(homes, fn).toEqual(['utils/numberField.ts']);
    }
  });

  it('a typed NumberRow number is held to the row\'s range, as a step is', () => {
    // NumberRow hands its range to the switch, and EVERY write of the switch — drag, side press, typed — goes through
    // one clamp (the prop is renamed so no write can reach the caller around it).
    expect(code(read('components/NodeEditor/menus/menuShared.tsx'))).toMatch(/min=\{min\}\s*max=\{max\}\s*onChange=\{onCommit\}/);
    const drag = code(read('components/NodeEditor/inputs/DragNumberInput.tsx'));
    expect(drag).toContain('onChange: onChangeProp,');
    expect(drag).toContain('(v: number) => onChangeProp(clampFieldNumber(v, min, max)),');
    expect((drag.match(/onChangeProp\(/g) ?? []).length).toBe(1);
  });

  it('a step that leaves the text as it is — at a bound — is swallowed but reports nothing', () => {
    // The native input fired no change there. Reporting the unchanged text made NumberRow (which commits every report,
    // inside a history bracket) push an undo entry that restored nothing and empty the redo stack, per arrow or wheel
    // notch at midpoint's 0.99 (measured in Chrome). The comparison is against the text, never a closed-over value:
    // two wheel notches land before a re-render, so a value-based test skipped a second notch BACK and left the field
    // at 1 with the store at 1.05 (measured too). Both paths still take the event, so the caret and the menu stay put.
    const field = code(read('components/inputs/NumberField.tsx'));
    expect(field).toMatch(/e\.preventDefault\(\);\s*if \(action\.text !== text\) onText\(action\.text\);/);
    expect(field).toMatch(/e\.preventDefault\(\);\s*if \(next === l\.text\) return;\s*l\.text = next;\s*l\.onText\(next\);/);
    // At a bound the step rule really does hand back the same text, which is what the field compares against.
    expect(stepFieldText('0.99', 0.99, 1, false, { step: 0.02, min: 0.01, max: 0.99 })).toBe('0.99');
    expect(fieldWheelText({ deltaX: 0, deltaY: -100, shiftKey: false, ctrlKey: false, metaKey: false, defaultPrevented: false }, '1', 1, { step: 10, max: 1 })).toBe('1');
  });

  it('DragNumberInput opens at 4 places and commits through the shared parse (ParamRow\'s rounding guard assumes both)', () => {
    const drag = code(read('components/NodeEditor/inputs/DragNumberInput.tsx'));
    expect(drag).toContain('setEditText(formatFieldNumber(value, 4));');
    // …and a typed number that changes nothing once held in range (`0.50` over 0.5, past a bound the value already
    // sits at) writes nothing, as a press at a bound does: an undo entry restoring nothing empties the redo stack.
    expect(drag).toMatch(
      /const num = parseFieldNumber\(editText\);\s*if \(num === null\) return;\s*const next = clampFieldNumber\(num, min, max\);\s*if \(next !== value\) onChange\(next\);/,
    );
    expect(read('components/NodeEditor/menus/ParamRow.tsx')).toContain('const EDIT_DECIMALS = 4;');
  });

  it('a click in and out of a ParamRow\'s drag number writes no rounding: what the box shows and commits, the guard knows', () => {
    // The edit box opens at formatFieldNumber(value, 4) and Enter/blur commit parseFieldNumber of that text once it is
    // edited (an untouched box commits nothing since 2026-11-13; an edit can still type the rounding back).
    // Whatever comes back is either the stored number itself (which the switch never commits) or exactly the
    // rounding isRoundingOnlyCommit refuses — never a third number, which would round an import on a click.
    const stored = [0.30358983848622445, -0.30358983848622445, 0.1 + 0.2, 1 / 3, -1 / 3, 0.5, -0.5, 0, -0.00004, 0.00005, 12345.678901, -7.25e-3, 2 ** 52 + 0.5, 1e21, 123456789.987654];
    for (let k = 1; k < 60; k++) stored.push(Math.sin(k * 12.9898) * 10 ** ((k % 9) - 4));
    for (const n of stored) {
      const committed = parseFieldNumber(formatFieldNumber(n, 4));
      expect(committed, String(n)).not.toBeNull();
      expect(committed === n || isRoundingOnlyCommit(committed!, n), `${n} → ${committed}`).toBe(true);
    }
    // A junk stored number opens an EMPTY box, which commits nothing.
    for (const n of [NaN, Infinity, -Infinity]) expect(parseFieldNumber(formatFieldNumber(n, 4))).toBeNull();
  });
});

/** Every non-test .ts file under src. */
function walkTs(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') && !e.name.endsWith('.d.ts')) out.push(relative(SRC, p));
    }
  };
  walk(SRC);
  return out;
}
