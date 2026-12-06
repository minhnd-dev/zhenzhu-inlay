import { mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, SETTINGS_STORAGE_KEY } from '../shared/settings.js';
import type { DashboardStatePayload, ExtensionMessage, Settings } from '../shared/types.js';
import App from './App.svelte';

let mounted: ReturnType<typeof mount> | undefined;

afterEach(async () => {
  if (mounted) await unmount(mounted);
  mounted = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function findButton(text: string): HTMLButtonElement | undefined {
  return [...document.querySelectorAll('button')].find((el) => el.textContent?.includes(text));
}

async function renderPopup(account: Partial<DashboardStatePayload>, settings: Partial<Settings> = {}) {
  const stored: Settings = {
    ...DEFAULT_SETTINGS, nativeLang: 'en', level: 'hsk2', onboardingComplete: true, ...settings,
  };
  const sendMessage = vi.fn(async (message: ExtensionMessage) => {
    if (message.type !== 'GET_DASHBOARD_STATE') return { ok: false, type: message.type, error: { code: 'unavailable' } };
    const data: DashboardStatePayload = {
      settings: { ...stored, configuredKeys: [] },
      knownCount: 0, dueCount: 0, studyCount: 0, savedCount: 0, pendingSyncCount: 0, l1CacheCount: 0,
      recentSaved: [],
      ...account,
    };
    return { ok: true, type: message.type, data };
  });
  const createTab = vi.fn();
  vi.stubGlobal('chrome', {
    runtime: { sendMessage, getURL: (path: string) => `chrome-extension://inlay/${path}` },
    storage: {
      local: { get: async () => ({ [SETTINGS_STORAGE_KEY]: stored }), set: vi.fn() },
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    tabs: { create: createTab, query: async () => [] },
  });
  mounted = mount(App, { target: document.body });
  await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'GET_DASHBOARD_STATE' })));
  await vi.waitFor(() => expect(findButton('Sentence')).toBeDefined());
  await tick();
  return { createTab };
}

describe('Pro gate in the popup', () => {
  it('offers a signed-out reader the trial first, and opens settings ready to start it', async () => {
    const { createTab } = await renderPopup({});
    findButton('Sentence')?.click();
    await vi.waitFor(() => expect(document.getElementById('pro-gate-title')?.textContent).toContain('Read whole sentences'));
    findButton('Try 10 sentences free')?.click();
    expect(createTab).toHaveBeenCalledExactlyOnceWith({ url: 'chrome-extension://inlay/options.html#trial' });
  });

  it('sends a reader with no trial left straight to the yearly checkout', async () => {
    const { createTab } = await renderPopup({ cloudTier: 'free', trialImmerseRemaining: 0 });
    findButton('Sentence')?.click();
    await vi.waitFor(() => expect(document.getElementById('pro-gate-title')).not.toBeNull());
    expect(findButton('Try 10 sentences free')).toBeUndefined();
    findButton('Upgrade · $39 / year')?.click();
    expect(createTab).toHaveBeenCalledExactlyOnceWith({ url: 'chrome-extension://inlay/options.html#upgrade-annual' });
  });

  it('can be closed, and never shows for readers with their own key', async () => {
    await renderPopup({});
    findButton('Paragraph')?.click();
    await vi.waitFor(() => expect(document.getElementById('pro-gate-title')).not.toBeNull());
    expect(document.querySelector('[role="status"]')?.textContent).toContain('needs Inlay Pro');
    document.querySelector<HTMLButtonElement>('button[aria-label="Close"]')?.click();
    await tick();
    expect(document.getElementById('pro-gate-title')).toBeNull();
    expect(document.activeElement?.textContent).toContain('Paragraph');
    await unmount(mounted!);
    mounted = undefined;

    await renderPopup({}, { wordSenseProvider: 'deepseek', translationProvider: 'deepseek' });
    findButton('Paragraph')?.click();
    await tick();
    expect(document.getElementById('pro-gate-title')).toBeNull();
  });
});
