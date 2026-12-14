import { describe, it, expect } from 'vitest';
import { graphToCode } from './graphToCode';
import { tslToShaderModule } from './tslToShaderModule';
import { codeToGraph } from './codeToGraph';
import {
  evaluateEdgeRange,
  evaluateEdgeSource,
  evaluateNodeOutput,
  getLiveUpstreamSet,
} from './cpuEvaluator';
import { makeNode, makeEdge } from '@/test-utils';
import { GALEA_OUTPUTS, type GaleaOutput } from '@/utils/galeaOutputs';
import { liveEdgeRangeText, liveEdgeText } from '@/utils/edgeValueText';

/**
 * The Galea node copies the Sound node's contract, and for the same reason:
 * emitting `uniform(0)` means a reading rides the EXISTING `fs:uniform` channel
 * into the sandboxed preview and becomes a real `{ type: 'number' }` schema
 * property in the exported module — so only NUMBERS cross into the frame, and a
 * downloaded shader holds nothing that could reach a headset. These tests pin
 * that claim end to end (modelled on soundNode.test.ts): a change that quietly
 * breaks it would show up only as a shader that stops reacting.
 *
 * `galeaNode` is the key inside every `.fastshader` that holds one and
 * `galea1_*` the uniform base inside every exported module, so both are spelled
 * out as literals on purpose.
 */

function galeaGraph(outputs: string[], values: Record<string, string | number> = {}) {
  const galea = makeNode('g1', 'galeaNode', values);
  const out = makeNode('out', 'output');
  const targets = ['color', 'opacity', 'roughness', 'metalness', 'emissive'];
  const edges = outputs.map((o, i) => makeEdge('g1', o, 'out', targets[i % targets.length]));
  return { nodes: [galea, out], edges };
}

const declared = (code: string) => [...code.matchAll(/\bconst\s+(\w+)\s*=/g)].map((m) => m[1]);

describe('graphToCode — Galea node emission', () => {
  it('emits one numeric uniform per CONSUMED output, named <var>_<output>', () => {
    const { nodes, edges } = galeaGraph(['alpha']);
    const { code } = graphToCode(nodes, edges);
    expect(code).toContain('const galea1_alpha = uniform(0);');
    // An unwired output must not ship: it would be a dead slider in the
    // exported schema and one more name crossing into the frame.
    for (const other of GALEA_OUTPUTS.filter((o) => o !== 'alpha')) {
      expect(code, other).not.toContain(`galea1_${other} `);
    }
  });

  it('every one of the 22 outputs emits under its own id', () => {
    for (const output of GALEA_OUTPUTS) {
      const { nodes, edges } = galeaGraph([output]);
      const { code } = graphToCode(nodes, edges);
      expect(code, output).toContain(`const galea1_${output} = uniform(0);`);
      expect(declared(code).filter((n) => n.startsWith('galea1_')), output).toEqual([`galea1_${output}`]);
    }
  });

  it('emits outputs in TABLE order regardless of edge order', () => {
    const { nodes, edges } = galeaGraph(['motion', 'beat', 'alpha']);
    const { code } = graphToCode(nodes, edges);
    const at = (o: GaleaOutput) => code.indexOf(`const galea1_${o} = uniform(0);`);
    expect(at('alpha')).toBeGreaterThan(-1);
    expect(at('beat')).toBeGreaterThan(at('alpha'));
    expect(at('motion')).toBeGreaterThan(at('beat'));
  });

  it('two wires from ONE output declare it once', () => {
    const galea = makeNode('g1', 'galeaNode');
    const out = makeNode('out', 'output');
    const edges = [makeEdge('g1', 'emg', 'out', 'roughness'), makeEdge('g1', 'emg', 'out', 'metalness')];
    const { code } = graphToCode([galea, out], edges);
    expect(code.split('const galea1_emg = uniform(0);').length - 1).toBe(1);
  });

  it('requests the `uniform` import even though tslFunction is empty', () => {
    const { nodes, edges } = galeaGraph(['beat']);
    const { importStatements } = graphToCode(nodes, edges);
    expect(importStatements.join('\n')).toContain('uniform');
  });

  it('emits nothing at all for an unwired Galea node', () => {
    const { code } = graphToCode([makeNode('g1', 'galeaNode'), makeNode('out', 'output')], []);
    expect(code).not.toContain('galea');
    expect(code).not.toContain('uniform(');
  });

  it('is never emitted by the generic zero-input branch (`const galea1 = ;`)', () => {
    // The node has no inputs and an empty tslFunction: the generic branch
    // would write a constructor call with no callee. The Galea branch sits
    // BEFORE it, as Sound's does.
    const { nodes, edges } = galeaGraph(['alpha', 'hr']);
    const { code } = graphToCode(nodes, edges);
    expect(code).not.toMatch(/const galea1\s*=/);
    expect(code).not.toMatch(/=\s*\(\s*\)\s*;/);
    expect(code).not.toMatch(/=\s*;/);
  });

  it('gives each Galea node its own variable base', () => {
    // The canvas keeps one (a singleton), a file can hold two.
    const a = makeNode('g1', 'galeaNode');
    const b = makeNode('g2', 'galeaNode');
    const out = makeNode('out', 'output');
    const edges = [makeEdge('g1', 'alpha', 'out', 'color'), makeEdge('g2', 'alpha', 'out', 'opacity')];
    const { code } = graphToCode([a, b, out], edges);
    expect(code).toContain('const galea1_alpha = uniform(0);');
    expect(code).toContain('const galea2_alpha = uniform(0);');
  });

  it('resolves a hand-edited/unknown source handle to a variable that EXISTS', () => {
    // `.fastshader` files are adversarial: a bogus sourceHandle must not
    // produce a reference to an undeclared variable (a module-load
    // ReferenceError). Emitter and resolver share galeaOutputForHandle, which
    // falls back to `alpha`.
    for (const handle of ['bogus', '', 'constructor', '__proto__', 'ALPHA', 'alpha ']) {
      const galea = makeNode('g1', 'galeaNode');
      const out = makeNode('out', 'output');
      const { code } = graphToCode([galea, out], [makeEdge('g1', handle, 'out', 'roughness')]);
      expect(code, handle).toContain('const galea1_alpha = uniform(0);');
      expect(declared(code).filter((n) => n.startsWith('galea1_')), handle).toEqual(['galea1_alpha']);
      expect(code, handle).toMatch(/roughness:\s*galea1_alpha/);
    }
  });

  it('never declares the same const twice when a property is NAMED like a Galea uniform', () => {
    // A property's name is user-controlled and claimed FIRST, so without the
    // alias reservation the node would claim base `galea1` and emit a second
    // `const galea1_alpha` — a SyntaxError that fails the WHOLE module.
    const prop = makeNode('p', 'property_float', { name: 'galea1_alpha', value: 0.5 });
    const galea = makeNode('g1', 'galeaNode');
    const out = makeNode('out', 'output');
    const edges = [makeEdge('p', 'out', 'out', 'opacity'), makeEdge('g1', 'alpha', 'out', 'roughness')];
    const { code } = graphToCode([prop, galea, out], edges);

    const names = declared(code);
    expect(new Set(names).size).toBe(names.length);
    // The property keeps the name it asked for; the Galea node moves aside.
    expect(code).toContain('const galea1_alpha = uniform(0.5);');
    expect(code).toContain('const galea2_alpha = uniform(0);');
  });

  it('reserves aliases only for the outputs it actually emits', () => {
    // Claiming all 22 unconditionally would push the base along for names the
    // node is never going to declare.
    const prop = makeNode('p', 'property_float', { name: 'galea1_motion', value: 0.25 });
    const galea = makeNode('g1', 'galeaNode');
    const out = makeNode('out', 'output');
    const edges = [makeEdge('p', 'out', 'out', 'opacity'), makeEdge('g1', 'alpha', 'out', 'roughness')];
    const { code } = graphToCode([prop, galea, out], edges);
    expect(code).toContain('const galea1_alpha = uniform(0);');
    const names = declared(code);
    expect(new Set(names).size).toBe(names.length);
  });

  it('widens a scalar output to vec3 on an alpha-bearing channel', () => {
    const { nodes, edges } = galeaGraph(['alpha']);
    const { code } = graphToCode(nodes, edges);
    expect(code).toContain('vec3(galea1_alpha)');
  });

  it('no stored setting changes a byte of the code: filters, bands, sensors, range and the shown list stay out of the shader', () => {
    // The whole pipeline runs in the desktop shell; what the shader holds is a
    // number per wire. A setting that reached emission would make the module
    // differ between two machines with the same graph.
    const plain = galeaGraph(['alpha', 'emg']);
    const base = graphToCode(plain.nodes, plain.edges).code;
    const settings: Array<Record<string, string | number>> = [
      { eegFilter: 'band' },
      { eegRegion: 'occipital' },
      { emgMode: 'onoff' },
      { smoothing: 'heavy' },
      { range: 'raw' },
      { outputs: 'delta,theta' },
      { outputs: '' },
      { sensorsOff: 'f1,o1' },
      { eegBand: '2-30', emgBand: '30-100', eogBand: '0-8', edaBand: '0.5-20', pulseBand: '1-3' },
      { eegFilter: 'nonsense', range: 7, outputs: 'alpha,alpha,zzz', eegBand: { toString: 1 } as unknown as string },
    ];
    for (const values of settings) {
      const { nodes, edges } = galeaGraph(['alpha', 'emg'], values);
      expect(graphToCode(nodes, edges).code, JSON.stringify(values)).toBe(base);
    }
  });

  it('survives values that cannot be coerced (no error boundary: a throw blanks the app)', () => {
    const galea = makeNode('g1', 'galeaNode');
    (galea.data as { values: Record<string, unknown> }).values = {
      outputs: { toString: 1 },
      range: Symbol('raw'),
      eegFilter: null,
      smoothing: [],
    };
    const out = makeNode('out', 'output');
    const edges = [makeEdge('g1', 'alpha', 'out', 'roughness')];
    expect(() => graphToCode([galea, out], edges)).not.toThrow();
    expect(graphToCode([galea, out], edges).code).toContain('const galea1_alpha = uniform(0);');
    expect(() => evaluateEdgeRange({ source: 'g1', sourceHandle: 'alpha' }, [galea, out], edges, 0)).not.toThrow();
  });
});

describe('Galea node — exported module', () => {
  it('becomes a real number property in the schema, driveable by a host page', () => {
    const { nodes, edges } = galeaGraph(['alpha', 'beat']);
    const mod = tslToShaderModule(graphToCode(nodes, edges).code);
    expect(mod).toMatch(/galea1_alpha:\s*\{[^}]*type:\s*'number'/);
    expect(mod).toMatch(/galea1_beat:\s*\{[^}]*type:\s*'number'/);
    // Default 0 = no signal, so an undriven download renders a defined state.
    expect(mod).toMatch(/galea1_alpha:\s*\{[^}]*default:\s*0/);
    expect(mod).toContain('params.galea1_alpha');
  });

  it('holds nothing that could reach a headset: no socket, no address, no port', () => {
    // A shared shader must not be able to open a network connection on a page
    // FastShaders does not control. Comment lines are excluded because the
    // header DOCUMENTS the bridge a host page would write.
    const { nodes, edges } = galeaGraph([...GALEA_OUTPUTS].slice(0, 5));
    const mod = tslToShaderModule(graphToCode(nodes, edges).code);
    const executable = mod.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    for (const word of ['WebSocket', 'fetch(', 'XMLHttpRequest', 'RTCPeerConnection', 'EventSource', '2390', 'invoke(']) {
      expect(executable, word).not.toContain(word);
    }
  });

  it('names the Galea properties and says the file connects to nothing', () => {
    const { nodes, edges } = galeaGraph(['alpha', 'eda_response']);
    const mod = tslToShaderModule(graphToCode(nodes, edges).code);
    expect(mod).toContain('GALEA INPUT — this file does NOT connect to a headset.');
    expect(mod).toContain('galea1_alpha, galea1_eda_response');
    expect(mod).toContain('"galea1_alpha=0.42"');
  });

  it('the header trips none of the loader transforms that scan the module text', () => {
    // Loader 0.8 scans the WHOLE module — comments too — for `import {`,
    // `params.<ident>` and `const X = uniform(`.
    const { nodes, edges } = galeaGraph(['alpha', 'hr']);
    const mod = tslToShaderModule(graphToCode(nodes, edges).code);
    const start = mod.indexOf('// GALEA INPUT');
    expect(start).toBeGreaterThan(-1);
    const block = mod.slice(start).split('\n');
    const header = block.slice(0, block.findIndex((l) => !l.startsWith('//'))).join('\n');
    expect(header.split('\n').length).toBeGreaterThan(8);
    expect(header).not.toContain('import {');
    expect(header).not.toMatch(/params\.[A-Za-z_$]/);
    expect(header).not.toMatch(/const\s+\w+\s*=\s*uniform\(/);
  });

  it('adds no Galea header to a shader without a Galea node', () => {
    const color = makeNode('c', 'color', { hex: '#ff8800' });
    const out = makeNode('out', 'output');
    const mod = tslToShaderModule(graphToCode([color, out], [makeEdge('c', 'out', 'out', 'color')]).code);
    expect(mod).not.toContain('GALEA INPUT');
  });

  it('a Sound-only shader gets the audio header and no Galea one, and the reverse', () => {
    const sound = makeNode('s', 'soundNode');
    const out = makeNode('out', 'output');
    const soundMod = tslToShaderModule(graphToCode([sound, out], [makeEdge('s', 'bass', 'out', 'roughness')]).code);
    expect(soundMod).toContain('LIVE AUDIO INPUT');
    expect(soundMod).not.toContain('GALEA INPUT');

    const { nodes, edges } = galeaGraph(['alpha']);
    const galeaMod = tslToShaderModule(graphToCode(nodes, edges).code);
    expect(galeaMod).toContain('GALEA INPUT');
    expect(galeaMod).not.toContain('LIVE AUDIO INPUT');
  });
});

describe('Galea node — code-panel Apply degradation (KNOWN SHAPE)', () => {
  it('re-parses as plain property nodes, never a Galea node', () => {
    // One-way through codeToGraph, like Sound: an Apply demotes the node to
    // ordinary float properties. The shader keeps rendering and the headset
    // stops driving it — and, the half that matters, pasted or shared CODE can
    // never mint a node that owns an arm light.
    const { nodes, edges } = galeaGraph(['alpha', 'beat']);
    const parsed = codeToGraph(graphToCode(nodes, edges).code);
    expect(parsed.nodes.some((n) => n.data.registryType === 'galeaNode')).toBe(false);
    expect(parsed.nodes.filter((n) => n.data.registryType === 'property_float').length).toBe(2);
  });
});

describe('Galea node — CPU evaluator and edge labels', () => {
  it('evaluates to 0 on every output: nothing on the trusted side knows a live reading', () => {
    const { nodes, edges } = galeaGraph(['alpha']);
    expect(evaluateNodeOutput('g1', nodes, edges, 0)).toEqual(GALEA_OUTPUTS.map(() => 0));
    for (const output of GALEA_OUTPUTS) {
      expect(evaluateEdgeSource({ source: 'g1', sourceHandle: output }, nodes, edges, 3), output).toEqual([0]);
    }
  });

  it('an edge label prints 0…1 for every output under Range 0–1 (the default)', () => {
    const { nodes, edges } = galeaGraph(['alpha']);
    for (const output of GALEA_OUTPUTS) {
      expect(evaluateEdgeRange({ source: 'g1', sourceHandle: output }, nodes, edges, 0), output)
        .toEqual({ min: [0], max: [1] });
      expect(liveEdgeRangeText('g1', nodes, edges, 0, output), output).toBe('0…1');
    }
  });

  it('under Raw units the range is unknown, so the label prints … rather than an invented 0…1', () => {
    const { nodes, edges } = galeaGraph(['hr'], { range: 'raw' });
    expect(liveEdgeRangeText('g1', nodes, edges, 0, 'hr')).toBeNull();
    // The exact stored word only: anything else is the default.
    for (const range of ['Raw', 'raw ', 'RAW', 1, 'unit', '']) {
      const g = galeaGraph(['hr'], { range });
      expect(liveEdgeRangeText('g1', g.nodes, g.edges, 0, 'hr'), String(range)).toBe('0…1');
    }
  });

  it('a point read of one socket is one channel wide, whichever socket', () => {
    const { nodes, edges } = galeaGraph(['motion']);
    expect(liveEdgeText('g1', nodes, edges, 0, 'motion')).toBe('0');
    expect(liveEdgeText('g1', nodes, edges, 0, 'not-a-socket')).toBe('0');
  });

  it('the range survives arithmetic downstream: 0…1 times 2 is 0…2', () => {
    const galea = makeNode('g1', 'galeaNode');
    const mul = makeNode('m', 'mul', { b: 2 });
    const edges = [makeEdge('g1', 'alpha', 'm', 'a')];
    expect(liveEdgeRangeText('m', [galea, mul], edges, 0, 'out')).toBe('0…2');
  });

  it('seeds the LIVE set, so a wire downstream of it marches', () => {
    const galea = makeNode('g1', 'galeaNode');
    const mul = makeNode('m', 'mul', { b: 2 });
    const still = makeNode('f', 'float', { value: 1 });
    const out = makeNode('out', 'output');
    const edges = [makeEdge('g1', 'alpha', 'm', 'a'), makeEdge('m', 'out', 'out', 'roughness')];
    const live = getLiveUpstreamSet([galea, mul, still, out], edges);
    expect(live.has('g1')).toBe(true);
    expect(live.has('m')).toBe(true);
    expect(live.has('f')).toBe(false);
  });
});
