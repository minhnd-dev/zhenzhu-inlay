/**
 * Text in Unicode NFC form, with a way back to offsets in the text it came from.
 *
 * Some pages store accented letters decomposed (NFD): "ệ" is "e" plus two combining marks. The
 * word tokenizer and the lexicons expect composed (NFC) letters, so a block is matched in NFC while
 * the DOM is still edited at offsets in the original text.
 */
export interface NfcText {
  text: string;
  /** Maps an offset in `text` to the matching offset in the original text. */
  toOriginalOffset(offset: number): number;
}

const graphemeSegmenter =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

// Without Intl.Segmenter: a character and the combining marks after it. It misses Hangul jamo,
// which then stays decomposed, but offsets stay correct.
const CHAR_WITH_MARKS_RE = /\P{M}\p{M}*|\p{M}+/gsu;

function* splitGraphemes(text: string): Generator<{ segment: string; index: number }> {
  if (graphemeSegmenter) {
    yield* graphemeSegmenter.segment(text);
    return;
  }
  for (const match of text.matchAll(CHAR_WITH_MARKS_RE)) {
    yield { segment: match[0], index: match.index };
  }
}

const identity = (offset: number) => offset;

export function toNfc(original: string): NfcText {
  const nfc = original.normalize('NFC');
  if (nfc === original) {
    return { text: original, toOriginalOffset: identity };
  }

  // Normalizing grapheme by grapheme keeps track of where each one came from; NFC never composes
  // across a grapheme boundary. `originalOffsets[i]` is where position `i` of the result starts in
  // `original`.
  const originalOffsets: number[] = [];
  const parts: string[] = [];
  for (const { segment, index } of splitGraphemes(original)) {
    const part = segment.normalize('NFC');
    for (let k = 0; k < part.length; k += 1) {
      // Inside a grapheme that changed, there is no matching position; use its start.
      originalOffsets.push(part === segment ? index + k : index);
    }
    parts.push(part);
  }
  originalOffsets.push(original.length);

  const text = parts.join('');
  if (text !== nfc) {
    // Grapheme splitting disagreed with normalizing the whole string. Matching the original text
    // only loses matches; wrong offsets would edit the wrong part of the page.
    return { text: original, toOriginalOffset: identity };
  }
  return {
    text,
    toOriginalOffset: (offset) => {
      const mapped = originalOffsets[offset];
      if (mapped === undefined) {
        throw new RangeError(`Offset ${offset} is outside the normalized text (${text.length})`);
      }
      return mapped;
    },
  };
}
