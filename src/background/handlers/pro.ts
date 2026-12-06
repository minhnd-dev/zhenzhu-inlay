import { InlayError } from '../../shared/errors.js';
import { type ExtensionResponse, type ProAccountInfo } from '../../shared/types.js';
import { resolveCloudContext } from '../cloud-session.js';
import {
  createProBillingPortal,
  deleteProAccount,
  fetchProAccount,
  logoutProSession,
  readStoredCloudSession,
  replaceStoredSessionIf,
  resolveAccountSession,
  startProCheckout,
  startProMagicLogin,
  verifyProMagicLogin,
  type CloudSession,
  type ProAccountResponse,
} from '../providers/cloud-client.js';
import { httpDeps } from '../providers/http.js';
import { type HandlerContext, type MessageOf } from './context.js';

const SIGNED_OUT: ProAccountInfo = { signedIn: false, tier: 'free', hasBillingPortal: false };

/** The account as last stored, for when Inlay Cloud cannot be asked. */
function sessionToAccountInfo(session: CloudSession): ProAccountInfo {
  return {
    signedIn: true,
    tier: session.tier,
    ...(session.email ? { email: session.email } : {}),
    hasBillingPortal: Boolean(session.subscriptionStatus),
    ...(session.trialImmerseRemaining !== undefined
      ? { trialImmerseRemaining: session.trialImmerseRemaining }
      : {}),
    ...(session.trialImmerseLimit !== undefined ? { trialImmerseLimit: session.trialImmerseLimit } : {}),
    ...(session.subscriptionStatus && session.currentPeriodEnd
      ? {
          subscription: {
            status: session.subscriptionStatus,
            currentPeriodEnd: session.currentPeriodEnd,
            cancelAtPeriodEnd: Boolean(session.cancelAtPeriodEnd),
          },
        }
      : {}),
  };
}

function accountResponseToInfo(account: ProAccountResponse): ProAccountInfo {
  return {
    signedIn: true,
    tier: account.tier,
    ...(account.email ? { email: account.email } : {}),
    hasBillingPortal: account.has_billing_portal,
    ...trialDetails(account),
    ...(account.subscription
      ? {
          subscription: {
            status: account.subscription.status,
            currentPeriodEnd: account.subscription.current_period_end,
            cancelAtPeriodEnd: account.subscription.cancel_at_period_end,
          },
        }
      : {}),
    quota: {
      wsdRemaining: account.quota.wsd_remaining,
      wsdLimit: account.quota.wsd_limit,
      immerseRemaining: account.quota.immerse_remaining,
      immerseLimit: account.quota.immerse_limit,
      resetsAt: account.quota.resets_at,
    },
  };
}

function trialDetails(account: ProAccountResponse): Pick<CloudSession, 'trialImmerseRemaining' | 'trialImmerseLimit'> {
  const { trial_immerse_remaining: remaining, trial_immerse_limit: limit } = account.quota;
  return remaining !== undefined && limit !== undefined
    ? { trialImmerseRemaining: remaining, trialImmerseLimit: limit }
    : {};
}

/** The stored session with the plan details the account endpoint just returned. */
function withAccountDetails(session: CloudSession, account: ProAccountResponse): CloudSession {
  // The old plan fields are dropped first, so a plan that has ended does not linger in storage.
  const {
    subscriptionStatus: _status,
    currentPeriodEnd: _periodEnd,
    cancelAtPeriodEnd: _cancel,
    trialImmerseRemaining: _trialRemaining,
    trialImmerseLimit: _trialLimit,
    ...rest
  } = session;
  return {
    ...rest,
    tier: account.tier,
    ...(account.email ? { email: account.email } : {}),
    dailyWsdLimit: account.quota.wsd_limit,
    dailyImmerseLimit: account.quota.immerse_limit,
    ...trialDetails(account),
    ...(account.subscription
      ? {
          subscriptionStatus: account.subscription.status,
          currentPeriodEnd: account.subscription.current_period_end,
          cancelAtPeriodEnd: account.subscription.cancel_at_period_end,
        }
      : {}),
  };
}

/**
 * The signed-in account session (refreshed when near expiry, or now when `forceRefresh` says the
 * server just refused its token), or undefined when nobody is signed in.
 */
function getAccountSession(
  ctx: HandlerContext,
  forceRefresh = false,
): Promise<CloudSession | undefined> {
  const cloud = resolveCloudContext(ctx.deps);
  return resolveAccountSession(
    { baseUrl: cloud.baseUrl, storage: cloud.storage, forceRefresh },
    httpDeps(ctx.deps),
  );
}

/**
 * Reads the live account. An access token the server refuses (the session was signed out on the
 * server) gets one refresh: that either recovers or confirms nobody is signed in any more.
 */
async function fetchLiveAccount(
  ctx: HandlerContext,
  session: CloudSession,
): Promise<{ session: CloudSession; account: ProAccountResponse } | undefined> {
  const cloud = resolveCloudContext(ctx.deps);
  try {
    const account = await fetchProAccount(
      { baseUrl: cloud.baseUrl, accessToken: session.accessToken },
      httpDeps(ctx.deps),
    );
    return { session, account };
  } catch (err) {
    if (!(err instanceof InlayError && err.code === 'unauthenticated')) {
      throw err;
    }
  }
  const refreshed = await getAccountSession(ctx, true);
  if (!refreshed) {
    return undefined;
  }
  const account = await fetchProAccount(
    { baseUrl: cloud.baseUrl, accessToken: refreshed.accessToken },
    httpDeps(ctx.deps),
  );
  return { session: refreshed, account };
}

async function requireAccountSession(ctx: HandlerContext, message: string): Promise<CloudSession> {
  const session = await getAccountSession(ctx);
  if (!session) {
    throw new InlayError('unauthenticated', message);
  }
  return session;
}

/**
 * The signed-in account with its live plan and quota. When Inlay Cloud cannot be reached, the last
 * stored state is returned with `offline: true` so Settings can say so instead of signing the user out.
 */
export async function handleProGetAccount(
  _msg: MessageOf<'PRO_GET_ACCOUNT'>,
  ctx: HandlerContext,
): Promise<ExtensionResponse<'PRO_GET_ACCOUNT'>> {
  const cloud = resolveCloudContext(ctx.deps);
  const stored = await readStoredCloudSession(cloud.storage);
  if (!stored?.refreshToken) {
    return { ok: true, type: 'PRO_GET_ACCOUNT', data: SIGNED_OUT };
  }

  let session: CloudSession | undefined;
  let live: { session: CloudSession; account: ProAccountResponse } | undefined;
  try {
    session = await getAccountSession(ctx);
    live = session ? await fetchLiveAccount(ctx, session) : undefined;
  } catch (err) {
    if (err instanceof InlayError && err.retryable) {
      return {
        ok: true,
        type: 'PRO_GET_ACCOUNT',
        data: { ...sessionToAccountInfo(session ?? stored), offline: true },
      };
    }
    throw err;
  }
  if (!live) {
    return { ok: true, type: 'PRO_GET_ACCOUNT', data: SIGNED_OUT };
  }

  // The plan may have changed since sign-in (a purchase, a cancellation). Storing it lets sentence
  // translation use Pro right away: the server checks the subscription itself, not the token's tier.
  const { session: liveSession, account } = live;
  if (liveSession.refreshToken) {
    await replaceStoredSessionIf(cloud.storage, liveSession.refreshToken, (current) => {
      const updated = withAccountDetails(current, account);
      // A translation response may have arrived while the profile was on the wire.
      if (current.trialImmerseRemaining !== liveSession.trialImmerseRemaining &&
          current.trialImmerseLimit === updated.trialImmerseLimit &&
          current.trialImmerseRemaining !== undefined &&
          updated.trialImmerseRemaining !== undefined) {
        updated.trialImmerseRemaining = Math.min(current.trialImmerseRemaining, updated.trialImmerseRemaining);
      }
      return JSON.stringify(current) === JSON.stringify(updated) ? current : updated;
    });
  }
  return { ok: true, type: 'PRO_GET_ACCOUNT', data: accountResponseToInfo(live.account) };
}

export async function handleProStartMagicLogin(
  msg: MessageOf<'PRO_START_MAGIC_LOGIN'>,
  ctx: HandlerContext,
): Promise<ExtensionResponse<'PRO_START_MAGIC_LOGIN'>> {
  const cloud = resolveCloudContext(ctx.deps);
  const res = await startProMagicLogin(
    { baseUrl: cloud.baseUrl, email: msg.payload.email },
    httpDeps(ctx.deps),
  );
  return { ok: true, type: 'PRO_START_MAGIC_LOGIN', data: res };
}

export async function handleProVerifyMagicLogin(
  msg: MessageOf<'PRO_VERIFY_MAGIC_LOGIN'>,
  ctx: HandlerContext,
): Promise<ExtensionResponse<'PRO_VERIFY_MAGIC_LOGIN'>> {
  const cloud = resolveCloudContext(ctx.deps);
  const session = await verifyProMagicLogin(
    {
      baseUrl: cloud.baseUrl,
      email: msg.payload.email,
      code: msg.payload.code,
      ...(msg.payload.deviceLabel ? { deviceLabel: msg.payload.deviceLabel } : {}),
      ...(cloud.storage ? { storage: cloud.storage } : {}),
    },
    httpDeps(ctx.deps),
  );
  return { ok: true, type: 'PRO_VERIFY_MAGIC_LOGIN', data: sessionToAccountInfo(session) };
}

/** Checkout needs a signed-in account: the purchase is tied to it, so Pro turns on by itself. */
export async function handleProStartCheckout(
  msg: MessageOf<'PRO_START_CHECKOUT'>,
  ctx: HandlerContext,
): Promise<ExtensionResponse<'PRO_START_CHECKOUT'>> {
  const cloud = resolveCloudContext(ctx.deps);
  const session = await requireAccountSession(ctx, 'Sign in with your email before choosing a plan.');
  const res = await startProCheckout(
    { baseUrl: cloud.baseUrl, plan: msg.payload.plan, accessToken: session.accessToken },
    httpDeps(ctx.deps),
  );
  return { ok: true, type: 'PRO_START_CHECKOUT', data: res };
}

export async function handleProOpenBillingPortal(
  _msg: MessageOf<'PRO_OPEN_BILLING_PORTAL'>,
  ctx: HandlerContext,
): Promise<ExtensionResponse<'PRO_OPEN_BILLING_PORTAL'>> {
  const cloud = resolveCloudContext(ctx.deps);
  const session = await requireAccountSession(ctx, 'Sign in with your email to manage your plan.');
  const res = await createProBillingPortal(
    { baseUrl: cloud.baseUrl, accessToken: session.accessToken },
    httpDeps(ctx.deps),
  );
  return { ok: true, type: 'PRO_OPEN_BILLING_PORTAL', data: res };
}

/** Signs out on this device. The local session is cleared even when the server cannot be told. */
export async function handleProLogout(
  _msg: MessageOf<'PRO_LOGOUT'>,
  ctx: HandlerContext,
): Promise<ExtensionResponse<'PRO_LOGOUT'>> {
  const cloud = resolveCloudContext(ctx.deps);
  const stored = await readStoredCloudSession(cloud.storage);
  await logoutProSession(
    {
      baseUrl: cloud.baseUrl,
      ...(stored?.refreshToken ? { accessToken: stored.accessToken } : {}),
      ...(cloud.storage ? { storage: cloud.storage } : {}),
    },
    httpDeps(ctx.deps),
  );
  return { ok: true, type: 'PRO_LOGOUT', data: { loggedOut: true } };
}

export async function handleProDeleteAccount(
  _msg: MessageOf<'PRO_DELETE_ACCOUNT'>,
  ctx: HandlerContext,
): Promise<ExtensionResponse<'PRO_DELETE_ACCOUNT'>> {
  const cloud = resolveCloudContext(ctx.deps);
  const session = await requireAccountSession(ctx, 'Sign in with your email before deleting your account.');
  await deleteProAccount(
    {
      baseUrl: cloud.baseUrl,
      accessToken: session.accessToken,
      ...(cloud.storage ? { storage: cloud.storage } : {}),
    },
    httpDeps(ctx.deps),
  );
  return { ok: true, type: 'PRO_DELETE_ACCOUNT', data: { deleted: true } };
}
