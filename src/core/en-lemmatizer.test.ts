import { describe, expect, it } from 'vitest';
import { resolveEnglishLemma } from './en-lemmatizer.js';

describe('en-lemmatizer', () => {
  it.each([
    ['sold', 'sell'],
    ['paid', 'pay'],
    ['sent', 'send'],
    ['spent', 'spend'],
    ['built', 'build'],
    ['broke', 'break'],
    ['broken', 'break'],
    ['drove', 'drive'],
    ['driven', 'drive'],
    ['chose', 'choose'],
    ['chosen', 'choose'],
    ['understood', 'understand'],
    ['swam', 'swim'],
    ['swum', 'swim'],
    ['flew', 'fly'],
    ['flown', 'fly'],
    ['grew', 'grow'],
    ['grown', 'grow'],
    ['drew', 'draw'],
    ['drawn', 'draw'],
    ['threw', 'throw'],
    ['thrown', 'throw'],
    ['fell', 'fall'],
    ['fallen', 'fall'],
    ['held', 'hold'],
    ['told', 'tell'],
    ['lost', 'lose'],
    ['won', 'win'],
    ['stood', 'stand'],
    ['sat', 'sit'],
    ['began', 'begin'],
    ['begun', 'begin'],
    ['sang', 'sing'],
    ['sung', 'sing'],
    ['rang', 'ring'],
    ['rung', 'ring'],
    ['wore', 'wear'],
    ['worn', 'wear'],
    ['stole', 'steal'],
    ['stolen', 'steal'],
    ['caught', 'catch'],
    ['fought', 'fight'],
    ['heard', 'hear'],
    ['meant', 'mean'],
    ['led', 'lead'],
    ['fed', 'feed'],
    ['rose', 'rise'],
    ['risen', 'rise'],
    ['forgot', 'forget'],
    ['forgotten', 'forget'],
    ['forgave', 'forgive'],
    ['forgiven', 'forgive'],
    ['hid', 'hide'],
    ['hidden', 'hide'],
    ['bit', 'bite'],
    ['bitten', 'bite'],
    ['shook', 'shake'],
    ['shaken', 'shake'],
    ['woke', 'wake'],
    ['woken', 'wake'],
    ['feet', 'foot'],
    ['teeth', 'tooth'],
    ['mice', 'mouse'],
    ['geese', 'goose'],
    ['knives', 'knife'],
    ['wives', 'wife'],
    ['lives', 'life'],
    ['wolves', 'wolf'],
    ['halves', 'half'],
    ['shelves', 'shelf'],
    ['thieves', 'thief'],
    ['loaves', 'loaf'],
    ['calves', 'calf'],
    ['oxen', 'ox'],
    ['cacti', 'cactus'],
    ['fungi', 'fungus'],
    ['nuclei', 'nucleus'],
    ['analyses', 'analysis'],
    ['crises', 'crisis'],
    ['theses', 'thesis'],
    ['phenomena', 'phenomenon'],
    ['criteria', 'criterion'],
  ])('maps irregular surface %s -> %s', (surface, expected) => {
    const dict = new Set([expected]);
    expect(resolveEnglishLemma(surface, dict)).toBe(expected);
  });

  it('resolves "leaves" to "leave" or "leaf" depending on dictionary contents', () => {
    expect(resolveEnglishLemma('leaves', new Set(['leave']))).toBe('leave');
    expect(resolveEnglishLemma('leaves', new Set(['leaf']))).toBe('leaf');
  });

  it('does not falsely strip short function words or fall through from irregulars', () => {
    // Even if unrelated nouns hi / doe / ha / wa / ye are present, function words must never strip to them.
    const nounTrapDict = new Set(['hi', 'doe', 'ha', 'wa', 'ye', 'be']);
    expect(resolveEnglishLemma('his', nounTrapDict)).toBe('his');
    expect(resolveEnglishLemma('yes', nounTrapDict)).toBe('yes');
    expect(resolveEnglishLemma('does', nounTrapDict)).toBe('does');
    expect(resolveEnglishLemma('has', nounTrapDict)).toBe('has');
    expect(resolveEnglishLemma('was', nounTrapDict)).toBe('be');
  });

  it('is immune to Object.prototype property names', () => {
    const empty = new Set<string>();
    expect(resolveEnglishLemma('constructor')).toBe('constructor');
    expect(resolveEnglishLemma('toString', empty)).toBe('tostring');
    expect(resolveEnglishLemma('valueOf', empty)).toBe('valueof');
    expect(resolveEnglishLemma('__proto__', empty)).toBe('__proto__');
  });
});
