// @ts-check
// Zips dist/ for the Chrome Web Store (and Edge Add-ons): manifest.json at the root of the zip.
//   npm run package        build, then write release/inlay-<version>.zip
// Refuses a development build: those carry a localhost cloud origin in host_permissions.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = join(rootDir, 'dist');
const releaseDir = join(rootDir, 'release');

const manifestPath = join(distDir, 'manifest.json');
if (!existsSync(manifestPath)) throw new Error('dist/manifest.json is missing; run npm run build first.');
/** @type {{ version?: unknown, host_permissions?: unknown }} */
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
if (typeof manifest.version !== 'string' || !/^\d+(\.\d+){0,3}$/.test(manifest.version)) {
  throw new Error(`dist/manifest.json has an invalid version: ${String(manifest.version)}`);
}
const hosts = Array.isArray(manifest.host_permissions) ? manifest.host_permissions.map(String) : [];
const localHosts = hosts.filter((host) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])/.test(host));
if (localHosts.length > 0) {
  throw new Error(`dist/ is a development build (host_permissions has ${localHosts.join(', ')}); run npm run build.`);
}

mkdirSync(releaseDir, { recursive: true });
const zipPath = join(releaseDir, `inlay-${manifest.version}.zip`);
rmSync(zipPath, { force: true });
execFileSync('zip', ['-r', '-X', '-q', zipPath, '.', '-x', '*.DS_Store', '-x', '*.map'], { cwd: distDir, stdio: 'inherit' });
console.log(`Wrote ${zipPath}`);
