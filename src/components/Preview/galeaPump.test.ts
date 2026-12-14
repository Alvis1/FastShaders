/**
 * The preview's half of the Galea node (useGaleaPump.ts, ShaderPreview.tsx):
 * the pump that posts readings as `fs:uniform`, and the split that keeps those
 * uniforms out of the Uniforms overlay, reset, persistence and "Set as
 * default" — gated on the graph really HOLDING a Galea node, so a user
 * property that merely carries such a name stays an ordinary uniform.
 *
 * The two pure pieces are driven for real; the hook and the component are
 * source-pinned (the vitest env is `node`, see previewRebuild.test.ts).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { galeaPumpTargets, galeaPumpValue } from './useGaleaPump';
import { previewRendersContinuously, type RenderModeInputs } from './previewRenderMode';
import { GALEA_OUTPUTS } from '@/utils/galeaOutputs';

const strip = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const PUMP = strip(readFileSync(resolve(__dirname, 'useGaleaPump.ts'), 'utf8'));
const PREVIEW = readFileSync(resolve(__dirname, 'ShaderPreview.tsx'), 'utf8');

describe('galeaPumpTargets', () => {
  it('maps each emitted name to its place in the session\'s value array', () => {
    expect(galeaPumpTargets(['galea1_alpha', 'galea1_motion', 'galea2_emg1'])).toEqual([
      ['galea1_alpha', GALEA_OUTPUTS.indexOf('alpha')],
      ['galea1_motion', 21],
      ['galea2_emg1', GALEA_OUTPUTS.indexOf('emg1')],
    ]);
  });

  it('every output resolves to its own index — `emg` never to `emg1`, `beat` never to `beat_phase`', () => {
    const targets = galeaPumpTargets(GALEA_OUTPUTS.map((o) => `galea1_${o}`));
    expect(targets.map(([, index]) => index)).toEqual(GALEA_OUTPUTS.map((_, i) => i));
  });

  it('drops a name that is not a Galea uniform, so it can never post at somebody else\'s', () => {
    expect(galeaPumpTargets(['speed', 'sound1_bass', 'galea1_bogus', 'galea1_', '', 'galea1_alpha2'])).toEqual([]);
    expect(galeaPumpTargets([])).toEqual([]);
  });
});

describe('galeaPumpValue', () => {
  it('under Range 0–1 the posted number is inside 0…1, whatever arrived', () => {
    expect(galeaPumpValue(0.42, true)).toBe(0.42);
    expect(galeaPumpValue(0, true)).toBe(0);
    expect(galeaPumpValue(1, true)).toBe(1);
    expect(galeaPumpValue(-0.2, true)).toBe(0);
    expect(galeaPumpValue(7, true)).toBe(1);
    expect(galeaPumpValue(-1e30, true)).toBe(0);
    expect(galeaPumpValue(1e30, true)).toBe(1);
  });

  it('under Raw units a finite number passes as it is', () => {
    expect(galeaPumpValue(72.5, false)).toBe(72.5);
    expect(galeaPumpValue(-12, false)).toBe(-12);
  });

  it('a non-finite reading is 0 in both modes: NaN never reaches a uniform', () => {
    for (const raw of [NaN, Infinity, -Infinity]) {
      expect(galeaPumpValue(raw, true)).toBe(0);
      expect(galeaPumpValue(raw, false)).toBe(0);
    }
    expect(galeaPumpValue(undefined as unknown as number, true)).toBe(0);
  });
});

describe('the pump hook', () => {
  it('posts fs:uniform directly, numbers only, and only while values are arriving', () => {
    expect(PUMP).toContain("win.postMessage({ type: 'fs:uniform', name, value: galeaPumpValue(values[index], unit) }, '*');");
    expect(PUMP).toMatch(/const live = status === 'on';\s*useEffect\(\(\) => \{\s*if \(!live\) return;/);
    // Every post is an fs:uniform: nothing else crosses into the sandbox.
    const posts = PUMP.match(/postMessage\(\{[^}]*\}/g) ?? [];
    expect(posts.length).toBe(2);
    for (const post of posts) expect(post).toContain("type: 'fs:uniform'");
  });

  it('zeroes the uniforms when the stream leaves the streaming state', () => {
    expect(PUMP).toMatch(/if \(wasLiveRef\.current && !live\) \{[\s\S]*?postMessage\(\{ type: 'fs:uniform', name, value: 0 \}, '\*'\);/);
  });

  it('never touches the overlay\'s state or storage: a stream value is not a tuned value', () => {
    expect(PUMP).not.toMatch(/localStorage|sessionStorage|usePersistedState|setUniformValues|useAppStore/);
  });

  it('cannot start a stream: it reconfigures, and it disarms when the node is gone', () => {
    expect(PUMP).not.toMatch(/\barmGalea\b/);
    expect(PUMP).toMatch(/useEffect\(\(\) => \{\s*unitRef\.current = settings\.range === 'unit';\s*configureGalea\(settings\);\s*\}, \[settings\]\);/);
    expect(PUMP).toMatch(/if \(!hasGaleaNode && galeaArmIntent\(\)\) disarmGalea\(\);/);
  });

  it('drives its animation frame itself and cancels it on the way out', () => {
    expect(PUMP).toMatch(/raf = requestAnimationFrame\(tick\);\s*return \(\) => cancelAnimationFrame\(raf\);/);
  });
});

describe('ShaderPreview: the uniform split', () => {
  it('finds the node through a narrow selector that holds only its settings', () => {
    expect(PREVIEW).toMatch(/const galeaKey = useAppStore\(galeaSettingsKey\);\s*const hasGaleaNode = galeaKey !== '';/);
    const key = PREVIEW.slice(PREVIEW.indexOf('function galeaSettingsKey'), PREVIEW.indexOf('function galeaSettingsKey') + 500);
    expect(key).toContain('GALEA_NODE_TYPE');
    expect(key).toContain('readGaleaSettings(getNodeValues(n))');
  });

  it('the settings handed to the pump are decoded twice: at the selector and again from its key', () => {
    expect(PREVIEW).toContain('return `${galeaDocKey(readGaleaSettings(getNodeValues(n)))}|${galeaWiredMask(s.edges, n.id)}`;');
    expect(PREVIEW).toContain("const galeaSettings = useMemo(() => readGaleaDocKey(galeaKey.slice(0, galeaKey.lastIndexOf('|'))), [galeaKey]);");
    // The wired mask is the key's last part, masked again by the session.
    expect(PREVIEW).toContain("const galeaWired = Number(galeaKey.slice(galeaKey.lastIndexOf('|') + 1)) || 0;");
  });

  it('the pump\'s targets are GATED on the graph holding a Galea node', () => {
    expect(PREVIEW).toMatch(/hasGaleaNode\s*\?\s*allUniforms\.filter\(\(u\) => isGaleaUniformName\(u\.name\)\)\.map\(\(u\) => u\.name\)\s*:\s*\[\]/);
  });

  it('those names leave the overlay\'s list together with Sound\'s, before anything can store them', () => {
    expect(PREVIEW).toMatch(/const liveNames = new Set\(\[\.\.\.soundUniformNames, \.\.\.galeaUniformNames\]\);/);
    expect(PREVIEW).toMatch(/\}, \[allUniforms, soundUniformNames, galeaUniformNames\]\);/);
  });

  it('a stored value is never re-pushed onto a live Galea uniform after a rebuild — gated the same way', () => {
    expect(PREVIEW).toContain(
      'if (isSoundUniformName(name) || (hasGaleaNodeRef.current && isGaleaUniformName(name))) continue;',
    );
    expect(PREVIEW).toMatch(/const hasGaleaNodeRef = useRef\(hasGaleaNode\);\s*useEffect\(\(\) => \{ hasGaleaNodeRef\.current = hasGaleaNode; \}, \[hasGaleaNode\]\);/);
  });

  it('mounts the pump once, with the gated names', () => {
    expect(PREVIEW.match(/useGaleaPump\(/g)).toHaveLength(1);
    expect(PREVIEW).toContain('useGaleaPump({ iframeRef, galeaUniformNames, hasGaleaNode, settings: galeaSettings, wired: galeaWired })');
  });
});

describe('render on demand', () => {
  const still: RenderModeInputs = {
    moduleAnimates: false, turntable: false, clipPlaying: false, splatShown: false, stats: false,
    soundArmed: false, galeaArmed: false,
  };

  it('an armed Galea stream keeps the stage drawing every frame; nothing else changes', () => {
    expect(previewRendersContinuously(still)).toBe(false);
    expect(previewRendersContinuously({ ...still, galeaArmed: true })).toBe(true);
  });

  it('ShaderPreview feeds it the pump\'s armed flag', () => {
    expect(PREVIEW).toContain('galeaArmed: galea.armed,');
  });
});
