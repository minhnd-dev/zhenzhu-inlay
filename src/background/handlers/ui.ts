import { errorName, InlayError } from '../../shared/errors.js';
import { logger } from '../../shared/logger.js';
import type { ExtensionResponse } from '../../shared/types.js';
import { applyTabStatusBadge } from '../badge.js';
import type { ActionBadgeApi, BackgroundDeps } from '../deps.js';
import { toExtensionErrorResponse } from '../responses.js';
import type { MessageOf } from './context.js';

export async function handleOpenOptionsPage(
  msg: MessageOf<'OPEN_OPTIONS_PAGE'>,
  deps: BackgroundDeps,
): Promise<ExtensionResponse> {
  const hash = msg.payload?.hash;
  try {
    if (deps.openOptionsPage) {
      await deps.openOptionsPage(hash);
    } else if (hash && typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
      const url = chrome.runtime.getURL(`options.html#${hash}`);
      if (deps.createTab) {
        await deps.createTab(url);
      } else if (chrome.tabs?.create) {
        await chrome.tabs.create({ url });
      }
    } else if (typeof chrome !== 'undefined' && chrome.runtime?.openOptionsPage) {
      await chrome.runtime.openOptionsPage();
    }
    return { ok: true, type: 'OPEN_OPTIONS_PAGE', data: { opened: true } };
  } catch (err) {
    logger.warn('background.open_options_failed', { errorName: errorName(err) });
    return toExtensionErrorResponse(
      new InlayError('unavailable', 'Could not open settings page right now.'),
      'OPEN_OPTIONS_PAGE',
    );
  }
}

/** A badge that fails to update is cosmetic, so this always answers `ok`. */
export async function handleSetTabStatusBadge(
  msg: MessageOf<'SET_TAB_STATUS_BADGE'>,
  deps: BackgroundDeps,
): Promise<ExtensionResponse> {
  const actionApi: ActionBadgeApi | undefined =
    deps.action ?? (typeof chrome !== 'undefined' ? chrome.action : undefined);
  try {
    const updated = await applyTabStatusBadge(msg.payload.state, deps.senderTabId, actionApi);
    return { ok: true, type: 'SET_TAB_STATUS_BADGE', data: { updated } };
  } catch (err) {
    logger.warn('background.badge_update_failed', {
      state: msg.payload.state,
      errorName: errorName(err),
    });
    return { ok: true, type: 'SET_TAB_STATUS_BADGE', data: { updated: false } };
  }
}
