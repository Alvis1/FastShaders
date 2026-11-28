#!/usr/bin/env node
// `npm run build:embed`: the build another app frames at `?embed=1` (SuperWXR's
// shader window), into dist-embed/. vite.config.ts says what FS_EMBED leaves
// out. A script rather than an env prefix in package.json, so it runs the same
// on Windows. FS_BASE still overrides the base ('./' by default).
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const env = { ...process.env, FS_EMBED: '1' };
delete env.FS_DESKTOP;
const bin = (pkg, file) => join(root, 'node_modules', pkg, 'bin', file);
execFileSync(process.execPath, [bin('typescript', 'tsc'), '-b'], { cwd: root, stdio: 'inherit', env });
execFileSync(process.execPath, [bin('vite', 'vite.js'), 'build'], { cwd: root, stdio: 'inherit', env });
