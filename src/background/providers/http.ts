import { InlayError } from '../../shared/errors.js';
import { logger } from '../../shared/logger.js';

export type FetchLike = typeof fetch;
/** Waits `ms`; rejects early when `signal` aborts so a cancelled request stops backing off. */
export type SleepLike = (ms: number, signal?: AbortSignal) => Promise<void>;

const MAX_RETRY_ATTEMPTS = 3;
const MAX_SHORT_RETRY_AFTER_MS = 5_000;
/** First retry waits about this long; each later retry doubles it (with jitter). */
const RETRY_BASE_DELAY_MS = 250;

export function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
/**
 * Parses an HTTP `Retry-After` header (integer seconds or HTTP-date) into milliseconds.
 */
export function parseRetryAfterMs(
  headerValue: string | null | undefined,
  nowMs: number = Date.now(),
): number | undefined {
  if (!headerValue) {
    return undefined;
  }
  const trimmed = headerValue.trim();
  if (!trimmed) {
    return undefined;
  }
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number.parseInt(trimmed, 10);
    return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : undefined;
  }
  const parsedDate = Date.parse(trimmed);
  if (Number.isNaN(parsedDate)) {
    return undefined;
  }
  return Math.max(0, parsedDate - nowMs);
}

function computeJitteredBackoffMs(
  attempt: number,
  baseMs: number = RETRY_BASE_DELAY_MS,
  randomFactor: number = Math.random(),
): number {
  const clampedRandom = Math.min(1, Math.max(0, randomFactor));
  return Math.round(baseMs * 2 ** Math.max(0, attempt - 1) * (0.5 + clampedRandom * 0.5));
}

export function isAbortOrTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const name = (err as { name?: string }).name;
  return name === 'AbortError' || name === 'TimeoutError';
}

export interface RetryableFetchOptions {
  provider: string;
  url: string;
  init: RequestInit;
  timeoutMs: number;
  /**
   * Whether an attempt that hit `timeoutMs` may be retried. Set `false` for paid or quota-consuming
   * calls (LLM generation, cloud WSD): the upstream may still finish and bill the timed-out attempt,
   * and each retry adds another full timeout to the user's wait. Connection failures (no response
   * at all) are still retried either way.
   */
  retryOnTimeout: boolean;
  maxAttempts?: number;
  fetchFn?: FetchLike;
  sleepFn?: SleepLike;
  randomFn?: () => number;
  nowFn?: () => number;
  onNonOkResponse?: (response: Response) => Promise<never>;
}

/** The injectable clock, sleep, randomness and fetch every provider passes through to the retry loop. */
export type HttpDeps = Pick<RetryableFetchOptions, 'fetchFn' | 'sleepFn' | 'randomFn' | 'nowFn'>;

/** Picks only the HTTP test seams from a provider's wider deps object. */
export function httpDeps(deps: HttpDeps): HttpDeps {
  return { fetchFn: deps.fetchFn, sleepFn: deps.sleepFn, randomFn: deps.randomFn, nowFn: deps.nowFn };
}

/** The caller gave up (tab closed, newer request superseded this one); retrying wastes calls. */
function cancelledError(cause: unknown): InlayError {
  return new InlayError('unavailable', 'Request was cancelled — your local data is safe.', {
    retryable: false,
    cause,
  });
}

/** Maps a final non-OK status (one that will not be retried) to the error shown to the user. */
function statusToError(status: number, retryAfterMs: number | undefined): InlayError {
  switch (status) {
    case 400:
      return new InlayError('invalid_request', 'Provider rejected the request payload.', { httpStatus: 400, retryable: false });
    case 401:
      return new InlayError('unauthenticated', 'API key is invalid or session expired.', { httpStatus: 401, retryable: false });
    case 403:
      return new InlayError('forbidden', 'Permission denied for this provider.', { httpStatus: 403, retryable: false });
    case 404:
      return new InlayError('not_found', 'Requested provider resource was not found.', { httpStatus: 404, retryable: false });
    case 429:
      return new InlayError('rate_limited', 'Rate limit reached — please wait or switch providers in Settings.', {
        httpStatus: 429,
        retryable: true,
        ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
      });
    default:
      // 408 is the provider timing out on us: worth a manual retry, but not an automatic one, since
      // the request may already have been processed.
      if (status >= 500 || status === 408) {
        return new InlayError('unavailable', 'Service temporarily unavailable — your local data is safe.', {
          httpStatus: status,
          retryable: true,
        });
      }
      if (status >= 400) {
        return new InlayError('invalid_request', 'Provider rejected the request — your local data is safe.', {
          httpStatus: status,
          retryable: false,
        });
      }
      // fetch follows redirects, so a non-OK status below 400 means the provider broke its contract.
      return new InlayError('internal', 'Provider sent an unexpected response — your local data is safe.', {
        httpStatus: status,
        retryable: false,
      });
  }
}

const NEVER_RETRIED_STATUSES: ReadonlySet<number> = new Set([400, 401, 403, 404]);

/**
 * Executes an HTTP request with explicit `AbortSignal.timeout`,
 * bounded retries (max 3 attempts) with exponential backoff + jitter on `503` and
 * transient network errors, and `Retry-After <= 5000ms` handling on `429`.
 * Never retries `400`, `401`, `403`, or `404`, stops (also mid-backoff) once the caller's own
 * signal aborts, and retries timeouts only when `retryOnTimeout` is set.
 */
export async function fetchWithBoundedRetry(options: RetryableFetchOptions): Promise<Response> {
  const fetchFn = options.fetchFn ?? fetch;
  const sleepFn = options.sleepFn ?? defaultSleep;
  const randomFn = options.randomFn ?? Math.random;
  const nowFn = options.nowFn ?? Date.now;
  const maxAttempts = Math.min(MAX_RETRY_ATTEMPTS, Math.max(1, options.maxAttempts ?? MAX_RETRY_ATTEMPTS));
  const callerSignal = options.init.signal ?? undefined;
  const sleepOrCancel = async (ms: number): Promise<void> => {
    try {
      await sleepFn(ms, callerSignal);
    } catch (err) {
      throw cancelledError(err);
    }
    if (callerSignal?.aborted) {
      throw cancelledError(callerSignal.reason);
    }
  };

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const startedAt = nowFn();
    const timeoutSignal = AbortSignal.timeout(options.timeoutMs);
    const signal = options.init.signal
      ? AbortSignal.any([options.init.signal, timeoutSignal])
      : timeoutSignal;

    let response: Response;
    try {
      response = await fetchFn(options.url, {
        ...options.init,
        signal,
      });
    } catch (err) {
      const durationMs = Math.max(0, nowFn() - startedAt);
      const callerAborted = options.init.signal?.aborted === true;
      const isTimeout = !callerAborted && (timeoutSignal.aborted || isAbortOrTimeoutError(err));

      logger.warn('provider.http_error', {
        provider: options.provider,
        attempt,
        durationMs,
        outcome: callerAborted ? 'cancelled' : isTimeout ? 'timeout' : 'network_error',
      });

      if (callerAborted) {
        throw cancelledError(err);
      }

      if (attempt < maxAttempts && (!isTimeout || options.retryOnTimeout)) {
        await sleepOrCancel(computeJitteredBackoffMs(attempt, RETRY_BASE_DELAY_MS, randomFn()));
        continue;
      }

      throw new InlayError(
        'unavailable',
        isTimeout
          ? 'Request timed out — your local data is safe.'
          : 'Network unavailable — your local data is safe.',
        { retryable: true, cause: err },
      );
    }

    const durationMs = Math.max(0, nowFn() - startedAt);
    if (response.ok) {
      logger.info('provider.http_ok', {
        provider: options.provider,
        status: response.status,
        attempt,
        durationMs,
        outcome: 'ok',
      });
      return response;
    }

    const status = response.status;
    logger.warn('provider.http_non_ok', {
      provider: options.provider,
      status,
      attempt,
      durationMs,
      outcome: 'http_error',
    });

    const retryAfterMs = status === 429 ? parseRetryAfterMs(response.headers.get('Retry-After'), nowFn()) : undefined;
    const canRetry = attempt < maxAttempts && !NEVER_RETRIED_STATUSES.has(status);
    if (canRetry && status === 429 && retryAfterMs !== undefined && retryAfterMs <= MAX_SHORT_RETRY_AFTER_MS) {
      if (retryAfterMs > 0) {
        await sleepOrCancel(retryAfterMs);
      }
      continue;
    }
    if (canRetry && status === 503) {
      await sleepOrCancel(computeJitteredBackoffMs(attempt, RETRY_BASE_DELAY_MS, randomFn()));
      continue;
    }

    if (options.onNonOkResponse) {
      await options.onNonOkResponse(response);
    }
    throw statusToError(status, retryAfterMs);
  }

  throw new InlayError('unavailable', 'Service temporarily unavailable — your local data is safe.');
}
