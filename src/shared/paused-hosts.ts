import { isHostDisabled } from './settings.js';

/**
 * Turns what the user typed (a domain, or a pasted URL) into a bare lowercase host, or null when it
 * is not a domain.
 */
export function normalizeHostInput(raw: string): string | null {
  const host =
    raw
      .trim()
      .toLowerCase()
      .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
      .split(/[/?#]/)[0]
      ?.replace(/:\d+$/, '')
      .replace(/\.$/, '') ?? '';
  if (!host.includes('.') || !/^[a-z0-9.-]+$/.test(host) || host.startsWith('.') || host.includes('..')) {
    return null;
  }
  return host;
}

/** The paused entry that already covers `host` (itself or a parent domain), if any. */
export function findPausingEntry(host: string, entries: readonly string[]): string | null {
  return entries.find((entry) => isHostDisabled(host, [entry])) ?? null;
}

/** Entries sorted A–Z, keeping only those that contain the typed text. */
export function filterPausedHosts(entries: readonly string[], query: string): string[] {
  const needle = query
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
    .split(/[/?#]/)[0] ?? '';
  return [...entries]
    .filter((entry) => entry.includes(needle))
    .sort((a, b) => a.localeCompare(b));
}
