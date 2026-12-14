/**
 * The Galea node on every surface that draws or adds a node.
 *
 * A node is one registry entry seen from many places, and each place fails
 * QUIETLY when it is missed: an unregistered flow type renders as React Flow's
 * default box, a card without a dispatch branch renders as a generic shader
 * card, a footprint the layout engine does not know overlaps its neighbours.
 * The vitest env is `node` (no DOM), so the components are pinned on their
 * source, the way the Sound node's are.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { NODE_REGISTRY, getAllDefinitions, getEditorDefinitions, getFlowNodeType, searchNodes } from '@/registry/nodeRegistry';
import { STUDY_WITHHELD_NODE_TYPES } from '@/registry/editorVisibility';
import { ALSO_LISTED_IN, CATEGORIES, listedInCategory } from '@/registry/nodeCategories';
import { nodeTypes, rawNodeTypes } from '../flowTypes';
import { GaleaNode } from './GaleaNode';
import { COST_SCALED_TYPES, estimateNodeSize } from '@/engine/layoutEngine';
import { makeNode } from '@/test-utils';
import { GALEA_HEADER_H, GALEA_W, galeaBodyHeight } from './galeaGeometry';
import { GALEA_GROUPS, GALEA_OUTPUTS, GALEA_OUTPUT_LABELS } from '@/utils/galeaOutputs';
import { freshNodeCost } from '@/utils/nodeCost';
import { bakeClassOf } from '@/utils/bakePlan';
import { previewableOutputs, resolveNodePreview } from '@/utils/nodePreview';
import { defaultAttachHandle } from '@/utils/nodeAttach';
import { formatNodeLabel, nodeDescription, portLabel, t } from '@/i18n';
import lv from '@/i18n/lv.json';
import nodeI18n from '@/i18n/node-i18n.json';

const SRC = path.resolve(__dirname, '..', '..', '..');
const read = (...rel: string[]) => readFileSync(path.join(SRC, ...rel), 'utf8');
/** Source without comments: a rule is about code, not about prose. */
const codeOf = (text: string) => text.replace(/\{?\/\*[\s\S]*?\*\/\}?/g, '').replace(/^\s*\/\/.*$/gm, '');

const def = NODE_REGISTRY.get('galeaNode')!;

describe('the registry entry', () => {
  it('is an input node with its own flow type, no inputs and 22 float outputs', () => {
    expect(def).toBeTruthy();
    expect(def.label).toBe('Galea');
    expect(def.category).toBe('input');
    expect(getFlowNodeType(def)).toBe('galea');
    expect(def.inputs).toHaveLength(0);
    expect(def.outputs).toHaveLength(22);
  });

  it('is found by its name and by what it measures', () => {
    for (const query of ['galea', 'eeg', 'emg', 'heart rate', 'biofeedback', 'openbci']) {
      expect(searchNodes(query).map((d) => d.type), query).toContain('galeaNode');
    }
    expect(getEditorDefinitions().map((d) => d.type)).toContain('galeaNode');
  });

  it('costs nothing: a uniform read is free, as Sound is', () => {
    expect(freshNodeCost('galeaNode')).toBe(0);
  });

  it('bakes frozen, as every live input does', () => {
    expect(bakeClassOf('galeaNode')).toBe(bakeClassOf('soundNode'));
  });

  it('is the only type a study withholds, and it is a real registry type', () => {
    for (const type of STUDY_WITHHELD_NODE_TYPES) expect(NODE_REGISTRY.get(type), type).toBeTruthy();
    expect(getAllDefinitions().filter((d) => STUDY_WITHHELD_NODE_TYPES.has(d.type)).map((d) => d.type)).toEqual(['galeaNode']);
  });
});

describe('the canvas registration', () => {
  it('flowTypes.ts registers `galea` as the GaleaNode component, memoised like every node', () => {
    expect(rawNodeTypes.galea).toBe(GaleaNode);
    expect(Object.keys(nodeTypes)).toContain('galea');
  });

  it('the AppNode union names it, so `node.type === \'galea\'` narrows', () => {
    const types = read('types', 'node.types.ts');
    expect(types).toContain("export type GaleaFlowNode = Node<ShaderNodeData, 'galea'>;");
    expect(types).toMatch(/export type AppNode =[\s\S]*?\| GaleaFlowNode\b/);
    expect(read('registry', 'nodeRegistry.ts')).toMatch(/export type FlowNodeType =[^;]*'galea'/);
  });

  it('the overview\'s graph viewer draws the same components (the shared nodeTypes table)', () => {
    expect(read('components', 'Graphs', 'GraphModal.tsx')).toMatch(/import \{ nodeTypes, edgeTypes \} from '@\/components\/NodeEditor\/flowTypes'/);
  });
});

describe('the canvas card', () => {
  const node = read('components', 'NodeEditor', 'nodes', 'GaleaNode.tsx');
  const code = codeOf(node);

  it('is as compact as Sound: the light, a status dot and the sockets — no control on the face', () => {
    expect(code).toContain('<GaleaNodeButton');
    expect(code).toContain('galea-node__dot');
    expect(code).not.toMatch(/<input|<select|DragNumberInput|NumberField|<textarea/);
  });

  it('draws one float source handle per DRAWN output, on the right edge', () => {
    expect(code).toMatch(/drawn\.map\(\(out, i\) => \(\s*<TypedHandle[\s\S]*?type="source"[\s\S]*?position=\{Position\.Right\}[\s\S]*?id=\{out\}[\s\S]*?dataType="float"/);
    expect(code).toContain('galeaDrawnOutputs(');
  });

  it('prices itself live and re-measures on a scale change, like every cost-scaled card', () => {
    expect(code).toContain('useLiveNodeCost(');
    expect(code).toContain('useCostChrome(');
    expect(code).toContain('useRemeasureOnScale(');
    expect(COST_SCALED_TYPES.has('galea')).toBe(true);
  });

  it('reads the wired sockets through a PRIMITIVE selector (a string), so an unrelated edit re-renders nothing', () => {
    expect(code).toMatch(/const wiredKey = useAppStore\(\(s\) => \{[\s\S]*?return key;\s*\}\);/);
  });

  it('paints its own opaque body and never restyles by surface', () => {
    expect(code).toContain("background: 'var(--node-bg)'");
  });
});

describe('the arm light', () => {
  const button = read('components', 'NodeEditor', 'nodes', 'GaleaNodeButton.tsx');
  const code = codeOf(button);

  it('is a real <button>, pressable without dragging the node', () => {
    expect(code).toMatch(/<button\s+type="button"/);
    expect(code).toContain("'shader-node__sound-btn nodrag galea-node__light'");
    expect(code).toContain('aria-pressed={active}');
  });

  it('holds the small picture of the signal page, the ONE copy the tile draws too', () => {
    expect(code).toMatch(/aria-pressed=\{active\}\s*>\s*<GaleaLightGlyph \/>\s*<\/button>/);
    const glyph = read('components', 'NodeEditor', 'nodes', 'GaleaLightGlyph.tsx');
    // A picture, never a control or a second name: the button says what it does.
    expect(glyph).toContain('aria-hidden="true"');
    expect(glyph).toContain('className="galea-node__glyph"');
    expect(codeOf(glyph)).not.toMatch(/onClick|<button|tabIndex|<title/);
    // One ink, the same in both themes, and never a pointer target.
    const css = read('components', 'NodeEditor', 'nodes', 'GaleaNode.css');
    const rule = css.slice(css.indexOf('.galea-node__glyph {'), css.indexOf('.galea-node__dot {'));
    expect(rule).toContain('pointer-events: none');
    expect(rule).not.toMatch(/var\(--/);
    expect(css).toContain('.shader-node__sound-btn.galea-node__light {');
  });

  it('in a study it is disabled and its click does nothing', () => {
    expect(code).toContain('disabled={study}');
    expect(code).toMatch(/const study = isEvalMode\(\);/);
    expect(code).toMatch(/if \(study\) return;\s*if \(!available\) \{\s*showGaleaDesktopNotice\(\);\s*return;\s*\}/);
  });

  it('where the build cannot stream, a click only opens the notice — before any arm', () => {
    const click = code.slice(code.indexOf('onClick={'), code.indexOf('title={'));
    expect(click.indexOf('showGaleaDesktopNotice()')).toBeGreaterThan(-1);
    expect(click.indexOf('showGaleaDesktopNotice()')).toBeLessThan(click.indexOf('armGalea('));
    expect(code).toContain('galea-node__light--away');
  });

  it('says what a click does, and that nothing is recorded', () => {
    expect(code).toContain('Connect to the Galea headset. Nothing is recorded, and the downloaded shader does not connect to anything.');
    expect(code).toContain('Click to disconnect.');
  });
});

describe('the palette tile and the overview card', () => {
  const card = read('components', 'NodeEditor', 'NodePreviewCard.tsx');

  it('has its own dispatch branch, so it never falls through to the generic shader card', () => {
    expect(card).toMatch(/flowType === 'galea' \? \(\s*<FitNodeHeading[^>]*><GaleaCardContent \{\.\.\.shared\} \/><\/FitNodeHeading>/);
  });

  it('inherits the live node\'s class and geometry', () => {
    const body = card.slice(card.indexOf('function GaleaCardContent'), card.indexOf('OutputCardContent — static replica'));
    expect(body).toContain('<CardShell {...props} nodeClassName="galea-node" hideOutput>');
    expect(body).toContain('galeaBodyHeight(GALEA_DEFAULT_SHOWN.length)');
    expect(body).toContain('galeaOutTop(i)');
    expect(body).toContain('GALEA_BTN_TOP');
    expect(body).toContain('GALEA_DOT_TOP');
  });

  it('its light is INERT: a plain div, never a button, so a tile is no way to start a stream', () => {
    const body = codeOf(card.slice(card.indexOf('function GaleaCardContent'), card.indexOf('OutputCardContent — static replica')));
    expect(body).toContain('shader-node__sound-btn--inert');
    expect(body).not.toMatch(/<button|onClick|GaleaNodeButton|armGalea|tabIndex/);
  });

  it('its light holds the canvas light\'s picture, from the same component', () => {
    const body = codeOf(card.slice(card.indexOf('function GaleaCardContent'), card.indexOf('OutputCardContent — static replica')));
    expect(body).toMatch(/className="shader-node__sound-btn shader-node__sound-btn--inert galea-node__light" aria-hidden="true">\s*<GaleaLightGlyph \/>/);
    expect(card).toContain("import { GaleaLightGlyph } from './nodes/GaleaLightGlyph';");
  });
});

describe('the palette tabs', () => {
  it('lists Galea under DataViz as well as Inputs, and its category stays Input', () => {
    expect(def.category).toBe('input');
    expect(listedInCategory(def, 'input')).toBe(true);
    expect(listedInCategory(def, 'dataviz')).toBe(true);
    expect(listedInCategory(def, 'noise')).toBe(false);
  });

  it('names only registry nodes of ANOTHER category, under tabs that exist', () => {
    const tabs = new Set(CATEGORIES.map((c) => c.id));
    for (const [tab, types] of Object.entries(ALSO_LISTED_IN)) {
      expect(tabs.has(tab as never)).toBe(true);
      for (const type of types ?? []) {
        const listed = NODE_REGISTRY.get(type);
        expect(listed, type).toBeTruthy();
        expect(listed!.category).not.toBe(tab);
      }
    }
  });

  it('the content browser filters a tab through that rule, over the defs this session may offer', () => {
    const browser = codeOf(read('components', 'NodeEditor', 'ContentBrowser.tsx'));
    expect(browser).toContain('defs = allDefs.filter((d) => listedInCategory(d, activeCategory));');
    expect(browser).toMatch(/const allDefs = useMemo\(\s*\(\) => getEditorDefinitions\(/);
  });

  it('stays a leaf the comparison page can import', () => {
    const src = read('registry', 'nodeCategories.ts');
    expect(src.match(/^import .*$/gm)).toEqual(["import type { NodeCategory } from '@/types';"]);
  });
});

describe('the auto-layout footprint', () => {
  it('is the geometry module\'s size for the sockets the node shows', () => {
    const fresh = estimateNodeSize(makeNode('g', 'galeaNode'));
    expect(fresh.width).toBe(GALEA_W);
    expect(fresh.height).toBe(GALEA_HEADER_H + galeaBodyHeight(4));

    const all = estimateNodeSize(makeNode('g', 'galeaNode', { outputs: GALEA_OUTPUTS.join(',') }));
    expect(all.width).toBe(GALEA_W);
    expect(all.height).toBe(GALEA_HEADER_H + galeaBodyHeight(22));
    expect(all.height).toBeGreaterThan(fresh.height);

    const none = estimateNodeSize(makeNode('g', 'galeaNode', { outputs: '' }));
    expect(none.height).toBe(fresh.height);
  });

  it('is bounded for whatever the stored list holds', () => {
    const tallest = GALEA_HEADER_H + galeaBodyHeight(22);
    for (const outputs of ['x,'.repeat(10000), [...GALEA_OUTPUTS, ...GALEA_OUTPUTS].join(','), 5 as never]) {
      const size = estimateNodeSize(makeNode('g', 'galeaNode', { outputs }));
      expect(size.height).toBeLessThanOrEqual(tallest);
      expect(Number.isFinite(size.height)).toBe(true);
    }
  });
});

describe('Preview and Attach offer the sockets on the card, not all twenty-two', () => {
  const ids = (values?: Record<string, string | number>) =>
    previewableOutputs(makeNode('g', 'galeaNode', values)).map((p) => p.id);

  it('a fresh node offers its four default sockets, in table order', () => {
    expect(ids()).toEqual(['alpha', 'emg', 'eda_response', 'beat']);
  });

  it('follows the stored list, and offers nothing when none is shown', () => {
    expect(ids({ outputs: 'hr,delta' })).toEqual(['delta', 'hr']);
    expect(ids({ outputs: GALEA_OUTPUTS.join(',') })).toEqual([...GALEA_OUTPUTS]);
    expect(ids({ outputs: '' })).toEqual([]);
    // Junk reads as the defaults, as the card draws it.
    expect(ids({ outputs: 5 as never })).toEqual(['alpha', 'emg', 'eda_response', 'beat']);
    expect(ids({ outputs: 'nope,alpha,__proto__' })).toEqual(['alpha']);
  });

  it('Alt+click and Attach start on a socket that is on the card', () => {
    const node = makeNode('g', 'galeaNode');
    // The first DECLARED output (Delta) is not drawn by default.
    expect(def.outputs[0].id).toBe('delta');
    expect(previewableOutputs(node)[0].id).toBe('alpha');
    expect(defaultAttachHandle(node, null)).toBe('alpha');
    expect(defaultAttachHandle(makeNode('g', 'galeaNode', { outputs: '' }), null)).toBeNull();
  });

  it('a preview of an output that is no longer shown ends', () => {
    const shown = makeNode('g', 'galeaNode', { outputs: 'alpha,hr' });
    expect(resolveNodePreview([shown], { nodeId: 'g', handleId: 'hr' })).toEqual({ nodeId: 'g', handleId: 'hr' });
    const hidden = makeNode('g', 'galeaNode', { outputs: 'alpha' });
    expect(resolveNodePreview([hidden], { nodeId: 'g', handleId: 'hr' })).toBeNull();
  });

  it('every other several-output node still offers all of its outputs', () => {
    for (const type of ['soundNode', 'toHsl', 'split', 'imageNode']) {
      const d = NODE_REGISTRY.get(type)!;
      expect(previewableOutputs(makeNode('n', type)).map((p) => p.id), type).toEqual(d.outputs.map((o) => o.id));
    }
  });
});

describe('the settings menu and the web notice are mounted', () => {
  it('the node menu dispatches to the Galea settings by registry type', () => {
    expect(read('components', 'NodeEditor', 'menus', 'NodeSettingsMenu.tsx'))
      .toMatch(/registryType === 'galeaNode' && <GaleaNodeSettings nodeId=\{nodeId\} \/>/);
  });

  it('the notice is an overlay of BOTH layouts (the embed has no toolbar to carry it)', () => {
    const layout = read('components', 'Layout', 'AppLayout.tsx');
    expect(layout).toContain('<GaleaDesktopModal />');
    const overlays = layout.slice(layout.indexOf('const OVERLAYS'), layout.indexOf('<GaleaDesktopModal />') + 30);
    expect(overlays).toContain('<GaleaDesktopModal />');
  });

  it('the notice is a real modal dialog: inert outside, Escape closes, links only from the one download list', () => {
    const modal = read('components', 'Modals', 'GaleaDesktopModal.tsx');
    const code = codeOf(modal);
    expect(code).toContain('<div ref={inertOutside} className="csv-import-modal__backdrop"');
    expect(code).toMatch(/role="dialog"\s+aria-modal\s+aria-labelledby="galea-desktop-title"/);
    expect(code).toMatch(/useModalKeys\(open, \(e\) => \{\s*if \(e\.key === 'Escape'\) hideGaleaDesktopNotice\(\);/);
    expect(code).toContain('downloadsFor(platform).map(');
    expect(code).toContain('href={releaseDownloadUrl(d.file)}');
    // No address of its own: a second list of links is a list that goes stale.
    expect(code).not.toMatch(/https?:\/\//);
    // On a platform with no build the sentence stands alone.
    expect(code).toMatch(/\{platform && \(\s*<span className="limit-modal__desktop-links">/);
    expect(code).toContain('The FastShaders desktop app runs on Windows and macOS.');
  });

  it('the notice module is a leaf nothing else can use to reach the session', () => {
    const notice = read('utils', 'galeaNotice.ts');
    expect(notice).not.toMatch(/^\s*import\s/m);
  });
});

/**
 * "Signals…" in the node's menu opens the signal page in the web browser: a
 * page the desktop app serves on this computer only (src-tauri/src/
 * galea_view.rs), with every output, every sensor's trace, each channel's
 * health and the node's filters. The consent model (only the light starts a
 * stream; the page can ask for a filter and nothing else) is held in
 * utils/galeaSession.test.ts, the page's text in utils/galeaViewPage.test.ts
 * and the server in galea_view.rs's own tests. Here: where the button is
 * drawn, and that the popup it replaced is gone.
 */
describe('the signal page\'s button', () => {
  const menu = codeOf(read('components', 'NodeEditor', 'menus', 'GaleaNodeSettings.tsx'));

  it('is drawn only where a stream is possible: the desktop app, never a study session', () => {
    const at = menu.indexOf("t('Signals…', language)");
    expect(at).toBeGreaterThan(-1);
    // The nearest gate above the button is `canStream`, which is galeaAvailable().
    const gate = menu.lastIndexOf('{canStream && (', at);
    expect(gate).toBeGreaterThan(-1);
    // …and the button is INSIDE that block: one <div>, one <button>, the
    // label, and the one line that says the browser did not open.
    expect(menu.slice(gate)).toMatch(
      /^\{canStream && \(\s*<div style=\{\{ \.\.\.lineStyle, paddingTop: 0 \}\}>\s*<button\b[^<]*?>\s*\{t\('Signals…', language\)\}\s*<\/button>\s*\{viewFailed && \(\s*<span style=\{hintStyle\} role="status">\s*\{t\('The signal page could not be opened in a web browser\.', language\)\}\s*<\/span>\s*\)\}\s*<\/div>\s*\)\}/,
    );
    expect(menu).toContain('const canStream = galeaAvailable();');
    // The opener refuses on its own as well: the button is not the only gate.
    expect(read('utils', 'galeaSession.ts')).toMatch(
      /export function openGaleaView\(language: string\): Promise<boolean> \{\s*if \(!galeaAvailable\(\)\) return Promise\.resolve\(false\);/,
    );
  });

  it('says what it opens and that opening connects to nothing', () => {
    expect(menu).toContain(
      "title={t('Opens a page in your web browser with every sensor’s signal, how well each electrode sits, and these filters. Opening it connects to nothing', language)}",
    );
  });

  it('opens a page outside the app, so nothing in the app is a dialog for it: the popup is gone', () => {
    for (const rel of [
      ['components', 'Modals', 'GaleaMonitorModal.tsx'],
      ['components', 'Modals', 'GaleaMonitorModal.css'],
      ['components', 'Layout', 'GaleaMonitorLauncher.tsx'],
      ['utils', 'galeaMonitor.ts'],
    ]) {
      expect(existsSync(path.join(SRC, ...rel)), rel.join('/')).toBe(false);
    }
    const layout = read('components', 'Layout', 'AppLayout.tsx');
    expect(layout).not.toMatch(/GaleaMonitor/);
    // The menu stays open under the page: it no longer closes itself.
    expect(menu).not.toMatch(/closeContextMenu/);
    // And the webview keeps no trace, no channel health: it never gets them.
    const session = read('utils', 'galeaSession.ts');
    expect(session).not.toMatch(/GALEA_FRAME_SIGNALS|GALEA_FRAME_QUALITY|galeaMonitor/);
  });

  it('the page says that the signals are made up while the source is Simulated, and Rust holds what that line claims', () => {
    const page = readFileSync(path.join(SRC, '..', 'src-tauri', 'src', 'galea_view', 'view.js'), 'utf8');
    expect(page).toContain(
      "showBanner('good', simulated && view.state === STATE_STREAMING ? t('Simulated signals, not a headset. A few channels are faulty on purpose, to show each status.') : '');",
    );
    // "A few channels … on purpose" is the simulator's design: a headset worn
    // well, with one example of each trouble. Its own Rust test holds the whole
    // channel table to that, second by second.
    const rust = readFileSync(path.join(SRC, '..', 'src-tauri', 'src', 'galea.rs'), 'utf8');
    expect(rust).toContain('fn the_simulated_headset_is_worn_well_with_one_example_of_each_trouble()');
    expect(rust).toMatch(/const SIMULATED_FLAT_CHANNEL: usize = EXTRA_FIRST_CHANNEL \+ 4;/);
    expect(rust).toMatch(/const SIMULATED_RAILED_CHANNEL: usize = EXTRA_FIRST_CHANNEL \+ 5;/);
  });
});

describe('Latvian', () => {
  const ui = lv.ui as Record<string, string>;
  const ports = lv.ports as Record<string, string>;

  it('every string the Galea surfaces pass to t() has a Latvian entry, unless both languages share it', () => {
    const shared = new Set(['IP', 'Galea', 'OK']);
    const files = [
      ['components', 'NodeEditor', 'menus', 'GaleaNodeSettings.tsx'],
      ['components', 'NodeEditor', 'nodes', 'GaleaNodeButton.tsx'],
      ['components', 'NodeEditor', 'nodes', 'GaleaNode.tsx'],
      ['components', 'Modals', 'GaleaDesktopModal.tsx'],
      ['utils', 'galeaStatusMessage.ts'],
    ];
    const keys = new Set<string>();
    for (const rel of files) {
      const text = read(...rel);
      for (const m of text.matchAll(/\bt\(\s*'((?:\\.|[^'\\])*)'/g)) keys.add(m[1].replace(/\\'/g, "'"));
      // Option labels reach t() through a table: collect the tables' values.
      for (const m of text.matchAll(/_(?:LABELS|HINTS): [^=]*= \{([\s\S]*?)\};/g)) {
        for (const v of m[1].matchAll(/: '((?:\\.|[^'\\])*)'/g)) keys.add(v[1]);
      }
    }
    // The signal page's button and its one failure line are among them.
    for (const text of ['Signals…', 'The signal page could not be opened in a web browser.']) expect(keys.has(text), text).toBe(true);
    expect(keys.size).toBeGreaterThan(50);
    // Same word in both languages, a unit/abbreviation that is not a word, or a
    // bare slot (the EEG band option is the band in force, `{band}`, alone).
    const untranslated = [...keys].filter((k) => !shared.has(k) && !/^[\d.–\s]+Hz$|^0–1$|^\{\w+\}$/.test(k) && !ui[k]);
    expect(untranslated).toEqual([]);
    // The band templates keep their slot in Latvian.
    for (const key of ['{band} + blink removal', '{band} envelope', '{hz} Hz low-pass', 'Custom: {band}']) {
      expect(keys.has(key), key).toBe(true);
      for (const slot of key.match(/\{\w+\}/g) ?? []) expect(ui[key], key).toContain(slot);
    }
  });

  it('"Light" smoothing does not reuse the lamp\'s translation', () => {
    expect(ui.Light).toBe('Gaisma');
    expect(ui['Light smoothing']).toBeTruthy();
    expect(ui['Light smoothing']).not.toBe(ui.Light);
    expect(read('components', 'NodeEditor', 'menus', 'GaleaNodeSettings.tsx')).toContain("{ light: 'Light smoothing' }");
  });

  it('every socket label is translated, except the abbreviations and the Greek letters both languages share', () => {
    const same = new Set(['Delta', 'Beta', 'Gamma', 'EMG', 'EMG 1', 'EMG 2', 'EMG 3', 'EMG 4', 'EMG 5', 'EMG 6', 'EOG H', 'EOG V']);
    for (const output of GALEA_OUTPUTS) {
      const label = GALEA_OUTPUT_LABELS[output];
      if (same.has(label)) expect(portLabel(label, 'lv'), label).toBe(label);
      else expect(ports[label], label).toBeTruthy();
      expect(portLabel(label, 'en')).toBe(label);
    }
    // The group labels are abbreviations or words with an entry.
    for (const group of GALEA_GROUPS) {
      if (!/^[A-Z]{3}$/.test(group.label)) expect(ui[group.label], group.label).toBeTruthy();
    }
  });

  it('has a Latvian description and NO label entry: a brand name is not doubled as "Galea (Galea)"', () => {
    expect((lv.descriptions as Record<string, string>).galeaNode).toBeTruthy();
    expect(nodeDescription(def.description, 'galeaNode', 'lv')).not.toBe(def.description);
    expect((nodeI18n as Record<string, unknown>).galeaNode).toBeUndefined();
    expect(formatNodeLabel('Galea', 'galeaNode', 'lv')).toBe('Galea');
  });

  it('the status templates keep their placeholders in Latvian', () => {
    for (const key of ['{n} of {total}', '{n} packets/s', 'battery {n} %']) {
      expect(ui[key], key).toBeTruthy();
      for (const slot of key.match(/\{\w+\}/g) ?? []) expect(ui[key], key).toContain(slot);
      expect(t(key, 'lv')).toBe(ui[key]);
    }
  });
});
