import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ErrorCode } from '../shared/errors.js';
import { createToastController, TOAST_HOST_ID } from './toast.js';

afterEach(() => {
  document.getElementById(TOAST_HOST_ID)?.remove();
  document.body.innerHTML = '';
});

describe('in-page Shadow DOM error toast', () => {
  it('renders localized EN & VI guidance with data-safety note and crisp SVG icons (zero emojis)', () => {
    let nativeLang: 'en' | 'vi' = 'en';
    const onRetry = vi.fn();
    const onOpenSettings = vi.fn();

    const toast = createToastController({
      getNativeLang: () => nativeLang,
      onRetry,
      onOpenSettings,
    });

    toast.showError({
      code: 'rate_limited',
      message: 'Raw upstream message',
      retryable: true,
      retryAfterMs: 12_500,
    });

    expect(toast.isVisible()).toBe(true);
    const host = document.getElementById(TOAST_HOST_ID)!;
    expect(host).not.toBeNull();
    const shadow = host.shadowRoot!;
    expect(shadow.querySelector('.toast-title')?.textContent).toBe('AI rate limit reached');
    expect(shadow.querySelector('.toast-detail')?.textContent).toContain('Try again in ~13s.');
    expect(shadow.querySelector('.toast-safe')?.textContent).toBe('Your vocabulary is safe locally.');
    expect(shadow.querySelectorAll('svg').length).toBeGreaterThanOrEqual(4);
    expect(shadow.querySelector('.btn-retry')).not.toBeNull();
    expect(shadow.querySelector('.btn-settings')).not.toBeNull();

    // Switch to Vietnamese and reset session to verify localized VI copy across error codes
    nativeLang = 'vi';
    toast.resetSession();
    const codes: ErrorCode[] = [
      'unauthenticated',
      'forbidden',
      'rate_limited',
      'unavailable',
      'invalid_request',
      'internal',
    ];
    for (const code of codes) {
      toast.showError({
        code,
        message: 'Raw message',
        retryable: code === 'unavailable' || code === 'rate_limited',
      });
      expect(shadow.querySelector('.toast-safe')?.textContent).toBe(
        'Dữ liệu từ vựng của bạn vẫn an toàn trên máy.',
      );
      expect(shadow.querySelector('.toast-detail')?.textContent).not.toContain('Raw message');
    }

    toast.destroy();
    expect(document.getElementById(TOAST_HOST_ID)).toBeNull();
  });

  it('deduplicates per error code per session until resetSession and invokes Retry / Open Settings / Dismiss', async () => {
    const onRetry = vi.fn(async () => {});
    const onOpenSettings = vi.fn();
    const toast = createToastController({
      getNativeLang: () => 'en',
      onRetry,
      onOpenSettings,
    });

    toast.showError({
      code: 'unavailable',
      message: 'Service unreachable',
      retryable: true,
    });

    const shadow = document.getElementById(TOAST_HOST_ID)!.shadowRoot!;
    shadow.querySelector<HTMLButtonElement>('.btn-settings')!.click();
    expect(onOpenSettings).toHaveBeenCalledTimes(1);

    shadow.querySelector<HTMLButtonElement>('.btn-retry')!.click();
    await Promise.resolve();
    expect(onRetry).toHaveBeenCalledTimes(1);

    // Dismiss hides toast
    shadow.querySelector<HTMLButtonElement>('.dismiss-btn')!.click();
    expect(toast.isVisible()).toBe(false);

    // Repeating same error code in same session does NOT re-pop after dismiss
    toast.showError({
      code: 'unavailable',
      message: 'Service unreachable',
      retryable: true,
    });
    expect(toast.isVisible()).toBe(false);

    // Resetting session allows showing again; non-retryable hides Retry button
    toast.resetSession();
    toast.showError({
      code: 'unauthenticated',
      message: 'Missing key',
      retryable: false,
    });
    expect(toast.isVisible()).toBe(true);
    expect(shadow.querySelector('.btn-retry')).toBeNull();
    expect(shadow.querySelector('.btn-settings')).not.toBeNull();

    toast.hide();
    expect(toast.isVisible()).toBe(false);
    toast.destroy();
  });

  it('shows friendly daily-limit copy instead of huge second counts when retryAfterMs > 60_000', () => {
    let nativeLang: 'en' | 'vi' = 'en';
    const toast = createToastController({
      getNativeLang: () => nativeLang,
    });

    toast.showError({
      code: 'rate_limited',
      message: 'Daily limit reached',
      retryable: true,
      retryAfterMs: 43_200_000,
    });

    const shadow = document.getElementById(TOAST_HOST_ID)!.shadowRoot!;
    const detailEn = shadow.querySelector('.toast-detail')?.textContent ?? '';
    expect(detailEn).toBe(
      'Daily free limit reached. Add your own API key in Settings to continue now.',
    );
    expect(detailEn).not.toContain('43200s');

    nativeLang = 'vi';
    toast.resetSession();
    toast.showError({
      code: 'rate_limited',
      message: 'Daily limit reached',
      retryable: true,
      retryAfterMs: 43_200_000,
    });

    const detailVi = shadow.querySelector('.toast-detail')?.textContent ?? '';
    expect(detailVi).toBe(
      'Đã hết lượt miễn phí hôm nay. Bạn có thể dùng API key riêng trong Cài đặt để tiếp tục ngay.',
    );
    expect(detailVi).not.toContain('43200');

    toast.destroy();
  });

  it('M12: deduplicates rate_limited by burst vs daily subtype so daily-limit toast is never suppressed after burst throttle', () => {
    const toast = createToastController({
      getNativeLang: () => 'en',
    });

    // 1. Burst rate limit shown
    toast.showError({
      code: 'rate_limited',
      message: 'Burst limit',
      retryable: true,
      retryAfterMs: 8_000,
    });
    const shadow = document.getElementById(TOAST_HOST_ID)!.shadowRoot!;
    expect(toast.isVisible()).toBe(true);
    expect(shadow.querySelector('.toast-detail')?.textContent).toContain('Try again in ~8s.');

    // Dismiss burst toast
    shadow.querySelector<HTMLButtonElement>('.dismiss-btn')!.click();
    expect(toast.isVisible()).toBe(false);

    // 2. Another burst rate limit in same session stays suppressed
    toast.showError({
      code: 'rate_limited',
      message: 'Burst limit again',
      retryable: true,
      retryAfterMs: 12_000,
    });
    expect(toast.isVisible()).toBe(false);

    // 3. Daily cap rate limit (> 60s) in same session MUST still surface!
    toast.showError({
      code: 'rate_limited',
      message: 'Daily limit reached',
      retryable: true,
      retryAfterMs: 43_200_000,
    });
    expect(toast.isVisible()).toBe(true);
    expect(shadow.querySelector('.toast-detail')?.textContent).toBe(
      'Daily free limit reached. Add your own API key in Settings to continue now.',
    );

    toast.destroy();
  });

  it('renders calm Cobalt info toast via showInfo, deduplicates per session, and invokes Open Settings', () => {
    const onOpenSettings = vi.fn();
    const toast = createToastController({
      getNativeLang: () => 'en',
      onOpenSettings,
    });

    toast.showInfo('offline_daily_quota', {
      title: 'Using basic offline mode',
      detail: 'Daily free AI limit reached — common words still translate locally.',
      showSettings: true,
    });

    expect(toast.isVisible()).toBe(true);
    const shadow = document.getElementById(TOAST_HOST_ID)!.shadowRoot!;
    expect(shadow.querySelector('.toast-icon-info')).not.toBeNull();
    expect(shadow.querySelector('.toast-title')?.textContent).toBe('Using basic offline mode');
    expect(shadow.querySelector('.toast-safe')?.textContent).toBe('Your vocabulary is safe locally.');
    expect(shadow.querySelector('.btn-retry')).toBeNull();
    expect(shadow.querySelector('.btn-settings')).not.toBeNull();

    shadow.querySelector<HTMLButtonElement>('.btn-settings')!.click();
    expect(onOpenSettings).toHaveBeenCalledTimes(1);

    // Dismiss and repeat with same dedupeKey -> stays suppressed until resetSession()
    shadow.querySelector<HTMLButtonElement>('.dismiss-btn')!.click();
    expect(toast.isVisible()).toBe(false);

    toast.showInfo('offline_daily_quota', {
      title: 'Using basic offline mode',
      detail: 'Daily free AI limit reached — common words still translate locally.',
      showSettings: true,
    });
    expect(toast.isVisible()).toBe(false);

    toast.resetSession();
    toast.showInfo('offline_daily_quota', {
      title: 'Using basic offline mode',
      detail: 'Daily free AI limit reached — common words still translate locally.',
      showSettings: false,
    });
    expect(toast.isVisible()).toBe(true);
    expect(shadow.querySelector('.btn-settings')).toBeNull();

    toast.destroy();
  });

  it('renders 1-click Verify human CTA and View Inlay Pro CTA for actionable cloud errors', () => {
    const onVerifyHuman = vi.fn();
    const onOpenSettings = vi.fn();
    const onOpenAiSettings = vi.fn();
    const toast = createToastController({
      getNativeLang: () => 'en',
      onVerifyHuman,
      onOpenSettings,
      onOpenAiSettings,
    });

    toast.showError({
      code: 'forbidden',
      message: 'Turnstile required',
      retryable: false,
      action: 'verify_human',
    });

    const shadow = document.getElementById(TOAST_HOST_ID)!.shadowRoot!;
    expect(toast.isVisible()).toBe(true);
    expect(shadow.querySelector('.toast-title')?.textContent).toBe('Quick human check needed');
    const verifyBtn = shadow.querySelector<HTMLButtonElement>('.btn-verify')!;
    expect(verifyBtn.textContent).toContain('Verify human');
    verifyBtn.click();
    expect(onVerifyHuman).toHaveBeenCalledTimes(1);

    // Distinct action ('upgrade_pro') under same code ('forbidden') MUST still surface!
    toast.showError({
      code: 'forbidden',
      message: 'Inlay Pro required',
      retryable: false,
      action: 'upgrade_pro',
    });
    expect(shadow.querySelector('.toast-title')?.textContent).toBe('Inlay Pro or API key needed');
    const proBtn = shadow.querySelector<HTMLButtonElement>('.btn-settings')!;
    expect(proBtn.textContent).toContain('View Inlay Pro');
    proBtn.click();
    expect(onOpenAiSettings).toHaveBeenCalledTimes(1);

    toast.destroy();
  });
});
