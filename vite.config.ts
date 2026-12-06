import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';

const fromRoot = (rel: string): string =>
  decodeURIComponent(new URL(rel, import.meta.url).pathname);

export default defineConfig({
  root: fromRoot('./src'),
  base: './',
  plugins: [svelte()],
  build: {
    outDir: fromRoot('./dist'),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        popup: fromRoot('./src/popup/index.html'),
        options: fromRoot('./src/options/index.html'),
        onboarding: fromRoot('./src/onboarding/index.html'),
      },
    },
  },
});
