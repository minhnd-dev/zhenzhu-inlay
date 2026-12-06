/**
 * Finds where words start and end when a word can span several space-separated tokens:
 * Vietnamese writes "danh sách" (list) as two syllables, and English writes "hot dog" as two
 * words. A lexicon match is kept only when it starts and ends on one of these boundaries, so "sách"
 * (book) is not replaced inside "danh sách", nor "dog" inside "hot dog".
 */

const MAX_WORD_TOKENS = 4;
const WHITESPACE_ONLY_RE = /^\s+$/;
// A single hyphen between two tokens joins them into one word: "hot-dog", "dog-friendly".
const HYPHEN_RE = /^[-\u2010\u2011]$/;

export interface WordToken {
  /** Lowercased text of the token. */
  lower: string;
  start: number;
  end: number;
}

/**
 * A word of the text after hyphenated tokens are joined. `head` is the part before the first
 * hyphen of a joined word ("york" in "york-based"), so a multi-token word can end inside it.
 */
interface JoinedWord extends WordToken {
  head?: { lower: string; end: number };
}

/** Score of a segmentation; lower is better. Compared field by field. */
interface SegmentationCost {
  words: number;
  singleTokenWords: number;
}

function isBetter(a: SegmentationCost, b: SegmentationCost): boolean {
  if (a.words !== b.words) return a.words < b.words;
  return a.singleTokenWords < b.singleTokenWords;
}

/**
 * Offsets in `text` where a word starts or ends.
 *
 * Tokens joined by a single hyphen are one word ("dog-friendly"), so no boundary falls inside it.
 * When a multi-token word ends at the first part of such a compound ("New York-based"), the
 * compound joins that word, so no boundary falls inside "New York" either.
 * Words joined only by whitespace form a run; punctuation or any other character ends it. Each run
 * is split into the fewest words, where a word is one token or a phrase of two to four tokens for
 * which `isMultiTokenWord(lowercasePhrase, originalText)` is true. Ties go to the split with fewer one-token words, then to the
 * one whose earlier words are longer: "cửa hàng năm nay" is "cửa hàng | năm | nay", not
 * "cửa | hàng năm | nay".
 */
export function findWordBoundaries(
  text: string,
  tokens: readonly WordToken[],
  isMultiTokenWord: (phrase: string, original: string) => boolean,
): Set<number> {
  const words = joinHyphenated(text, tokens);
  const boundaries = new Set<number>();
  let runStart = 0;
  for (let i = 1; i <= words.length; i += 1) {
    const endsRun =
      i === words.length || !WHITESPACE_ONLY_RE.test(text.slice(words[i - 1]!.end, words[i]!.start));
    if (endsRun) {
      addRunBoundaries(text, words.slice(runStart, i), isMultiTokenWord, boundaries);
      runStart = i;
    }
  }
  return boundaries;
}

/** Merges tokens separated by a single hyphen into one token spanning them all. */
function joinHyphenated(text: string, tokens: readonly WordToken[]): JoinedWord[] {
  const joined: JoinedWord[] = [];
  for (const token of tokens) {
    const previous = joined.at(-1);
    if (previous && HYPHEN_RE.test(text.slice(previous.end, token.start))) {
      joined[joined.length - 1] = {
        lower: `${previous.lower}-${token.lower}`,
        start: previous.start,
        end: token.end,
        head: previous.head ?? { lower: previous.lower, end: previous.end },
      };
    } else {
      joined.push(token);
    }
  }
  return joined;
}

/**
 * Splits one run into the fewest words by dynamic programming from the end of the run:
 * `best[i]` is the cheapest split of the tokens from `i` on, and `wordEnd[i]` where its first word
 * ends.
 */
function addRunBoundaries(
  text: string,
  run: readonly JoinedWord[],
  isMultiTokenWord: (phrase: string, original: string) => boolean,
  boundaries: Set<number>,
): void {
  const best: SegmentationCost[] = [];
  const wordEnd: number[] = [];
  best[run.length] = { words: 0, singleTokenWords: 0 };

  for (let start = run.length - 1; start >= 0; start -= 1) {
    // A single token is always a word, so that split exists for every position.
    const afterFirst = best[start + 1]!;
    let bestCost: SegmentationCost = {
      words: afterFirst.words + 1,
      singleTokenWords: afterFirst.singleTokenWords + 1,
    };
    let bestEnd = start + 1;

    const phraseStart = run[start]!.start;
    let leading = run[start]!.lower;
    for (let end = start + 2; end <= run.length && end - start <= MAX_WORD_TOKENS; end += 1) {
      const last = run[end - 1]!;
      const isWord =
        isMultiTokenWord(`${leading} ${last.lower}`, text.slice(phraseStart, last.end)) ||
        (last.head !== undefined &&
          isMultiTokenWord(`${leading} ${last.head.lower}`, text.slice(phraseStart, last.head.end)));
      leading = `${leading} ${last.lower}`;
      if (!isWord) continue;
      const rest = best[end]!;
      const cost: SegmentationCost = { words: rest.words + 1, singleTokenWords: rest.singleTokenWords };
      // `end` counts up, so on a tie the longer first word wins.
      if (!isBetter(bestCost, cost)) {
        bestCost = cost;
        bestEnd = end;
      }
    }
    best[start] = bestCost;
    wordEnd[start] = bestEnd;
  }

  for (let start = 0; start < run.length; start = wordEnd[start]!) {
    boundaries.add(run[start]!.start);
    boundaries.add(run[wordEnd[start]! - 1]!.end);
  }
}
