import { InlayError } from './errors.js';
import { type ExtensionMessage, type ExtensionResponse, type ExtensionResponseDataByType } from './types.js';

/**
 * The data of a background response, or the background's error as an InlayError with its code,
 * retryability and wait intact, so callers can decide what to show by `code`.
 * A missing response means the service worker went away mid-call (often an extension update).
 */
export function unwrapResponse<T extends ExtensionMessage['type']>(
  response: ExtensionResponse<T> | undefined,
): ExtensionResponseDataByType[T] {
  if (response === undefined) {
    throw new InlayError('unavailable', 'Inlay did not answer. Reload the page and try again.');
  }
  if (response.ok) {
    return response.data;
  }
  const { code, message, retryable, retryAfterMs } = response.error;
  throw new InlayError(code, message, {
    retryable,
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
  });
}
