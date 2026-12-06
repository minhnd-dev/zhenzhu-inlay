import { errorName } from '../shared/errors.js';
import { logger } from '../shared/logger.js';
import {
  getSettings, type StorageAreaLike
} from '../shared/settings.js';

export interface InstallHandlerDeps {
  storage?: StorageAreaLike;
  getOnboardingUrl?: () => string;
  openOnboardingTab?: (url: string) => Promise<unknown>;
}

/**
 * Opens the onboarding wizard tab on first extension install if onboarding has not been completed.
 */
export async function handleExtensionInstalled(
  details: { reason: string },
  deps: InstallHandlerDeps = {},
): Promise<boolean> {
  logger.info('background.installed', { reason: details.reason });
  if (details.reason !== 'install') {
    return false;
  }

  try {
    const settings = await getSettings(deps.storage);
    if (settings.onboardingComplete) {
      return false;
    }

    const url = deps.getOnboardingUrl
      ? deps.getOnboardingUrl()
      : chrome.runtime.getURL('onboarding.html');
    if (deps.openOnboardingTab) {
      await deps.openOnboardingTab(url);
    } else if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
      await chrome.tabs.create({ url });
    }
    return true;
  } catch (err) {
    logger.warn('background.onboarding_open_failed', { errorName: errorName(err) });
    return false;
  }
}
