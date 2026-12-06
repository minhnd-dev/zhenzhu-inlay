import enPhrases from '../shared/data/en-phrases.json';
import type { SourceLang } from '../shared/types.js';
import { EN_EXTRA_NAMES } from './en-phrases-extra.js';

/** Words of two to four space-separated tokens, for `findWordBoundaries`. */
export interface MultiTokenWords {
  /**
   * Whether `phrase` (lowercase, single spaces) is one word where the page has `original` (the same
   * tokens as written, possibly with other whitespace between them).
   */
  has(phrase: string, original: string): boolean;
}

/**
 * English: noun phrases of Open English WordNet that do not mean what their words say
 * (`scripts/dicts/build-en-phrases.mjs`), such as "hot dog" or "ice cream", in any case; and names
 * such as "White House" or "New York", only when capitalized as written.
 */
function buildEnglish(): MultiTokenWords {
  const phrases = new Set(enPhrases.phrases);
  const names = new Map<string, string>();
  for (const name of [...enPhrases.names, ...EN_EXTRA_NAMES]) {
    names.set(name.toLowerCase(), name);
  }
  return {
    has: (phrase, original) => {
      if (phrases.has(phrase)) return true;
      const name = names.get(phrase);
      return name !== undefined && isCapitalizedLike(original, name);
    },
  };
}

/** Whether every word that starts with a capital in `name` starts with one in `original` too. */
function isCapitalizedLike(original: string, name: string): boolean {
  const originalWords = original.split(/\s+/);
  const nameWords = name.split(' ');
  if (originalWords.length !== nameWords.length) return false;
  return nameWords.every((word, i) => !startsUppercase(word) || startsUppercase(originalWords[i] ?? ''));
}

function startsUppercase(word: string): boolean {
  const first = word.charAt(0);
  return first !== first.toLowerCase();
}

// Built on first use: a service worker that never matches English pays nothing for the English
// list.
let enCache: MultiTokenWords | undefined;

/**
 * The multi-token words of `lang`, or undefined when its words never span a space: Chinese and
 * Japanese are segmented without spaces, and a Korean word is one space-separated unit.
 */
export function multiTokenWordsFor(lang: SourceLang): MultiTokenWords | undefined {
  switch (lang) {
    case 'en': {
      enCache ??= buildEnglish();
      return enCache;
    }
    case 'zh':
    case 'ja':
    case 'ko':
      return undefined;
    default: {
      const unhandled: never = lang;
      throw new Error(`Unhandled source language: ${String(unhandled)}`);
    }
  }
}
