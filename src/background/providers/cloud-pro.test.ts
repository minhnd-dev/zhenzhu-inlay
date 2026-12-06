import { describe, expect, it, vi } from 'vitest';
import {
  CLOUD_SESSION_STORAGE_KEY,
  CloudSessionSchema,
  callCloudWsd,
  createProBillingPortal,
  deleteProAccount,
  ensureCloudAccessToken,
  logoutProSession,
  refreshProSession,
  startProCheckout,
  startProMagicLogin,
  verifyProMagicLogin,
  type CloudSession,
} from './cloud-client.js';
import { getProCloudSession, recordTrialRemaining } from '../cloud-session.js';
import type { StorageAreaLike } from '../../shared/settings.js';

const BASE_URL = 'https://api.inlay.zhenzhu.app';
const nowMs = Date.parse('2026-12-04T12:00:00Z');
const deps = (fetchFn: typeof fetch) => ({ fetchFn, nowFn: () => nowMs });

function createMemoryStorage(): StorageAreaLike & { data: Record<string, unknown> } {
  const data: Record<string, unknown> = {};
  return {
    data,
    async get(keys?: string | string[] | Record<string, unknown> | null) {
      if (typeof keys === 'string') return keys in data ? { [keys]: data[keys] } : {};
      if (Array.isArray(keys)) {
        const out: Record<string, unknown> = {};
        for (const k of keys) if (k in data) out[k] = data[k];
        return out;
      }
      return { ...data };
    },
    async set(items: Record<string, unknown>) {
      Object.assign(data, items);
    },
    async remove(keys: string | string[]) {
      for (const k of Array.isArray(keys) ? keys : [keys]) delete data[k];
    },
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

function proAuthBody(n: number, tier: 'free' | 'paid' = 'paid') {
  return {
    access_token: `pro_jwt_${n}`,
    refresh_token: `rt_${n}`,
    expires_at: '2026-12-05T12:00:00Z',
    tier,
    email: 'learner@example.com',
    daily_wsd_limit: 100,
    daily_immerse_limit: 1200,
  };
}

const refusedRefresh = () => json({ error: { code: 'unauthenticated', message: 'Signed out' } }, 401);

/** A paid account session whose access token expires at `expiresAt`. */
function accountSession(expiresAt: string, refreshToken = 'rt_1'): CloudSession {
  return {
    accessToken: 'pro_jwt_1',
    refreshToken,
    expiresAt,
    tier: 'paid',
    email: 'learner@example.com',
    dailyWsdLimit: 100,
    dailyImmerseLimit: 1200,
  };
}

function storedSession(storage: { data: Record<string, unknown> }): CloudSession | undefined {
  const parsed = CloudSessionSchema.safeParse(storage.data[CLOUD_SESSION_STORAGE_KEY]);
  return parsed.success ? parsed.data : undefined;
}

const cloud = (storage: StorageAreaLike) => ({ baseUrl: BASE_URL, storage, extensionVersion: '0.1.0' });
const NEAR_EXPIRY = '2026-12-04T13:00:00Z'; // 1h left: inside the 2h refresh window
const FRESH = '2026-12-05T12:00:00Z';

describe('Pro sign-in, checkout and billing', () => {
  it('signs in with an email code, stores the account session, and sends checkout with the token only', async () => {
    const storage = createMemoryStorage();
    const fetchFn = vi.fn<typeof fetch>(async (url) => {
      const target = String(url);
      if (target.endsWith('/v1/auth/magic/start')) {
        return json({ sent: true, expires_in_seconds: 600, dev_code: '123456' });
      }
      if (target.endsWith('/v1/auth/magic/verify')) {
        return json({
          ...proAuthBody(1),
          subscription: { status: 'active', current_period_end: '2027-01-04T00:00:00Z', cancel_at_period_end: false },
        });
      }
      if (target.endsWith('/v1/billing/checkout')) {
        return json({ checkout_id: 'chk_1', checkout_url: 'https://buy.polar.sh/chk_1' });
      }
      if (target.endsWith('/v1/billing/portal')) {
        return json({ portal_url: 'https://polar.sh/portal/p_1' });
      }
      if (target.endsWith('/v1/account')) {
        return json({ deleted: true });
      }
      return json({}, 404);
    });

    const start = await startProMagicLogin({ baseUrl: BASE_URL, email: 'learner@example.com' }, deps(fetchFn));
    expect(start).toEqual({ sent: true, expiresInSeconds: 600, devCode: '123456' });

    const verified = await verifyProMagicLogin(
      { baseUrl: BASE_URL, email: 'learner@example.com', code: '123456', storage },
      deps(fetchFn),
    );
    expect(verified.tier).toBe('paid');
    expect(storedSession(storage)?.refreshToken).toBe('rt_1');

    const checkout = await startProCheckout(
      { baseUrl: BASE_URL, plan: 'annual', accessToken: verified.accessToken },
      deps(fetchFn),
    );
    expect(checkout.checkoutUrl).toBe('https://buy.polar.sh/chk_1');
    const checkoutInit = fetchFn.mock.calls.find(([u]) => String(u).endsWith('/v1/billing/checkout'))?.[1];
    expect(JSON.parse(String(checkoutInit?.body))).toEqual({ plan: 'annual' });
    expect(new Headers(checkoutInit?.headers).get('authorization')).toBe('Bearer pro_jwt_1');

    const portal = await createProBillingPortal(
      { baseUrl: BASE_URL, accessToken: verified.accessToken },
      deps(fetchFn),
    );
    expect(portal.portalUrl).toBe('https://polar.sh/portal/p_1');

    await deleteProAccount({ baseUrl: BASE_URL, accessToken: verified.accessToken, storage }, deps(fetchFn));
    expect(storage.data[CLOUD_SESSION_STORAGE_KEY]).toBeUndefined();
  });
});

describe('logoutProSession', () => {
  it('signs out on this device even when Inlay Cloud cannot be reached', async () => {
    const storage = createMemoryStorage();
    storage.data[CLOUD_SESSION_STORAGE_KEY] = accountSession(FRESH);
    const fetchFn = vi.fn<typeof fetch>(async () => {
      throw new TypeError('Failed to fetch');
    });

    await expect(
      logoutProSession({ baseUrl: BASE_URL, accessToken: 'pro_jwt_1', storage }, deps(fetchFn)),
    ).resolves.toBeUndefined();
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(storage.data[CLOUD_SESSION_STORAGE_KEY]).toBeUndefined();
  });
});

describe('refreshProSession', () => {
  it('shares one request between concurrent refreshes of the same token', async () => {
    const storage = createMemoryStorage();
    storage.data[CLOUD_SESSION_STORAGE_KEY] = accountSession(NEAR_EXPIRY);
    let release: () => void = () => {};
    const answered = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetchFn = vi.fn<typeof fetch>(async () => {
      await answered;
      return json(proAuthBody(2));
    });

    const first = refreshProSession({ baseUrl: BASE_URL, refreshToken: 'rt_1', storage }, deps(fetchFn));
    const second = refreshProSession({ baseUrl: BASE_URL, refreshToken: 'rt_1', storage }, deps(fetchFn));
    release();
    const [a, b] = await Promise.all([first, second]);

    // A second request with rt_1 would look like a leaked token to the server and end the session.
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(a.refreshToken).toBe('rt_2');
    expect(b).toBe(a);
    expect(storedSession(storage)?.refreshToken).toBe('rt_2');
  });

  it('does not bring back a session that was signed out while the refresh was on the wire', async () => {
    const storage = createMemoryStorage();
    storage.data[CLOUD_SESSION_STORAGE_KEY] = accountSession(NEAR_EXPIRY);
    const fetchFn = vi.fn<typeof fetch>(async () => {
      await storage.remove?.(CLOUD_SESSION_STORAGE_KEY); // the user signs out meanwhile
      return json(proAuthBody(2));
    });

    await refreshProSession({ baseUrl: BASE_URL, refreshToken: 'rt_1', storage }, deps(fetchFn));

    expect(storage.data[CLOUD_SESSION_STORAGE_KEY]).toBeUndefined();
  });

  it('keeps a newer sign-in when a refresh of the old session is refused', async () => {
    const storage = createMemoryStorage();
    storage.data[CLOUD_SESSION_STORAGE_KEY] = accountSession(NEAR_EXPIRY, 'rt_old');
    const newer = accountSession(FRESH, 'rt_new');
    const fetchFn = vi.fn<typeof fetch>(async () => {
      storage.data[CLOUD_SESSION_STORAGE_KEY] = newer; // a new sign-in finishes meanwhile
      return refusedRefresh();
    });

    await expect(
      refreshProSession({ baseUrl: BASE_URL, refreshToken: 'rt_old', storage }, deps(fetchFn)),
    ).rejects.toMatchObject({ code: 'unauthenticated' });

    expect(storedSession(storage)?.refreshToken).toBe('rt_new');
  });

  it('clears the stored session when the server refuses the refresh token', async () => {
    const storage = createMemoryStorage();
    storage.data[CLOUD_SESSION_STORAGE_KEY] = accountSession(NEAR_EXPIRY);
    const fetchFn = vi.fn<typeof fetch>(async () => refusedRefresh());

    await expect(
      refreshProSession({ baseUrl: BASE_URL, refreshToken: 'rt_1', storage }, deps(fetchFn)),
    ).rejects.toMatchObject({ code: 'unauthenticated' });

    expect(storage.data[CLOUD_SESSION_STORAGE_KEY]).toBeUndefined();
  });
});

describe('ensureCloudAccessToken with an account session', () => {
  it('uses the account token while it has more than the refresh window left', async () => {
    const storage = createMemoryStorage();
    storage.data[CLOUD_SESSION_STORAGE_KEY] = accountSession(FRESH);
    const fetchFn = vi.fn<typeof fetch>();

    const token = await ensureCloudAccessToken(cloud(storage), deps(fetchFn));

    expect(token).toBe('pro_jwt_1');
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('refreshes the account session on a forced refresh instead of replacing it with an anonymous one', async () => {
    const storage = createMemoryStorage();
    storage.data[CLOUD_SESSION_STORAGE_KEY] = accountSession(FRESH);
    const fetchFn = vi.fn<typeof fetch>(async (url) =>
      String(url).endsWith('/v1/auth/refresh') ? json(proAuthBody(2)) : json({}, 404),
    );

    const token = await ensureCloudAccessToken({ ...cloud(storage), forceRefresh: true }, deps(fetchFn));

    expect(token).toBe('pro_jwt_2');
    expect(fetchFn.mock.calls.map(([u]) => new URL(String(u)).pathname)).toEqual(['/v1/auth/refresh']);
    expect(storedSession(storage)?.refreshToken).toBe('rt_2');
  });

  it('keeps the current token when the refresh fails for a network reason and the token still works', async () => {
    const storage = createMemoryStorage();
    storage.data[CLOUD_SESSION_STORAGE_KEY] = accountSession(NEAR_EXPIRY);
    const fetchFn = vi.fn<typeof fetch>(async () => {
      throw new TypeError('Failed to fetch');
    });

    const token = await ensureCloudAccessToken(cloud(storage), { ...deps(fetchFn), sleepFn: async () => {} });

    expect(token).toBe('pro_jwt_1');
    expect(storedSession(storage)?.refreshToken).toBe('rt_1');
  });

  it('falls back to an anonymous session only after the server ends the account session', async () => {
    const storage = createMemoryStorage();
    storage.data[CLOUD_SESSION_STORAGE_KEY] = accountSession(NEAR_EXPIRY);
    const fetchFn = vi.fn<typeof fetch>(async (url) =>
      String(url).endsWith('/v1/auth/refresh')
        ? refusedRefresh()
        : json({ access_token: 'anon_jwt', expires_at: '2026-12-11T12:00:00Z', tier: 'free', daily_wsd_limit: 100 }),
    );

    const token = await ensureCloudAccessToken(cloud(storage), deps(fetchFn));

    expect(token).toBe('anon_jwt');
    expect(storedSession(storage)?.refreshToken).toBeUndefined();
  });

  it('answers a WSD 401 by refreshing the account session and retrying once', async () => {
    const storage = createMemoryStorage();
    storage.data[CLOUD_SESSION_STORAGE_KEY] = accountSession(FRESH);
    const wsdTokens: string[] = [];
    const fetchFn = vi.fn<typeof fetch>(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === '/v1/auth/refresh') return json(proAuthBody(2));
      if (path === '/v1/wsd') {
        const token = new Headers(init?.headers).get('authorization') ?? '';
        wsdTokens.push(token);
        if (token === 'Bearer pro_jwt_1') {
          return json({ error: { code: 'unauthenticated', message: 'Session ended' } }, 401);
        }
        return json({
          decisions: [{ span_id: 's1', status: 'skip', confidence: 0.4, cache_hit: false }],
          quota: { wsd_remaining: 9, wsd_limit: 10, resets_at: '2026-12-05T00:00:00Z' },
        });
      }
      return json({}, 404);
    });

    const result = await callCloudWsd(
      {
        cloudBaseUrl: BASE_URL,
        storage,
        extensionVersion: '0.1.0',
        sourceLang: 'zh',
        targetLang: 'en',
        paragraphs: [
          {
            paragraphId: 'p1',
            anchoredText: '我[[s1|行]]',
            spans: [
              {
                spanId: 's1',
                matchedText: '行',
                senses: [
                  { id: 'a', descriptionEn: 'to walk', isMatch: true },
                  { id: 'b', descriptionEn: 'row', isMatch: false },
                ],
              },
            ],
          },
        ],
      },
      deps(fetchFn),
    );

    expect(result.decisions).toHaveLength(1);
    expect(wsdTokens).toEqual(['Bearer pro_jwt_1', 'Bearer pro_jwt_2']);
    expect(fetchFn.mock.calls.some(([u]) => String(u).endsWith('/v1/auth/anonymous'))).toBe(false);
  });
});

describe('getProCloudSession', () => {
  it.each([
    {
      name: 'a fresh paid session is active without a request',
      session: accountSession(FRESH),
      refresh: undefined,
      want: { status: 'active', accessToken: 'pro_jwt_1' },
    },
    {
      name: 'a refresh that shows the plan ended answers not_pro',
      session: accountSession(NEAR_EXPIRY),
      refresh: () => json(proAuthBody(2, 'free')),
      want: { status: 'not_pro' },
    },
    {
      name: 'a refresh that shows a new purchase answers active',
      session: { ...accountSession(NEAR_EXPIRY), tier: 'free' as const },
      refresh: () => json(proAuthBody(2, 'paid')),
      want: { status: 'active', accessToken: 'pro_jwt_2' },
    },
    {
      name: 'a refused refresh answers signed_out',
      session: accountSession(NEAR_EXPIRY),
      refresh: refusedRefresh,
      want: { status: 'signed_out' },
    },
    {
      name: 'an unreachable server with a still-working token keeps it',
      session: accountSession(NEAR_EXPIRY),
      refresh: () => json({ error: { code: 'unavailable', message: 'down' } }, 503),
      want: { status: 'active', accessToken: 'pro_jwt_1' },
    },
    {
      name: 'an unreachable server with an expired token answers unreachable, not signed_out',
      session: accountSession('2026-12-04T11:00:00Z'),
      refresh: () => json({ error: { code: 'unavailable', message: 'down' } }, 503),
      want: { status: 'unreachable' },
    },
  ])('$name', async ({ session, refresh, want }) => {
    const storage = createMemoryStorage();
    storage.data[CLOUD_SESSION_STORAGE_KEY] = session;
    const fetchFn = vi.fn<typeof fetch>(async () => (refresh ? refresh() : json({}, 404)));

    const got = await getProCloudSession(cloud(storage), { ...deps(fetchFn), sleepFn: async () => {} });

    expect(got).toEqual(want);
    if (!refresh) expect(fetchFn).not.toHaveBeenCalled();
  });

  it('accepts a development Pro token that has no account behind it', async () => {
    const storage = createMemoryStorage();
    const { refreshToken: _none, ...devSession } = accountSession(FRESH);
    storage.data[CLOUD_SESSION_STORAGE_KEY] = devSession;

    const got = await getProCloudSession(cloud(storage), deps(vi.fn<typeof fetch>()));

    expect(got).toEqual({ status: 'active', accessToken: 'pro_jwt_1' });
  });
});

describe('Sentence trial session', () => {
  it('reads the allowance from a Free account and keeps the smallest concurrent balance', async () => {
    const storage = createMemoryStorage();
    const fetchFn = vi.fn<typeof fetch>(async () => json({
      ...proAuthBody(1, 'free'),
      trial_immerse_remaining: 10,
      trial_immerse_limit: 10,
    }));
    await verifyProMagicLogin(
      { baseUrl: BASE_URL, email: 'learner@example.com', code: '123456', storage },
      deps(fetchFn),
    );

    expect(await getProCloudSession(cloud(storage), deps(fetchFn))).toMatchObject({
      status: 'trial',
      remaining: 10,
    });

    await Promise.all([
      recordTrialRemaining(cloud(storage), 'rt_1', 0, 10),
      recordTrialRemaining(cloud(storage), 'rt_1', 4, 10),
    ]);
    expect(storedSession(storage)?.trialImmerseRemaining).toBe(0);
    expect(await getProCloudSession(cloud(storage), deps(fetchFn))).toEqual({ status: 'not_pro' });

    await storage.set({ [CLOUD_SESSION_STORAGE_KEY]: accountSession(FRESH, 'rt_2') });
    await recordTrialRemaining(cloud(storage), 'rt_1', 2, 10);
    expect(storedSession(storage)).toMatchObject({ tier: 'paid', refreshToken: 'rt_2' });
    expect(storedSession(storage)?.trialImmerseRemaining).toBeUndefined();
  });
});
