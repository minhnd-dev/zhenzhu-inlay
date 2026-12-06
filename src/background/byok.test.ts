import 'fake-indexeddb/auto';
import {
  handleInProcess,
  openTestDb,
  ownLlmSettings,
  saveTestSettings,
  useFreshIndexedDb,
} from '../test-support/background-harness.js';
import { describe, expect, it, vi } from 'vitest';
import { createInitialFsrsCard } from '../core/fsrs.js';
import { addKnownWord, upsertDueCard } from '../shared/db.js';
import { DEFAULT_SETTINGS, saveSettings } from '../shared/settings.js';


describe('BYOK: the user\'s own providers', () => {
  useFreshIndexedDb();

  it('sends word senses and Sentence triage to Gemini Decisions when a decision key is set, whatever the LLM provider', async () => {
    const { db, storage } = await openTestDb();
    await saveTestSettings(storage, {
      wordSenseProvider: 'gemini_decision',
      translationProvider: 'openai',
      apiKeys: { openai: 'sk-openai-llm', gemini: 'AIzaDecisionOnly123' },
      densityPercent: 25,
    });
    await addKnownWord(db, { targetLang: 'zh', lemma: '她', source: 'preset', addedAt: 1 });
    await addKnownWord(db, { targetLang: 'zh', lemma: '去', source: 'preset', addedAt: 1 });

    const seenUrls: string[] = [];
    const seenAuthHeaders: Array<string | null> = [];
    const fetchFn: typeof fetch = vi.fn(async (url, init) => {
      const urlStr = String(url);
      seenUrls.push(urlStr);
      const headers = init?.headers as Record<string, string> | undefined;
      if (urlStr.includes('/decisions')) {
        seenAuthHeaders.push(headers?.['x-goog-api-key'] ?? null);
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          questions: Record<string, { type: string }>;
        };
        if (body.questions.b0_s0?.type === 'choice') {
          return new Response(
            JSON.stringify({ answers: { b0_s0: { type: 'choice', choice: 'finance', confidence: 0.95 } } }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({ answers: { b0_s0: { type: 'score', score: 4, confidence: 0.95 } } }),
          { status: 200 },
        );
      }
      seenAuthHeaders.push(headers?.authorization ?? null);
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  results: [
                    {
                      id: 'b0_s0',
                      translated: '她去了银行。',
                      tokens: [
                        { surface: '她', lemma: '她', reading: 'tā', gloss: 'she' },
                        { surface: '去', lemma: '去', reading: 'qù', gloss: 'go' },
                        { surface: '银行', lemma: '银行', reading: 'yínháng', gloss: 'bank' },
                      ],
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200 },
      );
    });

    // Depth 1 WSD uses decisionApiKey -> /decisions
    const depth1Res = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 1,
          style: 'literal',
          level: 'hsk2',
          blocks: [{ blockId: 'b0', text: 'She walked into the city bank.' }],
        },
      },
      { db, storage, fetchFn },
    );
    expect(depth1Res.ok).toBe(true);
    expect(seenUrls[0]).toContain('/decisions');
    expect(seenAuthHeaders[0]).toBe('AIzaDecisionOnly123');

    // Depth 3 Stage 1 triage uses decisionApiKey (/decisions), translation uses OpenAI (/chat/completions)
    const depth3Res = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 3,
          style: 'literal',
          level: 'hsk2',
          blocks: [{ blockId: 'b0', text: 'She went to the downtown bank earlier today.' }],
        },
      },
      { db, storage, fetchFn },
    );
    expect(depth3Res.ok).toBe(true);
    expect(seenUrls[1]).toContain('/decisions');
    expect(seenAuthHeaders[1]).toBe('AIzaDecisionOnly123');
    expect(seenUrls[2]).toBe('https://api.openai.com/v1/chat/completions');
    expect(seenAuthHeaders[2]).toBe('Bearer sk-openai-llm');

    // Gemini key only (no OpenAI key): Depth 1 WSD works, Depth 3 returns unauthenticated
    await saveSettings({ apiKeys: { ...DEFAULT_SETTINGS.apiKeys, gemini: 'AIzaDecisionOnly123' } }, storage);
    const wsdOnlyDepth1 = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 1,
          style: 'literal',
          level: 'hsk2',
          blocks: [{ blockId: 'b1', text: 'Another visit to the city bank.' }],
        },
      },
      { db, storage, fetchFn },
    );
    expect(wsdOnlyDepth1.ok).toBe(true);

    const wsdOnlyDepth3 = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 3,
          style: 'literal',
          level: 'hsk2',
          blocks: [{ blockId: 'b1', text: 'Another visit to the city bank yesterday.' }],
        },
      },
      { db, storage, fetchFn },
    );
    expect(wsdOnlyDepth3.ok).toBe(true);
    if (wsdOnlyDepth3.ok && wsdOnlyDepth3.type === 'PROCESS_VIEWPORT') {
      expect(wsdOnlyDepth3.data.blockResults[0]?.error?.code).toBe('unauthenticated');
    }

    db.close();
  });

  it('routes Word, Sentence and Test connection through OpenAI-compatible and Anthropic providers', async () => {
    const { db, storage } = await openTestDb();

    // 1. OpenRouter Depth 3 Sentence i+1 with local candidate selection prioritizing due card match
    const fixedNow = Date.parse('2026-11-28T10:00:00.000Z');
    await upsertDueCard(db, {
      targetLang: 'zh',
      lemma: '医院',
      reading: 'yīyuàn',
      gloss: 'hospital',
      fsrsCard: createInitialFsrsCard(new Date(fixedNow)),
      source: 'local',
      updatedAt: fixedNow,
    });

    await saveTestSettings(storage, {
        ...ownLlmSettings('openrouter', 'sk-or-test-key', 'google/gemini-2.5-flash'),
      });

    let capturedUrl = '';
    const openRouterFetch: typeof fetch = vi.fn(async (url, init) => {
      capturedUrl = String(url);
      const body = JSON.parse(String(init?.body ?? '{}')) as { messages?: Array<{ content: string }> };
      const promptText = body.messages?.[0]?.content ?? '';
      if (promptText.includes('Reply with OK.')) {
        return new Response(
          JSON.stringify({ choices: [{ message: { content: 'OK' } }] }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  results: [
                    {
                      id: 'b0_s0',
                      translated: '他去了医院。',
                      tokens: [
                        { surface: '他', lemma: '他', reading: 'tā', gloss: 'he' },
                        { surface: '去', lemma: '去', reading: 'qù', gloss: 'go' },
                        { surface: '医院', lemma: '医院', reading: 'yīyuàn', gloss: 'hospital' },
                      ],
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200 },
      );
    });

    const orRes = await handleInProcess(
      {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth: 3,
          style: 'literal',
          level: 'hsk2',
          blocks: [
            {
              blockId: 'b0',
              text: 'He walked quickly to the city hospital this morning. The weather was sunny and mild.',
            },
          ],
        },
      },
      { db, storage, fetchFn: openRouterFetch, nowFn: () => fixedNow },
    );

    expect(orRes.ok).toBe(true);
    expect(capturedUrl).toBe('https://openrouter.ai/api/v1/chat/completions');
    if (orRes.ok && orRes.type === 'PROCESS_VIEWPORT') {
      const transforms = orRes.data.blockResults[0]?.sentenceTransforms ?? [];
      expect(transforms[0]?.hasDueWord).toBe(true);
      expect(transforms[0]?.triageScore).toBe(4);
    }

    // 2. TEST_PROVIDER routes to Anthropic & Custom local endpoint cleanly
    const anthropicFetch: typeof fetch = vi.fn(async (url) => {
      capturedUrl = String(url);
      return new Response(
        JSON.stringify({ content: [{ type: 'text', text: 'OK' }] }),
        { status: 200 },
      );
    });

    const testAnthropic = await handleInProcess(
      {
        type: 'TEST_PROVIDER',
        payload: {
          mode: 'byok',
          wordSenseProvider: 'anthropic',
          wordSenseModel: 'claude-haiku-4-5',
          translationProvider: 'anthropic',
          translationModel: 'claude-haiku-4-5',
          apiKeys: { anthropic: 'sk-ant-test' },
        },
      },
      { db, storage, fetchFn: anthropicFetch },
    );
    expect(testAnthropic.ok).toBe(true);
    expect(capturedUrl).toBe('https://api.anthropic.com/v1/messages');
    if (testAnthropic.ok && testAnthropic.type === 'TEST_PROVIDER') {
      expect(testAnthropic.data.capabilities).toEqual({ wsd: true, immerse: true });
      expect(testAnthropic.data.detail).toContain('Anthropic Claude');
      expect(testAnthropic.data.checks?.wordSense?.ok).toBe(true);
      expect(testAnthropic.data.checks?.translation?.ok).toBe(true);
    }
    // Both sections use the same LLM, so it is checked once.
    expect(anthropicFetch).toHaveBeenCalledTimes(1);

    const customFetch: typeof fetch = vi.fn(async (url) => {
      capturedUrl = String(url);
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'OK' } }] }),
        { status: 200 },
      );
    });
    const testCustom = await handleInProcess(
      {
        type: 'TEST_PROVIDER',
        payload: {
          mode: 'byok',
          wordSenseProvider: 'custom',
          translationProvider: 'custom',
          translationModel: 'qwen2.5:7b',
          llmBaseUrls: { custom: 'http://localhost:11434/v1' },
        },
      },
      { db, storage, fetchFn: customFetch },
    );
    expect(testCustom.ok).toBe(true);
    expect(capturedUrl).toBe('http://localhost:11434/v1/chat/completions');

    db.close();
  });

});
