import { describe, expect, it, vi } from 'vitest';
import {
  CLOUD_SESSION_RENEW_BLOCKED_UNTIL_KEY,
  CLOUD_SESSION_RENEW_RETRY_DELAY_MS,
  CLOUD_SESSION_RENEW_WINDOW_MS,
  CLOUD_SESSION_STORAGE_KEY,
  CloudSessionSchema,
  CloudWsdRequestSchema,
  callCloudWsd,
  clampExtensionVersion,
  ensureCloudAccessToken,
  fetchCloudQuota,
  requestAnonymousSession,
  testCloudHealth,
  verifyCloudWithTurnstile,
} from './cloud-client.js';
import { makeMemoryStorage } from '../../test-support/memory-storage.js';

describe('cloud-client & fault injection', () => {
  it('sends exact /v1/wsd wire payload and parses decisions + quota cleanly', async () => {
    let capturedUrl = '';
    let capturedAuth = '';
    let capturedBody: unknown;

    const fetchFn: typeof fetch = vi.fn(async (url, init) => {
      capturedUrl = String(url);
      capturedAuth = (init?.headers as Record<string, string>)?.authorization ?? '';
      capturedBody = JSON.parse(String(init?.body ?? '{}'));
      return new Response(
        JSON.stringify({
          decisions: [
            {
              span_id: 'b0_s0',
              status: 'replace',
              chosen_sense_id: 'river',
              confidence: 0.97,
              cache_hit: false,
            },
          ],
          quota: {
            wsd_remaining: 39,
            wsd_limit: 40,
            resets_at: '2026-11-29T00:00:00Z',
          },
        }),
        { status: 200 },
      );
    });

    const result = await callCloudWsd(
      {
        cloudBaseUrl: 'https://api.inlay.zhenzhu.app/',
        accessToken: 'jwt_anon_123',
        sourceLang: 'en',
        targetLang: 'zh',
        paragraphs: [
          {
            paragraphId: 'b0',
            anchoredText: 'He walked along the ⟦b0_s0:bank⟧.',
            spans: [
              {
                spanId: 'b0_s0',
                matchedText: 'bank',
                senses: [
                  {
                    id: 'river',
                    descriptionEn: 'land beside a river',
                    targetText: '河岸',
                    reading: 'hé àn',
                    gloss: 'riverbank',
                    isMatch: true,
                  },
                ],
              },
            ],
          },
        ],
      },
      { fetchFn },
    );

    expect(capturedUrl).toBe('https://api.inlay.zhenzhu.app/v1/wsd');
    expect(capturedAuth).toBe('Bearer jwt_anon_123');
    expect(capturedBody).toEqual({
      source_lang: 'en',
      target_lang: 'zh',
      paragraphs: [
        {
          paragraph_id: 'b0',
          anchored_text: 'He walked along the ⟦b0_s0:bank⟧.',
          spans: [
            {
              span_id: 'b0_s0',
              matched_text: 'bank',
              senses: [
                {
                  id: 'river',
                  description_en: 'land beside a river',
                  is_match: true,
                },
              ],
            },
          ],
        },
      ],
    });
    expect(result).toEqual({
      decisions: [
        {
          spanId: 'b0_s0',
          status: 'replace',
          chosenSenseId: 'river',
          confidence: 0.97,
          cacheHit: false,
        },
      ],
      quota: {
        wsdRemaining: 39,
        wsdLimit: 40,
        resetsAt: '2026-11-29T00:00:00Z',
      },
    });
  });

  it('mints and caches anonymous JWT session with 5-minute expiry buffer, and refreshes once on 401', async () => {
    const storage = makeMemoryStorage();
    let nowMs = Date.parse('2026-11-28T10:00:00Z');
    let authMintCount = 0;
    let wsdCallCount = 0;

    const fetchFn: typeof fetch = vi.fn(async (url, init) => {
      const urlStr = String(url);
      if (urlStr.endsWith('/v1/auth/anonymous')) {
        authMintCount += 1;
        const body = JSON.parse(String(init?.body ?? '{}'));
        expect(body).toEqual({
          turnstile_token: '',
          extension_version: '0.1.0',
        });
        return new Response(
          JSON.stringify({
            access_token: `jwt_anon_${authMintCount}`,
            expires_at:
              authMintCount === 1 ? '2026-11-28T10:20:00Z' : '2026-11-28T12:00:00Z',
            tier: 'free',
            daily_wsd_limit: 40,
          }),
          { status: 201 },
        );
      }

      if (urlStr.endsWith('/v1/wsd')) {
        wsdCallCount += 1;
        const authHeader = (init?.headers as Record<string, string>)?.authorization;
        if (authHeader === 'Bearer jwt_anon_1') {
          return new Response(
            JSON.stringify({
              error: {
                code: 'unauthenticated',
                message: 'Session expired or revoked.',
                retryable: false,
              },
            }),
            { status: 401 },
          );
        }
        return new Response(
          JSON.stringify({
            decisions: [
              {
                span_id: 'b0_s0',
                status: 'replace',
                chosen_sense_id: 'finance',
                confidence: 0.94,
                cache_hit: true,
              },
            ],
            quota: {
              wsd_remaining: 38,
              wsd_limit: 40,
              resets_at: '2026-11-29T00:00:00Z',
            },
          }),
          { status: 200 },
        );
      }

      return new Response('{}', { status: 404 });
    });

    // 1. First call mints anonymous session and caches it
    const token1 = await ensureCloudAccessToken(
      { baseUrl: 'http://localhost:8080', storage, extensionVersion: '0.1.0' },
      { fetchFn, nowFn: () => nowMs },
    );
    expect(token1).toBe('jwt_anon_1');
    expect(authMintCount).toBe(1);
    const saved = CloudSessionSchema.parse(storage.data[CLOUD_SESSION_STORAGE_KEY]);
    expect(saved.dailyWsdLimit).toBe(40);

    // 2. Subsequent call within validity window reuses cached token (0 extra /v1/auth/anonymous calls)
    nowMs += 10 * 60 * 1000; // 10:10:00Z, 10m left (> 5m buffer)
    const tokenCached = await ensureCloudAccessToken(
      { baseUrl: 'http://localhost:8080', storage, extensionVersion: '0.1.0' },
      { fetchFn, nowFn: () => nowMs },
    );
    expect(tokenCached).toBe('jwt_anon_1');
    expect(authMintCount).toBe(1);

    // 3. Server rejects jwt_anon_1 with 401 -> callCloudWsd refreshes once -> jwt_anon_2 succeeds
    const wsdResult = await callCloudWsd(
      {
        cloudBaseUrl: 'http://localhost:8080',
        storage,
        extensionVersion: '0.1.0',
        sourceLang: 'en',
        targetLang: 'zh',
        paragraphs: [
          {
            paragraphId: 'b0',
            anchoredText: 'Cash at the ⟦b0_s0:bank⟧.',
            spans: [
              {
                spanId: 'b0_s0',
                matchedText: 'bank',
                senses: [{ id: 'finance', descriptionEn: 'financial bank', isMatch: true }],
              },
            ],
          },
        ],
      },
      { fetchFn, nowFn: () => nowMs },
    );
    expect(authMintCount).toBe(2);
    expect(wsdCallCount).toBe(2);
    expect(wsdResult.decisions[0]?.cacheHit).toBe(true);
    expect(wsdResult.quota.wsdRemaining).toBe(38);
  });

  it('does not loop infinitely if refreshed token also gets 401', async () => {
    const storage = makeMemoryStorage();
    let wsdAttempts = 0;

    const fetchFn: typeof fetch = vi.fn(async (url) => {
      if (String(url).endsWith('/v1/auth/anonymous')) {
        return new Response(
          JSON.stringify({
            access_token: 'jwt_bad',
            expires_at: '2026-11-28T12:00:00Z',
            tier: 'free',
            daily_wsd_limit: 40,
          }),
          { status: 201 },
        );
      }
      wsdAttempts += 1;
      return new Response(
        JSON.stringify({ error: { code: 'unauthenticated', message: 'Invalid token.' } }),
        { status: 401 },
      );
    });

    await expect(
      callCloudWsd(
        {
          cloudBaseUrl: 'http://localhost:8080',
          storage,
          sourceLang: 'en',
          targetLang: 'zh',
          paragraphs: [
            {
              paragraphId: 'b0',
              anchoredText: 'Cash at the ⟦b0_s0:bank⟧.',
              spans: [
                {
                  spanId: 'b0_s0',
                  matchedText: 'bank',
                  senses: [{ id: 'finance', descriptionEn: 'financial bank', isMatch: true }],
                },
              ],
            },
          ],
        },
        { fetchFn, nowFn: () => Date.parse('2026-11-28T10:00:00Z') },
      ),
    ).rejects.toMatchObject({ code: 'unauthenticated', httpStatus: 401 });

    expect(wsdAttempts).toBe(2);
  });

  it('parses standard Cloud error JSON + Retry-After header on 429 spend-cap hit', async () => {
    const sleepFn = vi.fn(async () => {});
    const fetchFn: typeof fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          error: {
            code: 'rate_limited',
            message: 'Daily free limit reached. Switch to your own free Gemini key anytime.',
            retryable: true,
            request_id: 'req_123',
          },
        }),
        {
          status: 429,
          headers: { 'Retry-After': '3600', 'content-type': 'application/json' },
        },
      ),
    );

    await expect(
      callCloudWsd(
        {
          cloudBaseUrl: 'https://api.inlay.zhenzhu.app',
          accessToken: 'jwt_anon_123',
          sourceLang: 'en',
          targetLang: 'zh',
          paragraphs: [
            {
              paragraphId: 'p0',
              anchoredText: 'Walked by the ⟦p0_s0:bank⟧.',
              spans: [
                {
                  spanId: 'p0_s0',
                  matchedText: 'bank',
                  senses: [{ id: 'river', descriptionEn: 'riverbank', isMatch: false }],
                },
              ],
            },
          ],
        },
        { fetchFn, sleepFn },
      ),
    ).rejects.toMatchObject({
      code: 'rate_limited',
      retryAfterMs: 3_600_000,
      requestId: 'req_123',
    });
    expect(sleepFn).not.toHaveBeenCalled();
  });

  it('retries 503 with bounded backoff and surfaces 403 Turnstile failure cleanly', async () => {
    const sleepFn = vi.fn(async () => {});
    let attempts = 0;

    const retry503Fetch: typeof fetch = vi.fn(async () => {
      attempts += 1;
      if (attempts < 3) {
        return new Response(
          JSON.stringify({ error: { code: 'unavailable', message: 'Upstream busy', retryable: true } }),
          { status: 503 },
        );
      }
      return new Response(
        JSON.stringify({
          decisions: [
            {
              span_id: 'b0_s0',
              status: 'skip',
              confidence: 0.4,
              cache_hit: false,
            },
          ],
          quota: {
            wsd_remaining: 39,
            wsd_limit: 40,
            resets_at: '2026-11-29T00:00:00Z',
          },
        }),
        { status: 200 },
      );
    });

    const wsdRes = await callCloudWsd(
      {
        cloudBaseUrl: 'https://api.inlay.zhenzhu.app',
        accessToken: 'jwt_anon_123',
        sourceLang: 'en',
        targetLang: 'zh',
        paragraphs: [
          {
            paragraphId: 'b0',
            anchoredText: 'Walked by the ⟦b0_s0:bank⟧.',
            spans: [
              {
                spanId: 'b0_s0',
                matchedText: 'bank',
                senses: [{ id: 'river', descriptionEn: 'riverbank', isMatch: false }],
              },
            ],
          },
        ],
      },
      { fetchFn: retry503Fetch, sleepFn, randomFn: () => 0.5 },
    );
    expect(attempts).toBe(3);
    expect(sleepFn).toHaveBeenCalledTimes(2);
    expect(wsdRes.decisions[0]?.status).toBe('skip');

    const turnstile403Fetch: typeof fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          error: {
            code: 'forbidden',
            message: 'Turnstile verification required.',
            retryable: false,
          },
        }),
        { status: 403 },
      ),
    );

    await expect(
      requestAnonymousSession(
        {
          baseUrl: 'https://api.inlay.zhenzhu.app',
          turnstileToken: '',
          extensionVersion: '0.1.0',
        },
        { fetchFn: turnstile403Fetch },
      ),
    ).rejects.toMatchObject({
      code: 'forbidden',
      httpStatus: 403,
      retryable: false,
      action: 'verify_human',
    });
  });

  it('fetches quota and /readyz cleanly', async () => {
    const fetchFn: typeof fetch = vi.fn(async (url) => {
      if (String(url).endsWith('/readyz')) {
        return new Response(JSON.stringify({ status: 'ready' }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          tier: 'free',
          wsd_remaining: 39,
          wsd_limit: 40,
          credits: 0,
          resets_at: '2026-11-29T00:00:00Z',
        }),
        { status: 200 },
      );
    });

    const health = await testCloudHealth('https://api.inlay.zhenzhu.app/', { fetchFn });
    expect(health.ok).toBe(true);

    const quota = await fetchCloudQuota('https://api.inlay.zhenzhu.app', 'jwt_123', { fetchFn });
    expect(quota.tier).toBe('free');
    expect(quota.wsd_remaining).toBe(39);
  });

  it('regression: chunks 6 paragraphs x 8 spans (48 total spans) into 2 valid <=40-span requests and merges all 48 decisions', async () => {
    const requestSpanCounts: number[] = [];
    const requestParagraphCounts: number[] = [];

    const fetchFn: typeof fetch = vi.fn(async (_url, init) => {
      const parsedBody = CloudWsdRequestSchema.parse(JSON.parse(String(init?.body ?? '{}')));
      requestParagraphCounts.push(parsedBody.paragraphs.length);
      requestSpanCounts.push(
        parsedBody.paragraphs.reduce((sum, p) => sum + p.spans.length, 0),
      );

      const decisions = parsedBody.paragraphs.flatMap((p) =>
        p.spans.map((s) => ({
          span_id: s.span_id,
          status: 'replace' as const,
          chosen_sense_id: 'sense_a',
          confidence: 0.95,
          cache_hit: false,
        })),
      );

      const remaining = 40 - requestSpanCounts.length;
      return new Response(
        JSON.stringify({
          decisions,
          quota: {
            wsd_remaining: remaining,
            wsd_limit: 40,
            resets_at: '2026-11-29T00:00:00Z',
          },
        }),
        { status: 200 },
      );
    });

    const paragraphs = Array.from({ length: 6 }, (_, pIdx) => ({
      paragraphId: `b${pIdx}`,
      anchoredText: `Paragraph ${pIdx} text.`,
      spans: Array.from({ length: 8 }, (_, sIdx) => ({
        spanId: `b${pIdx}_s${sIdx}`,
        matchedText: 'bank',
        senses: [
          { id: 'sense_a', descriptionEn: 'financial bank', isMatch: true },
          { id: 'sense_b', descriptionEn: 'river bank', isMatch: false },
        ],
      })),
    }));

    // Verify CloudWsdRequestSchema directly rejects >40 total spans across paragraphs
    const oversizedCheck = CloudWsdRequestSchema.safeParse({
      source_lang: 'en',
      target_lang: 'zh',
      paragraphs: paragraphs.map((p) => ({
        paragraph_id: p.paragraphId,
        anchored_text: p.anchoredText,
        spans: p.spans.map((s) => ({
          span_id: s.spanId,
          matched_text: s.matchedText,
          senses: s.senses.map((sense) => ({
            id: sense.id,
            description_en: sense.descriptionEn,
            is_match: sense.isMatch,
          })),
        })),
      })),
    });
    expect(oversizedCheck.success).toBe(false);

    const result = await callCloudWsd(
      {
        cloudBaseUrl: 'https://api.inlay.zhenzhu.app',
        accessToken: 'jwt_anon_123',
        sourceLang: 'en',
        targetLang: 'zh',
        paragraphs,
      },
      { fetchFn },
    );

    expect(requestParagraphCounts).toEqual([5, 1]);
    expect(requestSpanCounts).toEqual([40, 8]);
    expect(result.decisions).toHaveLength(48);
    expect(result.decisions[0]?.spanId).toBe('b0_s0');
    expect(result.decisions[47]?.spanId).toBe('b5_s7');
    expect(result.quota.wsdRemaining).toBe(38);
  });

  it('enforces 32-char extension_version max length and verifies Turnstile session minting', async () => {
    expect(clampExtensionVersion('1.2.3-very-long-manifest-build-tag-exceeding-limit')).toHaveLength(32);
    expect(clampExtensionVersion(undefined)).toBe('0.1.0');

    await expect(
      requestAnonymousSession({
        baseUrl: 'https://api.inlay.zhenzhu.app',
        turnstileToken: 'tok_123',
        extensionVersion: 'x'.repeat(33),
      }),
    ).rejects.toMatchObject({ code: 'invalid_request' });

    const storage = makeMemoryStorage();
    const fetchFn: typeof fetch = vi.fn(async (url, init) => {
      const urlStr = String(url);
      if (urlStr.endsWith('/readyz')) {
        return new Response(JSON.stringify({ status: 'ready' }), { status: 200 });
      }
      const body = JSON.parse(String(init?.body ?? '{}'));
      expect(body).toEqual({
        turnstile_token: 'human_turnstile_tok',
        extension_version: '0.1.0-alpha.12345678901234567890',
      });
      return new Response(
        JSON.stringify({
          access_token: 'jwt_turnstile_7d',
          expires_at: '2026-12-05T10:00:00Z',
          tier: 'free',
          daily_wsd_limit: 40,
        }),
        { status: 201 },
      );
    });

    const verified = await verifyCloudWithTurnstile(
      {
        baseUrl: 'https://api.inlay.zhenzhu.app',
        turnstileToken: 'human_turnstile_tok',
        extensionVersion: '0.1.0-alpha.12345678901234567890-extra',
        storage,
      },
      { fetchFn },
    );

    expect(verified.health.ok).toBe(true);
    expect(verified.session.accessToken).toBe('jwt_turnstile_7d');
    const persisted = CloudSessionSchema.parse(storage.data[CLOUD_SESSION_STORAGE_KEY]);
    expect(persisted.accessToken).toBe('jwt_turnstile_7d');
  });

  describe('session renewal', () => {
    const baseNow = Date.parse('2026-11-28T10:00:00Z');
    const storedSession = (expiresInMs: number) => ({
      accessToken: 'jwt_old',
      expiresAt: new Date(baseNow + expiresInMs).toISOString(),
      tier: 'free',
      dailyWsdLimit: 40,
    });

    it('renews a session close to expiry without a new Turnstile mint', async () => {
      const storage = makeMemoryStorage();
      storage.data[CLOUD_SESSION_STORAGE_KEY] = storedSession(24 * 60 * 60 * 1000);
      const calls: string[] = [];
      const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        calls.push(String(url));
        expect(new Headers(init?.headers).get('authorization')).toBe('Bearer jwt_old');
        return new Response(
          JSON.stringify({
            access_token: 'jwt_new',
            expires_at: new Date(baseNow + 7 * 24 * 60 * 60 * 1000).toISOString(),
            tier: 'free',
            daily_wsd_limit: 40,
          }),
          { status: 200 },
        );
      });

      const token = await ensureCloudAccessToken(
        { baseUrl: 'http://localhost:8080', storage, extensionVersion: '0.1.0' },
        { fetchFn, nowFn: () => baseNow },
      );

      expect(token).toBe('jwt_new');
      expect(calls).toEqual(['http://localhost:8080/v1/auth/renew']);
      expect(CloudSessionSchema.parse(storage.data[CLOUD_SESSION_STORAGE_KEY]).accessToken).toBe(
        'jwt_new',
      );
    });

    it('does not renew a session with plenty of time left', async () => {
      const storage = makeMemoryStorage();
      storage.data[CLOUD_SESSION_STORAGE_KEY] = storedSession(CLOUD_SESSION_RENEW_WINDOW_MS + 60_000);
      const fetchFn = vi.fn(async () => new Response('{}', { status: 500 }));

      const token = await ensureCloudAccessToken(
        { baseUrl: 'http://localhost:8080', storage, extensionVersion: '0.1.0' },
        { fetchFn, nowFn: () => baseNow },
      );

      expect(token).toBe('jwt_old');
      expect(fetchFn).not.toHaveBeenCalled();
    });

    it.each([
      ['server refuses (90-day cap)', () =>
        new Response(
          JSON.stringify({ error: { code: 'unauthenticated', message: 'Verify again.' } }),
          { status: 401 },
        )],
      ['network failure', () => {
        throw new TypeError('Failed to fetch');
      }],
      ['malformed body', () => new Response('{"access_token": tru', { status: 200 })],
    ])('keeps the still-valid token when renewal fails: %s', async (_name, respond) => {
      const storage = makeMemoryStorage();
      const original = storedSession(60 * 60 * 1000);
      storage.data[CLOUD_SESSION_STORAGE_KEY] = original;
      const fetchFn = vi.fn(async () => respond());

      const token = await ensureCloudAccessToken(
        { baseUrl: 'http://localhost:8080', storage, extensionVersion: '0.1.0' },
        { fetchFn, nowFn: () => baseNow, sleepFn: async () => {} },
      );

      expect(token).toBe('jwt_old');
      expect(storage.data[CLOUD_SESSION_STORAGE_KEY]).toEqual(original);
    });

    describe('backoff after a failed renewal', () => {
      const expiresInMs = 60 * 60 * 1000;
      const seed = () => {
        const storage = makeMemoryStorage();
        storage.data[CLOUD_SESSION_STORAGE_KEY] = storedSession(expiresInMs);
        return storage;
      };
      const ensure = (storage: ReturnType<typeof makeMemoryStorage>, fetchFn: typeof fetch, now: number) =>
        ensureCloudAccessToken(
          { baseUrl: 'http://localhost:8080', storage, extensionVersion: '0.1.0' },
          { fetchFn, nowFn: () => now, sleepFn: async () => {} },
        );

      it('stops asking once the server refuses renewal (90-day cap)', async () => {
        const storage = seed();
        const fetchFn = vi.fn(async () =>
          new Response(JSON.stringify({ error: { code: 'unauthenticated', message: 'Verify again.' } }), {
            status: 401,
          }),
        );

        expect(await ensure(storage, fetchFn, baseNow)).toBe('jwt_old');
        expect(await ensure(storage, fetchFn, baseNow + 30 * 60 * 1000)).toBe('jwt_old');

        expect(fetchFn).toHaveBeenCalledTimes(1);
        expect(storage.data[CLOUD_SESSION_RENEW_BLOCKED_UNTIL_KEY]).toBe(baseNow + expiresInMs);
      });

      // A 400 is not a refusal of the token: an extension update can fix a version mismatch.
      it.each([400, 503])('retries a %i only after the backoff delay', async (status) => {
        const storage = seed();
        const fetchFn = vi.fn(async () => new Response('{}', { status }));

        await ensure(storage, fetchFn, baseNow);
        const callsAfterFirst = fetchFn.mock.calls.length;
        await ensure(storage, fetchFn, baseNow + CLOUD_SESSION_RENEW_RETRY_DELAY_MS - 1);
        expect(fetchFn).toHaveBeenCalledTimes(callsAfterFirst);

        await ensure(storage, fetchFn, baseNow + CLOUD_SESSION_RENEW_RETRY_DELAY_MS);
        expect(fetchFn.mock.calls.length).toBeGreaterThan(callsAfterFirst);
      });
    });
  });

  it('turns a malformed quota body into a structured retryable error', async () => {
    const fetchFn = vi.fn(async () => new Response('not json', { status: 200 }));
    await expect(
      fetchCloudQuota('http://localhost:8080', 'jwt', { fetchFn }),
    ).rejects.toMatchObject({ code: 'unavailable', retryable: true });
  });
});
