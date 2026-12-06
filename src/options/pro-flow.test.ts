import { mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, SETTINGS_STORAGE_KEY } from '../shared/settings.js';
import type { ExtensionMessage, ProAccountInfo } from '../shared/types.js';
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

async function renderOptions(tier: 'free' | 'paid', refuseFirstCode = false) {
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

  const account: ProAccountInfo = {
    signedIn: true, tier, email: 'reader@example.com', hasBillingPortal: tier === 'paid',
  };
  let verified = false;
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
  vi.stubGlobal('chrome', {
    runtime: { sendMessage },
    storage: {
      local: { get: async () => ({
        [SETTINGS_STORAGE_KEY]: { ...DEFAULT_SETTINGS, nativeLang: 'en' },
      }) },
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    tabs: { create: createTab },
  });
  window.history.replaceState(null, '', '#pro');
  mounted = mount(App, { target: document.body });
  await vi.waitFor(() => expect(findButton('Choose annual')).toBeDefined());
  return { sendMessage, createTab };
}

describe('Pro upgrade through email sign-in', () => {
  it('keeps the annual plan and inputs after an invalid code, then opens checkout on paste', async () => {
    const { sendMessage, createTab } = await renderOptions('free', true);
    findButton('Choose annual').click();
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
    findButton('Choose monthly').click();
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
});
