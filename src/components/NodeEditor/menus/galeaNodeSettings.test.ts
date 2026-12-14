import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { useAppStore, cancelPendingGraphSave } from '@/store/useAppStore';
import { HISTORY_IDLE, makeEdge, makeNode } from '@/test-utils';
import { getNodeValues } from '@/types';
import { embedProjectState } from '@/engine/fastShadersProject';
import { GALEA_VALUE_KEYS, readGaleaShown } from '@/utils/galeaOutputs';
import {
  getGaleaIp,
  getGaleaMains,
  getGaleaSource,
  resetGaleaSessionForTest,
  setGaleaIp,
  setGaleaMains,
  setGaleaSource,
} from '@/utils/galeaSession';
import { resetNodeValues } from '@/utils/resetNodeValues';
import { NODE_REGISTRY } from '@/registry/nodeRegistry';
import { resetGaleaNode, setGaleaOutputShown } from './GaleaNodeSettings';

/**
 * The Galea settings menu: what it WRITES and, more to the point, what it
 * never writes.
 *
 * Document data (which outputs are shown, the filters) goes to
 * `node.data.values` through the store, so it is undoable and travels with the
 * file. Source and IP say WHERE the app connects and are session state
 * (utils/galeaSession.ts): the owner's rule is that they are "never in node
 * data, autosave, undo, the project embed or a `.fastshader`", so that no file
 * can name a destination. The menu is a .tsx the node-env suite cannot render,
 * so the store-writing helper is driven for real and the rest is pinned on the
 * source.
 */

const src = readFileSync(join(__dirname, 'GaleaNodeSettings.tsx'), 'utf8');
/** The source without comments: a rule is about code, not about prose. */
const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const galea = (values: Record<string, string | number> = {}) => makeNode('g', 'galeaNode', values);
const values = () => getNodeValues(useAppStore.getState().nodes.find((n) => n.id === 'g')!) as Record<string, unknown>;
const wires = () => useAppStore.getState().edges.map((e) => `${e.sourceHandle}>${e.targetHandle}`);

function seed(nodeValues: Record<string, string | number> = {}, edges: ReturnType<typeof makeEdge>[] = []) {
  useAppStore.setState({
    nodes: [galea(nodeValues), makeNode('out', 'output')],
    edges,
    past: [],
    future: [],
    ...HISTORY_IDLE,
  });
}

beforeEach(() => {
  resetGaleaSessionForTest(null);
  seed();
});
afterAll(() => {
  cancelPendingGraphSave();
  resetGaleaSessionForTest(null);
  useAppStore.setState({ nodes: [], edges: [], past: [], future: [], ...HISTORY_IDLE });
});

describe('showing and hiding an output socket', () => {
  it('a fresh node stores nothing and shows the four defaults', () => {
    expect(GALEA_VALUE_KEYS.outputs in values()).toBe(false);
    // TABLE order (the wire format's), not the order the defaults are listed in.
    expect(readGaleaShown(values())).toEqual(['alpha', 'emg', 'eda_response', 'beat']);
  });

  it('ticking one more writes the list as ONE string, in table order, in one undo entry', () => {
    setGaleaOutputShown('g', 'delta', true);
    expect(values().outputs).toBe('delta,alpha,emg,eda_response,beat');
    expect(useAppStore.getState().past).toHaveLength(1);
    useAppStore.getState().undo();
    expect(GALEA_VALUE_KEYS.outputs in values()).toBe(false);
  });

  it('unticking back to the defaults DELETES the key: a node set back is a node never touched', () => {
    setGaleaOutputShown('g', 'delta', true);
    setGaleaOutputShown('g', 'delta', false);
    expect(GALEA_VALUE_KEYS.outputs in values()).toBe(false);
  });

  it('hiding every output stores the empty string, which is "none", not "the defaults"', () => {
    for (const output of ['alpha', 'emg', 'beat', 'eda_response'] as const) setGaleaOutputShown('g', output, false);
    expect(values().outputs).toBe('');
    expect(readGaleaShown(values())).toEqual([]);
  });

  it('a call that changes nothing writes nothing: no undo entry, and the redo stack survives', () => {
    setGaleaOutputShown('g', 'delta', true);
    useAppStore.getState().undo();
    useAppStore.setState({ ...HISTORY_IDLE });
    const future = useAppStore.getState().future.length;
    expect(future).toBe(1);
    const nodesBefore = useAppStore.getState().nodes;

    setGaleaOutputShown('g', 'alpha', true); // already shown
    setGaleaOutputShown('g', 'delta', false); // already hidden, not wired
    setGaleaOutputShown('missing', 'alpha', false); // no such node

    expect(useAppStore.getState().nodes).toBe(nodesBefore);
    expect(useAppStore.getState().past).toHaveLength(0);
    expect(useAppStore.getState().future).toHaveLength(future);
  });

  it('hiding a WIRED output removes its wires and the tick in ONE undo entry', () => {
    seed({}, [
      makeEdge('g', 'alpha', 'out', 'roughness'),
      makeEdge('g', 'alpha', 'out', 'metalness'),
      makeEdge('g', 'emg', 'out', 'opacity'),
    ]);
    setGaleaOutputShown('g', 'alpha', false);
    expect(wires()).toEqual(['emg>opacity']);
    expect(values().outputs).toBe('emg,eda_response,beat');
    expect(useAppStore.getState().past).toHaveLength(1);

    useAppStore.getState().undo();
    expect(wires().sort()).toEqual(['alpha>metalness', 'alpha>roughness', 'emg>opacity']);
    expect(GALEA_VALUE_KEYS.outputs in values()).toBe(false);
  });

  it('a wired output that was never TICKED (drawn only because it is wired) loses just its wires', () => {
    seed({}, [makeEdge('g', 'hr', 'out', 'roughness')]);
    expect(readGaleaShown(values())).not.toContain('hr');
    setGaleaOutputShown('g', 'hr', false);
    expect(wires()).toEqual([]);
    expect(GALEA_VALUE_KEYS.outputs in values()).toBe(false);
    expect(useAppStore.getState().past).toHaveLength(1);
  });

  it('never touches another node\'s wires or another output\'s', () => {
    useAppStore.setState({
      nodes: [galea(), makeNode('f', 'float'), makeNode('out', 'output')],
      edges: [makeEdge('f', 'alpha', 'out', 'roughness'), makeEdge('g', 'beat', 'out', 'metalness')],
    });
    setGaleaOutputShown('g', 'alpha', false);
    expect(wires().sort()).toEqual(['alpha>roughness', 'beat>metalness']);
  });

  it('a stored list of junk is read as the defaults and rewritten clean by the next tick', () => {
    seed({ outputs: 7 });
    expect(readGaleaShown(values())).toEqual(['alpha', 'emg', 'eda_response', 'beat']);
    setGaleaOutputShown('g', 'hr', true);
    expect(values().outputs).toBe('alpha,emg,eda_response,hr,beat');

    seed({ outputs: 'zzz,alpha,alpha,<img>' });
    setGaleaOutputShown('g', 'motion', true);
    expect(values().outputs).toBe('alpha,motion');
  });

  it('Reset Values keeps the shown-outputs list and drops every filter choice', () => {
    // The list decides which sockets exist: resetting it would unmount sockets
    // that carry wires (the menu's own rule removes the wires first).
    const def = NODE_REGISTRY.get('galeaNode')!;
    const reset = resetNodeValues(def, { outputs: 'delta,hr', eegFilter: 'band', range: 'raw', smoothing: 'heavy' });
    expect(reset).toEqual({ outputs: 'delta,hr' });
  });
});

describe('Reset on the title row', () => {
  const menu = readFileSync(join(__dirname, 'NodeSettingsMenu.tsx'), 'utf8');
  const button = code.slice(code.indexOf('export function GaleaResetButton'), code.indexOf('export function GaleaNodeSettings'));

  it('puts every setting back in ONE undo entry, and keeps the shown outputs and their wires', () => {
    seed(
      { outputs: 'delta,hr', eegFilter: 'band', eegRegion: 'frontal', range: 'raw', smoothing: 'heavy', sensorsOff: 3, eegBand: '2-30' },
      [makeEdge('g', 'delta', 'out', 'emissive')],
    );
    expect(resetGaleaNode('g')).toBe(true);
    expect(values()).toEqual({ outputs: 'delta,hr' });
    expect(wires()).toEqual(['delta>emissive']);
    expect(useAppStore.getState().past).toHaveLength(1);
    useAppStore.getState().undo();
    expect(values().smoothing).toBe('heavy');
    expect(values().eegBand).toBe('2-30');
  });

  it('writes nothing at the defaults: no undo entry, and the redo stack stays', () => {
    seed({ outputs: 'delta,hr' });
    const future = [{ nodes: [], edges: [] }] as never;
    useAppStore.setState({ future });
    expect(resetGaleaNode('g')).toBe(false);
    expect(useAppStore.getState().past).toHaveLength(0);
    expect(useAppStore.getState().future).toBe(future);
    expect(resetGaleaNode('missing')).toBe(false);
    expect(resetGaleaNode('out')).toBe(false);
  });

  it('never reaches the session: Source, IP and Mains stay as they were', () => {
    setGaleaSource('simulated');
    setGaleaIp('192.168.1.40');
    setGaleaMains('60');
    seed({ smoothing: 'heavy' });
    resetGaleaNode('g');
    const json = JSON.stringify(useAppStore.getState().nodes);
    expect(json).not.toContain('192.168.1.40');
    expect(json).not.toContain('simulated');
    expect(getGaleaSource()).toBe('simulated');
    expect(getGaleaIp()).toBe('192.168.1.40');
    expect(getGaleaMains()).toBe('60');
  });

  it('sits on the menu\'s title row beside the name, for the Galea node only', () => {
    expect(menu).toMatch(/node\.data\.registryType === 'galeaNode' \? \([\s\S]*?formatNodeLabel\([\s\S]*?<GaleaResetButton nodeId=\{nodeId\} \/>/);
    expect(menu.match(/<GaleaResetButton/g)).toHaveLength(1);
  });

  it('keeps its tooltip when there is nothing to do, keeps the menu open, and starts or stops nothing', () => {
    expect(button).toContain('aria-disabled={atDefaults || undefined}');
    expect(button).not.toMatch(/\sdisabled=\{/);
    expect(button).toContain("t('Already at the default values', language)");
    expect(button).toContain('onClick={() => resetGaleaNode(nodeId)}');
    expect(code).not.toMatch(/closeContextMenu/);
    expect(button).not.toMatch(/armGalea|disarmGalea|setGalea(Source|Ip|Mains)/);
  });
});

describe('Source and IP are session-only: no file can name a destination', () => {
  it('the document vocabulary has no key for them, nor for mains', () => {
    // `sensorsOff`, the five bands and `compensation` are saved with the
    // shader (owner, 2026-12-13, "B shader"): which sensors the outputs are
    // made from, the frequencies they are filtered to and what is taken out of
    // each sensor before that, never where they come from.
    expect(Object.keys(GALEA_VALUE_KEYS).sort()).toEqual([
      'compensation', 'edaBand', 'eegBand', 'eegFilter', 'eegRegion', 'emgBand', 'emgMode', 'eogBand', 'outputs', 'pulseBand',
      'range', 'sensorsOff', 'smoothing',
    ]);
  });

  it('choosing a source, an address or a mains frequency writes nothing to the store', () => {
    const before = useAppStore.getState();
    setGaleaSource('simulated');
    setGaleaIp('192.168.77.77');
    setGaleaMains('60');
    const after = useAppStore.getState();
    expect(after.nodes).toBe(before.nodes);
    expect(after.edges).toBe(before.edges);
    expect(after.past).toHaveLength(0);
    expect(JSON.stringify(after.nodes)).not.toContain('192.168.77.77');
    expect(JSON.stringify(after.nodes)).not.toContain('simulated');
  });

  it('the project block of a document holds neither, even while they are set', () => {
    setGaleaSource('simulated');
    setGaleaIp('192.168.77.77');
    setGaleaOutputShown('g', 'hr', true);
    const { nodes, edges } = useAppStore.getState();
    const text = embedProjectState('export default {};', { nodes, edges } as never);
    expect(text).toContain('galeaNode');
    expect(text).toContain('alpha,emg,eda_response,hr,beat');
    expect(text).not.toContain('192.168.77.77');
    expect(text).not.toContain('simulated');
  });

  it('a file that tries to carry them is ignored: the session reads no node data', () => {
    // Whatever a `.fastshader` stores under these names stays inert text on
    // the node; nothing in the session module takes a node, a value map or the
    // store as input for WHERE to connect.
    const session = readFileSync(join(__dirname, '..', '..', '..', 'utils', 'galeaSession.ts'), 'utf8');
    expect(session).not.toMatch(/useAppStore|getNodeValues|from '@\/store/);
    expect(session).not.toMatch(/localStorage|sessionStorage|indexedDB/);
    const prefs = readFileSync(join(__dirname, '..', '..', '..', 'utils', 'galeaPrefs.ts'), 'utf8');
    expect(prefs.match(/localStorage\.(getItem|setItem)\(GALEA_MAINS_KEY/g)).toHaveLength(2);
  });

  it('the menu hands Source and IP to the session and to nothing else', () => {
    expect(code).toMatch(/onChange=\{setGaleaSource\}|setGaleaSource\(/);
    expect(code).toContain('setGaleaIp(');
    // Every store write in the menu goes through a document key.
    const writes = code.match(/updateNodeData\([\s\S]*?\}\)/g) ?? [];
    expect(writes.length).toBeGreaterThan(0);
    for (const write of writes) {
      expect(write).not.toMatch(/\b(source|ip|mains|sessionIp|ipDraft)\b/);
    }
    expect(code).not.toMatch(/localStorage|sessionStorage/);
  });

  it('the menu cannot start a stream: it imports no arm and no desktop command', () => {
    expect(code).not.toMatch(/\barmGalea\b/);
    expect(code).not.toMatch(/invokeDesktop|GALEA_START|tauriBridge|desktopIpc/);
  });
});

describe('the menu is built from the existing controls', () => {
  it('uses menuShared styles and native selects/checkboxes, no control of its own', () => {
    expect(src).toMatch(/import \{[^}]*rowStyle[^}]*\} from '\.\/menuShared'/);
    expect(code).toContain('className="context-menu__select nodrag"');
    expect(code).toContain('type="checkbox"');
    expect(code).not.toMatch(/type="number"/);
    expect(code).not.toMatch(/dangerouslySetInnerHTML/);
  });

  it('a choice is decoded against its own option list before it is written', () => {
    // The DOM can hand `onChange` any string.
    expect(code).toMatch(/const next = options\.find\(\(o\) => o === e\.target\.value\);\s*if \(next !== undefined && next !== value\) onChange\(next\);/);
  });

  it('where the build cannot stream, the Source, IP and Mains rows are not offered', () => {
    expect(code).toMatch(/galeaAvailable\(\)/);
    expect(code).toContain('Connects only in the FastShaders desktop app. The outputs stay at 0 here.');
    expect(code).toContain('Galea is not available in a study session.');
  });

  it('the status line prints numbers through a template, never text from the device', () => {
    expect(code).toContain("'{n} packets/s'");
    expect(code).toContain("'battery {n} %'");
    expect(code).toMatch(/role="status"/);
  });
});
