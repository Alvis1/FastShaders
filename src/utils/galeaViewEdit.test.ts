/**
 * The signal page's one way into the graph (utils/galeaViewEdit.ts): one of
 * the Galea node's five document settings, or its shown sockets, written as
 * the settings menu writes them. Driven against the real store.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { applyGaleaViewAsk } from './galeaViewEdit';
import { useAppStore } from '@/store/useAppStore';
import { getNodeValues } from '@/types';
import { GALEA_NODE_TYPE, galeaOutputMask, readGaleaSettings, type GaleaDocField } from './galeaOutputs';
import { HISTORY_IDLE, makeEdge, makeNode } from '@/test-utils';

const galeaValues = (id = 'g1') => getNodeValues(useAppStore.getState().nodes.find((n) => n.id === id)!);
const setting = (field: GaleaDocField, value: string) => applyGaleaViewAsk({ kind: 'setting', field, value });
const sockets = (...outputs: string[]) => applyGaleaViewAsk({ kind: 'sockets', shown: galeaOutputMask(outputs) });

describe('applyGaleaViewAsk: a setting', () => {
  beforeEach(() => {
    useAppStore.setState({
      nodes: [makeNode('f1', 'float', { value: 1 }), makeNode('g1', GALEA_NODE_TYPE, { outputs: 'alpha,emg' })],
      edges: [],
      past: [],
      future: [],
      ...HISTORY_IDLE,
    });
  });

  it('writes the one key on the Galea node, as ONE undo entry, and touches nothing else', () => {
    setting('smoothing', 'heavy');
    expect(galeaValues()).toEqual({ outputs: 'alpha,emg', smoothing: 'heavy' });
    expect(getNodeValues(useAppStore.getState().nodes[0])).toEqual({ value: 1 });
    expect(useAppStore.getState().past).toHaveLength(1);
    useAppStore.getState().undo();
    expect(galeaValues()).toEqual({ outputs: 'alpha,emg' });
  });

  it('a default is stored as the key deleted, so the node goes back to never touched', () => {
    setting('range', 'raw');
    expect(readGaleaSettings(galeaValues()).range).toBe('raw');
    setting('range', 'unit');
    expect(galeaValues()).toEqual({ outputs: 'alpha,emg' });
  });

  it('a request for what the node already holds leaves no undo entry', () => {
    setting('eegFilter', 'band-blink');
    setting('emgMode', 'envelope');
    expect(useAppStore.getState().past).toHaveLength(0);
    setting('eegRegion', 'frontal');
    setting('eegRegion', 'frontal');
    expect(useAppStore.getState().past).toHaveLength(1);
  });

  it('an option that is not in that setting\'s list writes nothing', () => {
    setting('smoothing', 'bogus');
    setting('eegFilter', 'onoff');
    setting('range', '__proto__');
    expect(galeaValues()).toEqual({ outputs: 'alpha,emg' });
    expect(useAppStore.getState().past).toHaveLength(0);
  });

  it('it cannot write a key that is not one of the five: no source, address, mains or output list', () => {
    for (const field of ['source', 'ip', 'mains', 'outputs', 'label', '__proto__'] as unknown as GaleaDocField[]) {
      expect(() => setting(field, 'simulated')).not.toThrow();
    }
    // A request of a kind it does not know is no write either.
    expect(() => applyGaleaViewAsk({ kind: 'bogus' } as never)).not.toThrow();
    expect(galeaValues()).toEqual({ outputs: 'alpha,emg' });
    expect(useAppStore.getState().past).toHaveLength(0);
  });

  it('with no Galea node in the graph it does nothing', () => {
    useAppStore.setState({ nodes: [makeNode('f1', 'float', { value: 1 })] });
    setting('smoothing', 'heavy');
    sockets('delta');
    expect(useAppStore.getState().nodes).toHaveLength(1);
    expect(getNodeValues(useAppStore.getState().nodes[0])).toEqual({ value: 1 });
    expect(useAppStore.getState().past).toHaveLength(0);
  });

  it('with two Galea nodes in a file it edits the first, the one whose settings drive the stream', () => {
    useAppStore.setState({ nodes: [makeNode('g1', GALEA_NODE_TYPE), makeNode('g2', GALEA_NODE_TYPE)] });
    setting('smoothing', 'light');
    sockets('motion');
    expect(galeaValues('g1')).toEqual({ smoothing: 'light', outputs: 'motion' });
    expect(galeaValues('g2')).toEqual({});
  });
});

describe('applyGaleaViewAsk: the sockets', () => {
  beforeEach(() => {
    useAppStore.setState({
      nodes: [makeNode('g1', GALEA_NODE_TYPE, { outputs: 'alpha,emg' }), makeNode('m1', 'multiply')],
      // Alpha is wired into the Multiply.
      edges: [makeEdge('g1', 'alpha', 'm1', 'a')],
      past: [],
      future: [],
      ...HISTORY_IDLE,
    });
  });

  it('shows and hides unwired sockets as ONE undo entry, and leaves every wire', () => {
    const edges = useAppStore.getState().edges;
    sockets('alpha', 'theta', 'motion');
    expect(galeaValues()).toEqual({ outputs: 'theta,alpha,motion' });
    expect(useAppStore.getState().edges).toBe(edges);
    expect(useAppStore.getState().past).toHaveLength(1);
    useAppStore.getState().undo();
    expect(galeaValues()).toEqual({ outputs: 'alpha,emg' });
  });

  it('a wired socket stays shown, and its wire stays, whatever the page asks', () => {
    sockets();
    expect(galeaValues()).toEqual({ outputs: 'alpha' });
    expect(useAppStore.getState().edges).toHaveLength(1);
    expect(useAppStore.getState().edges[0].sourceHandle).toBe('alpha');
  });

  it('the four defaults are the key deleted, and asking again leaves no undo entry', () => {
    sockets('alpha', 'emg', 'eda_response', 'beat');
    expect(galeaValues()).toEqual({});
    sockets('alpha', 'emg', 'eda_response', 'beat');
    expect(useAppStore.getState().past).toHaveLength(1);
    sockets('emg', 'alpha');
    expect(useAppStore.getState().past).toHaveLength(2);
    sockets('emg', 'alpha');
    expect(useAppStore.getState().past).toHaveLength(2);
  });

  it('a mask that is no mask writes nothing', () => {
    for (const shown of [NaN, 0.5, Infinity, -0.5]) applyGaleaViewAsk({ kind: 'sockets', shown });
    expect(galeaValues()).toEqual({ outputs: 'alpha,emg' });
    expect(useAppStore.getState().past).toHaveLength(0);
  });
});
