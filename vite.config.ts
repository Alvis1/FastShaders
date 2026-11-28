/// <reference types="vitest/config" />
import { defineConfig, type Plugin, type Connect } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import http from 'node:http';
import { cpSync, readFileSync, writeFileSync, existsSync, rmSync } from 'fs';
import { execFileSync } from 'child_process';

/**
 * Shape of `src/registry/descriptionSplice.ts`, declared structurally rather
 * than imported.
 *
 * A static import would be the obvious move, and it is the one thing that can't
 * work here: this file is the sole member of `tsconfig.node.json`, which is
 * `composite` and must therefore list every file it pulls in — but everything
 * under src/ already belongs to `tsconfig.json`. One file, two projects, and
 * `tsc --noEmit` fails TS6305 on any clean checkout while passing locally
 * against a stale build. So the endpoint loads the real module through Vite's
 * `server.ssrLoadModule` at request time (below) and these types describe it.
 * Keep them in sync with descriptionSplice.ts — `npm test` covers the module's
 * behaviour, and a mismatch here surfaces as a dev-only endpoint failure.
 */
interface DescriptionSlot {
  key: string;
  start: number;
  end: number;
  value: string;
  form: 'property' | 'tuple';
}
interface SpliceModule {
  locateRegistryDescriptions: (source: string) => DescriptionSlot[];
  locateRegistryLabels: (source: string) => DescriptionSlot[];
  locateTextureDescriptions: (source: string) => DescriptionSlot[];
  spliceDescriptions: (
    source: string,
    slots: DescriptionSlot[],
    patch: Record<string, string>,
    kind?: string,
  ) => string;
  assertValidNodeLabels: (labels: Record<string, string>, kind?: string) => void;
}

const pkg = JSON.parse(readFileSync(path.resolve(__dirname, './package.json'), 'utf-8'));

/**
 * Substitute %APP_VERSION% in index.html with the current package version.
 * Lets the deployed HTML self-report its build via a <meta name="version">
 * tag, so anyone debugging a stale tab can see immediately whether they're
 * running the latest code without opening DevTools and stepping into JS.
 */
const versionHtmlPlugin = (): Plugin => ({
  name: 'fs-version-html',
  transformIndexHtml(html) {
    return html.replace(/%APP_VERSION%/g, pkg.version);
  },
});

/**
 * Inject a Content-Security-Policy meta tag into the production index.html.
 *
 * Build-only on purpose: Vite's dev server uses a WebSocket for HMR and
 * inline scripts for client injection that a strict CSP would break.
 * Adding the meta only at build time keeps `npm run dev` working while the
 * deployed bundle gets the policy.
 *
 * Why each directive is permissive in places:
 *   - `'unsafe-eval'` — Three.js TSL and Monaco compile dynamic code via
 *     `new Function`; without it the editor and live preview don't render.
 *   - `'wasm-unsafe-eval'` — A-Frame's WebGPU build instantiates Wasm.
 *   - `'unsafe-inline'` for script-src — the preview iframe is loaded via
 *     `srcdoc`, which inherits the parent CSP (on top of its OWN policy,
 *     SANDBOX_CSP in src/engine/tslToPreviewHTML.ts — both are enforced),
 *     and the generated preview HTML uses several inline <script> blocks
 *     (shader-blob setup, fit-bounds component, postMessage glue). Hashing them all is
 *     brittle because they change with every render. The iframe sandbox
 *     (allow-scripts only, no allow-same-origin) is what actually
 *     contains user code; 'unsafe-inline' here just lets the
 *     bench-authored inline scripts run.
 *   - `'unsafe-inline'` for style-src — Monaco and React inject inline
 *     style attributes for theming and layout.
 *   - `blob:` — preview HTML, shader modules, and Monaco workers are loaded
 *     from blob URLs created at runtime.
 *   - Monaco and the Inter/JetBrains Mono fonts are BUNDLED (monacoSetup.ts,
 *     @fontsource imports in styles/fonts.ts) — no CDN origins in the policy. The
 *     app must work fully offline (and in the desktop build), so never
 *     reintroduce cdn.jsdelivr.net / fonts.googleapis.com here.
 *   - `https://alvis1.github.io` — once
 *     listed so the opaque-origin preview iframe could fetch
 *     /FastShaders/models/* OBJs across the sandbox boundary. Now INERT for
 *     the preview: the parent fetches the models and decoders and posts them
 *     as bytes, and the preview documents carry their own policy
 *     (SANDBOX_CSP: `connect-src blob: data:`), which intersects with this one
 *     and refuses every network fetch on every build. It only widens the
 *     PAGE's connect-src now (its per-deploy twin, FS_PREVIEW_ORIGIN, was
 *     removed 2026-11-19); dropping it too is a separate reviewed change.
 *     A widening here reaches shader code in neither the preview nor the VR
 *     popup (which inherits this policy and adds XR_CSP, `'self'` only).
 *
 * `frame-src 'self' blob:` authorizes the user-shader iframe;
 * `worker-src 'self' blob:` covers Monaco's web workers.
 */
// Deploy-target overrides so one repo builds for both GitHub Pages and self-hosting.
//   FS_BASE           — path the app is served under (default keeps the GitHub Pages build identical)
//   FS_EVAL_UPLOAD_URL — where a finished study package is POSTed. Unset (or empty) = DEFAULT_EVAL_UPLOAD_URL,
//                       ViA's endpoint on imgame.va.lv, for EVERY build — the host consent-16 names as where
//                       the data goes. Its origin joins connect-src. Override only to test against a
//                       stand-in endpoint: the consent text would no longer be true for that build.
//   FS_DESKTOP=1      — desktop (Tauri) build profile: base defaults to '/', the CSP meta is
//                       suppressed (the wrapper's own CSP config governs; WebKit handles
//                       custom-scheme origins in meta CSPs unreliably), and the WebGPU-only
//                       ShaderCarousel suite is left out of dist — instead it is copied into
//                       src-tauri/carousel-dist/ and bundled as a Tauri resource, which the
//                       in-app LAN bench server (src-tauri/src/bench_server.rs, "VR" toolbar
//                       popover) serves to headsets on the local network. Also exposed to the
//                       app as __FS_DESKTOP__ so desktop-irrelevant UI ("Download app" button,
//                       SC link) can hide itself.
//   FS_LLM_CLOUD_ORIGINS — https origin(s) the CLAUDE route of "Generate nodes from text" talks to
//                       (space-separated; https://api.anthropic.com). They join connect-src, and the SAME
//                       value turns that route on (`__FS_LLM_CLOUD__`, llmCloudDefinePlugin), so the option
//                       never shows where the policy would refuse it. EMPTY by default: a forgotten env hides
//                       the feature rather than widening a policy. NO hosted build sets it (owner, 2026-11-19):
//                       `npm run deploy`, deploy-alvismisjuns.sh and deploy-sferas.sh set it EMPTY and
//                       release.yml leaves it unset, so the route is offered on the desktop app and the dev
//                       server only.
//                       Shader code never inherits it: the preview documents carry `connect-src blob: data:`
//                       and the VR popup `'self' blob: data:` (SANDBOX_CSP / XR_CSP). docs/dev/node-generator.md
// (The dev server's proxy to a local model server takes NO env: each request names its server, the
//  address the dialog's Port field holds — llmDevProxyPlugin. No web BUILD offers the local route.)
// Example self-host build:
//   FS_BASE=/fastshaders/ npm run build
// Desktop build:
//   FS_DESKTOP=1 npm run build
// Embed build (SuperWXR's shader window):
//   npm run build:embed        (scripts/build-embed.mjs: FS_EMBED=1, into dist-embed/)
//   FS_EMBED=1        — the build ANOTHER app frames at `?embed=1` (embed/): the editor and its bridge,
//                       nothing of the standalone app the embedded layout never mounts. Base './' (the
//                       host serves it from a folder of its own), into dist-embed/, the main entry only
//                       (no Node Designer, compare page or ShaderCarousel), no public/ copy but images/
//                       and THIRD-PARTY-NOTICES.txt (A-Frame, its decoders, the preview models and
//                       Podest serve the preview pane and the intro, neither of which the embed mounts),
//                       no CSP meta (the host's own policy governs the frame it serves), and the modules
//                       the embedded layout never reaches are stubs (`EMBED_STUBS`: the code pane and its
//                       Monaco, the intro, the study gate). Opened at the top level it says what it is
//                       instead of booting (main.tsx, `__FS_EMBED_BUILD__`). Never with FS_DESKTOP.
// The Tauri CLI exports TAURI_ENV_* for its beforeDev/beforeBuild hooks, so
// `tauri dev` / `tauri build` (and tauri-action in CI) get the desktop
// profile automatically — no cross-platform env-prefix headaches on Windows.
const FS_DESKTOP = process.env.FS_DESKTOP === '1' || !!process.env.TAURI_ENV_PLATFORM;
const FS_EMBED = process.env.FS_EMBED === '1';
if (FS_EMBED && FS_DESKTOP) throw new Error('FS_EMBED and FS_DESKTOP are two different builds: set one');
const FS_BASE = process.env.FS_BASE ?? (FS_EMBED ? './' : FS_DESKTOP ? '/' : '/FastShaders/');

/**
 * The embed build's stubs: modules only the STANDALONE layout reaches, each
 * loaded by a `lazyOr` import whose element the embedded layout never creates
 * (AppLayout's code pane, App.tsx's intro and study gate — `isEmbedMode()` is
 * sampled once, and the embed build boots nothing at the top level). A stub
 * exports the same names as components that render nothing, so their chunks —
 * Monaco and its worker above all — are never emitted. A name a stub does not
 * export fails the build, never the page. Paths relative to the repo.
 */
const EMBED_STUBS: Record<string, readonly string[]> = {
  'src/components/CodeEditor/CodeEditor.tsx': ['CodeEditor'],
  'src/intro/IntroWindow.tsx': ['IntroWindow'],
  'src/eval/EvalGate.tsx': ['EvalGate'],
};
const EMBED_STUB_PREFIX = '\0fs-embed-stub:';
/** What the embed build copies of public/ (the rest serves surfaces it never mounts). */
const EMBED_PUBLIC = ['images', 'THIRD-PARTY-NOTICES.txt'];

/**
 * Where EVERY build posts a finished study package. Since 2026-11-10 (owner)
 * that is the researcher's alvismisjuns.lv endpoint again, as a STAGING inbox:
 * the owner copies every package from it to ViA's imgame.va.lv by hand, so the
 * consent text (consent-16) still names imgame.va.lv as where the data is held
 * and deliberately does not mention this hop. From 2026-11-09 to 11-10 builds
 * posted to imgame.va.lv directly. One copy: scripts/check-eval-upload.sh reads this LINE with sed
 * (keep it on one line, single-quoted), evalUpload.ts carries the same literal
 * as its bare-node fallback, and evalUpload.test.ts pins all three.
 */
const DEFAULT_EVAL_UPLOAD_URL = 'https://alvismisjuns.lv/fastshaders-eval/upload.php';

/**
 * FS_EVAL_UPLOAD_URL, checked when the config loads, so a typo fails the BUILD
 * instead of every participant's upload. Unset or empty = the default above. A
 * path must be root-relative; a URL must be https, since an http endpoint is
 * mixed content on an https host and the browser blocks it (http is accepted
 * for localhost/127.0.0.1 only, for local testing against a stand-in endpoint).
 */
function checkedEvalUploadUrl(raw: string): string {
  const v = raw.trim();
  if (!v) return '';
  if (v.startsWith('/') && !v.startsWith('//')) return v;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    throw new Error(`FS_EVAL_UPLOAD_URL is neither a root-relative path nor a URL: ${v}`);
  }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) {
    throw new Error(`FS_EVAL_UPLOAD_URL must be https: ${v}`);
  }
  return u.href;
}
const FS_EVAL_UPLOAD_URL = checkedEvalUploadUrl(process.env.FS_EVAL_UPLOAD_URL || DEFAULT_EVAL_UPLOAD_URL);
/** The endpoint's origin when it lives on ANOTHER host — it must join connect-src. */
const EVAL_UPLOAD_ORIGIN = /^https?:\/\//.test(FS_EVAL_UPLOAD_URL) ? new URL(FS_EVAL_UPLOAD_URL).origin : '';

/**
 * FS_LLM_CLOUD_ORIGINS, checked when the config loads: each entry exactly
 * `https://<host>` — a path, a port, a wildcard or `http:` fails the BUILD
 * rather than widening connect-src in a way nobody reviewed.
 */
function checkedCloudOrigins(raw: string): string[] {
  const list = raw.trim().split(/\s+/).filter(Boolean);
  for (const o of list) {
    if (!/^https:\/\/[a-z0-9.-]+$/.test(o)) throw new Error(`FS_LLM_CLOUD_ORIGINS entries must be https://<host>: ${o}`);
  }
  return [...new Set(list)];
}
const FS_LLM_CLOUD_ORIGINS = checkedCloudOrigins(process.env.FS_LLM_CLOUD_ORIGINS ?? '');
/** The build's policy lets the page reach the Claude API. */
const LLM_CLOUD_IN_CSP = FS_LLM_CLOUD_ORIGINS.includes('https://api.anthropic.com');

/** 'self' plus every extra origin, each listed once. */
const CONNECT_SRC = [
  ...new Set(["'self'", 'blob:', 'https://alvis1.github.io', EVAL_UPLOAD_ORIGIN, ...FS_LLM_CLOUD_ORIGINS]),
]
  .filter(Boolean)
  .join(' ');

const CSP_DIRECTIVES = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: blob:",
  `connect-src ${CONNECT_SRC}`,
  "frame-src 'self' blob:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

const cspHtmlPlugin = (): Plugin => ({
  name: 'fs-csp-html',
  apply: 'build',
  transformIndexHtml(html) {
    const meta = `<meta http-equiv="Content-Security-Policy" content="${CSP_DIRECTIVES}" />`;
    return html.replace('<head>', `<head>\n    ${meta}`);
  },
});

/**
 * `__FS_LLM_CLOUD__`: may this build offer the Claude route of "Generate nodes
 * from text" (src/llm/registry.ts)? The dev server (no page CSP), the desktop
 * app (no page CSP), or a web build whose policy names the API — ONE value
 * drives the policy and the option (llmCspContract.test.ts).
 */
const llmCloudDefinePlugin = (): Plugin => ({
  name: 'fs-llm-cloud-define',
  config(_, { command }) {
    return { define: { __FS_LLM_CLOUD__: JSON.stringify(command === 'serve' || FS_DESKTOP || LLM_CLOUD_IN_CSP) } };
  },
});

/** The model routes the dev proxy forwards — the ones the local provider uses. */
const LLM_DEV_ROUTES = new Set(['/v1/models', '/api/v1/models', '/v1/chat/completions']);
/** A request's `Host` the dev proxy answers: a loopback name, an optional port. */
const LOOPBACK_HOST_RE = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/;
/** The request header naming the model server a request is FOR.
 *  = src/llm/transport/fetchTransport.ts `DEV_PROXY_TARGET_HEADER`. */
const LLM_DEV_TARGET_HEADER = 'x-fs-llm-target';
/**
 * A target the dev proxy forwards to — Rust's `parse_base` rule (llm.rs; its
 * mirror `isLoopbackBase`, src/llm/endpoint.ts) without the optional trailing
 * slash: `http://`, a loopback host exactly as spelled, `:` and a port with no
 * sign or leading zero. The range is checked beside it.
 */
const LLM_DEV_TARGET_RE = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):([1-9][0-9]{0,4})$/;

/**
 * DEV SERVER ONLY: a same-origin proxy for the generator's local route, so the
 * dialog can be exercised in a browser against LM Studio (the desktop app
 * reaches it through Rust, src-tauri/src/llm.rs; no web build offers it).
 *
 * It answers THIS dev server's own pages only. Two attacks reach it from
 * another website open in the same browser: a cross-site request — even one
 * whose answer the page cannot read can still START a generation (a no-cors
 * POST) — refused by its `Sec-Fetch-Site` and its `Origin`; and DNS
 * REBINDING, where the attacker's own name resolves to 127.0.0.1, so the
 * browser counts its requests as SAME-origin and both of those checks pass —
 * refused by the `Host`, which must be a loopback name. (Vite's own host check
 * does not cover this middleware: it is registered before Vite's.) Like the
 * Rust bridge, it forwards no `Origin` of its own and only the three routes,
 * to a loopback http target.
 *
 * WHICH loopback server is the request's to say (`x-fs-llm-target`, the
 * address the dialog's Port field holds — owner, 2026-11-20), exactly as the
 * desktop bridge takes its base from the page. A request that names none, or
 * anything but a loopback base, is refused: a custom header is also one a
 * cross-site form or no-cors request cannot send. It never forwards to the
 * dev server's own port (a request that would loop back into this proxy).
 */
const llmDevProxyPlugin = (): Plugin => ({
  name: 'fs-llm-dev-proxy',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const route = (req.url ?? '').split('?')[0];
      if (!LLM_DEV_ROUTES.has(route)) return next();
      const site = req.headers['sec-fetch-site'];
      const origin = req.headers.origin;
      const host = req.headers.host ?? '';
      if (!LOOPBACK_HOST_RE.test(host) || (site && site !== 'same-origin') || (origin && origin !== `http://${host}`)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end('{"error":"the dev server\'s LLM proxy answers its own pages only"}');
        return;
      }
      const named = req.headers[LLM_DEV_TARGET_HEADER];
      const target = typeof named === 'string' ? LLM_DEV_TARGET_RE.exec(named) : null;
      const port = target ? Number(target[2]) : 0;
      const own = !!target && port === req.socket.localPort;
      if (!target || port > 65535 || own) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            error: own
              ? `Port ${port} is this dev server, not a model server`
              : `${LLM_DEV_TARGET_HEADER} must name a model server on this computer: http://127.0.0.1:<port>`,
          }),
        );
        return;
      }
      const targetHost = `${target[1]}:${port}`;
      const upstream = http.request(
        {
          host: target[1].replace(/^\[|\]$/g, ''),
          port,
          method: req.method,
          path: route,
          headers: {
            host: targetHost,
            accept: req.headers.accept ?? '*/*',
            ...(req.headers['content-type'] ? { 'content-type': req.headers['content-type'] } : {}),
          },
        },
        (up) => {
          res.writeHead(up.statusCode ?? 502, { 'Content-Type': up.headers['content-type'] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
          up.pipe(res);
        },
      );
      upstream.on('error', () => {
        if (res.headersSent) { res.end(); return; }
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: `Nothing answers at ${targetHost}` }));
      });
      // A closed page or a Cancel ends the upstream request, so the model stops.
      res.on('close', () => upstream.destroy());
      req.pipe(upstream);
    });
  },
});

/**
 * Strip the legacy `.woff` fallback src from the vendored @fontsource CSS at
 * build time. Every woff2 subset rule survives untouched — only the trailing
 * `, url(...woff) format('woff')` alternative is removed, so no browser that
 * FastShaders supports loses anything while dist stops shipping a second copy
 * of every font subset. Fonts stay fully LOCAL (@fontsource files bundled by
 * Vite) — this only trims which local files get emitted.
 *
 * Build-only + `enforce: 'pre'`: dev serves the vendor CSS untouched, and at
 * build the strip must land before vite:css resolves the url() references
 * (which is what emits the font assets).
 */
const fontsourceWoff2OnlyPlugin = (): Plugin => ({
  name: 'fs-fontsource-woff2-only',
  apply: 'build',
  enforce: 'pre',
  transform(code, id) {
    if (!/@fontsource\/.*\.css(\?.*)?$/.test(id)) return null;
    // `[^)]*\.woff\)` cannot match a `.woff2` url (that ends in `woff2)`),
    // so only the legacy-format alternative is dropped.
    return { code: code.replace(/,\s*url\([^)]*\.woff\)\s*format\(['"]woff['"]\)/g, ''), map: null };
  },
});

/**
 * Copy the ShaderCarousel/ sibling suite into dist/ShaderCarousel/ so the
 * SC link in the toolbar resolves on the deployed site. ShaderCarousel is
 * served as plain static HTML (it has its own import maps and A-Frame
 * pipeline) and is intentionally outside Vite's module graph.
 *
 * Excludes benchmark output (benchData) and incidental dev files
 * (.DS_Store, .vscode, .git*) from the deploy.
 */
const SHADER_CAROUSEL_EXCLUDE = new Set([
  'benchData',
  'https', // local dev TLS material — never ship the private key
  '.DS_Store',
  '.vscode',
  '.git',
  '.gitignore',
  '.gitattributes',
]);
// The web dist already ships this exact bundle at dist/js/ (synced from the
// same a-frame-shaderloader source into public/js/), so the web carousel copy
// drops its duplicate and points bench-inout at the app's copy instead. The
// desktop staging keeps its own — the LAN bench server serves the carousel
// tree standalone, without dist/js next to it.
const AFRAME_BUNDLE_REL = path.join('components', 'three', 'a-frame-180-a-01.min.js');
const copyShaderCarousel = (dst: string, opts?: { shareAppAFrameBundle?: boolean }) => {
  const src = path.resolve(__dirname, 'ShaderCarousel');
  const dstAbs = path.resolve(__dirname, dst);
  // The desktop copy lives outside dist/ and persists between builds, so
  // clear it first — stale files must not ride into the bundled resources.
  rmSync(dstAbs, { recursive: true, force: true });
  cpSync(src, dstAbs, {
    recursive: true,
    filter: (s) =>
      !SHADER_CAROUSEL_EXCLUDE.has(path.basename(s)) &&
      !(opts?.shareAppAFrameBundle && path.relative(src, s) === AFRAME_BUNDLE_REL),
  });
  if (opts?.shareAppAFrameBundle) {
    // Rewrite only the COPIED bench-inout page — the source file must keep
    // working standalone and in the desktop staging, which has its own copy.
    const benchInout = path.join(dstAbs, 'bench-inout', 'index.html');
    const from = '../components/three/a-frame-180-a-01.min.js';
    const to = '../../js/a-frame-180-a-01.min.js';
    const html = readFileSync(benchInout, 'utf-8');
    if (!html.includes(from)) {
      // Fail the build rather than deploy a bench page whose A-Frame 404s.
      throw new Error(
        `[fs-copy-shadercarousel] bench-inout/index.html no longer references ${from} — update the dedupe rewrite`
      );
    }
    writeFileSync(benchInout, html.split(from).join(to));
  }
};
/**
 * DEV SERVER ONLY: resolve the ShaderCarousel bench pages' bare `three`
 * specifiers the way their own `<script type="importmap">` does.
 *
 * The suite is deliberately outside Vite's module graph for the BUILD (it is
 * copied verbatim, import maps and all — see `copyShaderCarousel`), but the
 * dev server serves and transforms every file under the project root, and
 * `vite:import-analysis` rewrites bare specifiers to the pre-bundled deps
 * while ignoring the page's import map. `three` then resolved to the app's
 * PLAIN three build, whose module has no `WebGPURenderer` export — so
 * `bench-driver.js` died with a SyntaxError before it could register anything
 * and "Benchmark this device" did nothing at all, with the failure visible
 * only in the console. Everything else about the suite works under `npm run
 * dev`, which is exactly why this was easy to mistake for a broken button.
 *
 * The mapping is READ from the bench page's own import map rather than
 * restated here, so the dev server cannot drift from what every other host
 * (dist, the desktop LAN server, a plain static server) actually uses — and
 * both bench pages are checked to agree, since one shared resolver serves
 * them both.
 */
const CAROUSEL_DIR = path.resolve(__dirname, 'ShaderCarousel');
const IMPORTMAP_PAGES = ['bench-microplane', 'bench-static'];
const readCarouselImportMap = (): Record<string, string> => {
  const maps = IMPORTMAP_PAGES.map((dir) => {
    const page = path.join(CAROUSEL_DIR, dir, 'index.html');
    const html = readFileSync(page, 'utf-8');
    const block = html.match(/<script\s+type=["']importmap["']\s*>([\s\S]*?)<\/script>/i);
    if (!block) throw new Error(`[fs-carousel-importmap] no import map in ${page}`);
    const imports = (JSON.parse(block[1]) as { imports?: Record<string, string> }).imports ?? {};
    // Values are relative to the HTML document that declares them.
    return Object.fromEntries(
      Object.entries(imports).map(([k, v]) => [k, path.resolve(path.dirname(page), v)]),
    );
  });
  const [first, ...rest] = maps;
  for (const [i, m] of rest.entries()) {
    if (JSON.stringify(m) !== JSON.stringify(first)) {
      throw new Error(
        `[fs-carousel-importmap] ${IMPORTMAP_PAGES[0]} and ${IMPORTMAP_PAGES[i + 1]} declare different `
        + 'import maps — one dev resolver cannot serve both; split the plugin or re-align the pages',
      );
    }
  }
  return first;
};
const shaderCarouselDevResolvePlugin = (): Plugin => {
  let map: Record<string, string> = {};
  const inCarousel = (id: string) => {
    const rel = path.relative(CAROUSEL_DIR, id.split('?')[0]);
    return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
  };
  return {
    name: 'fs-carousel-importmap-dev',
    apply: 'serve',
    // Ahead of vite:resolve, so the bare specifier never reaches the dep
    // optimizer — for carousel importers only; the app keeps its own `three`.
    enforce: 'pre',
    configResolved() { map = readCarouselImportMap(); },
    resolveId(source, importer) {
      if (!importer || !inCarousel(importer)) return null;
      return map[source] ?? null;
    },
  };
};

const shaderCarouselCopyPlugin = (): Plugin => ({
  name: 'fs-copy-shadercarousel',
  apply: 'build',
  closeBundle() {
    copyShaderCarousel('dist/ShaderCarousel', { shareAppAFrameBundle: true });
  },
});
/**
 * Desktop variant: stage the carousel where tauri.conf.json's
 * `bundle.resources` picks it up (`carousel-dist/` → resource dir
 * `ShaderCarousel/`), for the in-app LAN bench server. Runs at buildStart —
 * which fires for `vite build` AND the dev server — so `tauri dev` (whose
 * beforeDevCommand never runs a build) also gets fresh staged assets after
 * the vendor sync. The dir is gitignored.
 */
const shaderCarouselDesktopStagePlugin = (): Plugin => ({
  name: 'fs-stage-shadercarousel-desktop',
  buildStart() {
    copyShaderCarousel('src-tauri/carousel-dist');
    // Restore the tracked .gitkeep the rmSync inside copyShaderCarousel just
    // wiped, so staging never dirties the working tree. The placeholder
    // exists because tauri-build resolves bundle.resources on every cargo
    // build/check/test — a missing carousel-dist/ fails the build script on
    // fresh checkouts before any staging has run (empty dir = skipped).
    writeFileSync(path.resolve(__dirname, 'src-tauri/carousel-dist/.gitkeep'), '');
  },
});

/** FS_EMBED: the stubs (EMBED_STUBS) and the part of public/ the embed keeps (EMBED_PUBLIC). */
const embedBuildPlugin = (): Plugin => ({
  name: 'fs-embed-build',
  apply: 'build',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    if (source.startsWith(EMBED_STUB_PREFIX)) return source;
    const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
    if (!resolved) return null;
    const rel = path.relative(__dirname, resolved.id.split('?')[0]).split(path.sep).join('/');
    return EMBED_STUBS[rel] ? `${EMBED_STUB_PREFIX}${rel}` : null;
  },
  load(id) {
    if (!id.startsWith(EMBED_STUB_PREFIX)) return null;
    const names = EMBED_STUBS[id.slice(EMBED_STUB_PREFIX.length)];
    return names.map((n) => `export const ${n} = () => null;`).join('\n');
  },
  closeBundle() {
    for (const entry of EMBED_PUBLIC) {
      cpSync(path.resolve(__dirname, 'public', entry), path.resolve(__dirname, 'dist-embed', entry), { recursive: true });
    }
  },
});

/**
 * Dev-only save/load endpoint for the Node Designer (`node-designer.html`).
 *
 * The designer's File System Access path (`showDirectoryPicker`) is
 * Chromium-only; this endpoint lets it persist `customGlyphs.ts` through the
 * dev server instead, so saving works in ANY browser at
 * http://localhost:5173/FastShaders/node-designer.html.
 *
 *   GET  /__nd/glyphs → { content } — current customGlyphs.ts text ('' if absent)
 *   POST /__nd/glyphs { content }   — rewrite customGlyphs.ts
 *
 * `node-editor.html` shares the endpoint for its own writes:
 *
 *   GET  /__nd/descriptions → { registry, textures } — on-disk description text,
 *                             keyed by node type / texture id. Also the tool's
 *                             availability probe.
 *   POST /__nd/descriptions { registry, textures }   — splice descriptions in place
 *   GET  /__nd/citations    → { nodes, textures } — parsed citations.json
 *   POST /__nd/citations    { nodes, textures }   — rewrite citations.json
 *   GET  /__nd/visibility   → { nodes, textures } — parsed editorVisibility.json
 *                             (the lists of node types / texture ids HIDDEN from
 *                             the editor's add surfaces)
 *   POST /__nd/visibility   { nodes, textures }   — rewrite editorVisibility.json
 *
 * Both tools probe these routes to decide whether saving is possible at all,
 * so a 404 here is a supported state, not an error: the deployed copies render
 * fine and simply disable Save.
 *
 * Serve-only (`apply: 'serve'`) — never part of a production build. Writes
 * only hard-coded paths; client-supplied paths are never honored.
 * Mounted at server root (outside the Vite base) so the tools can call
 * absolute `/__nd/*` URLs.
 *
 * Note the asymmetry between the two write shapes. `/glyphs` takes finished
 * file text because the designer owns that file's entire contents. Descriptions
 * are the opposite: they live inside two hand-maintained modules full of
 * comments and section banners, so the client posts DATA (a key → text patch)
 * and the splice happens here, server-side. Accepting `.ts` text from the page
 * would make the browser the author of a module the dev server imports.
 */
const ND_GLYPHS = path.resolve(__dirname, 'src/components/NodeEditor/nodes/glyphs/customGlyphs.ts');
const ND_REGISTRY = path.resolve(__dirname, 'src/registry/nodeRegistry.ts');
const ND_TEXTURES = path.resolve(__dirname, 'src/registry/builtinTextures.ts');
const ND_CITATIONS = path.resolve(__dirname, 'src/registry/citations.json');
const ND_VISIBILITY = path.resolve(__dirname, 'src/registry/editorVisibility.json');
const ND_I18N = path.resolve(__dirname, 'src/i18n/node-i18n.json');

/**
 * NOTE on the retired sync plugins: node-designer.html used to be a standalone
 * page copied into public/ by `fs-node-designer-sync` (with its Latvian labels
 * fetched from a `fs-i18n-sync`-published public/node-i18n.json). The designer
 * is now a REAL Vite entry (rollupOptions.input below) in the app's module
 * graph — it imports the registry, i18n and the NodeVisual renderer directly,
 * so both plugins and both public copies are gone. `designerEntry.test.ts`
 * fails if either public copy reappears (a stale copy would shadow the entry).
 */

/**
 * The files the repository deliberately does not track — the vendored A-Frame
 * family in public/js/ and ShaderCarousel/components/three/ (from the
 * a-frame-shaderloader submodule), the benches' three in
 * ShaderCarousel/lib/three/ (from node_modules/three) and
 * public/models/teapot.obj (from the runtime tessellator) — are written by
 * `scripts/sync-generated.mjs`, the ONE implementation (`npm run
 * sync:generated` runs it by hand). **Edit only the sources; the outputs are
 * generated and gitignored.** A missing source FAILS the start (a clone without
 * the submodule would otherwise build a dist with no js/), and the script
 * prunes its output folders, so a stale file cannot ship from a local deploy.
 *
 * Runs when the config RESOLVES (configResolved), which `vite`, `vite build`
 * and vitest's server all do first, so dev, build, test and the desktop build
 * all see fresh files. Not at buildStart: the dev server snapshots public/
 * (initPublicFiles) right after the config resolves and BEFORE any buildStart,
 * so a file first written at buildStart was never in the served set — a fresh
 * clone's first `npm run dev` answered /js/*.js and /models/teapot.obj with
 * index.html until a restart (vite 6.4.2, measured). resolveConfig awaits
 * every configResolved hook (`await Promise.all(…)`) before that snapshot and
 * before any buildStart, so the files also exist before
 * `shaderCarouselDesktopStagePlugin`'s buildStart copies ShaderCarousel/ (with
 * the generated three) into src-tauri/carousel-dist and before
 * `shaderCarouselCopyPlugin`'s closeBundle copy for the web build. (At
 * buildStart, which Rollup runs in parallel, only a synchronous body was
 * guaranteed to finish first; here the synchronous body is just the simplest.)
 *
 * A child process because the teapot generator is TypeScript that plain Node
 * loads with type stripping, and because importing src/ statically from this
 * config would put one file in two TS projects (TS6305, see tsconfig.node.json).
 * It costs a start ~22 ms, ~15 of them the process itself: the script writes
 * only what changed and skips the teapot (~70 ms) while its content stamp holds
 * (Node 22.16, measured 2026-10-10; it was ~95 ms a start before the stamp).
 */
const vendorSyncPlugin = (): Plugin => ({
  name: 'fs-vendor-sync',
  configResolved() {
    execFileSync(
      process.execPath,
      ['--experimental-strip-types', '--disable-warning=ExperimentalWarning',
        path.resolve(__dirname, 'scripts/sync-generated.mjs')],
      { stdio: ['ignore', 'inherit', 'inherit'] },
    );
  },
});
type NdSend = (code: number, obj: unknown) => void;

/**
 * CSRF / cross-origin write guard, shared by every POST route below.
 *
 * While `npm run dev` runs, any other tab in the developer's browser could
 * fire a CORS "simple" POST at localhost and rewrite a source file the dev
 * server imports — `customGlyphs.ts` renders its SVG via
 * dangerouslySetInnerHTML, and `nodeRegistry.ts` is executable module code —
 * yielding dev-origin stored XSS / source injection. Two cheap, independent
 * checks close it. Returns false when the request has been answered already.
 */
function ndGuardWrite(req: Connect.IncomingMessage, send: NdSend): boolean {
  //   1. Reject any request whose Origin isn't a loopback host. A cross-site
  //      page's Origin (set by the browser, unforgeable) is its own domain;
  //      same-origin requests omit Origin or send a localhost one.
  const origin = req.headers.origin;
  if (origin) {
    let loopback = false;
    try {
      const h = new URL(origin).hostname;
      loopback = h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1';
    } catch { loopback = false; }
    if (!loopback) { send(403, { error: 'forbidden origin' }); return false; }
  }
  //   2. Require application/json. A true cross-origin POST with this
  //      content-type is a "non-simple" request, so the browser must
  //      preflight it — and this endpoint answers no preflight, so the
  //      write never fires. The same-origin tools already send JSON.
  if (!String(req.headers['content-type'] ?? '').includes('application/json')) {
    send(415, { error: 'content-type must be application/json' });
    return false;
  }
  return true;
}

/** Accumulate a JSON request body behind a sanity cap, then hand it to `cb`. */
function ndReadBody(req: Connect.IncomingMessage, send: NdSend, cb: (parsed: unknown) => void): void {
  let body = '';
  req.on('data', (c) => {
    body += c;
    if (body.length > 5_000_000) req.destroy(); // sanity cap
  });
  req.on('end', () => {
    try {
      cb(JSON.parse(body));
    } catch (e) {
      send(500, { error: String((e as Error).message) });
    }
  });
}

/**
 * Validate a `{ [key]: string }` description patch and splice it into `file`.
 *
 * `valid` comes from the locator reading the very file being written, so an
 * unknown key can't create one: the patch may only reach descriptions that
 * already exist. `spliceDescriptions` itself rejects unknown keys and
 * multi-line values, so this is defence in depth rather than the only gate.
 */
function ndWriteDescriptions(
  splice: SpliceModule,
  file: string,
  patch: Record<string, unknown>,
  locate: (src: string) => DescriptionSlot[],
): number {
  const source = readFileSync(file, 'utf-8');
  const slots = locate(source);
  const valid = new Set(slots.map((s) => s.key));
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (!valid.has(key)) throw new Error(`unknown key: ${key}`);
    if (typeof value !== 'string') throw new Error(`non-string description for ${key}`);
    clean[key] = value;
  }
  const next = splice.spliceDescriptions(source, slots, clean);
  // Compare-before-write: an all-no-op patch (every value unchanged) must not
  // touch mtime, or it would kick HMR for nothing.
  if (next !== source) writeFileSync(file, next, 'utf-8');
  return Object.keys(clean).length;
}

/**
 * Splice a node DISPLAY-LABEL patch into nodeRegistry.ts.
 *
 * Deliberately NOT `ndWriteDescriptions` with a different locator, for two reasons.
 *
 * 1. Uniqueness is a whole-file property. `assertValidNodeLabels` is handed the map the
 *    registry would hold AFTER the patch (current labels overlaid with the patch), not
 *    the patch alone — otherwise renaming one node onto another node's existing name
 *    would pass every per-key check and land two identical labels, which makes
 *    `nodeMatchRank`'s exact-name tier ambiguous and grows two indistinguishable rows in
 *    the Add-node menu.
 *
 * 2. Label slots and description slots are BOTH keyed by node type, and
 *    `spliceDescriptions` indexes `slots` into a `Map` by key — so merging the two lists
 *    would silently collapse each pair to whichever came last and a label patch could
 *    rewrite a description's byte range. They must stay separate lists, spliced in
 *    separate calls, which is what this function and its sibling do.
 */
interface NdFilePlan { file: string; source: string; out: string; count: number }

function ndPlanLabels(splice: SpliceModule, patch: Record<string, unknown>): NdFilePlan {
  const source = readFileSync(ND_REGISTRY, 'utf-8');
  const slots = splice.locateRegistryLabels(source);
  const valid = new Set(slots.map((s) => s.key));
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (!valid.has(key)) throw new Error(`unknown node type: ${key}`);
    if (typeof value !== 'string') throw new Error(`non-string label for ${key}`);
    clean[key] = value;
  }
  const next: Record<string, string> = Object.fromEntries(slots.map((s) => [s.key, s.value]));
  Object.assign(next, clean);
  splice.assertValidNodeLabels(next);

  return {
    file: ND_REGISTRY,
    source,
    out: splice.spliceDescriptions(source, slots, clean, 'label'),
    count: Object.keys(clean).length,
  };
}

/**
 * Apply a Latvian-label patch to node-i18n.json's `nodes` map.
 *
 * A whole-file rewrite is right here where it is wrong for nodeRegistry.ts: this is
 * generated-shaped JSON with no comments or hand-formatting to preserve, the same
 * treatment citations.json already gets. Key ORDER is preserved by mutating the parsed
 * object in place (JSON.stringify keeps insertion order for string keys), so an edit
 * shows up as one changed line rather than a reordered file.
 *
 * An empty/whitespace value DELETES the entry rather than storing "" — `formatNodeLabel`
 * falls back to English on a missing key but would happily render an empty Latvian name
 * as "" or " (Multiply)".
 */
function ndPlanLvLabels(splice: SpliceModule, patch: Record<string, unknown>): NdFilePlan {
  const source = readFileSync(ND_I18N, 'utf-8');
  const data = JSON.parse(source) as { nodes: Record<string, string> };
  const valid = new Set(
    splice.locateRegistryLabels(readFileSync(ND_REGISTRY, 'utf-8')).map((s) => s.key),
  );

  let touched = 0;
  for (const [key, value] of Object.entries(patch)) {
    if (!valid.has(key)) throw new Error(`unknown node type: ${key}`);
    if (typeof value !== 'string') throw new Error(`non-string lv label for ${key}`);
    if (value.trim()) data.nodes[key] = value;
    else delete data.nodes[key];
    touched++;
  }
  // Validate the RESULTING map for the same reason the English one is: the Latvian label
  // is also in `nodeMatchRank`'s name tiers, so a duplicate is ambiguous there too.
  //
  // Scoped to the PATCHABLE types, not the whole file. node-i18n.json also carries the
  // three hidden defs (`unknown`, `dataNode`, `imageNode`), which are excluded from
  // `allDefinitions` and so never reach nodeMatchRank, the Add-node menu or the content
  // browser — a collision with one of them cannot be observed anywhere. Validating them
  // rejected real renames for invisible reasons (measured: `{"lv":{"float":"Attēls"}}`
  // 400s because imageNode's Latvian name is "Attēls"), and because the same `valid` gate
  // refuses to PATCH those keys, the user had no way to resolve it through the tool.
  const scoped: Record<string, string> = {};
  for (const [key, value] of Object.entries(data.nodes)) if (valid.has(key)) scoped[key] = value;
  splice.assertValidNodeLabels(scoped, 'lv label');

  return { file: ND_I18N, source, out: JSON.stringify(data, null, 2) + '\n', count: touched };
}

/**
 * Commit planned file writes, skipping no-ops.
 *
 * Compare-before-write matters here: an all-no-op patch must not touch mtime, or it kicks
 * HMR for nothing — and HMR on nodeRegistry.ts reloads the whole app.
 */
function ndCommit(plans: NdFilePlan[]): void {
  for (const p of plans) if (p.out !== p.source) writeFileSync(p.file, p.out, 'utf-8');
}

/**
 * Validate one half of an `editorVisibility.json` payload: an array of keys that
 * must all exist in the registry / texture source being hidden from.
 *
 * Deduped and SORTED, so toggling one node produces a one-line diff instead of
 * reordering whatever the page happened to send. Unknown keys are rejected for
 * the same reason citations rejects them — a typo would otherwise sit in source
 * forever, hiding nothing, with nothing to notice it (`editorVisibility.test.ts`
 * is the second gate: it fails on a stale key after a node is renamed).
 */
function ndValidateVisibility(list: unknown, valid: Set<string>, label: string): string[] {
  if (!Array.isArray(list)) throw new Error(`${label} must be an array`);
  const out = new Set<string>();
  for (const key of list) {
    if (typeof key !== 'string' || !key.trim()) throw new Error(`${label} entries must be non-empty strings`);
    if (!valid.has(key)) throw new Error(`unknown ${label} key: ${key}`);
    // `output` is a valid registry key but hiding it is a no-op the UI would
    // still render as a change: the palette already excludes it and the
    // Add-node menu reaches it through a hardcoded row. Refusing here keeps
    // the file honest even if a client stops disabling that checkbox.
    if (label === 'nodes' && key === 'output') throw new Error('the output node cannot be hidden');
    out.add(key);
  }
  return [...out].sort();
}

/** Reject anything that isn't a plain `{ ref, url? }` citation record. */
function ndValidateCitations(group: unknown, valid: Set<string>, label: string): Record<string, unknown> {
  if (group === null || typeof group !== 'object' || Array.isArray(group)) {
    throw new Error(`${label} must be an object`);
  }
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(group as Record<string, unknown>)) {
    if (!valid.has(key)) throw new Error(`unknown ${label} key: ${key}`);
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error(`${label}.${key} must be an object`);
    }
    const { ref, url } = entry as { ref?: unknown; url?: unknown };
    if (typeof ref !== 'string' || !ref.trim()) throw new Error(`${label}.${key}.ref must be a non-empty string`);
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f]/.test(ref)) throw new Error(`${label}.${key}.ref must be single-line`);
    if (url !== undefined) {
      if (typeof url !== 'string') throw new Error(`${label}.${key}.url must be a string`);
      let ok = false;
      try {
        const p = new URL(url).protocol;
        ok = p === 'http:' || p === 'https:';
      } catch { ok = false; }
      if (!ok) throw new Error(`${label}.${key}.url must be an absolute http(s) URL`);
    }
    out[key] = url === undefined ? { ref } : { ref, url };
  }
  return out;
}

const nodeDesignerEndpointPlugin = (): Plugin => ({
  name: 'fs-node-designer-endpoint',
  apply: 'serve',
  configureServer(server) {
    // Load the splice module through Vite itself, on first use. `ssrLoadModule`
    // transpiles the TS and resolves its imports, so the endpoint runs the SAME
    // code the browser page and the unit tests do — no duplicate implementation
    // — while `tsc` sees no import from this project into src/. See SpliceModule
    // above for why a plain import is not an option.
    let splicePromise: Promise<SpliceModule> | null = null;
    const loadSplice = () =>
      (splicePromise ??= server
        .ssrLoadModule('/src/registry/descriptionSplice.ts')
        .then((m) => m as unknown as SpliceModule));

    server.middlewares.use('/__nd', (req, res) => {
      const send: NdSend = (code, obj) => {
        res.statusCode = code;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(obj));
      };
      // Any rejection below (including a failed ssrLoadModule) must answer the
      // request — an unhandled one would hang the tool on a silent pending fetch.
      const fail = (e: unknown) => send(500, { error: String((e as Error).message) });
      try {
        if (req.method === 'GET' && req.url === '/glyphs') {
          send(200, { content: existsSync(ND_GLYPHS) ? readFileSync(ND_GLYPHS, 'utf-8') : '' });
        } else if (req.method === 'GET' && req.url === '/descriptions') {
          // Doubles as node-editor.html's availability probe: it disables Save
          // when this 404s. In practice that only happens when the page is opened
          // outside `npm run dev` (file://, or a preview server) — the page is not
          // a build entry, so there is no deployed copy of it to probe from.
          loadSplice().then((splice) => {
            const registry = Object.fromEntries(
              splice.locateRegistryDescriptions(readFileSync(ND_REGISTRY, 'utf-8')).map((s) => [s.key, s.value]),
            );
            const textures = Object.fromEntries(
              splice.locateTextureDescriptions(readFileSync(ND_TEXTURES, 'utf-8')).map((s) => [s.key, s.value]),
            );
            send(200, { registry, textures });
          }).catch(fail);
        } else if (req.method === 'GET' && req.url === '/labels') {
          // Doubles as the Node Designer's availability probe for the Name field: the
          // designer disables renaming when this 404s, because outside `npm run dev`
          // there is no way to write registry SOURCE (see the designer's save tiers).
          loadSplice().then((splice) => {
            const registry = Object.fromEntries(
              splice.locateRegistryLabels(readFileSync(ND_REGISTRY, 'utf-8')).map((s) => [s.key, s.value]),
            );
            const lv = (JSON.parse(readFileSync(ND_I18N, 'utf-8')) as { nodes: Record<string, string> }).nodes;
            send(200, { registry, lv });
          }).catch(fail);
        } else if (req.method === 'GET' && req.url === '/citations') {
          send(200, JSON.parse(readFileSync(ND_CITATIONS, 'utf-8')));
        } else if (req.method === 'GET' && req.url === '/visibility') {
          send(200, JSON.parse(readFileSync(ND_VISIBILITY, 'utf-8')));
        } else if (req.method === 'POST' && req.url === '/labels') {
          if (!ndGuardWrite(req, send)) return;
          ndReadBody(req, send, (parsed) => {
            const { registry, lv } = (parsed ?? {}) as { registry?: unknown; lv?: unknown };
            loadSplice().then((splice) => {
              try {
                // PLAN BOTH, THEN WRITE BOTH. A rename spans two files, and every rule in
                // assertValidNodeLabels can reject the Latvian half — so writing the
                // registry first left it renamed on disk (and HMR-reloaded) while the
                // response said 400 and the designer said "nothing saved". Measured with a
                // trailing space in the Latvian box, which is trivially typed. The folder
                // tier (designerApp's writeLabelsToFolder) already worked this way.
                const plans = [
                  ndPlanLabels(splice, (registry ?? {}) as Record<string, unknown>),
                  ndPlanLvLabels(splice, (lv ?? {}) as Record<string, unknown>),
                ];
                ndCommit(plans);
                send(200, { ok: true, registry: plans[0].count, lv: plans[1].count });
              } catch (e) {
                // A rejected patch is the tool sending something wrong, not a server
                // fault — 400 so the designer surfaces the reason verbatim.
                send(400, { error: String((e as Error).message) });
              }
            }).catch(fail);
          });
        } else if (req.method === 'POST' && req.url === '/glyphs') {
          if (!ndGuardWrite(req, send)) return;
          ndReadBody(req, send, (parsed) => {
            const { content } = (parsed ?? {}) as { content?: unknown };
            if (typeof content !== 'string' || !content.includes('export const CUSTOM_GLYPHS')) {
              send(400, { error: 'unexpected content' });
              return;
            }
            writeFileSync(ND_GLYPHS, content, 'utf-8');
            send(200, { ok: true });
          });
        } else if (req.method === 'POST' && req.url === '/descriptions') {
          if (!ndGuardWrite(req, send)) return;
          ndReadBody(req, send, (parsed) => {
            const { registry, textures } = (parsed ?? {}) as { registry?: unknown; textures?: unknown };
            loadSplice().then((splice) => {
              try {
                const n = ndWriteDescriptions(splice,
                  ND_REGISTRY, (registry ?? {}) as Record<string, unknown>, splice.locateRegistryDescriptions);
                const t = ndWriteDescriptions(splice,
                  ND_TEXTURES, (textures ?? {}) as Record<string, unknown>, splice.locateTextureDescriptions);
                send(200, { ok: true, registry: n, textures: t });
              } catch (e) {
                // A rejected patch is the tool sending something wrong, not a
                // server fault — 400 so node-editor.html surfaces the reason verbatim.
                send(400, { error: String((e as Error).message) });
              }
            }).catch(fail);
          });
        } else if (req.method === 'POST' && req.url === '/citations') {
          if (!ndGuardWrite(req, send)) return;
          ndReadBody(req, send, (parsed) => {
            const { nodes, textures } = (parsed ?? {}) as { nodes?: unknown; textures?: unknown };
            loadSplice().then((splice) => {
            try {
              // Keys are checked against the registry/texture sources rather
              // than the current citations.json: the point is to add refs to
              // nodes that don't have one yet.
              const validNodes = new Set(
                splice.locateRegistryDescriptions(readFileSync(ND_REGISTRY, 'utf-8')).map((s) => s.key));
              const validTextures = new Set(
                splice.locateTextureDescriptions(readFileSync(ND_TEXTURES, 'utf-8')).map((s) => s.key));
              const next = {
                nodes: ndValidateCitations(nodes ?? {}, validNodes, 'nodes'),
                textures: ndValidateCitations(textures ?? {}, validTextures, 'textures'),
              };
              writeFileSync(ND_CITATIONS, JSON.stringify(next, null, 2) + '\n', 'utf-8');
              send(200, {
                ok: true,
                nodes: Object.keys(next.nodes).length,
                textures: Object.keys(next.textures).length,
              });
            } catch (e) {
              send(400, { error: String((e as Error).message) });
            }
            }).catch(fail);
          });
        } else if (req.method === 'POST' && req.url === '/visibility') {
          if (!ndGuardWrite(req, send)) return;
          ndReadBody(req, send, (parsed) => {
            const { nodes, textures } = (parsed ?? {}) as { nodes?: unknown; textures?: unknown };
            loadSplice().then((splice) => {
              try {
                // Whole-file rewrite, the citations shape: the page always sends
                // the COMPLETE hidden lists, so an entry the user re-enabled is
                // gone because it is absent, not because of a delete opcode.
                // Keys are checked against the same locators citations uses —
                // the registry/texture SOURCE, not the current visibility file,
                // so a node can be hidden the first time it is ever listed.
                // NB those locators key off the `description` literal, so a
                // definition without one would be unhidable and 400 the whole
                // save. All 74 currently have one (pinned by descriptionSplice
                // tests); a description-less node needs its own locator, not a
                // looser check here.
                const validNodes = new Set(
                  splice.locateRegistryDescriptions(readFileSync(ND_REGISTRY, 'utf-8')).map((s) => s.key));
                const validTextures = new Set(
                  splice.locateTextureDescriptions(readFileSync(ND_TEXTURES, 'utf-8')).map((s) => s.key));
                const next = {
                  nodes: ndValidateVisibility(nodes ?? [], validNodes, 'nodes'),
                  textures: ndValidateVisibility(textures ?? [], validTextures, 'textures'),
                };
                // Compare before write (ndCommit's rule): this file is imported
                // by nodeRegistry, so an mtime touch reloads the whole app graph
                // through HMR. A no-op save must not do that.
                const text = JSON.stringify(next, null, 2) + '\n';
                if (text !== readFileSync(ND_VISIBILITY, 'utf-8')) writeFileSync(ND_VISIBILITY, text, 'utf-8');
                send(200, { ok: true, nodes: next.nodes.length, textures: next.textures.length });
              } catch (e) {
                send(400, { error: String((e as Error).message) });
              }
            }).catch(fail);
          });
        } else {
          send(404, { error: 'not found' });
        }
      } catch (e) {
        send(500, { error: String((e as Error).message) });
      }
    });
  },
});

/**
 * Directory entries under public/ — each a redirector with an index.html that
 * arms a sessionStorage flag and hands over to the app: the three study arms
 * (/eval, /evalp, /evalpro). The /textures unlock used to sit here too; it was
 * replaced on 2026-09-04 by the toolbar's right-click switch (see
 * registry/optionalCategories.ts), so membership here is once again "a study
 * entry" — but keep treating that as a coincidence of the list, not a rule.
 */
const PUBLIC_ENTRY_DIRS = ['eval', 'evalp', 'evalpro'];

/**
 * Serve-only: make `<base>/eval/`, `<base>/evalp/` and `<base>/evalpro/`
 * reach their `public/<dir>/index.html` in dev. On the static deploy targets a
 * directory URL serves its index.html, but vite dev's SPA fallback answers the
 * extensionless URL with the APP's index.html — so these redirector entries
 * silently didn't exist in dev. And silently is the word: the request returns
 * 200 with a fully working editor, so the missing arm looks like a bug in the
 * flag reader rather than in the dev server. Same dev-parity class as
 * shaderCarouselDevResolvePlugin.
 */
const publicEntryDevIndexPlugin = (): Plugin => ({
  name: 'fs-public-entry-dev-index',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      const url = (req.url ?? '').split('?')[0];
      for (const dir of PUBLIC_ENTRY_DIRS) {
        if (url === `${FS_BASE}${dir}` || url === `${FS_BASE}${dir}/`) {
          // Preserve the query: the eval entries' launch parameters
          // (?task=…&costbar=off) are exactly what they exist to carry, and
          // losing it here would be silent.
          const qs = (req.url ?? '').slice(url.length);
          req.url = `${FS_BASE}${dir}/index.html${qs}`;
          break;
        }
      }
      next();
    });
  },
});

/**
 * Root-level DIRECTORY entries — Vite inputs living at `<dir>/index.html`, each
 * ALSO named in rollupOptions.input below (a drift pair, pinned by
 * src/compare/compareEntry.test.ts). Today the device-comparison page alone.
 */
const ENTRY_DIRS = ['compare'];

/**
 * Serve-only: answer `<base>compare` (no slash) with a redirect to
 * `<base>compare/`, as every static host does for a directory (GitHub Pages,
 * nginx on fs.sferas.lv, Apache on alvismisjuns.lv). Vite's own html fallback
 * already serves the slashed URL from compare/index.html, but the bare one
 * matches no file, so its SPA fallback answered with the EDITOR — a 200 with a
 * working app, the same silent dev-only miss publicEntryDevIndexPlugin
 * documents for the public/ redirectors. A redirect rather than a rewrite: a
 * page answered at the slash-less URL would resolve its relative links one
 * directory too high.
 */
const entryDirDevRedirectPlugin = (): Plugin => ({
  name: 'fs-entry-dir-dev-redirect',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const url = req.url ?? '';
      const pathOnly = url.split('?')[0];
      for (const dir of ENTRY_DIRS) {
        if (pathOnly === `${FS_BASE}${dir}`) {
          res.statusCode = 301;
          res.setHeader('Location', `${FS_BASE}${dir}/${url.slice(pathOnly.length)}`);
          res.end();
          return;
        }
      }
      next();
    });
  },
});

export default defineConfig({
  base: FS_BASE,
  plugins: [
    react(),
    versionHtmlPlugin(),
    fontsourceWoff2OnlyPlugin(),
    ...(FS_DESKTOP || FS_EMBED ? [] : [cspHtmlPlugin()]),
    vendorSyncPlugin(),
    ...(FS_EMBED ? [embedBuildPlugin()] : FS_DESKTOP ? [shaderCarouselDesktopStagePlugin()] : [shaderCarouselCopyPlugin()]),
    shaderCarouselDevResolvePlugin(),
    nodeDesignerEndpointPlugin(),
    publicEntryDevIndexPlugin(),
    entryDirDevRedirectPlugin(),
    llmCloudDefinePlugin(),
    llmDevProxyPlugin(),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  define: {
    // @babel/* read `process.env.BABEL_8_BREAKING` & co and NodeEditor.tsx reads
    // `process.env.NODE_ENV`; a browser has no `process`, so the object is folded here.
    'process.env': { NODE_ENV: JSON.stringify('production') },
    __APP_VERSION__: JSON.stringify(pkg.version),
    __FS_DESKTOP__: JSON.stringify(FS_DESKTOP),
    __FS_EMBED_BUILD__: JSON.stringify(FS_EMBED),
    __FS_EVAL_UPLOAD_URL__: JSON.stringify(FS_EVAL_UPLOAD_URL),
    // __FS_LLM_CLOUD__ comes from llmCloudDefinePlugin: it depends on the command.
  },
  server: {
    port: 5173,
    open: true,
    // The preview iframe is sandboxed without `allow-same-origin`, so its
    // origin is `null` and fetches into the dev server for static assets
    // (OBJ models, A-Frame bundle) are cross-origin. Vite's default cors
    // config only covers HMR/module endpoints — explicitly emit
    // Access-Control-Allow-Origin: * on every response so OBJ previews
    // load in dev too. GitHub Pages already does this in production.
    headers: {
      'Access-Control-Allow-Origin': '*',
    },
  },
  // The embed build copies only EMBED_PUBLIC of public/ (embedBuildPlugin).
  ...(FS_EMBED ? { publicDir: false as const } : {}),
  build: {
    target: 'esnext',
    ...(FS_EMBED ? { outDir: 'dist-embed' } : {}),
    rollupOptions: {
      // Naming inputs REPLACES Vite's implicit index.html default, so `main`
      // MUST stay listed — forgetting it would drop the whole app from dist
      // with a green build (pinned by designerEntry.test.ts). node-editor.html
      // stays a deliberate NON-entry: it is a localhost tool whose saves need
      // the dev-only /__nd endpoints. The Node Designer, by contrast, ships:
      // its deployed copy is read-only-with-download, same as before, but now
      // renders the REAL NodeVisual replica. The device-comparison page ships
      // too, as dist/compare/index.html — a DIRECTORY entry, so every host
      // serves it at <base>compare/ (fs.sferas.lv/compare/); it gets the same
      // version meta and CSP as index.html, since both HTML plugins transform
      // every entry, and both host deploy scripts curl it after the upload.
      // The embed build: the editor alone (FS_EMBED, above).
      input: FS_EMBED
        ? { main: path.resolve(__dirname, 'index.html') }
        : {
            main: path.resolve(__dirname, 'index.html'),
            designer: path.resolve(__dirname, 'node-designer.html'),
            compare: path.resolve(__dirname, 'compare/index.html'),
          },
      output: {
        // Monaco is rarely-changing vendor code — its own chunk keeps the app
        // chunk small and lets browsers cache Monaco across deploys. Function
        // form (not `{ monaco: ['monaco-editor'] }`): monacoSetup.ts now
        // cherry-picks deep ESM entries instead of the editor.main package
        // entry, and the object form would force the full editor.main module
        // (all language clients + tokenizers) back into the bundle.
        manualChunks(id) {
          if (id.includes('node_modules/monaco-editor/') && !id.endsWith('.css')) return 'monaco';
          // Vite's preload helper backs every dynamic import() in the entry.
          // Left unassigned, Rollup hoists it INTO the monaco chunk, so
          // index.html modulepreloads 3.7MB to reach a 20-line function —
          // resurrecting the eager Monaco load the lazy CodeEditor split
          // exists to remove. Pin it to its own tiny shared chunk instead.
          if (id.includes('vite/preload-helper')) return 'preload';
          // The same argument as Monaco's, applied to the rest of the vendor
          // tree. Left to Rollup's default, react-dom, @xyflow/react+system,
          // @babel/*, @dagrejs/* and d3-* all land in ONE content-hashed chunk
          // TOGETHER WITH the app source that imports them — measured at 1142 KB
          // raw / 317 KB gz of vendor inside a 1.68 MB chunk misleadingly named
          // `style`. Releases ship as `npm version patch && git push
          // --follow-tags` (one tag, one deploy), so ANY app edit rehashes that
          // chunk and every returning user re-downloads byte-identical vendor
          // code they already have. Splitting it out lets those chunks survive
          // a release: the app chunk is what rehashes, the vendor ones do not.
          //
          // Buckets are by package prefix and deliberately incomplete — a
          // transitive dep nobody listed simply stays in the app chunk, i.e.
          // exactly today's behaviour, so a missing name can't break a build.
          // Nothing here imports app source, so no chunk cycle is created and
          // module evaluation order is unchanged.
          if (/node_modules\/(@babel|@jridgewell)\//.test(id)) return 'vendor-babel';
          if (/node_modules\/(jsesc|globals|debug|ms|picocolors)\//.test(id)) return 'vendor-babel';
          // react-dom/server is reachable ONLY from the Node Designer
          // (nodeDesigner/bridge.tsx's builtinGlyphSvg serializes the built-in
          // glyph art with renderToStaticMarkup). Bucketing it with the client
          // renderer would put ~70 KB raw / 22 KB gz of a SECOND React renderer
          // on the main app's boot wave, since the app loads vendor-react for
          // react-dom/client — measured, the designer chunk shrank by exactly
          // that much when it moved. Left unassigned it stays where Rollup puts
          // it: the designer chunk, i.e. only on the page that calls it.
          if (id.includes('node_modules/react-dom/') && id.includes('server')) return;
          if (/node_modules\/(react|react-dom|scheduler|use-sync-external-store)\//.test(id)) return 'vendor-react';
          if (id.includes('node_modules/@xyflow/') || id.includes('node_modules/d3-')) return 'vendor-xyflow';
          if (id.includes('node_modules/@dagrejs/')) return 'vendor-dagre';
          // The Claude route's SDK — reached only through import() from the
          // generator (llm/registry.ts), so it loads on that route's first use.
          // Only on builds that offer the route: elsewhere registry.ts's build
          // constant drops the import, and naming the chunk would emit it empty.
          if ((FS_DESKTOP || LLM_CLOUD_IN_CSP) && id.includes('node_modules/@anthropic-ai/')) return 'vendor-anthropic';
        },
      },
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // Every file in a worker SHARES its module registry and globals, so the heavy
    // engine graph is imported once per worker instead of once per file. A test must
    // leave the worker as it found it: docs/dev/testing.md; enforced by
    // stubGlobalRestore.test.ts and historyIdleReset.test.ts.
    isolate: false,
    // vitest's 5 s default is a CPU-load lottery here: a dozen sweeps and fuzz
    // suites take 0.5–1 s alone but crossed 5 s while every worker was busy
    // (intPromotion, splatOutput, nodeSpans, gltfReaderFuzz, gltfReader —
    // each passing alone and on the next full run, 2026-11-09). A real hang
    // still fails, just later.
    testTimeout: 30_000,
  },
});
