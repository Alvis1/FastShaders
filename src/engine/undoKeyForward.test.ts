/**
 * Cmd/Ctrl+Z with the focus inside the sandboxed 3D view still steps the
 * graph's history (owner, 2026-12-15: "undo keys should work anywhere where
 * the mouse is"). The stage script is EXECUTED here against stubs, and the
 * parent's gate is read from ShaderPreview's source.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { UNDO_KEY_MESSAGE, UNDO_KEY_SCRIPT } from './undoKeyForward';
import { tslToPreviewHTML } from './tslToPreviewHTML';

type Key = { key: string; metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean };

function load() {
  const body = UNDO_KEY_SCRIPT.replace(/^<script>/, '').replace(/<\/script>$/, '');
  const posted: unknown[] = [];
  let onKey: ((e: Key & { preventDefault(): void }) => void) | null = null;
  const win = {
    parent: { postMessage: (m: unknown) => posted.push(m) },
    addEventListener: (type: string, fn: typeof onKey, capture: boolean) => {
      if (type === 'keydown' && capture) onKey = fn;
    },
  };
  new Function('window', body)(win);
  const press = (k: Key) => {
    let prevented = false;
    onKey!({ ...k, preventDefault: () => { prevented = true; } });
    return prevented;
  };
  return { posted, press };
}

describe('the 3D view forwards the undo key', () => {
  it('posts undo and redo, and keeps the press from the stage', () => {
    const s = load();
    expect(s.press({ key: 'z', metaKey: true })).toBe(true);
    expect(s.press({ key: 'Z', ctrlKey: true, shiftKey: true })).toBe(true);
    expect(s.posted).toEqual([
      { type: UNDO_KEY_MESSAGE, redo: false },
      { type: UNDO_KEY_MESSAGE, redo: true },
    ]);
  });

  it('leaves every other key alone (fly keys, Alt+Cmd+Z)', () => {
    const s = load();
    expect(s.press({ key: 'z' })).toBe(false);
    expect(s.press({ key: 'w', metaKey: true })).toBe(false);
    expect(s.press({ key: 'z', metaKey: true, altKey: true })).toBe(false);
    expect(s.posted).toEqual([]);
  });

  it('is in the sandboxed preview, never the XR popup', () => {
    expect(tslToPreviewHTML('', { geometry: 'sphere' })).toContain(UNDO_KEY_MESSAGE);
    expect(tslToPreviewHTML('', { geometry: 'sphere', xr: true })).not.toContain(UNDO_KEY_MESSAGE);
  });

  it('the parent takes it only from its own frame while that frame holds the focus', () => {
    const src = readFileSync(path.join(__dirname, '../components/Preview/ShaderPreview.tsx'), 'utf8');
    const own = src.indexOf('if (e.source !== iframeRef.current?.contentWindow) return;');
    const branch = src.indexOf('if (data.type === UNDO_KEY_MESSAGE) {');
    expect(own).toBeGreaterThan(-1);
    expect(branch).toBeGreaterThan(own);
    const body = src.slice(branch, src.indexOf('return;\n      }', branch));
    expect(body).toContain('if (document.activeElement !== iframeRef.current || !document.hasFocus()) return;');
    expect(body.indexOf('hasFocus()')).toBeLessThan(body.indexOf('window.dispatchEvent('));
  });
});
