import { describe, expect, it } from 'vitest';
import { getCoreLexicon } from '../shared/presets.js';
import type { WordLexiconEntry } from '../shared/types.js';
import {
  buildAnchoredBlock,
  findLexiconMatchesInBlock,
  splitIntoSentences,
  tokenizeChineseContentWords,
} from './zh-segmenter.js';

describe('zh-segmenter & lexicon matching', () => {
  it('tokenizes Chinese content words preserving longest-match compounds and filtering particles', () => {
    const dict = new Set(['银行', '电脑', '苹果', '信用卡']);
    const tokens = tokenizeChineseContentWords('我用电脑在银行买了苹果，好吗？', dict);
    expect(tokens).toContain('电脑');
    expect(tokens).toContain('银行');
    expect(tokens).toContain('苹果');
    expect(tokens).not.toContain('了');
    expect(tokens).not.toContain('吗');
    expect(tokens).not.toContain('？');
  });

  it('splits EN/VI/ZH/JA sentences and filters out too-short or oversized sentences', () => {
    const en = 'Short one. She walked into the financial bank before lunch! Another short. The weather forecast predicts heavy rain across the valley tomorrow.';
    const enOut = splitIntoSentences(en, 'en');
    expect(enOut).toHaveLength(2);
    expect(enOut[0]).toBe('She walked into the financial bank before lunch!');
    expect(enOut[1]).toBe('The weather forecast predicts heavy rain across the valley tomorrow.');

    const zh = '太短了。今天天气非常好，我们一起去学校图书馆看书吧！';
    const zhOut = splitIntoSentences(zh, 'zh');
    expect(zhOut).toHaveLength(1);
    expect(zhOut[0]).toBe('今天天气非常好，我们一起去学校图书馆看书吧！');
  });

  it('matches EN triggers with Unicode word boundaries and respects includePhrases', () => {
    const zhLex = getCoreLexicon('zh');
    const enMatches = findLexiconMatchesInBlock(
      'I walked past the riverbank to the bank with an apple.',
      zhLex,
      'en',
      'zh',
      0,
      false,
    );
    // Should match "bank" and "apple", NOT "riverbank" as "bank"
    const matchedTexts = enMatches.map((m) => m.matchedText);
    expect(matchedTexts).toEqual(['bank', 'apple']);

    // Phrase matching enabled vs disabled
    const enPhrase = 'I drank coffee on the underground railway.';
    const depth1 = findLexiconMatchesInBlock(enPhrase, zhLex, 'en', 'zh', 1, false);
    expect(depth1.some((m) => m.matchedText === 'coffee')).toBe(true);
    expect(depth1.some((m) => m.matchedText === 'underground railway')).toBe(false);

    const depth2 = findLexiconMatchesInBlock(enPhrase, zhLex, 'en', 'zh', 1, true);
    expect(depth2.some((m) => m.matchedText === 'coffee')).toBe(true);
    expect(depth2.some((m) => m.matchedText === 'underground railway')).toBe(true);
  });

  it('matches reverse ZH/JA -> EN direction respecting segment boundaries', () => {
    const customLex: WordLexiconEntry[] = [
      ...getCoreLexicon('zh'),
      {
        id: 'zh:test_apple',
        targetLang: 'zh',
        lemma: '苹果',
        reading: 'píngguǒ',
        glossEn: 'apple',
        glossVi: 'quả táo',
        level: 'hsk1',
        enTriggers: ['apple'],
        viTriggers: [],
        targetTriggers: ['苹果'],
        isAmbiguous: false,
        senses: [],
      },
    ];
    const matches = findLexiconMatchesInBlock('我去银行买苹果。', customLex, 'zh', 'zh', 0, false);
    expect(matches.map((m) => m.matchedText)).toEqual(['银行', '买', '苹果']);
  });

  it('wraps only ambiguous spans in anchor markers without mutating original match offsets', () => {
    const zhLex = getCoreLexicon('zh');
    const text = 'She went to the bank for an apple.';
    const matches = findLexiconMatchesInBlock(text, zhLex, 'en', 'zh', 2, false);
    const { anchoredText, ambiguousSpans } = buildAnchoredBlock(text, matches);

    expect(ambiguousSpans).toHaveLength(1);
    expect(ambiguousSpans[0]?.matchedText).toBe('bank');
    expect(anchoredText).toBe('She went to the ⟦b2_s0:bank⟧ for an apple.');
    // Original match offsets remain valid against original `text`
    expect(text.slice(matches[0]!.start, matches[0]!.end)).toBe('bank');
    expect(text.slice(matches[1]!.start, matches[1]!.end)).toBe('apple');
  });

  it('matches across full 2,000+ ZH_CORE_LEXICON quickly on realistic EN paragraphs using cached index', () => {
    const zhLex = getCoreLexicon('zh');
    expect(zhLex.length).toBeGreaterThanOrEqual(2000);

    const enParagraph =
      'Every morning she walks past the library and supermarket before arriving at the hospital. ' +
      'Her friend works at a technology company and drinks coffee while checking weather updates on a laptop.';

    // Warm up cache once, then measure 50 iterations
    findLexiconMatchesInBlock(enParagraph, zhLex, 'en', 'zh', 0, true);

    const startedAt = performance.now();
    let enMatches: ReturnType<typeof findLexiconMatchesInBlock> = [];
    for (let i = 0; i < 50; i += 1) {
      enMatches = findLexiconMatchesInBlock(enParagraph, zhLex, 'en', 'zh', i, true);
    }
    const elapsedMs = performance.now() - startedAt;

    expect(enMatches.some((m) => m.entry.lemma === '图书馆')).toBe(true);
    expect(enMatches.some((m) => m.entry.lemma === '超市')).toBe(true);
    expect(enMatches.some((m) => m.entry.lemma === '医院')).toBe(true);
    expect(enMatches.some((m) => m.entry.lemma === '电脑')).toBe(true);

    // 50 block scans against 2,000+ entries must finish well within 100ms
    expect(elapsedMs).toBeLessThan(100);
  });
});

describe('English multiword expressions', () => {
  const zhLex = getCoreLexicon('zh');
  const matched = (text: string) =>
    findLexiconMatchesInBlock(text, zhLex, 'en', 'zh', 0, true).map((m) => m.matchedText.toLowerCase());

  it('does not replace a word that is only part of an idiomatic phrase', () => {
    expect(matched('I ate a hot dog and an ice cream')).not.toContain('dog');
    expect(matched('I ate a hot dog and an ice cream')).not.toContain('ice');
  });

  it('does not replace part of a hyphenated compound or a place name', () => {
    expect(matched('We ate ice-cream near a dog-friendly cafe')).toEqual([]);
    expect(matched('He works at a bank in New York')).not.toContain('new');
  });

  it('still replaces words that keep their meaning in a phrase', () => {
    expect(matched('The dog drinks cold water')).toEqual(expect.arrayContaining(['dog', 'water']));
    expect(matched('I made a phone call to my friend')).toContain('call');
  });

  // A personal deck can replace any word, so every opaque WordNet phrase protects its words.
  const deckEntry = (id: string, lemma: string, trigger: string): WordLexiconEntry => ({
    id: `zh:deck_${id}`,
    targetLang: 'zh',
    lemma,
    reading: '',
    glossEn: trigger,
    glossVi: trigger,
    level: 'hsk1',
    enTriggers: [trigger],
    viTriggers: [],
    targetTriggers: [lemma],
    senses: [],
    isAmbiguous: false,
  });
  const deckLex = [deckEntry('house', '房子', 'house'), deckEntry('pig', '猪', 'pig'), deckEntry('new', '新', 'new')];
  const deckMatched = (text: string) =>
    findLexiconMatchesInBlock(text, deckLex, 'en', 'zh', 0, true).map((m) => m.matchedText);

  it('protects words of a personal deck inside an opaque phrase', () => {
    expect(deckMatched('My sister keeps a guinea pig at home')).toEqual([]);
    expect(deckMatched('A pig lives on the farm')).toEqual(['pig']);
  });

  it('treats a name as one word only when the page capitalizes it', () => {
    expect(deckMatched('The White House said no')).toEqual([]);
    expect(deckMatched('They live in a white house by the lake')).toEqual(['house']);
    expect(deckMatched('She moved to New York')).toEqual([]);
    // Written in lowercase, it is read word by word.
    expect(deckMatched('a new york of the north')).toEqual(['new']);
  });

  it('does not replace part of a name followed by a hyphenated suffix', () => {
    expect(deckMatched('The New York-based firm')).toEqual([]);
    expect(deckMatched('A White House-backed plan')).toEqual([]);
  });

  it('protects plurals and names that end in a lowercase word', () => {
    const lex = [deckEntry('egg', '蛋', 'eggs'), deckEntry('toast', '吐司', 'toast')];
    const hits = (text: string) => findLexiconMatchesInBlock(text, lex, 'en', 'zh', 0, true).map((m) => m.matchedText);
    expect(hits('We hid Easter eggs in the garden')).toEqual([]);
    expect(hits('I love french toast')).toEqual([]);
    expect(hits('Two eggs and some toast')).toEqual(['eggs', 'toast']);
  });
});

describe('Korean particles', () => {
  const koLex = getCoreLexicon('ko');
  const matched = (text: string) =>
    findLexiconMatchesInBlock(text, koLex, 'ko', 'ko', 0, true).map((m) => m.matchedText);

  it('replaces the noun and keeps the particle written onto it', () => {
    const text = '나는 학교에 갔어요. 학교 도서관에서 책을 읽었어요.';
    const matches = findLexiconMatchesInBlock(text, koLex, 'ko', 'ko', 0, true);
    expect(matches.map((m) => m.matchedText)).toEqual(['학교', '학교', '도서관', '책', '읽었어요']);
    // The match covers "학교" in "학교에", not the particle.
    expect(text.slice(matches[0]!.start, matches[0]!.end + 1)).toBe('학교에');
  });

  it('strips two stacked particles', () => {
    expect(matched('학교에서는 조용히 해요')).toContain('학교');
  });

  it('matches conjugated verbs of a dictionary-form trigger', () => {
    expect(matched('저는 매일 한국어를 공부해요')).toContain('공부해요');
    expect(matched('어제 물을 마셨어요')).toEqual(['물', '마셨어요']);
    expect(matched('책을 읽고 있어요')).toEqual(['책', '읽고']);
    expect(matched('도서관에서 공부하고 있어요')).toEqual(['도서관', '공부하고']);
  });

  const koEntry = (lemma: string): WordLexiconEntry => ({
    id: `ko:test_${lemma}`,
    targetLang: 'ko',
    lemma,
    reading: '',
    glossEn: lemma,
    glossVi: lemma,
    level: 'topik1',
    enTriggers: [],
    viTriggers: [],
    targetTriggers: [lemma],
    senses: [],
    isAmbiguous: false,
  });
  const lemmasIn = (text: string, lemmas: readonly string[]) =>
    findLexiconMatchesInBlock(text, lemmas.map(koEntry), 'ko', 'ko', 0, true).map(
      (m) => `${m.matchedText}=${m.entry.lemma}`,
    );

  it('reads a noun plus particles before a verb form that is written the same', () => {
    expect(lemmasIn('둘 사이는 좋아요', ['사이', '사이다'])).toEqual(['사이=사이']);
    // "입" (mouth) and "나" (I) are TOPIK words, so "입을" and "나는" are not read as "입다", "날다".
    expect(lemmasIn('입을 열었다', ['입다'])).toEqual([]);
    expect(lemmasIn('나는 학생이에요', ['날다'])).toEqual([]);
  });

  it('keeps the particle after a noun that ends in 다', () => {
    expect(lemmasIn('바다가 넓어요', ['바다'])).toEqual(['바다=바다']);
  });

  it('does not guess between two verbs that share a form', () => {
    expect(lemmasIn('음악을 들어요', ['듣다', '들다'])).toEqual([]);
    expect(lemmasIn('음악을 들어요', ['들다', '듣다'])).toEqual([]);
    expect(lemmasIn('음악을 들어요', ['듣다'])).toEqual(['들어요=듣다']);
  });
});
