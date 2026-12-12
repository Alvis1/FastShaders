/**
 * The signal page's one way into the graph (utils/galeaViewEdit.ts): one of
 * the Galea node's five document settings, written as the settings menu writes
 * it. Driven against the real store.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { applyGaleaViewSetting } from './galeaViewEdit';
import { useAppStore } from '@/store/useAppStore';
import { getNodeValues } from '@/types';
import { GALEA_NODE_TYPE, readGaleaSettings, type GaleaDocField } from './galeaOutputs';
import { HISTORY_IDLE, makeNode } from '@/test-utils';

const galeaValues = (id = 'g1') => getNodeValues(useAppStore.getState().nodes.find((n) => n.id === id)!);

describe('applyGaleaViewSetting', () => {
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
    applyGaleaViewSetting('smoothing', 'heavy');
    expect(galeaValues()).toEqual({ outputs: 'alpha,emg', smoothing: 'heavy' });
    expect(getNodeValues(useAppStore.getState().nodes[0])).toEqual({ value: 1 });
    expect(useAppStore.getState().past).toHaveLength(1);
    useAppStore.getState().undo();
    expect(galeaValues()).toEqual({ outputs: 'alpha,emg' });
  });

  it('a default is stored as the key deleted, so the node goes back to never touched', () => {
    applyGaleaViewSetting('range', 'raw');
    expect(readGaleaSettings(galeaValues()).range).toBe('raw');
    applyGaleaViewSetting('range', 'unit');
    expect(galeaValues()).toEqual({ outputs: 'alpha,emg' });
  });

  it('a request for what the node already holds leaves no undo entry', () => {
    applyGaleaViewSetting('eegFilter', 'band-blink');
    applyGaleaViewSetting('emgMode', 'envelope');
    expect(useAppStore.getState().past).toHaveLength(0);
    applyGaleaViewSetting('eegRegion', 'frontal');
    applyGaleaViewSetting('eegRegion', 'frontal');
    expect(useAppStore.getState().past).toHaveLength(1);
  });

  it('an option that is not in that setting\'s list writes nothing', () => {
    applyGaleaViewSetting('smoothing', 'bogus');
    applyGaleaViewSetting('eegFilter', 'onoff');
    applyGaleaViewSetting('range', '__proto__');
    expect(galeaValues()).toEqual({ outputs: 'alpha,emg' });
    expect(useAppStore.getState().past).toHaveLength(0);
  });

  it('it cannot write a key that is not one of the five: no source, address, mains or output list', () => {
    for (const field of ['source', 'ip', 'mains', 'outputs', 'label', '__proto__'] as unknown as GaleaDocField[]) {
      expect(() => applyGaleaViewSetting(field, 'simulated')).not.toThrow();
    }
    expect(galeaValues()).toEqual({ outputs: 'alpha,emg' });
    expect(useAppStore.getState().past).toHaveLength(0);
  });

  it('with no Galea node in the graph it does nothing', () => {
    useAppStore.setState({ nodes: [makeNode('f1', 'float', { value: 1 })] });
    applyGaleaViewSetting('smoothing', 'heavy');
    expect(useAppStore.getState().nodes).toHaveLength(1);
    expect(getNodeValues(useAppStore.getState().nodes[0])).toEqual({ value: 1 });
    expect(useAppStore.getState().past).toHaveLength(0);
  });

  it('with two Galea nodes in a file it edits the first, the one whose settings drive the stream', () => {
    useAppStore.setState({ nodes: [makeNode('g1', GALEA_NODE_TYPE), makeNode('g2', GALEA_NODE_TYPE)] });
    applyGaleaViewSetting('smoothing', 'light');
    expect(galeaValues('g1')).toEqual({ smoothing: 'light' });
    expect(galeaValues('g2')).toEqual({});
  });
});
