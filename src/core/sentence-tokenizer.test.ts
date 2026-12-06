import { describe, expect, it } from 'vitest';
import { createInitialFsrsCard } from './fsrs.js';
import { tokenizeTranslatedSentence } from './sentence-tokenizer.js';

describe('tokenizeTranslatedSentence', () => {
  it('segments Chinese compounds via longest-match, splits suffix particles, and attaches localized glosses', () => {
    const tokensEn = tokenizeTranslatedSentence({
      text: '她在银行买了咖啡。',
      targetLang: 'zh',
      nativeLang: 'en',
    });

    const surfaces = tokensEn.map((t) => t.surface);
    expect(surfaces).toEqual(['她', '在', '银行', '买', '了', '咖啡']);
    expect(tokensEn.find((t) => t.surface === '银行')?.reading).toBe('yínháng');
    expect(tokensEn.find((t) => t.surface === '银行')?.gloss).toContain('bank');
    expect(tokensEn.find((t) => t.surface === '了')?.reading).toBe('le');

    const tokensVi = tokenizeTranslatedSentence({
      text: '她在银行买了咖啡。',
      targetLang: 'zh',
      nativeLang: 'vi',
    });
    expect(tokensVi.find((t) => t.surface === '银行')?.gloss).toContain('ngân hàng');
    expect(tokensVi.find((t) => t.surface === '咖啡')?.gloss).toBe('cà phê');
  });

  it('uses learner dueCards as fallback reading/gloss and dictionary entries for unknown words', () => {
    const dueCards = new Map([
      [
        '护照',
        {
          key: 'zh:护照',
          targetLang: 'zh' as const,
          lemma: '护照',
          reading: 'hùzhào',
          gloss: 'hộ chiếu',
          dueAt: Date.now(),
          fsrsCard: createInitialFsrsCard(new Date('2026-12-01T00:00:00Z')),
          source: 'local' as const,
          updatedAt: Date.now(),
        },
      ],
    ]);

    const tokens = tokenizeTranslatedSentence({
      text: '请带好护照！',
      targetLang: 'zh',
      nativeLang: 'vi',
      dueCards,
    });
    const passport = tokens.find((t) => t.surface === '护照');
    expect(passport).toEqual({
      surface: '护照',
      lemma: '护照',
      reading: 'hùzhào',
      gloss: 'hộ chiếu',
    });
  });

  it('deinflects Japanese verbs to dictionary lemmas and looks up localized glosses', () => {
    const tokens = tokenizeTranslatedSentence({
      text: '昨日、コーヒーを飲みました。',
      targetLang: 'ja',
      nativeLang: 'en',
    });

    const coffee = tokens.find((t) => t.surface === 'コーヒー');
    expect(coffee?.lemma).toBe('コーヒー');
    expect(coffee?.gloss).toContain('coffee');

    const verb = tokens.find((t) => t.lemma === '飲む');
    expect(verb).toBeDefined();
    expect(verb?.gloss).toContain('drink');
  });
});
