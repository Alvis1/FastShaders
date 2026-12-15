/**
 * The desktop app's self-update has three halves that only meet on a real
 * release: the app's config (tauri.conf.json `plugins.updater` — where it asks
 * and whose signature counts), the release workflow (signed packages uploaded
 * under fixed names, latest.json written and attached before the undraft) and
 * scripts/update-manifest.mjs (what latest.json says). A drift between them
 * fails every installed app's check or update with nothing failing in CI, so
 * this file reads all three and holds them together, and runs the script the
 * way the publish job does.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { safeJsonReviver } from './safeJson';
import { RELEASE_DOWNLOAD_BASE } from './desktopDownloads';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');
const SCRIPT = join(ROOT, 'scripts/update-manifest.mjs');

interface UpdaterConf {
  pubkey: string;
  endpoints: string[];
  requireSignedVersion: boolean;
  windows: { installMode: string };
}
interface ManifestModule {
  RELEASES: string;
  UPDATE_MANIFEST: string;
  UPDATE_PACKAGES: Array<{ os: string; targets: string[]; file: string }>;
  signatureFile(file: string): string;
  updateManifest(tag: string, signatures: Record<string, string>, date: string): {
    version: string;
    pub_date: string;
    platforms: Record<string, { signature: string; url: string }>;
  };
}

const conf = JSON.parse(read('src-tauri/tauri.conf.json'), safeJsonReviver) as {
  bundle: { targets: string[]; createUpdaterArtifacts?: unknown };
  plugins: { updater: UpdaterConf };
};
const releaseConf = JSON.parse(read('src-tauri/tauri.release.conf.json'), safeJsonReviver) as {
  bundle: { createUpdaterArtifacts: unknown };
};
const workflow = read('.github/workflows/release.yml');
const pkg = JSON.parse(read('package.json'), safeJsonReviver) as {
  version: string;
  devDependencies: Record<string, string>;
};

let m: ManifestModule;
beforeAll(async () => {
  m = (await import(/* @vite-ignore */ pathToFileURL(SCRIPT).href)) as ManifestModule;
});

describe('the app asks the newest release, and trusts only the release key', () => {
  it('the endpoint is the latest release\'s latest.json, under the download base the app already links', () => {
    expect(`${m.RELEASES}/latest/download`).toBe(RELEASE_DOWNLOAD_BASE);
    expect(conf.plugins.updater.endpoints).toEqual([`${RELEASE_DOWNLOAD_BASE}/${m.UPDATE_MANIFEST}`]);
  });

  it('a minisign public key, the signed version required, Windows installing passively', () => {
    const key = Buffer.from(conf.plugins.updater.pubkey, 'base64').toString('utf8');
    expect(key).toMatch(/^untrusted comment: minisign public key: [0-9A-F]{16}\n[A-Za-z0-9+/=]{56}\n?$/);
    expect(conf.plugins.updater.requireSignedVersion).toBe(true);
    expect(conf.plugins.updater.windows.installMode).toBe('passive');
  });

  it('the CLI that signs writes the version into each signature (2.12 and later), or every update is refused', () => {
    const range = pkg.devDependencies['@tauri-apps/cli'];
    const [, major, minor] = /^\^?(\d+)\.(\d+)\./.exec(range) ?? [];
    expect(Number(major)).toBe(2);
    expect(Number(minor)).toBeGreaterThanOrEqual(12);
    const lock = JSON.parse(read('package-lock.json'), safeJsonReviver) as {
      packages: Record<string, { version?: string }>;
    };
    expect(lock.packages['node_modules/@tauri-apps/cli'].version).toMatch(/^2\.(1[2-9]|[2-9]\d)\./);
  });

  it('the macOS .app is bundled; only the release build makes the signed packages (a local build needs no key)', () => {
    expect(conf.bundle.targets).toContain('app');
    expect(conf.bundle.createUpdaterArtifacts).toBeUndefined();
    expect(releaseConf.bundle.createUpdaterArtifacts).toBe(true);
  });
});

describe('release.yml ships what the manifest names', () => {
  it('checks the signing key before anything is built', () => {
    const at = workflow.indexOf('name: The update signing key is there');
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(workflow.indexOf('name: Create draft release'));
  });

  it('builds with the release config and the signing key', () => {
    const step = workflow.slice(workflow.indexOf('- name: Build desktop app'), workflow.indexOf('- name: Rust unit tests'));
    expect(step).toContain('TAURI_SIGNING_PRIVATE_KEY: ${{ secrets.TAURI_SIGNING_PRIVATE_KEY }}');
    expect(step).toContain("TAURI_SIGNING_PRIVATE_KEY_PASSWORD: ''");
    expect(step).toMatch(/npm run tauri build -- .* --config src-tauri\/tauri\.release\.conf\.json/);
  });

  it('uploads every update package and its signature under the fixed names', () => {
    const uploaded = workflow
      .split('\n')
      .filter((l) => l.includes('gh release upload'))
      .join(' ');
    for (const p of m.UPDATE_PACKAGES) {
      expect(uploaded, p.file).toContain(` ${p.file} `);
      expect(uploaded, p.file).toContain(` ${m.signatureFile(p.file)} `);
    }
  });

  it('writes latest.json from the release\'s own signatures and attaches it BEFORE the undraft', () => {
    const publish = workflow.slice(workflow.indexOf('  publish:'));
    const write = publish.indexOf('node scripts/update-manifest.mjs "$GITHUB_REF_NAME" sigs latest.json');
    const upload = publish.indexOf('gh release upload "$GITHUB_REF_NAME" latest.json --clobber');
    const undraft = publish.indexOf('gh release edit "$GITHUB_REF_NAME" --draft=false');
    expect(publish).toContain("gh release download \"$GITHUB_REF_NAME\" --dir sigs --pattern '*.sig'");
    expect(write).toBeGreaterThan(-1);
    expect(upload).toBeGreaterThan(write);
    expect(undraft).toBeGreaterThan(upload);
  });
});

describe('scripts/update-manifest.mjs', () => {
  const tag = () => `v${pkg.version}`;
  const sigs = () => Object.fromEntries(m.UPDATE_PACKAGES.map((p) => [p.file, `sig of ${p.file}\n`]));

  it('names every target, each package at the TAG (never /latest/), with its signature', () => {
    const out = m.updateManifest('v0.3.70', sigs(), '2026-12-16T00:00:00.000Z');
    expect(out.version).toBe('0.3.70');
    expect(Object.keys(out.platforms).sort()).toEqual(['darwin-aarch64', 'darwin-x86_64', 'windows-x86_64']);
    expect(out.platforms['darwin-aarch64']).toEqual({
      signature: 'sig of FastShaders-macOS.app.tar.gz',
      url: 'https://github.com/Alvis1/FastShaders/releases/download/v0.3.70/FastShaders-macOS.app.tar.gz',
    });
    expect(out.platforms['windows-x86_64'].url).toBe(
      'https://github.com/Alvis1/FastShaders/releases/download/v0.3.70/FastShaders-Windows-Setup.exe',
    );
  });

  it('refuses a tag that is no version and a missing signature', () => {
    expect(() => m.updateManifest('0.3.70', sigs(), 'd')).toThrow(/not a release tag/);
    const partial = sigs();
    delete partial['FastShaders-Windows-Setup.exe'];
    expect(() => m.updateManifest('v0.3.70', partial, 'd')).toThrow(/no signature for FastShaders-Windows-Setup\.exe/);
    expect(() => m.updateManifest('v0.3.70', { ...sigs(), 'FastShaders-macOS.app.tar.gz': '  \n' }, 'd')).toThrow();
  });

  it('runs as the publish job runs it, and refuses a tag that is not package.json\'s version', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fs-update-manifest-'));
    try {
      for (const p of m.UPDATE_PACKAGES) writeFileSync(join(dir, m.signatureFile(p.file)), `sig of ${p.file}\n`);
      const out = join(dir, 'latest.json');
      execFileSync(process.execPath, [SCRIPT, tag(), dir, out], { stdio: 'pipe' });
      const written = JSON.parse(readFileSync(out, 'utf8'), safeJsonReviver) as { version: string; pub_date: string };
      expect(written.version).toBe(pkg.version);
      expect(Number.isNaN(Date.parse(written.pub_date))).toBe(false);
      expect(() => execFileSync(process.execPath, [SCRIPT, 'v0.0.1', dir, out], { stdio: 'pipe' })).toThrow(
        /is not package\.json's version/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
