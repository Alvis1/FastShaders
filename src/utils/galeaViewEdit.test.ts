/**
 * The signal page's one way into the graph (utils/galeaViewEdit.ts): one of
 * the Galea node's five document settings, its shown sockets, the sensors its
 * outputs are made from, a group's band, or the compensation of electrode
 * channels, written as the settings menu writes them. Driven against the real
 * store.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { applyGaleaViewAsk } from './galeaViewEdit';
import { useAppStore } from '@/store/useAppStore';
import { getNodeValues } from '@/types';
import {
  GALEA_NODE_TYPE,
  galeaOutputMask,
  readGaleaSettings,
  type GaleaBand,
  type GaleaBandGroup,
  type GaleaDocField,
} from './galeaOutputs';
import { HISTORY_IDLE, makeEdge, makeNode } from '@/test-utils';

const galeaValues = (id = 'g1') => getNodeValues(useAppStore.getState().nodes.find((n) => n.id === id)!);
const setting = (field: GaleaDocField, value: string) => applyGaleaViewAsk({ kind: 'setting', field, value });
const sockets = (...outputs: string[]) => applyGaleaViewAsk({ kind: 'sockets', shown: galeaOutputMask(outputs) });
const sensorsOff = (off: number) => applyGaleaViewAsk({ kind: 'sensors', off });
const band = (group: GaleaBandGroup, low: number, high: number) =>
  applyGaleaViewAsk({ kind: 'band', group, band: [low, high] as GaleaBand });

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
    sensorsOff(1);
    expect(useAppStore.getState().nodes).toHaveLength(1);
    expect(getNodeValues(useAppStore.getState().nodes[0])).toEqual({ value: 1 });
    expect(useAppStore.getState().past).toHaveLength(0);
  });

  it('with two Galea nodes in a file it edits the first, the one whose settings drive the stream', () => {
    useAppStore.setState({ nodes: [makeNode('g1', GALEA_NODE_TYPE), makeNode('g2', GALEA_NODE_TYPE)] });
    setting('smoothing', 'light');
    sockets('motion');
    sensorsOff(1 << 26);
    expect(galeaValues('g1')).toEqual({ smoothing: 'light', outputs: 'motion', sensorsOff: 'gyro' });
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

describe('applyGaleaViewAsk: the sensors', () => {
  beforeEach(() => {
    useAppStore.setState({
      nodes: [makeNode('g1', GALEA_NODE_TYPE, { outputs: 'alpha,emg' }), makeNode('m1', 'multiply')],
      edges: [makeEdge('g1', 'alpha', 'm1', 'a')],
      past: [],
      future: [],
      ...HISTORY_IDLE,
    });
  });

  it('writes the sensors left out as ONE undo entry, and touches no socket or wire', () => {
    const edges = useAppStore.getState().edges;
    sensorsOff((1 << 8) | (1 << 14));
    expect(galeaValues()).toEqual({ outputs: 'alpha,emg', sensorsOff: 'f1,o1' });
    expect(readGaleaSettings(galeaValues()).sensorsOff).toBe((1 << 8) | (1 << 14));
    expect(useAppStore.getState().edges).toBe(edges);
    expect(useAppStore.getState().past).toHaveLength(1);
    useAppStore.getState().undo();
    expect(galeaValues()).toEqual({ outputs: 'alpha,emg' });
  });

  it('every sensor used again is the key deleted, and asking again leaves no undo entry', () => {
    sensorsOff(1 << 25);
    sensorsOff(1 << 25);
    expect(useAppStore.getState().past).toHaveLength(1);
    sensorsOff(0);
    expect(galeaValues()).toEqual({ outputs: 'alpha,emg' });
    expect(useAppStore.getState().past).toHaveLength(2);
    sensorsOff(0);
    expect(useAppStore.getState().past).toHaveLength(2);
  });

  it('a mask that is no mask, or names only X1–X6, writes nothing', () => {
    for (const off of [NaN, 0.5, Infinity, -0.5, 1 << 18, 0x3f << 18]) sensorsOff(off);
    expect(galeaValues()).toEqual({ outputs: 'alpha,emg' });
    expect(useAppStore.getState().past).toHaveLength(0);
  });
});

describe('applyGaleaViewAsk: a band', () => {
  beforeEach(() => {
    useAppStore.setState({
      nodes: [makeNode('g1', GALEA_NODE_TYPE, { outputs: 'alpha,emg' }), makeNode('m1', 'multiply')],
      edges: [makeEdge('g1', 'alpha', 'm1', 'a')],
      past: [],
      future: [],
      ...HISTORY_IDLE,
    });
  });

  it('writes the group\'s band as ONE undo entry, and touches no socket or wire', () => {
    const edges = useAppStore.getState().edges;
    band('eeg', 20, 300);
    expect(galeaValues()).toEqual({ outputs: 'alpha,emg', eegBand: '2-30' });
    expect(readGaleaSettings(galeaValues()).bands[0]).toEqual([20, 300]);
    expect(useAppStore.getState().edges).toBe(edges);
    expect(useAppStore.getState().past).toHaveLength(1);
    useAppStore.getState().undo();
    expect(galeaValues()).toEqual({ outputs: 'alpha,emg' });
  });

  it('the group\'s own band is the key deleted, and asking again leaves no undo entry', () => {
    band('pulse', 7, 30);
    band('pulse', 7, 30);
    expect(useAppStore.getState().past).toHaveLength(1);
    band('pulse', 0, 0);
    expect(galeaValues()).toEqual({ outputs: 'alpha,emg' });
    expect(useAppStore.getState().past).toHaveLength(2);
    band('pulse', 5, 40);
    expect(useAppStore.getState().past).toHaveLength(2);
  });

  it('a band the group may not run under writes nothing', () => {
    for (const [group, low, high] of [
      ['eeg', 0, 9],
      ['eeg', 0, 1201],
      ['eda', 0, 201],
      ['eeg', -10, 40],
      ['eeg', 10.5, 40],
      ['motion', 10, 40],
    ] as Array<[GaleaBandGroup, number, number]>) {
      band(group, low, high);
    }
    expect(galeaValues()).toEqual({ outputs: 'alpha,emg' });
    expect(useAppStore.getState().past).toHaveLength(0);
  });
});

describe('applyGaleaViewAsk: compensation', () => {
  const F1 = 1 << 8;
  const F2 = 1 << 9;
  const comp = (channels: number, ...terms: Array<[number, number]>) =>
    applyGaleaViewAsk({ kind: 'compensation', channels, terms });

  beforeEach(() => {
    useAppStore.setState({
      nodes: [makeNode('g1', GALEA_NODE_TYPE, { outputs: 'alpha,emg' }), makeNode('m1', 'multiply')],
      edges: [makeEdge('g1', 'alpha', 'm1', 'a')],
      past: [],
      future: [],
      ...HISTORY_IDLE,
    });
  });

  it('writes the rows of every channel asked for as ONE undo entry, and touches no socket or wire', () => {
    const edges = useAppStore.getState().edges;
    // −32 % of EOG V and +10 % of C3, into F1 and F2 at once.
    comp(F1 | F2, [5, -32], [10, 10]);
    expect(galeaValues()).toEqual({
      outputs: 'alpha,emg',
      compensation: 'f1:eog_v:-32,f1:c3:10,f2:eog_v:-32,f2:c3:10',
    });
    expect(readGaleaSettings(galeaValues()).compensation).toEqual([
      [8, 5, -32],
      [8, 10, 10],
      [9, 5, -32],
      [9, 10, 10],
    ]);
    expect(useAppStore.getState().edges).toBe(edges);
    expect(useAppStore.getState().past).toHaveLength(1);
    useAppStore.getState().undo();
    expect(galeaValues()).toEqual({ outputs: 'alpha,emg' });
  });

  it('a channel asked for gets exactly those rows, but one of itself; the others keep theirs', () => {
    comp(F1, [5, -32]);
    comp(F2, [24, -100]);
    // The EEG mean into every EEG channel: F1 gets the mean, and F1 into F1 is no row.
    comp(F1 | (1 << 10), [8, 20], [24, -100]);
    expect(galeaValues().compensation).toBe('f1:avg:-100,f2:avg:-100,c3:f1:20,c3:avg:-100');
  });

  it('no rows clears those channels, and none left is the key deleted', () => {
    comp(F1 | F2, [24, -100]);
    comp(F1);
    expect(galeaValues().compensation).toBe('f2:avg:-100');
    comp(F2);
    expect(galeaValues()).toEqual({ outputs: 'alpha,emg' });
    expect(useAppStore.getState().past).toHaveLength(3);
  });

  it('asking again for what the node holds leaves no undo entry', () => {
    comp(F1, [5, -32]);
    comp(F1, [5, -32]);
    comp(F2);
    expect(useAppStore.getState().past).toHaveLength(1);
  });

  it('a request that is no request writes nothing', () => {
    for (const [channels, terms] of [
      [0, [[5, -32]]],
      [1 << 18, [[5, -32]]], // X1 feeds no output
      [1 << 24, [[5, -32]]], // the pulse wave is not an electrode
      [NaN, [[5, -32]]],
      [F1, [[5, 0]]],
      [F1, [[5, 201]]],
      [F1, [[5, -201]]],
      [F1, [[5, 1.5]]],
      [F1, [[25, 10]]],
      [F1, [[-1, 10]]],
      [F1, [[10, 10], [5, 10]]], // sources must rise
      [F1, [[5, 10], [5, 20]]], // never one twice
      [F1, [[1, 1], [2, 2], [3, 3], [4, 4], [5, 5]]], // five rows
    ] as Array<[number, Array<[number, number]>]>) {
      comp(channels, ...terms);
    }
    expect(galeaValues()).toEqual({ outputs: 'alpha,emg' });
    expect(useAppStore.getState().past).toHaveLength(0);
  });
});
