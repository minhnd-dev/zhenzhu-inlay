import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import {
  handleInProcess,
  INLAY_CLOUD_SETTINGS,
  openTestDb,
  ownLlmSettings,
  saveTestSettings,
  useFreshIndexedDb,
} from "../test-support/background-harness.js";
import { addKnownWord } from "../shared/db.js";
import type { MessageOf } from "./handlers/context.js";
import { CLOUD_SESSION_STORAGE_KEY } from "./providers/cloud-client.js";

type ViewportMessage = MessageOf<"PROCESS_VIEWPORT">;

const CLEF_URL =
  "https://api.cloudflare.com/client/v4/accounts/0123456789abcdef0123456789abcdef/ai/run/@cf/cloudflare/clef-flash";

const wordPayload = (blockId: string, text: string): ViewportMessage => ({
  type: "PROCESS_VIEWPORT",
  payload: {
    pageLang: "en",
    targetLang: "zh",
    depth: 1,
    style: "literal",
    level: "hsk2",
    blocks: [{ blockId, text }],
  },
});

const sentencePayload = (blockId: string, text: string): ViewportMessage => ({
  type: "PROCESS_VIEWPORT",
  payload: {
    pageLang: "en",
    targetLang: "zh",
    depth: 3,
    style: "simplify",
    level: "hsk2",
    blocks: [{ blockId, text }],
  },
});

const translatedJson = (id: string) =>
  JSON.stringify({
    results: [
      {
        id,
        translated: "她去了银行。",
        tokens: [
          { surface: "银行", lemma: "银行", reading: "yínháng", gloss: "bank" },
        ],
      },
    ],
  });

function spanIdsInPrompt(prompt: string): string[] {
  return Array.from(prompt.matchAll(/"spanId":"([^"]+)"/g), (m) => m[1] ?? "");
}

describe("Flexible models: word sense by a decision model or an LLM", () => {
  useFreshIndexedDb();

  it("sends word senses to a System One endpoint in its own dialect and unwraps the Cloudflare envelope", async () => {
    const { db, storage } = await openTestDb();
    await saveTestSettings(storage, {
      wordSenseProvider: "system_one",
      systemOneUrl: CLEF_URL,
      translationProvider: "openai",
      apiKeys: { openai: "sk-openai-llm", system_one: "cf-token" },
      densityPercent: 25,
    });

    const calls: Array<{
      url: string;
      auth: string | undefined;
      body: Record<string, unknown>;
    }> = [];
    const fetchFn = vi.fn<typeof fetch>(async (url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<
        string,
        unknown
      >;
      calls.push({ url: String(url), auth: headers.authorization, body });
      const questions = (body.questions ?? {}) as Record<string, unknown>;
      const answers = Object.fromEntries(
        Object.keys(questions).map((id) => [
          id,
          { type: "choice", choice: "finance", confidence: 0.9 },
        ]),
      );
      return new Response(
        JSON.stringify({
          result: { answers, usage: { input_tokens: 200 } },
          success: true,
          errors: [],
        }),
        { status: 200 },
      );
    });

    const res = await handleInProcess(
      wordPayload("b0", "She walked into the city bank."),
      {
        db,
        storage,
        fetchFn,
      },
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(CLEF_URL);
    expect(calls[0]?.auth).toBe("Bearer cf-token");
    expect(calls[0]?.body.model).toBe("clef-flash");
    expect(typeof calls[0]?.body.state).toBe("string");
    expect(calls[0]?.body).not.toHaveProperty("input");
    expect(res.ok).toBe(true);
    if (res.ok && res.type === "PROCESS_VIEWPORT") {
      expect(
        res.data.blockResults[0]?.spanReplacements?.map((s) => s.lemma),
      ).toContain("银行");
    }
    db.close();
  });

  it("with a Gemini LLM for word sense, it decides word senses itself and never calls Decisions", async () => {
    const { db, storage } = await openTestDb();
    await saveTestSettings(storage, {
      ...ownLlmSettings("gemini", "AIzaLlmOnly123456"),
      densityPercent: 25,
    });

    const urls: string[] = [];
    const fetchFn = vi.fn<typeof fetch>(async (url, init) => {
      urls.push(String(url));
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        contents?: Array<{ parts: Array<{ text: string }> }>;
      };
      const prompt = body.contents?.[0]?.parts[0]?.text ?? "";
      const decisions = spanIdsInPrompt(prompt).map((spanId) => ({
        spanId,
        status: "replace",
        chosenSenseId: "finance",
        confidence: 0.93,
      }));
      return new Response(
        JSON.stringify({
          candidates: [
            { content: { parts: [{ text: JSON.stringify({ decisions }) }] } },
          ],
        }),
        { status: 200 },
      );
    });

    const res = await handleInProcess(
      wordPayload("b0", "She walked into the city bank."),
      {
        db,
        storage,
        fetchFn,
      },
    );

    expect(urls.some((u) => u.includes("/decisions"))).toBe(false);
    expect(urls[0]).toContain(":generateContent");
    expect(res.ok).toBe(true);
    if (res.ok && res.type === "PROCESS_VIEWPORT") {
      expect(res.data.blockResults[0]?.error).toBeUndefined();
      expect(
        res.data.blockResults[0]?.spanReplacements?.map((s) => s.lemma),
      ).toContain("银行");
    }
    db.close();
  });

  it("with an LLM for word sense, Sentence mode picks sentences locally even when a decision key is saved", async () => {
    const { db, storage } = await openTestDb();
    await saveTestSettings(storage, {
      ...ownLlmSettings("deepseek", "sk-deepseek"),
      // A saved Gemini key does not matter: triage follows the word-sense provider.
      apiKeys: { deepseek: "sk-deepseek", gemini: "AIzaStillSaved123" },
    });

    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchFn = vi.fn<typeof fetch>(async (url, init) => {
      calls.push({
        url: String(url),
        body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
      });
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: translatedJson("b0_s0") } }],
        }),
        { status: 200 },
      );
    });

    const res = await handleInProcess(
      sentencePayload("b0", "She went to the downtown bank earlier today."),
      { db, storage, fetchFn },
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://api.deepseek.com/v1/chat/completions");
    expect(calls[0]?.body.model).toBe("deepseek-flash");
    expect(calls[0]?.body.thinking).toEqual({ type: "disabled" });
    expect(res.ok).toBe(true);
    if (res.ok && res.type === "PROCESS_VIEWPORT") {
      expect(
        res.data.blockResults[0]?.sentenceTransforms?.[0]?.targetSentence,
      ).toBe("她去了银行。");
    }
    db.close();
  });
});

describe("Inlay Pro: Sentence mode through /v1/immerse", () => {
  useFreshIndexedDb();

  async function storeSession(
    storage: Awaited<ReturnType<typeof openTestDb>>["storage"],
    tier: "free" | "paid",
  ): Promise<void> {
    await storage.set({
      [CLOUD_SESSION_STORAGE_KEY]: {
        accessToken: `${tier}-token`,
        expiresAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
        tier,
        dailyWsdLimit: 100,
      },
    });
  }

  it("translates with the stored Pro session, triaging locally, and never mints a new session", async () => {
    const { db, storage } = await openTestDb();
    await saveTestSettings(storage, {
      ...INLAY_CLOUD_SETTINGS,
      nativeLang: "vi",
    });
    await storeSession(storage, "paid");
    await addKnownWord(db, {
      targetLang: "zh",
      lemma: "她",
      source: "preset",
      addedAt: 1,
    });

    const calls: Array<{
      url: string;
      auth: string | undefined;
      body: Record<string, unknown>;
    }> = [];
    const fetchFn = vi.fn<typeof fetch>(async (url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<
        string,
        unknown
      >;
      calls.push({ url: String(url), auth: headers.authorization, body });
      const sentences = (body.sentences ?? []) as Array<{ id: string }>;
      return new Response(
        JSON.stringify({
          results: [
            ...sentences.map((s) => ({
              id: s.id,
              translated: "她去了银行。",
              tokens: [
                {
                  surface: "银行",
                  lemma: "银行",
                  reading: "yínháng",
                  gloss: "ngân hàng",
                },
              ],
            })),
            { id: "not_sent", translated: "x", tokens: [] },
          ],
          quota: {
            immerse_remaining: 299,
            immerse_limit: 300,
            resets_at: "2026-12-04T00:00:00Z",
          },
        }),
        { status: 200 },
      );
    });

    const res = await handleInProcess(
      sentencePayload("b0", "She went to the downtown bank earlier today."),
      { db, storage, fetchFn },
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://api.inlay.zhenzhu.app/v1/immerse");
    expect(calls[0]?.auth).toBe("Bearer paid-token");
    expect(calls[0]?.body).toMatchObject({
      source_lang: "en",
      target_lang: "zh",
      gloss_lang: "vi",
      style: "simplify",
      level: "hsk2",
      sentences: [
        { id: "b0_s0", text: "She went to the downtown bank earlier today." },
      ],
    });
    if (!res.ok || res.type !== "PROCESS_VIEWPORT")
      throw new Error("expected a viewport result");
    expect(res.data.providerUsed).toBe("managed_free");
    // The result for an id we did not send is dropped.
    expect(
      res.data.blockResults[0]?.sentenceTransforms?.map((t) => t.sentenceId),
    ).toEqual(["b0_s0"]);
    db.close();
  });

  it("refuses Sentence mode for a Free cloud session before any request", async () => {
    const { db, storage } = await openTestDb();
    await saveTestSettings(storage, { ...INLAY_CLOUD_SETTINGS, densityPercent: 20 });
    await storeSession(storage, "free");
    const fetchFn = vi.fn<typeof fetch>();

    const res = await handleInProcess(
      sentencePayload("b0", "She went to the downtown bank earlier today."),
      { db, storage, fetchFn },
    );

    if (!res.ok || res.type !== "PROCESS_VIEWPORT")
      throw new Error("expected a viewport result");
    expect(res.data.blockResults[0]?.error?.code).toBe("forbidden");
    expect(fetchFn).not.toHaveBeenCalled();
    db.close();
  });

  it("asks a Pro user whose sign-in ended to sign in again, not to buy Pro", async () => {
    const { db, storage } = await openTestDb();
    await saveTestSettings(storage, { ...INLAY_CLOUD_SETTINGS, densityPercent: 20 });
    await storage.set({
      [CLOUD_SESSION_STORAGE_KEY]: {
        accessToken: "paid-token",
        refreshToken: "ended-refresh-token",
        expiresAt: new Date(Date.now() - 1000).toISOString(),
        tier: "paid",
        dailyWsdLimit: 0,
      },
    });
    // The server refuses the refresh token: the session was signed out elsewhere.
    const fetchFn = vi.fn<typeof fetch>(async () =>
      new Response(
        JSON.stringify({ error: { code: "unauthenticated", message: "Sign in again." } }),
        { status: 401, headers: { "Content-Type": "application/json" } },
      ),
    );

    const res = await handleInProcess(
      sentencePayload("b0", "She went to the downtown bank earlier today."),
      { db, storage, fetchFn },
    );

    if (!res.ok || res.type !== "PROCESS_VIEWPORT")
      throw new Error("expected a viewport result");
    const error = res.data.blockResults[0]?.error;
    expect(error?.code).toBe("unauthenticated");
    expect(error?.message).toMatch(/Sign in again/);
    const calledUrls = fetchFn.mock.calls.map(([url]) => String(url));
    expect(calledUrls.every((url) => url.endsWith("/v1/auth/refresh"))).toBe(true);
    const left = await storage.get(CLOUD_SESSION_STORAGE_KEY);
    expect(left[CLOUD_SESSION_STORAGE_KEY] ?? undefined).toBeUndefined();
    db.close();
  });

  it("shows the Pro daily limit on the block and does not send the rest of the pass", async () => {
    const { db, storage } = await openTestDb();
    await saveTestSettings(storage, { ...INLAY_CLOUD_SETTINGS, densityPercent: 20 });
    await storeSession(storage, "paid");

    const fetchFn = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            error: {
              code: "rate_limited",
              message: "You've used today's 300 Sentence translations.",
              retryable: true,
              request_id: "req_1",
            },
          }),
          { status: 429, headers: { "Retry-After": "36000" } },
        ),
    );

    const res = await handleInProcess(
      {
        type: "PROCESS_VIEWPORT",
        payload: {
          pageLang: "en",
          targetLang: "zh",
          depth: 4,
          style: "literal",
          level: "hsk2",
          blocks: [
            {
              blockId: "b0",
              text:
                "She went to the downtown bank earlier today. He bought fresh apples at the busy market. " +
                "They walked slowly along the quiet river after lunch. We read the long letter from our old friend.",
            },
            {
              blockId: "b1",
              text: "Another block of text that would need a second call to translate.",
            },
          ],
        },
      },
      { db, storage, fetchFn, sleepFn: async () => {} },
    );

    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(res.ok).toBe(true);
    if (res.ok && res.type === "PROCESS_VIEWPORT") {
      expect(res.data.blockResults[0]?.error?.code).toBe("rate_limited");
      expect(res.data.blockResults[1]?.error?.code).toBe("rate_limited");
    }
    db.close();
  });
});

describe("Mixed sections", () => {
  useFreshIndexedDb();

  it("Inlay Pro translates while Gemini Decisions on the user's key picks the sentences", async () => {
    const { db, storage } = await openTestDb();
    await saveTestSettings(storage, {
      wordSenseProvider: "gemini_decision",
      translationProvider: "inlay_cloud",
      apiKeys: { gemini: "AIzaTriageKey123" },
    });
    await storage.set({
      [CLOUD_SESSION_STORAGE_KEY]: {
        accessToken: "paid-token",
        expiresAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
        tier: "paid",
        dailyWsdLimit: 100,
      },
    });

    const urls: string[] = [];
    const fetchFn = vi.fn<typeof fetch>(async (url, init) => {
      urls.push(String(url));
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        questions?: Record<string, unknown>;
        sentences?: Array<{ id: string }>;
      };
      if (String(url).includes("/decisions")) {
        const answers = Object.fromEntries(
          Object.keys(body.questions ?? {}).map((id) => [
            id,
            { type: "score", score: 4, confidence: 0.95 },
          ]),
        );
        return new Response(JSON.stringify({ answers }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          results: (body.sentences ?? []).map((s) => ({
            id: s.id,
            translated: "她去了银行。",
            tokens: [{ surface: "银行", lemma: "银行", reading: "yínháng", gloss: "bank" }],
          })),
          quota: { immerse_remaining: 299, immerse_limit: 300, resets_at: "2026-12-04T00:00:00Z" },
        }),
        { status: 200 },
      );
    });

    const res = await handleInProcess(
      sentencePayload("b0", "She went to the downtown bank earlier today."),
      { db, storage, fetchFn },
    );

    expect(urls[0]).toContain("/decisions");
    expect(urls[1]).toBe("https://api.inlay.zhenzhu.app/v1/immerse");
    if (!res.ok || res.type !== "PROCESS_VIEWPORT")
      throw new Error("expected a viewport result");
    expect(res.data.blockResults[0]?.sentenceTransforms?.[0]?.triageScore).toBe(4);
    db.close();
  });

  it("Inlay Cloud picks word senses while the user's DeepSeek key translates phrases", async () => {
    const { db, storage } = await openTestDb();
    await saveTestSettings(storage, {
      ...INLAY_CLOUD_SETTINGS,
      translationProvider: "deepseek",
      apiKeys: { deepseek: "sk-ds-phrase" },
      depth: 2,
    });
    const urls: string[] = [];
    const fetchFn = vi.fn<typeof fetch>(async (url) => {
      urls.push(String(url));
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify({ results: [] }) } }] }),
        { status: 200 },
      );
    });

    const res = await handleInProcess(
      {
        type: "PROCESS_VIEWPORT",
        payload: {
          pageLang: "en",
          targetLang: "zh",
          depth: 2,
          style: "literal",
          level: "hsk2",
          blocks: [{ blockId: "b0", text: "She walked into the city bank this morning." }],
        },
      },
      { db, storage, fetchFn },
    );

    expect(res.ok).toBe(true);
    expect(urls).toEqual(["https://api.deepseek.com/v1/chat/completions"]);
    db.close();
  });

  it("a section missing its key fails its blocks with a message naming it, without any request", async () => {
    const { db, storage } = await openTestDb();
    await saveTestSettings(storage, {
      wordSenseProvider: "deepseek",
      translationProvider: "openai",
      densityPercent: 25,
    });
    const fetchFn = vi.fn<typeof fetch>();

    const word = await handleInProcess(wordPayload("b0", "She walked into the city bank."), {
      db,
      storage,
      fetchFn,
    });
    if (!word.ok || word.type !== "PROCESS_VIEWPORT")
      throw new Error("expected a viewport result");
    expect(word.data.blockResults[0]?.error).toMatchObject({
      code: "unauthenticated",
      message: expect.stringMatching(/Word sense uses DeepSeek/),
    });

    const sentence = await handleInProcess(
      sentencePayload("b1", "She went to the downtown bank earlier today."),
      { db, storage, fetchFn },
    );
    if (!sentence.ok || sentence.type !== "PROCESS_VIEWPORT")
      throw new Error("expected a viewport result");
    expect(sentence.data.blockResults[0]?.error).toMatchObject({
      code: "unauthenticated",
      message: expect.stringMatching(/Translation uses OpenAI/),
    });
    expect(fetchFn).not.toHaveBeenCalled();
    db.close();
  });
});
