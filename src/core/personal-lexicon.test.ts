import { describe, expect, it } from 'vitest';
import { createInitialFsrsCard } from './fsrs.js';
import { buildMergedLexicon, createMergedLexiconCache } from './personal-lexicon.js';
import { findLexiconMatchesInBlock } from './zh-segmenter.js';
import type { DueCardEntry, WordLexiconEntry } from '../shared/types.js';

function makeDueCard(overrides: Partial<DueCardEntry> & { lemma: string; gloss: string }): DueCardEntry {
  const now = Date.parse('2026-11-28T00:00:00.000Z');
  return {
    key: `zh:${overrides.lemma}`,
    targetLang: 'zh',
    reading: '',
    fsrsCard: createInitialFsrsCard(new Date(now)),
    source: 'local',
    dueAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('personal-lexicon merger', () => {
  const coreLexicon: WordLexiconEntry[] = [
    {
      id: 'zh:bank',
      targetLang: 'zh',
      lemma: '银行',
      reading: 'yínháng',
      glossEn: 'bank (financial) / riverbank',
      glossVi: 'ngân hàng',
      level: 'hsk3',
      enTriggers: ['bank'],
      viTriggers: ['ngân hàng'],
      targetTriggers: ['银行'],
      isAmbiguous: true,
      senses: [
        { id: 'finance', descriptionEn: 'financial bank', targetText: '银行', isMatch: true },
        { id: 'river', descriptionEn: 'riverbank', targetText: '河岸', isMatch: false },
      ],
    },
    {
      id: 'zh:apple',
      targetLang: 'zh',
      lemma: '苹果',
      reading: 'píngguǒ',
      glossEn: 'apple',
      glossVi: 'táo',
      level: 'hsk1',
      enTriggers: ['apple'],
      viTriggers: ['táo'],
      targetTriggers: ['苹果'],
      isAmbiguous: false,
      senses: [{ id: 'fruit', descriptionEn: 'apple', targetText: '苹果', isMatch: true }],
    },
  ];

  it('converts personal due cards into 1-sense ambiguous entries with cleaned EN triggers ahead of core', () => {
    const dueCards: DueCardEntry[] = [
      makeDueCard({
        lemma: '算法',
        reading: 'suànfǎ',
        gloss: 'algorithm (n.) / computational method / to / thuật toán / data step / extra fourth / skipped fifth',
      }),
      makeDueCard({
        lemma: '空',
        reading: 'kōng',
        gloss: '   ',
      }),
    ];

    const merged = buildMergedLexicon(coreLexicon, dueCards, 'zh');
    expect(merged).toHaveLength(3);
    expect(merged[0]?.lemma).toBe('算法');
    expect(merged[0]?.isAmbiguous).toBe(true);
    // Max 4 valid English triggers (skipping 'to', Vietnamese diacritic glosses, and capping before 'skipped fifth')
    expect(merged[0]?.enTriggers).toEqual(['algorithm', 'computational method', 'data step', 'extra fourth']);
    expect(merged[0]?.viTriggers).toEqual([]);
    expect(merged[0]?.targetTriggers).toEqual(['算法']);
    expect(merged[0]?.senses).toEqual([
      {
        id: 'personal_match',
        descriptionEn:
          'algorithm (n.) / computational method / to / thuật toán / data step / extra fourth / skipped fifth',
        targetText: '算法',
        reading: 'suànfǎ',
        gloss: 'algorithm (n.) / computational method / to / thuật toán / data step / extra fourth / skipped fifth',
        isMatch: true,
      },
    ]);

    // Verify findLexiconMatchesInBlock works with WeakMap caching on the merged array
    const enMatches = findLexiconMatchesInBlock(
      'This new algorithm runs fast.',
      merged,
      'en',
      'zh',
      0,
      false,
    );
    expect(enMatches.map((m) => m.entry.lemma)).toEqual(['算法']);
    expect(enMatches[0]?.isAmbiguous).toBe(true);
  });

  it('merges extra personal triggers onto existing core entries while preserving homonym senses', () => {
    const dueCards: DueCardEntry[] = [
      makeDueCard({
        lemma: '银行',
        reading: 'yínháng',
        gloss: 'lender / ngân hàng số',
      }),
    ];

    const merged = buildMergedLexicon(coreLexicon, dueCards, 'zh');
    expect(merged).toHaveLength(2);
    expect(merged[0]?.lemma).toBe('银行');
    expect(merged[0]?.enTriggers).toEqual(['lender', 'bank']);
    expect(merged[0]?.viTriggers).toEqual([]);
    expect(merged[0]?.senses).toHaveLength(2);
    expect(merged[0]?.senses.map((s) => s.id)).toEqual(['finance', 'river']);
  });

  it('returns the same merged lexicon while the cards are unchanged, so the match index is reused', () => {
    const merge = createMergedLexiconCache();
    const cards = [makeDueCard({ lemma: '苹果', gloss: 'apple' })];
    const first = merge(coreLexicon, cards, 'zh');
    expect(merge(coreLexicon, [...cards], 'zh')).toBe(first);
    expect(merge(coreLexicon, [], 'zh')).not.toBe(first);

    const changed = merge(coreLexicon, [makeDueCard({ lemma: '苹果', gloss: 'apple, fruit' })], 'zh');
    expect(changed).not.toBe(first);
    expect(changed).toEqual(buildMergedLexicon(coreLexicon, [makeDueCard({ lemma: '苹果', gloss: 'apple, fruit' })], 'zh'));
  });
});
