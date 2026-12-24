import { describe, it, expect } from 'vitest';
import {
  formatNodeLabel,
  formatCategoryLabel,
  nodeDescription,
  nodeDescLV,
  nodeLabelLV,
  portLabel,
  nodeSearchLV,
  t,
} from './index';
import { NODE_REGISTRY } from '@/registry/nodeRegistry';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Runtime behaviour of the i18n helpers against the REAL translation data
 * (node-i18n.json + lv.json). Covers the two invariants that matter: English
 * mode / missing keys fall back to canonical English, and Latvian mode returns
 * the "Latviešu (English)" bilingual form for labels while descriptions and UI
 * strings return Latvian-only.
 */
describe('i18n helpers', () => {
  it('English mode returns the canonical English unchanged', () => {
    expect(formatNodeLabel('Multiply', 'mul', 'en')).toBe('Multiply');
    expect(formatCategoryLabel('Arithmetic', 'arithmetic', 'en')).toBe('Arithmetic');
    expect(nodeDescription('Multiplies inputs', 'mul', 'en')).toBe('Multiplies inputs');
    expect(portLabel('Color', 'en')).toBe('Color');
    expect(t('Save', 'en')).toBe('Save');
  });

  it('Latvian node labels are bilingual "Latviešu (English)"', () => {
    // Read the Latvian word from the table rather than pinning the literal: `mul` is
    // designable, so the Node Designer's Name (LV) field can legitimately rewrite this
    // entry in node-i18n.json, and a hardcoded 'Reizināt' would turn a correct rename
    // into a red suite — which gates the release workflow. The FORM is what this test
    // is about ("LV (EN)" vs bare LV), and the form survives any rename.
    const lv = nodeLabelLV('mul');
    expect(lv).toBeTruthy();
    expect(formatNodeLabel('Multiply', 'mul', 'lv')).toBe(`${lv} (Multiply)`);
    // bilingual=false → Latvian word alone (for tight palette tiles)
    expect(formatNodeLabel('Multiply', 'mul', 'lv', false)).toBe(lv);
  });

  it('falls back to English when a node has no Latvian entry', () => {
    expect(formatNodeLabel('Whatever', '__no_such_type__', 'lv')).toBe('Whatever');
    expect(nodeLabelLV('__no_such_type__')).toBe('');
  });

  it('descriptions return Latvian-only in LV mode and preserve undefined', () => {
    const lv = nodeDescription('Multiplies inputs per channel', 'mul', 'lv');
    expect(lv).toBe(nodeDescLV('mul'));
    expect(lv).not.toBe('Multiplies inputs per channel');
    expect(lv && lv.length).toBeGreaterThan(0);
    // undefined English description stays undefined (no fabricated string)
    expect(nodeDescription(undefined, '__no_such_type__', 'en')).toBeUndefined();
    expect(nodeDescription(undefined, '__no_such_type__', 'lv')).toBeUndefined();
  });

  it('categories: Latvian-only by default, bilingual on request', () => {
    expect(formatCategoryLabel('Arithmetic', 'arithmetic', 'lv')).toBe('Aritmētika');
    expect(formatCategoryLabel('Arithmetic', 'arithmetic', 'lv', true)).toBe('Aritmētika (Arithmetic)');
  });

  it('ports translate known labels and fall back on single-letter ids', () => {
    expect(portLabel('Color', 'lv')).toBe('Krāsa');
    expect(portLabel('A', 'lv')).toBe('A'); // no translation → unchanged
  });

  it('UI strings key off the English text and fall back to it', () => {
    expect(t('Save', 'lv')).toBe('Saglabāt');
    expect(t('__string with no translation__', 'lv')).toBe('__string with no translation__');
  });

  it('Latvian search haystack lets a Latvian term match a node', () => {
    expect(nodeSearchLV('mul')).toContain('reizināt');
    expect(nodeSearchLV('dot')).toContain('skalārais');
  });

  it('asset tiles use a translated node-count plural, not an appended "s"', () => {
    // The three tiles (PresetCard / TextureCard / SavedGroupCard) used to render
    // `${n} ${n === 1 ? 'node' : 'nodes'}` inline, so a Latvian user read an
    // English word under every preset while lv.json already carried it. Latvian
    // inflects the noun with the number, so the fix is TWO keys with the digit
    // outside them ("1 mezgls" / "5 mezgli") — never one key plus an appended
    // "s". Both halves are pinned here: the words exist, and every card still
    // routes the word through t() (re-inlining it fails silently, in LV only).
    expect(t('node', 'lv')).not.toBe('node');
    expect(t('nodes', 'lv')).not.toBe('nodes');
    expect(t('node', 'lv')).not.toBe(t('nodes', 'lv'));
    for (const file of ['PresetCard.tsx', 'TextureCard.tsx', 'SavedGroupCard.tsx']) {
      const src = readFileSync(
        fileURLToPath(new URL(`../components/NodeEditor/${file}`, import.meta.url)),
        'utf8',
      );
      // The ternary itself is fine — what must not come back is rendering it
      // WITHOUT t(), so pin the wrapped form rather than banning the branch.
      expect(src, `${file} no longer asks t() for the count word`).toContain(
        "t(memberCount === 1 ? 'node' : 'nodes', language)",
      );
    }
  });

  it('the Discard truthiness hint is translated', () => {
    const en = NODE_REGISTRY.get('output')!.inputs.find((p) => p.id === 'discard')!.description!;
    expect(t(en, 'en')).toBe(en);
    expect(t(en, 'lv')).not.toBe(en); // fails if the lv.json key drifts by one char
    expect(t(en, 'lv')).toContain('Lielāks par');
  });
});

/**
 * Latvian is the app's DEFAULT language (a Latvian research project; the user
 * English is the default (2026-09-08; it was Latvian from 2026-08-29), with
 * Latvian one click away on the toolbar's LV button — and the eval study arms
 * carry their own switch on the consent dialog, which is what that earlier
 * default existed to serve. This is a product decision a refactor of the
 * store's boot-time `loadString` call could silently flip, and nothing would
 * fail — the app would simply come up in the wrong language for every new user.
 */
describe('default UI language', () => {
  it('is English for a browser with no stored preference', () => {
    const src = readFileSync(fileURLToPath(new URL('../store/useAppStore.ts', import.meta.url)), 'utf8');
    const line = src.split('\n').find((l) => l.includes("loadString('fs:lang'"));
    expect(line, "the store no longer reads fs:lang").toBeTruthy();
    expect(line, 'the fs:lang fallback must be en').toContain("'fs:lang', 'en'");
  });

  it("index.html's pre-paint guard resolves an absent fs:lang to en, like the store", () => {
    // The guard is the ONLY writer of <html lang> for a first-time visitor, and it
    // once defaulted to 'en' while the store defaulted to 'lv', so a first-time
    // visitor got a document advertising the wrong language: wrong screen-reader
    // phonetics, a spurious browser translate prompt, and the wrong spellcheck
    // dictionary over every note and shader-name field. WCAG 3.1.1 Level A. The
    // two resolutions must stay mirror images WHICHEVER way the default points;
    // nothing at runtime fails when they drift.
    const html = readFileSync(fileURLToPath(new URL('../../index.html', import.meta.url)), 'utf8');
    const line = html.split('\n').find((l) => l.includes("setAttribute('lang'"));
    expect(line, 'index.html no longer stamps <html lang>').toBeTruthy();
    expect(line, "an absent fs:lang must resolve to 'en'").toContain("=== 'lv' ? 'lv' : 'en'");
  });

  it('the store applies <html lang> at init, not only on toggle', () => {
    // `applyLangAttribute` had exactly ONE call site — inside setLanguage — so on
    // node-editor.html and node-designer.html (neither of which carries the inline
    // guard) the attribute never matched the UI until the user toggled the language,
    // while two source comments claimed the store re-applied it on init.
    const src = readFileSync(fileURLToPath(new URL('../store/useAppStore.ts', import.meta.url)), 'utf8');
    expect(src).toContain('applyLangAttribute(useAppStore.getState().language);');
  });

  it("index.html keeps browser translation off: Chrome's and Firefox's can both crash the app", () => {
    const html = readFileSync(fileURLToPath(new URL('../../index.html', import.meta.url)), 'utf8');
    expect(html, 'Chrome by itself').toContain('\n    <meta name="google" content="notranslate" />');
    expect(html, 'Chrome when a visitor starts it, and Firefox; on <html> alone Firefox still translates the text').toContain('\n  <body translate="no">');
  });

  it('shows the language that is ON on every language button (owner, 2026-11-26), with a list on a right-click', () => {
    const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
    const toolbar = read('../components/Layout/Toolbar.tsx');
    const sw = read('../eval/LangSwitch.tsx');
    for (const src of [toolbar, sw]) {
      expect(src).toContain("{language === 'lv' ? 'LV' : 'EN'}");
      expect(src).toContain('options={LANGUAGE_OPTIONS}');
    }
    // The name carries the state; a two-language state is not a press.
    expect(toolbar).not.toMatch(/toolbar__lang[\s\S]{0,400}aria-pressed/);
  });
});
