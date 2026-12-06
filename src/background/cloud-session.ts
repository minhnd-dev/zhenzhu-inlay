import { InlayError } from '../shared/errors.js';
import { MANAGED_CLOUD_BASE_URL, type StorageAreaLike } from '../shared/settings.js';
import { getRuntimeExtensionVersion } from './byok.js';
import { type BackgroundDeps } from './deps.js';
import {
  ensureCloudAccessToken,
  replaceStoredSessionIf,
  readStoredCloudSession,
  resolveAccountSession,
  type CloudSession,
} from './providers/cloud-client.js';
import { type HttpDeps } from './providers/http.js';

/** Where Inlay Free Cloud lives for this call, and where its anonymous session is stored. */
export interface CloudContext {
  baseUrl: string;
  /** Missing only outside a real extension (tests without storage). */
  storage?: StorageAreaLike;
  extensionVersion: string;
}

export function resolveCloudContext(deps: BackgroundDeps): CloudContext {
  const storage =
    deps.storage ??
    (typeof chrome !== 'undefined' && chrome.storage?.local ? chrome.storage.local : undefined);
  return {
    baseUrl: deps.cloudBaseUrlOverride ?? MANAGED_CLOUD_BASE_URL,
    ...(storage ? { storage } : {}),
    extensionVersion: getRuntimeExtensionVersion(),
  };
}

/**
 * A cloud access token from the injected source or the stored anonymous session (renewed or
 * created as needed). Undefined when there is no way to get one, so the caller decides what that
 * means instead of sending an empty token.
 */
export async function getCloudAccessToken(
  deps: BackgroundDeps,
  cloud: CloudContext,
  providerDeps: HttpDeps,
): Promise<string | undefined> {
  if (deps.getCloudAccessToken) {
    return deps.getCloudAccessToken();
  }
  if (!cloud.storage) {
    return undefined;
  }
  return ensureCloudAccessToken(
    { baseUrl: cloud.baseUrl, storage: cloud.storage, extensionVersion: cloud.extensionVersion },
    providerDeps,
  );
}

/** A development token this close to expiry is not used, so a request never starts with a dying token. */
const DEV_SESSION_EXPIRY_BUFFER_MS = 60_000;

export type ProCloudSession =
  | { status: 'active'; accessToken: string }
  | { status: 'trial'; accessToken: string; refreshToken: string; remaining: number }
  /** The server ended the Pro session (signed out elsewhere, deleted, or expired): sign in again. */
  | { status: 'signed_out' }
  /** The Pro token needs a refresh and Inlay Cloud could not be reached; nothing is wrong with the account. */
  | { status: 'unreachable' }
  /** No session, an unreadable one, or one without Pro. */
  | { status: 'not_pro' };

/**
 * The stored Inlay Pro session, refreshed first when near expiry (`resolveAccountSession`). The
 * refresh also picks up plan changes, so a lapsed plan answers `not_pro` and a new purchase `active`.
 */
export async function getProCloudSession(
  cloud: CloudContext,
  providerDeps: HttpDeps,
): Promise<ProCloudSession> {
  const stored = await readStoredCloudSession(cloud.storage);
  if (!stored) {
    return { status: 'not_pro' };
  }
  if (!stored.refreshToken) {
    // Only cmd/devtoken (development) stores a Pro session without an account to refresh it.
    if (stored.tier !== 'paid') {
      return { status: 'not_pro' };
    }
    const nowMs = (providerDeps.nowFn ?? Date.now)();
    return Date.parse(stored.expiresAt) - nowMs > DEV_SESSION_EXPIRY_BUFFER_MS
      ? { status: 'active', accessToken: stored.accessToken }
      : { status: 'signed_out' };
  }

  let account: CloudSession | undefined;
  try {
    account = await resolveAccountSession({ baseUrl: cloud.baseUrl, storage: cloud.storage }, providerDeps);
  } catch (err) {
    if (err instanceof InlayError && err.retryable) {
      return { status: 'unreachable' };
    }
    throw err;
  }
  if (!account) {
    return { status: 'signed_out' };
  }
  if (account.tier === 'paid') {
    return { status: 'active', accessToken: account.accessToken };
  }
  const remaining = account.trialImmerseRemaining ?? 0;
  if (account.refreshToken && remaining > 0) {
    return {
      status: 'trial',
      accessToken: account.accessToken,
      refreshToken: account.refreshToken,
      remaining,
    };
  }
  return { status: 'not_pro' };
}

export async function recordTrialRemaining(
  cloud: CloudContext,
  refreshToken: string,
  remaining: number,
  limit: number,
): Promise<void> {
  await replaceStoredSessionIf(cloud.storage, refreshToken, (session) => {
    if (session.tier === 'paid') return session;
    // Replies from parallel page requests can arrive out of order.
    const nextRemaining = session.trialImmerseLimit === limit
      ? Math.min(remaining, session.trialImmerseRemaining ?? remaining)
      : remaining;
    if (nextRemaining === session.trialImmerseRemaining && limit === session.trialImmerseLimit) {
      return session;
    }
    return { ...session, trialImmerseRemaining: nextRemaining, trialImmerseLimit: limit };
  });
}
