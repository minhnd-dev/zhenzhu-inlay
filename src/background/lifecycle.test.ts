import 'fake-indexeddb/auto';
import {
  handleInProcess, saveTestSettings,
  useFreshIndexedDb
} from '../test-support/background-harness.js';
import { describe, expect, it, vi } from 'vitest';
import { handleExtensionInstalled } from './install.js';
import { makeMemoryStorage } from '../test-support/memory-storage.js';


describe('install and UI messages', () => {
  useFreshIndexedDb();

  it('opens onboarding on first install until onboarding is complete', async () => {
    const storage = makeMemoryStorage();
    const openedUrls: string[] = [];

    // First install with onboardingComplete=false -> opens onboarding
    const opened = await handleExtensionInstalled(
      { reason: 'install' },
      {
        storage,
        getOnboardingUrl: () => 'chrome-extension://abc/onboarding.html',
        openOnboardingTab: async (url) => {
          openedUrls.push(url);
        },
      },
    );
    expect(opened).toBe(true);
    expect(openedUrls).toEqual(['chrome-extension://abc/onboarding.html']);

    // Update reason -> does not open onboarding
    const onUpdate = await handleExtensionInstalled(
      { reason: 'update' },
      {
        storage,
        getOnboardingUrl: () => 'chrome-extension://abc/onboarding.html',
        openOnboardingTab: async (url) => {
          openedUrls.push(url);
        },
      },
    );
    expect(onUpdate).toBe(false);
    expect(openedUrls).toHaveLength(1);

    // Install when onboardingComplete=true -> does not reopen
    await saveTestSettings(storage, { onboardingComplete: true });
    const alreadyDone = await handleExtensionInstalled(
      { reason: 'install' },
      {
        storage,
        getOnboardingUrl: () => 'chrome-extension://abc/onboarding.html',
        openOnboardingTab: async (url) => {
          openedUrls.push(url);
        },
      },
    );
    expect(alreadyDone).toBe(false);
    expect(openedUrls).toHaveLength(1);
  });

  it('opens the options page and sets the tab badge', async () => {
    const openOptionsPage = vi.fn(async () => {});
    const setBadgeText = vi.fn(async () => {});
    const setBadgeBackgroundColor = vi.fn(async () => {});
    const setBadgeTextColor = vi.fn(async () => {});

    const openRes = await handleInProcess(
      { type: 'OPEN_OPTIONS_PAGE' },
      { openOptionsPage },
    );
    expect(openRes).toEqual({
      ok: true,
      type: 'OPEN_OPTIONS_PAGE',
      data: { opened: true },
    });
    expect(openOptionsPage).toHaveBeenCalledTimes(1);

    const action = { setBadgeText, setBadgeBackgroundColor, setBadgeTextColor };
    const errBadge = await handleInProcess(
      { type: 'SET_TAB_STATUS_BADGE', payload: { state: 'error' } },
      { senderTabId: 42, action },
    );
    expect(errBadge).toEqual({
      ok: true,
      type: 'SET_TAB_STATUS_BADGE',
      data: { updated: true },
    });
    expect(setBadgeText).toHaveBeenCalledWith({ tabId: 42, text: '!' });
    expect(setBadgeBackgroundColor).toHaveBeenCalledWith({ tabId: 42, color: '#b56910' });

    await handleInProcess(
      { type: 'SET_TAB_STATUS_BADGE', payload: { state: 'loading' } },
      { senderTabId: 42, action },
    );
    expect(setBadgeText).toHaveBeenCalledWith({ tabId: 42, text: '…' });
    expect(setBadgeBackgroundColor).toHaveBeenCalledWith({ tabId: 42, color: '#2362d1' });

    await handleInProcess(
      { type: 'SET_TAB_STATUS_BADGE', payload: { state: 'active' } },
      { senderTabId: 42, action },
    );
    expect(setBadgeText).toHaveBeenCalledWith({ tabId: 42, text: '' });

    await handleInProcess(
      { type: 'SET_TAB_STATUS_BADGE', payload: { state: 'idle' } },
      { senderTabId: 42, action },
    );
    expect(setBadgeText).toHaveBeenLastCalledWith({ tabId: 42, text: '' });
  });

});
