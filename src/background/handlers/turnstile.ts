import { errorName, InlayError } from '../../shared/errors.js';
import { logger } from '../../shared/logger.js';
import { CLOUD_TURNSTILE_PATH } from '../../shared/turnstile.js';
import type { ExtensionResponse } from '../../shared/types.js';
import { clearCloudQuotaCooldown } from '../cloud-quota-cooldown.js';
import { resolveCloudContext } from '../cloud-session.js';
import type { BackgroundDeps } from '../deps.js';
import { readStoredCloudSession, verifyCloudWithTurnstile } from '../providers/cloud-client.js';
import { httpDeps } from '../providers/http.js';
import { toExtensionErrorResponse } from '../responses.js';
import type { HandlerContext, MessageOf } from './context.js';

async function closeSenderTab(deps: BackgroundDeps): Promise<void> {
  if (deps.senderTabId === undefined) {
    return;
  }
  try {
    if (deps.removeTab) {
      await deps.removeTab(deps.senderTabId);
    } else if (typeof chrome !== 'undefined' && chrome.tabs?.remove) {
      await chrome.tabs.remove(deps.senderTabId);
    }
  } catch {
    // Best-effort cleanup: the user may already have closed the verification tab.
  }
}

export async function handleOpenCloudTurnstile(
  _msg: MessageOf<'OPEN_CLOUD_TURNSTILE'>,
  deps: BackgroundDeps,
): Promise<ExtensionResponse<'OPEN_CLOUD_TURNSTILE'>> {
  const cloud = resolveCloudContext(deps);
  const url = `${cloud.baseUrl.replace(/\/+$/, '')}${CLOUD_TURNSTILE_PATH}`;
  try {
    if (deps.createTab) {
      await deps.createTab(url);
    } else if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
      await chrome.tabs.create({ url });
    }
    return { ok: true, type: 'OPEN_CLOUD_TURNSTILE', data: { opened: true } };
  } catch (err) {
    logger.warn('cloud.open_turnstile_failed', { errorName: errorName(err) });
    return toExtensionErrorResponse(
      new InlayError('unavailable', 'Could not open human verification page right now.'),
      'OPEN_CLOUD_TURNSTILE',
    );
  }
}

export async function handleCompleteCloudTurnstile(
  msg: MessageOf<'COMPLETE_CLOUD_TURNSTILE'>,
  ctx: HandlerContext,
): Promise<ExtensionResponse<'COMPLETE_CLOUD_TURNSTILE'>> {
  const cloud = resolveCloudContext(ctx.deps);
  const stored = await readStoredCloudSession(cloud.storage);
  // Data-protecting invariant: never overwrite a signed-in account session with an anonymous JWT.
  if (stored?.refreshToken) {
    await closeSenderTab(ctx.deps);
    return {
      ok: true,
      type: 'COMPLETE_CLOUD_TURNSTILE',
      data: { verified: true, alreadySignedIn: true },
    };
  }

  const verified = await verifyCloudWithTurnstile(
    {
      baseUrl: cloud.baseUrl,
      turnstileToken: msg.payload.turnstileToken,
      extensionVersion: cloud.extensionVersion,
      ...(cloud.storage ? { storage: cloud.storage } : {}),
    },
    httpDeps(ctx.deps),
  );
  await clearCloudQuotaCooldown(cloud.storage);
  logger.info('cloud.turnstile_verified', { dailyWsdLimit: verified.session.dailyWsdLimit });
  await closeSenderTab(ctx.deps);

  return {
    ok: true,
    type: 'COMPLETE_CLOUD_TURNSTILE',
    data: {
      verified: true,
      dailyWsdLimit: verified.session.dailyWsdLimit,
    },
  };
}
