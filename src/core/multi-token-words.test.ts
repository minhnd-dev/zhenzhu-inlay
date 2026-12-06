import { describe, expect, it } from 'vitest';
import { multiTokenWordsFor } from './multi-token-words.js';

describe('multiTokenWordsFor', () => {
  const en = multiTokenWordsFor('en')!;

  it('counts an opaque phrase in any case, with its plural', () => {
    expect(en.has('hot dog', 'hot dog')).toBe(true);
    expect(en.has('hot dogs', 'HOT DOGS')).toBe(true);
  });

  it('counts a name whose last word is lowercase in any case', () => {
    expect(en.has('easter eggs', 'easter eggs')).toBe(true);
    expect(en.has('french toast', 'french toast')).toBe(true);
  });

  it('counts a capitalized name only when the page capitalizes it', () => {
    expect(en.has('white house', 'White House')).toBe(true);
    expect(en.has('white house', 'THE WHITE HOUSE'.slice(4))).toBe(true);
    expect(en.has('white house', 'white house')).toBe(false);
    expect(en.has('white house', 'white House')).toBe(false);
  });

  it('ignores lowercase connectors inside a name, but not its capitalized words', () => {
    expect(en.has('bay of pigs', 'Bay of Pigs')).toBe(true);
    expect(en.has('bay of pigs', 'Bay Of Pigs')).toBe(true);
    expect(en.has('bay of pigs', 'bay of pigs')).toBe(false);
  });

  it('accepts other whitespace between the words of a name', () => {
    expect(en.has('new york', 'New York')).toBe(true);
    expect(en.has('new york', 'New\n  York')).toBe(true);
  });

  it('does not count a name when the original has a different number of words', () => {
    expect(en.has('new york', 'NewYork')).toBe(false);
  });

  it('has no multi-token words for languages written without spaces between words', () => {
    expect(multiTokenWordsFor('zh')).toBeUndefined();
    expect(multiTokenWordsFor('ja')).toBeUndefined();
    expect(multiTokenWordsFor('ko')).toBeUndefined();
  });
});
