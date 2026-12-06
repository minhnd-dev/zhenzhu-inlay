import { InlayError, isRetryableCode } from '../shared/errors.js';
import {
  type BlockTransformError, type ExtensionMessage,
  type ExtensionResponse
} from '../shared/types.js';

export function toBlockTransformError(err: unknown): BlockTransformError {
  if (err instanceof InlayError) {
    return {
      code: err.code,
      message: err.message,
      retryable: err.retryable,
      ...(err.retryAfterMs !== undefined ? { retryAfterMs: err.retryAfterMs } : {}),
      ...(err.action !== undefined ? { action: err.action } : {}),
    };
  }
  return {
    code: 'unavailable',
    message: 'Something went wrong while processing this block — your local data is safe.',
    retryable: true,
  };
}

export function toExtensionErrorResponse<T extends ExtensionMessage['type']>(
  err: unknown,
  type?: T,
): ExtensionResponse<T> {
  if (err instanceof InlayError) {
    return {
      ok: false,
      ...(type !== undefined ? { type } : {}),
      error: {
        code: err.code,
        message: err.message,
        retryable: err.retryable,
        ...(err.retryAfterMs !== undefined ? { retryAfterMs: err.retryAfterMs } : {}),
      },
    };
  }
  return {
    ok: false,
    ...(type !== undefined ? { type } : {}),
    error: {
      code: 'internal',
      message: 'Something went wrong on our side — your local data is safe.',
      retryable: isRetryableCode('internal'),
    },
  };
}
