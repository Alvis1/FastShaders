/**
 * The embed build (`npm run build:embed`, FS_EMBED=1 in vite.config.ts): the
 * part of FastShaders another app frames at `?embed=1` and nothing of the
 * standalone app. What it leaves out is safe only while the embedded page
 * never reaches it, so each stub is held to the lazy import that loads it and
 * to the guard that keeps the embedded layout from creating its element; the
 * build itself is CI's (`npm run build:embed` in ci.yml).
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = (rel: string): string => readFileSync(path.join(ROOT, rel), 'utf8');
const CONFIG = read('vite.config.ts');

/** EMBED_STUBS as the config writes it: path → names. */
function stubs(): Record<string, string[]> {
  const block = CONFIG.slice(CONFIG.indexOf('const EMBED_STUBS'), CONFIG.indexOf('};', CONFIG.indexOf('const EMBED_STUBS')));
  const out: Record<string, string[]> = {};
  for (const m of block.matchAll(/'([^']+\.tsx?)': \[([^\]]*)\]/g)) out[m[1]] = [...m[2].matchAll(/'(\w+)'/g)].map((n) => n[1]);
  return out;
}

describe('the embed build', () => {
  it('is its own profile: a relative base, dist-embed/, the editor entry alone, no CSP meta, never the desktop one', () => {
    expect(CONFIG).toContain("const FS_EMBED = process.env.FS_EMBED === '1';");
    expect(CONFIG).toContain("if (FS_EMBED && FS_DESKTOP) throw new Error(");
    expect(CONFIG).toContain("const FS_BASE = process.env.FS_BASE ?? (FS_EMBED ? './' : FS_DESKTOP ? '/' : '/FastShaders/');");
    expect(CONFIG).toContain("...(FS_EMBED ? { outDir: 'dist-embed' } : {}),");
    expect(CONFIG).toContain("...(FS_EMBED ? { publicDir: false as const } : {}),");
    expect(CONFIG).toMatch(/input: FS_EMBED\s*\?\s*\{ main: path\.resolve\(__dirname, 'index\.html'\) \}/);
    expect(CONFIG).toContain('...(FS_DESKTOP || FS_EMBED ? [] : [cspHtmlPlugin()]),');
    // No ShaderCarousel copy into the embed build.
    expect(CONFIG).toContain('...(FS_EMBED ? [embedBuildPlugin()] : FS_DESKTOP ? [shaderCarouselDesktopStagePlugin()] : [shaderCarouselCopyPlugin()]),');
    expect(CONFIG).toContain('__FS_EMBED_BUILD__: JSON.stringify(FS_EMBED),');
    expect(JSON.parse(read('package.json')).scripts['build:embed']).toBe('node scripts/build-embed.mjs');
    expect(read('scripts/build-embed.mjs')).toContain("FS_EMBED: '1'");
    expect(read('.gitignore')).toMatch(/^dist-embed$/m);
  });

  it('stubs only what a lazy import loads and the embedded page never mounts', () => {
    const list = stubs();
    expect(Object.keys(list).sort()).toEqual([
      'src/components/CodeEditor/CodeEditor.tsx',
      'src/eval/EvalGate.tsx',
      'src/intro/IntroWindow.tsx',
    ]);
    for (const [file, names] of Object.entries(list)) {
      const source = read(file);
      for (const n of names) expect(source, `${file} exports ${n}`).toMatch(new RegExp(`export (function|const) ${n}\\b`));
    }
    // Each is reached by ONE dynamic import (nothing imports it statically,
    // which a stub would replace for the standalone layout too: never built).
    const app = read('src/App.tsx');
    const layout = read('src/components/Layout/AppLayout.tsx');
    expect(layout).toContain("() => import('@/components/CodeEditor/CodeEditor').then((m) => m.CodeEditor),");
    expect(app).toContain("() => import('./intro/IntroWindow').then((m) => m.IntroWindow),");
    expect(app).toContain("() => import('./eval/EvalGate').then((m) => m.EvalGate),");
    // ...and the embedded page never creates their elements: the code pane is
    // the full layout's, the intro is never opened embedded, and a study
    // session never mounts the bridge.
    expect(layout).toContain('return isEmbedMode() ? <EmbeddedLayout /> : <FullLayout />;');
    const embedded = layout.slice(layout.indexOf('function EmbeddedLayout'), layout.indexOf('function FullLayout'));
    expect(embedded).not.toContain('<CodeEditor');
    expect(app).toContain('{introVia && !desktopBooting && !isEmbedMode() && (');
    expect(app).toContain('{isEmbedMode() && !isEvalMode() && (');
  });

  it('keeps of public/ only what the embedded page shows, and boots nothing at the top level', () => {
    const kept = CONFIG.match(/const EMBED_PUBLIC = \[([^\]]*)\];/)![1];
    for (const m of kept.matchAll(/'([^']+)'/g)) expect(existsSync(path.join(ROOT, 'public', m[1])), m[1]).toBe(true);
    const main = read('src/main.tsx');
    expect(main).toContain('if (__FS_EMBED_BUILD__ && !isEmbedMode()) {');
    expect(read('src/vite-env.d.ts')).toContain('declare const __FS_EMBED_BUILD__: boolean;');
  });
});
