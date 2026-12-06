export type ErrorCode =
  | 'invalid_request'
  | 'unauthenticated'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'rate_limited'
  | 'unavailable'
  | 'internal';

export type ErrorAction = 'verify_human' | 'upgrade_pro';

export interface FieldError {
  field: string;
  reason: string;
}

export interface InlayErrorOptions {
  retryable?: boolean;
  httpStatus?: number;
  retryAfterMs?: number;
  fields?: FieldError[];
  requestId?: string;
  action?: ErrorAction;
  cause?: unknown;
}

/**
 * A log-safe label for a caught value: the error's class name, never its message (messages can
 * echo page text, URLs or user input).
 */
export function errorName(err: unknown): string {
  return err instanceof Error ? err.name : 'UnknownError';
}

/**
 * Returns true if the error code represents a transient condition safe for bounded retries.
 */
export function isRetryableCode(code: ErrorCode): boolean {
  return code === 'rate_limited' || code === 'unavailable';
}

/**
 * Structured operational error safe to cross service-worker / UI / cloud boundaries.
 * `message` must always be safe for end-user display (no secrets, stack traces, or raw page text).
 */
export class InlayError extends Error {
  readonly code: ErrorCode;
  readonly retryable: boolean;
  readonly httpStatus?: number;
  readonly retryAfterMs?: number;
  readonly fields?: FieldError[];
  readonly requestId?: string;
  readonly action?: ErrorAction;

  constructor(code: ErrorCode, message: string, options: InlayErrorOptions = {}) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'InlayError';
    this.code = code;
    this.retryable = options.retryable ?? isRetryableCode(code);
    if (options.httpStatus !== undefined) {
      this.httpStatus = options.httpStatus;
    }
    if (options.retryAfterMs !== undefined) {
      this.retryAfterMs = options.retryAfterMs;
    }
    if (options.fields !== undefined) {
      this.fields = options.fields;
    }
    if (options.requestId !== undefined) {
      this.requestId = options.requestId;
    }
    if (options.action !== undefined) {
      this.action = options.action;
    }
  }
}

/**
 * Fatal programmer / data-integrity invariant error that always survives production builds.
 */
export class InlayInvariantError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InlayInvariantError';
  }
}

/**
 * Asserts a data-protecting invariant in both development and release builds. The message is
 * logged as is, so it must be fixed text: never interpolate a lemma, sentence or other user data.
 */
export function assertInvariant(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new InlayInvariantError(message);
  }
}
