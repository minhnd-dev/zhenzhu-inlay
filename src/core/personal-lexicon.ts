import type { DueCardEntry, TargetLang, WordLexiconEntry } from '../shared/types.js';

const MAX_TRIGGERS_PER_CARD = 4;
const MAX_TRIGGER_WORDS = 3;

const VIETNAMESE_DIACRITIC_RE =
  /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;
const ASCII_TRIGGER_RE = /^[a-z0-9\s'-]+$/i;
const CJK_RE = /[\u3040-\u30ff\u4e00-\u9fff]/;

const SINGLE_STOPWORDS = new Set([
  'a',
  'an',
  'the',
  'to',
  'in',
  'of',
  'on',
  'at',
  'by',
  'for',
  'is',
  'be',
  'as',
  'it',
  'or',
  'and',
  'this',
  'that',
  'with',
  'from',
]);

function cleanTriggerCandidate(raw: string): string {
  return raw
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.,!?;:'"`-]+|[\s.,!?;:'"`-]+$/g, '')
    .trim();
}

function extractTriggerCandidates(gloss: string): {
  enTriggers: string[];
} {
  const parts = gloss.split(/[/;,|]+/);
  const seen = new Set<string>();
  const enTriggers: string[] = [];

  for (const part of parts) {
    if (enTriggers.length >= MAX_TRIGGERS_PER_CARD) {
      break;
    }

    const candidate = cleanTriggerCandidate(part);
    if (!candidate || CJK_RE.test(candidate)) {
      continue;
    }

    const words = candidate.split(/\s+/).filter(Boolean);
    if (words.length === 0 || words.length > MAX_TRIGGER_WORDS) {
      continue;
    }
    if (words.length === 1) {
      const only = words[0]!.toLowerCase();
      if (only.length <= 1 || SINGLE_STOPWORDS.has(only)) {
        continue;
      }
    }

    const dedupeKey = candidate.toLowerCase();
    if (seen.has(dedupeKey) || VIETNAMESE_DIACRITIC_RE.test(candidate)) {
      continue;
    }

    if (ASCII_TRIGGER_RE.test(candidate)) {
      seen.add(dedupeKey);
      enTriggers.push(candidate);
    }
  }

  return { enTriggers };
}

function mergeUniqueStrings(
  primary: readonly string[],
  secondary: readonly string[],
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of [...primary, ...secondary]) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

/**
 * Merges a user's personal study-deck / saved `dueCards` ahead of `coreLexicon` so personal
 * triggers win ties while core entries preserve their competing homonym senses.
 */
export function buildMergedLexicon(
  coreLexicon: readonly WordLexiconEntry[],
  dueCards: readonly DueCardEntry[],
  targetLang: TargetLang,
): WordLexiconEntry[] {
  const activePersonalCards = dueCards.filter(
    (card) => card.targetLang === targetLang && card.gloss.trim().length > 0,
  );
  if (activePersonalCards.length === 0) {
    return [...coreLexicon];
  }

  const coreByLemma = new Map<string, WordLexiconEntry>();
  for (const entry of coreLexicon) {
    if (entry.targetLang === targetLang && !coreByLemma.has(entry.lemma)) {
      coreByLemma.set(entry.lemma, entry);
    }
  }

  const personalEntries: WordLexiconEntry[] = [];
  const mergedCoreLemmas = new Set<string>();

  for (const card of activePersonalCards) {
    const lemma = card.lemma.trim();
    if (!lemma || mergedCoreLemmas.has(lemma)) {
      continue;
    }

    const { enTriggers } = extractTriggerCandidates(card.gloss);
    const existingCore = coreByLemma.get(lemma);

    if (existingCore) {
      mergedCoreLemmas.add(lemma);
      personalEntries.push({
        ...existingCore,
        enTriggers: mergeUniqueStrings(enTriggers, existingCore.enTriggers),
        viTriggers: [],
        targetTriggers: mergeUniqueStrings([lemma], existingCore.targetTriggers),
      });
      continue;
    }

    personalEntries.push({
      id: `personal:${targetLang}:${lemma}`,
      targetLang,
      lemma,
      reading: card.reading,
      glossEn: card.gloss,
      glossVi: card.gloss,
      level: 'none',
      enTriggers,
      viTriggers: [],
      targetTriggers: [lemma],
      isAmbiguous: true,
      senses: [
        {
          id: 'personal_match',
          descriptionEn: card.gloss,
          targetText: lemma,
          reading: card.reading,
          gloss: card.gloss,
          isMatch: true,
        },
      ],
    });
  }

  const remainingCore = coreLexicon.filter(
    (entry) => !(entry.targetLang === targetLang && mergedCoreLemmas.has(entry.lemma)),
  );
  return [...personalEntries, ...remainingCore];
}

type MergeLexicon = (
  coreLexicon: readonly WordLexiconEntry[],
  dueCards: readonly DueCardEntry[],
  targetLang: TargetLang,
) => readonly WordLexiconEntry[];

/**
 * `buildMergedLexicon` that returns the same array while the core lexicon and the cards it reads
 * are unchanged. The matcher caches its index per lexicon array, and building it is the costly
 * part (Korean verbs expand into dozens of forms each), so a new array on every viewport request
 * would rebuild it each time. Keeps one result per target language.
 */
export function createMergedLexiconCache(): MergeLexicon {
  const lastByLang = new Map<
    TargetLang,
    { core: readonly WordLexiconEntry[]; cardsKey: string; lexicon: readonly WordLexiconEntry[] }
  >();
  return (coreLexicon, dueCards, targetLang) => {
    // Every card field `buildMergedLexicon` reads, in order: order decides which card wins a tie.
    const cardsKey = dueCards
      .filter((card) => card.targetLang === targetLang)
      .map((card) => `${card.lemma}\u0000${card.reading}\u0000${card.gloss}`)
      .join('\u0001');
    const last = lastByLang.get(targetLang);
    if (last && last.core === coreLexicon && last.cardsKey === cardsKey) {
      return last.lexicon;
    }
    const lexicon = buildMergedLexicon(coreLexicon, dueCards, targetLang);
    lastByLang.set(targetLang, { core: coreLexicon, cardsKey, lexicon });
    return lexicon;
  };
}
