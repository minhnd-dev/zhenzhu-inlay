// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { build } from 'vite';
import { generateIcons } from './generate-icons.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const srcDir = path.resolve(rootDir, 'src');
const distDir = path.resolve(rootDir, 'dist');
const publicDir = path.resolve(rootDir, 'public');

/**
 * Move built HTML pages to dist/{popup,options,onboarding}.html and fix relative asset links.
 * @param {'popup' | 'options' | 'onboarding'} pageName
 */
function promoteHtmlEntry(pageName) {
  const nestedHtml = path.join(distDir, pageName, 'index.html');
  const targetHtml = path.join(distDir, `${pageName}.html`);
  if (!fs.existsSync(nestedHtml)) {
    throw new Error(`Missing built HTML entry: ${nestedHtml}`);
  }
  const html = fs
    .readFileSync(nestedHtml, 'utf8')
    .replaceAll('../assets/', './assets/');
  fs.writeFileSync(targetHtml, html, 'utf8');
  fs.rmSync(path.join(distDir, pageName), { recursive: true, force: true });
}

async function runBuild() {
  const isDev = process.argv.includes('--dev') || process.env.INLAY_DEV === '1';
  const envCloudUrl = process.env.INLAY_CLOUD_URL?.trim();
  const cloudUrl =
    envCloudUrl && envCloudUrl.length > 0
      ? envCloudUrl
      : isDev
        ? 'http://localhost:8080'
        : 'https://api.inlay.zhenzhu.app';
  const parsedCloudUrl = new URL(cloudUrl);
  const viteDefine = {
    __INLAY_CLOUD_URL__: JSON.stringify(cloudUrl),
  };

  fs.rmSync(distDir, { recursive: true, force: true });
  fs.mkdirSync(distDir, { recursive: true });

  // 1. Build Popup & Options Svelte 5 pages
  await build({
    configFile: false,
    root: srcDir,
    base: './',
    define: viteDefine,
    plugins: [svelte()],
    logLevel: 'warn',
    build: {
      outDir: distDir,
      emptyOutDir: false,
      rollupOptions: {
        input: {
          popup: path.resolve(srcDir, 'popup/index.html'),
          options: path.resolve(srcDir, 'options/index.html'),
          onboarding: path.resolve(srcDir, 'onboarding/index.html'),
        },
      },
    },
  });

  promoteHtmlEntry('popup');
  promoteHtmlEntry('options');
  promoteHtmlEntry('onboarding');

  // 2. Build ESM service worker (dist/background.js)
  await build({
    configFile: false,
    root: rootDir,
    define: viteDefine,
    logLevel: 'warn',
    build: {
      outDir: distDir,
      emptyOutDir: false,
      lib: {
        entry: path.resolve(srcDir, 'background/index.ts'),
        formats: ['es'],
        fileName: () => 'background.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  // 3. Build single-file IIFE content script (dist/content.js)
  await build({
    configFile: false,
    root: rootDir,
    define: viteDefine,
    logLevel: 'warn',
    build: {
      outDir: distDir,
      emptyOutDir: false,
      lib: {
        entry: path.resolve(srcDir, 'content/index.ts'),
        name: 'InlayContent',
        formats: ['iife'],
        fileName: () => 'content.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  // 4. Copy MV3 manifest (inject local cloud origin in dev) & generate icons
  const srcManifestPath = path.join(publicDir, 'manifest.json');
  const distManifestPath = path.join(distDir, 'manifest.json');
  const needsDevHostPermission =
    isDev ||
    parsedCloudUrl.hostname === 'localhost' ||
    parsedCloudUrl.hostname === '127.0.0.1';

  if (needsDevHostPermission) {
    /** @type {{ host_permissions?: string[] }} */
    const manifest = JSON.parse(fs.readFileSync(srcManifestPath, 'utf8'));
    const devOriginPerm = `${parsedCloudUrl.origin}/*`;
    const hostPermissions = Array.isArray(manifest.host_permissions)
      ? [...manifest.host_permissions]
      : [];
    if (!hostPermissions.includes(devOriginPerm)) {
      hostPermissions.push(devOriginPerm);
    }
    manifest.host_permissions = hostPermissions;
    fs.writeFileSync(distManifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  } else {
    fs.copyFileSync(srcManifestPath, distManifestPath);
  }
  generateIcons(path.join(distDir, 'icons'));

  // Localized extension name and summary (also the Chrome Web Store listing's per-language summary).
  fs.cpSync(path.join(publicDir, '_locales'), path.join(distDir, '_locales'), { recursive: true });

  // Copy open-source dictionary packs (gzipped JSON) for lazy runtime loading.
  const srcPacksDir = path.join(publicDir, 'packs');
  const distPacksDir = path.join(distDir, 'packs');
  if (fs.existsSync(srcPacksDir)) {
    fs.mkdirSync(distPacksDir, { recursive: true });
    for (const name of fs.readdirSync(srcPacksDir)) {
      if (name.endsWith('.json.gz')) {
        fs.copyFileSync(path.join(srcPacksDir, name), path.join(distPacksDir, name));
      }
    }
  }

  // 5. Verify required MV3 outputs exist
  const requiredFiles = [
    'manifest.json',
    'background.js',
    'content.js',
    'popup.html',
    'options.html',
    'onboarding.html',
    'icons/icon-16.png',
    'icons/icon-48.png',
    'icons/icon-128.png',
    'packs/core-ja.json.gz',
    'packs/en-to-ja.json.gz',
    'packs/ja-to-en.json.gz',
    '_locales/en/messages.json',
  ];
  for (const rel of requiredFiles) {
    const abs = path.join(distDir, rel);
    if (!fs.existsSync(abs)) {
      throw new Error(`Build verification failed: missing ${rel}`);
    }
  }

  console.log('Inlay MV3 build completed cleanly in dist/');
}

runBuild().catch((err) => {
  console.error(err);
  process.exit(1);
});
