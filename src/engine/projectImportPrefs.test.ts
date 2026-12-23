/**
 * What a file may write into the preview's own localStorage keys: its values
 * as they stand, never at any length. One "colour" of five million letters
 * filled the storage the autosave needs, with nothing wrong to see.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { importShaderText } from './projectImport';
import { embedProjectState, type FastShadersProject } from './fastShadersProject';
import { cancelPendingGraphSave, useAppStore } from '@/store/useAppStore';
import { HISTORY_IDLE, makeNode, stubLocalStorage } from '@/test-utils';

let ls: Record<string, string>;
const reset = () => {
  cancelPendingGraphSave();
  useAppStore.setState({ nodes: [], edges: [], past: [], future: [], ...HISTORY_IDLE, code: '', pendingLimitNotices: [] });
};
beforeEach(() => { reset(); ls = stubLocalStorage(); vi.stubGlobal('window', new EventTarget()); });
afterEach(() => { reset(); vi.unstubAllGlobals(); });

const open = (preview: Record<string, unknown>) =>
  importShaderText(embedProjectState('export default 1;', {
    version: 1, graph: { nodes: [makeNode('o', 'output')], edges: [] }, preview,
  } as unknown as FastShadersProject));

describe('a file\'s preview settings', () => {
  it('are stored as written', () => {
    expect(open({ bgColor: '#123456', geometry: 'cube', uniformValues: { speed: 2 } })).toBe('project');
    expect(ls['fs:previewBgColor']).toBe('#123456');
    expect(ls['fs:previewGeometry']).toBe('cube');
    expect(ls['fs:previewUniformValues']).toBe('{"speed":2}');
  });

  it('are left out when they are too long to be settings', () => {
    ls['fs:previewBgColor'] = '#abcdef';
    ls['fs:previewUniformValues'] = '{"old":1}';
    expect(open({ bgColor: 'x'.repeat(100_000), uniformValues: { ['n'.repeat(100_000)]: 1 } })).toBe('project');
    expect(ls['fs:previewBgColor']).toBe('#abcdef');
    // Replaced even then: the tuning belongs to the shader that was open before.
    expect(ls['fs:previewUniformValues']).toBe('{}');
  });
});
