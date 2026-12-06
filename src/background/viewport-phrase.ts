import {
  evaluateSentenceI1
} from '../core/i1-evaluator.js';
import { tokenizeTranslatedSentence } from '../core/sentence-tokenizer.js';
import { InlayError } from '../shared/errors.js';
import { logger } from '../shared/logger.js';
import {
  type BlockTransformError,
  type BlockTransformResult, type DueCardEntry, type NativeLang, type SourceLang,
  type SpanReplacement, type TargetLang,
  type TranslationStyle
} from '../shared/types.js';
import {
  type ExtractedPhraseItem
} from './providers/gemini-translate.js';
import { httpDeps } from './providers/http.js';
import {
  CachedExtractedPhrasesSchema,
  makePhraseCacheKey,
  readCachedValue,
  writeCachedValue,
  type CachedExtractedPhrase,
} from './l1-cache.js';
import { createByokLlm, resolveTranslation } from './byok.js';
import { toBlockTransformError } from './responses.js';
import {
  coreLexiconLemmas,
  dueHintLemmas,
  type ViewportContext,
  type ViewportPayload,
  type ViewportResult,
} from './viewport-shared.js';

const WORD_CHAR_RE = /[\p{L}\p{N}]/u;

function isPhraseBoundaryValid(
  blockText: string,
  start: number,
  end: number,
  pageLang: SourceLang,
): boolean {
  if (pageLang === 'zh' || pageLang === 'ja') {
    return true;
  }
  const firstChar = blockText[start];
  const lastChar = blockText[end - 1];
  const beforeChar = start > 0 ? blockText[start - 1] : undefined;
  const afterChar = end < blockText.length ? blockText[end] : undefined;
  if (firstChar !== undefined && WORD_CHAR_RE.test(firstChar) && beforeChar !== undefined && WORD_CHAR_RE.test(beforeChar)) {
    return false;
  }
  if (lastChar !== undefined && WORD_CHAR_RE.test(lastChar) && afterChar !== undefined && WORD_CHAR_RE.test(afterChar)) {
    return false;
  }
  return true;
}

function alignExtractedPhrasesToBlock(
  blockId: string,
  blockText: string,
  phrases: readonly ExtractedPhraseItem[],
  pageLang: SourceLang,
): CachedExtractedPhrase[] {
  const accepted: Array<{
    start: number;
    end: number;
    phrase: ExtractedPhraseItem;
  }> = [];

  for (const phrase of phrases) {
    const needle = phrase.matchedText;
    if (!needle || needle.length > blockText.length) {
      continue;
    }

    let searchFrom = 0;
    while (searchFrom <= blockText.length - needle.length) {
      const idx = blockText.indexOf(needle, searchFrom);
      if (idx === -1) {
        break;
      }
      const end = idx + needle.length;
      searchFrom = idx + 1;

      if (!isPhraseBoundaryValid(blockText, idx, end, pageLang)) {
        continue;
      }

      const overlaps = accepted.some((existing) => idx < existing.end && end > existing.start);
      if (overlaps) {
        continue;
      }

      accepted.push({
        start: idx,
        end,
        phrase,
      });
      break;
    }
  }

  accepted.sort((a, b) => a.start - b.start);

  return accepted.map((item, idx) => ({
    spanId: `${blockId}_p${idx}`,
    start: item.start,
    end: item.end,
    matchedText: blockText.slice(item.start, item.end),
    translated: item.phrase.translated,
    reading: item.phrase.reading,
    gloss: item.phrase.gloss,
    tokens: item.phrase.tokens,
  }));
}

function buildPhraseSpanReplacements(
  phrases: readonly CachedExtractedPhrase[],
  knownWords: ReadonlySet<string>,
  dueCards: ReadonlyMap<string, DueCardEntry>,
  targetLang: TargetLang,
  nativeLang: NativeLang,
  style: TranslationStyle,
  cacheHit: boolean,
  coreLexiconSet: ReadonlySet<string>,
): SpanReplacement[] {
  return phrases.map((p) => {
    const resolvedTokens =
      p.tokens.length > 0
        ? p.tokens
        : tokenizeTranslatedSentence({
            text: p.translated,
            targetLang,
            nativeLang,
            knownWords,
            dueCards,
          });
    const evaluated = evaluateSentenceI1({
      sentenceId: p.spanId,
      sourceSentence: p.matchedText,
      targetSentence: p.translated,
      tokens: resolvedTokens,
      knownWords,
      dueCards,
      targetLang,
      style,
      triageScore: 4,
      cacheHit,
      coreLexiconSet,
    });
    const dueTok = evaluated.tokens.find((t) => t.isDue);
    const learningTok = evaluated.tokens.find((t) => t.isLearningTarget);
    const primaryTok = dueTok ?? learningTok ?? evaluated.tokens[0];
    const fallbackReading = evaluated.tokens
      .map((t) => t.reading)
      .filter(Boolean)
      .join(' ');

    return {
      spanId: p.spanId,
      start: p.start,
      end: p.end,
      matchedText: p.matchedText,
      replacementText: p.translated,
      lemma: primaryTok?.lemma ?? p.translated,
      reading: p.reading || fallbackReading,
      gloss: p.gloss || p.matchedText,
      confidence: 1,
      usedAi: true,
      isDue: evaluated.hasDueWord,
      ...(dueTok?.fsrsCard ? { fsrsCard: dueTok.fsrsCard } : {}),
      tokens: evaluated.tokens,
      isPhrase: true,
    };
  });
}

function trimPhrasesToBudget(results: BlockTransformResult[], maxPhrases: number): void {
  const entries: Array<{ blockIdx: number; spanIdx: number; span: SpanReplacement }> = [];
  for (let b = 0; b < results.length; b += 1) {
    const spans = results[b]?.spanReplacements;
    if (!spans) continue;
    for (let s = 0; s < spans.length; s += 1) {
      const span = spans[s];
      if (span) {
        entries.push({ blockIdx: b, spanIdx: s, span });
      }
    }
  }
  if (entries.length <= maxPhrases) {
    return;
  }
  // Prioritize due phrases first, then round-robin by spanIdx across blocks so phrases stay spread out.
  entries.sort((a, b) => {
    if (a.span.isDue !== b.span.isDue) return a.span.isDue ? -1 : 1;
    if (a.spanIdx !== b.spanIdx) return a.spanIdx - b.spanIdx;
    return a.blockIdx - b.blockIdx;
  });
  const kept = new Set(entries.slice(0, maxPhrases));
  const byBlock = new Map<number, SpanReplacement[]>();
  for (const item of entries) {
    if (!kept.has(item)) continue;
    const list = byBlock.get(item.blockIdx) ?? [];
    list.push(item.span);
    byBlock.set(item.blockIdx, list);
  }
  for (let b = 0; b < results.length; b += 1) {
    const res = results[b];
    if (!res?.spanReplacements) continue;
    res.spanReplacements = (byBlock.get(b) ?? []).sort((a, c) => a.start - c.start);
  }
}

/** Phrase immersion with the user's own LLM: the model picks and translates phrases per block. */
export async function processRealPhraseViewport(
  payload: ViewportPayload,
  ctx: ViewportContext,
): Promise<ViewportResult> {
  const { db, settings, learner } = ctx;
  const knownWords = learner.allKnown;
  const dueCards = learner.dueCards;
  const nowMs = ctx.nowFn();
  const coreLexiconSet = coreLexiconLemmas(payload.targetLang);
  const dueHints = dueHintLemmas(learner);

  const resultsByIndex = new Array<BlockTransformResult>(payload.blocks.length);

  interface PhraseMissBlock {
    index: number;
    blockId: string;
    text: string;
    cacheKey: string;
  }

  const misses: PhraseMissBlock[] = [];

  for (let i = 0; i < payload.blocks.length; i += 1) {
    const block = payload.blocks[i];
    if (!block) continue;

    const cacheKey = makePhraseCacheKey(
      payload.targetLang,
      payload.pageLang,
      settings.nativeLang,
      payload.depth,
      payload.level,
      block.text,
    );

    const cachedPhrases = await readCachedValue(db, cacheKey, CachedExtractedPhrasesSchema, nowMs);
    if (cachedPhrases) {
      resultsByIndex[i] = {
        blockId: block.blockId,
        mode: 'word_phrase',
        spanReplacements: buildPhraseSpanReplacements(
          cachedPhrases,
          knownWords,
          dueCards,
          payload.targetLang,
          settings.nativeLang,
          payload.style,
          true,
          coreLexiconSet,
        ),
      };
      continue;
    }

    misses.push({
      index: i,
      blockId: block.blockId,
      text: block.text,
      cacheKey,
    });
  }

  const maxPhrasesForPass = Math.max(
    1,
    Math.round((payload.blocks.length * settings.densityPercent) / 10),
  );

  if (misses.length === 0) {
    trimPhrasesToBudget(resultsByIndex, maxPhrasesForPass);
    return {
      blockResults: resultsByIndex,
      providerUsed: 'local_only',
    };
  }

  const route = resolveTranslation(settings);
  const extractedByBlockId = new Map<string, ExtractedPhraseItem[]>();
  let batchError: BlockTransformError | undefined;

  if (route.kind !== 'llm') {
    // Inlay Cloud phrases go through word sense, so only an unconfigured LLM reaches here.
    batchError = toBlockTransformError(
      new InlayError(
        'unauthenticated',
        route.kind === 'unconfigured'
          ? route.message
          : 'Phrase immersion needs an LLM in the Translation section of Settings.',
      ),
    );
  } else {
    try {
      const outputs = await createByokLlm(route.llm, httpDeps(ctx.deps)).extractPhrases({
        sourceLang: payload.pageLang,
        glossLang: settings.nativeLang,
        targetLang: payload.targetLang,
        level: payload.level,
        blocks: misses.map((m) => ({ blockId: m.blockId, text: m.text })),
        dueHints,
      });
      for (const item of outputs) {
        extractedByBlockId.set(item.blockId, item.phrases);
      }
    } catch (err) {
      batchError = toBlockTransformError(err);
      logger.warn('viewport.phrases_failed', {
        code: batchError.code,
        blockCount: misses.length,
      });
    }
  }

  for (const miss of misses) {
    if (batchError) {
      resultsByIndex[miss.index] = {
        blockId: miss.blockId,
        mode: 'word_phrase',
        spanReplacements: [],
        error: batchError,
      };
      continue;
    }

    const rawPhrases = extractedByBlockId.get(miss.blockId);
    if (rawPhrases === undefined) {
      // The model left this block out (or it was past the batch limit). Show nothing for now and
      // do not cache, so the next pass asks again instead of hiding the block for the whole TTL.
      resultsByIndex[miss.index] = {
        blockId: miss.blockId,
        mode: 'word_phrase',
        spanReplacements: [],
      };
      continue;
    }
    const aligned = alignExtractedPhrasesToBlock(
      miss.blockId,
      miss.text,
      rawPhrases,
      payload.pageLang,
    );

    await writeCachedValue(
      db,
      {
        cacheKey: miss.cacheKey,
        kind: 'phrase',
        schema: CachedExtractedPhrasesSchema,
        value: aligned,
      },
      nowMs,
    );

    resultsByIndex[miss.index] = {
      blockId: miss.blockId,
      mode: 'word_phrase',
      spanReplacements: buildPhraseSpanReplacements(
        aligned,
        knownWords,
        dueCards,
        payload.targetLang,
        settings.nativeLang,
        payload.style,
        false,
        coreLexiconSet,
      ),
    };
  }

  trimPhrasesToBudget(resultsByIndex, maxPhrasesForPass);

  return {
    blockResults: resultsByIndex,
    providerUsed: 'byok',
  };
}
