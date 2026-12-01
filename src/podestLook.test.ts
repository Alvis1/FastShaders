/**
 * Podest shows a piece the way the editor preview shows it.
 *
 * `public/podest.html` is a standalone page with no build step, so it carries
 * COPIES of what decides the picture: the light rigs (LIGHT_PRESETS), the
 * camera, the primitives at a subdivision, and the reader of the look an
 * export saves in its FASTSHADERS_PROJECT_V1 block. Each copy is held to the
 * editor's own here, as previewFitBounds.test.ts holds the fit-bounds copy
 * (whose keepScale case is the GLB-scale half of this). The panel's dark
 * colours are copied from tokens.css too, and compared the same way.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { LIGHT_PRESETS, buildGeoAttr } from '@/engine/tslToPreviewHTML';
import { embedProjectState, type FastShadersProject } from '@/engine/fastShadersProject';

const page = readFileSync(new URL('../public/podest.html', import.meta.url), 'utf8');
const preview = readFileSync(new URL('./engine/tslToPreviewHTML.ts', import.meta.url), 'utf8');
const tokens = readFileSync(new URL('./styles/tokens.css', import.meta.url), 'utf8');

/** A top-level function of the page: a one-liner, or up to its closing `  }` line. */
function fn(name: string): string {
  const start = page.indexOf(`\n  function ${name}(`);
  expect(start, `function ${name} not found`).toBeGreaterThanOrEqual(0);
  const lineEnd = page.indexOf('\n', start + 1);
  const first = page.slice(start, lineEnd);
  if (first.trimEnd().endsWith('}')) return first;
  const end = page.indexOf('\n  }\n', start);
  return page.slice(start, end + 4);
}

/** A top-level `var NAME = …;` statement's value, evaluated. */
function podestVar(name: string, end = ';\n'): unknown {
  const start = page.indexOf(`\n  var ${name} = `);
  expect(start, `var ${name} not found`).toBeGreaterThanOrEqual(0);
  const from = start + `\n  var ${name} = `.length;
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const to = page.indexOf(end, from);
  expect(to, `end of var ${name}`).toBeGreaterThan(from);
  // An object literal's closing brace is part of the value.
  const body = page.slice(from, end.startsWith('\n  }') ? to + 4 : to);
  return new Function(`return (${body});`)();
}

describe('podest lights the scene as the editor does', () => {
  it('carries every editor light rig, value for value', () => {
    expect(podestVar('LIGHT_PRESETS', '\n  };\n')).toEqual(LIGHT_PRESETS);
  });

  it('turns A-Frame\'s default lights off in both of its documents, as the editor does', () => {
    expect(preview).toContain('light="defaultLightsEnabled: false"');
    expect(page.match(/<a-scene [^']*light="defaultLightsEnabled: false"/g)).toHaveLength(2);
    expect(page).not.toContain('STUDIO_LIGHTS');
  });
});

describe('podest frames and tessellates as the editor does', () => {
  it('uses the editor preview\'s camera (fov 20 at distance 8)', () => {
    const editor = /camera="fov: (\d+); active: true" look-controls="enabled: false" orbit-controls="target: 0 0 0; minDistance: (\d+); maxDistance: (\d+); initialPosition: ([\d. ]+);/.exec(preview);
    expect(editor).toBeTruthy();
    const [, fov, min, max, pos] = editor!;
    expect(page).toContain(`camera="fov: ${fov}; active: true" look-controls="enabled: false" orbit-controls="target: 0 0 0; minDistance: ${min}; maxDistance: ${max}; initialPosition: ${pos};`);
    expect(page).not.toMatch(/camera="fov: (?!20;)/);
  });

  it('shows a dropped model at its ACTUAL size in VR, and scales the visitor\'s layout instead', () => {
    // keepScale on the VR document's dropped model, and no Object3D rescale of the piece.
    expect(page).toContain(`'; keepScale: true" ' +`);
    expect(page).not.toMatch(/scale\.setScalar\(1\/k\)/);
    // vr-nav follows the frame: start, clearance, disc and floor grid.
    expect(page).toContain('var home=Math.max(0.6,H0*k),inner=Math.min(I0*k,home*0.8),radius=Math.max(R0,R0*k,home*2);');
    expect(page).toContain('scene.setAttribute("vr-nav",{radius:radius,inner:inner,home:home,target:{x:0,y:y,z:0}});');
  });

  it('builds the sphere, cube and plane exactly as buildGeoAttr does, at every subdivision', () => {
    const state = { subdivision: 64 };
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const primAttr = new Function('state', 'SUBDIVISION_CAP', 'SUBDIVISION_DEFAULT', `${fn('primAttr')}\nreturn primAttr;`)(state, 128, 64) as (k: string) => string;
    for (const sub of [1, 2, 8, 64, 128]) {
      state.subdivision = sub;
      for (const k of ['sphere', 'cube', 'plane'] as const) expect(primAttr(k), `${k} @ ${sub}`).toBe(buildGeoAttr(k, sub));
    }
  });
});

describe('podest reads the look an export saved', () => {
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const readFileLook = new Function(`
    var FS_PROJECT_BEGIN = "/* FASTSHADERS_PROJECT_V1", FS_PROJECT_END = "END_FASTSHADERS_PROJECT */";
    var EDITOR_BG = "#808080", SUBDIVISION_DEFAULT = 64, SUBDIVISION_CAP = 128;
    var FS_LOOK_MAX_BYTES = 32 * 1024 * 1024, FS_LOOK_MAX_ENTRIES = 256;
    ${['fsJsonReviver', 'fsIsObj', 'isHex6', 'isLighting', 'snapSubdivision', 'validBounds', 'readFileLook'].map(fn).join('\n')}
    return readFileLook;`)() as (text: unknown) => null | {
    lighting: string; bgColor: string | null; subdivision: number;
    values: Record<string, unknown>; bounds: Record<string, unknown>;
  };

  const exported = (preview: Record<string, unknown>): string =>
    embedProjectState('export default Fn(() => vec3(1));\n', {
      version: 1, shaderName: 'x', graph: { nodes: [], edges: [] }, ui: {},
      preview,
    } as unknown as FastShadersProject);

  it('takes the lighting, background, subdivision and tuning an export wrote', () => {
    const look = readFileLook(exported({
      lighting: 'moon', bgColor: '#123abc', subdivision: 32,
      uniformValues: { property1: 0.25, color1: '#ff8800' },
      uniformBounds: { property1: { min: -2, max: 3 } },
    }));
    expect(look).toEqual({
      lighting: 'moon', bgColor: '#123abc', subdivision: 32,
      values: { property1: 0.25, color1: '#ff8800' },
      bounds: { property1: { min: -2, max: 3 } },
    });
  });

  it('reads a field the export left out as the editor\'s default, since that is what the author saw', () => {
    expect(readFileLook(exported({}))).toEqual({ lighting: 'studio', bgColor: '#808080', subdivision: 64, values: {}, bounds: {} });
  });

  it('refuses junk field by field, and reads no block at all as nothing', () => {
    const look = readFileLook(exported({
      lighting: 'disco', bgColor: 'red"><img>', subdivision: 100,
      uniformValues: { a: 'x', b: Infinity, c: '#abc', ok: 2 },
      uniformBounds: { a: { min: 1, max: 1 }, b: { min: 0 }, c: 5, ok: { min: 0, max: 1, extra: true } },
    }))!;
    expect(look.lighting).toBe('studio');
    expect(look.bgColor).toBeNull();
    expect(look.subdivision).toBe(128);
    expect(look.values).toEqual({ ok: 2 });
    expect(look.bounds).toEqual({ ok: { min: 0, max: 1 } });
    expect(readFileLook(exported({ bgColor: '#abc' }))!.bgColor).toBe('#aabbcc');
    expect(readFileLook('export default 1;')).toBeNull();
    expect(readFileLook(42)).toBeNull();
    expect(readFileLook('/* FASTSHADERS_PROJECT_V1 {"version":2} END_FASTSHADERS_PROJECT */')).toBeNull();
    expect(readFileLook('/* FASTSHADERS_PROJECT_V1 {not json END_FASTSHADERS_PROJECT */')).toBeNull();
  });

  it('never lets a "__proto__" uniform name reach the prototype', () => {
    const text = exported({}).replace('"preview": {}', '"preview": {"uniformValues": {"__proto__": {"polluted": 1}, "k": 1}}');
    const look = readFileLook(text)!;
    expect(look.values).toEqual({ k: 1 });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('podest wears the editor\'s dark theme', () => {
  const block = (src: string, selector: string): string => {
    const a = src.indexOf(`${selector} {`);
    expect(a, selector).toBeGreaterThanOrEqual(0);
    return src.slice(a, src.indexOf('\n}', a));
  };
  const value = (css: string, name: string): string | undefined =>
    new RegExp(`${name}:\\s*([^;]+);`).exec(css)?.[1].trim();

  it('copies every chrome colour it uses from tokens.css\'s dark block', () => {
    const dark = block(tokens, ':root[data-theme="dark"]');
    const light = block(tokens, ':root');
    const mine = page.slice(page.indexOf('  :root {'), page.indexOf('\n  }', page.indexOf('  :root {')));
    for (const name of ['--bg-app', '--bg-panel', '--bg-surface', '--bg-surface-hover', '--bg-input', '--bg-raised', '--bg-overlay',
      '--border-subtle', '--border-default', '--border-strong', '--text-primary', '--text-secondary', '--text-muted']) {
      expect(value(mine, name), name).toBe(value(dark, name));
    }
    // Not redefined for dark: the theme keeps the light block's value.
    for (const name of ['--border-focus', '--ctl-size', '--font-size-xs', '--font-size-sm', '--font-size-md', '--font-sans']) {
      expect(value(mine, name), name).toBe(value(light, name));
    }
    expect(value(mine, '--shadow-float')).toBe('6px 6px 0 rgba(0, 0, 0, 0.55)');
    expect(value(dark, '--shadow-float-color')).toBe('rgba(0, 0, 0, 0.55)');
  });

  it('keeps the editor\'s flat rules: no rounded corner, no blurred shadow, no backdrop blur', () => {
    const css = page.slice(page.indexOf('<style>'), page.indexOf('</style>'));
    expect(css).not.toMatch(/backdrop-filter\s*:/);
    // 50% is the microphone light only: a round lamp, the privacy indicator.
    expect(css).not.toMatch(/border-radius:(?!\s*(?:0\b|50%))/);
    for (const m of css.matchAll(/box-shadow:\s*([^;]+);/g)) {
      if (m[1].startsWith('var(') || m[1] === 'none') continue;
      // the microphone light's glow is a privacy indicator, not an elevation
      if (/rgba\(224,\s*49,\s*49/.test(m[1])) continue;
      expect(m[1], 'a blurred elevation shadow').toMatch(/^\d+(?:px)? \d+(?:px)? 0 /);
    }
  });
});
