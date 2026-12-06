import { describe, expect, it } from 'vitest';
import { multiTokenWordsFor } from './multi-token-words.js';
import { findWordBoundaries, type WordToken } from './word-boundaries.js';

function tokensOf(text: string): WordToken[] {
  return [...text.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => ({
    lower: m[0].toLowerCase(),
    start: m.index,
    end: m.index + m[0].length,
  }));
}

/**
 * Splits `text` into words at the boundaries found with the English word list plus `extraWords`.
 */
function wordsOf(text: string, extraWords: readonly string[] = []): string[] {
  const tokens = tokensOf(text);
  const known = multiTokenWordsFor('en');
  const extra = new Set(extraWords);
  const boundaries = findWordBoundaries(
    text,
    tokens,
    (phrase, original) => known?.has(phrase, original) === true || extra.has(phrase),
  );
  const words: string[] = [];
  let current: WordToken[] = [];
  for (const token of tokens) {
    if (boundaries.has(token.start) && current.length > 0) {
      words.push(current.map((s) => s.lower).join(' '));
      current = [];
    }
    current.push(token);
  }
  if (current.length > 0) words.push(current.map((s) => s.lower).join(' '));
  return words;
}

describe('findWordBoundaries', () => {
  it('prefers fewer words, then fewer one-token words, then a longer first word', () => {
    // Two words beat three.
    expect(wordsOf('xa xb xc xd', ['xa xb', 'xc xd', 'xb xc'])).toEqual(['xa xb', 'xc xd']);
    // Two words each way; the split without a one-token word wins.
    expect(wordsOf('xa xb xc xd', ['xa xb xc', 'xa xb', 'xc xd'])).toEqual(['xa xb', 'xc xd']);
    // A full tie goes to the longer first word.
    expect(wordsOf('xa xb xc', ['xa xb', 'xb xc'])).toEqual(['xa xb', 'xc']);
  });

  it.each([
    ['I ate two hot dogs and an ice cream', ['i', 'ate', 'two', 'hot dogs', 'and', 'an', 'ice cream']],
    ['The post office is closed', ['the', 'post office', 'is', 'closed']],
    ['The dog is hot', ['the', 'dog', 'is', 'hot']],
    // A kind of its last word ("red wine" is a wine) keeps both words.
    ['A glass of red wine', ['a', 'glass', 'of', 'red', 'wine']],
    // Literal readings of WordNet entries that start with a function word.
    ['I live in the city and stay at home', ['i', 'live', 'in', 'the', 'city', 'and', 'stay', 'at', 'home']],
  ])('splits English %j into words and phrases', (text, expected) => {
    expect(wordsOf(text)).toEqual(expected);
  });

  it('keeps a hyphenated compound as one word', () => {
    const text = 'a dog-friendly cafe with hot-dog stands';
    const boundaries = findWordBoundaries(text, tokensOf(text), () => false);
    const dog = text.indexOf('dog');
    expect(boundaries.has(dog)).toBe(true); // start of "dog-friendly"
    expect(boundaries.has(dog + 'dog'.length)).toBe(false);
    expect(boundaries.has(text.indexOf('dog', dog + 1))).toBe(false); // "dog" inside "hot-dog"
  });

  it('never joins tokens across punctuation', () => {
    expect(wordsOf('We had ice, cream is separate', ['ice cream'])).toEqual([
      'we',
      'had',
      'ice',
      'cream',
      'is',
      'separate',
    ]);
  });

  it('treats a phrase the caller knows as one word', () => {
    expect(wordsOf('xyz abc', ['xyz abc'])).toEqual(['xyz abc']);
    expect(wordsOf('xyz abc')).toEqual(['xyz', 'abc']);
  });

  it('returns no boundaries for text without tokens', () => {
    expect(findWordBoundaries('—', [], () => false).size).toBe(0);
  });
});
