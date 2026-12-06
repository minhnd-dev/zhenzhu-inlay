import { MANAGED_CLOUD_BASE_URL } from './settings.js';

export const CLOUD_TURNSTILE_PATH = '/v1/auth/turnstile';
const MAX_TURNSTILE_TOKEN_CHARS = 4096;

/**
 * Returns true only when `rawUrl` matches the configured Inlay Cloud origin and exact
 * Turnstile verification path (`/v1/auth/turnstile`). Used by both the content bridge and
 * the background sender gate so untrusted webpages can never submit Turnstile tokens.
 */
export function isCloudTurnstileUrl(
  rawUrl: string | undefined,
  cloudBaseUrl: string = MANAGED_CLOUD_BASE_URL,
): boolean {
  if (!rawUrl || !cloudBaseUrl) {
    return false;
  }
  try {
    const parsed = new URL(rawUrl);
    const base = new URL(cloudBaseUrl);
    return parsed.origin === base.origin && parsed.pathname === CLOUD_TURNSTILE_PATH;
  } catch {
    return false;
  }
}

/**
 * Extracts and validates `#turnstile_token=...` from a location hash string.
 * Returns `null` when absent, empty, or over the bounded token ceiling.
 */
export function extractTurnstileTokenFromHash(hash: string): string | null {
  if (!hash) {
    return null;
  }
  const query = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!query) {
    return null;
  }
  const token = new URLSearchParams(query).get('turnstile_token')?.trim() ?? '';
  if (token.length === 0 || token.length > MAX_TURNSTILE_TOKEN_CHARS) {
    return null;
  }
  return token;
}
