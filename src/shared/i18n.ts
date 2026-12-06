import type { ErrorCode } from './errors.js';
import { spanishLevelTopWords } from './languages.js';
import { ES_COPY } from './locales/es.js';
import { JA_COPY } from './locales/ja.js';
import { KO_COPY } from './locales/ko.js';
import { ZH_COPY } from './locales/zh.js';
import type {
  AnkiRating,
  ImmersionDepth,
  LlmProvider,
  NativeLang,
  PinyinMode,
  ProviderMode,
  TargetLang,
  TranslationStyle,
} from './types.js';

export interface OverlayCopy {
  cardAriaLabel: string;
  fsrsAriaLabel: string;
  known: string;
  due: string;
  original: string;
  simplified: string;
  showTranslation: string;
  showTranslationTitle: string;
  saved: string;
  sentenceFallback: string;
  speakWordAria: string;
  speakWordTitle: string;
  speakSentenceAria: string;
  speakSentenceTitle: string;
  saveAria: string;
  saveTitle: string;
  toggleOriginalAria: string;
  toggleOriginalTitle: string;
  speechUnavailable: string;
  playingPronunciation: string;
  speechError: string;
  toggleOriginalError: string;
  markedKnown: (lemma: string) => string;
  markKnownError: string;
  savedQueued: string;
  savedDone: string;
  saveError: string;
  reviewRecorded: (rating: AnkiRating) => string;
  rateError: string;
  /** What to do next after a failed action, by the background's error code. */
  actionErrorHints: Record<ErrorCode, string>;
  ratings: Record<AnkiRating, string>;
  ratingTitles: Record<AnkiRating, string>;
}

export interface PopupCopy {
  customLevel: string;
  loadError: string;
  saveSettingsError: string;
  reloadTabError: string;
  applyPresetError: string;
  pauseSite: string;
  sitePaused: string;
  pauseOnHost: (host: string) => string;
  resumeOnHost: (host: string) => string;
  toggleGloballyAria: string;
  loadingProfile: string;
  quickStart: string;
  setupGuide: string;
  onboardingHeading: string;
  onboardingDesc: string;
  targetLanguage: string;
  chineseOption: string;
  japaneseOption: string;
  targetLabels: Record<TargetLang, string>;
  proficiencyPreset: string;
  aiEngine: string;
  providerLabels: Record<ProviderMode, string>;
  apiKeyOptional: (providerLabel: string) => string;
  apiKeyHint: string;
  preparingVocab: string;
  startImmersion: string;
  guideBannerText: string;
  limitReached: string;
  aiPaused: string;
  retry: string;
  retrying: string;
  settings: string;
  pausedOnHostPrefix: string;
  pausedOnHostSuffix: string;
  restrictedPage: string;
  globallyPaused: string;
  onboardingNeeded: string;
  unsupportedLang: string;
  noEligibleBlocks: string;
  immersionDepth: string;
  changeTargetOrLevel: string;
  depths: Record<ImmersionDepth, { label: string; short: string; desc: string }>;
  managedFreeCallout: string;
  openSettings: string;
  verifyHumanBtn: string;
  viewProBtn: string;
  proPill: string;
  offlineFallbackTitle: string;
  offlineFallbackDetail: string;
  style: string;
  styles: Record<TranslationStyle, string>;
  amount: string;
  amountLevels: { light: string; balanced: string; heavy: string };
  readingGuide: (targetLang: TargetLang) => string;
  readingModes: Record<PinyinMode, string>;
  duePill: (count: number) => string;
  duePillTitle: string;
  byZhenzhu: string;
}

export interface OptionsCopy {
  pageTitle: string;
  subtitle: string;
  guide: string;
  guideTitle: string;
  tabsAria: string;
  tabs: {
    general: string;
    vocab: string;
    ai: string;
  };
  undo: string;
  undoingBtn: string;
  loadingState: string;
  nonePresetLabel: string;
  loadError: string;
  validationSaveError: string;
  // General tab
  learningProfileTitle: string;
  learningProfileDesc: string;
  nativeLangLabel: string;
  nativeLangAria: string;
  nativeLangUpdatedEn: string;
  nativeLangUpdatedVi: string;
  nativeLangUpdated: (label: string) => string;
  targetLanguageLabel: string;
  targetLanguageAria: string;
  chineseMandarinOption: string;
  japaneseOption: string;
  targetLabels: Record<TargetLang, string>;
  targetUpdatedToast: string;
  proficiencyLevelLabel: string;
  proficiencyLevelAria: string;
  levelDesc: (level: string, targetLang: TargetLang) => string;
  presetAppliedLevel: (levelLabel: string, appliedCount: number) => string;
  presetApplyError: string;
  pausedWebsitesTitle: string;
  pausedWebsitesDesc: string;
  addDomainAria: string;
  addDomainBtn: string;
  removeDomainAria: (host: string) => string;
  invalidDomainError: string;
  domainAlreadyPausedError: string;
  domainAddedToast: (host: string) => string;
  pausedSearchPlaceholder: string;
  pausedCount: (count: number) => string;
  pausedAlready: (host: string, entry: string) => string;
  pausedNotYet: (host: string) => string;
  pausedNoResults: string;
  pausedMatchCount: (count: number) => string;
  pausedEmpty: string;
  resumedHostToast: (host: string) => string;
  hostSaveError: string;
  localDataTitle: string;
  localDataDesc: string;
  exportBackupBtn: string;
  restoreBackupBtn: string;
  restoringBackupBtn: string;
  clearCacheBtn: string;
  clearingCacheBtn: string;
  cacheCountBadge: (count: number) => string;
  cacheClearedToast: string;
  cacheClearError: string;
  backupExportedStatus: string;
  backupExportError: string;
  backupSizeLimitError: string;
  backupEmptyError: string;
  backupReadError: string;
  backupConfirmTitle: (fileName: string) => string;
  backupConfirmWarning: string;
  confirmRestoreBtn: string;
  cancelBtn: string;
  backupRestoredStatus: (knownCount: number, dueCount: number, savedCount: number) => string;
  backupImportError: string;
  // Vocabulary tab
  vocabBrowserTitle: string;
  vocabSubTabsAria: string;
  vocabSubTabs: {
    study: string;
    saved: string;
    known: string;
  };
  vocabSubTabDesc: {
    study: string;
    saved: string;
    known: string;
  };
  searchVocabAria: string;
  searchVocabPlaceholder: string;
  addImportToggleBtn: string;
  closeDrawerAria: string;
  drawerModeAria: string;
  drawerModeAdd: string;
  drawerModeImport: string;
  destinationLabel: string;
  destinationAria: string;
  importTargetStudy: string;
  importTargetKnown: string;
  importTargetStudyShort: string;
  importTargetKnownShort: string;
  wordLabel: string;
  wordPlaceholderZh: string;
  wordPlaceholderJa: string;
  readingLabel: string;
  readingOptionalHint: string;
  readingPlaceholderZh: string;
  readingPlaceholderJa: string;
  meaningLabel: string;
  meaningPlaceholder: string;
  addWordBtn: string;
  addingWordBtn: string;
  manualKnownAdded: (lemma: string, knownCount: number) => string;
  manualStudyAdded: (lemma: string, dueCount: number) => string;
  manualWordError: string;
  importHintBeforeCode1: string;
  importHintCode1: string;
  importHintMiddle: string;
  importHintCode2: string;
  importHintAfterCode2: string;
  formatLabel: string;
  formatOptions: {
    csv: string;
    tsv: string;
    anki_txt: string;
    zhenzhu_json: string;
  };
  uploadFileLabel: string;
  pasteVocabLabel: string;
  pasteVocabPlaceholder: string;
  importVocabBtn: string;
  importingVocabBtn: string;
  importSizeLimitError: string;
  importEmptyError: string;
  importSuccess: (imported: number, targetLabel: string, skipped: number) => string;
  importUnexpectedError: string;
  loadingVocab: string;
  vocabLoadError: string;
  retryBtn: string;
  loadMoreBtn: string;
  loadingMoreBtn: string;
  searchEmptyTitle: string;
  searchEmptyAction: string;
  studyEmpty: string;
  savedEmpty: string;
  knownUserEmpty: string;
  knownPresetEmpty: string;
  emptyAddBtn: string;
  dueNowBadge: string;
  nextReviewMinutes: (minutes: number) => string;
  nextReviewHours: (hours: number) => string;
  nextReviewDays: (days: number) => string;
  markKnownBtn: string;
  markingKnownBtn: string;
  removeBtn: string;
  removingBtn: string;
  deleteBtn: string;
  deletingBtn: string;
  markedKnownToast: (lemma: string) => string;
  removedCardToast: (lemma: string) => string;
  removedWordToast: (lemma: string) => string;
  deletedSentenceToast: (lemma: string) => string;
  studyCardRestoredToast: (lemma: string) => string;
  knownWordRestoredToast: (lemma: string) => string;
  vocabActionError: string;
  softDeleteError: string;
  sentenceRestoredToast: string;
  restoreError: string;
  knownFilterAria: string;
  knownFilterMyWords: (count: number) => string;
  knownFilterPreset: (count: number) => string;
  knownSources: Record<'manual' | 'anki' | 'zhenzhu' | 'preset', string>;
  ankiTitle: string;
  ankiDesc: string;
  ankiSetupHint: string;
  ankiEnableBtn: string;
  ankiDisableBtn: string;
  ankiDeckLabel: string;
  ankiNoteTypeLabel: string;
  syncNowBtn: string;
  syncingBtn: string;
  pendingQueueLabel: string;
  ankiPermDeclined: string;
  ankiPermError: string;
  ankiEnabledToast: string;
  ankiDisabledToast: string;
  ankiSyncedStatus: (pulledKnown: number, pulledDue: number, pushedNotes: number) => string;
  ankiUnreachableStatus: string;
  // AI tab
  aiProviderTitle: string;
  aiProviderDesc: string;
  aiModeAria: string;
  aiModeCloudTitle: string;
  aiModeCloudDesc: string;
  aiModeByokTitle: string;
  aiModeByokDesc: string;
  aiSplitAdvancedSummary: string;
  aiCloudSavedToast: string;
  providerSavedToast: string;
  providerSaveFailed: string;
  savedKeysTitle: string;
  savedKeysDesc: string;
  savedKeysEmpty: string;
  keyInUseBadge: string;
  removeKeyBtn: string;
  removeKeyAria: (provider: string) => string;
  removingKeyBtn: string;
  removedKeyToast: (provider: string) => string;
  keyRestoredToast: (provider: string) => string;
  removeKeyError: string;
  restoreKeyError: string;
  wordSenseTitle: string;
  wordSenseDesc: string;
  translationTitle: string;
  translationDesc: string;
  providerSelectLabel: string;
  providerGroupInlay: string;
  providerGroupDecision: string;
  providerGroupLlm: string;
  wordSenseInlayLabel: string;
  translationInlayLabel: string;
  geminiDecisionLabel: string;
  systemOneLabel: string;
  customLlmLabel: string;
  wordSenseHints: Record<'inlay_cloud' | 'gemini_decision' | 'system_one', string>;
  llmHints: Record<LlmProvider, string>;
  proTitle: string;
  proBadge: string;
  proFreeBadge: string;
  proDesc: string;
  proHighlights: readonly [string, string, string];
  proStep1Hint: string;
  proStep2Hint: string;
  freeCloudTitle: string;
  freeCloudDesc: string;
  freeCloudVerifiedBadge: string;
  freeCloudUnverifiedBadge: string;
  freeCloudVerifyBtn: string;
  freeCloudVerifyingBtn: string;
  freeCloudWaitingHint: string;
  freeCloudVerifiedToast: string;
  proUpgradeMonthly: string;
  proUpgradeAnnual: string;
  proEmailLabel: string;
  proEmailPlaceholder: string;
  proSendCodeBtn: string;
  proCodeSentHint: (mins: number) => string;
  proCodeLabel: string;
  proCodePlaceholder: string;
  proVerifyCodeBtn: string;
  proManageBillingBtn: string;
  proSignOutBtn: string;
  proDeleteAccountBtn: string;
  proConfirmDeleteTitle: string;
  proConfirmDeleteBtn: string;
  proCancelBtn: string;
  proQuotaSummary: (remaining: number, limit: number) => string;
  proRenewsOn: (date: string) => string;
  proCancelsOn: (date: string) => string;
  proSignedInFreeHint: string;
  proSignedOutToast: string;
  proDeletedToast: string;
  proSignInIntro: string;
  proResendCodeBtn: string;
  proRefreshBtn: string;
  proAfterCheckoutHint: string;
  proOfflineHint: string;
  proEmailRequired: string;
  proEmailInvalid: string;
  proCodeRequired: string;
  proWrongCode: string;
  proDeleteNeedsCancel: string;
  proSignedInToast: string;
  /** Pro request failures by error code; never the server's own message. */
  proErrorReasons: Record<ErrorCode, string>;
  apiKeyLabel: (provider: string) => string;
  sharedKeyHint: string;
  byokCustomKeyPlaceholder: string;
  showApiKey: string;
  hideApiKey: string;
  modelLabel: string;
  customBaseUrlLabel: string;
  customBaseUrlHint: string;
  customBaseUrlRequired: string;
  advancedSummary: string;
  providerBaseUrlLabel: string;
  systemOneUrlLabel: string;
  systemOneIncomplete: string;
  missingKey: (section: string, provider: string) => string;
  saveSettingsBtn: string;
  testConnectionBtn: string;
  testingBtn: string;
  connectedLabel: string;
  connectionFailedLabel: string;
  invalidProviderConfig: string;
  hostPermBaseUrlDeclined: string;
  endpointPermDeclined: string;
  bgWorkerError: string;
  cloudTestConnectedWithQuota: (remaining: number, limit: number) => string;
  cloudTestConnectedWithLimit: (limit: number) => string;
  cloudTestConnectedBasic: string;
  cloudTestConnectedPro: string;
  proNotActive: string;
  byokCheckConnected: (label: string, model: string) => string;
  byokCheckFailed: (label: string, model: string, reason: string) => string;
  testStatusReasons: Record<ErrorCode, string>;
  testGenericFailedReason: string;
}

export interface ToastCopy {
  toastAriaLabel: string;
  dataSafeNote: string;
  retry: string;
  retrying: string;
  openSettings: string;
  dismissAria: string;
  waitHint: (seconds: number) => string;
  dailyLimitDetail: string;
  offlineFallbackTitle: string;
  offlineFallbackDetail: string;
  verifyHumanTitle: string;
  verifyHumanDetail: string;
  verifyHumanBtn: string;
  upgradeProTitle: string;
  upgradeProDetail: string;
  upgradeProBtn: string;
  byCode: Record<ErrorCode, { title: string; detail: string }>;
}

export interface UiCopy {
  overlay: OverlayCopy;
  popup: PopupCopy;
  options: OptionsCopy;
  toast: ToastCopy;
}

const EN_COPY: UiCopy = {
  overlay: {
    cardAriaLabel: 'Inlay vocabulary details',
    fsrsAriaLabel: 'Spaced repetition rating',
    known: 'Known',
    due: 'Due',
    original: 'Original',
    simplified: 'Simplified',
    showTranslation: 'Show translation',
    showTranslationTitle: 'Show translation (o)',
    saved: 'Saved',
    sentenceFallback: 'Sentence',
    speakWordAria: 'Play word pronunciation',
    speakWordTitle: 'Pronounce word (a)',
    speakSentenceAria: 'Play sentence audio',
    speakSentenceTitle: 'Pronounce sentence',
    saveAria: 'Save sentence',
    saveTitle: 'Save sentence (s)',
    toggleOriginalAria: 'Toggle original text',
    toggleOriginalTitle: 'Toggle original text (o)',
    speechUnavailable: 'Speech unavailable',
    playingPronunciation: 'Playing pronunciation…',
    speechError: 'Could not start audio playback.',
    toggleOriginalError: 'Could not toggle original text.',
    markedKnown: (lemma) => `Marked "${lemma}" as known.`,
    markKnownError: 'Could not save known word right now.',
    savedQueued: 'Saved locally — will sync when Anki opens.',
    savedDone: 'Sentence saved.',
    saveError: 'Could not save sentence.',
    reviewRecorded: (rating) => `Review recorded (${EN_COPY.overlay.ratings[rating]}).`,
    rateError: 'Could not record review rating.',
    actionErrorHints: {
      invalid_request: 'Inlay could not read this word. Reload the page and try again.',
      unauthenticated: 'Inlay could not finish this. Reload the page and try again — your saved words are safe.',
      forbidden: 'Inlay is turned off for this site.',
      not_found: 'This word is no longer in your list. Reload the page.',
      conflict: 'It was changed in another tab. Try again — your saved words are safe.',
      rate_limited: 'Too many requests. Wait a moment and try again.',
      unavailable: 'Inlay is not responding. Reload the page and try again — your saved words are safe.',
      internal: 'Try again — your saved words are safe.',
    },
    ratings: {
      again: 'Again',
      hard: 'Hard',
      good: 'Good',
      easy: 'Easy',
    },
    ratingTitles: {
      again: 'Again (1)',
      hard: 'Hard (2)',
      good: 'Good (3)',
      easy: 'Easy — marks word as known (4)',
    },
  },
  popup: {
    customLevel: 'Custom',
    loadError: 'Could not load extension settings. Try reopening the popup.',
    saveSettingsError: 'Could not save settings locally.',
    reloadTabError: 'Reload the tab to reconnect Inlay.',
    applyPresetError: 'Failed to apply preset. Try again.',
    pauseSite: 'Pause site',
    sitePaused: 'Paused site',
    pauseOnHost: (host) => `Pause on ${host}`,
    resumeOnHost: (host) => `Resume on ${host}`,
    toggleGloballyAria: 'Toggle Inlay globally',
    loadingProfile: 'Loading immersion profile…',
    quickStart: 'Quick start',
    setupGuide: 'Setup Guide',
    onboardingHeading: 'Calibrate your i+1 reading',
    onboardingDesc: 'Pick your target language and current level, or open the interactive guide.',
    targetLanguage: 'Target language',
    chineseOption: 'Chinese (中文)',
    japaneseOption: 'Japanese (日本語)',
    targetLabels: {
      zh: 'Chinese (中文)',
      ja: 'Japanese (日本語)',
      ko: 'Korean (한국어)',
      es: 'Spanish (Español)',
      en: 'English',
    },
    proficiencyPreset: 'Proficiency preset',
    aiEngine: 'AI engine',
    providerLabels: {
      byok: 'Own API key (all 4 depths)',
      managed_free: 'Inlay Free Cloud (Word & Phrase)',
    },
    apiKeyOptional: (providerLabel) => `${providerLabel} API key (optional)`,
    apiKeyHint: 'Stored locally only. Configure providers anytime in Settings.',
    preparingVocab: 'Preparing vocabulary…',
    startImmersion: 'Start Immersion',
    guideBannerText: 'New to Inlay? Walk through the 3-step interactive guide.',
    limitReached: 'Limit reached',
    aiPaused: 'AI paused',
    retry: 'Retry',
    retrying: 'Retrying…',
    settings: 'Settings',
    pausedOnHostPrefix: 'Paused on ',
    pausedOnHostSuffix: '. Original text stays untouched.',
    restrictedPage: 'Inlay does not run on restricted browser pages.',
    globallyPaused: 'Inlay is paused globally. Toggle on to resume.',
    onboardingNeeded: 'Finish quick setup to start immersing this page.',
    unsupportedLang: 'This page language is not supported yet.',
    noEligibleBlocks: 'No eligible paragraphs (20+ chars) found on this page.',
    immersionDepth: 'Immersion depth',
    changeTargetOrLevel: 'Change target or level',
    depths: {
      1: {
        label: 'Word',
        short: 'Word',
        desc: 'Swaps high-value nouns and verbs inline with context.',
      },
      2: {
        label: 'Phrase',
        short: 'Phrase',
        desc: 'Swaps natural 2–5 word chunks with per-word lookup.',
      },
      3: {
        label: 'Sentence',
        short: 'Sentence',
        desc: 'Translates triaged sentences to 1–2 unknown words.',
      },
      4: {
        label: 'Paragraph',
        short: 'Paragraph',
        desc: 'Full graded paragraph flow with i+1 scaffolding.',
      },
    },
    managedFreeCallout:
      'Sentence and Paragraph modes require Inlay Pro ($4.99/mo or $39/yr) or your own API key (BYOK).',
    openSettings: 'Open Settings',
    verifyHumanBtn: 'Verify human',
    viewProBtn: 'View Inlay Pro',
    proPill: 'Inlay Pro',
    offlineFallbackTitle: 'Basic offline mode',
    offlineFallbackDetail:
      'Daily free AI limit reached — common words still translate locally. Add an API key in Settings for full AI context.',
    style: 'Style',
    styles: {
      literal: 'Literal',
      simplify: 'Simplify',
    },
    amount: 'Amount',
    amountLevels: {
      light: 'Light',
      balanced: 'Balanced',
      heavy: 'Heavy',
    },
    readingGuide: (targetLang) =>
      targetLang === 'ja' ? 'Furigana' : targetLang === 'ko' ? 'Romanization' : 'Pinyin',
    readingModes: {
      auto: 'Auto',
      always: 'Always',
      never: 'Never',
    },
    duePill: (count) => `${count} due`,
    duePillTitle: 'Review due words in Settings',
    byZhenzhu: 'by Zhenzhu',
  },
  options: {
    pageTitle: 'Inlay Settings',
    subtitle: 'Adaptive i+1 language immersion · by Zhenzhu',
    guide: 'Guide',
    guideTitle: 'Open interactive setup guide',
    tabsAria: 'Settings sections',
    tabs: {
      general: 'General',
      vocab: 'Vocabulary',
      ai: 'AI',
    },
    undo: 'Undo',
    undoingBtn: 'Restoring…',
    loadingState: 'Loading settings and local vocabulary…',
    nonePresetLabel: 'Manual',
    loadError: 'Failed to load extension state.',
    validationSaveError: 'Validation failed while saving settings. Please check your inputs.',
    learningProfileTitle: 'Learning Profile',
    learningProfileDesc:
      'Choose your interface language, target language, and baseline proficiency level.',
    nativeLangLabel: 'Display & gloss language',
    nativeLangAria: 'Display and gloss language',
    nativeLangUpdatedEn: 'Display & gloss language set to English.',
    nativeLangUpdatedVi: 'Display & gloss language set to Tiếng Việt.',
    nativeLangUpdated: (label) => `Display & gloss language set to ${label}.`,
    targetLanguageLabel: 'Target language',
    targetLanguageAria: 'Target language',
    chineseMandarinOption: 'Chinese (中文)',
    japaneseOption: 'Japanese (日本語)',
    targetLabels: {
      zh: 'Chinese (中文)',
      ja: 'Japanese (日本語)',
      ko: 'Korean (한국어)',
      es: 'Spanish (Español)',
      en: 'English',
    },
    targetUpdatedToast: 'Target language updated.',
    proficiencyLevelLabel: 'Proficiency level',
    proficiencyLevelAria: 'Proficiency level',
    levelDesc: (level, targetLang) => {
      if (level === 'none') {
        return 'No preset applied — manage your known words manually in Vocabulary.';
      }
      if (targetLang === 'zh') {
        if (level === 'hsk6') return 'Marks HSK 1–6 as known and focuses on advanced vocabulary.';
        const n = Number(level.replace('hsk', ''));
        if (n >= 1 && n <= 5) {
          return n === 1
            ? 'Marks HSK 1 as known and focuses on HSK 2+ words.'
            : `Marks HSK 1–${n} as known and focuses on HSK ${n + 1}+ words.`;
        }
      }
      if (targetLang === 'ja') {
        const order = ['jlpt_n5', 'jlpt_n4', 'jlpt_n3', 'jlpt_n2', 'jlpt_n1'];
        const labels = ['N5', 'N4', 'N3', 'N2', 'N1'];
        const idx = order.indexOf(level);
        if (idx === 4) return 'Marks JLPT N5–N1 as known and focuses on advanced vocabulary.';
        if (idx >= 0) {
          return idx === 0
            ? 'Marks JLPT N5 as known and focuses on N4+ words.'
            : `Marks JLPT N5–${labels[idx]} as known and focuses on ${labels[idx + 1]}+ words.`;
        }
      }
      if (targetLang === 'ko') {
        if (level === 'topik6') return 'Marks TOPIK 1–6 as known and focuses on advanced vocabulary.';
        const n = Number(level.replace('topik', ''));
        if (n >= 1 && n <= 5) {
          return n === 1
            ? 'Marks TOPIK 1 as known and focuses on TOPIK 2+ words.'
            : `Marks TOPIK 1–${n} as known and focuses on TOPIK ${n + 1}+ words.`;
        }
      }
      const spanishTopWords = targetLang === 'es' ? spanishLevelTopWords(level) : undefined;
      if (spanishTopWords !== undefined) {
        return `Marks the ${spanishTopWords.toLocaleString('en-US')} most frequent Spanish words as known and focuses on rarer ones.`;
      }
      if (targetLang === 'en') {
        const order = ['cefr_a1', 'cefr_a2', 'cefr_b1', 'cefr_b2', 'cefr_c1'];
        const labels = ['A1', 'A2', 'B1', 'B2', 'C1'];
        const idx = order.indexOf(level);
        if (idx === 4) return 'Marks CEFR A1–C1 as known and focuses on C2/idiomatic vocabulary.';
        if (idx >= 0) {
          return idx === 0
            ? 'Marks CEFR A1 as known and focuses on A2+ words.'
            : `Marks CEFR A1–${labels[idx]} as known and focuses on ${labels[idx + 1]}+ words.`;
        }
      }
      return 'Sets your baseline known vocabulary for i+1.';
    },
    presetAppliedLevel: (levelLabel, appliedCount) =>
      `Applied ${levelLabel} · ${appliedCount} words`,
    presetApplyError: 'Could not apply proficiency level.',
    pausedWebsitesTitle: 'Paused Websites',
    pausedWebsitesDesc: 'Banking, email, and docs domains stay paused by default for privacy.',
    addDomainAria: 'Add domain to pause',
    addDomainBtn: 'Add',
    removeDomainAria: (host) => `Remove ${host}`,
    invalidDomainError: 'Enter a valid domain such as news.ycombinator.com.',
    domainAlreadyPausedError: 'Domain is already paused.',
    domainAddedToast: (host) => `Paused ${host}.`,
    pausedSearchPlaceholder: 'Search or add a domain, e.g. example.com',
    pausedCount: (count) => (count === 1 ? '1 site paused' : `${count} sites paused`),
    pausedAlready: (host, entry) =>
      host === entry ? `${host} is already paused.` : `${host} is already paused (covered by ${entry}).`,
    pausedNotYet: (host) => `${host} is not paused. Press Add to pause Inlay there.`,
    pausedNoResults: 'No paused site matches.',
    pausedMatchCount: (count) => (count === 1 ? '1 match' : `${count} matches`),
    pausedEmpty: 'No paused sites. Inlay runs everywhere.',
    resumedHostToast: (host) => `Inlay is back on ${host}.`,
    hostSaveError: 'Could not save the paused sites. Your list is unchanged; try again.',
    localDataTitle: 'Local Data & Backup',
    localDataDesc:
      'All vocabulary, FSRS cards, and saved sentences stay in your browser. API keys are never included in backups.',
    exportBackupBtn: 'Export Backup (.json)',
    restoreBackupBtn: 'Restore Backup (.json)',
    restoringBackupBtn: 'Restoring…',
    clearCacheBtn: 'Clear Translation Cache',
    clearingCacheBtn: 'Clearing…',
    cacheCountBadge: (count) => `${count} cached`,
    cacheClearedToast: 'Translation cache cleared.',
    cacheClearError: 'Could not clear translation cache right now.',
    backupExportedStatus: 'Exported JSON backup (API keys excluded).',
    backupExportError: 'Could not export backup right now.',
    backupSizeLimitError: 'Backup file exceeds 25 MB limit.',
    backupEmptyError: 'Selected backup file is empty.',
    backupReadError: 'Could not read the selected backup file.',
    backupConfirmTitle: (fileName) => `Ready to restore "${fileName}"`,
    backupConfirmWarning:
      'Your current settings will be replaced and vocabulary merged while keeping higher FSRS review progress.',
    confirmRestoreBtn: 'Confirm Restore',
    cancelBtn: 'Cancel',
    backupRestoredStatus: (knownCount, dueCount, savedCount) =>
      `Restored ${knownCount} known words, ${dueCount} study cards, ${savedCount} saved sentences.`,
    backupImportError: 'Backup restore failed. Your current data is unchanged.',
    vocabBrowserTitle: 'Vocabulary Browser',
    vocabSubTabsAria: 'Vocabulary lists',
    vocabSubTabs: {
      study: 'Learning',
      saved: 'Saved Sentences',
      known: 'Known Words',
    },
    vocabSubTabDesc: {
      study: 'Words you are practicing. Due cards are prioritized inline for FSRS review.',
      saved: 'Example sentences you saved while browsing.',
      known: 'Words you already know — Inlay skips them and uses them to calibrate i+1.',
    },
    searchVocabAria: 'Search vocabulary',
    searchVocabPlaceholder: 'Search words, readings, meanings…',
    addImportToggleBtn: 'Add / Import',
    closeDrawerAria: 'Close add and import drawer',
    drawerModeAria: 'Add or import mode',
    drawerModeAdd: 'Add Word',
    drawerModeImport: 'Import File / Paste',
    destinationLabel: 'Destination',
    destinationAria: 'Vocabulary destination',
    importTargetStudy: 'Learning — Replace & Review',
    importTargetKnown: 'Known Words — Already Mastered',
    importTargetStudyShort: 'Learning',
    importTargetKnownShort: 'Known Words',
    wordLabel: 'Word',
    wordPlaceholderZh: 'e.g. 银行',
    wordPlaceholderJa: 'e.g. 銀行',
    readingLabel: 'Reading',
    readingOptionalHint: 'Optional',
    readingPlaceholderZh: 'e.g. yínháng',
    readingPlaceholderJa: 'e.g. ぎんこう',
    meaningLabel: 'Meaning',
    meaningPlaceholder: 'e.g. bank',
    addWordBtn: 'Add Word',
    addingWordBtn: 'Adding…',
    manualKnownAdded: (lemma, knownCount) =>
      `Added "${lemma}" to Known Words (${knownCount} total).`,
    manualStudyAdded: (lemma, dueCount) =>
      `Added "${lemma}" to Learning (${dueCount} due).`,
    manualWordError: 'Failed to add word.',
    importHintBeforeCode1: 'CSV/TSV accepts 1–3 columns in any order (e.g. ',
    importHintCode1: '算法, suànfǎ, algorithm',
    importHintMiddle: ' or ',
    importHintCode2: 'thuật toán, 算法',
    importHintAfterCode2: ') — Learning words immediately enter Depth 1.',
    formatLabel: 'Format',
    formatOptions: {
      csv: 'CSV (word,reading,meaning)',
      tsv: 'TSV (tab-separated)',
      anki_txt: 'Anki .txt export',
      zhenzhu_json: 'Zhenzhu Flashcards JSON',
    },
    uploadFileLabel: 'Upload file (.csv, .tsv, .txt, .json)',
    pasteVocabLabel: 'Or paste vocabulary content',
    pasteVocabPlaceholder: '银行,yínháng,bank',
    importVocabBtn: 'Import',
    importingVocabBtn: 'Importing…',
    importSizeLimitError: 'File exceeds 10 MB import limit.',
    importEmptyError: 'Paste vocabulary rows or choose a file before importing.',
    importSuccess: (imported, targetLabel, skipped) =>
      `Imported ${imported} entries into ${targetLabel} (${skipped} skipped).`,
    importUnexpectedError: 'Import failed unexpectedly. Your draft text was preserved.',
    loadingVocab: 'Loading vocabulary…',
    vocabLoadError: 'Could not load vocabulary items.',
    retryBtn: 'Retry',
    loadMoreBtn: 'Load more',
    loadingMoreBtn: 'Loading…',
    searchEmptyTitle: 'No items match your search.',
    searchEmptyAction: 'Clear search',
    studyEmpty: 'Your Learning list is empty. Add words or import a list to practice them inline.',
    savedEmpty:
      'No saved sentences yet. Hover any immersed word or sentence on the web and click Save.',
    knownUserEmpty:
      'No personal known words yet. Mark words known while reading or add them above.',
    knownPresetEmpty:
      'No level preset words active. Pick an HSK or JLPT level in General to load a baseline.',
    emptyAddBtn: 'Add / Import',
    dueNowBadge: 'Due now',
    nextReviewMinutes: (minutes) => `${minutes}m`,
    nextReviewHours: (hours) => `${hours}h`,
    nextReviewDays: (days) => `${days}d`,
    markKnownBtn: 'Mark Known',
    markingKnownBtn: 'Saving…',
    removeBtn: 'Remove',
    removingBtn: 'Removing…',
    deleteBtn: 'Delete',
    deletingBtn: 'Deleting…',
    markedKnownToast: (lemma) => `Moved "${lemma}" to Known Words.`,
    removedCardToast: (lemma) => `Removed "${lemma}" from Learning.`,
    removedWordToast: (lemma) => `Removed "${lemma}" from Known Words.`,
    deletedSentenceToast: (lemma) => `Deleted saved sentence for "${lemma}".`,
    studyCardRestoredToast: (lemma) => `Restored "${lemma}" to Learning.`,
    knownWordRestoredToast: (lemma) => `Restored "${lemma}" to Known Words.`,
    vocabActionError: 'Could not update vocabulary item.',
    softDeleteError: 'Could not delete saved sentence right now.',
    sentenceRestoredToast: 'Sentence restored.',
    restoreError: 'Could not restore sentence right now.',
    knownFilterAria: 'Known words source filter',
    knownFilterMyWords: (count) => `My Words (${count})`,
    knownFilterPreset: (count) => `Level Preset (${count})`,
    knownSources: {
      manual: 'Manual',
      anki: 'Anki',
      zhenzhu: 'Zhenzhu',
      preset: 'Preset',
    },
    ankiTitle: 'AnkiConnect Sync',
    ankiDesc: 'Sync known words and review cards with Anki Desktop on 127.0.0.1:8765.',
    ankiSetupHint: 'Requires Anki Desktop open with the AnkiConnect add-on (code 2055492159).',
    ankiEnableBtn: 'Enable',
    ankiDisableBtn: 'Disable',
    ankiDeckLabel: 'Deck Name',
    ankiNoteTypeLabel: 'Note Type',
    syncNowBtn: 'Sync Now',
    syncingBtn: 'Syncing…',
    pendingQueueLabel: 'Pending queue:',
    ankiPermDeclined: 'Permission to access 127.0.0.1 was declined. AnkiConnect stays off.',
    ankiPermError: 'Could not request localhost permission.',
    ankiEnabledToast: 'AnkiConnect enabled.',
    ankiDisabledToast: 'AnkiConnect disabled.',
    ankiSyncedStatus: (pulledKnown, pulledDue, pushedNotes) =>
      `Synced: +${pulledKnown} known, ${pulledDue} due, ${pushedNotes} notes pushed.`,
    ankiUnreachableStatus:
      'Anki Desktop unreachable on 127.0.0.1:8765. Items remain queued locally.',
    aiProviderTitle: 'AI Engine',
    aiProviderDesc:
      'Use Inlay Cloud with zero setup, or bring one API key for all immersion modes.',
    aiModeAria: 'AI setup mode',
    aiModeCloudTitle: 'Inlay Cloud',
    aiModeCloudDesc: 'Zero setup. Free for Word mode; Inlay Pro for Sentence & Paragraph.',
    aiModeByokTitle: 'Your own API key',
    aiModeByokDesc:
      'Use one API key (DeepSeek, Gemini, OpenAI, OpenRouter, Claude, or Custom) for all modes.',
    aiSplitAdvancedSummary: 'Advanced: Use different providers for Word sense and Translation',
    aiCloudSavedToast: 'Switched to Inlay Cloud.',
    providerSavedToast: 'AI provider settings saved.',
    providerSaveFailed:
      'Could not save the AI settings. What you entered is still here and your old settings are unchanged; try again.',
    savedKeysTitle: 'Saved API keys',
    savedKeysDesc:
      'Keys stay in this browser and go only to their own provider. Remove the ones you no longer use.',
    savedKeysEmpty: 'No API keys saved.',
    keyInUseBadge: 'In use',
    removeKeyBtn: 'Remove',
    removeKeyAria: (provider) => `Remove the ${provider} key`,
    removingKeyBtn: 'Removing…',
    removedKeyToast: (provider) => `Removed the ${provider} key.`,
    keyRestoredToast: (provider) => `Restored the ${provider} key.`,
    removeKeyError: 'Could not remove the key. It is still saved; try again.',
    restoreKeyError: 'Could not restore the key. Enter it again in its section to keep using it.',
    wordSenseTitle: 'Word sense',
    wordSenseDesc:
      'Picks the meaning of each word in context (Word depth, and Phrase when translation uses Inlay Pro).',
    translationTitle: 'Phrase & sentence translation',
    translationDesc: 'Translates phrases, i+1 sentences and paragraphs (Phrase, Sentence and Paragraph depths).',
    providerSelectLabel: 'Provider',
    providerGroupInlay: 'Inlay',
    providerGroupDecision: 'Decision models',
    providerGroupLlm: 'LLMs (your own key)',
    wordSenseInlayLabel: 'Inlay Cloud (free)',
    translationInlayLabel: 'Inlay Pro',
    geminiDecisionLabel: 'Gemini Decisions',
    systemOneLabel: 'System One-compatible',
    customLlmLabel: 'Custom (OpenAI-compatible)',
    wordSenseHints: {
      inlay_cloud: 'No key needed. Free up to a daily limit.',
      gemini_decision:
        'Fast, low-cost gemini-decision-1 with your Gemini (AI Studio) key. It also picks which sentences are worth translating.',
      system_one:
        'Any System One decisions endpoint with a Bearer key, e.g. Cloudflare clef-flash. It also picks which sentences are worth translating.',
    },
    llmHints: {
      gemini: 'Gemini Flash with your AI Studio key (free tier available).',
      deepseek: 'DeepSeek V4.1 Flash: very low cost and strong Chinese/Vietnamese fluency.',
      openrouter: 'One key for Gemini, Claude, GPT, DeepSeek, and Qwen models.',
      openai: 'Fast GPT-4.1-mini / GPT-4o-mini structured JSON.',
      anthropic: 'Direct browser calls to the Anthropic Messages API.',
      custom:
        'Works with Ollama, LM Studio, Groq, Together, vLLM, or any /v1/chat/completions endpoint.',
    },
    proTitle: 'Inlay Pro',
    proBadge: 'Active',
    proFreeBadge: '$4.99/mo · $39/yr',
    proDesc: 'Unlock cloud Sentence i+1 & Paragraph immersion with zero API key setup (up to 5 browsers).',
    proHighlights: [
      'Sentence i+1 & Paragraph cloud immersion (up to 1,200 sentences/day)',
      'Zero API keys needed — works across up to 5 browsers',
      'Word mode stays free with no account (or use your own API key anytime)',
    ],
    proStep1Hint: '1. Enter your email for a 6-digit login code (no password needed).',
    proStep2Hint:
      '2. Once signed in, pick Monthly ($4.99/mo) or Annual ($39/yr · Save 35%) — or an existing Pro plan activates automatically.',
    freeCloudTitle: 'Free Cloud · Word mode',
    freeCloudDesc: 'No account needed. Quick human check unlocks up to 100 word lookups/day.',
    freeCloudVerifiedBadge: 'Verified',
    freeCloudUnverifiedBadge: 'Verification needed',
    freeCloudVerifyBtn: 'Verify human (free)',
    freeCloudVerifyingBtn: 'Waiting for verification…',
    freeCloudWaitingHint: 'Complete the check in the opened tab — it will close automatically.',
    freeCloudVerifiedToast: 'Human verification complete — Inlay Free Cloud is ready.',
    proUpgradeMonthly: 'Upgrade Monthly ($4.99/mo)',
    proUpgradeAnnual: 'Annual ($39/yr · Save 35%)',
    proEmailLabel: 'Email',
    proEmailPlaceholder: 'you@example.com',
    proSendCodeBtn: 'Send 6-digit code',
    proCodeSentHint: (mins) => `We sent a 6-digit code to your email (expires in ${mins} min).`,
    proCodeLabel: '6-digit verification code',
    proCodePlaceholder: '123456',
    proVerifyCodeBtn: 'Verify & sign in',
    proManageBillingBtn: 'Manage billing',
    proSignOutBtn: 'Sign out',
    proDeleteAccountBtn: 'Delete account',
    proConfirmDeleteTitle: 'Permanently delete your Inlay Cloud account and billing link? Local vocab stays.',
    proConfirmDeleteBtn: 'Yes, delete account',
    proCancelBtn: 'Cancel',
    proQuotaSummary: (remaining, limit) => `Sentence translations left today: ${remaining} of ${limit}`,
    proRenewsOn: (date) => `Renews ${date}`,
    proCancelsOn: (date) => `Cancels ${date} (access active until end of period)`,
    proSignedInFreeHint: "You're on the Free plan. Choose a plan to turn on Sentence and Paragraph translation.",
    proSignedOutToast: 'Signed out of Inlay Pro on this browser.',
    proDeletedToast: 'Your Inlay Cloud account has been deleted.',
    proSignInIntro: 'Sign in with your email to choose a plan, or to use a plan you already bought on this browser.',
    proResendCodeBtn: 'Send a new code',
    proRefreshBtn: 'Refresh',
    proAfterCheckoutHint: "Finished paying? Pro turns on by itself within a minute. Press Refresh if it hasn't yet.",
    proOfflineHint: "Can't reach Inlay Cloud right now, so this is your plan as last saved on this browser.",
    proEmailRequired: 'Enter your email first.',
    proEmailInvalid: "That email address doesn't look right. Check it and try again.",
    proCodeRequired: 'Enter the 6-digit code from the email.',
    proWrongCode: 'That code is wrong or has expired. Check the email, or send a new code.',
    proDeleteNeedsCancel: 'Your plan still renews. Cancel it in Manage billing first, then delete the account.',
    proSignedInToast: 'Signed in to Inlay Cloud.',
    proErrorReasons: {
      invalid_request: "Inlay couldn't send that request. Update the extension and try again.",
      unauthenticated: 'You were signed out. Sign in again with your email.',
      forbidden: 'That needs Inlay Pro on this account.',
      not_found: 'That account no longer exists. Sign in again with your email.',
      conflict: "That can't be done right now. Press Refresh and try again.",
      rate_limited: 'Too many tries. Wait a few minutes, then try again.',
      unavailable: "Can't reach Inlay Cloud. Check your connection and try again.",
      internal: 'Something went wrong on our side. Try again in a moment; your words and settings are safe.',
    },
    apiKeyLabel: (provider) => `${provider} API key`,
    sharedKeyHint: 'The other section uses this key too.',
    byokCustomKeyPlaceholder: 'Optional for local Ollama/LM Studio',
    showApiKey: 'Show API key',
    hideApiKey: 'Hide API key',
    modelLabel: 'Model',
    customBaseUrlLabel: 'OpenAI-Compatible Base URL',
    customBaseUrlHint:
      'For local Ollama (e.g. http://localhost:11434/v1) or custom HTTPS gateways; host permission is requested on Test or Save.',
    customBaseUrlRequired: 'The custom provider needs its base URL.',
    advancedSummary: 'Advanced',
    providerBaseUrlLabel: 'Provider Base URL',
    systemOneUrlLabel: 'Decisions endpoint URL',
    systemOneIncomplete:
      'System One needs an https endpoint URL and an API key. Fill them in or pick another provider.',
    missingKey: (section, provider) => `${section} uses ${provider}: add its API key.`,
    saveSettingsBtn: 'Save Settings',
    testConnectionBtn: 'Test Connection',
    testingBtn: 'Testing…',
    connectedLabel: 'Connected',
    connectionFailedLabel: 'Connection Failed',
    invalidProviderConfig: 'Invalid provider configuration.',
    hostPermBaseUrlDeclined: 'Host permission for the configured Base URL was declined.',
    endpointPermDeclined: 'Permission to access the configured endpoint was declined.',
    bgWorkerError: 'Could not contact background service worker.',
    cloudTestConnectedWithQuota: (remaining, limit) =>
      `Inlay Free Cloud (Word/Phrase WSD only) · ${remaining}/${limit} WSD left today`,
    cloudTestConnectedWithLimit: (limit) =>
      `Inlay Free Cloud connected (${limit} WSD/day · Word/Phrase WSD only)`,
    cloudTestConnectedBasic: 'Inlay Free Cloud (Word/Phrase WSD only)',
    cloudTestConnectedPro: 'Inlay Pro connected · Word, Phrase, Sentence & Paragraph',
    proNotActive:
      'Word and Phrase work. Sentences and paragraphs need Inlay Pro, or pick an LLM to translate with your own key.',
    byokCheckConnected: (label, model) => `${label} (${model}) connected`,
    byokCheckFailed: (label, model, reason) => `${label} (${model}) failed: ${reason}`,
    testStatusReasons: {
      unauthenticated: 'Invalid or missing API key',
      forbidden: 'Access denied or host permission missing',
      rate_limited: 'Rate limit reached',
      unavailable: 'Service unreachable',
      invalid_request: 'Invalid model or request configuration',
      not_found: 'Model or endpoint not found',
      conflict: 'Configuration conflict',
      internal: 'Unexpected provider error',
    },
    testGenericFailedReason: 'Connection check failed',
  },
  toast: {
    toastAriaLabel: 'Inlay translation status',
    dataSafeNote: 'Your vocabulary is safe locally.',
    retry: 'Retry',
    retrying: 'Retrying…',
    openSettings: 'Open Settings',
    dismissAria: 'Dismiss notification',
    waitHint: (seconds) => `Try again in ~${seconds}s.`,
    dailyLimitDetail: 'Daily free limit reached. Add your own API key in Settings to continue now.',
    offlineFallbackTitle: 'Using basic offline mode',
    offlineFallbackDetail:
      'Daily free AI limit reached — common words still translate locally. Add an API key in Settings for full AI context.',
    verifyHumanTitle: 'Quick human check needed',
    verifyHumanDetail: 'Verify once to unlock free Inlay Cloud word mode (no account needed).',
    verifyHumanBtn: 'Verify human',
    upgradeProTitle: 'Inlay Pro or API key needed',
    upgradeProDetail: 'Sentence & Paragraph modes require Inlay Pro ($4.99/mo) or your own API key.',
    upgradeProBtn: 'View Inlay Pro',
    byCode: {
      unauthenticated: {
        title: 'AI sign-in or API key needed',
        detail: 'Add your API key or verify your cloud session in Settings to translate this page.',
      },
      forbidden: {
        title: 'Provider access denied',
        detail: 'Your AI provider rejected the request or host permission is missing. Check Settings.',
      },
      rate_limited: {
        title: 'AI rate limit reached',
        detail: 'Requests are temporarily throttled. Retry shortly or switch provider in Settings.',
      },
      unavailable: {
        title: 'AI service unreachable',
        detail: 'Could not connect to the translation provider right now. Check your connection or Settings.',
      },
      invalid_request: {
        title: 'Provider configuration issue',
        detail: 'The request could not be processed with your current model or endpoint settings.',
      },
      not_found: {
        title: 'Configured model not found',
        detail: 'The selected AI model or endpoint could not be found. Check your model in Settings.',
      },
      conflict: {
        title: 'Translation request paused',
        detail: 'A configuration conflict paused translation on this page.',
      },
      internal: {
        title: 'Translation paused temporarily',
        detail: 'An unexpected error interrupted page translation.',
      },
    },
  },
};

const VI_COPY: UiCopy = {
  overlay: {
    cardAriaLabel: 'Chi tiết từ vựng Inlay',
    fsrsAriaLabel: 'Đánh giá ôn tập ngắt quãng',
    known: 'Đã biết',
    due: 'Cần ôn',
    original: 'Bản gốc',
    simplified: 'Đơn giản hóa',
    showTranslation: 'Xem bản dịch',
    showTranslationTitle: 'Xem bản dịch (o)',
    saved: 'Đã lưu',
    sentenceFallback: 'Câu',
    speakWordAria: 'Phát âm từ',
    speakWordTitle: 'Phát âm từ (a)',
    speakSentenceAria: 'Phát âm cả câu',
    speakSentenceTitle: 'Phát âm cả câu',
    saveAria: 'Lưu câu',
    saveTitle: 'Lưu câu (s)',
    toggleOriginalAria: 'Chuyển bản gốc / bản dịch',
    toggleOriginalTitle: 'Chuyển bản gốc / bản dịch (o)',
    speechUnavailable: 'Trình duyệt không hỗ trợ đọc',
    playingPronunciation: 'Đang phát âm…',
    speechError: 'Không thể phát âm thanh.',
    toggleOriginalError: 'Không thể chuyển bản gốc / bản dịch.',
    markedKnown: (lemma) => `Đã đánh dấu "${lemma}" là đã biết.`,
    markKnownError: 'Không thể lưu từ đã biết lúc này.',
    savedQueued: 'Đã lưu cục bộ — sẽ đồng bộ khi mở Anki.',
    savedDone: 'Đã lưu câu.',
    saveError: 'Không thể lưu câu.',
    reviewRecorded: (rating) => `Đã ghi nhận ôn tập (${VI_COPY.overlay.ratings[rating]}).`,
    rateError: 'Không thể ghi nhận đánh giá ôn tập.',
    actionErrorHints: {
      invalid_request: 'Inlay không đọc được từ này. Hãy tải lại trang rồi thử lại.',
      unauthenticated: 'Inlay chưa làm xong việc này. Hãy tải lại trang rồi thử lại — các từ đã lưu vẫn an toàn.',
      forbidden: 'Inlay đang tắt trên trang này.',
      not_found: 'Từ này không còn trong danh sách của bạn. Hãy tải lại trang.',
      conflict: 'Dữ liệu vừa được đổi ở tab khác. Hãy thử lại — các từ đã lưu vẫn an toàn.',
      rate_limited: 'Quá nhiều yêu cầu. Hãy đợi một chút rồi thử lại.',
      unavailable: 'Inlay không phản hồi. Hãy tải lại trang rồi thử lại — các từ đã lưu vẫn an toàn.',
      internal: 'Hãy thử lại — các từ đã lưu vẫn an toàn.',
    },
    ratings: {
      again: 'Học lại',
      hard: 'Khó',
      good: 'Tốt',
      easy: 'Dễ',
    },
    ratingTitles: {
      again: 'Học lại (1)',
      hard: 'Khó (2)',
      good: 'Tốt (3)',
      easy: 'Dễ — đánh dấu đã biết (4)',
    },
  },
  popup: {
    customLevel: 'Tùy chỉnh',
    loadError: 'Không thể tải cài đặt tiện ích. Hãy thử mở lại cửa sổ.',
    saveSettingsError: 'Không thể lưu cài đặt cục bộ.',
    reloadTabError: 'Tải lại thẻ để kết nối lại Inlay.',
    applyPresetError: 'Không thể áp dụng trình độ. Vui lòng thử lại.',
    pauseSite: 'Tạm dừng trang',
    sitePaused: 'Đã tạm dừng',
    pauseOnHost: (host) => `Tạm dừng trên ${host}`,
    resumeOnHost: (host) => `Tiếp tục trên ${host}`,
    toggleGloballyAria: 'Bật hoặc tắt Inlay toàn cục',
    loadingProfile: 'Đang tải hồ sơ học…',
    quickStart: 'Bắt đầu nhanh',
    setupGuide: 'Hướng dẫn',
    onboardingHeading: 'Thiết lập lộ trình đọc i+1',
    onboardingDesc: 'Chọn ngôn ngữ muốn học và trình độ hiện tại, hoặc mở hướng dẫn từng bước.',
    targetLanguage: 'Ngôn ngữ mục tiêu',
    chineseOption: 'Tiếng Trung (中文)',
    japaneseOption: 'Tiếng Nhật (日本語)',
    targetLabels: {
      zh: 'Tiếng Trung (中文)',
      ja: 'Tiếng Nhật (日本語)',
      ko: 'Tiếng Hàn (한국어)',
      es: 'Tiếng Tây Ban Nha (Español)',
      en: 'Tiếng Anh (English)',
    },
    proficiencyPreset: 'Trình độ hiện tại',
    aiEngine: 'Bộ máy AI',
    providerLabels: {
      byok: 'API key riêng (đủ 4 cấp độ)',
      managed_free: 'Inlay Cloud Miễn phí (Từ & Cụm từ)',
    },
    apiKeyOptional: (providerLabel) => `API key ${providerLabel} (không bắt buộc)`,
    apiKeyHint: 'Chỉ lưu cục bộ trên máy. Có thể đổi trong Cài đặt bất cứ lúc nào.',
    preparingVocab: 'Đang chuẩn bị từ vựng…',
    startImmersion: 'Bắt đầu học ngay',
    guideBannerText: 'Mới dùng Inlay? Xem qua hướng dẫn nhanh 3 bước.',
    limitReached: 'Chạm giới hạn',
    aiPaused: 'AI tạm dừng',
    retry: 'Thử lại',
    retrying: 'Đang thử lại…',
    settings: 'Cài đặt',
    pausedOnHostPrefix: 'Đã tạm dừng trên ',
    pausedOnHostSuffix: '. Văn bản gốc được giữ nguyên.',
    restrictedPage: 'Inlay không chạy trên trang hệ thống của trình duyệt.',
    globallyPaused: 'Inlay đang tắt toàn cục. Bật lại để tiếp tục.',
    onboardingNeeded: 'Hoàn tất thiết lập nhanh để bắt đầu học trên trang này.',
    unsupportedLang: 'Ngôn ngữ trang chưa hỗ trợ.',
    noEligibleBlocks: 'Trang này chưa có đoạn văn bản phù hợp (≥ 20 ký tự).',
    immersionDepth: 'Cấp độ đắm chìm',
    changeTargetOrLevel: 'Đổi ngôn ngữ hoặc trình độ',
    depths: {
      1: {
        label: 'Từ',
        short: 'Từ',
        desc: 'Thay thế danh từ và động từ trọng tâm ngay trong ngữ cảnh.',
      },
      2: {
        label: 'Cụm từ',
        short: 'Cụm từ',
        desc: 'Thay thế cụm 2–5 từ tự nhiên kèm tra cứu từng từ.',
      },
      3: {
        label: 'Câu i+1',
        short: 'Câu i+1',
        desc: 'Dịch các câu phù hợp sao cho chỉ còn 1–2 từ mới.',
      },
      4: {
        label: 'Đoạn',
        short: 'Đoạn',
        desc: 'Dịch toàn đoạn theo cấp độ với gợi ý i+1.',
      },
    },
    managedFreeCallout:
      'Cấp độ Câu i+1 và Đoạn văn cần Inlay Pro ($4.99/th hoặc $39/năm) hoặc API key riêng (BYOK).',
    openSettings: 'Mở Cài đặt',
    verifyHumanBtn: 'Xác minh',
    viewProBtn: 'Xem Inlay Pro',
    proPill: 'Inlay Pro',
    offlineFallbackTitle: 'Chế độ cơ bản ngoại tuyến',
    offlineFallbackDetail:
      'Hết lượt AI miễn phí hôm nay — từ cơ bản vẫn dịch cục bộ. Thêm API key trong Cài đặt để bật lại AI đầy đủ.',
    style: 'Phong cách',
    styles: {
      literal: 'Nguyên nghĩa',
      simplify: 'Đơn giản hóa',
    },
    amount: 'Mức độ',
    amountLevels: {
      light: 'Ít',
      balanced: 'Vừa',
      heavy: 'Nhiều',
    },
    readingGuide: (targetLang) =>
      targetLang === 'ja'
        ? 'Phiên âm (Furigana)'
        : targetLang === 'ko'
          ? 'Phiên âm (Romanization)'
          : 'Phiên âm (Pinyin)',
    readingModes: {
      auto: 'Tự ẩn',
      always: 'Luôn hiện',
      never: 'Tắt',
    },
    duePill: (count) => `${count} cần ôn`,
    duePillTitle: 'Xem từ đến hạn ôn trong Cài đặt',
    byZhenzhu: 'bởi Zhenzhu',
  },
  options: {
    pageTitle: 'Cài đặt Inlay',
    subtitle: 'Đắm chìm ngôn ngữ i+1 thích ứng · bởi Zhenzhu',
    guide: 'Hướng dẫn',
    guideTitle: 'Mở hướng dẫn thiết lập tương tác',
    tabsAria: 'Các mục cài đặt',
    tabs: {
      general: 'Chung',
      vocab: 'Từ vựng',
      ai: 'AI',
    },
    undo: 'Hoàn tác',
    undoingBtn: 'Đang hoàn tác…',
    loadingState: 'Đang tải cài đặt và từ vựng cục bộ…',
    nonePresetLabel: 'Thủ công',
    loadError: 'Không thể tải trạng thái tiện ích.',
    validationSaveError: 'Dữ liệu cài đặt chưa hợp lệ. Vui lòng kiểm tra lại.',
    learningProfileTitle: 'Hồ sơ học tập',
    learningProfileDesc:
      'Chọn ngôn ngữ hiển thị, ngôn ngữ đang học và trình độ từ vựng nền tảng.',
    nativeLangLabel: 'Ngôn ngữ hiển thị & giải nghĩa',
    nativeLangAria: 'Ngôn ngữ hiển thị và giải nghĩa',
    nativeLangUpdatedEn: 'Đã chuyển ngôn ngữ hiển thị sang English.',
    nativeLangUpdatedVi: 'Đã chuyển ngôn ngữ hiển thị sang Tiếng Việt.',
    nativeLangUpdated: (label) => `Đã chuyển ngôn ngữ hiển thị sang ${label}.`,
    targetLanguageLabel: 'Ngôn ngữ đang học',
    targetLanguageAria: 'Ngôn ngữ đang học',
    chineseMandarinOption: 'Tiếng Trung (中文)',
    japaneseOption: 'Tiếng Nhật (日本語)',
    targetLabels: {
      zh: 'Tiếng Trung (中文)',
      ja: 'Tiếng Nhật (日本語)',
      ko: 'Tiếng Hàn (한국어)',
      es: 'Tiếng Tây Ban Nha (Español)',
      en: 'Tiếng Anh (English)',
    },
    targetUpdatedToast: 'Đã cập nhật ngôn ngữ đang học.',
    proficiencyLevelLabel: 'Trình độ hiện tại',
    proficiencyLevelAria: 'Trình độ hiện tại',
    levelDesc: (level, targetLang) => {
      if (level === 'none') {
        return 'Không dùng bộ mẫu — bạn tự quản lý từ đã biết trong mục Từ vựng.';
      }
      if (targetLang === 'zh') {
        if (level === 'hsk6') return 'Đánh dấu từ HSK 1–6 là đã biết và ưu tiên từ vựng nâng cao.';
        const n = Number(level.replace('hsk', ''));
        if (n >= 1 && n <= 5) {
          return n === 1
            ? 'Đánh dấu từ HSK 1 là đã biết và ưu tiên giới thiệu từ HSK 2 trở lên.'
            : `Đánh dấu từ HSK 1–${n} là đã biết và ưu tiên giới thiệu từ HSK ${n + 1} trở lên.`;
        }
      }
      if (targetLang === 'ja') {
        const order = ['jlpt_n5', 'jlpt_n4', 'jlpt_n3', 'jlpt_n2', 'jlpt_n1'];
        const labels = ['N5', 'N4', 'N3', 'N2', 'N1'];
        const idx = order.indexOf(level);
        if (idx === 4) return 'Đánh dấu từ JLPT N5–N1 là đã biết và ưu tiên từ vựng nâng cao.';
        if (idx >= 0) {
          return idx === 0
            ? 'Đánh dấu từ JLPT N5 là đã biết và ưu tiên giới thiệu từ N4 trở lên.'
            : `Đánh dấu từ JLPT N5–${labels[idx]} là đã biết và ưu tiên giới thiệu từ ${labels[idx + 1]} trở lên.`;
        }
      }
      if (targetLang === 'ko') {
        if (level === 'topik6') return 'Đánh dấu từ TOPIK 1–6 là đã biết và ưu tiên từ nâng cao.';
        const n = Number(level.replace('topik', ''));
        if (n >= 1 && n <= 5) {
          return n === 1
            ? 'Đánh dấu từ TOPIK 1 là đã biết và ưu tiên từ TOPIK 2 trở lên.'
            : `Đánh dấu từ TOPIK 1–${n} là đã biết và ưu tiên từ TOPIK ${n + 1} trở lên.`;
        }
      }
      const spanishTopWords = targetLang === 'es' ? spanishLevelTopWords(level) : undefined;
      if (spanishTopWords !== undefined) {
        return `Đánh dấu ${spanishTopWords.toLocaleString('vi-VN')} từ tiếng Tây Ban Nha thông dụng nhất là đã biết và ưu tiên từ ít gặp hơn.`;
      }
      if (targetLang === 'en') {
        const order = ['cefr_a1', 'cefr_a2', 'cefr_b1', 'cefr_b2', 'cefr_c1'];
        const labels = ['A1', 'A2', 'B1', 'B2', 'C1'];
        const idx = order.indexOf(level);
        if (idx === 4) return 'Đánh dấu từ CEFR A1–C1 là đã biết và ưu tiên từ vựng C2.';
        if (idx >= 0) {
          return idx === 0
            ? 'Đánh dấu từ CEFR A1 là đã biết và ưu tiên giới thiệu từ A2 trở lên.'
            : `Đánh dấu từ CEFR A1–${labels[idx]} là đã biết và ưu tiên giới thiệu từ ${labels[idx + 1]} trở lên.`;
        }
      }
      return 'Thiết lập vốn từ nền tảng để tính độ khó i+1.';
    },
    presetAppliedLevel: (levelLabel, appliedCount) =>
      `Đã áp dụng ${levelLabel} · ${appliedCount} từ`,
    presetApplyError: 'Không thể áp dụng trình độ.',
    pausedWebsitesTitle: 'Trang web tạm dừng',
    pausedWebsitesDesc:
      'Các trang ngân hàng, email và tài liệu mặc định được tạm dừng để bảo vệ riêng tư.',
    addDomainAria: 'Thêm tên miền tạm dừng',
    addDomainBtn: 'Thêm',
    removeDomainAria: (host) => `Xóa ${host}`,
    invalidDomainError: 'Hãy nhập tên miền hợp lệ, ví dụ news.ycombinator.com.',
    domainAlreadyPausedError: 'Tên miền này đã nằm trong danh sách tạm dừng.',
    domainAddedToast: (host) => `Đã tạm dừng trên ${host}.`,
    pausedSearchPlaceholder: 'Tìm hoặc thêm tên miền, vd. example.com',
    pausedCount: (count) => `${count} trang đang tạm dừng`,
    pausedAlready: (host, entry) =>
      host === entry ? `${host} đã được tạm dừng.` : `${host} đã được tạm dừng (nằm trong ${entry}).`,
    pausedNotYet: (host) => `${host} chưa bị tạm dừng. Bấm Thêm để tạm dừng Inlay trên trang này.`,
    pausedNoResults: 'Không có trang tạm dừng nào khớp.',
    pausedMatchCount: (count) => `${count} trang khớp`,
    pausedEmpty: 'Chưa tạm dừng trang nào. Inlay chạy trên mọi trang.',
    resumedHostToast: (host) => `Đã bật lại Inlay trên ${host}.`,
    hostSaveError: 'Chưa lưu được danh sách trang tạm dừng. Danh sách vẫn như cũ; hãy thử lại.',
    localDataTitle: 'Dữ liệu cục bộ',
    localDataDesc:
      'Mọi từ vựng, thẻ FSRS và câu đã lưu đều nằm trên trình duyệt. Sao lưu không bao giờ kèm API key.',
    exportBackupBtn: 'Xuất sao lưu (.json)',
    restoreBackupBtn: 'Khôi phục sao lưu (.json)',
    restoringBackupBtn: 'Đang khôi phục…',
    clearCacheBtn: 'Xóa bộ nhớ đệm dịch',
    clearingCacheBtn: 'Đang xóa…',
    cacheCountBadge: (count) => `${count} mục đệm`,
    cacheClearedToast: 'Đã xóa bộ nhớ đệm dịch.',
    cacheClearError: 'Không thể xóa bộ nhớ đệm lúc này.',
    backupExportedStatus: 'Đã xuất tệp sao lưu JSON (không kèm API key).',
    backupExportError: 'Không thể xuất sao lưu lúc này.',
    backupSizeLimitError: 'Tệp sao lưu vượt quá giới hạn 25 MB.',
    backupEmptyError: 'Tệp sao lưu đã chọn đang trống.',
    backupReadError: 'Không thể đọc tệp sao lưu đã chọn.',
    backupConfirmTitle: (fileName) => `Sẵn sàng khôi phục "${fileName}"`,
    backupConfirmWarning:
      'Cài đặt hiện tại sẽ được thay thế và từ vựng sẽ được gộp (giữ lại tiến độ ôn tập FSRS cao hơn).',
    confirmRestoreBtn: 'Xác nhận khôi phục',
    cancelBtn: 'Hủy',
    backupRestoredStatus: (knownCount, dueCount, savedCount) =>
      `Đã khôi phục ${knownCount} từ đã biết, ${dueCount} thẻ đang học, ${savedCount} câu đã lưu.`,
    backupImportError: 'Khôi phục sao lưu thất bại. Dữ liệu hiện tại không thay đổi.',
    vocabBrowserTitle: 'Trình duyệt từ vựng',
    vocabSubTabsAria: 'Danh sách từ vựng',
    vocabSubTabs: {
      study: 'Đang học',
      saved: 'Câu đã lưu',
      known: 'Đã biết',
    },
    vocabSubTabDesc: {
      study: 'Từ bạn đang luyện nhớ. Thẻ đến hạn sẽ được ưu tiên chèn lên trang web để ôn FSRS.',
      saved: 'Các câu ví dụ bạn đã lưu lại khi đọc web.',
      known: 'Từ bạn đã thuộc — Inlay sẽ bỏ qua và dùng để canh độ khó i+1.',
    },
    searchVocabAria: 'Tìm kiếm từ vựng',
    searchVocabPlaceholder: 'Tìm từ, phiên âm, nghĩa…',
    addImportToggleBtn: 'Thêm / Nhập',
    closeDrawerAria: 'Đóng ngăn thêm và nhập từ vựng',
    drawerModeAria: 'Chế độ thêm hoặc nhập',
    drawerModeAdd: 'Thêm 1 từ',
    drawerModeImport: 'Nhập hàng loạt',
    destinationLabel: 'Lưu vào',
    destinationAria: 'Đích lưu từ vựng',
    importTargetStudy: 'Đang học — Thay thế & Ôn tập',
    importTargetKnown: 'Đã biết — Đã thuộc',
    importTargetStudyShort: 'Đang học',
    importTargetKnownShort: 'Đã biết',
    wordLabel: 'Từ',
    wordPlaceholderZh: 'VD: 银行',
    wordPlaceholderJa: 'VD: 銀行',
    readingLabel: 'Phiên âm',
    readingOptionalHint: 'Không bắt buộc',
    readingPlaceholderZh: 'VD: yínháng',
    readingPlaceholderJa: 'VD: ぎんこう',
    meaningLabel: 'Nghĩa',
    meaningPlaceholder: 'VD: ngân hàng',
    addWordBtn: 'Thêm từ',
    addingWordBtn: 'Đang thêm…',
    manualKnownAdded: (lemma, knownCount) =>
      `Đã thêm "${lemma}" vào Đã biết (tổng ${knownCount} từ).`,
    manualStudyAdded: (lemma, dueCount) =>
      `Đã thêm "${lemma}" vào Đang học (${dueCount} thẻ cần ôn).`,
    manualWordError: 'Không thể thêm từ.',
    importHintBeforeCode1: 'CSV/TSV nhận 1–3 cột theo mọi thứ tự (VD: ',
    importHintCode1: '算法, suànfǎ, thuật toán',
    importHintMiddle: ' hoặc ',
    importHintCode2: 'thuật toán, 算法',
    importHintAfterCode2: ') — Từ trong Đang học sẽ vào ngay Cấp độ 1.',
    formatLabel: 'Định dạng',
    formatOptions: {
      csv: 'CSV (từ,phiên âm,nghĩa)',
      tsv: 'TSV (phân cách tab)',
      anki_txt: 'Tệp xuất Anki .txt',
      zhenzhu_json: 'Zhenzhu Flashcards JSON',
    },
    uploadFileLabel: 'Tải tệp lên (.csv, .tsv, .txt, .json)',
    pasteVocabLabel: 'Hoặc dán nội dung từ vựng',
    pasteVocabPlaceholder: '银行,yínháng,ngân hàng',
    importVocabBtn: 'Nhập',
    importingVocabBtn: 'Đang nhập…',
    importSizeLimitError: 'Tệp vượt quá giới hạn nhập 10 MB.',
    importEmptyError: 'Hãy dán danh sách từ vựng hoặc chọn tệp trước khi nhập.',
    importSuccess: (imported, targetLabel, skipped) =>
      `Đã nhập ${imported} mục vào ${targetLabel} (bỏ qua ${skipped}).`,
    importUnexpectedError: 'Nhập dữ liệu thất bại. Nội dung bạn nhập vẫn được giữ nguyên.',
    loadingVocab: 'Đang tải từ vựng…',
    vocabLoadError: 'Không thể tải danh sách từ vựng.',
    retryBtn: 'Thử lại',
    loadMoreBtn: 'Tải thêm',
    loadingMoreBtn: 'Đang tải…',
    searchEmptyTitle: 'Không có mục nào khớp với tìm kiếm.',
    searchEmptyAction: 'Xóa tìm kiếm',
    studyEmpty: 'Danh sách Đang học đang trống. Thêm từ mới hoặc nhập tệp để bắt đầu ôn tập.',
    savedEmpty:
      'Chưa có câu nào được lưu. Di chuột vào từ hoặc câu đang học trên web rồi bấm Lưu.',
    knownUserEmpty:
      'Chưa có từ đã biết cá nhân. Đánh dấu đã biết khi đọc hoặc thêm từ ở trên.',
    knownPresetEmpty:
      'Chưa có từ nền theo trình độ. Chọn HSK hoặc JLPT trong mục Chung để nạp nhanh.',
    emptyAddBtn: 'Thêm / Nhập',
    dueNowBadge: 'Đến hạn',
    nextReviewMinutes: (minutes) => `${minutes}p`,
    nextReviewHours: (hours) => `${hours}g`,
    nextReviewDays: (days) => `${days}n`,
    markKnownBtn: 'Đã biết',
    markingKnownBtn: 'Đang lưu…',
    removeBtn: 'Xóa',
    removingBtn: 'Đang xóa…',
    deleteBtn: 'Xóa',
    deletingBtn: 'Đang xóa…',
    markedKnownToast: (lemma) => `Đã chuyển "${lemma}" sang Đã biết.`,
    removedCardToast: (lemma) => `Đã xóa "${lemma}" khỏi Đang học.`,
    removedWordToast: (lemma) => `Đã xóa "${lemma}" khỏi Đã biết.`,
    deletedSentenceToast: (lemma) => `Đã xóa câu đã lưu cho "${lemma}".`,
    studyCardRestoredToast: (lemma) => `Đã khôi phục "${lemma}" về Đang học.`,
    knownWordRestoredToast: (lemma) => `Đã khôi phục "${lemma}" về Đã biết.`,
    vocabActionError: 'Không thể cập nhật mục từ vựng.',
    softDeleteError: 'Không thể xóa câu đã lưu lúc này.',
    sentenceRestoredToast: 'Đã khôi phục câu.',
    restoreError: 'Không thể khôi phục câu lúc này.',
    knownFilterAria: 'Lọc nguồn từ đã biết',
    knownFilterMyWords: (count) => `Từ của tôi (${count})`,
    knownFilterPreset: (count) => `Theo trình độ (${count})`,
    knownSources: {
      manual: 'Thủ công',
      anki: 'Anki',
      zhenzhu: 'Zhenzhu',
      preset: 'Trình độ',
    },
    ankiTitle: 'Đồng bộ AnkiConnect',
    ankiDesc: 'Đồng bộ từ đã biết và thẻ ôn tập với Anki Desktop qua 127.0.0.1:8765.',
    ankiSetupHint: 'Cần mở Anki Desktop đã cài add-on AnkiConnect (mã 2055492159).',
    ankiEnableBtn: 'Bật',
    ankiDisableBtn: 'Tắt',
    ankiDeckLabel: 'Tên bộ thẻ (Deck)',
    ankiNoteTypeLabel: 'Loại thẻ (Note Type)',
    syncNowBtn: 'Đồng bộ ngay',
    syncingBtn: 'Đang đồng bộ…',
    pendingQueueLabel: 'Hàng đợi chờ:',
    ankiPermDeclined: 'Quyền truy cập 127.0.0.1 bị từ chối. AnkiConnect vẫn tắt.',
    ankiPermError: 'Không thể yêu cầu quyền truy cập localhost.',
    ankiEnabledToast: 'Đã bật AnkiConnect.',
    ankiDisabledToast: 'Đã tắt AnkiConnect.',
    ankiSyncedStatus: (pulledKnown, pulledDue, pushedNotes) =>
      `Đã đồng bộ: +${pulledKnown} đã biết, ${pulledDue} cần ôn, đẩy lên ${pushedNotes} thẻ.`,
    ankiUnreachableStatus:
      'Không kết nối được Anki Desktop tại 127.0.0.1:8765. Dữ liệu vẫn nằm trong hàng đợi cục bộ.',
    aiProviderTitle: 'Bộ máy AI',
    aiProviderDesc:
      'Dùng ngay Inlay Cloud không cần cấu hình, hoặc nhập 1 API key riêng cho mọi chế độ.',
    aiModeAria: 'Chế độ cấu hình AI',
    aiModeCloudTitle: 'Inlay Cloud',
    aiModeCloudDesc: 'Không cần cấu hình. Miễn phí cho chế độ Từ; Inlay Pro cho Câu & Đoạn.',
    aiModeByokTitle: 'Dùng API key riêng',
    aiModeByokDesc:
      'Dùng 1 API key (DeepSeek, Gemini, OpenAI, OpenRouter, Claude hoặc Custom) cho mọi chế độ.',
    aiSplitAdvancedSummary: 'Nâng cao: Tách riêng provider cho Nghĩa từ và Dịch câu',
    aiCloudSavedToast: 'Đã chuyển sang Inlay Cloud.',
    providerSavedToast: 'Đã lưu cài đặt AI.',
    providerSaveFailed:
      'Chưa lưu được cài đặt AI. Nội dung bạn nhập vẫn còn và cài đặt cũ không đổi; hãy thử lại.',
    savedKeysTitle: 'API key đã lưu',
    savedKeysDesc:
      'Key chỉ nằm trên trình duyệt này và chỉ gửi tới đúng nhà cung cấp của nó. Xoá những key bạn không dùng nữa.',
    savedKeysEmpty: 'Chưa lưu API key nào.',
    keyInUseBadge: 'Đang dùng',
    removeKeyBtn: 'Xoá',
    removeKeyAria: (provider) => `Xoá key ${provider}`,
    removingKeyBtn: 'Đang xoá…',
    removedKeyToast: (provider) => `Đã xoá key ${provider}.`,
    keyRestoredToast: (provider) => `Đã khôi phục key ${provider}.`,
    removeKeyError: 'Chưa xoá được key. Key vẫn còn lưu; hãy thử lại.',
    restoreKeyError: 'Chưa khôi phục được key. Hãy nhập lại key ở mục tương ứng để tiếp tục dùng.',
    wordSenseTitle: 'Chọn nghĩa từ',
    wordSenseDesc:
      'Chọn nghĩa đúng của từng từ theo ngữ cảnh (cấp độ Từ, và Cụm từ khi mục dịch dùng Inlay Pro).',
    translationTitle: 'Dịch cụm từ & câu',
    translationDesc: 'Dịch cụm từ, câu i+1 và đoạn văn (cấp độ Cụm từ, Câu và Đoạn).',
    providerSelectLabel: 'Nhà cung cấp',
    providerGroupInlay: 'Inlay',
    providerGroupDecision: 'Model quyết định (decision)',
    providerGroupLlm: 'LLM (API key riêng)',
    wordSenseInlayLabel: 'Inlay Cloud (miễn phí)',
    translationInlayLabel: 'Inlay Pro',
    geminiDecisionLabel: 'Gemini Decisions',
    systemOneLabel: 'Tương thích System One',
    customLlmLabel: 'Tùy chỉnh (tương thích OpenAI)',
    wordSenseHints: {
      inlay_cloud: 'Không cần API key. Miễn phí theo hạn mức mỗi ngày.',
      gemini_decision:
        'gemini-decision-1 nhanh, rẻ, dùng Gemini key (AI Studio) của bạn. Model này cũng chọn những câu đáng dịch.',
      system_one:
        'Bất kỳ endpoint decisions chuẩn System One với Bearer key, VD: Cloudflare clef-flash. Model này cũng chọn những câu đáng dịch.',
    },
    llmHints: {
      gemini: 'Gemini Flash với key AI Studio của bạn (có gói miễn phí).',
      deepseek: 'DeepSeek V4.1 Flash: chi phí rất thấp và xử lý tiếng Trung / tiếng Việt tự nhiên.',
      openrouter: 'Một API key dùng cho các model Gemini, Claude, GPT, DeepSeek và Qwen.',
      openai: 'GPT-4.1-mini / GPT-4o-mini hỗ trợ JSON có cấu trúc nhanh.',
      anthropic: 'Gọi trực tiếp từ trình duyệt qua Anthropic Messages API.',
      custom:
        'Tương thích Ollama, LM Studio, Groq, Together, vLLM hoặc bất kỳ endpoint /v1/chat/completions nào.',
    },
    proTitle: 'Inlay Pro',
    proBadge: 'Đang hoạt động',
    proFreeBadge: '$4.99/th · $39/năm',
    proDesc: 'Mở khóa Câu i+1 & Đoạn văn trên cloud không cần tự cấu hình API key (tối đa 5 trình duyệt).',
    proHighlights: [
      'Dịch Câu i+1 & Đoạn văn trên cloud (tối đa 1.200 câu/ngày)',
      'Không cần tự cấu hình API key — dùng tối đa 5 trình duyệt',
      'Chế độ Từ vẫn miễn phí không cần tài khoản (hoặc dùng API key riêng bất kỳ lúc nào)',
    ],
    proStep1Hint: '1. Nhập email để nhận mã đăng nhập 6 số (không cần mật khẩu).',
    proStep2Hint:
      '2. Sau khi đăng nhập, chọn gói Tháng ($4.99/th) hoặc Năm ($39/năm · Tiết kiệm 35%) — hoặc gói Pro đã mua sẽ tự kích hoạt.',
    freeCloudTitle: 'Free Cloud · Chế độ Từ',
    freeCloudDesc: 'Không cần tài khoản. Xác minh 1 chạm để mở miễn phí tối đa 100 lượt tra từ/ngày.',
    freeCloudVerifiedBadge: 'Đã xác minh',
    freeCloudUnverifiedBadge: 'Cần xác minh',
    freeCloudVerifyBtn: 'Xác minh (miễn phí)',
    freeCloudVerifyingBtn: 'Đang chờ xác minh…',
    freeCloudWaitingHint: 'Hoàn tất tích xác minh ở tab vừa mở — tab sẽ tự đóng khi xong.',
    freeCloudVerifiedToast: 'Xác minh thành công — Inlay Free Cloud đã sẵn sàng.',
    proUpgradeMonthly: 'Nâng cấp gói Tháng ($4.99/th)',
    proUpgradeAnnual: 'Gói Năm ($39/năm · Tiết kiệm 35%)',
    proEmailLabel: 'Email',
    proEmailPlaceholder: 'you@example.com',
    proSendCodeBtn: 'Gửi mã 6 số',
    proCodeSentHint: (mins) => `Đã gửi mã 6 số tới email của bạn (hết hạn sau ${mins} phút).`,
    proCodeLabel: 'Mã xác thực 6 số',
    proCodePlaceholder: '123456',
    proVerifyCodeBtn: 'Xác thực & đăng nhập',
    proManageBillingBtn: 'Quản lý thanh toán',
    proSignOutBtn: 'Đăng xuất',
    proDeleteAccountBtn: 'Xóa tài khoản',
    proConfirmDeleteTitle: 'Xóa vĩnh viễn tài khoản Inlay Cloud? Từ vựng đã lưu trên máy vẫn giữ nguyên.',
    proConfirmDeleteBtn: 'Xác nhận xóa tài khoản',
    proCancelBtn: 'Hủy',
    proQuotaSummary: (remaining, limit) => `Lượt dịch câu còn lại hôm nay: ${remaining}/${limit}`,
    proRenewsOn: (date) => `Gia hạn ngày ${date}`,
    proCancelsOn: (date) => `Đã hủy gia hạn (vẫn dùng đến ${date})`,
    proSignedInFreeHint: 'Bạn đang dùng gói Miễn phí. Chọn một gói để bật dịch Câu và Đoạn văn.',
    proSignedOutToast: 'Đã đăng xuất Inlay Pro khỏi trình duyệt này.',
    proDeletedToast: 'Đã xóa vĩnh viễn tài khoản Inlay Cloud.',
    proSignInIntro: 'Đăng nhập bằng email để chọn gói, hoặc để dùng gói bạn đã mua trên trình duyệt này.',
    proResendCodeBtn: 'Gửi mã mới',
    proRefreshBtn: 'Làm mới',
    proAfterCheckoutHint: 'Đã thanh toán xong? Pro sẽ tự bật trong khoảng một phút. Bấm Làm mới nếu chưa thấy.',
    proOfflineHint: 'Chưa kết nối được Inlay Cloud, đây là gói của bạn theo lần lưu gần nhất trên trình duyệt này.',
    proEmailRequired: 'Nhập email trước đã.',
    proEmailInvalid: 'Email này có vẻ chưa đúng. Kiểm tra lại rồi thử lần nữa.',
    proCodeRequired: 'Nhập mã 6 số trong email.',
    proWrongCode: 'Mã sai hoặc đã hết hạn. Kiểm tra lại email, hoặc gửi mã mới.',
    proDeleteNeedsCancel: 'Gói của bạn vẫn đang tự gia hạn. Hãy huỷ gói trong Quản lý thanh toán trước, rồi xoá tài khoản.',
    proSignedInToast: 'Đã đăng nhập Inlay Cloud.',
    proErrorReasons: {
      invalid_request: 'Inlay không gửi được yêu cầu này. Hãy cập nhật extension rồi thử lại.',
      unauthenticated: 'Bạn đã bị đăng xuất. Đăng nhập lại bằng email.',
      forbidden: 'Việc này cần Inlay Pro trên tài khoản này.',
      not_found: 'Tài khoản này không còn tồn tại. Đăng nhập lại bằng email.',
      conflict: 'Chưa làm được việc này lúc này. Bấm Làm mới rồi thử lại.',
      rate_limited: 'Bạn thử quá nhiều lần. Đợi vài phút rồi thử lại.',
      unavailable: 'Không kết nối được Inlay Cloud. Kiểm tra mạng rồi thử lại.',
      internal: 'Có lỗi phía Inlay. Thử lại sau giây lát; từ vựng và cài đặt của bạn vẫn an toàn.',
    },
    apiKeyLabel: (provider) => `API key ${provider}`,
    sharedKeyHint: 'Mục còn lại cũng dùng key này.',
    byokCustomKeyPlaceholder: 'Không bắt buộc với Ollama/LM Studio cục bộ',
    showApiKey: 'Hiện API key',
    hideApiKey: 'Ẩn API key',
    modelLabel: 'Mô hình (Model)',
    customBaseUrlLabel: 'Base URL tương thích OpenAI',
    customBaseUrlHint:
      'Dùng cho Ollama cục bộ (VD: http://localhost:11434/v1) hoặc cổng HTTPS riêng; quyền truy cập sẽ được hỏi khi Kiểm tra hoặc Lưu.',
    customBaseUrlRequired: 'Nhà cung cấp tùy chỉnh cần Base URL.',
    advancedSummary: 'Nâng cao',
    providerBaseUrlLabel: 'Base URL nhà cung cấp',
    systemOneUrlLabel: 'URL endpoint decisions',
    systemOneIncomplete:
      'System One cần URL endpoint https và API key. Hãy điền đủ hoặc chọn nhà cung cấp khác.',
    missingKey: (section, provider) => `Mục ${section} dùng ${provider}: hãy nhập API key.`,
    saveSettingsBtn: 'Lưu cài đặt',
    testConnectionBtn: 'Kiểm tra kết nối',
    testingBtn: 'Đang kiểm tra…',
    connectedLabel: 'Đã kết nối',
    connectionFailedLabel: 'Kết nối thất bại',
    invalidProviderConfig: 'Cấu hình nhà cung cấp AI chưa hợp lệ.',
    hostPermBaseUrlDeclined: 'Quyền truy cập Base URL đã bị từ chối.',
    endpointPermDeclined: 'Quyền truy cập endpoint đã bị từ chối.',
    bgWorkerError: 'Không thể kết nối tới service worker nền.',
    cloudTestConnectedWithQuota: (remaining, limit) =>
      `Inlay Cloud Miễn phí (chỉ WSD Từ/Cụm từ) · còn ${remaining}/${limit} lượt WSD hôm nay`,
    cloudTestConnectedWithLimit: (limit) =>
      `Đã kết nối Inlay Cloud Miễn phí (${limit} lượt WSD/ngày · chỉ WSD Từ/Cụm từ)`,
    cloudTestConnectedBasic: 'Inlay Cloud Miễn phí (chỉ WSD Từ/Cụm từ)',
    cloudTestConnectedPro: 'Đã kết nối Inlay Pro · Từ, Cụm từ, Câu & Đoạn văn',
    proNotActive:
      'Cấp Từ và Cụm từ vẫn dùng được. Câu và đoạn văn cần Inlay Pro, hoặc chọn một LLM để dịch bằng key riêng.',
    byokCheckConnected: (label, model) => `Đã kết nối ${label} (${model})`,
    byokCheckFailed: (label, model, reason) => `${label} (${model}) thất bại: ${reason}`,
    testStatusReasons: {
      unauthenticated: 'Thiếu hoặc sai API key',
      forbidden: 'Bị từ chối truy cập hoặc thiếu quyền tên miền',
      rate_limited: 'Đã chạm giới hạn lượt gọi',
      unavailable: 'Không kết nối được dịch vụ',
      invalid_request: 'Cấu hình mô hình hoặc yêu cầu không hợp lệ',
      not_found: 'Không tìm thấy mô hình hoặc endpoint',
      conflict: 'Xung đột cấu hình',
      internal: 'Lỗi không mong muốn từ nhà cung cấp',
    },
    testGenericFailedReason: 'Kiểm tra kết nối thất bại',
  },
  toast: {
    toastAriaLabel: 'Trạng thái dịch Inlay',
    dataSafeNote: 'Dữ liệu từ vựng của bạn vẫn an toàn trên máy.',
    retry: 'Thử lại',
    retrying: 'Đang thử lại…',
    openSettings: 'Mở Cài đặt',
    dismissAria: 'Đóng thông báo',
    waitHint: (seconds) => `Thử lại sau khoảng ${seconds} giây.`,
    dailyLimitDetail:
      'Đã hết lượt miễn phí hôm nay. Bạn có thể dùng API key riêng trong Cài đặt để tiếp tục ngay.',
    offlineFallbackTitle: 'Đang dùng chế độ cơ bản ngoại tuyến',
    offlineFallbackDetail:
      'Đã hết lượt AI miễn phí hôm nay — các từ cơ bản vẫn dịch bình thường trên máy. Thêm API key trong Cài đặt để bật lại AI đầy đủ.',
    verifyHumanTitle: 'Cần xác minh nhanh một lần',
    verifyHumanDetail: 'Xác minh nhanh để dùng chế độ Từ trên Inlay Cloud miễn phí (không cần tài khoản).',
    verifyHumanBtn: 'Xác minh ngay',
    upgradeProTitle: 'Cần Inlay Pro hoặc API key riêng',
    upgradeProDetail: 'Chế độ Câu i+1 & Đoạn văn cần Inlay Pro ($4.99/th) hoặc API key riêng của bạn.',
    upgradeProBtn: 'Xem Inlay Pro',
    byCode: {
      unauthenticated: {
        title: 'Cần API key hoặc đăng nhập',
        detail: 'Hãy nhập API key hoặc xác minh phiên trong Cài đặt để tiếp tục dịch trang.',
      },
      forbidden: {
        title: 'Thiếu quyền truy cập AI',
        detail: 'Nhà cung cấp AI từ chối yêu cầu hoặc thiếu quyền tên miền. Kiểm tra Cài đặt.',
      },
      rate_limited: {
        title: 'Đã chạm giới hạn lượt gọi AI',
        detail: 'Tạm thời quá nhiều yêu cầu. Đợi một lát rồi thử lại hoặc đổi nhà cung cấp trong Cài đặt.',
      },
      unavailable: {
        title: 'Không kết nối được dịch vụ AI',
        detail: 'Tạm thời không liên lạc được nhà cung cấp dịch. Kiểm tra mạng hoặc Cài đặt.',
      },
      invalid_request: {
        title: 'Cấu hình AI chưa hợp lệ',
        detail: 'Không thể xử lý yêu cầu với mô hình hoặc endpoint hiện tại.',
      },
      not_found: {
        title: 'Không tìm thấy mô hình AI',
        detail: 'Không tìm thấy mô hình hoặc endpoint đã cấu hình. Kiểm tra lại trong Cài đặt.',
      },
      conflict: {
        title: 'Tạm dừng yêu cầu dịch',
        detail: 'Xung đột cấu hình khiến việc dịch trang tạm dừng.',
      },
      internal: {
        title: 'Tạm dừng dịch trang',
        detail: 'Đã xảy ra lỗi ngoài ý muốn khi xử lý dịch trang này.',
      },
    },
  },
};

const COPY_BY_LANG: Record<NativeLang, UiCopy> = {
  en: EN_COPY,
  vi: VI_COPY,
  zh: ZH_COPY,
  ja: JA_COPY,
  ko: KO_COPY,
  es: ES_COPY,
};

/**
 * Returns crisp, idiomatic UI copy for the selected native language, falling back to English.
 */
export function getUiCopy(lang: NativeLang = 'en'): UiCopy {
  return COPY_BY_LANG[lang] ?? EN_COPY;
}
