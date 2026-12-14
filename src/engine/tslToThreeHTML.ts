/**
 * Builds the copy-ready `index.html` the code panel's **Three.js** tab shows: a
 * minimal plain-Three.js page that loads the exported shader module from the
 * SAME directory and puts it on a mesh.
 *
 * It is the A-Frame tab's sibling and shares its rules — the shader is a
 * sibling source file, every uniform is read off the module's own `schema`
 * block, and the page carries no comments — and since loader 0.8 it shares its
 * wiring too: the page hands the module to the loader's plain-three core
 * (`FastShaders.use` / `load` / `apply`, the same call sequence README's
 * plain-three section documents), which does for a mesh what the A-Frame
 * component does for an entity.
 *
 * That is the whole reason this page no longer wires anything by hand. Its
 * first version did, and got most of it subtly wrong, each in a way a
 * standalone page gives no error for: it passed plain VALUES as `params`, so a
 * colour arrived as a string and nothing could change live; it imported the
 * module statically before any `globalThis.THREE` existed, so a texture shader
 * (Image, Data, Colormap) threw at import; it welded with
 * `BufferGeometryUtils.mergeVertices`, which does not weld a BoxGeometry (its
 * corner copies differ in normal and UV), so a displaced box still split into
 * six faces; it built a MeshStandardNodeMaterial with no emissive→colour
 * fallback; and it assigned `barycentric` as a stray material property. The
 * loader answers every one of those from the one implementation the preview,
 * the XR popup, podest and the A-Frame tab already run — uniform nodes from
 * `schema`, `use()` installing the global before `load()`, the POSITION weld on
 * a displaced three primitive (honouring `mergeVertices: false`), the
 * barycentric corners, the emissive fallback, `parts` with the single-mesh
 * first-part fallback, and the material settings, `side` included (a driving
 * Raymarch Output's module carries `side: 2`, CodeEditor's
 * marchMaterialSettings rule, so the march window is double-sided without a
 * line of its own here).
 *
 * What the page still owns is what the loader cannot know: the tessellation a
 * displacing shader needs, the camera inside a march window, and the `values`
 * — the schema's defaults, restated as a literal so the reader can see and
 * change every property the shader has. It registers no glTF plugin and no
 * mesh decoders: the page never loads a model (a model geometry falls back to
 * the sphere), so there is nothing for either to see.
 *
 * The ONE exception is a Gaussian-splat shader (the module returns loader
 * 0.8's `splat` key, a driving Splat Output). On a mesh it shades NOTHING: the
 * loader finds no GaussianSplat, warns once and leaves the default material,
 * so the page used to show a plain grey sphere — reported 2026-12-09, from a
 * user who copied this tab for a splat shader. Such a page loads the splat
 * runtime (`fs-splat-0.1.js`) and the splat file from `models/<name>`, where
 * the `.zip` export puts it (exportBundle's `meshPairingSnippet`), scales it to
 * the 1.6-unit frame the shader was previewed in (`FastShadersSplat.normalize`,
 * what `splat-model`'s `size: 1.6` does) and applies the module to the
 * GaussianSplat. The runtime is an IIFE that reads `globalThis.THREE` the
 * moment it runs, so it is added from the module script AFTER
 * `FastShaders.use(THREE)` has set that global, never as a `<script>` in the
 * head. With no splat loaded in the editor the page names `scene.splat`.
 *
 * The loader comes from the same CDN path the A-Frame tab and every export
 * header name (`CDN_BASE`/`LOADER_FILE`), so a copied page shares their
 * push-and-purge caveat. Three r184 comes from jsdelivr, pinned to the version
 * this app is built against: the module is authored against that TSL surface,
 * and a floating `@latest` would let a future rename break a page the user has
 * already saved.
 */
import { escapeHtml, isModelGeometry, type GeometryType } from './tslToPreviewHTML.ts';
import { hasDisplacement, parseShaderModuleSchema, safeShaderFile, type EmbedUniform } from './tslToAFrameHTML.ts';
import { THREE_REVISION } from './threeRevision.ts';
import { CDN_BASE, LOADER_FILE, SPLAT_RUNTIME_FILE, isSplatShaderCode } from './tslToShaderModule.ts';
import { isSplatKind, type SplatKind } from '@/utils/splatSniff';

/**
 * The three version the page loads. Pinned deliberately — see the header.
 * Derived from `THREE_REVISION` (engine/threeRevision.ts), so it moves with the
 * revision every module declares; `threeEmbed.test.ts` and `threeRevision.test.ts`
 * fail when it diverges from `package.json`'s `three`, because a page built
 * against a different TSL surface than the module was emitted for fails at
 * import time with a name error and no hint as to why.
 */
export const THREE_VERSION = `0.${THREE_REVISION}.0`;

const CDN = `https://cdn.jsdelivr.net/npm/three@${THREE_VERSION}/build`;

export interface ThreeEmbedOptions {
  /** File name of the exported module, expected beside this page. */
  shaderFile: string;
  /** Document title; falls back to the file name. */
  title?: string;
  /** The preview's current primitive, so the page shows what the editor shows. */
  geometry?: GeometryType;
  /** Radius of the Raymarch Output's window sphere, when one drives. */
  marchWindow?: number;
  /** The Gaussian splat shown in the editor, for a splat shader's page: it is
   *  loaded from `models/<name>`, as the `.zip` export ships it. */
  splatFile?: { name: string; kind: string } | null;
}

/** The splat file a splat shader's page loads: the shown one, its name put
 *  through the same whitelist as the `.js` name (a restored session record is
 *  someone's data), else the README's `scene.splat`. */
function splatPageFile(file: ThreeEmbedOptions['splatFile']): { path: string; kind: SplatKind } {
  if (file && isSplatKind(file.kind)) {
    const cleaned = String(file.name ?? '').replace(/[^A-Za-z0-9._-]/g, '');
    const name = cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned : `scene.${file.kind}`;
    return { path: `./models/${name}`, kind: file.kind };
  }
  return { path: './scene.splat', kind: 'splat' };
}

/**
 * The geometry line, and the segment counts that make displacement visible.
 *
 * A `PlaneGeometry` or `BoxGeometry` at its default single segment per axis has
 * no interior vertices at all, so a `positionNode` moves nothing and the relief
 * the editor shows is ABSENT rather than coarse. 64 matches what the app's own
 * preview passes.
 */
function geometryExpr(geometry: GeometryType | undefined, displaced: boolean, marchWindow?: number): string {
  const seg = displaced ? 64 : 0;
  switch (geometry) {
    case 'cube':
      return seg ? `new THREE.BoxGeometry(1, 1, 1, ${seg}, ${seg}, ${seg})` : 'new THREE.BoxGeometry(1, 1, 1)';
    case 'plane':
      return seg ? `new THREE.PlaneGeometry(1.6, 1.6, ${seg}, ${seg})` : 'new THREE.PlaneGeometry(1.6, 1.6)';
    case 'teapot':
      // The editor tessellates the teapot from Bezier patches at runtime; a
      // standalone page has no such generator, so it shows the sphere the rest
      // of the defaults assume rather than pretending otherwise.
      return `new THREE.SphereGeometry(0.8, ${seg ? 128 : 64}, ${seg ? 64 : 32})`;
    case 'marchSphere': {
      // The march window: a ray-marched shader renders THROUGH this sphere, so
      // its radius is the Raymarch Output's Window and the camera may be inside
      // it — which is why the module itself is double-sided (`side: 2`, which
      // the loader puts on the material).
      const r = Number.isFinite(marchWindow) && (marchWindow as number) > 0 ? marchWindow : 1;
      return `new THREE.SphereGeometry(${r}, 64, 32)`;
    }
    default:
      return `new THREE.SphereGeometry(0.8, ${seg ? 128 : 64}, ${seg ? 64 : 32})`;
  }
}

/**
 * The uniform defaults, as a JS object literal.
 *
 * `EmbedUniform.defaultValue` is normalized for direct interpolation into an
 * A-Frame ATTRIBUTE, where everything is an unquoted string — so a colour
 * arrives as a bare `#1b2a4a`, which in JS is a comment, and the object would
 * silently lose that key and every one after it on the same line. Numbers pass
 * through bare; anything else is quoted, and the quote character is escaped
 * because a `schema` default reaches here from the user's own property names
 * and values.
 */
function jsLiteral(u: EmbedUniform): string {
  if (u.type === 'number' && Number.isFinite(Number(u.defaultValue))) return u.defaultValue;
  return `'${u.defaultValue.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

function uniformLines(uniforms: EmbedUniform[]): string[] {
  if (uniforms.length === 0) return ['const params = {};'];
  const out = ['const params = {'];
  uniforms.forEach((u, i) => {
    const last = i === uniforms.length - 1;
    out.push(`  ${u.name}: ${jsLiteral(u)}${last ? '' : ','}`);
  });
  out.push('};');
  return out;
}

/**
 * The page.
 *
 * Deliberately plain: the loader's classic script, one module script, no
 * build step, no framework, no orbit-controls import (a `pointermove` drag is
 * six lines). What it demonstrates is the part a reader cannot guess — how the
 * exported module becomes a material — and that part is three calls.
 *
 * The loader's `<script>` sits after the import map (an import map must
 * precede every module script) and before the page's module, which a module
 * script runs after anyway: `FastShaders` exists by the time the page asks.
 */
export function buildThreeEmbedHTML(moduleSource: string, options: ThreeEmbedOptions): string {
  const uniforms = parseShaderModuleSchema(moduleSource);
  const file = safeShaderFile(options.shaderFile);
  const title = escapeHtml(options.title?.trim() || file);
  const geometry = isModelGeometry(options.geometry ?? 'sphere') ? 'sphere' : options.geometry;
  const displaced = hasDisplacement(moduleSource);
  const splat = isSplatShaderCode(moduleSource) ? splatPageFile(options.splatFile) : null;
  const march = !splat && geometry === 'marchSphere';

  const L: string[] = [];
  L.push('<!DOCTYPE html>');
  L.push('<html lang="en">');
  L.push('<head>');
  L.push('  <meta charset="utf-8">');
  L.push('  <meta name="viewport" content="width=device-width, initial-scale=1">');
  L.push(`  <title>${title}</title>`);
  L.push('  <style>');
  L.push('    body { margin: 0; overflow: hidden; background: #808080; }');
  L.push('  </style>');
  L.push('  <script type="importmap">');
  L.push('  {');
  L.push('    "imports": {');
  L.push(`      "three": "${CDN}/three.webgpu.min.js",`);
  L.push(`      "three/webgpu": "${CDN}/three.webgpu.min.js",`);
  L.push(`      "three/tsl": "${CDN}/three.tsl.min.js"`);
  L.push('    }');
  L.push('  }');
  L.push(`  <${''}/script>`);
  L.push(`  <script src="${CDN_BASE}/${LOADER_FILE}"><${''}/script>`);
  L.push('</head>');
  L.push('<body>');
  L.push('  <script type="module">');
  L.push("    import * as THREE from 'three/webgpu';");
  L.push('');
  L.push('    FastShaders.use(THREE);');
  if (splat) {
    L.push('    await new Promise((resolve, reject) => {');
    L.push("      const runtime = document.createElement('script');");
    L.push(`      runtime.src = '${CDN_BASE}/${SPLAT_RUNTIME_FILE}';`);
    L.push('      runtime.onload = resolve;');
    L.push('      runtime.onerror = reject;');
    L.push('      document.head.appendChild(runtime);');
    L.push('    });');
  }
  L.push(`    const shader = await FastShaders.load('./${file}');`);
  L.push('');
  L.push(...uniformLines(uniforms).map((l) => `    ${l}`));
  L.push('');
  L.push('    const renderer = new THREE.WebGPURenderer({ antialias: true });');
  L.push('    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));');
  L.push('    renderer.setSize(innerWidth, innerHeight);');
  L.push('    document.body.appendChild(renderer.domElement);');
  L.push('    await renderer.init();');
  L.push('');
  L.push('    const scene = new THREE.Scene();');
  L.push('    const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 100);');
  L.push(`    camera.position.set(0, 0, ${march ? '0.001' : '3'});`);
  L.push('');
  L.push('    scene.add(new THREE.AmbientLight(0xffffff, 0.6));');
  L.push('    const key = new THREE.DirectionalLight(0xffffff, 2);');
  L.push('    key.position.set(2, 3, 2);');
  L.push('    scene.add(key);');
  L.push('');
  if (splat) {
    L.push(`    const bytes = await (await fetch('${splat.path}')).arrayBuffer();`);
    L.push(`    const { geometry } = await FastShadersSplat.parseBytes('${splat.kind}', bytes);`);
    L.push('    FastShadersSplat.normalize(geometry, 1.6);');
    L.push('    const mesh = new FastShadersSplat.GaussianSplat(geometry);');
  } else {
    L.push(`    const geometry = ${geometryExpr(geometry, displaced, options.marchWindow)};`);
    L.push('    const mesh = new THREE.Mesh(geometry);');
  }
  L.push('    scene.add(mesh);');
  L.push('    const binding = FastShaders.apply(mesh, shader, { values: params });');
  L.push('');
  L.push('    let down = false, px = 0, py = 0;');
  L.push('    addEventListener(\'pointerdown\', (e) => { down = true; px = e.clientX; py = e.clientY; });');
  L.push('    addEventListener(\'pointerup\', () => { down = false; });');
  L.push('    addEventListener(\'pointermove\', (e) => {');
  L.push('      if (!down) return;');
  L.push('      mesh.rotation.y += (e.clientX - px) * 0.01;');
  L.push('      mesh.rotation.x += (e.clientY - py) * 0.01;');
  L.push('      px = e.clientX; py = e.clientY;');
  L.push('    });');
  L.push('');
  L.push('    addEventListener(\'resize\', () => {');
  L.push('      camera.aspect = innerWidth / innerHeight;');
  L.push('      camera.updateProjectionMatrix();');
  L.push('      renderer.setSize(innerWidth, innerHeight);');
  L.push('    });');
  L.push('');
  L.push('    renderer.setAnimationLoop(() => renderer.render(scene, camera));');
  L.push(`  <${''}/script>`);
  L.push('</body>');
  L.push('</html>');
  return L.join('\n') + '\n';
}
