import { describe, expect, it } from 'vitest';
import type { DueCardEntry } from '../shared/types.js';
import { createInitialFsrsCard } from './fsrs.js';
import { evaluateSentenceI1, passesStrictI1Filter, type RawTranslatedToken } from './i1-evaluator.js';

function makeToken(surface: string, lemma = surface, gloss = `${surface}-gloss`): RawTranslatedToken {
  return {
    surface,
    lemma,
    reading: 'r',
    gloss,
  };
}

function makeDueCard(lemma: string): DueCardEntry {
  return {
    key: `zh:${lemma}`,
    targetLang: 'zh',
    lemma,
    reading: 'yínháng',
    gloss: 'bank',
    fsrsCard: createInitialFsrsCard(new Date('2026-11-28T00:00:00.000Z')),
    source: 'local',
    dueAt: Date.parse('2026-11-28T00:00:00.000Z'),
    updatedAt: Date.parse('2026-11-28T00:00:00.000Z'),
  };
}

describe('i1-evaluator clean i+1 & optional inline gloss fallback', () => {
  it.each<{ unknownCount: number; expectedLearningTargets: number }>([
    { unknownCount: 0, expectedLearningTargets: 0 },
    { unknownCount: 1, expectedLearningTargets: 1 },
    { unknownCount: 2, expectedLearningTargets: 2 },
    { unknownCount: 3, expectedLearningTargets: 2 },
    { unknownCount: 6, expectedLearningTargets: 2 },
  ])(
    'default clean mode: $unknownCount unknown words -> $expectedLearningTargets learning targets, 0 inline gloss clutter',
    ({ unknownCount, expectedLearningTargets }) => {
      const known = new Set(['我', '去', '买']);
      const unknownWords = ['银行', '信用卡', '现金', '护照', '行李', '航班'].slice(0, unknownCount);
      const tokens = [
        makeToken('我'),
        makeToken('去'),
        ...unknownWords.map((w) => makeToken(w)),
        makeToken('。', '。', ''),
      ];

      const result = evaluateSentenceI1({
        sentenceId: 's0',
        sourceSentence: 'I went to handle things.',
        targetSentence: `我去${unknownWords.join('')}。`,
        tokens,
        knownWords: known,
        dueCards: new Map(),
        targetLang: 'zh',
        style: 'literal',
        triageScore: 3,
        cacheHit: false,
      });

      expect(result.unknownCount).toBe(unknownCount);
      expect(result.learningTargetCount).toBe(expectedLearningTargets);
      expect(result.usedFallbackGloss).toBe(false);

      const inlineGlossedCount = result.tokens.filter((t) => t.showInlineGloss).length;
      expect(inlineGlossedCount).toBe(0);
    },
  );

  it.each<{ unknownCount: number; expectedLearningTargets: number; expectedFallback: boolean }>([
    { unknownCount: 0, expectedLearningTargets: 0, expectedFallback: false },
    { unknownCount: 1, expectedLearningTargets: 1, expectedFallback: false },
    { unknownCount: 2, expectedLearningTargets: 2, expectedFallback: false },
    { unknownCount: 3, expectedLearningTargets: 2, expectedFallback: true },
    { unknownCount: 6, expectedLearningTargets: 2, expectedFallback: true },
  ])(
    'optional enableInlineFallbackGloss=true: $unknownCount unknown words -> $expectedLearningTargets targets, fallback=$expectedFallback',
    ({ unknownCount, expectedLearningTargets, expectedFallback }) => {
      const known = new Set(['我', '去', '买']);
      const unknownWords = ['银行', '信用卡', '现金', '护照', '行李', '航班'].slice(0, unknownCount);
      const tokens = [
        makeToken('我'),
        makeToken('去'),
        ...unknownWords.map((w) => makeToken(w)),
        makeToken('。', '。', ''),
      ];

      const result = evaluateSentenceI1({
        sentenceId: 's0_inline',
        sourceSentence: 'I went to handle things.',
        targetSentence: `我去${unknownWords.join('')}。`,
        tokens,
        knownWords: known,
        dueCards: new Map(),
        targetLang: 'zh',
        style: 'literal',
        triageScore: 3,
        cacheHit: false,
        enableInlineFallbackGloss: true,
      });

      expect(result.unknownCount).toBe(unknownCount);
      expect(result.learningTargetCount).toBe(expectedLearningTargets);
      expect(result.usedFallbackGloss).toBe(expectedFallback);

      const inlineGlossedCount = result.tokens.filter((t) => t.showInlineGloss).length;
      expect(inlineGlossedCount).toBe(Math.max(0, unknownCount - 2));
    },
  );

  it('recognizes conjugated Japanese forms when dictionary lemma is known', () => {
    const known = new Set(['私', '食べる', 'りんご']);
    const result = evaluateSentenceI1({
      sentenceId: 'ja_s0',
      sourceSentence: 'I did not eat apples.',
      targetSentence: '私はりんごを食べなかった。',
      tokens: [
        makeToken('私'),
        makeToken('は', 'は', ''),
        makeToken('りんご'),
        makeToken('を', 'を', ''),
        makeToken('食べなかった', '食べなかった', 'did not eat'),
        makeToken('。', '。', ''),
      ],
      knownWords: known,
      dueCards: new Map(),
      targetLang: 'ja',
      style: 'literal',
      triageScore: 2,
      cacheHit: false,
    });

    expect(result.unknownCount).toBe(0);
    expect(result.learningTargetCount).toBe(0);
    const verbToken = result.tokens.find((t) => t.surface === '食べなかった');
    expect(verbToken?.isKnown).toBe(true);
    expect(verbToken?.lemma).toBe('食べる');
  });

  it('accents Due cards and excludes them from unknown learning-target count', () => {
    const dueCard = makeDueCard('银行');
    const dueCards = new Map<string, DueCardEntry>([['银行', dueCard]]);
    const known = new Set(['我', '去']);

    const result = evaluateSentenceI1({
      sentenceId: 's_due',
      sourceSentence: 'I went to the bank to open an account.',
      targetSentence: '我去银行开户。',
      tokens: [
        makeToken('我'),
        makeToken('去'),
        makeToken('银行'),
        makeToken('开户', '开户', 'open account'),
      ],
      knownWords: known,
      dueCards,
      targetLang: 'zh',
      style: 'literal',
      triageScore: 4,
      cacheHit: false,
    });

    expect(result.hasDueWord).toBe(true);
    expect(result.unknownCount).toBe(1);
    expect(result.learningTargetCount).toBe(1);

    const bankTok = result.tokens.find((t) => t.lemma === '银行');
    expect(bankTok?.isDue).toBe(true);
    expect(bankTok?.fsrsCard).toEqual(dueCard.fsrsCard);
    expect(bankTok?.isLearningTarget).toBe(false);
  });

  it('passesStrictI1Filter enforces strict i+1 comprehensibility while keeping Due reviews', () => {
    const known = new Set([
      '我', '今天', '早上', '去', '公司', '开会', '然后', '和', '朋友', '一起', '吃', '午饭',
    ]);

    // 2 unknown words -> passes
    const ideal = evaluateSentenceI1({
      sentenceId: 's_ideal',
      sourceSentence: 'I went to the bank.',
      targetSentence: '我去银行和超市。',
      tokens: [
        makeToken('我'),
        makeToken('去'),
        makeToken('银行'),
        makeToken('和'),
        makeToken('超市'),
        makeToken('。', '。', ''),
      ],
      knownWords: known,
      dueCards: new Map(),
      targetLang: 'zh',
      style: 'literal',
      triageScore: 4,
      cacheHit: false,
    });
    expect(ideal.unknownCount).toBe(2);
    expect(passesStrictI1Filter(ideal)).toBe(true);

    // 3 unknown words in 12+ content tokens (<= 25%) -> passes
    const denseLong = evaluateSentenceI1({
      sentenceId: 's_long_ok',
      sourceSentence: 'Long comprehensible sentence.',
      targetSentence: '...',
      tokens: [
        makeToken('我'),
        makeToken('今天'),
        makeToken('早上'),
        makeToken('去'),
        makeToken('公司'),
        makeToken('开会'),
        makeToken('然后'),
        makeToken('和'),
        makeToken('朋友'),
        makeToken('一起'),
        makeToken('银行'),
        makeToken('超市'),
        makeToken('护照'),
        makeToken('的', '的', ''),
        makeToken('。', '。', ''),
      ],
      knownWords: known,
      dueCards: new Map(),
      targetLang: 'zh',
      style: 'literal',
      triageScore: 3,
      cacheHit: false,
    });
    expect(denseLong.unknownCount).toBe(3);
    expect(passesStrictI1Filter(denseLong)).toBe(true);

    // 3 unknown words in short sentence -> fails
    const shortTooHard = evaluateSentenceI1({
      sentenceId: 's_short_hard',
      sourceSentence: 'Short hard sentence.',
      targetSentence: '...',
      tokens: [
        makeToken('我'),
        makeToken('银行'),
        makeToken('超市'),
        makeToken('护照'),
      ],
      knownWords: known,
      dueCards: new Map(),
      targetLang: 'zh',
      style: 'literal',
      triageScore: 3,
      cacheHit: false,
    });
    expect(shortTooHard.unknownCount).toBe(3);
    expect(passesStrictI1Filter(shortTooHard)).toBe(false);

    // 4+ unknown words without Due -> fails
    const fiveUnknown = evaluateSentenceI1({
      sentenceId: 's_five_unknown',
      sourceSentence: 'Very hard sentence.',
      targetSentence: '...',
      tokens: [
        makeToken('我'),
        makeToken('银行'),
        makeToken('超市'),
        makeToken('护照'),
        makeToken('行李'),
        makeToken('航班'),
      ],
      knownWords: known,
      dueCards: new Map(),
      targetLang: 'zh',
      style: 'literal',
      triageScore: 3,
      cacheHit: false,
    });
    expect(fiveUnknown.unknownCount).toBe(5);
    expect(passesStrictI1Filter(fiveUnknown)).toBe(false);

    // 4+ unknown words WITH a Due card -> passes (opportunistic Due review)
    const fiveUnknownWithDue = evaluateSentenceI1({
      sentenceId: 's_five_due',
      sourceSentence: 'Hard sentence with due word.',
      targetSentence: '...',
      tokens: [
        makeToken('银行'),
        makeToken('超市'),
        makeToken('护照'),
        makeToken('行李'),
        makeToken('航班'),
      ],
      knownWords: known,
      dueCards: new Map([['银行', makeDueCard('银行')]]),
      targetLang: 'zh',
      style: 'literal',
      triageScore: 4,
      cacheHit: false,
    });
    expect(fiveUnknownWithDue.hasDueWord).toBe(true);
    expect(passesStrictI1Filter(fiveUnknownWithDue)).toBe(true);
  });
});
