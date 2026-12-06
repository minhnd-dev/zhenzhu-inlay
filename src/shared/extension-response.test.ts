import { describe, expect, it } from 'vitest';
import { InlayError } from './errors.js';
import { unwrapResponse } from './extension-response.js';

describe('unwrapResponse', () => {
  it('returns the data of a successful response', () => {
    expect(
      unwrapResponse({ ok: true, type: 'SAVE_SENTENCE', data: { savedId: 's1', syncStatus: 'local_only' } }),
    ).toEqual({ savedId: 's1', syncStatus: 'local_only' });
  });

  it('keeps the code, retryability and wait of a failed response', () => {
    let caught: unknown;
    try {
      unwrapResponse({
        ok: false,
        type: 'RATE_DUE_WORD',
        error: { code: 'rate_limited', message: 'Slow down.', retryable: true, retryAfterMs: 2000 },
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(InlayError);
    expect(caught).toMatchObject({ code: 'rate_limited', message: 'Slow down.', retryable: true, retryAfterMs: 2000 });
  });

  it('treats a missing response as the background being unavailable', () => {
    expect(() => unwrapResponse(undefined)).toThrow(expect.objectContaining({ code: 'unavailable', retryable: true }));
  });
});
