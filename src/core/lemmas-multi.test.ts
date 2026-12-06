import { describe, expect, it } from 'vitest';
import { resolveEnglishLemma } from './en-lemmatizer.js';
import { resolveSpanishLemma } from './es-lemmatizer.js';
import { resolveKoreanLemma } from './ko-lemmatizer.js';
import { tokenizeTranslatedSentence } from './sentence-tokenizer.js';

describe('multi-language lemmatizers & sentence tokenizers', () => {
  it('resolves Korean noun particles and conjugated verbs against known words', () => {
    const dict = new Set(['커피', '학교', '먹다', '공부하다', '가다']);
    expect(resolveKoreanLemma('커피를', dict)).toBe('커피');
    expect(resolveKoreanLemma('학교에서', dict)).toBe('학교');
    expect(resolveKoreanLemma('먹었습니다', dict)).toBe('먹다');
    expect(resolveKoreanLemma('공부해요', dict)).toBe('공부하다');
    expect(resolveKoreanLemma('갔습니다', dict)).toBe('가다');
  });

  it('resolves Spanish plurals and regular/irregular verbs', () => {
    const dict = new Set(['libro', 'ciudad', 'ser', 'ir', 'hablar', 'comer']);
    expect(resolveSpanishLemma('libros', dict)).toBe('libro');
    expect(resolveSpanishLemma('ciudades', dict)).toBe('ciudad');
    expect(resolveSpanishLemma('fue', dict)).toBe('ser');
    expect(resolveSpanishLemma('hablamos', dict)).toBe('hablar');
    expect(resolveSpanishLemma('comiendo', dict)).toBe('comer');
  });

  it('resolves English plurals and irregular/inflected verbs', () => {
    const dict = new Set([
      'book', 'city', 'study', 'stop', 'go', 'think',
      'sell', 'pay', 'understand', 'foot', 'knife', 'analysis', 'criterion',
    ]);
    expect(resolveEnglishLemma('books', dict)).toBe('book');
    expect(resolveEnglishLemma('cities', dict)).toBe('city');
    expect(resolveEnglishLemma('studied', dict)).toBe('study');
    expect(resolveEnglishLemma('stopping', dict)).toBe('stop');
    expect(resolveEnglishLemma('went', dict)).toBe('go');
    expect(resolveEnglishLemma('thought', dict)).toBe('think');
    expect(resolveEnglishLemma('sold', dict)).toBe('sell');
    expect(resolveEnglishLemma('paid', dict)).toBe('pay');
    expect(resolveEnglishLemma('understood', dict)).toBe('understand');
    expect(resolveEnglishLemma('feet', dict)).toBe('foot');
    expect(resolveEnglishLemma('knives', dict)).toBe('knife');
    expect(resolveEnglishLemma('analyses', dict)).toBe('analysis');
    expect(resolveEnglishLemma('criteria', dict)).toBe('criterion');
  });

  it('tokenizes ko, es, and en translated sentences with localized glosses', () => {
    const koTokens = tokenizeTranslatedSentence({
      text: '오늘 학교에서 커피를 마셔요.',
      targetLang: 'ko',
      nativeLang: 'en',
      knownWords: new Set(['학교', '커피']),
    });
    expect(koTokens.some((t) => t.surface === '학교' || t.surface === '학교에서')).toBe(true);
    expect(koTokens.find((t) => t.lemma === '오늘')?.gloss).toBe('today');

    const esTokens = tokenizeTranslatedSentence({
      text: 'Hoy voy a la biblioteca para leer libros.',
      targetLang: 'es',
      nativeLang: 'en',
      knownWords: new Set(['libro']),
    });
    expect(esTokens.find((t) => t.surface === 'libros')?.lemma).toBe('libro');
    expect(esTokens.find((t) => t.lemma === 'biblioteca')?.gloss).toBe('library');

    const enTokens = tokenizeTranslatedSentence({
      text: 'Walking to the library with friends today.',
      targetLang: 'en',
      nativeLang: 'vi',
      knownWords: new Set(['friend']),
    });
    expect(enTokens.find((t) => t.surface === 'friends')?.lemma).toBe('friend');
    expect(enTokens.find((t) => t.lemma === 'library')?.gloss).toBe('thư viện');
  });
});
