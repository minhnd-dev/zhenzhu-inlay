import { describe, expect, it, vi } from "vitest";
import { InlayError } from "../../shared/errors.js";
import {
  callCloudImmerse,
  type CallCloudImmerseInput,
} from "./cloud-client.js";

const baseInput: CallCloudImmerseInput = {
  cloudBaseUrl: "https://api.inlay.zhenzhu.app/",
  accessToken: "paid-token",
  sourceLang: "en",
  targetLang: "zh",
  glossLang: "en",
  style: "literal",
  level: "hsk3",
  dueHints: ["咖啡", "x".repeat(33)],
  sentences: [{ sentenceId: "b0_s0", text: "She orders coffee." }],
};

describe("callCloudImmerse & fault injection", () => {
  it("drops due hints the server would refuse instead of failing the call", async () => {
    let body: Record<string, unknown> = {};
    const fetchFn = vi.fn<typeof fetch>(async (_url, init) => {
      body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          results: [{ id: "b0_s0", translated: "她点咖啡。", tokens: [] }],
          quota: {
            immerse_remaining: 1,
            immerse_limit: 2,
            resets_at: "2026-12-04T00:00:00Z",
          },
        }),
        { status: 200 },
      );
    });
    const out = await callCloudImmerse(baseInput, { fetchFn });
    expect(fetchFn.mock.calls[0]?.[0]).toBe(
      "https://api.inlay.zhenzhu.app/v1/immerse",
    );
    expect(body.due_hints).toEqual(["咖啡"]);
    expect(out.quota).toEqual({
      immerseRemaining: 1,
      immerseLimit: 2,
      resetsAt: "2026-12-04T00:00:00Z",
    });
  });

  it("sends a beginner as the first exam band, which the server's level list accepts", async () => {
    let body: Record<string, unknown> = {};
    const fetchFn = vi.fn<typeof fetch>(async (_url, init) => {
      body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          results: [{ id: "b0_s0", translated: "她点咖啡。", tokens: [] }],
          quota: { immerse_remaining: 1, immerse_limit: 2, resets_at: "2026-12-04T00:00:00Z" },
        }),
        { status: 200 },
      );
    });
    await callCloudImmerse({ ...baseInput, level: "beginner" }, { fetchFn });
    expect(body.level).toBe("hsk1");
  });

  it.each([
    ["an id the server rejects", [{ sentenceId: "b0 s0", text: "x" }]],
    [
      "a sentence over 600 characters",
      [{ sentenceId: "b0_s0", text: "y".repeat(601) }],
    ],
    [
      'thirteen sentences',
      Array.from({ length: 13 }, (_, i) => ({ sentenceId: `s${i}`, text: 'z' })),
    ],
    [
      "duplicate ids",
      [
        { sentenceId: "a", text: "x" },
        { sentenceId: "a", text: "y" },
      ],
    ],
  ])("refuses %s before any request", async (_name, sentences) => {
    const fetchFn = vi.fn<typeof fetch>();
    await expect(
      callCloudImmerse({ ...baseInput, sentences }, { fetchFn }),
    ).rejects.toMatchObject({
      code: "invalid_request",
    });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("does not repeat a timed-out paid call", async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => {
      const err = new Error("The operation timed out.");
      err.name = "TimeoutError";
      throw err;
    });
    await expect(
      callCloudImmerse(baseInput, { fetchFn, sleepFn: async () => {} }),
    ).rejects.toBeInstanceOf(InlayError);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("does not repeat a 503, which the server may already have charged", async () => {
    const fetchFn = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            error: { code: "unavailable", message: "Busy.", retryable: true, request_id: "r1" },
          }),
          { status: 503 },
        ),
    );
    await expect(
      callCloudImmerse(baseInput, { fetchFn, sleepFn: async () => {} }),
    ).rejects.toMatchObject({ code: "unavailable" });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("does not repeat after a network error", async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => {
      throw new TypeError("Failed to fetch");
    });
    await expect(
      callCloudImmerse(baseInput, { fetchFn, sleepFn: async () => {} }),
    ).rejects.toBeInstanceOf(InlayError);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("turns a malformed 200 into a retryable unavailable error", async () => {
    const fetchFn = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ results: [{ id: "b0_s0" }] }), {
          status: 200,
        }),
    );
    await expect(
      callCloudImmerse(baseInput, { fetchFn }),
    ).rejects.toMatchObject({
      code: "unavailable",
    });
  });

  it("maps a forbidden envelope (Free token) to forbidden with the server message", async () => {
    const fetchFn = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            error: {
              code: "forbidden",
              message: "Pro only.",
              retryable: false,
              request_id: "r1",
            },
          }),
          { status: 403 },
        ),
    );
    await expect(
      callCloudImmerse(baseInput, { fetchFn }),
    ).rejects.toMatchObject({
      code: "forbidden",
      message: "Pro only.",
      action: "upgrade_pro",
    });
  });

  it("refuses to send without a token", async () => {
    const fetchFn = vi.fn<typeof fetch>();
    await expect(
      callCloudImmerse({ ...baseInput, accessToken: " " }, { fetchFn }),
    ).rejects.toMatchObject({ code: "unauthenticated" });
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
