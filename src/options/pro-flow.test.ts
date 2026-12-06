import { mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, SETTINGS_STORAGE_KEY } from '../shared/settings.js';
import type { ExtensionMessage, ProAccountInfo, Settings } from '../shared/types.js';
import App from './App.svelte';

const signedOut: ProAccountInfo = { signedIn: false, tier: 'free', hasBillingPortal: false };

function findButton(text: string): HTMLButtonElement {
  const button = [...document.querySelectorAll('button')].find((el) => el.textContent?.includes(text));
  if (!button) throw new Error(`Button not found: ${text}`);
  return button;
}

function enterText(id: string, value: string): void {
  const input = document.getElementById(id);
  if (!(input instanceof HTMLInputElement)) throw new Error(`Input not found: ${id}`);
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function submitInlayForm(): void {
  const form = document.querySelector('dialog form');
  if (!(form instanceof HTMLFormElement)) throw new Error('Sign-in form not found');
  form.requestSubmit();
}

let mounted: ReturnType<typeof mount> | undefined;

afterEach(async () => {
  if (mounted) await unmount(mounted);
  mounted = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

interface RenderOptions {
  hash?: string;
  settings?: Partial<Settings>;
  /** The account a sign-in in the test returns, when it differs from the default free account. */
  signInAs?: ProAccountInfo;
}

async function renderOptions(
  tier: 'free' | 'paid',
  refuseFirstCode = false,
  startAccount?: ProAccountInfo,
  { hash = '#pro', settings = {}, signInAs }: RenderOptions = {},
) {
  // JSDOM renders dialog markup without implementing the browser's modal methods.
  vi.stubGlobal('HTMLDialogElement', window.HTMLDialogElement);
  const dialogPrototype = HTMLDialogElement.prototype;
  Object.defineProperties(dialogPrototype, {
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
    close: { configurable: true, value(this: HTMLDialogElement) {
      this.open = false;
      this.dispatchEvent(new Event('close'));
    } },
  });

  // JSDOM has no layout, so scrolling to the API key section is a no-op here.
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });

  const account: ProAccountInfo = startAccount ?? signInAs ?? {
    signedIn: true, tier, email: 'reader@example.com', hasBillingPortal: tier === 'paid',
  };
  let verified = startAccount !== undefined;
  let attempts = 0;
  const sendMessage = vi.fn(async (message: ExtensionMessage) => {
    switch (message.type) {
      case 'PRO_GET_ACCOUNT':
        return { ok: true, type: message.type, data: verified ? account : signedOut };
      case 'PRO_START_MAGIC_LOGIN':
        return { ok: true, type: message.type, data: { sent: true, expiresInSeconds: 600 } };
      case 'PRO_VERIFY_MAGIC_LOGIN':
        if (refuseFirstCode && attempts++ === 0) {
          return { ok: false, type: message.type, error: { code: 'unauthenticated' } };
        }
        verified = true;
        return { ok: true, type: message.type, data: account };
      case 'PRO_START_CHECKOUT':
        return { ok: true, type: message.type, data: { checkoutUrl: 'https://polar.sh/test-checkout' } };
      default:
        return { ok: false, type: message.type, error: { code: 'unavailable' } };
    }
  });
  const createTab = vi.fn();
  let stored: Settings = { ...DEFAULT_SETTINGS, nativeLang: 'en', ...settings };
  vi.stubGlobal('chrome', {
    runtime: { sendMessage },
    storage: {
      local: {
        get: async () => ({ [SETTINGS_STORAGE_KEY]: stored }),
        set: async (items: Record<string, unknown>) => {
          if (items[SETTINGS_STORAGE_KEY]) stored = items[SETTINGS_STORAGE_KEY] as Settings;
        },
      },
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    tabs: { create: createTab },
  });
  window.history.replaceState(null, '', hash);
  const onAccountTab = !['#general', '#ai', '#ai-byok'].includes(hash);
  mounted = mount(App, { target: document.body });
  await vi.waitFor(() => {
    // Only the Account tab reads the live account; the others use the cached session.
    if (onAccountTab) expect(sendMessage).toHaveBeenCalledWith({ type: 'PRO_GET_ACCOUNT' });
    expect(document.querySelector('[role="tabpanel"]')).not.toBeNull();
  });
  await tick();
  return { sendMessage, createTab, storedSettings: () => stored };
}

describe('Pro upgrade through email sign-in', () => {
  it('keeps the annual plan and inputs after an invalid code, then opens checkout on paste', async () => {
    const { sendMessage, createTab } = await renderOptions('free', true);
    findButton('Upgrade · $39 / year').click();
    await vi.waitFor(() => {
      expect(document.querySelector('dialog[open]')?.textContent).toContain('$39 / year');
    });

    enterText('pro-email', 'reader@example.com');
    await tick();
    submitInlayForm();
    await vi.waitFor(() => expect(document.querySelector('#pro-otp')).not.toBeNull());
    expect(findButton('Resend in').disabled).toBe(true);

    enterText('pro-otp', '123456');
    await vi.waitFor(() => expect(document.querySelector('dialog [role="alert"]')?.textContent).toContain('wrong or has expired'));
    expect(document.querySelector('dialog[open]')?.textContent).toContain('reader@example.com');
    expect(createTab).not.toHaveBeenCalled();

    const paste = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(paste, 'clipboardData', { value: { getData: () => '6 5 4 3 2 1' } });
    document.querySelector('#pro-otp')?.dispatchEvent(paste);
    await vi.waitFor(() => {
      expect(createTab).toHaveBeenCalledExactlyOnceWith({ url: 'https://polar.sh/test-checkout' });
    });
    expect(sendMessage).toHaveBeenCalledWith({ type: 'PRO_START_CHECKOUT', payload: { plan: 'annual' } });
    expect(document.querySelector('dialog[open]')).toBeNull();
  });

  it('shows the existing subscription after sign-in without creating checkout', async () => {
    const { sendMessage, createTab } = await renderOptions('paid');
    findButton('Monthly · $4.99').click();
    await vi.waitFor(() => expect(document.querySelector('dialog[open]')).not.toBeNull());
    enterText('pro-email', 'reader@example.com');
    await tick();
    submitInlayForm();
    await vi.waitFor(() => expect(document.querySelector('#pro-otp')).not.toBeNull());
    enterText('pro-otp', '123456');
    await vi.waitFor(() => expect(findButton('Manage billing')).toBeDefined());

    expect(sendMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'PRO_START_CHECKOUT' }));
    expect(createTab).not.toHaveBeenCalled();
  });

  it('shows a paid account its subscription instead of the plans', async () => {
    await renderOptions('paid', false, {
      signedIn: true, tier: 'paid', email: 'reader@example.com', hasBillingPortal: true,
      subscription: { status: 'active', currentPeriodEnd: '2027-01-06T00:00:00Z', cancelAtPeriodEnd: false },
      quota: { wsdRemaining: 80, wsdLimit: 100, immerseRemaining: 940, immerseLimit: 1200, resetsAt: '2026-12-07T00:00:00Z' },
    });
    await vi.waitFor(() => expect(document.body.textContent).toContain('Inlay Pro is active'));
    expect(findButton('Manage billing')).toBeDefined();
    expect(document.querySelector('progress')?.getAttribute('value')).toBe('940');
    expect([...document.querySelectorAll('button')].some((el) => el.textContent?.includes('Upgrade ·'))).toBe(false);
  });

  it('hides the facts list for a paid account with no subscription or quota yet', async () => {
    await renderOptions('paid', false, {
      signedIn: true, tier: 'paid', email: 'reader@example.com', hasBillingPortal: false,
    });
    await vi.waitFor(() => expect(document.body.textContent).toContain('Inlay Pro is active'));
    expect(document.querySelector('.pro-facts')).toBeNull();
  });

  it('moves focus into the delete confirmation and back when it is cancelled', async () => {
    await renderOptions('paid', false, {
      signedIn: true, tier: 'paid', email: 'reader@example.com', hasBillingPortal: true,
    });
    await vi.waitFor(() => expect(findButton('Delete account')).toBeDefined());
    findButton('Delete account').click();
    await tick();
    const cancel = document.querySelector<HTMLButtonElement>('.confirm-bar .btn:not(.btn-danger-outline)');
    expect(document.activeElement).toBe(cancel);
    cancel?.click();
    await tick();
    expect(document.activeElement).toBe(findButton('Delete account'));
  });

  it('offers the remaining trial to a signed-in free account and checks out the chosen period', async () => {
    const { sendMessage } = await renderOptions('free', false, {
      signedIn: true, tier: 'free', email: 'reader@example.com', hasBillingPortal: false,
      trialImmerseRemaining: 7, trialImmerseLimit: 10,
    });
    await vi.waitFor(() => expect(document.body.textContent).toContain('7 of 10 trial sentences left'));
    expect(findButton('Turn on Sentence mode')).toBeDefined();

    findButton('Monthly · $4.99').click();
    await vi.waitFor(() => {
      expect(sendMessage).toHaveBeenCalledWith({ type: 'PRO_START_CHECKOUT', payload: { plan: 'monthly' } });
    });
    expect(document.querySelector('dialog[open]')).toBeNull();
  });

  it('shows no trial row when the account has no trial', async () => {
    await renderOptions('free', false, {
      signedIn: true, tier: 'free', email: 'reader@example.com', hasBillingPortal: false, trialImmerseLimit: 0,
    });
    await vi.waitFor(() => expect(findButton('Upgrade · $39 / year')).toBeDefined());
    expect(document.querySelector('.pro-trial')).toBeNull();
  });

  it('invites a signed-out reader to the trial and to sign in', async () => {
    await renderOptions('free');
    expect(findButton('Try 10 sentences free')).toBeDefined();
    expect(document.body.textContent).toContain('Sign in to use Inlay Pro or the free trial');
    expect(document.getElementById('translation-source')).toBeNull();
  });

  it('keeps the AI source folded away on the General tab for Inlay Cloud users', async () => {
    await renderOptions('free', false, undefined, { hash: '#general' });
    const source = document.getElementById('translation-source');
    expect(source).toBeInstanceOf(HTMLDetailsElement);
    expect((source as HTMLDetailsElement).open).toBe(false);
  });

  it('opens old #ai-byok links on the General tab with the own-key card picked and one key to fill', async () => {
    await renderOptions('free', false, undefined, { hash: '#ai-byok' });
    await vi.waitFor(() => {
      expect((document.getElementById('translation-source') as HTMLDetailsElement).open).toBe(true);
      expect((document.getElementById('translation-provider') as HTMLSelectElement).value).toBe('deepseek');
    });
    expect((document.getElementById('word-sense-provider') as HTMLSelectElement).value).toBe('deepseek');
    expect(document.querySelector('.ai-mode-grid [aria-checked="true"]')?.textContent).toContain('Your own API key');
    // Both tasks share the provider, so the key is asked for once.
    expect(document.getElementById('wordSense-key')).not.toBeNull();
    expect(document.getElementById('translation-key')).toBeNull();
    expect(document.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('General');
  });

  it('shows only a connection test for Inlay Cloud, and per-task providers under the own-key card', async () => {
    await renderOptions('free', false, undefined, { hash: '#ai' });
    await vi.waitFor(() => expect(findButton('Test Connection')).toBeDefined());
    expect(document.getElementById('word-sense-provider')).toBeNull();
    expect(document.querySelector('.ai-mode-grid [aria-checked="true"]')?.textContent).toContain('Inlay Cloud');

    findButton('Your own API key').click();
    await vi.waitFor(() => expect(document.getElementById('word-sense-provider')).not.toBeNull());
    // A mixed setup is possible: word meanings can go back to Inlay Cloud while sentences use the key.
    const wordSense = document.getElementById('word-sense-provider') as HTMLSelectElement;
    wordSense.value = 'inlay_cloud';
    wordSense.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => expect(document.getElementById('translation-key')).not.toBeNull());
    expect(document.getElementById('word-sense-provider')).not.toBeNull();
  });

  it('offers the trial under the Inlay Cloud card and locks cloud sentences until Pro', async () => {
    await renderOptions('free', false, undefined, { hash: '#ai' });
    await vi.waitFor(() => expect(findButton('Try 10 sentences free')).toBeDefined());

    findButton('Your own API key').click();
    await vi.waitFor(() => expect(document.getElementById('translation-provider')).not.toBeNull());
    const cloudOption = document.querySelector<HTMLOptionElement>('#translation-provider option[value="inlay_cloud"]');
    expect(cloudOption?.disabled).toBe(true);
    expect(cloudOption?.textContent?.trim()).toBe('Inlay Pro (upgrade to use)');

    findButton('Inlay Cloud').click();
    await vi.waitFor(() => expect(findButton('Try 10 sentences free')).toBeDefined());
    findButton('Try 10 sentences free').click();
    await vi.waitFor(() => expect(document.querySelector('dialog[open]')?.textContent).toContain('Sign in to try Sentence i+1'));
    expect(document.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('Account');
  });

  it('tells a Pro account it is active instead of selling, and keeps Inlay Pro selectable', async () => {
    await renderOptions('paid', false, {
      signedIn: true, tier: 'paid', email: 'reader@example.com', hasBillingPortal: true,
    });
    findButton('General').click();
    const summary = await vi.waitFor(() => {
      const element = document.querySelector('#translation-source > summary');
      if (!(element instanceof HTMLElement)) throw new Error('AI source is missing');
      return element;
    });
    summary.click();
    await vi.waitFor(() => expect(document.querySelector('#translation-source')?.textContent).toContain('Inlay Pro is active'));
    expect(document.querySelector('.pro-source-nudge')).toBeNull();

    findButton('Your own API key').click();
    await vi.waitFor(() => expect(document.getElementById('translation-provider')).not.toBeNull());
    const cloudOption = document.querySelector<HTMLOptionElement>('#translation-provider option[value="inlay_cloud"]');
    expect(cloudOption?.disabled).toBe(false);
    expect(cloudOption?.textContent?.trim()).toBe('Inlay Pro');
  });

  it('brings back a mixed own-key setup when the reader returns from Inlay Cloud', async () => {
    const { storedSettings } = await renderOptions('free', false, undefined, {
      hash: '#ai',
      settings: { wordSenseProvider: 'deepseek', translationProvider: 'openai', wordSenseModel: 'deepseek-custom' },
    });
    await vi.waitFor(() => expect(document.getElementById('word-sense-provider')).not.toBeNull());
    findButton('Inlay Cloud').click();
    await vi.waitFor(() => expect(storedSettings().translationProvider).toBe('inlay_cloud'));
    expect(storedSettings().wordSenseProvider).toBe('inlay_cloud');

    findButton('Your own API key').click();
    await vi.waitFor(() => expect(document.getElementById('word-sense-provider')).not.toBeNull());
    expect((document.getElementById('word-sense-provider') as HTMLSelectElement).value).toBe('deepseek');
    expect((document.getElementById('translation-provider') as HTMLSelectElement).value).toBe('openai');
    expect((document.getElementById('word-sense-model') as HTMLInputElement).value).toBe('deepseek-custom');
  });

  it('keeps offering Pro until an own key is actually saved', async () => {
    await renderOptions('free', false, undefined, { hash: '#ai-byok' });
    await vi.waitFor(() => expect(document.getElementById('translation-provider')).not.toBeNull());
    findButton('Account').click();
    await vi.waitFor(() => expect(findButton('Upgrade · $39 / year')).toBeDefined());
    expect(document.body.textContent).not.toContain('every immersion depth is already on');
  });

  it('tells own-key readers every depth is open instead of selling Pro', async () => {
    await renderOptions('free', false, undefined, {
      settings: { wordSenseProvider: 'deepseek', translationProvider: 'deepseek' },
    });
    expect(document.body.textContent).toContain('every immersion depth is already on');
    expect([...document.querySelectorAll('button')].some((el) => el.textContent?.includes('Upgrade ·'))).toBe(false);
    findButton('Manage API key').click();
    await vi.waitFor(() => expect(document.getElementById('translation-provider')).not.toBeNull());
    expect(document.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('General');
  });

  it('starts the checkout a popup gate asked for, once', async () => {
    const { sendMessage, createTab } = await renderOptions('free', false, {
      signedIn: true, tier: 'free', email: 'reader@example.com', hasBillingPortal: false,
    }, { hash: '#upgrade-annual' });
    await vi.waitFor(() => {
      expect(createTab).toHaveBeenCalledExactlyOnceWith({ url: 'https://polar.sh/test-checkout' });
    });
    expect(sendMessage).toHaveBeenCalledWith({ type: 'PRO_START_CHECKOUT', payload: { plan: 'annual' } });
    expect(window.location.hash).toBe('#pro');
  });

  it('asks a signed-out reader from the popup trial to sign in, then turns the trial on', async () => {
    const { storedSettings } = await renderOptions('free', false, undefined, {
      hash: '#trial',
      signInAs: {
        signedIn: true, tier: 'free', email: 'reader@example.com', hasBillingPortal: false,
        trialImmerseRemaining: 10, trialImmerseLimit: 10,
      },
    });
    await vi.waitFor(() => expect(document.querySelector('dialog[open]')?.textContent).toContain('Sign in to try Sentence i+1'));
    expect(window.location.hash).toBe('#pro');
    enterText('pro-email', 'reader@example.com');
    await tick();
    submitInlayForm();
    await vi.waitFor(() => expect(document.querySelector('#pro-otp')).not.toBeNull());
    enterText('pro-otp', '123456');
    await vi.waitFor(() => expect(storedSettings().depth).toBe(3));
    expect(storedSettings().translationProvider).toBe('inlay_cloud');
  });

  it('still offers Pro when only word meanings use an own key', async () => {
    await renderOptions('free', false, undefined, {
      settings: { wordSenseProvider: 'deepseek', translationProvider: 'inlay_cloud' },
    });
    expect(findButton('Upgrade · $39 / year')).toBeDefined();
    expect(document.body.textContent).not.toContain('every immersion depth is already on');
  });

  it('does not start a checkout from a popup link for an account that already has Pro', async () => {
    const { sendMessage, createTab } = await renderOptions('paid', false, {
      signedIn: true, tier: 'paid', email: 'reader@example.com', hasBillingPortal: true,
    }, { hash: '#upgrade-monthly' });
    await vi.waitFor(() => expect(document.body.textContent).toContain('Inlay Pro is active'));
    expect(sendMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'PRO_START_CHECKOUT' }));
    expect(createTab).not.toHaveBeenCalled();
  });

  it('explains when a signed-in account has no trial instead of saying it was used up', async () => {
    const { storedSettings } = await renderOptions('free', false, {
      signedIn: true, tier: 'free', email: 'reader@example.com', hasBillingPortal: false, trialImmerseLimit: 0,
    }, { hash: '#trial' });
    await vi.waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toContain('no free trial'));
    expect(storedSettings().depth).not.toBe(3);
  });
});

describe('Learning level', () => {
  it('keeps Beginner when the reader switches the language they learn', async () => {
    const { sendMessage } = await renderOptions('free', false, undefined, {
      hash: '#general',
      settings: { targetLang: 'zh', level: 'beginner', onboardingComplete: true },
    });
    const select = document.getElementById('target-lang-select') as HTMLSelectElement;
    select.value = 'ja';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledWith({
      type: 'APPLY_LEVEL_PRESET',
      payload: { targetLang: 'ja', level: 'beginner' },
    }));
  });
});
