#!/usr/bin/env node
/**
 * Writes `latest.json`, the desktop app's update manifest (Tauri's static
 * format), for ONE release. release.yml's publish job runs it once both
 * desktop legs have uploaded their update packages and signatures, uploads the
 * result as that release's own `latest.json`, and only then undrafts the
 * release — so `/releases/latest/download/latest.json`, the address the app
 * asks (tauri.conf.json `plugins.updater.endpoints`), only ever answers for a
 * release whose files are all there.
 *
 *   node scripts/update-manifest.mjs <tag> <folder holding the .sig files> [out]
 *
 * - Each package's address names the TAG, never `/latest/`: a check followed
 *   by a newer release would otherwise fetch the newer package under the older
 *   manifest's signature (refused, but as a failure instead of an update).
 * - The tag must be package.json's version with a `v`: the CLI signs the
 *   version INTO each signature, and the app refuses a package whose signed
 *   version is not the one announced (`requireSignedVersion`), so a mismatch
 *   would fail every app's update. Checked here, before anything is uploaded.
 * - A missing or empty signature stops it: the updater reads the whole file
 *   first, so a manifest with a hole fails every app's check.
 *
 * The app's side is src-tauri/src/update.rs. Zero imports beyond `node:`;
 * appUpdateRelease.test.ts holds UPDATE_PACKAGES to release.yml's uploads and
 * UPDATE_MANIFEST to tauri.conf.json's endpoint.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const RELEASES = 'https://github.com/Alvis1/FastShaders/releases';

/** The file the app asks for, a release asset like the packages. */
export const UPDATE_MANIFEST = 'latest.json';

/**
 * Each system's update package: Tauri's target names for it and its file as
 * release.yml uploads it, with a `.sig` beside it. macOS: the app bundle packed
 * (one universal build for both chips); Windows: the installer itself, run in
 * its passive mode.
 */
export const UPDATE_PACKAGES = [
  { os: 'macOS', targets: ['darwin-aarch64', 'darwin-x86_64'], file: 'FastShaders-macOS.app.tar.gz' },
  { os: 'Windows', targets: ['windows-x86_64'], file: 'FastShaders-Windows-Setup.exe' },
];

/** A package's signature as the release carries it: a file beside it. Its TEXT goes into the manifest. */
export const signatureFile = (file) => `${file}.sig`;

const VERSION_RE = /^\d+\.\d+\.\d+[0-9A-Za-z.+-]*$/;

/**
 * The manifest for release `tag` (`v0.3.69`): `signatures` maps each package's
 * file name to its `.sig` text, `date` is RFC 3339. Throws on a tag that is no
 * version or a signature that is missing.
 */
export function updateManifest(tag, signatures, date) {
  const version = typeof tag === 'string' && tag.startsWith('v') ? tag.slice(1) : '';
  if (!VERSION_RE.test(version)) throw new Error(`not a release tag: ${tag}`);
  const platforms = {};
  for (const p of UPDATE_PACKAGES) {
    const sig = signatures?.[p.file];
    const signature = typeof sig === 'string' ? sig.trim() : '';
    if (!signature) throw new Error(`no signature for ${p.file}`);
    const url = `${RELEASES}/download/${tag}/${p.file}`;
    for (const target of p.targets) platforms[target] = { signature, url };
  }
  return { version, notes: `FastShaders ${version}`, pub_date: date, platforms };
}

function main([tag, sigDir, out = UPDATE_MANIFEST]) {
  if (!tag || !sigDir) {
    console.error('usage: node scripts/update-manifest.mjs <tag> <folder with the .sig files> [out]');
    process.exit(2);
  }
  const root = fileURLToPath(new URL('..', import.meta.url));
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  if (tag !== `v${pkg}`) throw new Error(`tag ${tag} is not package.json's version v${pkg}`);
  const signatures = Object.fromEntries(
    UPDATE_PACKAGES.map((p) => [p.file, readFileSync(join(sigDir, signatureFile(p.file)), 'utf8')]),
  );
  const manifest = updateManifest(tag, signatures, new Date().toISOString());
  writeFileSync(out, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`${out}: ${manifest.version}, ${Object.keys(manifest.platforms).join(', ')}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    console.error(`update-manifest: ${err.message}`);
    process.exit(1);
  }
}
