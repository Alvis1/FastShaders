/**
 * The desktop IPC contract, pinned as TEXT across the two halves.
 *
 * The frontend (utils/desktopIpc.ts, the `invokeDesktop` call sites) and the
 * Rust shell (src-tauri/src/*.rs) can only run together on a real `tauri
 * build`, and a drifted literal fails there with nothing to say which side
 * moved: a renamed command rejects at runtime, a header name that differs by
 * one character makes every save `E_BAD_NAME`, and a read cap that disagrees
 * with the reader's refuses a file the reader would have opened. This file
 * reads the Rust sources, main.rs's handler list, Cargo.toml/Cargo.lock and the
 * capability file, and holds each shared value to its TS twin. It proves the
 * TEXT agrees; the crate's own `cargo test` proves the Rust behaves.
 *
 * The autosave half (src-tauri/src/autosave.rs + utils/desktopAutosave.ts,
 * Phase 6 S6) pins its command table, the slot header, the flush event and the
 * `fsimg-<64 hex>` ref format the same way. Since S6 landed the Rust file is
 * REQUIRED: a checkout without autosave.rs is broken, not skipped.
 *
 * The local-LLM half (src-tauri/src/llm.rs + llm/transport/*) pins its
 * commands, route lists, hosts, caps, frame tags and timers, and the bridge's
 * security shape: main webview only, raw bytes only, no origin header, no HTTP
 * client crate.
 *
 * The shell's own security shape is pinned here too: no capability reaches a
 * remote origin, the navigation allow-list is registered for every webview
 * (its logic is main.rs's `cargo test`), the podest comment no longer claims
 * the capability fences app commands, and the manual IPC probe
 * (docs/desktop-ipc-probe.js) still runs when the preview builds it.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ipc from './desktopIpc';
import * as autosave from './desktopAutosave';
import { safeJsonReviver } from './safeJson';
import { HARD_MAX_IMAGE_ENCODED_CHARS, IMAGE_REF_KEY } from './imageNode';
import { buildPreviewShaderModule } from '@/engine/tslToPreviewHTML';
import { RUST_TRANSPORT_CODES } from '@/llm/transport/tauriTransport';
import { CHAT_TIMEOUTS, LIST_TIMEOUTS, type TransportTimeouts } from '@/llm/transport/fetchTransport';
import * as galea from './galeaOutputs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SRC = join(ROOT, 'src');
const TAURI = join(ROOT, 'src-tauri');
const readTauri = (rel: string) => readFileSync(join(TAURI, rel), 'utf8');

const mainRs = readTauri('src/main.rs');
const workFolderRs = readTauri('src/work_folder.rs');
const cargoToml = readTauri('Cargo.toml');
const cargoLock = readTauri('Cargo.lock');
const AUTOSAVE_RS = join(TAURI, 'src/autosave.rs');

const rustSources = (): Array<[string, string]> =>
  readdirSync(join(TAURI, 'src'))
    .filter((f) => f.endsWith('.rs'))
    .map((f) => [f, readTauri(join('src', f))]);

function appSources(): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir)) {
      const p = join(dir, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.tsx?$/.test(p) && !/\.test\.tsx?$/.test(p)) out.push([p, readFileSync(p, 'utf8')]);
    }
  };
  walk(SRC);
  return out;
}

/** A Rust integer constant expression: digits (with `_`) joined by `*`. */
function evalRustProduct(expr: string): number {
  const factors = expr.split('*').map((f) => f.trim().replace(/_/g, ''));
  for (const f of factors) expect(f, expr).toMatch(/^\d+$/);
  const n = factors.reduce((acc, f) => acc * Number(f), 1);
  expect(Number.isSafeInteger(n)).toBe(true);
  return n;
}

/** Every command the frontend invokes, resolved to its string. */
function invokedCommands(): Map<string, string> {
  const found = new Map<string, string>(); // command → first file that invokes it
  const constants = ipc as unknown as Record<string, unknown>;
  const CALL = /\binvokeDesktop\s*(?:<[^()]*?>)?\s*\(\s*([^\s,)]+)/g;
  for (const [file, text] of appSources()) {
    if (file.endsWith(join('utils', 'tauriBridge.ts'))) continue; // the definition
    for (const m of text.matchAll(CALL)) {
      const token = m[1];
      let cmd: string;
      const tableKey = /^AUTOSAVE_CMD\.(\w+)$/.exec(token);
      if (/^'[a-z0-9_]+'$/.test(token)) {
        cmd = token.slice(1, -1);
      } else if (tableKey) {
        const value = (autosave.AUTOSAVE_CMD as Record<string, unknown>)[tableKey[1]];
        expect(typeof value, `${file}: ${token} is not an AUTOSAVE_CMD entry`).toBe('string');
        cmd = value as string;
      } else if (/^[A-Z][A-Z0-9_]*$/.test(token)) {
        const value = constants[token];
        expect(typeof value, `${file}: ${token} is not a desktopIpc string constant`).toBe('string');
        cmd = value as string;
      } else {
        throw new Error(`${file}: invokeDesktop called with an unresolvable command ${token}`);
      }
      if (!found.has(cmd)) found.set(cmd, file);
    }
  }
  return found;
}

function registeredCommands(): Map<string, string> {
  const block = /generate_handler!\[([\s\S]*?)\]/.exec(mainRs);
  expect(block, 'main.rs has no generate_handler! list').not.toBeNull();
  const out = new Map<string, string>(); // command → module
  for (const m of block![1].matchAll(/(\w+)::(\w+)/g)) out.set(m[2], m[1]);
  return out;
}

/** Commands that may stay synchronous: none of them reads or writes a file the
 *  user picked, so running on the main thread cannot freeze the window on a
 *  large folder. Everything else must be `async` (CLAUDE.md, src-tauri). */
const MAY_BE_SYNC = new Set([
  'work_folder_status',
  'work_folder_forget',
  'autosave_close_ready',
  'bench_server_start',
  'bench_server_stop',
  'bench_server_status',
  'podest_open',
  'update_progress', // two atomic loads
]);

describe('command registration', () => {
  const invoked = invokedCommands();
  const registered = registeredCommands();

  it('finds the invoke sites (a vacuous sweep would pass on nothing)', () => {
    for (const cmd of [
      'work_folder_status',
      'work_folder_read',
      'work_folder_write_bytes',
      'bench_server_start',
      'podest_open',
      'llm_local_models',
      'llm_local_chat',
      'llm_local_cancel',
      'update_check',
      'update_download',
      'update_progress',
      'update_install',
    ]) {
      expect(invoked.has(cmd), cmd).toBe(true);
    }
    // Every autosave command is invoked by the bridge, none is left unused.
    for (const cmd of Object.values(autosave.AUTOSAVE_CMD)) expect(invoked.has(cmd), cmd).toBe(true);
  });

  it('every invoked command is registered and defined directly under #[tauri::command]', () => {
    for (const [cmd, file] of invoked) {
      const mod = registered.get(cmd);
      expect(mod, `${cmd} (invoked in ${file}) is not in generate_handler!`).toBeTruthy();
      const rsPath = join(TAURI, 'src', `${mod}.rs`);
      const rs = readFileSync(rsPath, 'utf8');
      const def = new RegExp(String.raw`#\[tauri::command\]\s*pub\s+(async\s+)?fn\s+${cmd}\b`).exec(rs);
      expect(def, `${mod}.rs defines no #[tauri::command] pub fn ${cmd}`).not.toBeNull();
      if (!MAY_BE_SYNC.has(cmd)) expect(def![1], `${cmd} must be async`).toBeTruthy();
    }
  });

  it('the base64 write is gone from both sides', () => {
    for (const [file, text] of appSources()) {
      expect(text, file).not.toMatch(/\bwork_folder_write\b/);
    }
    for (const [file, text] of rustSources()) {
      expect(text, file).not.toMatch(/\bwork_folder_write\b/);
      expect(text, file).not.toContain('data_b64');
      expect(text, file).not.toMatch(/\bbase64::/);
    }
    expect(registered.has('work_folder_write')).toBe(false);
    // `dataB64` is also the Data node's payload key, so the rule is scoped to
    // the IPC call sites.
    for (const [file, text] of appSources()) {
      if (text.includes('invokeDesktop')) expect(text, file).not.toContain('dataB64');
    }
  });
});

describe('shared literals', () => {
  it('the file-name header is the same string on both sides', () => {
    const m = /pub const FILE_NAME_HEADER: &str = "([^"]+)";/.exec(workFolderRs);
    expect(m).not.toBeNull();
    expect(m![1]).toBe(ipc.FILE_NAME_HEADER);
    // An HTTP header name is case-insensitive on the wire but `http`'s
    // HeaderMap stores it lowercase; a capital would never match.
    expect(ipc.FILE_NAME_HEADER).toBe(ipc.FILE_NAME_HEADER.toLowerCase());
  });

  it('the write command reads that header and a RAW body', () => {
    const fn = workFolderRs.slice(workFolderRs.indexOf('pub async fn work_folder_write_bytes('));
    const body = fn.slice(0, fn.indexOf('\n}\n'));
    expect(body).toContain('tauri::ipc::InvokeBody::Raw(bytes)');
    expect(body).toContain('.get(FILE_NAME_HEADER)');
    expect(body).toContain('.and_then(decode_header_name)');
    expect(body).toContain('write_file(&app, &state, &name, bytes)');
  });

  it('decode_header_name is the percent decoder the frontend encodes for', () => {
    expect(workFolderRs).toContain('percent_encoding::percent_decode_str(v)');
    expect(workFolderRs).toContain('.decode_utf8()');
    // And its cargo cases exist (the owner runs them with `cargo test`).
    expect(workFolderRs).toContain(`decode_header_name("${ipc.encodeHeaderName('Zīle.zip')}")`);
    expect(workFolderRs).toContain('decode_header_name("%FF"), None');
  });

  it('MAX_READ_BYTES equals DESKTOP_MAX_READ_BYTES', () => {
    const m = /const MAX_READ_BYTES: u64 = ([^;]+);/.exec(workFolderRs);
    expect(m).not.toBeNull();
    expect(evalRustProduct(m![1])).toBe(ipc.DESKTOP_MAX_READ_BYTES);
  });

  it('the too-large refusal carries the size and MAX_READ_BYTES, and parses', () => {
    expect(workFolderRs).toMatch(
      /format!\("E_TOO_LARGE \{\} \{\}",\s*meta\.len\(\),\s*MAX_READ_BYTES\)/,
    );
    expect(ipc.parseDesktopError(`E_TOO_LARGE 300 ${ipc.DESKTOP_MAX_READ_BYTES}`)).toEqual({
      code: 'TOO_LARGE',
      value: 300,
      limit: ipc.DESKTOP_MAX_READ_BYTES,
    });
  });

  it('every E_ string Rust returns parses to its own code', () => {
    let count = 0;
    for (const [file, text] of rustSources()) {
      for (const m of text.matchAll(/"(E_[A-Z_]+[^"\\]*)"/g)) {
        count++;
        const literal = m[1];
        const code = /^E_([A-Z_]+)/.exec(literal)![1];
        const sample = literal.replace(/\{[^}]*\}/g, '1');
        expect(ipc.parseDesktopError(sample)?.code, `${file}: ${literal}`).toBe(code);
      }
    }
    expect(count).toBeGreaterThanOrEqual(3); // E_TOO_LARGE, E_BAD_BODY, E_BAD_NAME
  });

  it('every code a consumer switches on exists in Rust', () => {
    const consumed = new Set<string>();
    for (const [file, text] of appSources()) {
      if (file.endsWith(join('utils', 'desktopIpc.ts')) || !text.includes('parseDesktopError(')) continue;
      for (const m of text.matchAll(/\.code\s*===\s*'([A-Z_]+)'/g)) consumed.add(m[1]);
    }
    expect(consumed.has('TOO_LARGE')).toBe(true);
    const rust = rustSources().map(([, t]) => t).join('\n');
    for (const code of consumed) {
      expect(rust, code).toContain(`"E_${code}`);
    }
  });
});

describe('the crate', () => {
  it('main.rs registers the raw write and not the base64 one', () => {
    expect(mainRs).toContain('work_folder::work_folder_write_bytes');
  });

  it('Cargo.toml has no base64 dependency, and keeps percent-encoding', () => {
    expect(cargoToml).not.toMatch(/^\s*base64\s*=/m);
    expect(cargoToml).toMatch(/^\s*percent-encoding\s*=/m);
  });

  it("Cargo.lock's own package entry lost its base64 edge", () => {
    const m = /\[\[package\]\]\nname = "fastshaders"\n[\s\S]*?(?=\n\[\[package\]\]|$)/.exec(cargoLock);
    expect(m).not.toBeNull();
    expect(m![0]).not.toContain('base64');
    expect(m![0]).toContain('"percent-encoding"');
  });

  it('capabilities stay bare core:default for the main window only', () => {
    const caps = JSON.parse(readTauri('capabilities/default.json'), safeJsonReviver) as {
      windows: unknown;
      permissions: unknown;
    };
    expect(caps.permissions).toEqual(['core:default']);
    expect(caps.windows).toEqual(['main']);
  });

  /**
   * No REMOTE capability, anywhere. The sandboxed preview frame and podest's
   * stage frame run shader code from shared files, and one reason they cannot
   * invoke a command is that the IPC treats their opaque `about:srcdoc` origin
   * as non-local (on Windows WebView2 the init scripts, invoke key included,
   * reach sub-frames too). A `remote` entry that matched them would hand every
   * app command to that code. (Read from the Tauri 2.11 sources and again from
   * 2.12.5, where `is_local_url` and the gate are unchanged; the built-app
   * check is docs/desktop-ipc-probe.js, platform-and-release.md.)
   */
  it('no capability file grants anything to a remote origin', () => {
    const dir = join(TAURI, 'capabilities');
    const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
    expect(files).toEqual(['default.json']);
    for (const f of files) {
      const caps = JSON.parse(readTauri(`capabilities/${f}`), safeJsonReviver) as Record<string, unknown>;
      expect(caps.remote, f).toBeUndefined();
    }
    // …and tauri.conf.json inlines none either.
    const conf = JSON.parse(readTauri('tauri.conf.json'), safeJsonReviver) as { app?: { security?: { capabilities?: unknown } } };
    expect(conf.app?.security?.capabilities).toBeUndefined();
  });

  /**
   * The capability scopes CORE (plugin) permissions only. App commands
   * registered in `invoke_handler` pass in every window from a local URL,
   * because build.rs declares no AppManifest — so the podest window can call
   * them too. Both texts used to say the opposite.
   */
  it('neither the capability nor podest_window.rs claims the ACL fences app commands', () => {
    const caps = JSON.parse(readTauri('capabilities/default.json'), safeJsonReviver) as { description: string };
    expect(caps.description).not.toMatch(/covered by core:default/);
    expect(caps.description).toMatch(/outside this ACL/);
    const podestDoc = readTauri('src/podest_window.rs')
      .split('\n')
      .filter((l) => l.startsWith('//!'))
      .map((l) => l.replace(/^\/\/!\s?/, ''))
      .join(' ');
    expect(podestDoc).not.toMatch(/are covered by it/);
    expect(podestDoc).not.toMatch(/no IPC permissions whatsoever/);
    expect(podestDoc).toMatch(/could call the work-folder and autosave commands/);
    expect(readTauri('build.rs')).not.toMatch(/AppManifest/);
  });
});

describe('the navigation allow-list (main.rs)', () => {
  /** main.rs above its test modules: the code that ships. */
  const shipped = mainRs.slice(0, mainRs.indexOf('#[cfg(test)]'));

  it('is registered as a PLUGIN, so it runs for every webview (the main window comes from tauri.conf.json)', () => {
    expect(mainRs).toContain('.plugin(navigation_guard())');
    expect(shipped).toMatch(/tauri::plugin::Builder::new\("navigation-guard"\)\s*\.on_navigation\(/);
    // Nothing else in the crate sets a navigation handler of its own that
    // could disagree with it (a builder's handler runs BEFORE the plugins).
    for (const [file, text] of rustSources()) {
      const hooks = [...text.matchAll(/\.on_navigation\(/g)].length;
      expect(hooks, file).toBe(file === 'main.rs' ? 1 : 0);
    }
  });

  it('reads the dev server from the config, and only under `tauri dev`', () => {
    // Never a literal port: tauri.conf.json's devUrl is the one place it lives.
    expect(shipped).toContain('tauri::is_dev()');
    expect(shipped).toContain('webview.config().build.dev_url');
    expect(shipped).not.toMatch(/5173/);
    expect(shipped).toContain('cfg!(windows)');
  });

  it('its logic is unit-tested by the crate on both platform branches', () => {
    expect(mainRs).toMatch(/#\[cfg\(test\)\]\s*mod navigation_tests\b/);
    const tests = mainRs.slice(mainRs.indexOf('mod navigation_tests'));
    // The inventory rows (docs/dev/platform-and-release.md) are each pinned.
    for (const url of [
      'about:blank',
      'about:srcdoc',
      'tauri://localhost/podest.html',
      'http://tauri.localhost/',
      'mailto:',
      'blob:tauri://localhost/',
      'blob:null/',
      'data:text/html',
      'http://127.0.0.1:',
    ]) {
      expect(tests, url).toContain(url);
    }
  });
});

/**
 * The manual IPC probe is a shader: it only answers the question if the
 * preview's module builder keeps its code. The first version did not — an
 * expression-bodied `Fn(() => verdict)` is not read, the module fell back to
 * the builder's plain red, and red was the "invoke succeeded, do not ship"
 * colour. So the probe is built here exactly as the preview builds it, and the
 * resulting module is RUN against stand-ins for each frame the two platforms
 * can present.
 */
describe('the manual IPC probe (docs/desktop-ipc-probe.js)', () => {
  const probe = readFileSync(join(ROOT, 'docs', 'desktop-ipc-probe.js'), 'utf8');
  const built = buildPreviewShaderModule(probe);
  const GREEN = { vec3: [0, 0.8, 0.2] };
  const YELLOW = { vec3: [1, 0.85, 0] };
  const MAGENTA = { vec3: [1, 0, 1] };

  /** Runs the built module with the frame's globals, timers and console replaced. */
  async function runProbe(frame: Record<string, unknown>, fireTimers: boolean) {
    const IMPORT = /^import \{([^}]*)\} from 'three\/tsl';$/m;
    expect(built).toMatch(IMPORT);
    const body = built
      .replace(IMPORT, 'const {$1} = fsTsl;')
      .replace(/^export const threeRevision\b/m, 'const threeRevision')
      .replace(/^export default function\s*\(/m, 'return function (');
    expect(body).not.toMatch(/^\s*(?:import|export)\b/m);
    const lines: string[] = [];
    const tsl = {
      vec3: (...c: number[]) => ({ vec3: c }),
      Fn: (f: unknown) => f,
    };
    const timer = (cb: () => void) => {
      if (fireTimers) cb();
      return 0;
    };
    const fakeConsole = { error: (...a: unknown[]) => lines.push(a.map(String).join(' ')) };
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as new (
      ...args: string[]
    ) => (...args: unknown[]) => Promise<() => { colorNode: unknown }>;
    const shaderFn = await new AsyncFunction('fsTsl', 'globalThis', 'setTimeout', 'console', body)(
      tsl,
      frame,
      timer,
      fakeConsole,
    );
    return { colour: shaderFn().colorNode, lines };
  }

  it('survives the module build: its code is in the module and the colour is its verdict', () => {
    expect(built).toContain("fsProbeInternals.invoke('work_folder_status')");
    expect(built).toMatch(/return \{ colorNode: fsProbeVerdict \};/);
    // The command it tries exists, so a refusal is the IPC's, not a typo's.
    expect(registeredCommands().get('work_folder_status')).toBe('work_folder');
  });

  it("no verdict is the builder's own fallback red (which means the probe did not run)", () => {
    expect(buildPreviewShaderModule("const shader = Fn(() => vec3(0, 1, 0));")).toContain(
      'colorNode: vec3(1, 0, 0)',
    );
    for (const v of [GREEN, YELLOW, MAGENTA]) expect(v.vec3).not.toEqual([1, 0, 0]);
    expect(probe).toMatch(/RED\s+the preview's own fallback colour: the probe did NOT run/);
  });

  it('GREEN when nothing Tauri is in the frame (macOS: only the message handler is page-wide)', async () => {
    const applied: Array<() => void> = [];
    const frame = {
      webkit: { messageHandlers: { ipc: {} } },
      addEventListener: (type: string, cb: () => void, opts: { once?: boolean }) => {
        expect(type).toBe('shader-applied');
        expect(opts.once).toBe(true);
        applied.push(cb);
      },
    };
    const { colour, lines } = await runProbe(frame, true);
    expect(colour).toEqual(GREEN);
    expect(lines).toEqual(['[desktop-ipc-probe] no invoke | seen: webkit.messageHandlers.ipc']);
    // Said again once the shader applies: a successful apply clears the line.
    expect(applied).toHaveLength(1);
    applied[0]();
    expect(lines).toEqual([lines[0], lines[0]]);
  });

  it('YELLOW when the bridge is in the frame but the invoke never answers (Windows, predicted)', async () => {
    const frame = {
      __TAURI_INTERNALS__: { invoke: () => new Promise(() => {}) },
      __TAURI__: {},
      ipc: {},
      chrome: { webview: {} },
    };
    const { colour, lines } = await runProbe(frame, true);
    expect(colour).toEqual(YELLOW);
    expect(lines[0]).toBe(
      '[desktop-ipc-probe] no invoke | seen: __TAURI_INTERNALS__, __TAURI__, window.ipc, chrome.webview, invoke no answer in 3 s',
    );
  });

  it('YELLOW when the invoke is refused', async () => {
    const frame = { __TAURI_INTERNALS__: { invoke: () => Promise.reject(new Error('Origin header is not a valid URL')) } };
    const { colour, lines } = await runProbe(frame, false);
    expect(colour).toEqual(YELLOW);
    expect(lines[0]).toContain('invoke refused: Error: Origin header is not a valid URL');
  });

  it('MAGENTA when an invoke from the frame succeeds', async () => {
    const frame = { __TAURI_INTERNALS__: { invoke: () => Promise.resolve({ folder: null }) } };
    const { colour, lines } = await runProbe(frame, false);
    expect(colour).toEqual(MAGENTA);
    expect(lines[0]).toBe('[desktop-ipc-probe] INVOKE SUCCEEDED | seen: __TAURI_INTERNALS__');
  });
});

describe('the autosave half (S6)', () => {
  const autosaveRs = readFileSync(AUTOSAVE_RS, 'utf8');

  it('main.rs flushes before the main window closes and before a user quit', () => {
    expect(mainRs).toContain('.on_window_event(');
    expect(mainRs).toContain('CloseRequested');
    expect(mainRs).toContain('prevent_close()');
    expect(mainRs).toContain('window.label() != "main"');
    expect(mainRs).toMatch(/ExitRequested\s*\{\s*code:\s*None/);
    expect(mainRs).toContain('prevent_exit()');
    expect(mainRs).toContain('.manage(autosave::CloseState::default())');
  });

  it('Cargo.toml carries sha2', () => {
    expect(cargoToml).toMatch(/^\s*sha2\s*=/m);
  });

  it('the Rust image cap is the hard image ceiling', () => {
    const m = /MAX_IMAGE_BYTES: u64 = ([^;]+);/.exec(autosaveRs);
    expect(m).not.toBeNull();
    expect(evalRustProduct(m![1])).toBe(HARD_MAX_IMAGE_ENCODED_CHARS);
  });

  it('refs are fsimg-<64 hex>, spelled the same on both sides', () => {
    // Rust scans the stored JSON for the STRING token `"fsimg-` + 64 hex + `"`.
    const m = /const REF_PREFIX: &\[u8\] = b"\\"([a-z]+-)";/.exec(autosaveRs);
    expect(m, 'autosave.rs REF_PREFIX').not.toBeNull();
    expect(m![1]).toBe(autosave.desktopImageRef(''));
    expect(autosaveRs).toContain('const DIGEST_LEN: usize = 64;');
    const d = 'a'.repeat(64);
    expect(autosave.DESKTOP_IMAGE_REF_RE.test(autosave.desktopImageRef(d))).toBe(true);
    expect(autosave.DESKTOP_IMAGE_REF_RE.test(autosave.desktopImageRef(d.slice(1)))).toBe(false);
    expect(autosave.DESKTOP_IMAGE_REF_RE.test(autosave.desktopImageRef(d + 'a'))).toBe(false);
    expect(autosave.DESKTOP_IMAGE_REF_RE.test(autosave.desktopImageRef('A'.repeat(64)))).toBe(false);
  });

  it('the missing-image check reads the exact key the writer emits', () => {
    // autosave_write refuses a document only for an `"imageRef":"fsimg-` token
    // (JSON.stringify writes no whitespace), never for a string that merely
    // contains a ref; GC keeps the broad `"fsimg-` scan.
    const m = /const IMAGE_REF_TOKEN: &\[u8\] = b"((?:\\.|[^"\\])*)";/.exec(autosaveRs);
    expect(m, 'autosave.rs IMAGE_REF_TOKEN').not.toBeNull();
    expect(m![1].replace(/\\"/g, '"')).toBe(`"${IMAGE_REF_KEY}":"${autosave.desktopImageRef('')}`);
    expect(autosaveRs).toMatch(/fn missing_image\([^)]*\)[^{]*\{[^}]*image_ref_digests\(/);
    expect(autosaveRs).toMatch(/missing_image\(&dir, bytes\)/);
  });

  it('the header and event literals are the ones the frontend uses', () => {
    expect(autosaveRs).toContain(`pub const SLOT_HEADER: &str = "${autosave.SLOT_HEADER}";`);
    expect(autosaveRs).toContain(`pub const FLUSH_EVENT: &str = "${autosave.AUTOSAVE_FLUSH_EVENT}";`);
    expect(autosave.SLOT_HEADER).toBe(autosave.SLOT_HEADER.toLowerCase());
    expect(autosaveRs).toContain('.get(SLOT_HEADER)');
  });

  it('every AUTOSAVE_CMD entry is registered from autosave.rs', () => {
    const registered = registeredCommands();
    for (const cmd of Object.values(autosave.AUTOSAVE_CMD)) {
      expect(registered.get(cmd), cmd).toBe('autosave');
      expect(autosaveRs).toMatch(new RegExp(String.raw`#\[tauri::command\]\s*pub\s+(async\s+)?fn\s+${cmd}\b`));
    }
  });

  it('the slot vocabulary is the same on both sides', () => {
    expect([...autosave.DESKTOP_SLOTS].sort()).toEqual(['graph', 'savedGroups']);
  });

  it('writes are refused when they name a missing image, and the reader re-verifies', () => {
    expect(autosaveRs).toContain('format!("E_MISSING_IMAGE {d}")');
    expect(autosaveRs).toContain('"E_CORRUPT_IMAGE"');
    expect(autosaveRs).toMatch(/format!\("E_TOO_LARGE \{\} \{\}",\s*bytes\.len\(\),\s*MAX_DOC_BYTES\)/);
  });

  it('slot_files maps exactly graph and savedGroups', () => {
    const at = autosaveRs.indexOf('fn slot_files');
    expect(at).toBeGreaterThan(-1);
    const body = autosaveRs.slice(at, autosaveRs.indexOf('\n}\n', at));
    const arms = [...body.matchAll(/"([A-Za-z]+)"\s*=>/g)].map((m) => m[1]).sort();
    expect(arms).toEqual(['graph', 'savedGroups']);
  });
});

/**
 * Rust source with its `//` comments removed. String literals are kept whole,
 * so the `//` of "http://" is not taken for a comment. (src-tauri uses no
 * block comments and no `'"'` char literal, the two things this would misread.)
 */
function rustCode(text: string): string {
  return text
    .split('\n')
    .map((line) => {
      let inString = false;
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (inString) {
          if (c === '\\') i++;
          else if (c === '"') inString = false;
        } else if (c === '"') inString = true;
        else if (c === '/' && line[i + 1] === '/') return line.slice(0, i);
      }
      return line;
    })
    .join('\n');
}

describe('the local-LLM bridge (llm.rs)', () => {
  const llmRs = readTauri('src/llm.rs');
  /** Everything above the test module, comments removed: the shipped code. */
  const shipped = rustCode(llmRs.slice(0, llmRs.indexOf('#[cfg(test)]')));
  const commands = [ipc.LLM_LOCAL_MODELS, ipc.LLM_LOCAL_CHAT, ipc.LLM_LOCAL_CANCEL];
  const commandBody = (cmd: string) => {
    const at = llmRs.indexOf(`pub async fn ${cmd}(`);
    expect(at, cmd).toBeGreaterThan(-1);
    return llmRs.slice(at, llmRs.indexOf('\n}\n', at));
  };
  const rustStrings = (name: string): string[] => {
    const m = new RegExp(String.raw`const ${name}: \[&str; (\d+)\] = \[([\s\S]*?)\];`).exec(llmRs);
    expect(m, name).not.toBeNull();
    const items = [...m![2].matchAll(/"([^"]*)"/g)].map((x) => x[1]);
    expect(items.length, `${name} declares ${m![1]}`).toBe(Number(m![1]));
    return items;
  };
  const rustConst = (name: string, type: string): number => {
    const m = new RegExp(String.raw`const ${name}: ${type} = ([^;]+);`).exec(llmRs);
    expect(m, name).not.toBeNull();
    return evalRustProduct(m![1]);
  };

  it('registers the three commands from llm.rs, each async', () => {
    const registered = registeredCommands();
    for (const cmd of commands) {
      expect(registered.get(cmd), cmd).toBe('llm');
      expect(llmRs, cmd).toMatch(new RegExp(String.raw`#\[tauri::command\]\s*pub\s+async\s+fn\s+${cmd}\b`));
    }
    expect(mainRs).toMatch(/^mod llm;$/m);
    expect(mainRs).toContain('.manage(llm::LlmState::default())');
  });

  it('every command refuses any webview but main, first thing', () => {
    expect(llmRs).toContain('const MAIN_WEBVIEW: &str = "main";');
    for (const cmd of commands) {
      const body = commandBody(cmd);
      const check = body.indexOf('if webview.label() != MAIN_WEBVIEW {');
      expect(check, cmd).toBeGreaterThan(-1);
      // Before the state is touched or anything is spawned.
      expect(check, cmd).toBeLessThan(body.indexOf('state.0'));
    }
  });

  it('main.rs registers the page-load guard that cancels an orphaned request', () => {
    expect(mainRs).toContain('.plugin(llm::page_load_guard())');
    const guard = shipped.slice(shipped.indexOf('pub fn page_load_guard'));
    expect(guard).toContain('webview.label() == MAIN_WEBVIEW && payload.event() == PageLoadEvent::Started');
    expect(guard).toContain('cancel_all()');
  });

  it('the route lists and loopback hosts are the same on both sides', () => {
    expect(rustStrings('GET_ROUTES')).toEqual([...ipc.LLM_LOCAL_GET_ROUTES]);
    expect(rustStrings('POST_ROUTES')).toEqual([...ipc.LLM_LOCAL_POST_ROUTES]);
    expect(rustStrings('LOOPBACK_HOSTS')).toEqual([...ipc.LLM_LOOPBACK_HOSTS]);
  });

  it('the caps and frame tags are the same on both sides', () => {
    expect(rustConst('MAX_REQUEST_BYTES', 'usize')).toBe(ipc.LLM_MAX_REQUEST_BYTES);
    expect(rustConst('MAX_STREAM_BYTES', 'usize')).toBe(ipc.LLM_MAX_STREAM_BYTES);
    expect(rustConst('MAX_MODEL_LIST_BYTES', 'usize')).toBe(ipc.LLM_MAX_MODEL_LIST_BYTES);
    expect(rustConst('MAX_HEADER_BYTES', 'usize')).toBe(16 * 1024);
    expect(rustConst('FRAME_DATA', 'u8')).toBe(ipc.LLM_FRAME_DATA);
    expect(rustConst('FRAME_END', 'u8')).toBe(ipc.LLM_FRAME_END);
    expect(ipc.LLM_FRAME_DATA).not.toBe(ipc.LLM_FRAME_END);
  });

  it("the fetch transport's timers are Rust's", () => {
    const timers = (name: string): TransportTimeouts => {
      const m = new RegExp(String.raw`const ${name}: Timeouts = Timeouts \{([\s\S]*?)\};`).exec(llmRs);
      expect(m, name).not.toBeNull();
      const secs = (field: string) => {
        const f = new RegExp(String.raw`${field}: Duration::from_secs\((\d+)\)`).exec(m![1]);
        expect(f, `${name}.${field}`).not.toBeNull();
        return Number(f![1]) * 1000;
      };
      expect(secs('connect'), `${name}.connect`).toBe(3000);
      return { firstByteMs: secs('first_byte'), betweenChunksMs: secs('between_chunks'), totalMs: secs('total') };
    };
    expect(timers('CHAT_TIMEOUTS')).toEqual(CHAT_TIMEOUTS);
    expect(timers('LIST_TIMEOUTS')).toEqual(LIST_TIMEOUTS);
  });

  it('every code the transports map has its E_ literal in llm.rs', () => {
    for (const code of RUST_TRANSPORT_CODES) expect(llmRs, code).toContain(`"E_${code}`);
  });

  /**
   * A String sent through `Channel<InvokeResponseBody>` becomes the `Json`
   * variant, which Tauri pastes UNQUOTED into an eval in the main window — so
   * whatever answers on the loopback port could run script there. Server bytes
   * therefore cross only as `Raw` (2026-10-01 bridge review).
   */
  it('server bytes cross to the webview only as Raw', () => {
    expect(llmRs).not.toContain('InvokeResponseBody::Json');
    expect(shipped).not.toContain('InvokeResponseBody::from');
    const sends = [...shipped.matchAll(/\.send\(/g)].length;
    const rawSends = [...shipped.matchAll(/\.send\(InvokeResponseBody::Raw\(/g)].length;
    expect(rawSends).toBeGreaterThanOrEqual(2); // the data frames and END
    expect(sends).toBe(rawSends);
    const responses = [...shipped.matchAll(/Response::new\(/g)].length;
    expect(responses).toBeGreaterThanOrEqual(1);
    expect([...shipped.matchAll(/Response::new\(InvokeResponseBody::Raw\(/g)].length).toBe(responses);
    for (const m of shipped.matchAll(/Channel<([^>]*)>/g)) expect(m[1]).toBe('InvokeResponseBody');
  });

  it('writes no origin header (nor anything else naming one)', () => {
    expect(rustCode(llmRs)).not.toMatch(/origin/i);
    // The exact header set the request writes.
    expect(shipped).toContain('Host: {host}');
    expect(shipped).toContain('Accept-Encoding: identity');
    expect(shipped).toContain('Connection: close');
  });

  it('the exchange runs off the async workers, on a non-blocking socket', () => {
    // The model list, a local chat, and the bundled engine's chat.
    expect([...shipped.matchAll(/tauri::async_runtime::spawn_blocking\(/g)].length).toBe(3);
    expect(shipped).toContain('set_nonblocking(true)');
    expect(shipped).not.toMatch(/set_read_timeout|set_write_timeout/);
    expect(shipped).not.toMatch(/to_socket_addrs|lookup_host/); // no DNS
  });

  it('the shared URL vectors live under src-tauri and the Rust tests read them', () => {
    expect(existsSync(join(TAURI, 'tests', 'llm-urls.json'))).toBe(true);
    expect(llmRs).toContain('include_str!("../tests/llm-urls.json")');
  });

  /** Hand-written HTTP over std::net is the decision (no TLS, proxies,
   *  redirects or compression to switch off). `tiny_http` is a SERVER and is
   *  already here for the bench, so the pin names the client crates. */
  it('pulls in no HTTP client crate', () => {
    const CLIENTS = ['reqwest', 'ureq', 'hyper', 'httparse', 'attohttpc', 'minreq', 'isahc', 'curl', 'surf', 'http_req'];
    const lockEntry = /\[\[package\]\]\nname = "fastshaders"\n[\s\S]*?(?=\n\[\[package\]\]|$)/.exec(cargoLock);
    expect(lockEntry).not.toBeNull();
    for (const crate of CLIENTS) {
      expect(cargoToml, crate).not.toMatch(new RegExp(String.raw`^\s*${crate}\s*=`, 'm'));
      expect(lockEntry![0], crate).not.toMatch(new RegExp(String.raw`"${crate}(?: [^"]*)?"`));
    }
  });
});

describe('the bundled engine (engine.rs)', () => {
  const engineRs = readTauri('src/engine.rs');
  const shipped = rustCode(engineRs.slice(0, engineRs.indexOf('#[cfg(test)]')));

  it('registers the survey from engine.rs, async, and refuses any webview but main first', () => {
    expect(registeredCommands().get(ipc.LLM_ENGINE_SURVEY)).toBe('engine');
    expect(engineRs).toMatch(new RegExp(String.raw`#\[tauri::command\]\s*pub\s+async\s+fn\s+${ipc.LLM_ENGINE_SURVEY}\b`));
    expect(mainRs).toMatch(/^mod engine;$/m);
    expect(mainRs).toContain('.manage(engine::EngineState::default())');
    const at = engineRs.indexOf(`pub async fn ${ipc.LLM_ENGINE_SURVEY}(`);
    const body = engineRs.slice(at, engineRs.indexOf('\n}\n', at));
    const check = body.indexOf('if webview.label() != MAIN_WEBVIEW {');
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(body.indexOf('state.survey'));
    expect(check).toBeLessThan(body.indexOf('spawn_blocking'));
    // MAIN_WEBVIEW is llm.rs's one constant, not a second spelling.
    expect(shipped).toContain('use crate::llm::{engine_call, excerpt_text, FORBIDDEN, MAIN_WEBVIEW};');
    expect(shipped).not.toMatch(/const MAIN_WEBVIEW/);
  });

  it('the survey states are the same on both sides', () => {
    const m = /pub const SURVEY_STATES: \[&str; (\d+)\] = \[([\s\S]*?)\];/.exec(engineRs);
    expect(m).not.toBeNull();
    const states = [...m![2].matchAll(/"([^"]*)"/g)].map((x) => x[1]);
    expect(states.length).toBe(Number(m![1]));
    expect(states).toEqual([...ipc.ENGINE_SURVEY_STATES]);
  });

  it('the survey and every status cross as Raw bytes, never the Json variant', () => {
    expect(engineRs).not.toContain('InvokeResponseBody::Json');
    const responses = [...shipped.matchAll(/Response::new\(/g)].length;
    // The survey, and the ONE helper every model/engine command answers through.
    expect(responses).toBe(2);
    expect([...shipped.matchAll(/Response::new\(InvokeResponseBody::Raw\(bytes\)\)/g)].length).toBe(2);
  });

  it('registers the model and engine commands, each behind the main-webview check', () => {
    for (const name of [ipc.LLM_ENGINE_STATUS, ipc.LLM_ENGINE_DOWNLOAD, ipc.LLM_ENGINE_DELETE, ipc.LLM_ENGINE_STOP]) {
      expect(registeredCommands().get(name), name).toBe('engine');
      const at = engineRs.indexOf(`pub async fn ${name}(`);
      expect(at, name).toBeGreaterThan(-1);
      // Each is one call into the shared helper, which checks the caller first.
      expect(engineRs.slice(at, engineRs.indexOf('\n}\n', at)), name).toMatch(/engine_command\(webview, state, /);
    }
    const helper = shipped.slice(shipped.indexOf('async fn engine_command('));
    const check = helper.indexOf('if webview.label() != MAIN_WEBVIEW {');
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(helper.indexOf('spawn_blocking'));
    // The chat lives in llm.rs: the same slot, cancel and frames as a local chat.
    expect(registeredCommands().get(ipc.LLM_ENGINE_CHAT)).toBe('llm');
  });

  it('the model and server states are the same on both sides', () => {
    for (const [rust, js] of [['MODEL_STATES', ipc.ENGINE_MODEL_STATES], ['SERVER_STATES', ipc.ENGINE_SERVER_STATES]] as const) {
      const m = new RegExp(String.raw`pub const ${rust}: \[&str; (\d+)\] = \[([\s\S]*?)\];`).exec(engineRs);
      expect(m, rust).not.toBeNull();
      const states = [...m![2].matchAll(/"([^"]*)"/g)].map((x) => x[1]);
      expect(states.length, rust).toBe(Number(m![1]));
      expect(states, rust).toEqual([...js]);
    }
  });

  it('the webview names no repository, address or key: one pin, and Rust holds the rest', () => {
    // The download command takes an action word and nothing else.
    const dl = engineRs.slice(engineRs.indexOf(`pub async fn ${ipc.LLM_ENGINE_DOWNLOAD}(`));
    expect(dl.slice(0, dl.indexOf(') -> Result'))).toMatch(/state: tauri::State<'_, EngineState>,\s*action: String,\s*$/);
    expect(shipped).toContain('fn download_body(pin: &ModelPin) -> Vec<u8>');
    // The engine chat takes a body, an id and a channel — no base, no path.
    const llmRs = readTauri('src/llm.rs');
    const chat = llmRs.slice(llmRs.indexOf(`pub async fn ${ipc.LLM_ENGINE_CHAT}(`));
    const params = chat.slice(0, chat.indexOf(') -> Result'));
    expect(params).not.toMatch(/\bbase: String|\bpath: String/);
    expect(params).toMatch(/body: String,\s*request_id: u64,\s*on_event: Channel<InvokeResponseBody>,/);
    // The key travels in the environment, never as an argument or to the webview.
    expect(shipped).toContain('("LLAMA_API_KEY", os(key))');
    expect(shipped).not.toMatch(/"--api-key"/);
    expect(shipped).not.toMatch(/Serialize[^}]*\bkey: String,\s*\n\s*port/);
  });

  it('the model is hashed by the app before it is ever loaded, and served offline', () => {
    expect(shipped).toContain('fn check_and_place(');
    expect(shipped).toMatch(/match matches_pin\(from, &as_file_pin\(pin\)\)/);
    const serve = shipped.slice(shipped.indexOf('fn serve_args('), shipped.indexOf('fn engine_env('));
    for (const flag of ['"--offline"', '"--no-webui"', '"--no-slots"', '"localhost"']) expect(serve, flag).toContain(flag);
    const router = shipped.slice(shipped.indexOf('fn router_args('), shipped.indexOf('fn serve_args('));
    expect(router).toContain('"--no-models-autoload"');
    // Never a flag that opens it up.
    expect(shipped).not.toMatch(/"--(rpc|tools|agent|props|sleep-idle-seconds|connect|mcp-[a-z-]+)"/);
    // It stops with the app.
    expect(mainRs).toMatch(/tauri::RunEvent::Exit = &event[\s\S]{0,120}engine::EngineState>\(\)\.shutdown\(\)/);
  });

  it('runs the engine with a cleared environment, no stdin and a deadline', () => {
    expect(shipped).toContain('.env_clear()');
    expect(shipped).toContain('.stdin(Stdio::null())');
    expect(shipped).toMatch(/const PROBE_TIMEOUT: Duration = Duration::from_secs\(\d+\);/);
    // Only the survey's two read-only runs: no model, no server, no network.
    const runs = [...shipped.matchAll(/probe\(&server, &\[("[^"]*")\]/g)].map((x) => x[1]);
    expect(runs).toEqual(['"--version"', '"--list-devices"']);
  });

  it('compiles in the one manifest and checks a file before it runs', () => {
    expect(shipped).toContain('include_str!("../engine.json")');
    expect(shipped).toContain('fn matches_pin(');
    // macOS runs its own copy; each file is hashed AS IT IS WRITTEN.
    expect(shipped).toContain('const COPY_OUT: bool = cfg!(target_os = "macos");');
    expect(shipped).toContain('fn copy_verified(');
  });

  it('Cargo.toml adds only crates that were already in the tree', () => {
    expect(cargoToml).toMatch(/\[target\.'cfg\(target_os = "macos"\)'\.dependencies\]\nlibc = "0\.2"/);
    expect(cargoToml).toMatch(/\[target\.'cfg\(windows\)'\.dependencies\]\nwindows-sys = \{ version = "0\.61"/);
    // No HTTP-over-TLS crate of the shell's own: the engine's own downloader
    // fetches the model (the updater plugin's client is update.rs's alone).
    expect(cargoToml).not.toMatch(/^(reqwest|ureq|rustls|native-tls|hyper|curl)\b/m);
  });
});

describe('the Galea bridge (galea.rs)', () => {
  const galeaRs = readTauri('src/galea.rs');
  const testsAt = galeaRs.indexOf('\n#[cfg(test)]\nmod tests');
  /** Everything above the test module, comments removed: the shipped code. */
  const shipped = rustCode(testsAt === -1 ? galeaRs : galeaRs.slice(0, testsAt));
  const commands = [ipc.GALEA_START, ipc.GALEA_CONFIGURE, ipc.GALEA_STOP];
  const commandBody = (cmd: string) => {
    const at = galeaRs.indexOf(`pub async fn ${cmd}(`);
    expect(at, cmd).toBeGreaterThan(-1);
    return galeaRs.slice(at, galeaRs.indexOf('\n}\n', at));
  };
  const rustStrings = (name: string): string[] => {
    const m = new RegExp(String.raw`const ${name}: \[&str; (\d+)\] = \[([\s\S]*?)\];`).exec(galeaRs);
    expect(m, name).not.toBeNull();
    const items = [...m![2].matchAll(/"([^"]*)"/g)].map((x) => x[1]);
    expect(items.length, `${name} declares ${m![1]}`).toBe(Number(m![1]));
    return items;
  };
  const rustConst = (name: string, type: string): number => {
    const m = new RegExp(String.raw`const ${name}: ${type} = ([^;]+);`).exec(galeaRs);
    expect(m, name).not.toBeNull();
    return evalRustProduct(m![1]);
  };

  it('has a test module, and the shipped half is what the pins below read', () => {
    expect(testsAt).toBeGreaterThan(-1);
    expect(shipped).toContain('fn parse_device_ip(');
    expect(shipped).not.toContain('#[test]');
  });

  it('registers the three commands from galea.rs, each async', () => {
    const registered = registeredCommands();
    for (const cmd of commands) {
      expect(registered.get(cmd), cmd).toBe('galea');
      expect(galeaRs, cmd).toMatch(new RegExp(String.raw`#\[tauri::command\]\s*pub\s+async\s+fn\s+${cmd}\b`));
    }
    // Exactly these three here: a fourth command in this file would be a
    // second way into the stream. (The signal page's one command lives in
    // galea_view.rs and is held below.)
    expect([...shipped.matchAll(/#\[tauri::command\]/g)]).toHaveLength(3);
    expect(mainRs).toMatch(/^mod galea;$/m);
    expect(mainRs).toContain('.manage(galea::GaleaState::default())');
  });

  it('every command refuses any webview but main, first thing', () => {
    expect(galeaRs).toContain('const MAIN_WEBVIEW: &str = "main";');
    for (const cmd of commands) {
      const body = commandBody(cmd);
      const check = body.indexOf('if webview.label() != MAIN_WEBVIEW {');
      expect(check, cmd).toBeGreaterThan(-1);
      // Before the state is touched or anything is spawned.
      expect(check, cmd).toBeLessThan(body.indexOf('state.0'));
      expect(check, cmd).toBeLessThan(body.indexOf('spawn_blocking'));
    }
  });

  it('only galea_start starts a session; configure and stop cannot', () => {
    expect(commandBody(ipc.GALEA_START)).toContain('shared.start(');
    for (const cmd of [ipc.GALEA_CONFIGURE, ipc.GALEA_STOP]) {
      const body = commandBody(cmd);
      expect(body, cmd).not.toMatch(/\.start\(|thread::|UdpSocket|Job::/);
    }
    // One place calls the starter, one place spawns the session thread.
    expect([...shipped.matchAll(/\.start\(/g)]).toHaveLength(1);
    expect([...shipped.matchAll(/\.name\("galea-session"\.into\(\)\)/g)]).toHaveLength(1);
  });

  it('the stream stops with its page, its window and the app', () => {
    expect(mainRs).toContain('.plugin(galea::page_load_guard())');
    const guard = shipped.slice(shipped.indexOf('pub fn page_load_guard'));
    expect(guard).toContain('webview.label() == MAIN_WEBVIEW && payload.event() == PageLoadEvent::Started');
    expect(guard).toContain('page_gone()');
    // The main window closing, a requested exit, and the exit itself.
    expect([...mainRs.matchAll(/state::<galea::GaleaState>\(\)\.shutdown\(\)/g)]).toHaveLength(3);
    const close = mainRs.indexOf('tauri::WindowEvent::CloseRequested');
    const exitRequested = mainRs.indexOf('tauri::RunEvent::ExitRequested');
    const exit = mainRs.indexOf('if let tauri::RunEvent::Exit = &event');
    for (const at of [close, exitRequested, exit]) {
      expect(at).toBeGreaterThan(-1);
      const next = mainRs.indexOf('galea::GaleaState>().shutdown()', at);
      expect(next).toBeGreaterThan(at);
      expect(next - at).toBeLessThan(700);
    }
  });

  it('the outputs and every vocabulary are the same on both sides, in the same order', () => {
    expect(rustStrings('OUTPUTS')).toEqual([...galea.GALEA_OUTPUTS]);
    expect(rustStrings('SOURCES')).toEqual([...galea.GALEA_SOURCES]);
    expect(rustStrings('EEG_FILTERS')).toEqual([...galea.GALEA_EEG_FILTERS]);
    expect(rustStrings('EEG_REGIONS')).toEqual([...galea.GALEA_EEG_REGIONS]);
    expect(rustStrings('EMG_MODES')).toEqual([...galea.GALEA_EMG_MODES]);
    expect(rustStrings('MAINS')).toEqual([...galea.GALEA_MAINS]);
    expect(rustStrings('SMOOTHINGS')).toEqual([...galea.GALEA_SMOOTHINGS]);
    expect(rustStrings('RANGES')).toEqual([...galea.GALEA_RANGES]);
    // The popup's on/off flag is gone from both sides: a signal page is
    // watched for by Rust itself (`Hub::watched`), never asked for by a config.
    expect(galeaRs).not.toMatch(/\bMONITORS\b|\benum Monitoring\b/);
    expect(Object.keys(galea)).not.toContain('GALEA_MONITORS');
  });

  it('the config fields the webview sends are the ones Rust reads, camelCase', () => {
    const args = /#\[serde\(([^)]*)\)\]\s*pub struct ConfigArgs \{([\s\S]*?)\n\}/.exec(galeaRs);
    expect(args).not.toBeNull();
    expect(args![1]).toContain('rename_all = "camelCase"');
    const fields = [...args![2].matchAll(/^\s*(\w+): String,/gm)].map((m) => m[1]);
    const masks = [...args![2].matchAll(/^\s*(\w+): u32,/gm)].map((m) => m[1]);
    const bands = [...args![2].matchAll(/^\s*(\w+): \[\[u16; 2\]; BAND_GROUPS\.len\(\)\],/gm)].map((m) => m[1]);
    const rows = [...args![2].matchAll(/^\s*(\w+): Vec<\[i32; 3\]>,/gm)].map((m) => m[1]);
    const all = [...fields, ...masks, ...bands, ...rows];
    // Nothing else: a field is a vocabulary string, a mask, the five bands or
    // the compensation rows — numbers only.
    expect([...args![2].matchAll(/^\s*(\w+):/gm)]).toHaveLength(all.length);
    const toCamel = (f: string) => f.replace(/_(\w)/g, (_, c: string) => c.toUpperCase());
    const sample: galea.GaleaConfig = { ...galea.readGaleaSettings(undefined), mains: '50', wired: 0 };
    expect(all.map(toCamel).sort()).toEqual(Object.keys(sample).sort());
    expect(masks.map(toCamel).sort()).toEqual(['sensorsOff', 'shown', 'wired']);
    expect(bands).toEqual(['bands']);
    expect(rows).toEqual(['compensation']);
    // Every field may be missing (an older webview), and is then the default.
    expect([...args![2].matchAll(/#\[serde\(default\)\]/g)]).toHaveLength(all.length);
    // Every string is decoded through its enum, none is used as text, and
    // every mask keeps no bit past its table: the outputs, or the sensors an
    // output is made from.
    const decode = /fn decode\(args: &ConfigArgs\) -> Self \{([\s\S]*?)\n    \}/.exec(galeaRs);
    expect(decode).not.toBeNull();
    for (const f of fields) expect(decode![1], f).toMatch(new RegExp(String.raw`::decode\(&args\.${f}\)`));
    for (const f of masks) {
      const table = f === 'sensors_off' ? 'SENSOR_MASK' : 'OUTPUT_MASK';
      expect(decode![1], f).toContain(`${f}: args.${f} & ${table},`);
    }
    // A band is kept only when it is one its group may run under and not the
    // group's own spelt out — else [0, 0], as `readGaleaBand` reads a stored one.
    expect(decode![1]).toMatch(
      /bands: std::array::from_fn\(\|group\| \{\s*let band = args\.bands\[group\];\s*if band != BAND_PRESETS\[group\] && valid_band\(group, band\) \{\s*band\s*\} else \{\s*\[0, 0\]\s*\}\s*\}\),/,
    );
    // The band table, the same numbers on both sides.
    expect(rustStrings('BAND_GROUPS')).toEqual([...galea.GALEA_BAND_GROUPS]);
    const pairs = /const BAND_PRESETS: \[\[u16; 2\]; BAND_GROUPS\.len\(\)\] =\s*\[([\s\S]*?)\];/.exec(galeaRs);
    expect(pairs).not.toBeNull();
    expect([...pairs![1].matchAll(/\[(\d+), (\d+)\]/g)].map((m) => [Number(m[1]), Number(m[2])])).toEqual(
      galea.GALEA_BAND_GROUPS.map((g) => [...galea.GALEA_BAND_PRESETS[g]]),
    );
    const tops = /const BAND_TOPS: \[u16; BAND_GROUPS\.len\(\)\] = \[([^\]]*)\];/.exec(galeaRs);
    expect(tops).not.toBeNull();
    expect(tops![1].split(',').map((n) => Number(n.trim()))).toEqual(galea.GALEA_BAND_GROUPS.map((g) => galea.GALEA_BAND_TOPS[g]));
    expect(rustConst('BAND_MIN_WIDTH', 'u16')).toBe(galea.GALEA_BAND_MIN_WIDTH);
    // The compensation rows are read by ONE strict decoder — all or none, as
    // `readGaleaCompensation` reads a stored one — and the table is the same
    // on both sides: the channels it may change, its sources, its limits.
    expect(decode![1]).toContain('comp: decode_comp(&args.compensation),');
    expect(galeaRs).toContain('const COMP_TARGET_MASK: u32 = SENSOR_MASK & ((1 << EXG_COUNT) - 1);');
    expect(galea.GALEA_COMP_TARGET_MASK).toBe(galea.GALEA_SENSOR_MASK & (2 ** rustConst('EXG_COUNT', 'usize') - 1));
    expect(galeaRs).toContain('const COMP_AVG: u8 = EXG_COUNT as u8;');
    expect(galeaRs).toContain('const COMP_SOURCE_COUNT: u8 = COMP_AVG + 1;');
    expect(galea.GALEA_COMP_AVG).toBe(rustConst('EXG_COUNT', 'usize'));
    expect(galea.GALEA_COMP_SOURCES).toHaveLength(galea.GALEA_COMP_AVG + 1);
    expect(galea.GALEA_COMP_SOURCES.slice(0, galea.GALEA_COMP_AVG)).toEqual(galea.GALEA_SENSORS.slice(0, galea.GALEA_COMP_AVG));
    expect(rustConst('COMP_MAX_ROWS', 'usize')).toBe(galea.GALEA_COMP_MAX_ROWS);
    expect(rustConst('COMP_MAX_PERCENT', 'i16')).toBe(galea.GALEA_COMP_MAX_PERCENT);
    expect(galeaRs).toContain('const OUTPUT_MASK: u32 = (1 << OUTPUT_COUNT) - 1;');
    expect(galea.GALEA_OUTPUT_MASK).toBe(2 ** galea.GALEA_OUTPUTS.length - 1);
    // The sensors: every trace but X1–X6, the page's trace order on both sides.
    expect(galeaRs).toContain('const SENSOR_MASK: u32 = ((1 << TRACE_COUNT) - 1) & !(0x3f << EXTRA_FIRST_CHANNEL);');
    expect(rustConst('TRACE_COUNT', 'usize')).toBe(galea.GALEA_SENSORS.length);
    expect(rustConst('EXTRA_FIRST_CHANNEL', 'usize')).toBe(galea.GALEA_SENSORS.indexOf('x1'));
    expect(rustConst('TRACE_PPG', 'usize')).toBe(galea.GALEA_SENSORS.indexOf('ppg'));
    expect(rustConst('TRACE_EDA', 'usize')).toBe(galea.GALEA_SENSORS.indexOf('eda'));
    expect(rustConst('TRACE_GYRO', 'usize')).toBe(galea.GALEA_SENSORS.indexOf('gyro'));
    expect(rustConst('EOG_H_CHANNEL', 'usize')).toBe(galea.GALEA_SENSORS.indexOf('eog_h'));
    expect(rustConst('EOG_V_CHANNEL', 'usize')).toBe(galea.GALEA_SENSORS.indexOf('eog_v'));
    expect(rustConst('EEG_FIRST_CHANNEL', 'usize')).toBe(galea.GALEA_SENSORS.indexOf('f1'));
    const emg = /const EMG_CHANNELS: \[usize; 6\] = \[([^\]]*)\];/.exec(galeaRs);
    expect(emg![1].split(',').map((n) => Number(n.trim()))).toEqual(
      ['emg1', 'emg2', 'emg3', 'emg4', 'emg5', 'emg6'].map((id) => galea.GALEA_SENSORS.indexOf(id as galea.GaleaSensor)),
    );
  });

  it('the frame tags, states, end reasons and the port are the same on both sides', () => {
    expect(rustConst('FRAME_STATE', 'u8')).toBe(ipc.GALEA_FRAME_STATE);
    expect(rustConst('FRAME_VALUES', 'u8')).toBe(ipc.GALEA_FRAME_VALUES);
    expect(rustConst('FRAME_END', 'u8')).toBe(ipc.GALEA_FRAME_END);
    expect(rustConst('FRAME_SETTING', 'u8')).toBe(ipc.GALEA_FRAME_SETTING);
    const channelTags = [ipc.GALEA_FRAME_STATE, ipc.GALEA_FRAME_VALUES, ipc.GALEA_FRAME_END, ipc.GALEA_FRAME_SETTING];
    expect(new Set(channelTags).size).toBe(4);
    // The signal page's own frames carry other tags, so one can never be read
    // as a channel frame (or the other way round).
    for (const name of ['FRAME_SIGNALS', 'FRAME_QUALITY', 'FRAME_RAW', 'FRAME_CONFIG', 'FRAME_IDLE']) {
      expect(channelTags, name).not.toContain(rustConst(name, 'u8'));
    }
    expect(rustConst('STATE_SEARCHING', 'u8')).toBe(ipc.GALEA_STATE_SEARCHING);
    expect(rustConst('STATE_CONNECTING', 'u8')).toBe(ipc.GALEA_STATE_CONNECTING);
    expect(rustConst('STATE_STREAMING', 'u8')).toBe(ipc.GALEA_STATE_STREAMING);
    expect(rustConst('STATE_SILENT', 'u8')).toBe(ipc.GALEA_STATE_SILENT);
    expect(rustConst('END_STOPPED', 'u8')).toBe(ipc.GALEA_END_STOPPED);
    expect(rustConst('END_BAD_ADDRESS', 'u8')).toBe(ipc.GALEA_END_BAD_ADDRESS);
    expect(rustConst('END_NOT_FOUND', 'u8')).toBe(ipc.GALEA_END_NOT_FOUND);
    expect(rustConst('END_NOT_READY', 'u8')).toBe(ipc.GALEA_END_NOT_READY);
    expect(rustConst('END_SOCKET', 'u8')).toBe(ipc.GALEA_END_SOCKET);
    expect(rustConst('END_REPLACED', 'u8')).toBe(ipc.GALEA_END_REPLACED);
    expect(rustConst('DEVICE_PORT', 'u16')).toBe(ipc.GALEA_DEVICE_PORT);
    expect(ipc.GALEA_DEVICE_PORT).toBe(2390);
    // The frame sizes the session takes are the ones Rust builds.
    expect(galeaRs).toContain('const VALUES_FRAME_BYTES: usize = 1 + OUTPUT_COUNT * 4;');
    expect(galeaRs).toContain('let mut frame = Vec::with_capacity(10);');
    expect(galeaRs).toContain('vec![FRAME_END, reason]');
  });

  /**
   * A String sent through `Channel<InvokeResponseBody>` becomes the `Json`
   * variant, which Tauri pastes UNQUOTED into an eval in the main window — so
   * whatever answers on the headset's port could run script there. Frames
   * therefore cross only as `Raw`, and the only text a command can return is
   * one of two fixed codes.
   */
  it('frames cross to the webview only as Raw, and no device text crosses at all', () => {
    expect(galeaRs).not.toContain('InvokeResponseBody::Json');
    expect(shipped).not.toContain('InvokeResponseBody::from');
    for (const m of shipped.matchAll(/Channel<([^>]*)>/g)) expect(m[1]).toBe('InvokeResponseBody');
    const sends = [...shipped.matchAll(/on_event\.send\(/g)];
    expect(sends).toHaveLength(1);
    expect(shipped).toContain('on_event.send(InvokeResponseBody::Raw(bytes))');
    // The sink takes bytes, and nothing else is ever handed the channel.
    expect(shipped).toContain('type Sink = Box<dyn FnMut(Vec<u8>) -> bool + Send>;');
    expect([...shipped.matchAll(/\bon_event\b/g)]).toHaveLength(2); // the parameter and the send
    // Every command answers `Result<(), String>`, and the only strings are fixed.
    for (const cmd of commands) {
      const body = commandBody(cmd);
      expect(body, cmd).toContain(') -> Result<(), String> {');
      const errs = [...body.matchAll(/Err\(([^)]*)\)/g)].map((m) => m[1]);
      expect(errs.length, cmd).toBeGreaterThanOrEqual(1);
      for (const e of errs) expect(['FORBIDDEN.to_string(', 'FAILED.to_string('], `${cmd}: Err(${e}`).toContain(e);
      // Nothing is formatted into a command's answer.
      expect(body, cmd).not.toMatch(/format!|to_owned\(|String::from/);
    }
    expect(galeaRs).toContain('const FORBIDDEN: &str = "E_FORBIDDEN";');
    expect(galeaRs).toContain('const FAILED: &str = "E_FAILED";');
  });

  /**
   * The signal page (galea_view.rs: a page in the web browser, served on this
   * computer only — the owner's 2026-12-12 amendment of "to the main webview
   * only") is handed the stream's frames and five of its own, and may ask for
   * ONE thing: one filter setting, which crosses to the webview as a SETTING
   * frame. Everything else about it stays on the Rust side.
   */
  it('what the signal page asks for crosses as a SETTING frame, read against the same lists', () => {
    // The six settings and their sizes: Rust's vocabularies, the app's order.
    const sizes = /const SETTING_SIZES: \[u8; 6\] = \[([\s\S]*?)\];/.exec(galeaRs);
    expect(sizes).not.toBeNull();
    const lists = [...sizes![1].matchAll(/(\w+)\.len\(\) as u8/g)].map((m) => m[1]);
    expect(lists).toEqual(['EEG_FILTERS', 'EEG_REGIONS', 'EMG_MODES', 'MAINS', 'SMOOTHINGS', 'RANGES']);
    expect(lists.map((name) => rustStrings(name))).toEqual(
      galea.GALEA_SETTING_FIELDS.map((field) => [...galea.GALEA_SETTING_OPTIONS[field]]),
    );
    // The CONFIG frame lists them in that order too.
    const indices = /fn indices\(self\) -> \[u8; SETTING_SIZES\.len\(\)\] \{\s*\[([\s\S]*?)\]\s*\}/.exec(galeaRs);
    expect(indices).not.toBeNull();
    const camel = [...indices![1].matchAll(/self\.(\w+) as u8/g)].map((m) =>
      m[1].replace(/_(\w)/g, (_, c: string) => c.toUpperCase()),
    );
    expect(camel).toEqual([...galea.GALEA_SETTING_FIELDS]);
    // A request is its bytes behind the tag, as `valid_ask` passed them; the
    // longest, the sockets, sensors, band and compensation kinds are the same
    // number on both sides. The longest is a compensation of four rows.
    expect(rustConst('ASK_SOCKETS', 'u8')).toBe(galea.GALEA_ASK_SOCKETS);
    expect(rustConst('ASK_SENSORS', 'u8')).toBe(galea.GALEA_ASK_SENSORS);
    expect(rustConst('ASK_BAND', 'u8')).toBe(galea.GALEA_ASK_BAND);
    expect(rustConst('ASK_COMP', 'u8')).toBe(galea.GALEA_ASK_COMP);
    expect(galeaRs).toContain('const MAX_ASK_BYTES: usize = 6 + 3 * COMP_MAX_ROWS;');
    expect(galea.GALEA_ASK_MAX_BYTES).toBe(6 + 3 * rustConst('COMP_MAX_ROWS', 'usize'));
    expect(shipped).toMatch(
      /fn setting_frame\(ask: &\[u8\]\) -> Vec<u8> \{\s*let mut frame = Vec::with_capacity\(1 \+ MAX_ASK_BYTES\);\s*frame\.push\(FRAME_SETTING\);\s*frame\.extend_from_slice\(ask\);\s*frame\s*\}/,
    );
    const session = readFileSync(join(ROOT, 'src', 'utils', 'galeaSession.ts'), 'utf8');
    expect(session).toContain('const SETTING_FRAME_MIN_BYTES = 3;');
    expect(session).toContain('const SETTING_FRAME_MAX_BYTES = 1 + GALEA_ASK_MAX_BYTES;');
    // What the hub queues passed `valid_ask`, its ONE check, and nothing else.
    const view = readFileSync(join(TAURI, 'src', 'galea_view.rs'), 'utf8');
    expect(view).toMatch(/fn ask\(&self, ask: &\[u8\], now: Instant\) -> Asked \{\s*if !valid_ask\(ask\) \{\s*return Asked::Unknown;\s*\}/);
    expect(view.match(/asks\.push_back\(/g)).toHaveLength(1);
    // It is built in ONE place, from the hub's queue, and goes to the channel
    // alone — Rust changes no setting itself: the webview holds the node.
    expect([...shipped.matchAll(/setting_frame\(/g)]).toHaveLength(2); // the builder and its one caller
    expect(shipped).toMatch(
      /for ask in tap\.hub\.take_asks\(tap\.session\) \{\s*if self\.alive && !\(self\.sink\)\(setting_frame\(&ask\)\) \{/,
    );
  });

  it('the shared request vectors live under src-tauri and the Rust tests read them', () => {
    expect(existsSync(join(TAURI, 'tests', 'galea-asks.json'))).toBe(true);
    expect(galeaRs).toContain('include_str!("../tests/galea-asks.json")');
  });

  it('the page\'s own frames go to the page alone, and only while one is watching', () => {
    // `show` publishes to the hub and never touches the channel's sink.
    const show = /fn show\(&mut self, frame: Vec<u8>\) \{([\s\S]*?)\n    \}/.exec(shipped);
    expect(show).not.toBeNull();
    expect(show![1]).toContain('tap.hub.publish(tap.session, &frame);');
    expect(show![1]).not.toContain('sink');
    for (const builder of ['signals_frame', 'raw_frame', 'quality_frame']) {
      const uses = [...shipped.matchAll(new RegExp(String.raw`\b${builder}\(`, 'g'))];
      expect(uses, builder).toHaveLength(2); // the builder and its one caller
      expect(shipped, builder).toMatch(new RegExp(String.raw`emitter\.show\(${builder}\(`));
    }
    // CONFIG is published by the emitter's `config`, to the hub alone.
    expect([...shipped.matchAll(/\bconfig_frame\(/g)]).toHaveLength(2);
    expect(shipped).toMatch(/tap\.hub\s*\.publish\(tap\.session, &config_frame\(tap\.source, config\)\);/);
    // The monitor that fills them exists only while a page is connected.
    expect(shipped).toContain('self.pipeline.watch(emitter.watched());');
    expect(shipped).toMatch(/fn watched\(&self\) -> bool \{\s*self\.tap\.as_ref\(\)\.is_some_and\(\|tap\| tap\.hub\.watched\(\)\)\s*\}/);
    // Each stays under the 1 KiB the channel frames keep to as well.
    expect(galeaRs).toContain('const _: () = assert!(SIGNALS_FRAME_BYTES < 1024 && QUALITY_FRAME_BYTES < 1024);');
  });

  it('opening the page is a fourth command, in galea_view.rs, that can start nothing', () => {
    const viewRs = readTauri('src/galea_view.rs');
    const viewTests = viewRs.indexOf('\n#[cfg(test)]\nmod tests');
    expect(viewTests).toBeGreaterThan(-1);
    const viewShipped = rustCode(viewRs.slice(0, viewTests));
    expect(registeredCommands().get(ipc.GALEA_VIEW)).toBe('galea_view');
    expect(viewRs).toMatch(new RegExp(String.raw`#\[tauri::command\]\s*pub\s+async\s+fn\s+${ipc.GALEA_VIEW}\b`));
    expect([...viewShipped.matchAll(/#\[tauri::command\]/g)]).toHaveLength(1);
    expect(mainRs).toMatch(/^mod galea_view;$/m);
    expect(mainRs).toContain('.manage(galea_view::ViewState::default())');
    const at = viewRs.indexOf(`pub async fn ${ipc.GALEA_VIEW}(`);
    const body = viewRs.slice(at, viewRs.indexOf('\n}\n', at));
    // Main webview only, first thing; it takes a language and nothing else.
    expect(body).toMatch(/lang: String,\s*\) -> Result<\(\), String> \{\s*if webview\.label\(\) != MAIN_WEBVIEW \{\s*return Err\(FORBIDDEN\.to_string\(\)\);/);
    expect([...body.slice(0, body.indexOf(') -> Result')).matchAll(/^\s+(\w+): /gm)].map((m) => m[1])).toEqual([
      'webview',
      'galea',
      'view',
      'lang',
    ]);
    // Its only answers are the two fixed codes: the address never crosses.
    const errs = [...body.matchAll(/Err\(([^)]*)\)/g)].map((m) => m[1]);
    expect(errs.length).toBeGreaterThanOrEqual(2);
    for (const e of errs) expect(['FORBIDDEN.to_string(', 'FAILED.to_string(']).toContain(e);
    expect(body.match(/\bOk\(/g)).toHaveLength(1);
    expect(body).toContain('Ok(())');
    // The whole module names no way to start, stop or redirect a stream, and
    // opens no socket to a device.
    expect(viewShipped).not.toMatch(/\.start\(|\bJob::|\bUdpSocket\b|\bgalea_start\b|\bparse_device_ip\b|\bDEVICE_PORT\b|\.shutdown\(\)|\.stop\(\d|\.configure\(/);
    // It listens on this computer only, on a port the system picks.
    expect(viewShipped).toMatch(/Ipv4Addr::LOCALHOST/);
    expect(viewShipped).not.toMatch(/0\.0\.0\.0|UNSPECIFIED/);
  });

  it('the destination is a hand-parsed private IPv4 on the one port; loopback only under cfg(test)', () => {
    // No std or platform parser, no name lookup.
    expect(shipped).not.toMatch(/\.parse::<|\.parse\(\)|from_str|to_socket_addrs|lookup_host|ToSocketAddrs/);
    expect(shipped).toContain('fn parse_dotted_quad(text: &str) -> Option<Ipv4Addr> {');
    expect(shipped).toMatch(/fn parse_device_ip\(text: &str\) -> Option<Ipv4Addr> \{\s*parse_dotted_quad\(text\)\.filter\(\|ip\| is_private\(\*ip\)\)\s*\}/);
    // The typed address reaches a socket only through that parser, at DEVICE_PORT.
    expect(shipped).toMatch(/Job::Device\(ip\) => match parse_device_ip\(&ip\) \{\s*Some\(ip\) => \{\s*let address = SocketAddr::new\(IpAddr::V4\(ip\), DEVICE_PORT\);/);
    expect(shipped).toMatch(/None => END_BAD_ADDRESS,/);
    // A discovered address passes the same parser.
    const candidate = shipped.slice(shipped.indexOf('fn discovery_candidate('), shipped.indexOf('fn search_sockets('));
    expect(candidate).toContain('parse_device_ip(');
    expect(candidate).toContain('DEVICE_PORT');
    // Loopback: no literal, and the two jobs that take a free address exist only in tests.
    expect(shipped).not.toMatch(/127\.0\.0\.1|LOCALHOST|is_loopback|localhost/);
    expect(galeaRs).toMatch(/#\[cfg\(test\)\]\n\s*Loopback\(SocketAddr, Timing\),/);
    expect(galeaRs).toMatch(/#\[cfg\(test\)\]\n\s*Search\(Vec<SocketAddr>, AcceptBox, Timing\),/);
    for (const m of shipped.matchAll(/Job::(Loopback|Search)\(/g)) {
      const before = shipped.slice(Math.max(0, m.index! - 40), m.index!);
      expect(before, m[0]).toMatch(/#\[cfg\(test\)\]\s*$/);
    }
  });

  it('the shared address vectors live under src-tauri and the Rust tests read them', () => {
    expect(existsSync(join(TAURI, 'tests', 'galea-addrs.json'))).toBe(true);
    expect(galeaRs).toContain('include_str!("../tests/galea-addrs.json")');
  });

  it('adds no crate: std, serde, tauri and the LAN-address crate the bench already uses', () => {
    const roots = new Set([...shipped.matchAll(/^use (\w+)/gm)].map((m) => m[1]));
    // `crate` is its own signal-page module (galea_view.rs), and nothing else.
    expect([...roots].sort()).toEqual(['crate', 'serde', 'std', 'tauri']);
    expect([...shipped.matchAll(/^use crate::(\w+)/gm)].map((m) => m[1])).toEqual(['galea_view']);
    const paths = new Set([...shipped.matchAll(/\b([a-z_]+)::[a-z_]+\(/g)].map((m) => m[1]));
    const crates = [...cargoToml.matchAll(/^([a-z][a-z0-9_-]*)\s*=/gm)].map((m) => m[1].replace(/-/g, '_'));
    for (const name of paths) {
      if (name === 'local_ip_address') continue;
      expect(crates.includes(name) && !['serde', 'tauri'].includes(name), name).toBe(false);
    }
    expect(readTauri('src/bench_server.rs')).toContain('local_ip_address::');
    expect(cargoToml).toMatch(/^local-ip-address\s*=/m);
    // The signal page's server is std plus the one HTTP crate the bench
    // server already ships with (tiny_http), written out in full at each use.
    const viewRs = readTauri('src/galea_view.rs');
    const viewShipped = rustCode(viewRs.slice(0, viewRs.indexOf('\n#[cfg(test)]\nmod tests')));
    expect([...new Set([...viewShipped.matchAll(/^use (\w+)/gm)].map((m) => m[1]))].sort()).toEqual(['crate', 'std']);
    expect([...viewShipped.matchAll(/^use crate::(\w+)/gm)].map((m) => m[1])).toEqual(['galea']);
    const viewPaths = new Set([...viewShipped.matchAll(/\b([a-z_]+)::[A-Za-z_]+/g)].map((m) => m[1]));
    for (const name of viewPaths) {
      // `tauri::` is the command's own signature and its `State`.
      if (name === 'tiny_http' || name === 'tauri') continue;
      expect(crates.includes(name), name).toBe(false);
    }
    expect(readTauri('src/bench_server.rs')).toContain('tiny_http::');
    expect(cargoToml).toMatch(/^tiny_http\s*=/m);
    // No signal-processing or socket crate crept in.
    expect(cargoToml).not.toMatch(/^(rustfft|realfft|biquad|brainflow|socket2|tokio|mio|ssdp[a-z-]*)\b/m);
  });

  it('the macOS bundle asks for the local network, and the credit is where the notices are', () => {
    const plist = readTauri('Info.plist');
    expect(plist).toMatch(/<key>NSLocalNetworkUsageDescription<\/key>\s*<string>[^<]{20,}<\/string>/);
    expect(galeaRs).toContain('c2f37279248e588b6acfe093e64fbeca1990019e');
    expect(galeaRs).toContain('MIT License');
    const notices = readFileSync(join(ROOT, 'public', 'THIRD-PARTY-NOTICES.txt'), 'utf8');
    expect(notices).toContain('BrainFlow — MIT. Copyright (c) 2018 Andrey Parfenov.');
    expect(notices).toContain('c2f37279248e588b6acfe093e64fbeca1990019e');
  });

  it('says in its own header what it was verified against', () => {
    const header = galeaRs.slice(0, galeaRs.indexOf('\nuse '));
    expect(header.replace(/\n\/\/! ?/g, ' ')).toContain(
      'The signal processing was verified against the simulated source and a fake device on loopback only: no output value was ever checked on real hardware.',
    );
  });
});

describe('the app update (update.rs)', () => {
  const updateRs = readTauri('src/update.rs');
  const shipped = rustCode(updateRs.slice(0, updateRs.indexOf('#[cfg(test)]')));
  const COMMANDS = [ipc.UPDATE_CHECK, ipc.UPDATE_DOWNLOAD, ipc.UPDATE_PROGRESS, ipc.UPDATE_INSTALL];

  it('registers the four commands from update.rs, all but the progress read async', () => {
    expect(mainRs).toMatch(/^mod update;$/m);
    const registered = registeredCommands();
    for (const cmd of COMMANDS) {
      expect(registered.get(cmd), cmd).toBe('update');
      const def = new RegExp(String.raw`#\[tauri::command\]\s*pub\s+(async\s+)?fn\s+${cmd}\b`).exec(updateRs);
      expect(def, cmd).not.toBeNull();
      expect(Boolean(def![1]), cmd).toBe(cmd !== ipc.UPDATE_PROGRESS);
    }
    expect(mainRs).toContain('.manage(update::UpdateState::default())');
  });

  it('every command refuses any webview but main, first thing, and takes no argument from the page', () => {
    for (const cmd of COMMANDS) {
      const at = shipped.indexOf(`fn ${cmd}(`);
      expect(at, cmd).toBeGreaterThan(-1);
      const signature = shipped.slice(at, shipped.indexOf('{', at));
      // Only Tauri's own injections: the page names no address, version or file.
      const params = signature.slice(signature.indexOf('(') + 1, signature.search(/\)\s*->/));
      const rest = params
        .replace(/webview: Webview|app: AppHandle|state: State<'_, UpdateState>/g, '')
        .replace(/[\s,]/g, '');
      expect(rest, cmd).toBe('');
      const body = shipped.slice(shipped.indexOf('{', at) + 1);
      expect(body.trimStart().startsWith('if webview.label() != MAIN_WEBVIEW {'), cmd).toBe(true);
    }
    expect(shipped).toMatch(/const MAIN_WEBVIEW: &str = "main";/);
  });

  it('the updater is a plugin reached from Rust only: no updater permission, nothing else names it', () => {
    expect(mainRs).toContain('.plugin(tauri_plugin_updater::Builder::new().build())');
    const caps = readTauri('capabilities/default.json');
    expect(caps).not.toContain('updater:'); // no `updater:default` or any other updater permission
    expect(JSON.parse(caps, safeJsonReviver).permissions).toEqual(['core:default']);
    for (const [file, text] of rustSources()) {
      if (file === 'update.rs' || file === 'main.rs') continue;
      expect(text, file).not.toMatch(/tauri_plugin_updater|UpdaterExt|reqwest/);
    }
    // The one HTTP client in the binary is the plugin's: rustls (ring), never
    // OpenSSL, and no proxy lookup the shell never needed.
    expect(cargoToml).toMatch(
      /^tauri-plugin-updater = \{ version = "2", default-features = false, features = \["rustls-tls", "zip"\] \}$/m,
    );
  });

  it('the by_hand codes are the ones the page words', () => {
    const codes = [...shipped.matchAll(/^const [A-Z_]+: &str = "([a-z-]+)";$/gm)].map((m) => m[1]);
    expect(codes.filter((c) => c !== 'main').sort()).toEqual([...ipc.UPDATE_BY_HAND_CODES].sort());
  });

  it('Windows stops the headset and the engine before the installer ends the process', () => {
    expect(shipped).toMatch(/\.on_before_exit\(move \|\| \{\s*exiting\.state::<crate::galea::GaleaState>\(\)\.shutdown\(\);\s*exiting\.state::<crate::engine::EngineState>\(\)\.shutdown\(\);/);
  });

  it('the restart is the only way out of a successful install', () => {
    expect(shipped).toMatch(/update\.install\(&bytes\)\.map_err\(words\)\?;\s*app\.restart\(\)\s*\}/);
    // main.rs holds back only a USER quit (`code: None`) for the autosave; the
    // restart's ExitRequested carries Some(RESTART_EXIT_CODE) and passes.
    expect(mainRs).toMatch(/RunEvent::ExitRequested \{\s*code: None, api, \.\.\s*\}/);
  });
});
