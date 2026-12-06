import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import {
  fakeGeminiDecisions,
  handleInProcess,
  openTestDb,
  ownGeminiSettings,
  saveTestSettings,
  type TestSettingsOverrides,
  useFreshIndexedDb,
  withBrokenL1Cache,
} from '../test-support/background-harness.js';
import type { MessageOf } from './handlers/context.js';

/** A Gemini generateContent response whose text part is `payload` as JSON. */
function geminiText(payload: unknown): Response {
  return new Response(
    JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }] }),
    { status: 200 },
  );
}

const cases: Array<{
  mode: string;
  settings: TestSettingsOverrides;
  depth: 1 | 2 | 3;
  text: string;
  fetchFn: () => typeof fetch;
}> = [
  {
    mode: 'Word',
    settings: { ...ownGeminiSettings('AIzaTestKey123456'), densityPercent: 25 },
    depth: 1,
    text: 'She strolled into the bank and picked a crisp apple.',
    fetchFn: () => fakeGeminiDecisions().fetchFn,
  },
  {
    mode: 'Phrase',
    settings: { ...ownGeminiSettings('AIzaTestKey123456'), depth: 2 },
    depth: 2,
    text: 'We ordered fresh coffee at the station.',
    fetchFn: () =>
      vi.fn<typeof fetch>(async () =>
        geminiText({
          results: [
            {
              blockId: 'b0',
              phrases: [
                {
                  matchedText: 'fresh coffee',
                  translated: '新鲜咖啡',
                  reading: 'xīnxiān kāfēi',
                  gloss: 'fresh coffee',
                  tokens: [{ surface: '咖啡', lemma: '咖啡', reading: 'kāfēi', gloss: 'coffee' }],
                },
              ],
            },
          ],
        }),
      ),
  },
  {
    mode: 'Sentence',
    settings: { ...ownGeminiSettings('AIzaTestKey123456') },
    depth: 3,
    text: 'She went to the downtown bank earlier today.',
    fetchFn: () =>
      vi.fn<typeof fetch>(async (url) => {
        if (String(url).includes('/decisions')) {
          return new Response(
            JSON.stringify({ answers: { b0_s0: { type: 'score', score: 4, confidence: 0.95 } } }),
            { status: 200 },
          );
        }
        return geminiText({
          results: [
            {
              id: 'b0_s0',
              translated: '她去了银行。',
              tokens: [{ surface: '银行', lemma: '银行', reading: 'yínháng', gloss: 'bank' }],
            },
          ],
        });
      }),
  },
];

describe('PROCESS_VIEWPORT with a broken L1 cache', () => {
  useFreshIndexedDb();

  it.each(cases)(
    '$mode mode still returns what the model answered when cache reads and writes fail',
    async ({ settings, depth, text, fetchFn: makeFetch }) => {
      const { db, storage } = await openTestDb();
      await saveTestSettings(storage, settings);
      const fetchFn = makeFetch();
      const msg: MessageOf<'PROCESS_VIEWPORT'> = {
        type: 'PROCESS_VIEWPORT',
        payload: {
          pageLang: 'en',
          targetLang: 'zh',
          depth,
          style: 'simplify',
          level: 'none',
          blocks: [{ blockId: 'b0', text }],
        },
      };

      const res = await handleInProcess(msg, { db: withBrokenL1Cache(db), storage, fetchFn });

      expect(res.ok).toBe(true);
      if (!res.ok) return;
      const block = res.data.blockResults[0];
      expect(block?.error).toBeUndefined();
      const rendered = (block?.spanReplacements?.length ?? 0) + (block?.sentenceTransforms?.length ?? 0);
      expect(rendered).toBeGreaterThan(0);
      expect(fetchFn).toHaveBeenCalled();
      db.close();
    },
  );
});
