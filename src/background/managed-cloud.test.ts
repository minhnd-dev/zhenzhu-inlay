import 'fake-indexeddb/auto';
import {
  INLAY_CLOUD_SETTINGS,
  handleInProcess,
  openTestDb,
  saveTestSettings,
  useFreshIndexedDb,
} from '../test-support/background-harness.js';
import { describe, expect, it, vi } from 'vitest';
import {
  CLOUD_SESSION_STORAGE_KEY,
  CloudSessionSchema,
} from './providers/cloud-client.js';
import { CLOUD_QUOTA_COOLDOWN_STORAGE_KEY } from './cloud-quota-cooldown.js';


describe('Inlay Free Cloud', () => {
  useFreshIndexedDb();

  it('Free Cloud Word mode gets an anonymous session, resolves senses through /v1/wsd, shows the quota and caches; Test connection checks /readyz and the quota', async () => {
    const { db, storage } = await openTestDb();
    const fixedNow = Date.parse('2026-11-28T10:00:00.000Z');
    await saveTestSettings(storage, {
        ...INLAY_CLOUD_SETTINGS,
        cloudBaseUrl: 'https://ignored-stale-url.example.com',
        densityPercent: 25,
      });

    const calls: string[] = [];
    const fetchFn: typeof fetch = vi.fn(async (url, init) => {
      const urlStr = String(url);
      calls.push(urlStr);

      if (urlStr === 'http://127.0.0.1:8080/readyz') {
        return new Response(JSON.stringify({ status: 'ready' }), { status: 200 });
      }

      if (urlStr === 'http://127.0.0.1:8080/v1/auth/anonymous') {
        return new Response(
          JSON.stringify({
            access_token: 'jwt_managed_free_1',
            // The server issues 7-day sessions; a shorter one would trigger client-side renewal.
            expires_at: '2026-12-05T10:00:00Z',
            tier: 'free',
            daily_wsd_limit: 40,
          }),
          { status: 201 },
        );
      }

      if (urlStr === 'http://127.0.0.1:8080/v1/me/quota') {
        return new Response(
          JSON.stringify({
            tier: 'free',
            wsd_remaining: 40,
            wsd_limit: 40,
            credits: 0,
            resets_at: '2026-11-29T00:00:00Z',
          }),
          { status: 200 },
        );
      }

      if (urlStr === 'http://127.0.0.1:8080/v1/wsd') {
        expect((init?.headers as Record<string, string>)?.authorization).toBe(
          'Bearer jwt_managed_free_1',
        );
        return new Response(
          JSON.stringify({
            decisions: [
              {
                span_id: 'b0_s0',
                status: 'replace',
                chosen_sense_id: 'finance',
                confidence: 0.96,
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
      }

      return new Response('{}', { status: 404 });
    });

    const healthRes = await handleInProcess(
      { type: 'TEST_PROVIDER', payload: { mode: 'managed_free' } },
      { db, storage, fetchFn, nowFn: () => fixedNow, cloudBaseUrlOverride: 'http://127.0.0.1:8080' },
    );
    expect(healthRes.ok).toBe(true);
    if (healthRes.ok && healthRes.type === 'TEST_PROVIDER') {
      expect(healthRes.data.ok).toBe(true);
      expect(healthRes.data.capabilities).toEqual({ wsd: true, immerse: false });
      expect(healthRes.data.detail).toContain('Inlay Free Cloud (Word/Phrase WSD only)');
      expect(healthRes.data.detail).toContain('40/40 WSD left today');
    }

    const msg = {
      type: 'PROCESS_VIEWPORT' as const,
      payload: {
        pageLang: 'en' as const,
        targetLang: 'zh' as const,
        depth: 1 as const,
        style: 'literal' as const,
        level: 'none' as const,
        blocks: [
          {
            blockId: 'b0',
            text: 'She strolled into the bank and picked a crisp apple.',
          },
        ],
      },
    };

    const first = await handleInProcess(msg, {
      db,
      storage,
      fetchFn,
      nowFn: () => fixedNow,
      cloudBaseUrlOverride: 'http://127.0.0.1:8080',
    });
    expect(first.ok).toBe(true);
    if (first.ok && first.type === 'PROCESS_VIEWPORT') {
      expect(first.data.providerUsed).toBe('managed_free');
      expect(first.data.quotaHint).toBe('39/40 free WSD left today');
      const spans = first.data.blockResults[0]?.spanReplacements ?? [];
      expect(spans.map((s) => s.lemma)).toEqual(['银行', '苹果']);
      expect(spans[0]?.usedAi).toBe(true);
      expect(spans[1]?.usedAi).toBe(false);
    }
    expect(calls).toEqual([
      'http://127.0.0.1:8080/readyz',
      'http://127.0.0.1:8080/v1/auth/anonymous',
      'http://127.0.0.1:8080/v1/me/quota',
      'http://127.0.0.1:8080/v1/wsd',
    ]);

    // Second call hits L1 cache with zero extra cloud calls
    const second = await handleInProcess(msg, {
      db,
      storage,
      fetchFn,
      nowFn: () => fixedNow,
      cloudBaseUrlOverride: 'http://127.0.0.1:8080',
    });
    expect(second.ok).toBe(true);
    expect(calls).toHaveLength(4);

    db.close();
  });

  it('Test connection with a Turnstile token creates and stores a 7-day cloud session', async () => {
    const { db, storage } = await openTestDb();
    const fixedNow = Date.parse('2026-11-28T10:00:00.000Z');
    await saveTestSettings(storage, { ...INLAY_CLOUD_SETTINGS });

    let capturedTurnstileToken = '';
    const fetchFn: typeof fetch = vi.fn(async (url, init) => {
      const urlStr = String(url);
      if (urlStr === 'http://localhost:8080/readyz') {
        return new Response(JSON.stringify({ status: 'ready' }), { status: 200 });
      }
      if (urlStr === 'http://localhost:8080/v1/auth/anonymous') {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { turnstile_token?: string };
        capturedTurnstileToken = parsed.turnstile_token ?? '';
        return new Response(
          JSON.stringify({
            access_token: 'jwt_verified_7d',
            expires_at: '2026-12-05T10:00:00Z',
            tier: 'free',
            daily_wsd_limit: 40,
          }),
          { status: 201 },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const res = await handleInProcess(
      {
        type: 'TEST_PROVIDER',
        payload: {
          mode: 'managed_free',
          turnstileToken: 'cf_turnstile_solved_tok',
        },
      },
      { db, storage, fetchFn, nowFn: () => fixedNow, cloudBaseUrlOverride: 'http://localhost:8080' },
    );

    expect(res.ok).toBe(true);
    expect(capturedTurnstileToken).toBe('cf_turnstile_solved_tok');
    if (res.ok && res.type === 'TEST_PROVIDER') {
      expect(res.data.ok).toBe(true);
      expect(res.data.capabilities).toEqual({ wsd: true, immerse: false });
      expect(res.data.detail).toContain('40 WSD/day');
    }

    const stored = await storage.get(CLOUD_SESSION_STORAGE_KEY);
    const session = CloudSessionSchema.parse(stored[CLOUD_SESSION_STORAGE_KEY]);
    expect(session.accessToken).toBe('jwt_verified_7d');

    db.close();
  });

  it('a daily-quota 429 from the cloud stores a cooldown, shows dictionary words only, skips the cloud until it ends, then resumes; a short 429 is still an error', async () => {
    const { db, storage } = await openTestDb();
    let currentNow = Date.parse('2026-11-28T10:00:00.000Z');
    await saveTestSettings(storage, {
        ...INLAY_CLOUD_SETTINGS,
        densityPercent: 25,
      });
    await storage.set({
      [CLOUD_SESSION_STORAGE_KEY]: CloudSessionSchema.parse({
        accessToken: 'jwt-free-test',
        expiresAt: '2026-12-05T00:00:00.000Z',
        tier: 'free',
        dailyWsdLimit: 100,
      }),
    });

    // 1. Short burst 429 (Retry-After: 15 <= 60s) MUST NOT trigger offline fallback
    const burstFetch: typeof fetch = vi.fn(async () =>
      new Response('burst limit', { status: 429, headers: { 'Retry-After': '15' } }),
    );
    const burstRes = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 1,
          style: 'literal',
          level: 'none',
          blocks: [{ blockId: 'b0', text: 'She walked into the bank and picked a crisp apple.' }],
        },
      },
      { db, storage, fetchFn: burstFetch, sleepFn: async () => {}, nowFn: () => currentNow },
    );
    expect(burstRes.ok).toBe(true);
    if (burstRes.ok && burstRes.type === 'PROCESS_VIEWPORT') {
      expect(burstRes.data.offlineFallback).toBeUndefined();
      expect(burstRes.data.blockResults[0]?.error?.code).toBe('rate_limited');
    }
    const afterBurstCooldown = await storage.get(CLOUD_QUOTA_COOLDOWN_STORAGE_KEY);
    expect(afterBurstCooldown[CLOUD_QUOTA_COOLDOWN_STORAGE_KEY]).toBeUndefined();

    // 2. Daily-quota 429 (Retry-After: 3600 > 60s) triggers graceful $0 offline fallback
    let cloudCalls = 0;
    let cloudMode: 'daily_429' | 'ok' = 'daily_429';
    const cloudFetch: typeof fetch = vi.fn(async (url) => {
      const u = String(url);
      if (u.includes('/readyz')) {
        return new Response(JSON.stringify({ status: 'ready' }), { status: 200 });
      }
      if (u.includes('/v1/me/quota')) {
        return new Response(
          JSON.stringify({
            tier: 'free',
            wsd_remaining: 50,
            wsd_limit: 100,
            credits: 0,
            resets_at: '2026-11-29T00:00:00.000Z',
          }),
          { status: 200 },
        );
      }
      cloudCalls += 1;
      if (cloudMode === 'daily_429') {
        return new Response(
          JSON.stringify({
            error: { code: 'rate_limited', message: 'Daily limit reached', retryable: true },
          }),
          { status: 429, headers: { 'Retry-After': '3600' } },
        );
      }
      return new Response(
        JSON.stringify({
          decisions: [
            {
              span_id: 'b0_s0',
              status: 'replace',
              chosen_sense_id: 'finance',
              confidence: 0.96,
              cache_hit: false,
            },
          ],
          quota: {
            wsd_remaining: 99,
            wsd_limit: 100,
            resets_at: '2026-11-29T00:00:00.000Z',
          },
        }),
        { status: 200 },
      );
    });

    const dailyRes = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 1,
          style: 'literal',
          level: 'none',
          blocks: [{ blockId: 'b0', text: 'She walked into the bank and picked a crisp apple.' }],
        },
      },
      { db, storage, fetchFn: cloudFetch, sleepFn: async () => {}, nowFn: () => currentNow },
    );
    expect(cloudCalls).toBe(1);
    expect(dailyRes.ok).toBe(true);
    if (dailyRes.ok && dailyRes.type === 'PROCESS_VIEWPORT') {
      expect(dailyRes.data.providerUsed).toBe('local_only');
      expect(dailyRes.data.offlineFallback).toBe('daily_quota');
      expect(dailyRes.data.offlineFallbackUntilMs).toBe(currentNow + 3_600_000);
      expect(dailyRes.data.blockResults[0]?.error).toBeUndefined();
      expect(dailyRes.data.blockResults[0]?.spanReplacements?.map((s) => s.lemma)).toEqual(['苹果']);
    }

    // 3. Subsequent request during cooldown skips cloud completely (0 fetches) and still resolves monosemous words
    currentNow += 60_000;
    const duringCooldownRes = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 1,
          style: 'literal',
          level: 'none',
          blocks: [{ blockId: 'b1', text: 'She walked into the bank for a cup of coffee.' }],
        },
      },
      { db, storage, fetchFn: cloudFetch, sleepFn: async () => {}, nowFn: () => currentNow },
    );
    expect(cloudCalls).toBe(1);
    expect(duringCooldownRes.ok).toBe(true);
    if (duringCooldownRes.ok && duringCooldownRes.type === 'PROCESS_VIEWPORT') {
      expect(duringCooldownRes.data.providerUsed).toBe('local_only');
      expect(duringCooldownRes.data.offlineFallback).toBe('daily_quota');
      expect(duringCooldownRes.data.blockResults[0]?.error).toBeUndefined();
      expect(duringCooldownRes.data.blockResults[0]?.spanReplacements?.map((s) => s.lemma)).toEqual([
        '咖啡',
      ]);
    }

    // 4. After cooldown expires, original block (not polluted in L1 cache) resumes full Cloud WSD!
    currentNow += 3_600_000;
    cloudMode = 'ok';
    const resumedRes = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 1,
          style: 'literal',
          level: 'none',
          blocks: [{ blockId: 'b0', text: 'She walked into the bank and picked a crisp apple.' }],
        },
      },
      { db, storage, fetchFn: cloudFetch, sleepFn: async () => {}, nowFn: () => currentNow },
    );
    expect(cloudCalls).toBe(2);
    expect(resumedRes.ok).toBe(true);
    if (resumedRes.ok && resumedRes.type === 'PROCESS_VIEWPORT') {
      expect(resumedRes.data.providerUsed).toBe('managed_free');
      expect(resumedRes.data.offlineFallback).toBeUndefined();
      expect(resumedRes.data.blockResults[0]?.spanReplacements?.map((s) => s.lemma)).toEqual([
        '银行',
        '苹果',
      ]);
    }

    // 5. TEST_PROVIDER with wsd_remaining > 0 clears an active cooldown, and wsd_remaining === 0 persists it
    await storage.set({
      [CLOUD_QUOTA_COOLDOWN_STORAGE_KEY]: { exhaustedUntilMs: currentNow + 3_600_000 },
    });
    const testRes = await handleInProcess(
      { type: 'TEST_PROVIDER', payload: { mode: 'managed_free' } },
      { db, storage, fetchFn: cloudFetch, nowFn: () => currentNow },
    );
    expect(testRes.ok).toBe(true);
    const clearedCooldown = await storage.get(CLOUD_QUOTA_COOLDOWN_STORAGE_KEY);
    expect(clearedCooldown[CLOUD_QUOTA_COOLDOWN_STORAGE_KEY]).toBeNull();

    const zeroQuotaFetch: typeof fetch = vi.fn(async (url) => {
      if (String(url).includes('/readyz')) {
        return new Response(JSON.stringify({ status: 'ready' }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          tier: 'free',
          wsd_remaining: 0,
          wsd_limit: 100,
          credits: 0,
          resets_at: new Date(currentNow + 7_200_000).toISOString(),
        }),
        { status: 200 },
      );
    });
    const zeroQuotaTest = await handleInProcess(
      { type: 'TEST_PROVIDER', payload: { mode: 'managed_free' } },
      { db, storage, fetchFn: zeroQuotaFetch, nowFn: () => currentNow },
    );
    expect(zeroQuotaTest.ok).toBe(true);
    const persistedCooldown = await storage.get(CLOUD_QUOTA_COOLDOWN_STORAGE_KEY);
    expect(persistedCooldown[CLOUD_QUOTA_COOLDOWN_STORAGE_KEY]).toEqual({
      exhaustedUntilMs: currentNow + 7_200_000,
    });

    db.close();
  });

  it('clears a corrupted cooldown more than a day ahead instead of locking Free Cloud out', async () => {
    const { db, storage } = await openTestDb();
    const fixedNow = Date.parse('2026-11-28T10:00:00.000Z');
    await saveTestSettings(storage, {
        ...INLAY_CLOUD_SETTINGS,
        densityPercent: 25,
      });
    await storage.set({
      [CLOUD_SESSION_STORAGE_KEY]: CloudSessionSchema.parse({
        accessToken: 'jwt-free-test',
        expiresAt: '2026-12-05T00:00:00.000Z',
        tier: 'free',
        dailyWsdLimit: 100,
      }),
      [CLOUD_QUOTA_COOLDOWN_STORAGE_KEY]: {
        exhaustedUntilMs: fixedNow + 7 * 24 * 60 * 60 * 1000,
      },
    });

    const fetchFn: typeof fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          decisions: [
            {
              span_id: 'b0_s0',
              status: 'replace',
              chosen_sense_id: 'finance',
              confidence: 0.96,
              cache_hit: false,
            },
          ],
          quota: {
            wsd_remaining: 99,
            wsd_limit: 100,
            resets_at: '2026-11-29T00:00:00.000Z',
          },
        }),
        { status: 200 },
      ),
    );

    const res = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 1,
          style: 'literal',
          level: 'none',
          blocks: [{ blockId: 'b0', text: 'She walked into the bank and picked a crisp apple.' }],
        },
      },
      { db, storage, fetchFn, nowFn: () => fixedNow },
    );

    expect(res.ok).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    if (res.ok && res.type === 'PROCESS_VIEWPORT') {
      expect(res.data.providerUsed).toBe('managed_free');
      expect(res.data.offlineFallback).toBeUndefined();
    }
    const storedCooldown = await storage.get(CLOUD_QUOTA_COOLDOWN_STORAGE_KEY);
    expect(storedCooldown[CLOUD_QUOTA_COOLDOWN_STORAGE_KEY]).toBeNull();

    db.close();
  });

});
