import { z } from 'zod';
import type { ErrorAction, ErrorCode } from './errors.js';

export type SourceLang = 'en' | 'zh' | 'ja' | 'ko';
export type NativeLang = 'en' | 'vi' | 'zh' | 'ja' | 'ko' | 'es';
export type TargetLang = 'zh' | 'ja' | 'ko' | 'es' | 'en';
export type ImmersionDepth = 1 | 2 | 3 | 4;
export type TranslationStyle = 'literal' | 'simplify';
export type ProviderMode = 'byok' | 'managed_free';
export type ByokProvider = 'gemini' | 'openrouter' | 'openai' | 'anthropic' | 'deepseek' | 'custom';
/** Settings v1's System 1 choice; kept only to migrate stored v1 settings. */
export type DecisionProvider = 'none' | 'gemini' | 'system_one';
/** An LLM the user brings their own key for. */
export type LlmProvider = ByokProvider;
/**
 * Who decides word senses: Inlay Cloud (free), a decision model (Gemini Decisions, or any
 * Jev/System One-compatible endpoint such as Clef), or one of the user's LLMs.
 */
export type WordSenseProvider = 'inlay_cloud' | 'gemini_decision' | 'system_one' | LlmProvider;
/** Who translates phrases and sentences: Inlay Pro or one of the user's LLMs. */
export type TranslationProvider = 'inlay_cloud' | LlmProvider;
/** API keys are stored once per provider; Gemini Decisions uses the `gemini` key. */
export type KeySlot = LlmProvider | 'system_one';
export type PinyinMode = 'auto' | 'always' | 'never';
export type AnkiRating = 'again' | 'hard' | 'good' | 'easy';
export type ProficiencyLevel =
  | 'none'
  | 'beginner'
  | 'hsk1'
  | 'hsk2'
  | 'hsk3'
  | 'hsk4'
  | 'hsk5'
  | 'hsk6'
  | 'jlpt_n5'
  | 'jlpt_n4'
  | 'jlpt_n3'
  | 'jlpt_n2'
  | 'jlpt_n1'
  | 'topik1'
  | 'topik2'
  | 'topik3'
  | 'topik4'
  | 'topik5'
  | 'topik6'
  | 'cefr_a1'
  | 'cefr_a2'
  | 'cefr_b1'
  | 'cefr_b2'
  | 'cefr_c1';

export type FsrsStateCode = 0 | 1 | 2 | 3;

export interface SerializedFsrsCard {
  due: string;
  stability: number;
  difficulty: number;
  elapsed_days: number;
  scheduled_days: number;
  learning_steps: number;
  reps: number;
  lapses: number;
  state: FsrsStateCode;
  last_review?: string;
}

export interface SenseOption {
  id: string;
  descriptionEn: string;
  targetText?: string;
  reading?: string;
  gloss?: string;
  isMatch: boolean;
}

export interface WordLexiconEntry {
  id: string;
  targetLang: TargetLang;
  lemma: string;
  reading: string;
  glossEn: string;
  glossVi: string;
  glosses?: Partial<Record<NativeLang, string>>;
  level: ProficiencyLevel;
  enTriggers: string[];
  viTriggers: string[];
  targetTriggers: string[];
  triggersByLang?: Partial<Record<SourceLang, string[]>>;
  senses: SenseOption[];
  isAmbiguous: boolean;
}

export interface KnownWordEntry {
  key: string;
  targetLang: TargetLang;
  lemma: string;
  source: 'preset' | 'manual' | 'anki' | 'zhenzhu';
  addedAt: number;
}

export interface DueCardEntry {
  key: string;
  targetLang: TargetLang;
  lemma: string;
  reading: string;
  gloss: string;
  fsrsCard: SerializedFsrsCard;
  source: 'local' | 'anki' | 'zhenzhu';
  ankiCardId?: number;
  dueAt: number;
  updatedAt: number;
}

export interface SavedSentenceEntry {
  id: string;
  targetLang: TargetLang;
  lemma: string;
  reading: string;
  gloss: string;
  sourceSentence: string;
  targetSentence: string;
  pageHost: string;
  createdAt: number;
  deletedAt?: number | null;
}

export interface SyncQueueItem {
  id: string;
  target: 'anki';
  action: 'add_note' | 'answer_card';
  payload: Record<string, unknown>;
  attempts: number;
  nextRetryAt: number;
  createdAt: number;
}

export interface L1CacheEntry {
  cacheKey: string;
  kind: 'wsd' | 'immerse' | 'phrase';
  value: unknown;
  sizeBytes: number;
  createdAt: number;
  lastAccessedAt: number;
}

export interface Settings {
  enabled: boolean;
  nativeLang: NativeLang;
  targetLang: TargetLang;
  level: ProficiencyLevel;
  depth: ImmersionDepth;
  style: TranslationStyle;
  densityPercent: number;
  confidenceThreshold: number;
  readingMode: PinyinMode;
  settingsVersion: 2;
  wordSenseProvider: WordSenseProvider;
  /** '' means the provider's default model. */
  wordSenseModel: string;
  translationProvider: TranslationProvider;
  /** '' means the provider's default model. */
  translationModel: string;
  apiKeys: Record<KeySlot, string>;
  /** '' means the provider's default base URL; `custom` has none and needs one. */
  llmBaseUrls: Record<LlmProvider, string>;
  /** Full decisions endpoint URL for `system_one` ('' when unset). */
  systemOneUrl: string;
  cloudBaseUrl: string;
  disabledHosts: string[];
  ankiConnectEnabled: boolean;
  ankiDeckName: string;
  ankiNoteType: string;
  onboardingComplete: boolean;
}

export interface ViewportBlock {
  blockId: string;
  text: string;
}

export interface SpanReplacement {
  spanId: string;
  start: number;
  end: number;
  matchedText: string;
  replacementText: string;
  lemma: string;
  reading: string;
  gloss: string;
  confidence: number;
  usedAi: boolean;
  isDue: boolean;
  fsrsCard?: SerializedFsrsCard;
  tokens?: TranslatedToken[];
  isPhrase?: boolean;
}

export interface TranslatedToken {
  surface: string;
  lemma: string;
  reading: string;
  gloss: string;
  isKnown: boolean;
  isDue: boolean;
  isLearningTarget: boolean;
  showInlineGloss: boolean;
  fsrsCard?: SerializedFsrsCard;
}

export interface SentenceTransform {
  sentenceId: string;
  sourceSentence: string;
  targetSentence: string;
  style: TranslationStyle;
  triageScore: number;
  unknownCount: number;
  learningTargetCount: number;
  hasDueWord: boolean;
  usedFallbackGloss: boolean;
  tokens: TranslatedToken[];
  cacheHit: boolean;
}

export interface BlockTransformError {
  code: ErrorCode;
  message: string;
  retryable: boolean;
  retryAfterMs?: number;
  action?: ErrorAction;
}

export interface BlockTransformResult {
  blockId: string;
  mode: 'word_phrase' | 'sentence_paragraph';
  spanReplacements?: SpanReplacement[];
  sentenceTransforms?: SentenceTransform[];
  error?: BlockTransformError;
}

export type TabStatusBadgeState = 'idle' | 'loading' | 'active' | 'error';

export type InlaySkipReason =
  | 'disabled'
  | 'host_paused'
  | 'onboarding_needed'
  | 'unsupported_lang'
  | 'no_eligible_blocks';

export type VocabImportFormat = 'csv' | 'tsv' | 'zhenzhu_json' | 'anki_txt';
export type VocabImportTarget = 'study' | 'known';

export type ExtensionMessage =
  | {
      type: 'PROCESS_VIEWPORT';
      payload: {
        pageLang: SourceLang;
        targetLang: TargetLang;
        depth: ImmersionDepth;
        style: TranslationStyle;
        level: ProficiencyLevel;
        blocks: ViewportBlock[];
      };
    }
  | {
      type: 'MARK_KNOWN';
      payload: {
        lemma: string;
        targetLang: TargetLang;
        surface?: string;
      };
    }
  | {
      type: 'SAVE_SENTENCE';
      payload: {
        lemma: string;
        targetLang: TargetLang;
        reading: string;
        gloss: string;
        sourceSentence: string;
        targetSentence: string;
        pageHost: string;
        enqueueAnki?: boolean;
      };
    }
  | {
      type: 'SOFT_DELETE_SENTENCE';
      payload: {
        id: string;
      };
    }
  | {
      type: 'RESTORE_SENTENCE';
      payload: {
        id: string;
      };
    }
  | {
      type: 'RATE_DUE_WORD';
      payload: {
        lemma: string;
        targetLang: TargetLang;
        rating: AnkiRating;
        reading?: string;
        gloss?: string;
      };
    }
  | {
      type: 'SYNC_ANKI';
      payload: {
        direction: 'pull' | 'push' | 'both';
      };
    }
  | {
      type: 'IMPORT_VOCAB';
      payload: {
        format: VocabImportFormat;
        content: string;
        targetLang: TargetLang;
        importTarget?: VocabImportTarget;
      };
    }
  | {
      type: 'APPLY_LEVEL_PRESET';
      payload: {
        targetLang: TargetLang;
        level: ProficiencyLevel;
      };
    }
  | {
      type: 'EXPORT_BACKUP';
    }
  | {
      type: 'IMPORT_BACKUP';
      payload: {
        json: string;
      };
    }
  | {
      type: 'TEST_PROVIDER';
      payload: {
        /** `managed_free` checks Inlay Cloud; `byok` checks each section that uses the user's keys. */
        mode: ProviderMode;
        /** Unsaved form values; omitted fields use the saved settings. */
        wordSenseProvider?: WordSenseProvider;
        wordSenseModel?: string;
        translationProvider?: TranslationProvider;
        translationModel?: string;
        apiKeys?: Partial<Record<KeySlot, string>>;
        llmBaseUrls?: Partial<Record<LlmProvider, string>>;
        systemOneUrl?: string;
        turnstileToken?: string;
      };
    }
  | {
      type: 'GET_DASHBOARD_STATE';
      payload?: {
        targetLang?: TargetLang;
      };
    }
  | {
      type: 'LIST_VOCAB_ITEMS';
      payload: {
        kind: 'study' | 'known' | 'saved';
        targetLang: TargetLang;
        sourceFilter?: 'all' | 'user' | 'preset';
        query?: string;
        limit?: number;
        offset?: number;
      };
    }
  | {
      type: 'REMOVE_KNOWN_WORD';
      payload: {
        targetLang: TargetLang;
        lemma: string;
      };
    }
  | {
      type: 'REMOVE_DUE_CARD';
      payload: {
        targetLang: TargetLang;
        lemma: string;
      };
    }
  | {
      type: 'ADD_STUDY_WORD';
      payload: {
        targetLang: TargetLang;
        lemma: string;
        reading?: string;
        gloss: string;
      };
    }
  | {
      type: 'RESTORE_STUDY_CARD';
      payload: {
        card: DueCardEntry;
        removeManualKnown?: boolean;
      };
    }
  | {
      type: 'CLEAR_L1_CACHE';
    }
  | {
      type: 'OPEN_OPTIONS_PAGE';
      payload?: {
        hash?: 'ai' | 'ai-byok' | 'pro' | 'vocab-study';
      };
    }
  | {
      type: 'OPEN_CLOUD_TURNSTILE';
    }
  | {
      type: 'COMPLETE_CLOUD_TURNSTILE';
      payload: {
        turnstileToken: string;
      };
    }
  | {
      type: 'SET_TAB_STATUS_BADGE';
      payload: {
        state: TabStatusBadgeState;
      };
    }
  | {
      type: 'PRO_GET_ACCOUNT';
    }
  | {
      type: 'PRO_START_MAGIC_LOGIN';
      payload: {
        email: string;
      };
    }
  | {
      type: 'PRO_VERIFY_MAGIC_LOGIN';
      payload: {
        email: string;
        code: string;
        deviceLabel?: string;
      };
    }
  | {
      type: 'PRO_START_CHECKOUT';
      payload: {
        plan: 'monthly' | 'annual';
      };
    }
  | {
      type: 'PRO_OPEN_BILLING_PORTAL';
    }
  | {
      type: 'PRO_LOGOUT';
    }
  | {
      type: 'PRO_DELETE_ACCOUNT';
    };

export interface ProAccountInfo {
  signedIn: boolean;
  tier: 'free' | 'paid';
  email?: string;
  hasBillingPortal: boolean;
  trialImmerseRemaining?: number;
  trialImmerseLimit?: number;
  subscription?: {
    status: string;
    currentPeriodEnd: string;
    cancelAtPeriodEnd: boolean;
  };
  quota?: {
    wsdRemaining: number;
    wsdLimit: number;
    immerseRemaining: number;
    immerseLimit: number;
    resetsAt: string;
  };
  /** Inlay Cloud could not be reached: this is the account as last saved on this device. */
  offline?: boolean;
}

export interface DashboardStatePayload {
  settings: Omit<Settings, 'apiKeys' | 'cloudBaseUrl' | 'llmBaseUrls' | 'systemOneUrl'> & {
    /** Providers with a key set; never the keys themselves. */
    configuredKeys: KeySlot[];
  };
  cloudTier?: 'free' | 'paid';
  cloudSessionVerified?: boolean;
  trialImmerseRemaining?: number;
  knownCount: number;
  dueCount: number;
  studyCount: number;
  savedCount: number;
  pendingSyncCount: number;
  l1CacheCount: number;
  recentSaved: SavedSentenceEntry[];
}

export type ExtensionResponseDataByType = {
  PROCESS_VIEWPORT: {
    blockResults: BlockTransformResult[];
    providerUsed: ProviderMode | 'local_only';
    quotaHint?: string;
    offlineFallback?: 'daily_quota';
    offlineFallbackUntilMs?: number;
  };
  MARK_KNOWN: {
    knownCount: number;
    dueCount: number;
    studyCount: number;
    key: string;
    removedDueCard?: DueCardEntry;
  };
  SAVE_SENTENCE: {
    savedId: string;
    syncStatus: 'synced' | 'queued' | 'local_only';
  };
  SOFT_DELETE_SENTENCE: {
    deleted: boolean;
    id: string;
  };
  RESTORE_SENTENCE: {
    restored: boolean;
    id: string;
  };
  RATE_DUE_WORD: {
    updatedCard: DueCardEntry;
    syncStatus: 'synced' | 'queued' | 'local_only';
  };
  SYNC_ANKI: {
    pulledKnown: number;
    pulledDue: number;
    pushedNotes: number;
  };
  IMPORT_VOCAB: {
    imported: number;
    skipped: number;
  };
  APPLY_LEVEL_PRESET: {
    appliedCount: number;
    knownCount: number;
  };
  EXPORT_BACKUP: {
    json: string;
  };
  IMPORT_BACKUP: {
    knownCount: number;
    dueCount: number;
    savedCount: number;
  };
  TEST_PROVIDER: {
    ok: boolean;
    latencyMs: number;
    capabilities: {
      wsd: boolean;
      immerse: boolean;
    };
    detail?: string;
    providerLabel?: string;
    model?: string;
    quotaRemaining?: number;
    quotaLimit?: number;
    checks?: {
      wordSense?: { ok: boolean; statusCode?: string; detail: string };
      translation?: { ok: boolean; statusCode?: string; detail: string };
    };
  };
  GET_DASHBOARD_STATE: DashboardStatePayload;
  LIST_VOCAB_ITEMS:
    | {
        kind: 'study';
        items: DueCardEntry[];
        total: number;
        unfilteredTotal: number;
        hasMore: boolean;
        dueNowCount: number;
      }
    | {
        kind: 'known';
        items: KnownWordEntry[];
        total: number;
        hasMore: boolean;
        userCount: number;
        presetCount: number;
      }
    | {
        kind: 'saved';
        items: SavedSentenceEntry[];
        total: number;
        hasMore: boolean;
      };
  REMOVE_KNOWN_WORD: {
    removed: boolean;
    knownCount: number;
  };
  REMOVE_DUE_CARD: {
    removed: boolean;
    dueCount: number;
  };
  ADD_STUDY_WORD: {
    card: DueCardEntry;
    dueCount: number;
  };
  RESTORE_STUDY_CARD: {
    card: DueCardEntry;
    knownCount: number;
    dueCount: number;
    studyCount: number;
  };
  CLEAR_L1_CACHE: {
    cleared: boolean;
  };
  OPEN_OPTIONS_PAGE: {
    opened: boolean;
  };
  OPEN_CLOUD_TURNSTILE: {
    opened: boolean;
  };
  COMPLETE_CLOUD_TURNSTILE: {
    verified: boolean;
    alreadySignedIn?: boolean;
    dailyWsdLimit?: number;
  };
  SET_TAB_STATUS_BADGE: {
    updated: boolean;
  };
  PRO_GET_ACCOUNT: ProAccountInfo;
  PRO_START_MAGIC_LOGIN: {
    sent: boolean;
    expiresInSeconds: number;
    devCode?: string;
  };
  PRO_VERIFY_MAGIC_LOGIN: ProAccountInfo;
  PRO_START_CHECKOUT: {
    checkoutId: string;
    checkoutUrl: string;
  };
  PRO_OPEN_BILLING_PORTAL: {
    portalUrl: string;
  };
  PRO_LOGOUT: {
    loggedOut: boolean;
  };
  PRO_DELETE_ACCOUNT: {
    deleted: boolean;
  };
};

export type ExtensionResponse<
  T extends ExtensionMessage['type'] = ExtensionMessage['type'],
> =
  | {
      ok: true;
      type: T;
      data: ExtensionResponseDataByType[T];
    }
  | {
      ok: false;
      type?: T;
      error: {
        code: ErrorCode;
        message: string;
        retryable: boolean;
        retryAfterMs?: number;
      };
    };

export const SourceLangSchema = z.enum(['en', 'zh', 'ja', 'ko']);
export const NativeLangSchema = z.enum(['en', 'vi', 'zh', 'ja', 'ko', 'es']);
export const TargetLangSchema = z.enum(['zh', 'ja', 'ko', 'es', 'en']);
export const ImmersionDepthSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
]);
export const TranslationStyleSchema = z.enum(['literal', 'simplify']);
export const ProviderModeSchema = z.enum(['byok', 'managed_free']);
export const ByokProviderSchema = z.enum([
  'gemini',
  'openrouter',
  'openai',
  'anthropic',
  'deepseek',
  'custom',
]);
export const DecisionProviderSchema = z.enum(['none', 'gemini', 'system_one']);
export const LlmProviderSchema = ByokProviderSchema;
export const WordSenseProviderSchema = z.enum([
  'inlay_cloud',
  'gemini_decision',
  'system_one',
  ...ByokProviderSchema.options,
]);
export const TranslationProviderSchema = z.enum(['inlay_cloud', ...ByokProviderSchema.options]);
export const KeySlotSchema = z.enum([...ByokProviderSchema.options, 'system_one']);
export const KEY_SLOTS: readonly KeySlot[] = KeySlotSchema.options;
export const LLM_PROVIDERS: readonly LlmProvider[] = ByokProviderSchema.options;
export const PinyinModeSchema = z.enum(['auto', 'always', 'never']);
export const AnkiRatingSchema = z.enum(['again', 'hard', 'good', 'easy']);
export const ProficiencyLevelSchema = z.enum([
  'none',
  'beginner',
  'hsk1',
  'hsk2',
  'hsk3',
  'hsk4',
  'hsk5',
  'hsk6',
  'jlpt_n5',
  'jlpt_n4',
  'jlpt_n3',
  'jlpt_n2',
  'jlpt_n1',
  'topik1',
  'topik2',
  'topik3',
  'topik4',
  'topik5',
  'topik6',
  'cefr_a1',
  'cefr_a2',
  'cefr_b1',
  'cefr_b2',
  'cefr_c1',
]);

export const FsrsStateCodeSchema = z.union([
  z.literal(0),
  z.literal(1),
  z.literal(2),
  z.literal(3),
]);

export const SerializedFsrsCardSchema = z.object({
  due: z.string().datetime({ offset: true }),
  stability: z.number().finite().min(0),
  difficulty: z.number().finite().min(0),
  elapsed_days: z.number().finite().min(0),
  scheduled_days: z.number().finite().min(0),
  learning_steps: z.number().int().min(0).default(0),
  reps: z.number().int().min(0),
  lapses: z.number().int().min(0),
  state: FsrsStateCodeSchema,
  last_review: z.string().datetime({ offset: true }).optional(),
});

export const TranslatedTokenSchema: z.ZodType<TranslatedToken> = z.object({
  surface: z.string(),
  lemma: z.string(),
  reading: z.string(),
  gloss: z.string(),
  isKnown: z.boolean(),
  isDue: z.boolean(),
  isLearningTarget: z.boolean(),
  showInlineGloss: z.boolean(),
  fsrsCard: SerializedFsrsCardSchema.optional(),
});

export const SpanReplacementSchema: z.ZodType<SpanReplacement> = z.object({
  spanId: z.string(),
  start: z.number().int().min(0),
  end: z.number().int().min(0),
  matchedText: z.string(),
  replacementText: z.string(),
  lemma: z.string(),
  reading: z.string(),
  gloss: z.string(),
  confidence: z.number().finite(),
  usedAi: z.boolean(),
  isDue: z.boolean(),
  fsrsCard: SerializedFsrsCardSchema.optional(),
  tokens: z.array(TranslatedTokenSchema).optional(),
  isPhrase: z.boolean().optional(),
});

export const ViewportBlockSchema = z.object({
  blockId: z.string().min(1).max(128),
  text: z.string().min(1).max(1500),
});

export const VocabImportTargetSchema = z.enum(['study', 'known']);
export const TabStatusBadgeStateSchema = z.enum(['idle', 'loading', 'active', 'error']);

export const DueCardEntrySchema: z.ZodType<DueCardEntry> = z
  .object({
    key: z.string().min(1).max(200),
    targetLang: TargetLangSchema,
    lemma: z.string().min(1).max(128),
    reading: z.string().max(256),
    gloss: z.string().max(512),
    fsrsCard: SerializedFsrsCardSchema,
    source: z.enum(['local', 'anki', 'zhenzhu']),
    ankiCardId: z.number().int().nonnegative().optional(),
    dueAt: z.number().finite().nonnegative(),
    updatedAt: z.number().finite().nonnegative(),
  })
  .refine(
    (c) => {
      const trimmed = c.lemma.trim();
      const parsedDueMs = Date.parse(c.fsrsCard.due);
      return (
        trimmed.length > 0 &&
        c.lemma === trimmed &&
        c.key === `${c.targetLang}:${trimmed}` &&
        c.fsrsCard.due.endsWith('Z') &&
        !Number.isNaN(parsedDueMs)
      );
    },
    { message: 'Invalid DueCardEntry payload' },
  );

export const ExtensionMessageSchema: z.ZodType<ExtensionMessage> = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('PROCESS_VIEWPORT'),
    payload: z.object({
      pageLang: SourceLangSchema,
      targetLang: TargetLangSchema,
      depth: ImmersionDepthSchema,
      style: TranslationStyleSchema,
      level: ProficiencyLevelSchema,
      blocks: z.array(ViewportBlockSchema).max(6),
    }),
  }),
  z.object({
    type: z.literal('MARK_KNOWN'),
    payload: z.object({
      lemma: z.string().trim().min(1).max(128),
      targetLang: TargetLangSchema,
      surface: z.string().trim().min(1).max(128).optional(),
    }),
  }),
  z.object({
    type: z.literal('SAVE_SENTENCE'),
    payload: z.object({
      lemma: z.string().trim().min(1).max(128),
      targetLang: TargetLangSchema,
      reading: z.string().max(256),
      gloss: z.string().max(512),
      sourceSentence: z.string().trim().min(1).max(1000),
      targetSentence: z.string().trim().min(1).max(1000),
      pageHost: z.string().max(255),
      enqueueAnki: z.boolean().optional(),
    }),
  }),
  z.object({
    type: z.literal('SOFT_DELETE_SENTENCE'),
    payload: z.object({
      id: z.string().min(1).max(256),
    }),
  }),
  z.object({
    type: z.literal('RESTORE_SENTENCE'),
    payload: z.object({
      id: z.string().min(1).max(256),
    }),
  }),
  z.object({
    type: z.literal('RATE_DUE_WORD'),
    payload: z.object({
      lemma: z.string().trim().min(1).max(128),
      targetLang: TargetLangSchema,
      rating: AnkiRatingSchema,
      reading: z.string().max(256).optional(),
      gloss: z.string().max(512).optional(),
    }),
  }),
  z.object({
    type: z.literal('SYNC_ANKI'),
    payload: z.object({
      direction: z.enum(['pull', 'push', 'both']),
    }),
  }),
  z.object({
    type: z.literal('IMPORT_VOCAB'),
    payload: z.object({
      format: z.enum(['csv', 'tsv', 'zhenzhu_json', 'anki_txt']),
      content: z.string().max(10 * 1024 * 1024),
      targetLang: TargetLangSchema,
      importTarget: VocabImportTargetSchema.optional(),
    }),
  }),
  z.object({
    type: z.literal('APPLY_LEVEL_PRESET'),
    payload: z.object({
      targetLang: TargetLangSchema,
      level: ProficiencyLevelSchema,
    }),
  }),
  z.object({
    type: z.literal('EXPORT_BACKUP'),
  }),
  z.object({
    type: z.literal('IMPORT_BACKUP'),
    payload: z.object({
      json: z.string().max(25 * 1024 * 1024),
    }),
  }),
  z.object({
    type: z.literal('TEST_PROVIDER'),
    payload: z.object({
      mode: ProviderModeSchema,
      wordSenseProvider: WordSenseProviderSchema.optional(),
      wordSenseModel: z.string().max(128).optional(),
      translationProvider: TranslationProviderSchema.optional(),
      translationModel: z.string().max(128).optional(),
      apiKeys: z.partialRecord(KeySlotSchema, z.string().max(512)).optional(),
      llmBaseUrls: z.partialRecord(ByokProviderSchema, z.string().max(512)).optional(),
      systemOneUrl: z.string().max(512).optional(),
      turnstileToken: z.string().trim().max(4096).optional(),
    }),
  }),
  z.object({
    type: z.literal('GET_DASHBOARD_STATE'),
    payload: z
      .object({
        targetLang: TargetLangSchema.optional(),
      })
      .optional(),
  }),
  z.object({
    type: z.literal('LIST_VOCAB_ITEMS'),
    payload: z.object({
      kind: z.enum(['study', 'known', 'saved']),
      targetLang: TargetLangSchema,
      sourceFilter: z.enum(['all', 'user', 'preset']).optional(),
      query: z.string().max(256).optional(),
      limit: z.number().int().min(1).max(200).optional(),
      offset: z.number().int().min(0).optional(),
    }),
  }),
  z.object({
    type: z.literal('REMOVE_KNOWN_WORD'),
    payload: z.object({
      targetLang: TargetLangSchema,
      lemma: z.string().trim().min(1).max(128),
    }),
  }),
  z.object({
    type: z.literal('REMOVE_DUE_CARD'),
    payload: z.object({
      targetLang: TargetLangSchema,
      lemma: z.string().trim().min(1).max(128),
    }),
  }),
  z.object({
    type: z.literal('ADD_STUDY_WORD'),
    payload: z.object({
      targetLang: TargetLangSchema,
      lemma: z.string().trim().min(1).max(128),
      reading: z.string().trim().max(256).optional(),
      gloss: z.string().trim().min(1).max(512),
    }),
  }),
  z.object({
    type: z.literal('RESTORE_STUDY_CARD'),
    payload: z.object({
      card: DueCardEntrySchema,
      removeManualKnown: z.boolean().optional(),
    }),
  }),
  z.object({
    type: z.literal('CLEAR_L1_CACHE'),
  }),
  z.object({
    type: z.literal('OPEN_OPTIONS_PAGE'),
    payload: z
      .object({
        hash: z.enum(['ai', 'ai-byok', 'pro', 'vocab-study']).optional(),
      })
      .optional(),
  }),
  z.object({
    type: z.literal('OPEN_CLOUD_TURNSTILE'),
  }),
  z.object({
    type: z.literal('COMPLETE_CLOUD_TURNSTILE'),
    payload: z.object({
      turnstileToken: z.string().trim().min(1).max(4096),
    }),
  }),
  z.object({
    type: z.literal('SET_TAB_STATUS_BADGE'),
    payload: z.object({
      state: TabStatusBadgeStateSchema,
    }),
  }),
  z.object({
    type: z.literal('PRO_GET_ACCOUNT'),
  }),
  z.object({
    type: z.literal('PRO_START_MAGIC_LOGIN'),
    payload: z.object({
      email: z.string().trim().min(3).max(254),
    }),
  }),
  z.object({
    type: z.literal('PRO_VERIFY_MAGIC_LOGIN'),
    payload: z.object({
      email: z.string().trim().min(3).max(254),
      code: z.string().trim().min(1).max(32),
      deviceLabel: z.string().trim().max(64).optional(),
    }),
  }),
  z.object({
    type: z.literal('PRO_START_CHECKOUT'),
    payload: z.object({
      plan: z.enum(['monthly', 'annual']),
    }),
  }),
  z.object({
    type: z.literal('PRO_OPEN_BILLING_PORTAL'),
  }),
  z.object({
    type: z.literal('PRO_LOGOUT'),
  }),
  z.object({
    type: z.literal('PRO_DELETE_ACCOUNT'),
  }),
]);
