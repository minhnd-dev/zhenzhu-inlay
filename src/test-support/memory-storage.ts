import type { StorageAreaLike } from '../shared/settings.js';

/** An in-memory `chrome.storage.local` stand-in for tests; `data` exposes what was written. */
export function makeMemoryStorage(): StorageAreaLike & { data: Record<string, unknown> } {
  const data: Record<string, unknown> = {};
  return {
    data,
    async get(keys) {
      const out: Record<string, unknown> = {};
      for (const k of typeof keys === 'string' ? [keys] : keys) {
        out[k] = data[k];
      }
      return out;
    },
    async set(items) {
      Object.assign(data, items);
    },
  };
}
