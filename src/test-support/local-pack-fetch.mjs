import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cwd } from 'node:process';

/**
 * Creates a fetch implementation that reads local bundled packs from `public/`
 * without requiring `@types/node` in TypeScript tests.
 */
export function createLocalPackFetch() {
  return async (url) => {
    const relPath = String(url).replace(/^\/+/, '');
    const candidates = [join(cwd(), 'public', relPath)];
    const absPath = candidates.find((p) => existsSync(p));
    if (!absPath) {
      return new Response(null, { status: 404 });
    }
    const bytes = readFileSync(absPath);
    return new Response(new Uint8Array(bytes), { status: 200 });
  };
}
