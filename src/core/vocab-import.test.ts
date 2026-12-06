import { describe, expect, it } from 'vitest';
import { InlayError } from '../shared/errors.js';
import { createInitialFsrsCard } from './fsrs.js';
import { MAX_IMPORT_BYTES, MAX_IMPORT_ENTRIES, parseVocabImport } from './vocab-import.js';

describe('vocab-import parser and limits', () => {
  it('parses CSV with header, quotes, and deduplication', () => {
    const csv = 'term,reading,meaning\n"银行",yínháng,"bank, financial"\n苹果,píngguǒ,apple\n银行,yínháng,dup\n';
    const parsed = parseVocabImport('csv', csv, 'zh');
    expect(parsed.knownWords).toEqual(['银行', '苹果']);
    expect(parsed.skipped).toBe(1);
  });

  it('parses TSV and Anki TXT skipping # directive headers and HTML tags', () => {
    const ankiTxt = '#separator:tab\n#html:true\n<b>食べる</b>\tたべる\tto eat\n飲む\tのむ\tto drink\n';
    const parsed = parseVocabImport('anki_txt', ankiTxt, 'ja');
    expect(parsed.knownWords).toEqual(['食べる', '飲む']);
    expect(parsed.skipped).toBe(0);

    const tsv = 'word\treading\nパソコン\tぱそこん\n';
    const parsedTsv = parseVocabImport('tsv', tsv, 'ja');
    expect(parsedTsv.knownWords).toEqual(['パソコン']);
  });

  it('parses Zhenzhu Flashcards JSON arrays and { cards } objects with FSRS state', () => {
    const card = createInitialFsrsCard(new Date('2026-11-28T00:00:00.000Z'));
    const json = JSON.stringify({
      cards: [
        {
          term: '银行',
          reading: 'yínháng',
          meaning: 'bank',
          sentence: '我去银行。',
          fsrsCard: card,
        },
        {
          zh: '苹果',
          pinyin: 'píngguǒ',
          gloss: 'apple',
        },
      ],
    });

    const parsed = parseVocabImport('zhenzhu_json', json, 'zh');
    expect(parsed.knownWords).toEqual(['苹果']);
    expect(parsed.dueCards).toHaveLength(1);
    expect(parsed.dueCards[0]?.lemma).toBe('银行');
    expect(parsed.dueCards[0]?.fsrsCard).toEqual(card);
  });

  it('rejects malformed CSV quotes with exact line number', () => {
    const badCsv = 'term,meaning\n银行,"unclosed quote\n';
    expect(() => parseVocabImport('csv', badCsv, 'zh')).toThrowError(
      new InlayError('invalid_request', 'Unclosed CSV quote on line 2.'),
    );
  });

  it('rejects oversized (>10 MB) and >50,000 entry imports before returning', () => {
    const oversized = 'a'.repeat(MAX_IMPORT_BYTES + 1);
    expect(() => parseVocabImport('csv', oversized, 'zh')).toThrowError(InlayError);

    const lines = Array.from({ length: MAX_IMPORT_ENTRIES + 1 }, (_, i) => `word${i}`).join('\n');
    expect(() => parseVocabImport('tsv', lines, 'zh')).toThrowError(
      /50,000/,
    );
  });

  it('parses 2-column and 3-column CSV/TSV/Anki study-deck imports with CJK column auto-detection', () => {
    const fixedNow = new Date('2026-11-28T00:00:00.000Z');

    const csvForward = parseVocabImport('csv', 'term,gloss\n算法, algorithm\n', 'zh', 'study', fixedNow);
    expect(csvForward.knownWords).toEqual([]);
    expect(csvForward.dueCards).toHaveLength(1);
    expect(csvForward.dueCards[0]).toMatchObject({
      lemma: '算法',
      reading: '',
      gloss: 'algorithm',
    });
    expect(csvForward.dueCards[0]?.fsrsCard.due).toBe('2026-11-28T00:00:00.000Z');

    const csvReversedVi = parseVocabImport(
      'csv',
      'meaning,hanzi\nthuật toán, 算法\n',
      'zh',
      'study',
      fixedNow,
    );
    expect(csvReversedVi.dueCards).toHaveLength(1);
    expect(csvReversedVi.dueCards[0]).toMatchObject({
      lemma: '算法',
      reading: '',
      gloss: 'thuật toán',
    });

    const tsvThreeCol = parseVocabImport(
      'tsv',
      '算法\tsuànfǎ\talgorithm\n',
      'zh',
      'study',
      fixedNow,
    );
    expect(tsvThreeCol.dueCards).toHaveLength(1);
    expect(tsvThreeCol.dueCards[0]).toMatchObject({
      lemma: '算法',
      reading: 'suànfǎ',
      gloss: 'algorithm',
    });

    const ankiStudy = parseVocabImport(
      'anki_txt',
      '#separator:tab\n<b>食べる</b>\tたべる\tto eat\n',
      'ja',
      'study',
      fixedNow,
    );
    expect(ankiStudy.dueCards).toHaveLength(1);
    expect(ankiStudy.dueCards[0]).toMatchObject({
      lemma: '食べる',
      reading: 'たべる',
      gloss: 'to eat',
    });
  });
});
