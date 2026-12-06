import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachTurnstileBridge } from './turnstile-bridge.js';

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

afterEach(() => {
  document.body.innerHTML = '';
  window.history.replaceState(null, '', '/');
});

describe('attachTurnstileBridge', () => {
  it('captures #turnstile_token on hashchange, strips token from URL history, and submits once', async () => {
    document.body.innerHTML = '<main><p>Complete verification to continue.</p></main>';
    window.history.replaceState(null, '', '/v1/auth/turnstile');

    const replaceSpy = vi.spyOn(window.history, 'replaceState');
    const sendComplete = vi.fn(async () => ({
      ok: true as const,
      type: 'COMPLETE_CLOUD_TURNSTILE' as const,
      data: { verified: true, dailyWsdLimit: 100 },
    }));

    const detach = attachTurnstileBridge({ sendComplete });
    expect(sendComplete).not.toHaveBeenCalled();

    window.location.hash = '#turnstile_token=cf_tok_auto_1';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await flushMicrotasks();

    expect(sendComplete).toHaveBeenCalledTimes(1);
    expect(sendComplete).toHaveBeenCalledWith('cf_tok_auto_1');
    expect(replaceSpy).toHaveBeenCalledWith(null, '', '/v1/auth/turnstile');
    expect(window.location.hash).toBe('');
    expect(document.getElementById('inlay-turnstile-status')?.textContent).toBe(
      'Verified! Returning to Inlay…',
    );

    // Duplicate hashchange after completion must not double-submit.
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await flushMicrotasks();
    expect(sendComplete).toHaveBeenCalledTimes(1);

    detach();
    replaceSpy.mockRestore();
  });

  it('surfaces safe error text when submission fails and allows retry with a new hash', async () => {
    document.body.innerHTML = '<main></main>';
    window.history.replaceState(null, '', '/v1/auth/turnstile#turnstile_token=bad_tok');

    let attempt = 0;
    const sendComplete = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) {
        return {
          ok: false as const,
          type: 'COMPLETE_CLOUD_TURNSTILE' as const,
          error: {
            code: 'forbidden' as const,
            message: 'Verification expired. Please try again.',
            retryable: false,
          },
        };
      }
      return {
        ok: true as const,
        type: 'COMPLETE_CLOUD_TURNSTILE' as const,
        data: { verified: true, dailyWsdLimit: 100 },
      };
    });

    const detach = attachTurnstileBridge({ sendComplete });
    await flushMicrotasks();

    expect(sendComplete).toHaveBeenCalledTimes(1);
    expect(document.getElementById('inlay-turnstile-status')?.textContent).toBe(
      'Verification expired. Please try again.',
    );

    window.location.hash = '#turnstile_token=fresh_tok';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await flushMicrotasks();

    expect(sendComplete).toHaveBeenCalledTimes(2);
    expect(sendComplete).toHaveBeenLastCalledWith('fresh_tok');
    expect(document.getElementById('inlay-turnstile-status')?.textContent).toBe(
      'Verified! Returning to Inlay…',
    );

    detach();
  });
});
