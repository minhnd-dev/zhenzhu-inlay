import {
  evaluateSentenceI1,
  passesStrictI1Filter,
  type RawTranslatedToken,
} from '../core/i1-evaluator.js';
import { tokenizeTranslatedSentence } from '../core/sentence-tokenizer.js';
import {
  splitIntoSentences
} from '../core/zh-segmenter.js';
import { InlayError, InlayInvariantError } from '../shared/errors.js';
import { logger } from '../shared/logger.js';
import {
  type BlockTransformError,
  type BlockTransformResult, type DueCardEntry, type NativeLang, type ProviderMode,
  type SentenceTransform, type SourceLang, type TargetLang
} from '../shared/types.js';
import { getProCloudSession, recordTrialRemaining, resolveCloudContext } from './cloud-session.js';
import {
  callCloudImmerse,
  codePointLength,
  fetchProAccount,
  MAX_CLOUD_IMMERSE_SENTENCE_CHARS,
} from './providers/cloud-client.js';
import {
  triageSentencesForI1,
  type DecisionEndpoint,
} from './providers/gemini-decision.js';
import { type TranslatedSentenceOutput } from './providers/gemini-translate.js';
import { httpDeps } from './providers/http.js';
import {
  MAX_TRANSLATE_SENTENCES_PER_CALL,
  MAX_TRIAGE_SENTENCES_PER_CALL,
} from './providers/shared-prompts.js';
import {
  CachedSentenceTranslationsSchema,
  makeImmerseCacheKey,
  readCachedValue,
  writeCachedValue,
  type CachedSentenceTranslation,
} from './l1-cache.js';
import {
  createByokLlm,
  resolveTranslation,
  resolveTriageEndpoint,
  type LlmConfig,
} from './byok.js';
import { toBlockTransformError } from './responses.js';
import {
  coreLexiconLemmas,
  dueHintLemmas,
  type ViewportContext,
  type ViewportPayload,
  type ViewportResult,
} from './viewport-shared.js';

/** Paragraph mode translates at most this many sentences of each block... */
const MAX_PARAGRAPH_SENTENCES_PER_BLOCK = 4;
/** ...and at most this many in one viewport pass, which bounds the paid calls per scroll. */
const MAX_PARAGRAPH_SENTENCES_PER_PASS = 12;

function extractDueTerms(dueCards: ReadonlyMap<string, DueCardEntry>): string[] {
  const dueTerms: string[] = [];
  for (const card of dueCards.values()) {
    if (card.lemma.trim()) {
      dueTerms.push(card.lemma.trim());
    }
    for (const part of card.gloss.toLowerCase().split(/[,;/\s]+/)) {
      const clean = part.trim();
      if (clean.length >= 3) {
        dueTerms.push(clean);
      }
    }
  }
  return dueTerms;
}

function textMatchesDueTerm(text: string, dueTerms: readonly string[], pageLang: SourceLang): boolean {
  if (dueTerms.length === 0) return false;
  const isCjk = pageLang === 'zh' || pageLang === 'ja';
  const lower = isCjk ? '' : text.toLowerCase();
  return dueTerms.some((term) => (isCjk ? text.includes(term) : lower.includes(term.toLowerCase())));
}

function selectCandidateSentencesLocally(
  candidates: readonly { sentenceId: string; text: string }[],
  dueCards: ReadonlyMap<string, DueCardEntry>,
  pageLang: SourceLang,
  maxSelect: number = 4,
): Array<{ sentenceId: string; text: string; score: number }> {
  const dueTerms = extractDueTerms(dueCards);
  const isCjk = pageLang === 'zh' || pageLang === 'ja';
  const scored = candidates.map((cand, index) => {
    const matchesDue = textMatchesDueTerm(cand.text, dueTerms, pageLang);
    const len = cand.text.trim().length;
    const isIdealLength = isCjk ? len >= 12 && len <= 45 : len >= 45 && len <= 150;
    const isOkLength = isCjk ? len >= 8 && len <= 65 : len >= 25 && len <= 220;

    let rank = 0;
    if (matchesDue) rank += 100;
    if (isIdealLength) rank += 30;
    else if (isOkLength) rank += 15;
    rank -= index * 0.001;

    return {
      sentenceId: cand.sentenceId,
      text: cand.text,
      score: matchesDue ? 4 : 3,
      rank,
    };
  });

  scored.sort((a, b) => b.rank - a.rank);
  return scored.slice(0, maxSelect).map(({ sentenceId, text, score }) => ({
    sentenceId,
    text,
    score,
  }));
}

function resolveTokensForSentence(
  targetSentence: string,
  rawTokens: readonly RawTranslatedToken[],
  targetLang: TargetLang,
  nativeLang: NativeLang,
  knownWords: ReadonlySet<string>,
  dueCards: ReadonlyMap<string, DueCardEntry>,
): readonly RawTranslatedToken[] {
  if (rawTokens.length > 0) {
    return rawTokens;
  }
  return tokenizeTranslatedSentence({
    text: targetSentence,
    targetLang,
    nativeLang,
    knownWords,
    dueCards,
  });
}

function computeSentencePassBudget(totalSentences: number, densityPercent: number): number {
  if (totalSentences <= 0) return 0;
  const ratio = Math.min(1, Math.max(0.05, densityPercent / 20));
  return Math.min(MAX_PARAGRAPH_SENTENCES_PER_PASS, Math.max(1, Math.round(totalSentences * ratio)));
}

function computeParagraphBlockBudget(blockCount: number, densityPercent: number): number {
  if (blockCount <= 0) return 0;
  const ratio = Math.min(1, Math.max(0.05, densityPercent / 20));
  return Math.max(1, Math.round(blockCount * ratio));
}

function selectActiveParagraphBlockIndices(
  blocks: ReadonlyArray<{ text: string }>,
  maxBlocks: number,
  dueCards: ReadonlyMap<string, DueCardEntry>,
  pageLang: SourceLang,
): Set<number> {
  if (blocks.length <= maxBlocks) {
    return new Set(blocks.map((_, idx) => idx));
  }
  const dueTerms = extractDueTerms(dueCards);
  const ranked = blocks.map((b, idx) => ({
    idx,
    hasDue: textMatchesDueTerm(b.text, dueTerms, pageLang),
  }));
  ranked.sort((a, b) => {
    if (a.hasDue !== b.hasDue) return a.hasDue ? -1 : 1;
    return a.idx - b.idx;
  });
  return new Set(ranked.slice(0, maxBlocks).map((r) => r.idx));
}

function trimSentenceResultsToBudget(results: BlockTransformResult[], maxSentences: number): void {
  const entries: Array<{ blockIdx: number; transformIdx: number; transform: SentenceTransform }> = [];
  for (let b = 0; b < results.length; b += 1) {
    const list = results[b]?.sentenceTransforms;
    if (!list) continue;
    for (let t = 0; t < list.length; t += 1) {
      const transform = list[t];
      if (transform) {
        entries.push({ blockIdx: b, transformIdx: t, transform });
      }
    }
  }
  if (entries.length <= maxSentences) {
    return;
  }
  entries.sort((a, b) => {
    if (a.transform.hasDueWord !== b.transform.hasDueWord) {
      return a.transform.hasDueWord ? -1 : 1;
    }
    const aLearning = a.transform.learningTargetCount > 0;
    const bLearning = b.transform.learningTargetCount > 0;
    if (aLearning !== bLearning) {
      return aLearning ? -1 : 1;
    }
    if (b.transform.triageScore !== a.transform.triageScore) {
      return b.transform.triageScore - a.transform.triageScore;
    }
    if (a.blockIdx !== b.blockIdx) return a.blockIdx - b.blockIdx;
    return a.transformIdx - b.transformIdx;
  });
  const kept = new Set(entries.slice(0, maxSentences));
  const byBlock = new Map<number, SentenceTransform[]>();
  for (const item of entries) {
    if (!kept.has(item)) continue;
    const list = byBlock.get(item.blockIdx) ?? [];
    list.push(item.transform);
    byBlock.set(item.blockIdx, list);
  }
  for (let b = 0; b < results.length; b += 1) {
    const res = results[b];
    if (!res?.sentenceTransforms) continue;
    res.sentenceTransforms = byBlock.get(b) ?? [];
  }
}

type TranslateChunk = (
  chunk: ReadonlyArray<{ sentenceId: string; text: string }>,
) => Promise<TranslatedSentenceOutput[]>;

/** Who translates this pass's sentences, and whether a System 1 model triages them first. */
interface SentenceTranslator {
  providerUsed: ProviderMode;
  /** Null means triage with the local heuristic. */
  decisionEndpoint: DecisionEndpoint | null;
  translate: TranslateChunk;
}

/**
 * Inlay Pro: the cloud translates; the word-sense decision model (if any) triages, else the local
 * heuristic. Signed-in trial accounts can use Sentence mode with their remaining allowance.
 */
async function resolveProTranslator(
  payload: ViewportPayload,
  ctx: ViewportContext,
): Promise<SentenceTranslator> {
  const cloud = resolveCloudContext(ctx.deps);
  const providerDeps = httpDeps(ctx.deps);
  const session = await getProCloudSession(cloud, providerDeps);
  if (session.status === 'not_pro' || (session.status === 'trial' && payload.depth !== 3)) {
    throw new InlayError(
      'forbidden',
      'Sentence and Paragraph immersion require Inlay Pro or your own API key in Settings.',
      { action: 'upgrade_pro' },
    );
  }
  switch (session.status) {
    case 'trial':
    case 'active':
      break;
    case 'signed_out':
      throw new InlayError(
        'unauthenticated',
        'You were signed out of Inlay Pro. Sign in again in Settings → Account to keep translating sentences.',
      );
    case 'unreachable':
      throw new InlayError(
        'unavailable',
        "Can't reach Inlay Cloud to renew your Pro session. Check your connection and try again; your Pro plan is fine.",
      );
    default: {
      const exhaustive: never = session;
      throw new Error(`Unhandled Pro session ${String(exhaustive)}`);
    }
  }
  const { accessToken } = session;
  let trialRemaining = session.status === 'trial' ? session.remaining : undefined;
  return {
    providerUsed: 'managed_free',
    decisionEndpoint: resolveTriageEndpoint(ctx.settings),
    translate: async (chunk) => {
      const sentences = trialRemaining === undefined ? chunk : chunk.slice(0, trialRemaining);
      if (sentences.length === 0) return [];
      const out = await callCloudImmerse(
        {
          cloudBaseUrl: cloud.baseUrl,
          accessToken,
          sourceLang: payload.pageLang,
          targetLang: payload.targetLang,
          glossLang: ctx.settings.nativeLang,
          style: payload.style,
          level: payload.level,
          dueHints: dueHintLemmas(ctx.learner),
          sentences,
        },
        providerDeps,
      ).catch(async (error: unknown) => {
        if (session.status === 'trial' && error instanceof InlayError && error.code === 'forbidden') {
          try {
            const account = await fetchProAccount({ baseUrl: cloud.baseUrl, accessToken }, providerDeps);
            const { trial_immerse_remaining: remaining, trial_immerse_limit: limit } = account.quota;
            if (remaining !== undefined && limit !== undefined) {
              await recordTrialRemaining(cloud, session.refreshToken, remaining, limit);
            }
          } catch {
            logger.warn('viewport.trial_quota_refresh_failed', { code: 'unavailable' });
          }
        }
        throw error;
      });
      if (session.status === 'trial' && out.quota.isTrial) {
        trialRemaining = out.quota.immerseRemaining;
        try {
          await recordTrialRemaining(cloud, session.refreshToken, trialRemaining, out.quota.immerseLimit);
        } catch {
          // A failed local quota write must not discard the translations already returned.
          logger.warn('viewport.trial_quota_write_failed', { code: 'unavailable' });
        }
      }
      return out.results;
    },
  };
}

/** The user's own LLM translates; the word-sense decision model (if any) triages. */
function byokTranslator(payload: ViewportPayload, ctx: ViewportContext, llm: LlmConfig): SentenceTranslator {
  const providerDeps = httpDeps(ctx.deps);
  const dueHints = dueHintLemmas(ctx.learner);
  return {
    providerUsed: 'byok',
    decisionEndpoint: resolveTriageEndpoint(ctx.settings),
    translate: (chunk) =>
      createByokLlm(llm, providerDeps).translate({
        sourceLang: payload.pageLang,
        glossLang: ctx.settings.nativeLang,
        targetLang: payload.targetLang,
        style: payload.style,
        level: payload.level,
        sentences: chunk,
        dueHints,
      }),
  };
}

/**
 * Sentence (depth 3) and Paragraph (depth 4) immersion: the user's own LLM, or Inlay Pro in
 * managed mode.
 */
export async function processSentenceParagraphViewport(
  payload: ViewportPayload,
  ctx: ViewportContext,
): Promise<ViewportResult> {
  const { db, settings, learner } = ctx;
  const route = resolveTranslation(settings);
  const isPro = route.kind === 'inlay_cloud';

  const knownWords = learner.allKnown;
  const dueCards = learner.dueCards;
  const nowMs = ctx.nowFn();
  const coreLexiconSet = coreLexiconLemmas(payload.targetLang);
  const dueHints = dueHintLemmas(learner);

  const resultsByIndex = new Array<BlockTransformResult>(payload.blocks.length);

  interface ImmerseMissBlock {
    index: number;
    blockId: string;
    cacheKey: string;
    candidates: Array<{ sentenceId: string; text: string }>;
  }

  const missBlocks: ImmerseMissBlock[] = [];
  const activeParagraphBlocks =
    payload.depth === 4
      ? selectActiveParagraphBlockIndices(
          payload.blocks,
          computeParagraphBlockBudget(payload.blocks.length, settings.densityPercent),
          dueCards,
          payload.pageLang,
        )
      : null;

  let totalSentenceCandidates = 0;
  let cachedSentenceCount = 0;

  for (let i = 0; i < payload.blocks.length; i += 1) {
    const block = payload.blocks[i];
    if (!block) continue;

    if (activeParagraphBlocks && !activeParagraphBlocks.has(i)) {
      resultsByIndex[i] = {
        blockId: block.blockId,
        mode: 'sentence_paragraph',
        sentenceTransforms: [],
      };
      continue;
    }

    const cacheKey = makeImmerseCacheKey(
      payload.targetLang,
      payload.pageLang,
      settings.nativeLang,
      payload.depth,
      payload.style,
      payload.level,
      block.text,
    );

    const cachedItems = await readCachedValue(db, cacheKey, CachedSentenceTranslationsSchema, nowMs);
    if (cachedItems) {
      const evaluated = cachedItems.map((item) =>
        evaluateSentenceI1({
          sentenceId: item.sentenceId,
          sourceSentence: item.sourceSentence,
          targetSentence: item.targetSentence,
          tokens: resolveTokensForSentence(
            item.targetSentence,
            item.tokens,
            payload.targetLang,
            settings.nativeLang,
            knownWords,
            dueCards,
          ),
          knownWords,
          dueCards,
          targetLang: payload.targetLang,
          style: payload.style,
          triageScore: item.triageScore,
          cacheHit: true,
          coreLexiconSet,
        }),
      );
      const filteredTransforms =
        payload.depth === 3 && payload.style === 'literal'
          ? evaluated.filter(passesStrictI1Filter)
          : evaluated;
      totalSentenceCandidates += cachedItems.length;
      cachedSentenceCount += filteredTransforms.length;
      resultsByIndex[i] = {
        blockId: block.blockId,
        mode: 'sentence_paragraph',
        sentenceTransforms: filteredTransforms,
      };
      continue;
    }

    const split = splitIntoSentences(block.text, payload.pageLang);
    if (split.length === 0) {
      resultsByIndex[i] = {
        blockId: block.blockId,
        mode: 'sentence_paragraph',
        sentenceTransforms: [],
      };
      continue;
    }

    const rawCandidates = split.map((text, sIdx) => ({
      sentenceId: `${block.blockId}_s${sIdx}`,
      text,
    }));
    // Inlay Pro refuses sentences over its length limit; leave them as they are on the page.
    const candidates = isPro
      ? rawCandidates.filter((c) => codePointLength(c.text) <= MAX_CLOUD_IMMERSE_SENTENCE_CHARS)
      : rawCandidates;
    totalSentenceCandidates += candidates.length;
    missBlocks.push({
      index: i,
      blockId: block.blockId,
      cacheKey,
      candidates,
    });
  }

  const sentencePassBudget =
    payload.depth === 3
      ? computeSentencePassBudget(totalSentenceCandidates, settings.densityPercent)
      : MAX_PARAGRAPH_SENTENCES_PER_PASS;

  if (missBlocks.length === 0) {
    if (payload.depth === 3) {
      trimSentenceResultsToBudget(resultsByIndex, sentencePassBudget);
    }
    return { blockResults: resultsByIndex, providerUsed: 'local_only' };
  }

  if (payload.depth === 3 && cachedSentenceCount >= sentencePassBudget) {
    for (const miss of missBlocks) {
      resultsByIndex[miss.index] = {
        blockId: miss.blockId,
        mode: 'sentence_paragraph',
        sentenceTransforms: [],
      };
    }
    trimSentenceResultsToBudget(resultsByIndex, sentencePassBudget);
    return { blockResults: resultsByIndex, providerUsed: 'local_only' };
  }

  // Resolved only for cache misses, so cached blocks still render when Pro has lapsed.
  let translator: SentenceTranslator;
  try {
    switch (route.kind) {
      case 'inlay_cloud':
        translator = await resolveProTranslator(payload, ctx);
        break;
      case 'llm':
        translator = byokTranslator(payload, ctx, route.llm);
        break;
      case 'unconfigured':
        throw new InlayError('unauthenticated', route.message);
      default: {
        const unknownRoute: never = route;
        throw new InlayInvariantError(`Unhandled translation route ${String(unknownRoute)}`);
      }
    }
  } catch (err) {
    if (!(err instanceof InlayError)) throw err;
    const authErr = toBlockTransformError(err);
    for (const miss of missBlocks) {
      resultsByIndex[miss.index] = {
        blockId: miss.blockId,
        mode: 'sentence_paragraph',
        sentenceTransforms: [],
        error: authErr,
      };
    }
    return { blockResults: resultsByIndex, providerUsed: isPro ? 'managed_free' : 'byok' };
  }

  const providerDeps = httpDeps(ctx.deps);

  let providerUsed: ProviderMode | 'local_only' = translator.providerUsed;
  const allCandidates = missBlocks.flatMap((b) => b.candidates).slice(0, MAX_TRIAGE_SENTENCES_PER_CALL);
  const candidateById = new Map(allCandidates.map((c) => [c.sentenceId, c]));
  const evaluatedCandidateIds = new Set(allCandidates.map((c) => c.sentenceId));

  const scoreById = new Map<string, number>();
  // Sentences the model scored worth translating, including any left for a later pass.
  const passedTriage = new Set<string>();
  let triagedByModel = false;
  const selectedForTranslate: Array<{ sentenceId: string; text: string }> = [];

  let triageError: BlockTransformError | undefined;
  const remainingSentenceBudget = Math.max(1, sentencePassBudget - cachedSentenceCount);
  if (payload.depth === 3) {
    const endpoint = translator.decisionEndpoint;
    if (endpoint) {
      try {
        const triaged = await triageSentencesForI1(
          {
            endpoint,
            sourceLang: payload.pageLang,
            targetLang: payload.targetLang,
            level: payload.level,
            sentences: allCandidates,
            dueHints,
            // Every sentence worth translating, so a block with none is known to have none.
            maxSelect: MAX_TRIAGE_SENTENCES_PER_CALL,
          },
          providerDeps,
        );
        triagedByModel = true;
        for (const t of triaged) passedTriage.add(t.sentenceId);
        // Translate up to the density-scaled pass budget.
        for (const t of triaged.slice(0, remainingSentenceBudget)) {
          scoreById.set(t.sentenceId, t.score);
          const cand = candidateById.get(t.sentenceId);
          if (cand) selectedForTranslate.push(cand);
        }
      } catch (err) {
        triageError = toBlockTransformError(err);
        logger.warn('viewport.triage_failed', {
          code: triageError.code,
          candidateCount: allCandidates.length,
        });
      }
    } else {
      const localSelected = selectCandidateSentencesLocally(
        allCandidates,
        dueCards,
        payload.pageLang,
        remainingSentenceBudget,
      );
      for (const item of localSelected) {
        scoreById.set(item.sentenceId, item.score);
        selectedForTranslate.push({ sentenceId: item.sentenceId, text: item.text });
      }
    }
  } else {
    // Paragraph: the first sentences of each block, bounded per block and per pass.
    for (const miss of missBlocks) {
      for (const c of miss.candidates.slice(0, MAX_PARAGRAPH_SENTENCES_PER_BLOCK)) {
        if (selectedForTranslate.length >= MAX_PARAGRAPH_SENTENCES_PER_PASS) break;
        selectedForTranslate.push(c);
        scoreById.set(c.sentenceId, 4);
      }
    }
  }

  // One call per chunk, so a failed chunk only marks its own blocks and the rest still return.
  const translatedById = new Map<string, TranslatedSentenceOutput>();
  const chunkErrorBySentenceId = new Map<string, BlockTransformError>();

  if (!triageError) {
    // After a rate limit the rest of this pass would be refused too, so it is not sent.
    let stopError: BlockTransformError | undefined;
    for (let i = 0; i < selectedForTranslate.length; i += MAX_TRANSLATE_SENTENCES_PER_CALL) {
      const chunk = selectedForTranslate.slice(i, i + MAX_TRANSLATE_SENTENCES_PER_CALL);
      if (stopError) {
        for (const c of chunk) chunkErrorBySentenceId.set(c.sentenceId, stopError);
        continue;
      }
      try {
        providerUsed = translator.providerUsed;
        const outputs = await translator.translate(chunk);

        for (const out of outputs) {
          translatedById.set(out.id, out);
        }
      } catch (err) {
        const chunkError = toBlockTransformError(err);
        if (chunkError.code === 'rate_limited' || chunkError.action === 'upgrade_pro') stopError = chunkError;
        logger.warn('viewport.translate_failed', {
          code: chunkError.code,
          chunkSize: chunk.length,
        });
        for (const c of chunk) {
          chunkErrorBySentenceId.set(c.sentenceId, chunkError);
        }
      }
    }
  }

  const selectedIdSet = new Set(selectedForTranslate.map((c) => c.sentenceId));

  for (const miss of missBlocks) {
    const cacheItems: CachedSentenceTranslation[] = [];
    const transforms: SentenceTransform[] = [];
    let blockError: BlockTransformError | undefined = triageError;

    if (!blockError) {
      for (const cand of miss.candidates) {
        const errForCand = chunkErrorBySentenceId.get(cand.sentenceId);
        if (errForCand) {
          blockError = errForCand;
          break;
        }
      }
    }

    for (const cand of miss.candidates) {
      const translated = translatedById.get(cand.sentenceId);
      if (!translated) continue;

      const triageScore = scoreById.get(cand.sentenceId) ?? 0;
      const cacheEntry: CachedSentenceTranslation = {
        sentenceId: cand.sentenceId,
        sourceSentence: cand.text,
        targetSentence: translated.translated,
        triageScore,
        tokens: translated.tokens,
      };
      cacheItems.push(cacheEntry);
      transforms.push(
        evaluateSentenceI1({
          sentenceId: cand.sentenceId,
          sourceSentence: cand.text,
          targetSentence: translated.translated,
          tokens: resolveTokensForSentence(
            translated.translated,
            translated.tokens,
            payload.targetLang,
            settings.nativeLang,
            knownWords,
            dueCards,
          ),
          knownWords,
          dueCards,
          targetLang: payload.targetLang,
          style: payload.style,
          triageScore,
          cacheHit: false,
          coreLexiconSet,
        }),
      );
    }

    const isFullyEvaluated =
      payload.depth === 3
        ? miss.candidates.every((c) => evaluatedCandidateIds.has(c.sentenceId))
        : miss.candidates.slice(0, MAX_PARAGRAPH_SENTENCES_PER_BLOCK).every((c) => selectedIdSet.has(c.sentenceId));

    // A sentence the model was asked for but left out must be asked for again on the next pass,
    // so a block with any such gap is shown but never cached.
    const translatedEverySelected = miss.candidates.every(
      (c) => !selectedIdSet.has(c.sentenceId) || translatedById.has(c.sentenceId),
    );

    // A block the model judged entirely not worth translating (navigation, boilerplate) is cached
    // as empty, so the next pass does not pay to triage it again.
    const nothingWorthTranslating =
      triagedByModel && miss.candidates.every((c) => !passedTriage.has(c.sentenceId));

    if (
      !blockError &&
      isFullyEvaluated &&
      translatedEverySelected &&
      (cacheItems.length > 0 || nothingWorthTranslating)
    ) {
      await writeCachedValue(
        db,
        {
          cacheKey: miss.cacheKey,
          kind: 'immerse',
          schema: CachedSentenceTranslationsSchema,
          value: cacheItems,
        },
        nowMs,
      );
    }

    const filteredTransforms =
      payload.depth === 3 && payload.style === 'literal'
        ? transforms.filter(passesStrictI1Filter)
        : transforms;

    resultsByIndex[miss.index] = {
      blockId: miss.blockId,
      mode: 'sentence_paragraph',
      sentenceTransforms: filteredTransforms,
      ...(blockError ? { error: blockError } : {}),
    };
  }

  if (payload.depth === 3) {
    trimSentenceResultsToBudget(resultsByIndex, sentencePassBudget);
  }

  return {
    blockResults: resultsByIndex,
    providerUsed,
  };
}
