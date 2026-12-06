import { describe, expect, it, vi } from 'vitest';

import { InlayError } from '../../shared/errors.js';
import { defaultSleep, fetchWithBoundedRetry } from './http.js';

function timeoutError(): Error {
  const err = new Error('The operation timed out.');
  err.name = 'TimeoutError';
  return err;
}

describe('fetchWithBoundedRetry', () => {
  const base = { provider: 'test', url: 'https://example.test/x', timeoutMs: 1_000 };
  const sleepFn = vi.fn(async () => {});

  it.each([
    { retryOnTimeout: false, expectedCalls: 1 },
    { retryOnTimeout: true, expectedCalls: 3 },
  ])('timeouts are retried only when retryOnTimeout=$retryOnTimeout', async ({ retryOnTimeout, expectedCalls }) => {
    const fetchFn = vi.fn(async () => {
      throw timeoutError();
    });
    const err = await fetchWithBoundedRetry({
      ...base,
      init: { method: 'POST' },
      retryOnTimeout,
      fetchFn,
      sleepFn,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InlayError);
    expect((err as InlayError).code).toBe('unavailable');
    expect((err as InlayError).retryable).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(expectedCalls);
  });

  it('connection failures are still retried for paid calls', async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }));
    const res = await fetchWithBoundedRetry({
      ...base,
      init: { method: 'POST' },
      retryOnTimeout: false,
      fetchFn,
      sleepFn,
    });
    expect(res.status).toBe(200);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('never retries once the caller aborted, and reports it as not retryable', async () => {
    const controller = new AbortController();
    const fetchFn = vi.fn(async () => {
      controller.abort();
      const err = new Error('aborted');
      err.name = 'AbortError';
      throw err;
    });
    const err = await fetchWithBoundedRetry({
      ...base,
      init: { method: 'GET', signal: controller.signal },
      retryOnTimeout: true,
      fetchFn,
      sleepFn,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InlayError);
    expect((err as InlayError).retryable).toBe(false);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('stops backing off as soon as the caller aborts', async () => {
    const controller = new AbortController();
    const fetchFn = vi.fn(async () => new Response('', { status: 503 }));
    // The real sleep, aborted while the first backoff is pending.
    const abortingSleep = vi.fn(async (ms: number, signal?: AbortSignal) => {
      const pending = defaultSleep(ms, signal);
      controller.abort();
      await pending;
    });
    const err = await fetchWithBoundedRetry({
      ...base,
      init: { method: 'GET', signal: controller.signal },
      retryOnTimeout: true,
      fetchFn,
      sleepFn: abortingSleep,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InlayError);
    expect((err as InlayError).retryable).toBe(false);
    expect((err as InlayError).message).toContain('cancelled');
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it.each([
    { status: 400, code: 'invalid_request', retryable: false, calls: 1 },
    { status: 401, code: 'unauthenticated', retryable: false, calls: 1 },
    { status: 403, code: 'forbidden', retryable: false, calls: 1 },
    { status: 404, code: 'not_found', retryable: false, calls: 1 },
    { status: 408, code: 'unavailable', retryable: true, calls: 1 },
    { status: 409, code: 'invalid_request', retryable: false, calls: 1 },
    { status: 418, code: 'invalid_request', retryable: false, calls: 1 },
    { status: 422, code: 'invalid_request', retryable: false, calls: 1 },
    { status: 302, code: 'internal', retryable: false, calls: 1 },
    { status: 500, code: 'unavailable', retryable: true, calls: 1 },
    { status: 503, code: 'unavailable', retryable: true, calls: 3 },
  ])('maps a final $status to $code', async ({ status, code, retryable, calls }) => {
    const fetchFn = vi.fn(async () => new Response('', { status }));
    const err = await fetchWithBoundedRetry({
      ...base,
      init: { method: 'GET' },
      retryOnTimeout: true,
      fetchFn,
      sleepFn,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InlayError);
    expect((err as InlayError).code).toBe(code);
    expect((err as InlayError).retryable).toBe(retryable);
    expect(fetchFn).toHaveBeenCalledTimes(calls);
  });
});
