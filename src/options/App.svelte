<script lang="ts">
  import InlayMark from '../shared/InlayMark.svelte';
  import ProFaq from './ProFaq.svelte';
  import ProSignIn from './ProSignIn.svelte';
  import { getProCopy, PRICING_PAGE_URL } from '../shared/pro-copy.js';
  import { onMount, tick } from 'svelte';
  import {
    CLOUD_SESSION_STORAGE_KEY,
    CloudSessionSchema,
  } from '../background/providers/cloud-client.js';
  import { OPEN_SOURCE_DICT_ATTRIBUTIONS } from '../shared/dict-attributions.js';
  import { InlayInvariantError, type ErrorCode } from '../shared/errors.js';
  import { getUiCopy } from '../shared/i18n.js';
  import {
    defaultLevelForTarget,
    defaultReadingModeForTarget,
    getProficiencyLevels,
    TARGET_LANGUAGE_OPTIONS,
    UI_LANGUAGE_OPTIONS,
  } from '../shared/languages.js';
  import { filterPausedHosts, findPausingEntry, normalizeHostInput } from '../shared/paused-hosts.js';
  import { FILLED_ICONS, ICON_PATHS, type IconName } from '../shared/icons.js';
  import {
    BYOK_PROVIDER_PRESETS,
    configuredKeySlots,
    deepModesNeedPro,
    DEFAULT_SETTINGS,
    defaultTranslationModel,
    defaultWordSenseModel,
    getSettings,
    saveSettings,
    SettingsSchema,
    type SettingsPatch,
    usesInlayCloud,
    wordSenseKeySlot,
  } from '../shared/settings.js';
  import type {
    DashboardStatePayload,
    DueCardEntry,
    ExtensionMessage,
    ExtensionResponse,
    ExtensionResponseDataByType,
    KeySlot,
    KnownWordEntry,
    LlmProvider,
    NativeLang,
    ProAccountInfo,
    ProficiencyLevel,
    SavedSentenceEntry,
    Settings,
    TargetLang,
    TranslationProvider,
    VocabImportFormat,
    VocabImportTarget,
    WordSenseProvider,
  } from '../shared/types.js';
  import {
    KEY_SLOTS,
    LLM_PROVIDERS,
    LlmProviderSchema,
    TranslationProviderSchema,
    WordSenseProviderSchema,
  } from '../shared/types.js';

  type TabId = 'general' | 'vocab' | 'pro';
  type SignInIntent = 'account' | 'trial' | 'monthly' | 'annual';
  type ProTrialState =
    | { kind: 'signed_out' }
    | { kind: 'available'; remaining: number; limit: number }
    | { kind: 'used_up' }
    | { kind: 'none' };
  /** What a popup Pro gate asked this page to do when it opened. */
  type ProHashAction = 'trial' | 'monthly' | 'annual';
  const PRO_HASH_ACTIONS: Record<string, ProHashAction> = {
    '#trial': 'trial',
    '#upgrade-monthly': 'monthly',
    '#upgrade-annual': 'annual',
  };
  type VocabSubTab = 'study' | 'saved' | 'known';
  type KnownSourceFilter = 'user' | 'preset';
  type DrawerMode = 'add' | 'import';
  type RowActionKind = 'known' | 'remove' | 'delete';
  type UndoState =
    | { kind: 'study_mark_known'; card: DueCardEntry }
    | { kind: 'study_remove'; card: DueCardEntry }
    | { kind: 'known_remove'; word: KnownWordEntry }
    | { kind: 'saved_delete'; entry: SavedSentenceEntry }
    // Held only in this page's memory (where the form already has every key) until undone.
    | { kind: 'key_remove'; slot: KeySlot; key: string }
    | { kind: 'host_remove'; host: string };

  type SectionId = 'wordSense' | 'translation';
  type TestProviderData = ExtensionResponseDataByType['TEST_PROVIDER'];

  /** `info`: nothing is broken, the section just has less than it could (Inlay Cloud without Pro). */
  type SectionTestStatus = 'ok' | 'failed' | 'info';

  // Resolve copy when rendering so a completed check follows display language changes.
  type ProviderMessage = () => string;

  interface SectionTestResult {
    status: SectionTestStatus;
    text: ProviderMessage;
  }

  interface SectionTestResults {
    latencyMs: number;
    wordSense: SectionTestResult;
    translation: SectionTestResult;
  }

  interface ProviderTestState {
    ok: boolean;
    latencyMs: number;
    wordSense?: SectionTestResult;
    translation?: SectionTestResult;
    /** The check could not run at all (form incomplete, permission declined, no background). */
    error?: ProviderMessage;
  }

  /** The order LLMs are listed in both provider pickers. */
  const LLM_ORDER: readonly LlmProvider[] = [
    'gemini',
    'deepseek',
    'openrouter',
    'openai',
    'anthropic',
    'custom',
  ];

  const VOCAB_PAGE_SIZE = 50;
  const SEARCH_DEBOUNCE_MS = 180;
  const SKELETON_DELAY_MS = 150;

  let activeTab = $state<TabId>('general');
  let loading = $state(true);
  let showPageSkeleton = $state(false);
  let showVocabSkeleton = $state(false);
  let settings = $state<Settings>({ ...DEFAULT_SETTINGS });
  let dashboard = $state<DashboardStatePayload | null>(null);
  let toastMessage = $state<string | null>(null);
  let errorBanner = $state<string | null>(null);

  // General tab state
  let presetStatus = $state<string | null>(null);
  let applyingPreset = $state(false);
  let applyingLevel = $state<ProficiencyLevel | null>(null);
  let newHostInput = $state('');
  let savingHosts = $state(false);
  let hostError = $state<string | null>(null);
  let clearingCache = $state(false);
  let importingBackup = $state(false);
  let backupError = $state<string | null>(null);
  let backupStatus = $state<string | null>(null);
  let pendingBackupRestore = $state<{ fileName: string; json: string } | null>(null);
  let backupFileInput = $state<HTMLInputElement | null>(null);

  // Vocabulary tab state
  let vocabSubTab = $state<VocabSubTab>('study');
  let knownSourceFilter = $state<KnownSourceFilter>('user');
  let vocabQuery = $state('');
  let vocabLoading = $state(false);
  let vocabLoadingMore = $state(false);
  let vocabError = $state<string | null>(null);
  let vocabHasMore = $state(false);
  let studyItems = $state<DueCardEntry[]>([]);
  let studyTotalCount = $state<number | null>(null);
  let savedItems = $state<SavedSentenceEntry[]>([]);
  let knownItems = $state<KnownWordEntry[]>([]);
  let knownUserCount = $state(0);
  let knownPresetCount = $state(0);
  let pendingRowActions = $state<Record<string, boolean>>({});
  let undoState = $state<UndoState | null>(null);
  let undoing = $state(false);

  // Add / Import drawer state
  let showAddDrawer = $state(false);
  let drawerMode = $state<DrawerMode>('add');
  let addTarget = $state<VocabImportTarget>('study');
  let addLemma = $state('');
  let addReading = $state('');
  let addGloss = $state('');
  let addSaving = $state(false);
  let addError = $state<string | null>(null);
  let importFormat = $state<VocabImportFormat>('csv');
  let importTarget = $state<VocabImportTarget>('study');
  let importDraft = $state('');
  let importingVocab = $state(false);
  let importError = $state<string | null>(null);
  let importSuccess = $state<string | null>(null);

  // AnkiConnect state
  let ankiSyncing = $state(false);
  let ankiStatus = $state<string | null>(null);

  // Translation source (Inlay Cloud or own API key) state
  let showKey = $state<Record<SectionId, boolean>>({ wordSense: false, translation: false });
  /** The AI source panel is folded away unless this browser already uses a key. */
  let sourceSettingsOpen = $state(false);
  /** Which card is picked. Own key shows the per-task providers; it is a form state until saved. */
  let aiMode = $state<'cloud' | 'byok'>('cloud');
  /** The own-key form as it was before Inlay Cloud was picked, so picking own key again restores it. */
  let byokFormBeforeCloud: Pick<
    Settings,
    'wordSenseProvider' | 'translationProvider' | 'wordSenseModel' | 'translationModel'
  > | null = null;
  let testingProvider = $state(false);
  let savingProvider = $state(false);
  /** Saved key slots and the ones the saved providers use; never the keys themselves. */
  let storedKeySlots = $state<KeySlot[]>([]);
  let inUseKeySlots = $state<KeySlot[]>([]);
  // What the reader actually uses: picking "own key" only edits the form until it is saved.
  let savedDeepModesNeedPro = $state(true);
  let proRefreshInFlight: Promise<ProAccountInfo | undefined> | null = null;
  let removingKeySlot = $state<KeySlot | null>(null);
  let savedKeysError = $state<string | null>(null);
  let testResult = $state<ProviderTestState | null>(null);
  /** Shown next to Save, where the user is looking, instead of in the banner at the top. */
  let providerFormError = $state<string | null>(null);

  // Inlay Pro account & Polar billing state
  const SIGNED_OUT_ACCOUNT: ProAccountInfo = { signedIn: false, tier: 'free', hasBillingPortal: false };
  let cloudSessionVerified = $state(false);
  let verifyingHuman = $state(false);
  let proAccount = $state<ProAccountInfo | null>(null);
  let proBusy = $state(false);
  let proError = $state<string | null>(null);
  /** A manual Refresh is running (the button spins; other Pro buttons stay usable). */
  let proRefreshing = $state(false);
  /** Checkout opened in another tab: Pro turns on once Polar tells Inlay Cloud, so say so and re-check on return. */
  let proAwaitingCheckout = $state(false);
  let checkoutRefreshUntil = 0;
  let proEmailInput = $state('');
  let proCodeSent = $state(false);
  let signInDialog: ReturnType<typeof ProSignIn> | undefined = $state();
  let signInIntent = $state<SignInIntent | null>(null);
  let proResendAt = $state(0);
  let proSigningIn = $state<'send' | 'verify' | null>(null);
  let proCheckoutPlan = $state<'monthly' | 'annual' | null>(null);
  let proSignInError = $state<string | null>(null);
  const proCopy = $derived(getProCopy(settings.nativeLang));
  const signInTitle = $derived(
    signInIntent === 'monthly' || signInIntent === 'annual'
      ? proCopy.signInToUpgrade
      : signInIntent === 'trial' ? proCopy.trySignIn : proCopy.signIn,
  );
  const signInPlanLabel = $derived(
    signInIntent === 'monthly' || signInIntent === 'annual' ? `Inlay Pro · ${proCopy[signInIntent]}` : null,
  );
  const proTrial = $derived.by((): ProTrialState => {
    if (!proAccount?.signedIn) return { kind: 'signed_out' };
    const limit = proAccount.trialImmerseLimit ?? 0;
    if (limit <= 0) return { kind: 'none' };
    const remaining = proAccount.trialImmerseRemaining ?? 0;
    return remaining > 0 ? { kind: 'available', remaining, limit } : { kind: 'used_up' };
  });
  /** Cloud sentences work only with Pro or a running trial; until then the option is shown locked. */
  // An account still loading (or unreadable offline) is not locked: a paying reader must never be told to upgrade.
  const cloudSentencesLocked = $derived(
    proAccount !== null && proAccount.tier !== 'paid' && proTrial.kind !== 'available',
  );
  let proCodeExpiresMins = $state(10);
  let proCodeInput = $state('');
  let proDevCodeHint = $state<string | null>(null);
  let confirmingDeleteAccount = $state(false);
  /** Set when the delete confirmation is cancelled so focus returns to the button that opened it. */
  let refocusDeleteButton = false;

  let vocabRequestSeq = 0;
  let searchDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  let pageSkeletonTimer: ReturnType<typeof setTimeout> | null = null;
  let vocabSkeletonTimer: ReturnType<typeof setTimeout> | null = null;

  const ui = $derived(getUiCopy(settings.nativeLang));
  const tabs = $derived<{ id: TabId; label: string; iconName: IconName }[]>([
    { id: 'general', label: ui.options.tabs.general, iconName: 'sliders' },
    { id: 'vocab', label: ui.options.tabs.vocab, iconName: 'bookOpen' },
    { id: 'pro', label: proCopy.account, iconName: 'sparkles' },
  ]);
  const presetsForTarget = $derived([
    { value: 'beginner' as ProficiencyLevel, label: ui.options.beginnerPresetLabel },
    ...getProficiencyLevels(settings.targetLang),
    { value: 'none' as ProficiencyLevel, label: ui.options.nonePresetLabel },
  ]);
  const isCloudMode = $derived(
    settings.wordSenseProvider === 'inlay_cloud' && settings.translationProvider === 'inlay_cloud',
  );
  const wordSenseSlot = $derived(wordSenseKeySlot(settings.wordSenseProvider));
  const wordSenseLlm = $derived(asLlm(settings.wordSenseProvider));
  const translationLlm = $derived(
    settings.translationProvider === 'inlay_cloud' ? null : settings.translationProvider,
  );
  const keyShared = $derived(wordSenseSlot !== null && wordSenseSlot === translationLlm);
  const typedHost = $derived(normalizeHostInput(newHostInput));
  const pausingEntry = $derived(typedHost ? findPausingEntry(typedHost, settings.disabledHosts) : null);
  // The entry that covers a typed subdomain is shown too, though its name does not contain the text.
  const visibleHosts = $derived.by(() => {
    const matches = filterPausedHosts(settings.disabledHosts, newHostInput);
    return pausingEntry && !matches.includes(pausingEntry) ? [pausingEntry, ...matches] : matches;
  });
  const studyTabCount = $derived(studyTotalCount ?? dashboard?.studyCount ?? dashboard?.dueCount ?? 0);
  const savedTabCount = $derived(dashboard?.savedCount ?? 0);
  const knownTabCount = $derived(dashboard?.knownCount ?? 0);
  const canSubmitAddWord = $derived(
    addTarget === 'study'
      ? addLemma.trim().length > 0 && addGloss.trim().length > 0
      : addLemma.trim().length > 0,
  );

  async function sendBg<T extends ExtensionMessage['type']>(
    message: Extract<ExtensionMessage, { type: T }>,
  ): Promise<ExtensionResponse<T>> {
    return (await chrome.runtime.sendMessage(message)) as ExtensionResponse<T>;
  }

  function openOnboardingGuide(): void {
    const url = chrome.runtime.getURL('onboarding.html');
    if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
      void chrome.tabs.create({ url });
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  function showToast(msg: string): void {
    toastMessage = msg;
    if (toastTimer !== null) {
      clearTimeout(toastTimer);
    }
    toastTimer = setTimeout(() => {
      if (toastMessage === msg) {
        toastMessage = null;
      }
    }, 4500);
  }

  function cancelPendingSearch(): void {
    if (searchDebounceTimer !== null) {
      clearTimeout(searchDebounceTimer);
      searchDebounceTimer = null;
    }
  }

  async function refreshDashboard(): Promise<void> {
    const res = await sendBg({
      type: 'GET_DASHBOARD_STATE',
      payload: { targetLang: settings.targetLang },
    });
    if (res.ok) {
      dashboard = res.data;
      studyTotalCount = res.data.studyCount;
    }
  }

  async function loadVocabList(options: {
    reset: boolean;
    subTab?: VocabSubTab;
    sourceFilter?: KnownSourceFilter;
    query?: string;
  }): Promise<void> {
    const subTab = options.subTab ?? vocabSubTab;
    const sourceFilter = options.sourceFilter ?? knownSourceFilter;
    const query = (options.query ?? vocabQuery).trim();
    const offset = options.reset
      ? 0
      : subTab === 'study'
        ? studyItems.length
        : subTab === 'saved'
          ? savedItems.length
          : knownItems.length;

    const seq = ++vocabRequestSeq;
    vocabError = null;
    if (options.reset) {
      vocabLoading = true;
      showVocabSkeleton = false;
      if (vocabSkeletonTimer !== null) {
        clearTimeout(vocabSkeletonTimer);
      }
      vocabSkeletonTimer = setTimeout(() => {
        if (vocabLoading) {
          showVocabSkeleton = true;
        }
      }, SKELETON_DELAY_MS);
    } else {
      vocabLoadingMore = true;
    }

    try {
      const res = await sendBg({
        type: 'LIST_VOCAB_ITEMS',
        payload: {
          kind: subTab,
          targetLang: settings.targetLang,
          ...(subTab === 'known' ? { sourceFilter } : {}),
          ...(query ? { query } : {}),
          limit: VOCAB_PAGE_SIZE,
          offset,
        },
      });
      if (seq !== vocabRequestSeq) {
        return;
      }
      if (!res.ok) {
        vocabError = res.error.message;
        return;
      }

      if (res.data.kind === 'study') {
        studyItems = options.reset ? res.data.items : [...studyItems, ...res.data.items];
        studyTotalCount = res.data.unfilteredTotal;
        if (dashboard) {
          dashboard = { ...dashboard, studyCount: res.data.unfilteredTotal };
        }
        vocabHasMore = res.data.hasMore;
      } else if (res.data.kind === 'saved') {
        savedItems = options.reset ? res.data.items : [...savedItems, ...res.data.items];
        vocabHasMore = res.data.hasMore;
      } else if (res.data.kind === 'known') {
        knownItems = options.reset ? res.data.items : [...knownItems, ...res.data.items];
        knownUserCount = res.data.userCount;
        knownPresetCount = res.data.presetCount;
        vocabHasMore = res.data.hasMore;
      }
    } catch {
      if (seq === vocabRequestSeq) {
        vocabError = ui.options.vocabLoadError;
      }
    } finally {
      if (seq === vocabRequestSeq) {
        if (vocabSkeletonTimer !== null) {
          clearTimeout(vocabSkeletonTimer);
          vocabSkeletonTimer = null;
        }
        showVocabSkeleton = false;
        vocabLoading = false;
        vocabLoadingMore = false;
      }
    }
  }

  async function hydrateCachedProAccount(): Promise<void> {
    if (typeof chrome === 'undefined' || !chrome.storage?.local) {
      return;
    }
    try {
      const raw = await chrome.storage.local.get(CLOUD_SESSION_STORAGE_KEY);
      const parsed = CloudSessionSchema.safeParse(raw[CLOUD_SESSION_STORAGE_KEY]);
      if (!parsed.success) {
        cloudSessionVerified = false;
        proAccount = SIGNED_OUT_ACCOUNT;
        return;
      }
      const s = parsed.data;
      cloudSessionVerified = Date.parse(s.expiresAt) > Date.now();
      if (!s.refreshToken) {
        proAccount = SIGNED_OUT_ACCOUNT;
        return;
      }
      const previous = proAccount?.email === s.email && proAccount?.tier === s.tier ? proAccount : null;
      proAccount = {
        signedIn: true,
        tier: s.tier,
        ...(s.email ? { email: s.email } : {}),
        hasBillingPortal: previous?.hasBillingPortal ?? Boolean(s.subscriptionStatus),
        ...(previous?.quota ? { quota: previous.quota } : {}),
        ...(s.trialImmerseRemaining !== undefined ? { trialImmerseRemaining: s.trialImmerseRemaining } : {}),
        ...(s.trialImmerseLimit !== undefined ? { trialImmerseLimit: s.trialImmerseLimit } : {}),
        ...(s.subscriptionStatus && s.currentPeriodEnd
          ? {
              subscription: {
                status: s.subscriptionStatus,
                currentPeriodEnd: s.currentPeriodEnd,
                cancelAtPeriodEnd: Boolean(s.cancelAtPeriodEnd),
              },
            }
          : {}),
      };
      if (s.email && !proEmailInput) {
        proEmailInput = s.email;
      }
    } catch {
      // Only a faster first paint is lost: refreshProAccount reads the live account next.
    }
  }

  onMount(() => {
    pageSkeletonTimer = setTimeout(() => {
      if (loading) {
        showPageSkeleton = true;
      }
    }, SKELETON_DELAY_MS);

    void (async () => {
      try {
        const [loadedSettings] = await Promise.all([getSettings(), hydrateCachedProAccount()]);
        settings = loadedSettings;
        noteStoredSettings(settings);
        sourceSettingsOpen = !isCloudMode;
        aiMode = isCloudMode ? 'cloud' : 'byok';
        if (typeof window !== 'undefined') {
          if (window.location.hash === '#vocab-study') {
            activeTab = 'vocab';
            vocabSubTab = 'study';
          } else if (window.location.hash === '#ai' || window.location.hash === '#ai-byok') {
            // The AI source settings live at the bottom of the General tab.
            sourceSettingsOpen = true;
          } else if (window.location.hash === '#pro' || window.location.hash in PRO_HASH_ACTIONS) {
            activeTab = 'pro';
          }
        }
      } catch {
        errorBanner = ui.options.loadError;
      } finally {
        if (pageSkeletonTimer !== null) {
          clearTimeout(pageSkeletonTimer);
          pageSkeletonTimer = null;
        }
        showPageSkeleton = false;
        loading = false;
      }

      // Refresh heavy IndexedDB counts, lazy tab lists, and Pro state after first paint.
      void refreshDashboard().catch(() => {
        // Keep page responsive even if background worker is still waking up.
      });
      if (activeTab === 'vocab') {
        void loadVocabList({ reset: true });
      } else if (activeTab === 'pro') {
        await runProHashAction(window.location.hash);
      }
      if (window.location.hash === '#ai-byok') {
        await openByokSetup();
      } else if (window.location.hash === '#ai') {
        await tick();
        document.getElementById('translation-source')?.scrollIntoView({ block: 'start' });
      }
    })();

    // Coming back from the checkout or verification tab re-reads the session automatically.
    const onVisible = (): void => {
      if (document.visibilityState === 'visible' && activeTab === 'pro') {
        void (async () => {
          await hydrateCachedProAccount();
          verifyingHuman = false;
          if (proAwaitingCheckout) checkoutRefreshUntil = Date.now() + 60_000;
          if (activeTab === 'pro' && proAccount?.signedIn && !proBusy && !proSigningIn) {
            await refreshProAccount();
          }
        })();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    const checkoutRefresh = setInterval(() => {
      if (proAwaitingCheckout && Date.now() < checkoutRefreshUntil &&
          document.visibilityState === 'visible' && activeTab === 'pro' && !proBusy && !proRefreshing) {
        void refreshProAccount();
      }
    }, 4_000);

    const onStorageChanged: Parameters<typeof chrome.storage.onChanged.addListener>[0] = (
      changes,
      areaName,
    ) => {
      if (areaName !== 'local' || !changes[CLOUD_SESSION_STORAGE_KEY]) {
        return;
      }
      void (async () => {
        const wasVerifying = verifyingHuman;
        await hydrateCachedProAccount();
        if (wasVerifying && cloudSessionVerified) {
          verifyingHuman = false;
          showToast(ui.options.freeCloudVerifiedToast);
        }
      })();
    };
    chrome.storage?.onChanged?.addListener(onStorageChanged);

    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(checkoutRefresh);
      chrome.storage?.onChanged?.removeListener(onStorageChanged);
      cancelPendingSearch();
      if (toastTimer !== null) {
        clearTimeout(toastTimer);
      }
      if (pageSkeletonTimer !== null) {
        clearTimeout(pageSkeletonTimer);
      }
      if (vocabSkeletonTimer !== null) {
        clearTimeout(vocabSkeletonTimer);
      }
    };
  });

  function switchTab(nextTab: TabId): void {
    activeTab = nextTab;
    if (nextTab === 'vocab') {
      void loadVocabList({ reset: true });
    } else if (nextTab === 'pro') {
      void refreshProAccount();
    }
  }

  /** The words for a failed Pro request, chosen by its code; never the raw message. */
  function proErrorText(
    error: { code: ErrorCode },
    overrides: Partial<Record<ErrorCode, string>> = {},
  ): string {
    return overrides[error.code] ?? ui.options.proErrorReasons[error.code];
  }

  /**
   * Reads the live account. `manual` is the Refresh button: it spins and reports failures. The
   * automatic reads keep showing what is on screen when they fail.
   */
  async function refreshProAccount(manual = false): Promise<ProAccountInfo | undefined> {
    // A second caller waits for the read in flight, so actions never run on a stale account.
    if (proRefreshInFlight) return proRefreshInFlight;
    proRefreshInFlight = readProAccount(manual);
    try {
      return await proRefreshInFlight;
    } finally {
      proRefreshInFlight = null;
    }
  }

  async function readProAccount(manual: boolean): Promise<ProAccountInfo | undefined> {
    proRefreshing = true;
    if (manual) proError = null;
    try {
      const res = await sendBg({ type: 'PRO_GET_ACCOUNT' });
      if (!res.ok) {
        if (manual) proError = proErrorText(res.error);
        return;
      }
      proAccount = res.data;
      if (res.data.tier === 'paid') {
        proAwaitingCheckout = false;
      }
      if (res.data.email && !proEmailInput) {
        proEmailInput = res.data.email;
      }
      return res.data;
    } catch {
      if (manual) proError = ui.options.bgWorkerError;
    } finally {
      proRefreshing = false;
    }
  }

  function resetProSignInForm(): void {
    proCodeSent = false;
    proCodeInput = '';
    proDevCodeHint = null;
    proResendAt = 0;
    proSignInError = null;
  }

  function closeSignIn(): void {
    signInIntent = null;
    resetProSignInForm();
  }

  function openSignIn(intent: SignInIntent): void {
    if (proBusy || proSigningIn) return;
    resetProSignInForm();
    signInIntent = intent;
    void signInDialog?.open();
  }

  /**
   * A popup gate opens this page with what the reader chose. The hash is cleared first so a reload
   * never opens a second checkout.
   */
  async function runProHashAction(hash: string): Promise<void> {
    const action = PRO_HASH_ACTIONS[hash];
    if (!action) {
      void refreshProAccount();
      return;
    }
    window.history.replaceState(null, '', '#pro');
    const account = await refreshProAccount();
    if ((account ?? proAccount)?.tier === 'paid') {
      showToast(proCopy.proActive);
      return;
    }
    // Readers with their own translation key already have every depth; the panel says so.
    if (!savedDeepModesNeedPro) return;
    if (action === 'trial') await handleTryTrial();
    else await handleProStartCheckout(action);
  }

  /** Upgrade and trial buttons in the AI source run on the Account tab, where their progress and errors show. */
  async function startProFromSource(action: 'trial' | 'annual'): Promise<void> {
    switchTab('pro');
    if (action === 'trial') await handleTryTrial();
    else await handleProStartCheckout('annual');
  }

  async function openByokSetup(): Promise<void> {
    switchTab('general');
    sourceSettingsOpen = true;
    await handleSelectAiMode('byok');
    await tick();
    const section = document.getElementById('translation-source');
    section?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    document.getElementById('word-sense-provider')?.focus({ preventScroll: true });
  }

  async function handleSelectAiMode(mode: 'cloud' | 'byok'): Promise<void> {
    providerFormError = null;
    testResult = null;
    aiMode = mode;
    if (mode === 'cloud') {
      if (isCloudMode) return;
      const { wordSenseProvider, translationProvider, wordSenseModel, translationModel } = settings;
      byokFormBeforeCloud = { wordSenseProvider, translationProvider, wordSenseModel, translationModel };
      await persistPatch(
        { wordSenseProvider: 'inlay_cloud', translationProvider: 'inlay_cloud', wordSenseModel: '', translationModel: '' },
        ui.options.aiCloudSavedToast,
      );
      return;
    }
    // A mixed or own-key setup is kept as it is; only an all-Cloud form gets one provider for both.
    if (!isCloudMode) return;
    // Only the form changes; nothing is saved until the reader presses Save.
    if (byokFormBeforeCloud) {
      settings = { ...settings, ...byokFormBeforeCloud };
      return;
    }
    const preferredLlm = storedKeySlots.find((s): s is LlmProvider => s !== 'system_one') ?? 'deepseek';
    settings = {
      ...settings,
      wordSenseProvider: preferredLlm,
      translationProvider: preferredLlm,
      wordSenseModel: '',
      translationModel: '',
    };
  }

  async function handleTryTrial(): Promise<void> {
    if (!proAccount?.signedIn) {
      openSignIn('trial');
      return;
    }
    if (proAccount.tier === 'paid') return;
    if (proTrial.kind !== 'available') {
      proError = proTrial.kind === 'used_up' ? proCopy.trialEmpty : proCopy.trialUnavailable;
      return;
    }
    proBusy = true;
    proError = null;
    try {
      settings = await saveSettings({ depth: 3, translationProvider: 'inlay_cloud' });
      noteStoredSettings(settings);
      showToast(proCopy.trialOn);
    } catch {
      proError = ui.options.validationSaveError;
    } finally {
      proBusy = false;
    }
  }

  async function handleVerifyCloudHuman(): Promise<void> {
    verifyingHuman = true;
    testResult = null;
    try {
      const res = await sendBg({ type: 'OPEN_CLOUD_TURNSTILE' });
      if (!res.ok) {
        verifyingHuman = false;
        testResult = { ok: false, latencyMs: 0, error: () => resolveTestErrorReason(res.error.code) };
      }
    } catch {
      verifyingHuman = false;
      testResult = { ok: false, latencyMs: 0, error: () => ui.options.bgWorkerError };
    }
  }

  async function openExternalPage(url: string): Promise<void> {
    if (new URL(url).protocol !== 'https:') throw new Error('Invalid billing URL');
    await chrome.tabs.create({ url });
  }

  async function handleProStartCheckout(plan: 'monthly' | 'annual'): Promise<void> {
    if (proBusy || proAccount?.tier === 'paid') return;
    if (!proAccount?.signedIn) {
      openSignIn(plan);
      return;
    }
    proBusy = true;
    proCheckoutPlan = plan;
    proError = null;
    try {
      const res = await sendBg({ type: 'PRO_START_CHECKOUT', payload: { plan } });
      if (!res.ok) {
        if (res.error.code === 'conflict') {
          const account = await refreshProAccount();
          if (account?.tier === 'paid') return;
        }
        proError = proErrorText(res.error);
        return;
      }
      await openExternalPage(res.data.checkoutUrl);
      proAwaitingCheckout = true;
      checkoutRefreshUntil = Date.now() + 60_000;
    } catch {
      proError = ui.options.bgWorkerError;
    } finally {
      proCheckoutPlan = null;
      proBusy = false;
    }
  }

  async function handleProStartMagicLogin(): Promise<void> {
    if (proSigningIn || (proCodeSent && Date.now() < proResendAt)) return;
    const email = proEmailInput.trim();
    if (!email) {
      proSignInError = ui.options.proEmailRequired;
      return;
    }
    proSigningIn = 'send';
    proSignInError = null;
    try {
      const res = await sendBg({ type: 'PRO_START_MAGIC_LOGIN', payload: { email } });
      if (!res.ok) {
        proSignInError = proErrorText(res.error, { invalid_request: ui.options.proEmailInvalid });
        return;
      }
      proEmailInput = email;
      proCodeInput = '';
      proCodeSent = true;
      proCodeExpiresMins = Math.max(1, Math.round(res.data.expiresInSeconds / 60));
      proDevCodeHint = res.data.devCode ?? null;
      proResendAt = Date.now() + 60_000;
    } catch {
      proSignInError = ui.options.bgWorkerError;
    } finally {
      proSigningIn = null;
    }
  }

  async function handleProVerifyMagicLogin(): Promise<void> {
    if (proSigningIn) return;
    const email = proEmailInput.trim();
    const code = proCodeInput.trim();
    if (!email || !/^[0-9]{6}$/.test(code)) {
      proSignInError = email ? ui.options.proCodeRequired : ui.options.proEmailRequired;
      return;
    }
    proSigningIn = 'verify';
    proSignInError = null;
    try {
      const res = await sendBg({ type: 'PRO_VERIFY_MAGIC_LOGIN', payload: { email, code } });
      if (!res.ok) {
        proSignInError = proErrorText(res.error, {
          unauthenticated: ui.options.proWrongCode,
          invalid_request: ui.options.proWrongCode,
        });
        return;
      }
      const intent = signInIntent;
      proAccount = res.data;
      signInDialog?.close();
      showToast(ui.options.proSignedInToast);
      if (res.data.tier !== 'paid' && (intent === 'monthly' || intent === 'annual')) {
        await handleProStartCheckout(intent);
      }
      await refreshProAccount();
      if (intent === 'trial') await handleTryTrial();
    } catch {
      proSignInError = ui.options.bgWorkerError;
    } finally {
      proSigningIn = null;
    }
  }

  async function handleProOpenPortal(): Promise<void> {
    proBusy = true;
    proError = null;
    try {
      const res = await sendBg({ type: 'PRO_OPEN_BILLING_PORTAL' });
      if (!res.ok) {
        proError = proErrorText(res.error);
        return;
      }
      await openExternalPage(res.data.portalUrl);
    } catch {
      proError = ui.options.bgWorkerError;
    } finally {
      proBusy = false;
    }
  }

  async function handleProLogout(): Promise<void> {
    proBusy = true;
    proError = null;
    try {
      const res = await sendBg({ type: 'PRO_LOGOUT' });
      if (!res.ok) {
        proError = proErrorText(res.error);
        return;
      }
      proAccount = SIGNED_OUT_ACCOUNT;
      resetProSignInForm();
      proAwaitingCheckout = false;
      confirmingDeleteAccount = false;
      proEmailInput = '';
      showToast(ui.options.proSignedOutToast);
    } catch {
      proError = ui.options.bgWorkerError;
    } finally {
      proBusy = false;
    }
  }

  async function handleProDeleteAccount(): Promise<void> {
    proBusy = true;
    proError = null;
    try {
      const res = await sendBg({ type: 'PRO_DELETE_ACCOUNT' });
      if (!res.ok) {
        confirmingDeleteAccount = false;
        proError = proErrorText(res.error, { conflict: ui.options.proDeleteNeedsCancel });
        return;
      }
      proAccount = SIGNED_OUT_ACCOUNT;
      resetProSignInForm();
      proAwaitingCheckout = false;
      confirmingDeleteAccount = false;
      proEmailInput = '';
      showToast(ui.options.proDeletedToast);
    } catch {
      proError = ui.options.bgWorkerError;
    } finally {
      proBusy = false;
    }
  }

  function formatIsoDateShort(iso: string): string {
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return iso;
    // Dates follow the interface language so "6/1" never reads as June 1 in a Vietnamese UI.
    return new Date(ms).toLocaleDateString(settings.nativeLang, { dateStyle: 'medium' });
  }

  function selectVocabSubTab(subTab: VocabSubTab): void {
    if (vocabSubTab === subTab) return;
    cancelPendingSearch();
    vocabSubTab = subTab;
    vocabQuery = '';
    void loadVocabList({ reset: true, subTab, query: '' });
  }

  function selectKnownFilter(filter: KnownSourceFilter): void {
    if (knownSourceFilter === filter) return;
    cancelPendingSearch();
    knownSourceFilter = filter;
    void loadVocabList({ reset: true, subTab: 'known', sourceFilter: filter });
  }

  function handleVocabSearchInput(value: string): void {
    vocabQuery = value;
    cancelPendingSearch();
    searchDebounceTimer = setTimeout(() => {
      searchDebounceTimer = null;
      void loadVocabList({ reset: true, query: value });
    }, SEARCH_DEBOUNCE_MS);
  }

  function clearVocabSearch(): void {
    cancelPendingSearch();
    vocabQuery = '';
    void loadVocabList({ reset: true, query: '' });
  }

  function formatDueBadge(dueAt: number): { label: string; isDueNow: boolean } {
    const diffMs = dueAt - Date.now();
    if (diffMs <= 0) {
      return { label: ui.options.dueNowBadge, isDueNow: true };
    }
    const mins = Math.max(1, Math.round(diffMs / 60_000));
    if (mins < 60) {
      return { label: ui.options.nextReviewMinutes(mins), isDueNow: false };
    }
    const hours = Math.round(diffMs / 3_600_000);
    if (hours < 24) {
      return { label: ui.options.nextReviewHours(hours), isDueNow: false };
    }
    const days = Math.max(1, Math.round(diffMs / 86_400_000));
    return { label: ui.options.nextReviewDays(days), isDueNow: false };
  }

  async function persistPatch(patch: Partial<Settings>, notice?: string): Promise<void> {
    errorBanner = null;
    try {
      settings = await saveSettings(patch);
      noteStoredSettings(settings);
      if (notice) showToast(notice);
    } catch {
      errorBanner = ui.options.validationSaveError;
    }
  }

  async function handleTargetLangChange(targetLang: TargetLang): Promise<void> {
    if (settings.targetLang === targetLang || applyingPreset) return;
    // Beginner and Manual mean the same thing in every language; exam levels do not carry over.
    const nextLevel =
      settings.level === 'beginner' || settings.level === 'none'
        ? settings.level
        : defaultLevelForTarget(targetLang);
    const nextReadingMode = defaultReadingModeForTarget(targetLang);
    applyingPreset = true;
    applyingLevel = nextLevel;
    presetStatus = null;
    errorBanner = null;
    try {
      const res = await sendBg({
        type: 'APPLY_LEVEL_PRESET',
        payload: { targetLang, level: nextLevel },
      });
      if (!res.ok) {
        errorBanner = res.error.message;
        return;
      }
      settings = await saveSettings({ readingMode: nextReadingMode });
      settings = { ...settings, targetLang, level: nextLevel, readingMode: nextReadingMode };
      studyTotalCount = null;
      undoState = null;
      cancelPendingSearch();
      showToast(ui.options.targetUpdatedToast);
      await Promise.all([refreshDashboard(), loadVocabList({ reset: true })]);
    } catch {
      errorBanner = ui.options.presetApplyError;
    } finally {
      applyingPreset = false;
      applyingLevel = null;
    }
  }

  async function handleSelectLevelPreset(level: ProficiencyLevel, label: string): Promise<void> {
    if (applyingPreset) return;
    applyingPreset = true;
    applyingLevel = level;
    presetStatus = null;
    errorBanner = null;
    try {
      const res = await sendBg({
        type: 'APPLY_LEVEL_PRESET',
        payload: { targetLang: settings.targetLang, level },
      });
      if (!res.ok) {
        errorBanner = res.error.message;
        return;
      }
      if (!settings.onboardingComplete) {
        await saveSettings({ onboardingComplete: true });
      }
      settings = {
        ...settings,
        level,
        onboardingComplete: true,
      };
      presetStatus = ui.options.presetAppliedLevel(label, res.data.appliedCount);
      await refreshDashboard();
      if (vocabSubTab === 'known') {
        await loadVocabList({ reset: true });
      }
    } catch {
      errorBanner = ui.options.presetApplyError;
    } finally {
      applyingPreset = false;
      applyingLevel = null;
    }
  }

  async function handleAddSingleWord(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const lemma = addLemma.trim();
    const reading = addReading.trim();
    const gloss = addGloss.trim();
    if (addSaving || !lemma) return;
    if (addTarget === 'study' && !gloss) return;

    addSaving = true;
    addError = null;
    try {
      if (addTarget === 'study') {
        const res = await sendBg({
          type: 'ADD_STUDY_WORD',
          payload: {
            targetLang: settings.targetLang,
            lemma,
            ...(reading ? { reading } : {}),
            gloss,
          },
        });
        if (!res.ok) {
          addError = res.error.message;
          return;
        }
        addLemma = '';
        addReading = '';
        addGloss = '';
        showToast(ui.options.manualStudyAdded(lemma, res.data.dueCount));
      } else {
        const res = await sendBg({
          type: 'MARK_KNOWN',
          payload: { lemma, targetLang: settings.targetLang },
        });
        if (!res.ok) {
          addError = res.error.message;
          return;
        }
        addLemma = '';
        addReading = '';
        addGloss = '';
        showToast(ui.options.manualKnownAdded(lemma, res.data.knownCount));
      }
      await Promise.all([refreshDashboard(), loadVocabList({ reset: true })]);
    } catch {
      addError = ui.options.manualWordError;
    } finally {
      addSaving = false;
    }
  }

  async function handleVocabFileUpload(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    importError = null;
    if (file.size > 10 * 1024 * 1024) {
      importError = ui.options.importSizeLimitError;
      return;
    }
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.json')) importFormat = 'zhenzhu_json';
    else if (lower.endsWith('.tsv')) importFormat = 'tsv';
    else if (lower.endsWith('.txt')) importFormat = 'anki_txt';
    else importFormat = 'csv';

    importDraft = await file.text();
  }

  async function handleImportVocab(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (importingVocab) return;
    importError = null;
    importSuccess = null;

    if (!importDraft.trim()) {
      importError = ui.options.importEmptyError;
      return;
    }

    importingVocab = true;
    try {
      const res = await sendBg({
        type: 'IMPORT_VOCAB',
        payload: {
          format: importFormat,
          content: importDraft,
          targetLang: settings.targetLang,
          importTarget,
        },
      });
      if (!res.ok) {
        importError = res.error.message;
        return;
      }
      const targetLabel =
        importTarget === 'study'
          ? ui.options.importTargetStudyShort
          : ui.options.importTargetKnownShort;
      importSuccess = ui.options.importSuccess(res.data.imported, targetLabel, res.data.skipped);
      importDraft = '';
      await Promise.all([refreshDashboard(), loadVocabList({ reset: true })]);
    } catch {
      importError = ui.options.importUnexpectedError;
    } finally {
      importingVocab = false;
    }
  }

  function rowActionId(rowKey: string, action: RowActionKind): string {
    return `${rowKey}:${action}`;
  }

  function isRowPending(rowKey: string): boolean {
    return (
      Boolean(pendingRowActions[rowActionId(rowKey, 'known')]) ||
      Boolean(pendingRowActions[rowActionId(rowKey, 'remove')]) ||
      Boolean(pendingRowActions[rowActionId(rowKey, 'delete')])
    );
  }

  function isActionPending(rowKey: string, action: RowActionKind): boolean {
    return Boolean(pendingRowActions[rowActionId(rowKey, action)]);
  }

  function setActionPending(rowKey: string, action: RowActionKind, active: boolean): void {
    const key = rowActionId(rowKey, action);
    if (active) {
      pendingRowActions = { ...pendingRowActions, [key]: true };
    } else {
      const next = { ...pendingRowActions };
      delete next[key];
      pendingRowActions = next;
    }
  }

  async function handleMarkStudyCardKnown(entry: DueCardEntry): Promise<void> {
    if (isRowPending(entry.key)) return;
    setActionPending(entry.key, 'known', true);
    errorBanner = null;
    try {
      const markRes = await sendBg({
        type: 'MARK_KNOWN',
        payload: { lemma: entry.lemma, targetLang: entry.targetLang },
      });
      if (!markRes.ok) {
        errorBanner = markRes.error.message;
        return;
      }
      if (dashboard) {
        dashboard = {
          ...dashboard,
          knownCount: markRes.data.knownCount,
          dueCount: markRes.data.dueCount,
          studyCount: markRes.data.studyCount,
        };
      }
      studyTotalCount = markRes.data.studyCount;
      toastMessage = null;
      undoState = {
        kind: 'study_mark_known',
        card: markRes.data.removedDueCard ?? entry,
      };
      await Promise.all([refreshDashboard(), loadVocabList({ reset: true })]);
    } catch {
      errorBanner = ui.options.vocabActionError;
    } finally {
      setActionPending(entry.key, 'known', false);
    }
  }

  async function handleRemoveStudyCard(entry: DueCardEntry): Promise<void> {
    if (isRowPending(entry.key)) return;
    setActionPending(entry.key, 'remove', true);
    errorBanner = null;
    try {
      const res = await sendBg({
        type: 'REMOVE_DUE_CARD',
        payload: { lemma: entry.lemma, targetLang: entry.targetLang },
      });
      if (!res.ok) {
        errorBanner = res.error.message;
        return;
      }
      toastMessage = null;
      undoState = { kind: 'study_remove', card: entry };
      await Promise.all([refreshDashboard(), loadVocabList({ reset: true })]);
    } catch {
      errorBanner = ui.options.vocabActionError;
    } finally {
      setActionPending(entry.key, 'remove', false);
    }
  }

  async function handleRemoveKnownWord(entry: KnownWordEntry): Promise<void> {
    if (isRowPending(entry.key)) return;
    setActionPending(entry.key, 'remove', true);
    errorBanner = null;
    try {
      const res = await sendBg({
        type: 'REMOVE_KNOWN_WORD',
        payload: { lemma: entry.lemma, targetLang: entry.targetLang },
      });
      if (!res.ok) {
        errorBanner = res.error.message;
        return;
      }
      toastMessage = null;
      undoState = { kind: 'known_remove', word: entry };
      await Promise.all([refreshDashboard(), loadVocabList({ reset: true })]);
    } catch {
      errorBanner = ui.options.vocabActionError;
    } finally {
      setActionPending(entry.key, 'remove', false);
    }
  }

  async function handleSoftDelete(entry: SavedSentenceEntry): Promise<void> {
    if (isRowPending(entry.id)) return;
    setActionPending(entry.id, 'delete', true);
    errorBanner = null;
    try {
      const res = await sendBg({
        type: 'SOFT_DELETE_SENTENCE',
        payload: { id: entry.id },
      });
      if (!res.ok) {
        errorBanner = res.error.message;
        return;
      }
      toastMessage = null;
      undoState = { kind: 'saved_delete', entry };
      await Promise.all([refreshDashboard(), loadVocabList({ reset: true })]);
    } catch {
      errorBanner = ui.options.softDeleteError;
    } finally {
      setActionPending(entry.id, 'delete', false);
    }
  }

  async function handleUndo(): Promise<void> {
    if (!undoState || undoing) return;
    const current = undoState;
    undoing = true;
    errorBanner = null;
    try {
      if (current.kind === 'key_remove') {
        await restoreRemovedKey(current.slot, current.key);
        return;
      }
      if (current.kind === 'host_remove') {
        await restoreRemovedHost(current.host);
        return;
      }
      if (current.kind === 'study_mark_known' || current.kind === 'study_remove') {
        const res = await sendBg({
          type: 'RESTORE_STUDY_CARD',
          payload: {
            card: current.card,
            removeManualKnown: current.kind === 'study_mark_known',
          },
        });
        if (!res.ok) {
          errorBanner = res.error.message;
          return;
        }
        if (dashboard) {
          dashboard = {
            ...dashboard,
            knownCount: res.data.knownCount,
            dueCount: res.data.dueCount,
            studyCount: res.data.studyCount,
          };
        }
        studyTotalCount = res.data.studyCount;
        undoState = null;
        showToast(ui.options.studyCardRestoredToast(current.card.lemma));
      } else if (current.kind === 'known_remove') {
        const res = await sendBg({
          type: 'MARK_KNOWN',
          payload: {
            lemma: current.word.lemma,
            targetLang: current.word.targetLang,
          },
        });
        if (!res.ok) {
          errorBanner = res.error.message;
          return;
        }
        if (dashboard) {
          dashboard = {
            ...dashboard,
            knownCount: res.data.knownCount,
            dueCount: res.data.dueCount,
            studyCount: res.data.studyCount,
          };
        }
        studyTotalCount = res.data.studyCount;
        undoState = null;
        showToast(ui.options.knownWordRestoredToast(current.word.lemma));
      } else {
        const res = await sendBg({
          type: 'RESTORE_SENTENCE',
          payload: { id: current.entry.id },
        });
        if (!res.ok) {
          errorBanner = res.error.message;
          return;
        }
        undoState = null;
        showToast(ui.options.sentenceRestoredToast);
      }
      await Promise.all([refreshDashboard(), loadVocabList({ reset: true })]);
    } catch {
      errorBanner = ui.options.restoreError;
    } finally {
      undoing = false;
    }
  }

  function noteStoredSettings(stored: Settings): void {
    savedDeepModesNeedPro = deepModesNeedPro(stored);
    storedKeySlots = configuredKeySlots(stored);
    inUseKeySlots = [wordSenseKeySlot(stored.wordSenseProvider), asLlm(stored.translationProvider)].filter(
      (slot): slot is KeySlot => slot !== null,
    );
  }

  async function handleRemoveKey(slot: KeySlot): Promise<void> {
    if (removingKeySlot) return;
    removingKeySlot = slot;
    savedKeysError = null;
    try {
      const removedKey = (await getSettings()).apiKeys[slot];
      const saved = await saveSettings({ apiKeys: { [slot]: '' } });
      noteStoredSettings(saved);
      // Only this slot: other fields may hold edits the user has not saved yet.
      settings.apiKeys[slot] = '';
      undoState = removedKey ? { kind: 'key_remove', slot, key: removedKey } : null;
    } catch {
      savedKeysError = ui.options.removeKeyError;
    } finally {
      removingKeySlot = null;
    }
  }

  /** Undo for a removed key; its own error copy, since the generic one is about sentences. */
  async function restoreRemovedKey(slot: KeySlot, key: string): Promise<void> {
    try {
      const saved = await saveSettings({ apiKeys: { [slot]: key } });
      noteStoredSettings(saved);
      settings.apiKeys[slot] = key;
      undoState = null;
      showToast(ui.options.keyRestoredToast(keySlotLabel(slot)));
    } catch {
      savedKeysError = ui.options.restoreKeyError;
    }
  }

  function llmLabel(provider: LlmProvider): string {
    return provider === 'custom' ? ui.options.customLlmLabel : BYOK_PROVIDER_PRESETS[provider].label;
  }

  /** The LLM a provider id names, or null for Inlay Cloud and the decision models. */
  function asLlm(provider: WordSenseProvider): LlmProvider | null {
    return LlmProviderSchema.safeParse(provider).data ?? null;
  }

  function wordSenseLabel(provider: WordSenseProvider): string {
    switch (provider) {
      case 'inlay_cloud':
        return ui.options.wordSenseInlayLabel;
      case 'gemini_decision':
        return ui.options.geminiDecisionLabel;
      case 'system_one':
        return ui.options.systemOneLabel;
      default:
        return llmLabel(provider);
    }
  }

  function translationLabel(provider: TranslationProvider): string {
    return provider === 'inlay_cloud' ? ui.options.translationInlayLabel : llmLabel(provider);
  }

  function wordSenseHint(provider: WordSenseProvider): string {
    const llm = asLlm(provider);
    if (llm) return ui.options.llmHints[llm];
    switch (provider) {
      case 'inlay_cloud':
      case 'gemini_decision':
      case 'system_one':
        return ui.options.wordSenseHints[provider];
      default:
        return '';
    }
  }

  function keySlotLabel(slot: KeySlot): string {
    return slot === 'system_one' ? ui.options.systemOneLabel : llmLabel(slot);
  }

  function keyPlaceholder(slot: KeySlot): string {
    if (slot === 'system_one') return '';
    if (slot === 'custom') return ui.options.byokCustomKeyPlaceholder;
    return BYOK_PROVIDER_PRESETS[slot].keyPlaceholder;
  }

  function handleSelectWordSense(value: string): void {
    const parsed = WordSenseProviderSchema.safeParse(value);
    if (!parsed.success || parsed.data === settings.wordSenseProvider) return;
    // A model typed for one provider means nothing to another; start from its default.
    settings = { ...settings, wordSenseProvider: parsed.data, wordSenseModel: '' };
    testResult = null;
    providerFormError = null;
  }

  function handleSelectTranslation(value: string): void {
    const parsed = TranslationProviderSchema.safeParse(value);
    if (!parsed.success || parsed.data === settings.translationProvider) return;
    if (parsed.data === 'inlay_cloud' && cloudSentencesLocked) return;
    settings = { ...settings, translationProvider: parsed.data, translationModel: '' };
    testResult = null;
    providerFormError = null;
  }

  /**
   * Asks for host access to every URL in one prompt (a second prompt after an await would lose the
   * click that allows it). False when the user declines or Chrome refuses an origin.
   */
  async function ensureOptionalHostPermissions(urls: readonly string[]): Promise<boolean> {
    const origins: string[] = [];
    for (const raw of urls) {
      try {
        const pattern = `${new URL(raw).origin}/*`;
        if (!origins.includes(pattern)) origins.push(pattern);
      } catch {
        // The settings schema rejects malformed URLs before this runs; nothing to request.
      }
    }
    if (origins.length === 0) {
      return true;
    }
    if (
      typeof chrome === 'undefined' ||
      !chrome.permissions?.contains ||
      !chrome.permissions?.request
    ) {
      return true;
    }
    const request = { origins };
    try {
      if (await chrome.permissions.contains(request)) {
        return true;
      }
      return await chrome.permissions.request(request);
    } catch {
      // Chrome throws for an origin outside optional_host_permissions. Saving anyway would leave
      // every call to it failing as "network unavailable", so report it as not granted.
      return false;
    }
  }

  /** The form's provider values, trimmed, as they would be saved. */
  function buildProviderCandidate(): Settings {
    const apiKeys = { ...settings.apiKeys };
    for (const slot of KEY_SLOTS) {
      apiKeys[slot] = apiKeys[slot].trim();
    }
    const llmBaseUrls = { ...settings.llmBaseUrls };
    for (const provider of LLM_PROVIDERS) {
      llmBaseUrls[provider] = llmBaseUrls[provider].trim();
    }
    return {
      ...settings,
      wordSenseModel: settings.wordSenseModel.trim(),
      translationModel: settings.translationModel.trim(),
      apiKeys,
      llmBaseUrls,
      systemOneUrl: settings.systemOneUrl.trim(),
    };
  }

  /** https anywhere, or http on this machine (a local model server). */
  function isAllowedEndpoint(raw: string): boolean {
    try {
      const url = new URL(raw);
      const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
      return url.protocol === 'https:' || (url.protocol === 'http:' && loopback);
    } catch {
      return false;
    }
  }

  /** What a section still needs before it can make a call, or null when it is ready. */
  function sectionProblem(candidate: Settings, section: SectionId): ProviderMessage | null {
    const provider: WordSenseProvider =
      section === 'wordSense' ? candidate.wordSenseProvider : candidate.translationProvider;
    const sectionTitle = () => section === 'wordSense' ? ui.options.wordSenseTitle : ui.options.translationTitle;
    switch (provider) {
      case 'inlay_cloud':
        return null;
      case 'system_one':
        return candidate.apiKeys.system_one && isAllowedEndpoint(candidate.systemOneUrl)
          ? null
          : () => ui.options.systemOneIncomplete;
      case 'gemini_decision':
        return candidate.apiKeys.gemini
          ? null
          : () => ui.options.missingKey(sectionTitle(), ui.options.geminiDecisionLabel);
      case 'custom':
        // A local model server often needs no key, so the base URL is what makes it usable.
        return candidate.llmBaseUrls.custom ? null : () => ui.options.customBaseUrlRequired;
      default:
        return candidate.apiKeys[provider] ? null : () => ui.options.missingKey(sectionTitle(), llmLabel(provider));
    }
  }

  function validateProviderCandidate(candidate: Settings): ProviderMessage | null {
    if (!SettingsSchema.safeParse(candidate).success) {
      return () => ui.options.invalidProviderConfig;
    }
    return sectionProblem(candidate, 'wordSense') ?? sectionProblem(candidate, 'translation');
  }

  /** Endpoints the candidate calls that are not preset hosts, so need optional host access. */
  function candidateCustomEndpoints(candidate: Settings): string[] {
    const urls: string[] = [];
    if (candidate.wordSenseProvider === 'system_one') {
      urls.push(candidate.systemOneUrl);
    }
    const llms = [asLlm(candidate.wordSenseProvider), asLlm(candidate.translationProvider)];
    for (const llm of new Set(llms)) {
      if (llm && candidate.llmBaseUrls[llm]) {
        urls.push(candidate.llmBaseUrls[llm]);
      }
    }
    return urls;
  }

  /**
   * Only the key and base-URL slots the form shows, so a key saved elsewhere (popup quick setup)
   * since this page loaded is never overwritten with this page's stale copy.
   */
  function shownProviderSlots(candidate: Settings): SettingsPatch {
    const llms = [asLlm(candidate.wordSenseProvider), asLlm(candidate.translationProvider)].filter(
      (llm): llm is LlmProvider => llm !== null,
    );
    const keySlots: KeySlot[] = [wordSenseKeySlot(candidate.wordSenseProvider), ...llms].filter(
      (slot): slot is KeySlot => slot !== null,
    );
    return {
      apiKeys: Object.fromEntries(keySlots.map((slot) => [slot, candidate.apiKeys[slot]])),
      llmBaseUrls: Object.fromEntries(llms.map((llm) => [llm, candidate.llmBaseUrls[llm]])),
      ...(candidate.wordSenseProvider === 'system_one' ? { systemOneUrl: candidate.systemOneUrl } : {}),
    };
  }

  async function handleSaveProviderSettings(): Promise<void> {
    if (savingProvider) return;
    providerFormError = null;
    testResult = null;
    const candidate = buildProviderCandidate();
    const problem = validateProviderCandidate(candidate);
    if (problem) {
      providerFormError = problem();
      return;
    }
    savingProvider = true;
    try {
      if (!(await ensureOptionalHostPermissions(candidateCustomEndpoints(candidate)))) {
        providerFormError = ui.options.hostPermBaseUrlDeclined;
        return;
      }
      settings = await saveSettings({
        wordSenseProvider: candidate.wordSenseProvider,
        wordSenseModel: candidate.wordSenseModel,
        translationProvider: candidate.translationProvider,
        translationModel: candidate.translationModel,
        ...shownProviderSlots(candidate),
      });
      noteStoredSettings(settings);
      showToast(ui.options.providerSavedToast);
    } catch {
      // The form keeps what the user typed, so they can fix it and save again.
      providerFormError = ui.options.providerSaveFailed;
    } finally {
      savingProvider = false;
    }
  }

  function resolveTestErrorReason(statusCode: string | undefined): string {
    if (statusCode && statusCode in ui.options.testStatusReasons) {
      return ui.options.testStatusReasons[statusCode as ErrorCode];
    }
    return ui.options.testGenericFailedReason;
  }

  function formatCloudDetail(data: TestProviderData): string {
    if (data.ok && data.capabilities.immerse) {
      return ui.options.cloudTestConnectedPro;
    }
    if (data.quotaRemaining !== undefined && data.quotaLimit !== undefined) {
      return ui.options.cloudTestConnectedWithQuota(data.quotaRemaining, data.quotaLimit);
    }
    if (data.quotaLimit !== undefined) {
      return ui.options.cloudTestConnectedWithLimit(data.quotaLimit);
    }
    return data.ok ? ui.options.cloudTestConnectedBasic : ui.options.testGenericFailedReason;
  }

  function pillIcon(status: SectionTestStatus): IconName {
    switch (status) {
      case 'ok':
        return 'check';
      case 'info':
        return 'cloud';
      case 'failed':
        return 'x';
      default: {
        const unknownStatus: never = status;
        throw new InlayInvariantError(`Unhandled test status ${String(unknownStatus)}`);
      }
    }
  }

  function failedSections(text: ProviderMessage): SectionTestResults {
    return {
      latencyMs: 0,
      wordSense: { status: 'failed', text },
      translation: { status: 'failed', text },
    };
  }

  /** Checks Inlay Cloud; the word-sense row needs the free tier, the translation row needs Pro. */
  async function testInlayCloudSections(): Promise<SectionTestResults> {
    const res = await sendBg({ type: 'TEST_PROVIDER', payload: { mode: 'managed_free' } });
    if (!res.ok) {
      return failedSections(() => resolveTestErrorReason(res.error.code));
    }
    const pro = res.data.ok && res.data.capabilities.immerse;
    return {
      latencyMs: res.data.latencyMs,
      wordSense: { status: res.data.ok ? 'ok' : 'failed', text: () => formatCloudDetail(res.data) },
      translation: pro
        ? { status: 'ok', text: () => ui.options.cloudTestConnectedPro }
        : { status: res.data.ok ? 'info' : 'failed', text: () => ui.options.proNotActive },
    };
  }

  function ownKeyCheckText(
    check: { ok: boolean; statusCode?: string } | undefined,
    label: ProviderMessage,
    model: string,
  ): SectionTestResult {
    if (!check) {
      return { status: 'failed', text: () => ui.options.testGenericFailedReason };
    }
    return {
      status: check.ok ? 'ok' : 'failed',
      text: () => check.ok
        ? ui.options.byokCheckConnected(label(), model)
        : ui.options.byokCheckFailed(label(), model, resolveTestErrorReason(check.statusCode)),
    };
  }

  /** Checks the sections that use the user's keys, with the unsaved form values. */
  async function testOwnKeySections(candidate: Settings): Promise<SectionTestResults> {
    const { wordSenseProvider, wordSenseModel, translationProvider, translationModel } = candidate;
    const res = await sendBg({
      type: 'TEST_PROVIDER',
      payload: {
        mode: 'byok',
        wordSenseProvider,
        wordSenseModel,
        translationProvider,
        translationModel,
        apiKeys: candidate.apiKeys,
        llmBaseUrls: candidate.llmBaseUrls,
        systemOneUrl: candidate.systemOneUrl,
      },
    });
    if (!res.ok) {
      return failedSections(() => resolveTestErrorReason(res.error.code));
    }
    return {
      latencyMs: res.data.latencyMs,
      wordSense: ownKeyCheckText(
        res.data.checks?.wordSense,
        () => wordSenseLabel(wordSenseProvider),
        wordSenseModel || defaultWordSenseModel(wordSenseProvider),
      ),
      translation: ownKeyCheckText(
        res.data.checks?.translation,
        () => translationLabel(translationProvider),
        translationModel || defaultTranslationModel(translationProvider),
      ),
    };
  }

  async function handleTestProviders(): Promise<void> {
    testingProvider = true;
    testResult = null;
    providerFormError = null;
    try {
      const candidate = buildProviderCandidate();
      const problem = validateProviderCandidate(candidate);
      if (problem) {
        testResult = { ok: false, latencyMs: 0, error: problem };
        return;
      }
      if (!(await ensureOptionalHostPermissions(candidateCustomEndpoints(candidate)))) {
        testResult = { ok: false, latencyMs: 0, error: () => ui.options.endpointPermDeclined };
        return;
      }
      const wordOnCloud = candidate.wordSenseProvider === 'inlay_cloud';
      const translationOnCloud = candidate.translationProvider === 'inlay_cloud';
      const [own, cloud] = await Promise.all([
        wordOnCloud && translationOnCloud ? null : testOwnKeySections(candidate),
        usesInlayCloud(candidate) ? testInlayCloudSections() : null,
      ]);
      const wordSense = wordOnCloud ? cloud?.wordSense : own?.wordSense;
      const translation = translationOnCloud ? cloud?.translation : own?.translation;
      if (!wordSense || !translation) {
        throw new InlayInvariantError('Provider test finished without a result for a section');
      }
      testResult = {
        ok: wordSense.status !== 'failed' && translation.status !== 'failed',
        latencyMs: Math.max(own?.latencyMs ?? 0, cloud?.latencyMs ?? 0),
        wordSense,
        translation,
      };
    } catch (err) {
      if (err instanceof InlayInvariantError) throw err;
      testResult = { ok: false, latencyMs: 0, error: () => ui.options.bgWorkerError };
    } finally {
      testingProvider = false;
    }
  }

  async function handleToggleAnkiConnect(): Promise<void> {
    ankiStatus = null;
    if (!settings.ankiConnectEnabled) {
      try {
        const granted = await chrome.permissions.request({
          origins: ['http://127.0.0.1/*'],
        });
        if (!granted) {
          ankiStatus = ui.options.ankiPermDeclined;
          return;
        }
      } catch {
        ankiStatus = ui.options.ankiPermError;
        return;
      }
      await persistPatch({ ankiConnectEnabled: true }, ui.options.ankiEnabledToast);
    } else {
      await persistPatch({ ankiConnectEnabled: false }, ui.options.ankiDisabledToast);
    }
  }

  async function handleSyncAnkiNow(): Promise<void> {
    ankiSyncing = true;
    ankiStatus = null;
    try {
      await saveSettings({
        ankiDeckName: settings.ankiDeckName.trim() || 'Inlay',
        ankiNoteType: settings.ankiNoteType.trim() || 'Basic',
      });
      const res = await sendBg({
        type: 'SYNC_ANKI',
        payload: { direction: 'both' },
      });
      if (!res.ok) {
        ankiStatus = res.error.message;
        return;
      }
      ankiStatus = ui.options.ankiSyncedStatus(
        res.data.pulledKnown,
        res.data.pulledDue,
        res.data.pushedNotes,
      );
      await Promise.all([refreshDashboard(), loadVocabList({ reset: true })]);
    } catch {
      ankiStatus = ui.options.ankiUnreachableStatus;
    } finally {
      ankiSyncing = false;
    }
  }

  /** Saves the paused list; failures show next to the list, which stays as it was. */
  async function saveDisabledHosts(next: string[]): Promise<boolean> {
    savingHosts = true;
    hostError = null;
    try {
      const saved = await saveSettings({ disabledHosts: next });
      settings.disabledHosts = saved.disabledHosts;
      return true;
    } catch {
      hostError = ui.options.hostSaveError;
      return false;
    } finally {
      savingHosts = false;
    }
  }

  async function handleAddDisabledHost(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (savingHosts) return;
    hostError = null;
    const host = normalizeHostInput(newHostInput);
    if (!host) {
      hostError = ui.options.invalidDomainError;
      return;
    }
    if (findPausingEntry(host, settings.disabledHosts)) {
      hostError = ui.options.domainAlreadyPausedError;
      return;
    }
    if (await saveDisabledHosts([...settings.disabledHosts, host])) {
      newHostInput = '';
      showToast(ui.options.domainAddedToast(host));
    }
  }

  async function handleRemoveDisabledHost(host: string): Promise<void> {
    if (savingHosts) return;
    if (await saveDisabledHosts(settings.disabledHosts.filter((h) => h !== host))) {
      undoState = { kind: 'host_remove', host };
    }
  }

  async function restoreRemovedHost(host: string): Promise<void> {
    const next = settings.disabledHosts.includes(host) ? settings.disabledHosts : [...settings.disabledHosts, host];
    if (await saveDisabledHosts(next)) {
      undoState = null;
    }
  }

  async function handleClearL1Cache(): Promise<void> {
    clearingCache = true;
    errorBanner = null;
    try {
      const res = await sendBg({ type: 'CLEAR_L1_CACHE' });
      if (!res.ok) {
        errorBanner = res.error.message;
        return;
      }
      showToast(ui.options.cacheClearedToast);
      await refreshDashboard();
    } catch {
      errorBanner = ui.options.cacheClearError;
    } finally {
      clearingCache = false;
    }
  }

  async function handleExportBackup(): Promise<void> {
    backupError = null;
    backupStatus = null;
    try {
      const res = await sendBg({ type: 'EXPORT_BACKUP' });
      if (!res.ok) {
        backupError = res.error.message;
        return;
      }
      const blob = new Blob([res.data.json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const dateStamp = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `inlay-backup-${dateStamp}.json`;
      a.click();
      URL.revokeObjectURL(url);
      backupStatus = ui.options.backupExportedStatus;
    } catch {
      backupError = ui.options.backupExportError;
    }
  }

  function triggerBackupFilePicker(): void {
    backupFileInput?.click();
  }

  async function handleRestoreBackupFile(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || importingBackup) return;

    backupError = null;
    backupStatus = null;
    pendingBackupRestore = null;
    if (file.size > 25 * 1024 * 1024) {
      backupError = ui.options.backupSizeLimitError;
      return;
    }

    try {
      const text = await file.text();
      if (!text.trim()) {
        backupError = ui.options.backupEmptyError;
        return;
      }
      pendingBackupRestore = { fileName: file.name, json: text };
    } catch {
      backupError = ui.options.backupReadError;
    }
  }

  function cancelPendingBackupRestore(): void {
    if (importingBackup) return;
    pendingBackupRestore = null;
  }

  async function handleConfirmBackupRestore(): Promise<void> {
    if (!pendingBackupRestore || importingBackup) return;
    const { json } = pendingBackupRestore;
    backupError = null;
    backupStatus = null;
    importingBackup = true;
    try {
      const res = await sendBg({
        type: 'IMPORT_BACKUP',
        payload: { json },
      });
      if (!res.ok) {
        backupError = res.error.message;
        return;
      }
      pendingBackupRestore = null;
      backupStatus = ui.options.backupRestoredStatus(
        res.data.knownCount,
        res.data.dueCount,
        res.data.savedCount,
      );
      settings = await getSettings();
      noteStoredSettings(settings);
      await Promise.all([refreshDashboard(), loadVocabList({ reset: true })]);
    } catch {
      backupError = ui.options.backupImportError;
    } finally {
      importingBackup = false;
    }
  }
</script>

{#snippet icon(name: IconName, size = 15, extraClass = '')}
  <svg
    class={extraClass}
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill={FILLED_ICONS.has(name) ? 'currentColor' : 'none'}
    stroke="currentColor"
    stroke-width="1.75"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    {#each ICON_PATHS[name] as d (d)}
      <path {d} />
    {/each}
  </svg>
{/snippet}

{#snippet keyField(section: SectionId, slot: KeySlot)}
  <div class="field">
    <label for={`${section}-key`}>{ui.options.apiKeyLabel(keySlotLabel(slot))}</label>
    <div class="inline-action">
      <input
        id={`${section}-key`}
        type={showKey[section] ? 'text' : 'password'}
        autocomplete="off"
        spellcheck="false"
        placeholder={keyPlaceholder(slot)}
        bind:value={settings.apiKeys[slot]}
      />
      <button
        type="button"
        class="btn btn-icon-only"
        aria-label={showKey[section] ? ui.options.hideApiKey : ui.options.showApiKey}
        title={showKey[section] ? ui.options.hideApiKey : ui.options.showApiKey}
        onclick={() => (showKey[section] = !showKey[section])}
      >
        {@render icon(showKey[section] ? 'eyeOff' : 'eye', 15)}
      </button>
    </div>
    {#if keyShared}
      <span class="hint">{ui.options.sharedKeyHint}</span>
    {/if}
  </div>
{/snippet}

{#snippet baseUrlField(section: SectionId, llm: LlmProvider)}
  {#if llm === 'custom'}
    <div class="field">
      <label for={`${section}-base-url`}>{ui.options.customBaseUrlLabel}</label>
      <input
        id={`${section}-base-url`}
        type="url"
        required
        placeholder={BYOK_PROVIDER_PRESETS.custom.defaultBaseUrl}
        bind:value={settings.llmBaseUrls.custom}
      />
      <span class="hint">{ui.options.customBaseUrlHint}</span>
    </div>
  {:else if llm !== 'gemini'}
    <details class="advanced-box">
      <summary>{ui.options.advancedSummary}</summary>
      <div class="field" style="margin-top: 10px;">
        <label for={`${section}-base-url`}>{ui.options.providerBaseUrlLabel}</label>
        <input
          id={`${section}-base-url`}
          type="url"
          placeholder={BYOK_PROVIDER_PRESETS[llm].defaultBaseUrl}
          bind:value={settings.llmBaseUrls[llm]}
        />
      </div>
    </details>
  {/if}
{/snippet}

<!-- Free Cloud without an account needs a one-tap human check before Word mode lookups work. -->
{#snippet freeCloudVerify()}
  {#if cloudSessionVerified}
    <p class="hint inline-row free-verified">{@render icon('checkCircle', 13)}<span>{ui.options.freeCloudVerifiedBadge}</span></p>
  {:else}
    <button
      type="button"
      class="btn btn-sm free-verify-btn"
      disabled={verifyingHuman}
      onclick={() => void handleVerifyCloudHuman()}
    >
      {@render icon('checkCircle', 13)}
      <span>{verifyingHuman ? ui.options.freeCloudVerifyingBtn : ui.options.freeCloudVerifyBtn}</span>
    </button>
    {#if verifyingHuman}
      <p class="hint" role="status">{ui.options.freeCloudWaitingHint}</p>
    {/if}
  {/if}
{/snippet}

<!-- Sentence and Paragraph on Inlay Cloud need Pro: offered once, in the popup gate's words. -->
{#snippet proSourceNudge()}
  <div class="pro-source-nudge">
    <div class="pro-source-text">
      <span class="pro-source-eyebrow"><span class="pearl" aria-hidden="true"></span>Inlay Pro</span>
      <strong>{proCopy.gateHeadline}</strong>
      <span class="hint">
        {proTrial.kind === 'available' ? proCopy.trialLeft(proTrial.remaining, proTrial.limit) : proCopy.gateBody}
      </span>
    </div>
    {#if proTrial.kind === 'signed_out' || proTrial.kind === 'available'}
      <button type="button" class="btn btn-primary btn-sm" disabled={proBusy} onclick={() => void startProFromSource('trial')}>
        {proTrial.kind === 'available' ? proCopy.trySentence : proCopy.tryFree}
      </button>
    {:else}
      <button type="button" class="btn btn-primary btn-sm" disabled={proBusy} onclick={() => void startProFromSource('annual')}>
        {proCopy.upgradeAnnual}
      </button>
    {/if}
  </div>
{/snippet}

<!-- Translation source: Inlay Cloud by default, the user's own API key for those who want it. -->
{#snippet translationSource()}
  <details class="panel source-panel" id="translation-source" bind:open={sourceSettingsOpen}>
    <summary class="source-summary">
      <span class="source-summary-text">
        <span class="panel-title">{proCopy.sourceTitle}</span>
        <span class="muted">{proCopy.sourceDesc}</span>
      </span>
      {@render icon('chevronDown', 16, 'source-chevron')}
    </summary>
    <div class="source-body">
      <div class="ai-mode-grid" role="radiogroup" aria-label={ui.options.aiModeAria}>
        <button
          type="button"
          role="radio"
          aria-checked={aiMode === 'cloud'}
          class="ai-mode-card"
          class:ai-mode-card-active={aiMode === 'cloud'}
          onclick={() => void handleSelectAiMode('cloud')}
        >
          <span class="ai-mode-head">{@render icon('cloud', 16)}<strong>{ui.options.aiModeCloudTitle}</strong></span>
          <span class="hint">{ui.options.aiModeCloudDesc}</span>
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={aiMode === 'byok'}
          class="ai-mode-card"
          class:ai-mode-card-active={aiMode === 'byok'}
          onclick={() => void handleSelectAiMode('byok')}
        >
          <span class="ai-mode-head">{@render icon('key', 16)}<strong>{ui.options.aiModeByokTitle}</strong></span>
          <span class="hint">{ui.options.aiModeByokDesc}</span>
        </button>
      </div>

        {#if aiMode === 'cloud'}
          {#if proAccount?.tier === 'paid'}
            <p class="hint inline-row pro-source-active">{@render icon('checkCircle', 13)}<span>{proCopy.proActive}</span></p>
          {:else}
            {@render proSourceNudge()}
          {/if}
          <div class="row-actions">
            <button
              type="button"
              class="btn"
              disabled={testingProvider}
              onclick={() => void handleTestProviders()}
            >
              {@render icon('refresh', 14, testingProvider ? 'spin' : '')}
              <span>{testingProvider ? ui.options.testingBtn : ui.options.testConnectionBtn}</span>
            </button>
            {#if !proAccount?.signedIn}
              {@render freeCloudVerify()}
            {/if}
          </div>
        {:else}
          <div class="stack">
            <div class="provider-stack">
              <section class="provider-card" aria-labelledby="word-sense-title">
                <div>
                  <h3 id="word-sense-title" class="provider-title">{ui.options.wordSenseTitle}</h3>
                  <p class="muted">{ui.options.wordSenseDesc}</p>
                </div>

                <div class="field">
                  <label for="word-sense-provider">{ui.options.providerSelectLabel}</label>
                  <select
                    id="word-sense-provider"
                    value={settings.wordSenseProvider}
                    onchange={(e) => handleSelectWordSense(e.currentTarget.value)}
                  >
                    <optgroup label={ui.options.providerGroupInlay}>
                      <option value="inlay_cloud">{ui.options.wordSenseInlayLabel}</option>
                    </optgroup>
                    <optgroup label={ui.options.providerGroupDecision}>
                      <option value="gemini_decision">{ui.options.geminiDecisionLabel}</option>
                      <option value="system_one">{ui.options.systemOneLabel}</option>
                    </optgroup>
                    <optgroup label={ui.options.providerGroupLlm}>
                      {#each LLM_ORDER as provider (provider)}
                        <option value={provider}>{llmLabel(provider)}</option>
                      {/each}
                    </optgroup>
                  </select>
                  <p class="hint">{wordSenseHint(settings.wordSenseProvider)}</p>
                </div>

                {#if settings.wordSenseProvider !== 'inlay_cloud'}
                  {#if settings.wordSenseProvider === 'system_one'}
                    <div class="field">
                      <label for="system-one-url">{ui.options.systemOneUrlLabel}</label>
                      <input
                        id="system-one-url"
                        type="url"
                        required
                        placeholder="https://api.cloudflare.com/client/v4/accounts/…/ai/run/@cf/cloudflare/clef-flash"
                        bind:value={settings.systemOneUrl}
                      />
                    </div>
                  {/if}
                  <div class="form-grid">
                    {#if wordSenseSlot}
                      {@render keyField('wordSense', wordSenseSlot)}
                    {/if}
                    <div class="field">
                      <label for="word-sense-model">{ui.options.modelLabel}</label>
                      <input
                        id="word-sense-model"
                        type="text"
                        placeholder={defaultWordSenseModel(settings.wordSenseProvider)}
                        bind:value={settings.wordSenseModel}
                      />
                    </div>
                  </div>
                  {#if wordSenseLlm}
                    {@render baseUrlField('wordSense', wordSenseLlm)}
                  {/if}
                {/if}
              </section>

              <section class="provider-card" aria-labelledby="translation-title">
                <div>
                  <h3 id="translation-title" class="provider-title">{ui.options.translationTitle}</h3>
                  <p class="muted">{ui.options.translationDesc}</p>
                </div>

                <div class="field">
                  <label for="translation-provider">{ui.options.providerSelectLabel}</label>
                  <select
                    id="translation-provider"
                    value={settings.translationProvider}
                    onchange={(e) => handleSelectTranslation(e.currentTarget.value)}
                  >
                    <optgroup label={ui.options.providerGroupInlay}>
                      <option value="inlay_cloud" disabled={cloudSentencesLocked}>
                        {cloudSentencesLocked ? proCopy.optionNeedsPro : ui.options.translationInlayLabel}
                      </option>
                    </optgroup>
                    <optgroup label={ui.options.providerGroupLlm}>
                      {#each LLM_ORDER as provider (provider)}
                        <option value={provider}>{llmLabel(provider)}</option>
                      {/each}
                    </optgroup>
                  </select>
                  {#if translationLlm}
                    <p class="hint">{ui.options.llmHints[translationLlm]}</p>
                  {/if}
                </div>

                {#if translationLlm}
                  <div class="form-grid">
                    {#if !keyShared}
                      {@render keyField('translation', translationLlm)}
                    {/if}
                    <div class="field">
                      <label for="translation-model">{ui.options.modelLabel}</label>
                      <input
                        id="translation-model"
                        type="text"
                        placeholder={defaultTranslationModel(translationLlm)}
                        bind:value={settings.translationModel}
                      />
                    </div>
                  </div>
                  {@render baseUrlField('translation', translationLlm)}
                {:else if proAccount?.tier !== 'paid'}
                  {@render proSourceNudge()}
                {/if}
              </section>
            </div>

            {#if providerFormError}
              <div class="banner banner-error" role="alert">
                <span class="inline-row">
                  {@render icon('alert', 15)}
                  <span>{providerFormError}</span>
                </span>
              </div>
            {/if}

            <div class="row-actions">
              <button
                type="button"
                class="btn btn-primary"
                disabled={savingProvider}
                onclick={() => void handleSaveProviderSettings()}
              >
                {@render icon('check', 14)}
                <span>{ui.options.saveSettingsBtn}</span>
              </button>
              <button
                type="button"
                class="btn"
                disabled={testingProvider}
                onclick={() => void handleTestProviders()}
              >
                {@render icon('refresh', 14, testingProvider ? 'spin' : '')}
                <span>{testingProvider ? ui.options.testingBtn : ui.options.testConnectionBtn}</span>
              </button>
              {#if settings.wordSenseProvider === 'inlay_cloud' && !proAccount?.signedIn}
                {@render freeCloudVerify()}
              {/if}
            </div>
          </div>
        {/if}

        {#if testResult}
          <div
            class="banner"
            class:banner-ok={testResult.ok}
            class:banner-error={!testResult.ok}
            role="status"
          >
            <div class="test-result-body">
              <div class="inline-row">
                {@render icon(testResult.ok ? 'checkCircle' : 'alert', 16)}
                <strong>
                  {testResult.ok ? ui.options.connectedLabel : ui.options.connectionFailedLabel}
                </strong>
                {#if !testResult.error}
                  <span>· {testResult.latencyMs} ms</span>
                {/if}
              </div>
              {#if testResult.error}
                <div class="test-detail">{testResult.error()}</div>
              {:else}
                <div class="check-breakdown">
                  {#if testResult.wordSense}
                    <span
                      class="check-pill"
                      class:check-pill-ok={testResult.wordSense.status === 'ok'}
                      class:check-pill-info={testResult.wordSense.status === 'info'}
                    >
                      {@render icon(pillIcon(testResult.wordSense.status), 12)}
                      <span>{ui.options.wordSenseTitle}: {testResult.wordSense.text()}</span>
                    </span>
                  {/if}
                  {#if testResult.translation}
                    <span
                      class="check-pill"
                      class:check-pill-ok={testResult.translation.status === 'ok'}
                      class:check-pill-info={testResult.translation.status === 'info'}
                    >
                      {@render icon(pillIcon(testResult.translation.status), 12)}
                      <span>{ui.options.translationTitle}: {testResult.translation.text()}</span>
                    </span>
                  {/if}
                </div>
              {/if}
            </div>
          </div>
        {/if}

      {#if storedKeySlots.length > 0 || undoState?.kind === 'key_remove'}
        <section class="saved-keys-block" aria-labelledby="saved-keys-title">
          <div>
            <h3 id="saved-keys-title" class="provider-title">{ui.options.savedKeysTitle}</h3>
            <p class="muted">{ui.options.savedKeysDesc}</p>
          </div>
          {#if storedKeySlots.length > 0}
            <ul class="saved-keys">
              {#each storedKeySlots as slot (slot)}
                <li class="saved-key-row">
                  <span class="inline-row">
                    {@render icon('key', 14)}
                    <span>{keySlotLabel(slot)}</span>
                    {#if inUseKeySlots.includes(slot)}
                      <span class="badge-chip">{ui.options.keyInUseBadge}</span>
                    {/if}
                  </span>
                  <button
                    type="button"
                    class="btn btn-sm btn-danger-outline"
                    aria-label={ui.options.removeKeyAria(keySlotLabel(slot))}
                    disabled={removingKeySlot !== null}
                    onclick={() => void handleRemoveKey(slot)}
                  >
                    {@render icon('trash', 13)}
                    <span>{removingKeySlot === slot ? ui.options.removingKeyBtn : ui.options.removeKeyBtn}</span>
                  </button>
                </li>
              {/each}
            </ul>
          {/if}
          {#if undoState?.kind === 'key_remove'}
            <div class="toast toast-undo" role="status">
              <span>{ui.options.removedKeyToast(keySlotLabel(undoState.slot))}</span>
              <button type="button" class="btn btn-sm" disabled={undoing} onclick={() => void handleUndo()}>
                {@render icon('undo', 13)}
                <span>{undoing ? ui.options.undoingBtn : ui.options.undo}</span>
              </button>
            </div>
          {/if}
          {#if savedKeysError}
            <div class="banner banner-error" role="alert">
              <span class="inline-row">
                {@render icon('alert', 15)}
                <span>{savedKeysError}</span>
              </span>
            </div>
          {/if}
        </section>
      {/if}
    </div>
  </details>
{/snippet}

{#snippet proAccountActions()}
  <div class="pro-account-actions">
    <button type="button" class="text-link-btn" disabled={proBusy} onclick={() => void handleProLogout()}>
      {ui.options.proSignOutBtn}
    </button>
    {#if !confirmingDeleteAccount}
      <button
        type="button"
        class="text-link-btn text-link-danger"
        disabled={proBusy}
        onclick={() => (confirmingDeleteAccount = true)}
        {@attach (el) => {
          if (refocusDeleteButton) {
            refocusDeleteButton = false;
            el.focus();
          }
        }}
      >
        {ui.options.proDeleteAccountBtn}
      </button>
    {/if}
  </div>
{/snippet}

{#snippet proDeleteConfirm()}
  {#if confirmingDeleteAccount}
    <div class="confirm-bar" role="group" aria-label={ui.options.proConfirmDeleteTitle}>
      <span>{ui.options.proConfirmDeleteTitle}</span>
      <div class="row-actions">
        <button
          type="button"
          class="btn btn-danger-outline btn-sm"
          disabled={proBusy}
          onclick={() => void handleProDeleteAccount()}
        >
          {ui.options.proConfirmDeleteBtn}
        </button>
        <!-- Cancel is the safe default, so focus lands there when the confirmation opens. -->
        <button
          type="button"
          class="btn btn-sm"
          onclick={() => {
            refocusDeleteButton = true;
            confirmingDeleteAccount = false;
          }}
          {@attach (el) => el.focus()}
        >
          {ui.options.proCancelBtn}
        </button>
      </div>
    </div>
  {/if}
{/snippet}

{#snippet proRefreshButton()}
  <button
    type="button"
    class="btn btn-sm"
    disabled={proRefreshing}
    onclick={() => void refreshProAccount(true)}
  >
    {@render icon('refresh', 13, proRefreshing ? 'spin' : '')}
    <span>{ui.options.proRefreshBtn}</span>
  </button>
{/snippet}

<!-- Paid: the tab is about the subscription, not about selling it again. -->
{#snippet proPaidStatus(account: ProAccountInfo)}
  <section class="panel pro-status" aria-labelledby="pro-status-title">
    <div class="pro-status-head">
      <span class="pro-status-icon">{@render icon('checkCircle', 18)}</span>
      <div class="pro-status-text">
        <h2 id="pro-status-title" class="panel-title">{proCopy.proActive}</h2>
        {#if account.email}<p class="muted">{proCopy.signedInAs(account.email)}</p>{/if}
      </div>
    </div>

    {#if account.offline}
      <p class="banner banner-neutral" role="status">{ui.options.proOfflineHint}</p>
    {/if}

    {#if account.subscription || (account.quota && account.quota.immerseLimit > 0)}
    <dl class="pro-facts">
      {#if account.subscription}
        <div>
          <dt>{proCopy.billing}</dt>
          <dd>
            {account.subscription.cancelAtPeriodEnd
              ? ui.options.proCancelsOn(formatIsoDateShort(account.subscription.currentPeriodEnd))
              : ui.options.proRenewsOn(formatIsoDateShort(account.subscription.currentPeriodEnd))}
          </dd>
        </div>
      {/if}
      {#if account.quota && account.quota.immerseLimit > 0}
        <div>
          <dt>{proCopy.sentence}</dt>
          <dd>
            <span>{ui.options.proQuotaSummary(account.quota.immerseRemaining, account.quota.immerseLimit)}</span>
            <progress
              aria-label={ui.options.proQuotaSummary(account.quota.immerseRemaining, account.quota.immerseLimit)}
              max={account.quota.immerseLimit}
              value={account.quota.immerseRemaining}
            ></progress>
          </dd>
        </div>
      {/if}
    </dl>
    {/if}

    <div class="row-actions">
      {#if account.hasBillingPortal}
        <button
          type="button"
          class="btn btn-outline-primary"
          disabled={proBusy}
          onclick={() => void handleProOpenPortal()}
        >
          {ui.options.proManageBillingBtn}
          {@render icon('externalLink', 13)}
        </button>
      {/if}
      {@render proRefreshButton()}
    </div>

    {#if proError}
      <div class="banner banner-error" role="alert">{proError}</div>
    {/if}

    <div class="pro-status-foot">
      {@render proAccountActions()}
    </div>
    {@render proDeleteConfirm()}
  </section>
{/snippet}

<!-- Not paid: who you are, then Pro offered once, plainly. Selling happens where a mode is locked. -->
{#snippet proFreePanel()}
  <section class="panel" aria-labelledby="account-title">
    <h2 id="account-title" class="panel-title">{proCopy.account}</h2>
    {#if proAccount?.signedIn}
      <div class="pro-strip-row">
        <div class="pro-strip-who">
          <span class="pro-strip-email" title={proAccount.email}>{proAccount.email ?? proCopy.account}</span>
          <span class="badge-chip">{proCopy.free}</span>
        </div>
        {@render proAccountActions()}
      </div>
      {#if proAccount.offline}
        <p class="hint" role="status">{ui.options.proOfflineHint}</p>
      {/if}
      {@render proDeleteConfirm()}
    {:else}
      <p class="muted">{proCopy.signedOutLead}</p>
      <div class="row-actions">
        <button type="button" class="btn" onclick={() => openSignIn('account')}>{proCopy.signIn}</button>
      </div>
    {/if}
    {#if proError}
      <div class="banner banner-error" role="alert">{proError}</div>
    {/if}
  </section>

  <section class="panel pro-offer" aria-labelledby="pro-title">
    <div class="pro-offer-head">
      <h2 id="pro-title" class="panel-title">Inlay Pro</h2>
      <a class="pro-compare" href={PRICING_PAGE_URL} target="_blank" rel="noopener noreferrer">
        <span>{proCopy.comparePlans}</span>{@render icon('externalLink', 12)}
      </a>
    </div>
    {#if !savedDeepModesNeedPro}
      <p class="muted inline-row pro-byok-note">{@render icon('key', 14)}<span>{proCopy.byokAllOpen}</span></p>
      <div class="row-actions">
        <button type="button" class="btn" onclick={() => void openByokSetup()}>{proCopy.manageKey}</button>
      </div>
    {:else}
      <p class="muted">{proCopy.offerLead}</p>
      <ul class="pro-offer-features">
        {#each proCopy.proFeatures as feature (feature)}
          <li>{@render icon('check', 14)}<span>{feature}</span></li>
        {/each}
      </ul>
      <div class="row-actions">
        <button
          type="button"
          class="btn btn-primary"
          disabled={proBusy || proSigningIn !== null}
          onclick={() => void handleProStartCheckout('annual')}
        >
          {proCheckoutPlan === 'annual' ? proCopy.opening : proCopy.upgradeAnnual}
        </button>
        <button
          type="button"
          class="btn btn-outline-primary"
          disabled={proBusy || proSigningIn !== null}
          onclick={() => void handleProStartCheckout('monthly')}
        >
          {proCheckoutPlan === 'monthly' ? proCopy.opening : proCopy.upgradeMonthly}
        </button>
      </div>
      <p class="hint">{proCopy.annualDetail} {proCopy.checkoutNote}</p>
      {#if proAwaitingCheckout}
        <div class="banner banner-neutral pro-awaiting" role="status">
          <span>{ui.options.proAfterCheckoutHint}</span>
          {@render proRefreshButton()}
        </div>
      {/if}
      {#if proTrial.kind === 'signed_out'}
        <div class="pro-trial">
          <button type="button" class="text-link-btn" onclick={() => void handleTryTrial()}>{proCopy.tryFree}</button>
          <p class="hint">{proCopy.trialIntro}</p>
        </div>
      {:else if proTrial.kind === 'available'}
        <div class="pro-trial pro-trial-row">
          <span>{proCopy.trialLeft(proTrial.remaining, proTrial.limit)}</span>
          <button type="button" class="btn btn-sm" disabled={proBusy} onclick={() => void handleTryTrial()}>
            {proCopy.trySentence}
          </button>
        </div>
      {:else if proTrial.kind === 'used_up'}
        <p class="hint pro-trial">{proCopy.trialEmpty}</p>
      {/if}
    {/if}
  </section>
{/snippet}


<main class="options-page" lang={settings.nativeLang}>
  <header class="page-header">
    <div class="brand-lockup">
      <InlayMark sizePx={30} />
      <div>
        <h1 class="page-title">{ui.options.pageTitle}</h1>
        <p class="subtitle">{ui.options.subtitle}</p>
      </div>
    </div>

    <div class="summary-pills">
      {#if !loading}
        <button
          type="button"
          class="pill pill-guide account-pill"
          title={proAccount?.email}
          onclick={() => {
            if (proAccount?.signedIn) switchTab('pro');
            else openSignIn('account');
          }}
        >
          <span>{proAccount?.signedIn
            ? `${proAccount.email ?? proCopy.account} · ${proAccount.tier === 'paid' ? 'Pro' : proCopy.free}`
            : proCopy.signIn}</span>
        </button>
      {/if}
      <button
        type="button"
        class="pill pill-guide"
        onclick={openOnboardingGuide}
        title={ui.options.guideTitle}
      >
        {@render icon('sparkles', 13)}
        <span>{ui.options.guide}</span>
      </button>
    </div>
  </header>

  <div class="tab-bar" role="tablist" aria-label={ui.options.tabsAria}>
    {#each tabs as tab (tab.id)}
      <button
        type="button"
        role="tab"
        aria-selected={activeTab === tab.id}
        class="tab-btn"
        class:tab-active={activeTab === tab.id}
        onclick={() => switchTab(tab.id)}
      >
        {@render icon(tab.iconName, 15)}
        <span>{tab.label}</span>
      </button>
    {/each}
  </div>

  {#if toastMessage}
    <div class="toast" role="status">
      <span class="inline-row">
        {@render icon('checkCircle', 15)}
        <span>{toastMessage}</span>
      </span>
    </div>
  {/if}

  <!-- A removed key gets its Undo next to the saved-keys list, where the user is looking. -->
  {#if undoState && undoState.kind !== 'key_remove' && undoState.kind !== 'host_remove'}
    <div class="toast toast-undo" role="status">
      <span>
        {#if undoState.kind === 'study_mark_known'}
          {ui.options.markedKnownToast(undoState.card.lemma)}
        {:else if undoState.kind === 'study_remove'}
          {ui.options.removedCardToast(undoState.card.lemma)}
        {:else if undoState.kind === 'known_remove'}
          {ui.options.removedWordToast(undoState.word.lemma)}
        {:else}
          {ui.options.deletedSentenceToast(undoState.entry.lemma)}
        {/if}
      </span>
      <button type="button" class="btn btn-sm" disabled={undoing} onclick={() => void handleUndo()}>
        {@render icon('undo', 13)}
        <span>{undoing ? ui.options.undoingBtn : ui.options.undo}</span>
      </button>
    </div>
  {/if}

  {#if errorBanner}
    <div class="banner banner-error" role="alert">
      <span class="inline-row">
        {@render icon('alert', 15)}
        <span>{errorBanner}</span>
      </span>
    </div>
  {/if}

  {#if loading}
    {#if showPageSkeleton}
      <section class="panel" aria-busy="true" aria-label={ui.options.loadingState}>
        <div class="skeleton-list">
          <div class="skeleton-bar skeleton-bar-title"></div>
          <div class="skeleton-bar skeleton-bar-wide"></div>
          <div class="skeleton-bar skeleton-bar-mid"></div>
        </div>
      </section>
    {/if}
  {:else if activeTab === 'general'}
    <div class="stack" role="tabpanel">
      <section class="panel">
        <div>
          <h2 class="panel-title">{ui.options.learningProfileTitle}</h2>
          <p class="muted">{ui.options.learningProfileDesc}</p>
        </div>

        <div class="profile-grid">
          <div class="field">
            <label for="native-lang-select">{ui.options.nativeLangLabel}</label>
            <select
              id="native-lang-select"
              aria-label={ui.options.nativeLangAria}
              value={settings.nativeLang}
              onchange={(e) => {
                const next = e.currentTarget.value as NativeLang;
                const matched = UI_LANGUAGE_OPTIONS.find((opt) => opt.value === next);
                const label = matched?.nativeLabel ?? 'English';
                void persistPatch(
                  { nativeLang: next },
                  getUiCopy(next).options.nativeLangUpdated(label),
                );
              }}
            >
              {#each UI_LANGUAGE_OPTIONS as opt (opt.value)}
                <option value={opt.value}>{opt.nativeLabel}</option>
              {/each}
            </select>
          </div>

          <div class="field">
            <label for="target-lang-select">{ui.options.targetLanguageLabel}</label>
            <select
              id="target-lang-select"
              aria-label={ui.options.targetLanguageAria}
              value={settings.targetLang}
              disabled={applyingPreset}
              onchange={(e) => void handleTargetLangChange(e.currentTarget.value as TargetLang)}
            >
              {#each TARGET_LANGUAGE_OPTIONS as opt (opt.value)}
                <option value={opt.value}>{ui.options.targetLabels[opt.value] || opt.nativeLabel}</option>
              {/each}
            </select>
          </div>
        </div>

        <div class="field">
          <span class="field-label-text">{ui.options.proficiencyLevelLabel}</span>
          <div class="level-pills" role="radiogroup" aria-label={ui.options.proficiencyLevelAria}>
            {#each presetsForTarget as opt (opt.value)}
              <button
                type="button"
                role="radio"
                aria-checked={settings.level === opt.value}
                class="level-pill"
                class:level-pill-active={settings.level === opt.value}
                disabled={applyingPreset}
                onclick={() => void handleSelectLevelPreset(opt.value, opt.label)}
              >
                {#if applyingPreset && applyingLevel === opt.value}
                  {@render icon('refresh', 13, 'spin')}
                {/if}
                <span>{opt.label}</span>
              </button>
            {/each}
          </div>
          <p class="hint">{ui.options.levelDesc(settings.level, settings.targetLang)}</p>
          {#if presetStatus}
            <p class="inline-status" role="status">
              {@render icon('checkCircle', 14)}
              <span>{presetStatus}</span>
            </p>
          {/if}
        </div>
      </section>

      <section class="panel">
        <div>
          <h2 class="panel-title">{ui.options.pausedWebsitesTitle}</h2>
          <p class="muted">{ui.options.pausedWebsitesDesc}</p>
        </div>

        <form class="inline-action" onsubmit={(e) => void handleAddDisabledHost(e)}>
          <input
            type="search"
            aria-label={ui.options.addDomainAria}
            aria-describedby="paused-status"
            placeholder={ui.options.pausedSearchPlaceholder}
            autocomplete="off"
            spellcheck="false"
            bind:value={newHostInput}
            oninput={() => (hostError = null)}
          />
          <button type="submit" class="btn" disabled={savingHosts || pausingEntry !== null}>
            {@render icon('plus', 14)}
            <span>{ui.options.addDomainBtn}</span>
          </button>
        </form>

        <p id="paused-status" class="paused-status" class:paused-status-hit={pausingEntry !== null} aria-live="polite">
          {#if !newHostInput.trim()}
            {settings.disabledHosts.length === 0
              ? ui.options.pausedEmpty
              : ui.options.pausedCount(settings.disabledHosts.length)}
          {:else if typedHost && pausingEntry}
            <span class="inline-row">
              {@render icon('checkCircle', 14)}
              <span>{ui.options.pausedAlready(typedHost, pausingEntry)}</span>
            </span>
          {:else if typedHost}
            {ui.options.pausedNotYet(typedHost)}
          {:else if visibleHosts.length === 0}
            {ui.options.pausedNoResults}
          {:else}
            {ui.options.pausedMatchCount(visibleHosts.length)}
          {/if}
        </p>

        {#if hostError}
          <p class="banner banner-error" role="alert">
            <span class="inline-row">
              {@render icon('alert', 15)}
              <span>{hostError}</span>
            </span>
          </p>
        {/if}

        {#if undoState?.kind === 'host_remove'}
          <div class="toast toast-undo" role="status">
            <span>{ui.options.resumedHostToast(undoState.host)}</span>
            <button type="button" class="btn btn-sm" disabled={undoing || savingHosts} onclick={() => void handleUndo()}>
              {@render icon('undo', 13)}
              <span>{undoing ? ui.options.undoingBtn : ui.options.undo}</span>
            </button>
          </div>
        {/if}

        {#if visibleHosts.length > 0}
          <ul class="paused-list">
            {#each visibleHosts as host (host)}
              <li class="paused-row" class:paused-row-hit={host === pausingEntry}>
                <span class="paused-host">{host}</span>
                <button
                  type="button"
                  class="row-remove"
                  aria-label={ui.options.removeDomainAria(host)}
                  disabled={savingHosts}
                  onclick={() => void handleRemoveDisabledHost(host)}
                >
                  {@render icon('x', 14)}
                </button>
              </li>
            {/each}
          </ul>
        {/if}
      </section>

      {@render translationSource()}

      <section class="panel">
        <div>
          <h2 class="panel-title">{ui.options.localDataTitle}</h2>
          <p class="muted">{ui.options.localDataDesc}</p>
        </div>

        <input
          bind:this={backupFileInput}
          type="file"
          accept=".json"
          class="sr-only"
          aria-label={ui.options.restoreBackupBtn}
          onchange={(e) => void handleRestoreBackupFile(e)}
        />

        <div class="row-actions">
          <button type="button" class="btn btn-primary" onclick={() => void handleExportBackup()}>
            {@render icon('download', 14)}
            <span>{ui.options.exportBackupBtn}</span>
          </button>

          <button
            type="button"
            class="btn"
            disabled={importingBackup}
            onclick={triggerBackupFilePicker}
          >
            {@render icon('upload', 14, importingBackup ? 'spin' : '')}
            <span>{importingBackup ? ui.options.restoringBackupBtn : ui.options.restoreBackupBtn}</span>
          </button>

          <button
            type="button"
            class="btn"
            disabled={clearingCache}
            onclick={() => void handleClearL1Cache()}
          >
            {@render icon('trash', 14)}
            <span>{clearingCache ? ui.options.clearingCacheBtn : ui.options.clearCacheBtn}</span>
            <span class="compact-badge">
              {dashboard ? ui.options.cacheCountBadge(dashboard.l1CacheCount) : '…'}
            </span>
          </button>
        </div>

        {#if pendingBackupRestore}
          <div class="banner backup-confirm-banner" role="region" aria-label={ui.options.restoreBackupBtn}>
            <div class="backup-confirm-text">
              <span class="inline-row">
                {@render icon('alert', 15)}
                <strong>{ui.options.backupConfirmTitle(pendingBackupRestore.fileName)}</strong>
              </span>
              <p class="muted">{ui.options.backupConfirmWarning}</p>
            </div>
            <div class="row-actions">
              <button
                type="button"
                class="btn btn-primary btn-sm"
                disabled={importingBackup}
                onclick={() => void handleConfirmBackupRestore()}
              >
                {@render icon('upload', 13, importingBackup ? 'spin' : '')}
                <span>
                  {importingBackup ? ui.options.restoringBackupBtn : ui.options.confirmRestoreBtn}
                </span>
              </button>
              <button
                type="button"
                class="btn btn-sm"
                disabled={importingBackup}
                onclick={cancelPendingBackupRestore}
              >
                {ui.options.cancelBtn}
              </button>
            </div>
          </div>
        {/if}

        {#if backupError}
          <p class="banner banner-error" role="alert">
            <span class="inline-row">
              {@render icon('alert', 15)}
              <span>{backupError}</span>
            </span>
          </p>
        {/if}
        {#if backupStatus}
          <p class="banner banner-ok" role="status">
            <span class="inline-row">
              {@render icon('checkCircle', 15)}
              <span>{backupStatus}</span>
            </span>
          </p>
        {/if}
      </section>

      <details class="panel panel-compact anki-details">
        <summary class="anki-summary">
          <span class="anki-summary-title">Open-Source Dictionaries & Licenses</span>
          <span class="badge-chip badge-muted">CC-BY-SA 4.0</span>
        </summary>
        <div class="stack" style="margin-top: 12px;">
          <p class="muted">
            Inlay's built-in word lists and lexicons come from these open-source datasets. They ship inside the extension; nothing is downloaded later.
          </p>
          <ul class="vocab-list">
            {#each OPEN_SOURCE_DICT_ATTRIBUTIONS as attr (attr.id)}
              <li class="vocab-row">
                <div class="vocab-row-main">
                  <div class="vocab-row-head">
                    <strong>{attr.name}</strong>
                    <span class="badge-chip badge-muted">{attr.license}</span>
                  </div>
                  <p class="hint">{attr.languages}</p>
                </div>
                <a
                  class="btn btn-sm"
                  href={attr.url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Source
                </a>
              </li>
            {/each}
          </ul>
        </div>
      </details>
    </div>
  {:else if activeTab === 'vocab'}
    <div class="stack" role="tabpanel">
      <section class="panel">
        <div class="vocab-toolbar">
          <div class="segmented-toggle" role="tablist" aria-label={ui.options.vocabSubTabsAria}>
            <button
              type="button"
              role="tab"
              aria-selected={vocabSubTab === 'study'}
              class="segmented-option"
              class:segmented-option-active={vocabSubTab === 'study'}
              onclick={() => selectVocabSubTab('study')}
            >
              <span>{ui.options.vocabSubTabs.study}</span>
              <span class="tab-count">{studyTabCount}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={vocabSubTab === 'saved'}
              class="segmented-option"
              class:segmented-option-active={vocabSubTab === 'saved'}
              onclick={() => selectVocabSubTab('saved')}
            >
              <span>{ui.options.vocabSubTabs.saved}</span>
              <span class="tab-count">{savedTabCount}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={vocabSubTab === 'known'}
              class="segmented-option"
              class:segmented-option-active={vocabSubTab === 'known'}
              onclick={() => selectVocabSubTab('known')}
            >
              <span>{ui.options.vocabSubTabs.known}</span>
              <span class="tab-count">{knownTabCount}</span>
            </button>
          </div>

          <div class="toolbar-right">
            <div class="search-box">
              <span class="search-icon">{@render icon('search', 14)}</span>
              <input
                type="search"
                class="search-input"
                aria-label={ui.options.searchVocabAria}
                placeholder={ui.options.searchVocabPlaceholder}
                value={vocabQuery}
                oninput={(e) => handleVocabSearchInput((e.currentTarget as HTMLInputElement).value)}
              />
            </div>

            <button
              type="button"
              class="btn btn-outline-primary"
              aria-expanded={showAddDrawer}
              onclick={() => (showAddDrawer = !showAddDrawer)}
            >
              {@render icon(showAddDrawer ? 'x' : 'plus', 14)}
              <span>{ui.options.addImportToggleBtn}</span>
            </button>
          </div>
        </div>
        <p class="muted">{ui.options.vocabSubTabDesc[vocabSubTab]}</p>

        {#if showAddDrawer}
          <div class="drawer-card">
            <div class="row-between">
              <div class="segmented-toggle" role="tablist" aria-label={ui.options.drawerModeAria}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={drawerMode === 'add'}
                  class="segmented-option"
                  class:segmented-option-active={drawerMode === 'add'}
                  onclick={() => (drawerMode = 'add')}
                >
                  {ui.options.drawerModeAdd}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={drawerMode === 'import'}
                  class="segmented-option"
                  class:segmented-option-active={drawerMode === 'import'}
                  onclick={() => (drawerMode = 'import')}
                >
                  {ui.options.drawerModeImport}
                </button>
              </div>

              <button
                type="button"
                class="btn btn-icon-only btn-sm"
                aria-label={ui.options.closeDrawerAria}
                onclick={() => (showAddDrawer = false)}
              >
                {@render icon('x', 14)}
              </button>
            </div>

            {#if drawerMode === 'add'}
              <form class="stack" onsubmit={(e) => void handleAddSingleWord(e)}>
                <div class="field">
                  <span class="field-label-text">{ui.options.destinationLabel}</span>
                  <div class="segmented-toggle" role="radiogroup" aria-label={ui.options.destinationAria}>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={addTarget === 'study'}
                      class="segmented-option"
                      class:segmented-option-active={addTarget === 'study'}
                      onclick={() => (addTarget = 'study')}
                    >
                      {ui.options.importTargetStudyShort}
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={addTarget === 'known'}
                      class="segmented-option"
                      class:segmented-option-active={addTarget === 'known'}
                      onclick={() => (addTarget = 'known')}
                    >
                      {ui.options.importTargetKnownShort}
                    </button>
                  </div>
                </div>

                <div class="form-grid">
                  <div class="field">
                    <label for="add-lemma">{ui.options.wordLabel}</label>
                    <input
                      id="add-lemma"
                      type="text"
                      placeholder={settings.targetLang === 'zh'
                        ? ui.options.wordPlaceholderZh
                        : settings.targetLang === 'ja'
                          ? ui.options.wordPlaceholderJa
                          : settings.targetLang === 'ko'
                            ? '커피 / 공부하다'
                            : settings.targetLang === 'es'
                              ? 'café / biblioteca'
                              : 'library / strategy'}
                      bind:value={addLemma}
                    />
                  </div>

                  {#if addTarget === 'study'}
                    <div class="field">
                      <label for="add-reading">
                        {ui.options.readingLabel}
                        <span class="label-optional">· {ui.options.readingOptionalHint}</span>
                      </label>
                      <input
                        id="add-reading"
                        type="text"
                        placeholder={settings.targetLang === 'zh'
                          ? ui.options.readingPlaceholderZh
                          : settings.targetLang === 'ja'
                            ? ui.options.readingPlaceholderJa
                            : settings.targetLang === 'ko'
                              ? 'keopi'
                              : 'IPA / phonetic'}
                        bind:value={addReading}
                      />
                    </div>

                    <div class="field">
                      <label for="add-gloss">{ui.options.meaningLabel}</label>
                      <input
                        id="add-gloss"
                        type="text"
                        placeholder={ui.options.meaningPlaceholder}
                        bind:value={addGloss}
                      />
                    </div>
                  {/if}
                </div>

                {#if addError}
                  <p class="banner banner-error" role="alert">
                    <span class="inline-row">
                      {@render icon('alert', 15)}
                      <span>{addError}</span>
                    </span>
                  </p>
                {/if}

                <div class="row-actions">
                  <button
                    type="submit"
                    class="btn btn-primary"
                    disabled={addSaving || !canSubmitAddWord}
                  >
                    {@render icon('plus', 14)}
                    <span>{addSaving ? ui.options.addingWordBtn : ui.options.addWordBtn}</span>
                  </button>
                </div>
              </form>
            {:else}
              <form class="stack" onsubmit={(e) => void handleImportVocab(e)}>
                <div class="field">
                  <span class="field-label-text">{ui.options.destinationLabel}</span>
                  <div class="segmented-toggle" role="radiogroup" aria-label={ui.options.destinationAria}>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={importTarget === 'study'}
                      class="segmented-option"
                      class:segmented-option-active={importTarget === 'study'}
                      onclick={() => (importTarget = 'study')}
                    >
                      {ui.options.importTargetStudy}
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={importTarget === 'known'}
                      class="segmented-option"
                      class:segmented-option-active={importTarget === 'known'}
                      onclick={() => (importTarget = 'known')}
                    >
                      {ui.options.importTargetKnown}
                    </button>
                  </div>
                  <p class="hint">
                    {ui.options.importHintBeforeCode1}<code>{ui.options.importHintCode1}</code>{ui.options.importHintMiddle}<code>{ui.options.importHintCode2}</code>{ui.options.importHintAfterCode2}
                  </p>
                </div>

                <div class="form-grid">
                  <div class="field">
                    <label for="import-format">{ui.options.formatLabel}</label>
                    <select id="import-format" bind:value={importFormat}>
                      <option value="csv">{ui.options.formatOptions.csv}</option>
                      <option value="tsv">{ui.options.formatOptions.tsv}</option>
                      <option value="anki_txt">{ui.options.formatOptions.anki_txt}</option>
                      <option value="zhenzhu_json">{ui.options.formatOptions.zhenzhu_json}</option>
                    </select>
                  </div>
                  <div class="field">
                    <label for="import-file">{ui.options.uploadFileLabel}</label>
                    <input
                      id="import-file"
                      type="file"
                      accept=".csv,.tsv,.txt,.json"
                      onchange={(e) => void handleVocabFileUpload(e)}
                    />
                  </div>
                </div>

                <div class="field">
                  <label for="import-text">{ui.options.pasteVocabLabel}</label>
                  <textarea
                    id="import-text"
                    rows="4"
                    placeholder={ui.options.pasteVocabPlaceholder}
                    bind:value={importDraft}
                  ></textarea>
                </div>

                {#if importError}
                  <p class="banner banner-error" role="alert">
                    <span class="inline-row">
                      {@render icon('alert', 15)}
                      <span>{importError}</span>
                    </span>
                  </p>
                {/if}
                {#if importSuccess}
                  <p class="banner banner-ok" role="status">
                    <span class="inline-row">
                      {@render icon('checkCircle', 15)}
                      <span>{importSuccess}</span>
                    </span>
                  </p>
                {/if}

                <div class="row-actions">
                  <button type="submit" class="btn btn-primary" disabled={importingVocab}>
                    {@render icon('upload', 14)}
                    <span>{importingVocab ? ui.options.importingVocabBtn : ui.options.importVocabBtn}</span>
                  </button>
                </div>
              </form>
            {/if}
          </div>
        {/if}

        {#if vocabSubTab === 'known'}
          <div class="subfilter-row" role="radiogroup" aria-label={ui.options.knownFilterAria}>
            <button
              type="button"
              role="radio"
              aria-checked={knownSourceFilter === 'user'}
              class="filter-pill"
              class:filter-pill-active={knownSourceFilter === 'user'}
              onclick={() => selectKnownFilter('user')}
            >
              {ui.options.knownFilterMyWords(knownUserCount)}
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={knownSourceFilter === 'preset'}
              class="filter-pill"
              class:filter-pill-active={knownSourceFilter === 'preset'}
              onclick={() => selectKnownFilter('preset')}
            >
              {ui.options.knownFilterPreset(knownPresetCount)}
            </button>
          </div>
        {/if}

        {#if vocabLoading}
          {#if showVocabSkeleton}
            <ul class="skeleton-list" aria-busy="true" aria-label={ui.options.loadingVocab}>
              <li class="skeleton-row">
                <span class="skeleton-bar skeleton-bar-mid"></span>
                <span class="skeleton-bar skeleton-bar-chip"></span>
              </li>
              <li class="skeleton-row">
                <span class="skeleton-bar skeleton-bar-wide"></span>
                <span class="skeleton-bar skeleton-bar-chip"></span>
              </li>
              <li class="skeleton-row">
                <span class="skeleton-bar skeleton-bar-mid"></span>
                <span class="skeleton-bar skeleton-bar-chip"></span>
              </li>
            </ul>
          {/if}
        {:else if vocabError}
          <div class="banner banner-error row-between" role="alert">
            <span class="inline-row">
              {@render icon('alert', 15)}
              <span>{vocabError}</span>
            </span>
            <button type="button" class="btn btn-sm" onclick={() => void loadVocabList({ reset: true })}>
              {@render icon('refresh', 13)}
              <span>{ui.options.retryBtn}</span>
            </button>
          </div>
        {:else if vocabSubTab === 'study'}
          {#if studyItems.length === 0}
            <div class="empty-state">
              <p class="muted">
                {vocabQuery.trim() ? ui.options.searchEmptyTitle : ui.options.studyEmpty}
              </p>
              {#if vocabQuery.trim()}
                <button type="button" class="btn btn-sm" onclick={clearVocabSearch}>
                  {ui.options.searchEmptyAction}
                </button>
              {:else if !showAddDrawer}
                <button
                  type="button"
                  class="btn btn-sm btn-outline-primary"
                  onclick={() => {
                    showAddDrawer = true;
                    drawerMode = 'add';
                    addTarget = 'study';
                  }}
                >
                  {@render icon('plus', 13)}
                  <span>{ui.options.emptyAddBtn}</span>
                </button>
              {/if}
            </div>
          {:else}
            <ul class="vocab-list">
              {#each studyItems as item (item.key)}
                {@const dueBadge = formatDueBadge(item.dueAt)}
                <li class="vocab-row">
                  <div class="vocab-row-main">
                    <div class="vocab-row-head">
                      <strong class="vocab-lemma">{item.lemma}</strong>
                      {#if item.reading}
                        <span class="vocab-reading">{item.reading}</span>
                      {/if}
                      <span class="status-badge" class:status-badge-due={dueBadge.isDueNow}>
                        {dueBadge.label}
                      </span>
                    </div>
                    {#if item.gloss}
                      <p class="vocab-gloss">{item.gloss}</p>
                    {/if}
                  </div>
                  <div class="vocab-row-actions">
                    <button
                      type="button"
                      class="btn btn-sm"
                      disabled={isRowPending(item.key)}
                      onclick={() => void handleMarkStudyCardKnown(item)}
                    >
                      {@render icon('check', 13)}
                      <span>
                        {isActionPending(item.key, 'known')
                          ? ui.options.markingKnownBtn
                          : ui.options.markKnownBtn}
                      </span>
                    </button>
                    <button
                      type="button"
                      class="btn btn-danger-outline btn-sm"
                      disabled={isRowPending(item.key)}
                      onclick={() => void handleRemoveStudyCard(item)}
                    >
                      {@render icon('trash', 13)}
                      <span>
                        {isActionPending(item.key, 'remove')
                          ? ui.options.removingBtn
                          : ui.options.removeBtn}
                      </span>
                    </button>
                  </div>
                </li>
              {/each}
            </ul>
          {/if}
        {:else if vocabSubTab === 'saved'}
          {#if savedItems.length === 0}
            <div class="empty-state">
              <p class="muted">
                {vocabQuery.trim() ? ui.options.searchEmptyTitle : ui.options.savedEmpty}
              </p>
              {#if vocabQuery.trim()}
                <button type="button" class="btn btn-sm" onclick={clearVocabSearch}>
                  {ui.options.searchEmptyAction}
                </button>
              {/if}
            </div>
          {:else}
            <ul class="vocab-list">
              {#each savedItems as item (item.id)}
                <li class="vocab-row">
                  <div class="vocab-row-main">
                    <div class="vocab-row-head">
                      <strong class="vocab-lemma">{item.lemma}</strong>
                      {#if item.reading}
                        <span class="vocab-reading">{item.reading}</span>
                      {/if}
                      <span class="vocab-gloss">{item.gloss}</span>
                      {#if item.pageHost}
                        <span class="host-tag">{item.pageHost}</span>
                      {/if}
                    </div>
                    <p class="saved-target">{item.targetSentence}</p>
                    <p class="saved-source">{item.sourceSentence}</p>
                  </div>
                  <button
                    type="button"
                    class="btn btn-danger-outline btn-sm"
                    disabled={isRowPending(item.id)}
                    onclick={() => void handleSoftDelete(item)}
                  >
                    {@render icon('trash', 13)}
                    <span>
                      {isActionPending(item.id, 'delete')
                        ? ui.options.deletingBtn
                        : ui.options.deleteBtn}
                    </span>
                  </button>
                </li>
              {/each}
            </ul>
          {/if}
        {:else if knownItems.length === 0}
          <div class="empty-state">
            <p class="muted">
              {vocabQuery.trim()
                ? ui.options.searchEmptyTitle
                : knownSourceFilter === 'user'
                  ? ui.options.knownUserEmpty
                  : ui.options.knownPresetEmpty}
            </p>
            {#if vocabQuery.trim()}
              <button type="button" class="btn btn-sm" onclick={clearVocabSearch}>
                {ui.options.searchEmptyAction}
              </button>
            {:else if knownSourceFilter === 'user' && !showAddDrawer}
              <button
                type="button"
                class="btn btn-sm btn-outline-primary"
                onclick={() => {
                  showAddDrawer = true;
                  drawerMode = 'add';
                  addTarget = 'known';
                }}
              >
                {@render icon('plus', 13)}
                <span>{ui.options.emptyAddBtn}</span>
              </button>
            {/if}
          </div>
        {:else}
          <ul class="vocab-list">
            {#each knownItems as item (item.key)}
              <li class="vocab-row vocab-row-compact">
                <div class="vocab-row-head">
                  <strong class="vocab-lemma">{item.lemma}</strong>
                  <span class="host-tag">{ui.options.knownSources[item.source]}</span>
                </div>
                <button
                  type="button"
                  class="btn btn-danger-outline btn-sm"
                  disabled={isRowPending(item.key)}
                  onclick={() => void handleRemoveKnownWord(item)}
                >
                  {@render icon('trash', 13)}
                  <span>
                    {isActionPending(item.key, 'remove')
                      ? ui.options.removingBtn
                      : ui.options.removeBtn}
                  </span>
                </button>
              </li>
            {/each}
          </ul>
        {/if}

        {#if !vocabLoading && !vocabError && vocabHasMore}
          <div class="load-more-row">
            <button
              type="button"
              class="btn"
              disabled={vocabLoadingMore}
              onclick={() => void loadVocabList({ reset: false })}
            >
              <span>{vocabLoadingMore ? ui.options.loadingMoreBtn : ui.options.loadMoreBtn}</span>
            </button>
          </div>
        {/if}
      </section>

      <details class="panel panel-compact anki-details" open={settings.ankiConnectEnabled}>
        <summary class="anki-summary">
          <span class="anki-summary-title">{ui.options.ankiTitle}</span>
          <span class="badge-chip" class:badge-muted={!settings.ankiConnectEnabled}>
            {settings.ankiConnectEnabled ? ui.options.keyInUseBadge : 'Off'}
          </span>
        </summary>
        <div class="stack" style="margin-top: 12px;">
          <div class="row-between">
            <div>
              <p class="muted">{ui.options.ankiDesc}</p>
              <p class="hint">{ui.options.ankiSetupHint}</p>
            </div>
            <button
              type="button"
              class="btn"
              class:btn-primary={settings.ankiConnectEnabled}
              onclick={() => void handleToggleAnkiConnect()}
            >
              {settings.ankiConnectEnabled ? ui.options.ankiDisableBtn : ui.options.ankiEnableBtn}
            </button>
          </div>

          {#if settings.ankiConnectEnabled}
            <div class="form-grid">
              <div class="field">
                <label for="anki-deck">{ui.options.ankiDeckLabel}</label>
                <input
                  id="anki-deck"
                  type="text"
                  bind:value={settings.ankiDeckName}
                  onchange={() =>
                    void persistPatch({ ankiDeckName: settings.ankiDeckName.trim() || 'Inlay' })}
                />
              </div>
              <div class="field">
                <label for="anki-note">{ui.options.ankiNoteTypeLabel}</label>
                <input
                  id="anki-note"
                  type="text"
                  bind:value={settings.ankiNoteType}
                  onchange={() =>
                    void persistPatch({ ankiNoteType: settings.ankiNoteType.trim() || 'Basic' })}
                />
              </div>
            </div>

            <div class="row-actions">
              <button
                type="button"
                class="btn btn-primary"
                disabled={ankiSyncing}
                onclick={() => void handleSyncAnkiNow()}
              >
                {@render icon('refresh', 14, ankiSyncing ? 'spin' : '')}
                <span>{ankiSyncing ? ui.options.syncingBtn : ui.options.syncNowBtn}</span>
              </button>
              <span class="muted">
                {ui.options.pendingQueueLabel} <strong>{dashboard?.pendingSyncCount ?? 0}</strong>
              </span>
            </div>
          {/if}

          {#if ankiStatus}
            <p class="banner banner-neutral" role="status">{ankiStatus}</p>
          {/if}
        </div>
      </details>
    </div>
    {:else if activeTab === 'pro'}
      <div class="stack" role="tabpanel">
        {#if proAccount?.tier === 'paid'}
          {@render proPaidStatus(proAccount)}
        {:else}
          {@render proFreePanel()}
        {/if}
        <ProFaq nativeLang={settings.nativeLang} />
      </div>
  {/if}
  <ProSignIn
    bind:this={signInDialog}
    nativeLang={settings.nativeLang}
    title={signInTitle}
    planLabel={signInPlanLabel}
    bind:email={proEmailInput}
    bind:code={proCodeInput}
    codeSent={proCodeSent}
    expiresMins={proCodeExpiresMins}
    devCode={proDevCodeHint}
    request={proSigningIn}
    error={proSignInError}
    resendAt={proResendAt}
    onSend={() => void handleProStartMagicLogin()}
    onVerify={() => void handleProVerifyMagicLogin()}
    onEditEmail={resetProSignInForm}
    onClose={closeSignIn}
  />
</main>

<style>
  :global(:root) {
    --paper: #faf8f4;
    --surface: #f2efe8;
    --surface-strong: #e8e3d9;
    --white: #ffffff;
    --ink: #16181d;
    --ink-soft: #3d4350;
    --muted: #636b7a;
    --cobalt: #2362d1;
    --cobalt-deep: #1a4faf;
    --cobalt-pale: #eaf1ff;
    --ochre: #b56910;
    --ochre-ink: #8c4f08;
    --ochre-pale: #fef2e1;
    --obsidian: #12151d;
    --obsidian-raised: #1a1f2b;
    --line: rgba(22, 24, 29, 0.09);
    --line-strong: rgba(22, 24, 29, 0.16);

    --inlay-bg: var(--paper);
    --inlay-surface: var(--white);
    --inlay-surface-subtle: var(--surface);
    --inlay-ink: var(--ink);
    --inlay-ink-soft: var(--ink-soft);
    --inlay-ink-muted: var(--muted);
    --inlay-border: var(--line);
    --inlay-border-strong: var(--line-strong);
    --inlay-cobalt: var(--cobalt);
    --inlay-cobalt-deep: var(--cobalt-deep);
    --inlay-cobalt-pale: var(--cobalt-pale);
    --inlay-cobalt-text: var(--cobalt);
    --inlay-amber: var(--ochre);
    --inlay-amber-text: var(--ochre-ink);
    --inlay-amber-soft: var(--ochre-pale);
    --inlay-danger: #b91c1c;
    --inlay-danger-soft: rgba(185, 28, 28, 0.08);
    --inlay-focus: var(--cobalt);
    color-scheme: light dark;
  }

  @media (prefers-color-scheme: dark) {
    :global(:root) {
      --inlay-bg: var(--obsidian);
      --inlay-surface: var(--obsidian-raised);
      --inlay-surface-subtle: #222836;
      --inlay-ink: #f3f5f8;
      --inlay-ink-soft: #cbd2de;
      --inlay-ink-muted: #9aa3b2;
      --inlay-border: rgba(255, 255, 255, 0.1);
      --inlay-border-strong: rgba(255, 255, 255, 0.17);
      --inlay-cobalt: #3b82f6;
      --inlay-cobalt-deep: #2563eb;
      --inlay-cobalt-pale: rgba(59, 130, 246, 0.18);
      --inlay-cobalt-text: #82aef9;
      --inlay-amber: #ffc466;
      --inlay-amber-text: #ffc466;
      --inlay-amber-soft: rgba(255, 196, 102, 0.14);
      --inlay-danger: #fca5a5;
      --inlay-danger-soft: rgba(248, 113, 113, 0.14);
      --inlay-focus: #60a5fa;
    }
  }

  :global(body) {
    margin: 0;
    background: var(--inlay-bg);
    color: var(--inlay-ink);
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", "PingFang SC",
      "Noto Sans SC", sans-serif;
    font-size: 14px;
    line-height: 1.5;
    text-rendering: optimizeLegibility;
    -webkit-font-smoothing: antialiased;
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  .options-page {
    max-width: 900px;
    margin: 0 auto;
    padding: 28px 20px 56px;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 18px;
  }

  .page-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  .brand-lockup {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .page-title {
    margin: 0;
    font-family: "SF Pro Display", -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC",
      sans-serif;
    font-size: 22px;
    font-weight: 720;
    letter-spacing: -0.025em;
  }

  .subtitle {
    margin: 0;
    font-size: 13px;
    color: var(--inlay-ink-muted);
  }

  .summary-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 7px;
  }

  .pill {
    appearance: none;
    padding: 5px 12px;
    border-radius: 999px;
    font-size: 12.5px;
    font-weight: 600;
    background: var(--inlay-surface);
    color: var(--inlay-ink);
    border: 1px solid var(--inlay-border);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .pill-interactive {
    cursor: pointer;
    transition: background-color 140ms ease, border-color 140ms ease, transform 120ms ease;
  }

  .pill-interactive:hover {
    border-color: var(--inlay-cobalt);
    background: var(--inlay-cobalt-pale);
  }

  .pill-selected {
    border-color: var(--inlay-cobalt);
    box-shadow: 0 0 0 1px var(--inlay-cobalt);
  }

  .pill-due {
    color: var(--inlay-amber-text);
    background: var(--inlay-amber-soft);
    border-color: rgba(181, 105, 16, 0.34);
  }

  .pill-due:hover {
    border-color: var(--inlay-amber);
    background: var(--inlay-amber-soft);
  }

  .pill-guide {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    cursor: pointer;
    color: var(--inlay-cobalt-text);
    border-color: rgba(35, 98, 209, 0.28);
    transition: background-color 140ms ease, border-color 140ms ease;
  }

  .pill-guide:hover {
    background: var(--inlay-cobalt-pale);
    border-color: var(--inlay-cobalt);
  }

  .tab-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    border-bottom: 1px solid var(--inlay-border);
    padding-bottom: 10px;
  }

  .tab-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 7px;
    background: transparent;
    color: var(--inlay-ink-muted);
    border: 1px solid transparent;
    border-radius: 10px;
    padding: 8px 14px;
    font-size: 13.5px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    transition: background-color 140ms ease, color 140ms ease, border-color 140ms ease;
  }

  .tab-btn:hover {
    color: var(--inlay-ink);
    background: var(--inlay-surface-subtle);
  }

  .tab-active {
    background: var(--inlay-cobalt-pale);
    color: var(--inlay-cobalt-text);
    border-color: rgba(35, 98, 209, 0.32);
  }

  .stack {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .panel {
    background: var(--inlay-surface);
    border: 1px solid var(--inlay-border);
    border-radius: 14px;
    padding: 22px;
    box-shadow: 0 1px 3px rgba(22, 24, 29, 0.04);
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .panel-compact {
    padding: 18px 22px;
    gap: 12px;
  }

  .panel-title {
    margin: 0;
    font-family: "SF Pro Display", -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC",
      sans-serif;
    font-size: 17px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }

  .muted {
    margin: 0;
    font-size: 13px;
    color: var(--inlay-ink-muted);
  }

  .hint {
    margin: 0;
    font-size: 12px;
    color: var(--inlay-ink-muted);
  }

  .profile-grid,
  .form-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr));
    gap: 14px;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  label,
  .field-label-text {
    font-size: 13px;
    font-weight: 600;
    color: var(--inlay-ink-soft);
  }

  .label-optional {
    font-weight: 500;
    color: var(--inlay-ink-muted);
  }

  input[type='text'],
  input[type='password'],
  input[type='url'],
  input[type='search'],
  select,
  textarea {
    width: 100%;
    box-sizing: border-box;
    padding: 8px 11px;
    border-radius: 10px;
    border: 1px solid var(--inlay-border-strong);
    background: var(--inlay-bg);
    color: var(--inlay-ink);
    font-size: 13.5px;
    font-family: inherit;
  }

  .inline-action {
    display: flex;
    gap: 8px;
    align-items: center;
  }

  .inline-row {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .row-between {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .row-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 9px;
    margin-top: 2px;
  }

  .level-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 7px;
  }

  .level-pill {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 7px 13px;
    border-radius: 999px;
    border: 1px solid var(--inlay-border-strong);
    background: var(--inlay-bg);
    color: var(--inlay-ink-soft);
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
  }

  .level-pill:hover:not(:disabled):not(.level-pill-active) {
    border-color: var(--inlay-cobalt);
    color: var(--inlay-ink);
  }

  .level-pill-active {
    background: var(--inlay-cobalt);
    border-color: var(--inlay-cobalt);
    color: #ffffff;
  }

  .level-pill:disabled {
    opacity: 0.65;
    cursor: progress;
  }

  .inline-status {
    margin: 2px 0 0;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--inlay-cobalt-text);
  }

  .compact-badge {
    padding: 1px 7px;
    border-radius: 999px;
    font-size: 11.5px;
    font-weight: 600;
    background: var(--inlay-surface);
    border: 1px solid var(--inlay-border);
    color: var(--inlay-ink-muted);
    font-variant-numeric: tabular-nums;
  }

  .vocab-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .toolbar-right {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    flex: 1;
    justify-content: flex-end;
    min-width: 240px;
  }

  .search-box {
    position: relative;
    display: flex;
    align-items: center;
    max-width: 260px;
    width: 100%;
  }

  .search-icon {
    position: absolute;
    left: 10px;
    display: inline-flex;
    color: var(--inlay-ink-muted);
    pointer-events: none;
  }

  .search-input {
    padding-left: 32px !important;
  }

  .tab-count {
    margin-left: 5px;
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
    opacity: 0.85;
  }

  .drawer-card {
    padding: 16px;
    border-radius: 12px;
    border: 1px solid var(--inlay-border-strong);
    background: var(--inlay-bg);
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .subfilter-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .filter-pill {
    appearance: none;
    padding: 5px 12px;
    border-radius: 999px;
    border: 1px solid var(--inlay-border-strong);
    background: var(--inlay-bg);
    color: var(--inlay-ink-soft);
    font-size: 12.5px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    cursor: pointer;
    transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
  }

  .filter-pill-active {
    background: var(--inlay-cobalt-pale);
    border-color: rgba(35, 98, 209, 0.35);
    color: var(--inlay-cobalt-text);
  }

  .vocab-state,
  .empty-state {
    padding: 24px 16px;
    border-radius: 12px;
    border: 1px dashed var(--inlay-border-strong);
    background: var(--inlay-bg);
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: 10px;
  }

  .vocab-list {
    list-style: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .vocab-row {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: flex-start;
    gap: 12px;
    padding: 12px 14px;
    border-radius: 12px;
    background: var(--inlay-surface-subtle);
    border: 1px solid var(--inlay-border);
  }

  .vocab-row-compact {
    align-items: center;
    padding: 10px 14px;
  }

  .vocab-row-main {
    min-width: 0;
    flex: 1 1 260px;
  }

  .vocab-row-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 7px;
  }

  .vocab-lemma {
    font-size: 16px;
    font-weight: 700;
    color: var(--inlay-ink);
  }

  .vocab-reading {
    font-size: 13px;
    font-weight: 500;
    color: var(--inlay-ink-muted);
  }

  .vocab-gloss {
    margin: 3px 0 0;
    font-size: 13.5px;
    color: var(--inlay-ink-soft);
  }

  .vocab-row-head .vocab-gloss {
    margin: 0;
  }

  .vocab-row-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    flex-shrink: 0;
  }

  .status-badge {
    font-size: 11.5px;
    font-weight: 600;
    padding: 1px 8px;
    border-radius: 999px;
    background: var(--inlay-surface);
    border: 1px solid var(--inlay-border);
    color: var(--inlay-ink-muted);
    font-variant-numeric: tabular-nums;
  }

  .status-badge-due {
    color: var(--inlay-amber-text);
    background: var(--inlay-amber-soft);
    border-color: rgba(181, 105, 16, 0.34);
  }

  .host-tag {
    font-size: 11.5px;
    padding: 1px 8px;
    border-radius: 999px;
    border: 1px solid var(--inlay-border);
    background: var(--inlay-surface);
    color: var(--inlay-ink-muted);
  }

  .saved-target {
    margin: 4px 0 2px;
    font-size: 14px;
    color: var(--inlay-ink);
  }

  .saved-source {
    margin: 0;
    font-size: 12.5px;
    color: var(--inlay-ink-muted);
  }

  .load-more-row {
    display: flex;
    justify-content: center;
    padding-top: 4px;
  }

  .btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 8px 14px;
    border-radius: 10px;
    border: 1px solid var(--inlay-border-strong);
    background: var(--inlay-surface-subtle);
    color: var(--inlay-ink);
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    transition: background-color 140ms ease, border-color 140ms ease;
  }

  .btn:hover:not(:disabled) {
    border-color: var(--inlay-cobalt-text);
  }

  .btn-icon-only {
    padding: 8px 10px;
    flex-shrink: 0;
  }

  .btn-primary {
    background: var(--inlay-cobalt);
    border-color: var(--inlay-cobalt);
    color: #ffffff;
  }

  .btn-primary:hover:not(:disabled) {
    background: var(--inlay-cobalt-deep);
    border-color: var(--inlay-cobalt-deep);
  }

  .btn-outline-primary {
    background: var(--inlay-cobalt-pale);
    border-color: rgba(35, 98, 209, 0.35);
    color: var(--inlay-cobalt-text);
  }

  .btn-outline-primary:hover:not(:disabled) {
    border-color: var(--inlay-cobalt);
  }

  .btn-sm {
    padding: 5px 10px;
    font-size: 12px;
  }

  .btn-danger-outline {
    background: transparent;
    border-color: rgba(185, 28, 28, 0.38);
    color: var(--inlay-danger);
  }

  .btn:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .toast {
    padding: 10px 14px;
    border-radius: 12px;
    background: var(--inlay-cobalt-pale);
    border: 1px solid rgba(35, 98, 209, 0.32);
    color: var(--inlay-ink);
    font-size: 13.5px;
    font-weight: 600;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  .toast-undo {
    background: var(--inlay-amber-soft);
    border-color: rgba(181, 105, 16, 0.35);
    color: var(--inlay-ink);
  }

  .banner {
    padding: 10px 14px;
    border-radius: 12px;
    font-size: 13px;
  }

  .banner-ok {
    background: var(--inlay-cobalt-pale);
    border: 1px solid rgba(35, 98, 209, 0.32);
    color: var(--inlay-ink);
  }

  .banner-error {
    background: var(--inlay-danger-soft);
    border: 1px solid var(--inlay-danger);
    color: var(--inlay-danger);
  }

  .banner-neutral {
    background: var(--inlay-surface-subtle);
    border: 1px solid var(--inlay-border);
    color: var(--inlay-ink);
  }

  .backup-confirm-banner {
    background: var(--inlay-amber-soft);
    border: 1px solid rgba(181, 105, 16, 0.35);
    color: var(--inlay-ink);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .backup-confirm-text {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .backup-confirm-text .inline-row {
    color: var(--inlay-amber-text);
  }

  .backup-confirm-text .muted {
    color: var(--inlay-ink-soft);
  }

  .anki-details summary {
    list-style: none;
    cursor: pointer;
  }

  .anki-details summary::-webkit-details-marker {
    display: none;
  }

  .anki-summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .anki-summary-title {
    font-family: "SF Pro Display", -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC",
      sans-serif;
    font-size: 16px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }

  .badge-chip-pro {
    background: var(--inlay-sage-soft);
    border-color: rgba(22, 124, 107, 0.35);
    color: var(--inlay-sage-text);
  }

  .pro-links-row {
    display: flex;
    flex-wrap: wrap;
    gap: 14px;
    margin-top: 8px;
  }

  .text-link-btn {
    appearance: none;
    border: 0;
    background: none;
    padding: 0;
    color: var(--inlay-cobalt-text);
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
    text-decoration: underline;
    text-underline-offset: 2px;
  }




  .confirm-bar {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-top: 10px;
    padding: 10px 12px;
    border-radius: 10px;
    border: 1px solid rgba(185, 28, 28, 0.35);
    background: var(--inlay-danger-soft);
    font-size: 12.5px;
  }

  .pro-source-nudge {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px 16px;
    padding: 13px 15px;
    border-radius: 12px;
    border: 1px solid var(--inlay-border);
    background: var(--inlay-surface);
  }

  .pro-source-text {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: min(240px, 100%);
    flex: 1 1 240px;
  }

  .pro-source-text strong {
    font-size: 14px;
    color: var(--inlay-ink);
  }

  .pro-source-eyebrow {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--inlay-ink-soft);
  }

  .pearl {
    display: inline-block;
    flex-shrink: 0;
    width: 7px;
    height: 7px;
    border-radius: 999px;
    background: radial-gradient(circle at 34% 30%, #ffffff 0%, #f3eff8 28%, #d9d4e6 62%, #b9bfd3 100%);
    box-shadow: 0 0 0 0.5px rgba(22, 24, 29, 0.14), 0 1px 1.5px rgba(22, 24, 29, 0.2);
  }

  .pro-source-active {
    color: var(--inlay-cobalt-text);
  }

  .ai-mode-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr));
    gap: 10px;
  }

  .ai-mode-card {
    appearance: none;
    text-align: left;
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 13px 15px;
    border-radius: 12px;
    border: 1px solid var(--inlay-border-strong);
    background: var(--inlay-surface-subtle);
    color: var(--inlay-ink);
    cursor: pointer;
    transition: border-color 140ms ease, background-color 140ms ease, box-shadow 140ms ease;
  }

  .ai-mode-card:hover:not(.ai-mode-card-active) {
    border-color: var(--inlay-cobalt);
  }

  .ai-mode-card-active {
    border-color: var(--inlay-cobalt);
    background: var(--inlay-cobalt-pale);
    box-shadow: 0 0 0 1px var(--inlay-cobalt);
  }

  .ai-mode-head {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: 14px;
    color: var(--inlay-ink);
  }

  .provider-stack {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .provider-card {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 16px;
    border-radius: 14px;
    border: 1px solid var(--inlay-border-strong);
    background: var(--inlay-surface-subtle);
    transition: border-color 140ms ease, background-color 140ms ease;
  }

  .provider-title {
    margin: 0 0 3px;
    font-size: 15.5px;
    font-weight: 700;
  }

  .badge-chip {
    font-size: 11.5px;
    font-weight: 600;
    padding: 2px 9px;
    border-radius: 999px;
    border: 1px solid var(--inlay-border-strong);
    background: var(--inlay-surface);
    color: var(--inlay-ink-soft);
  }

  .badge-muted {
    color: var(--inlay-ink-muted);
  }

  .badge-chip-pro {
    background: var(--inlay-cobalt-pale);
    border-color: rgba(35, 98, 209, 0.28);
    color: var(--inlay-cobalt-text);
  }

  .free-cloud-card {
    padding: 11px 13px;
    border-radius: 10px;
    border: 1px solid var(--inlay-border-strong);
    background: var(--inlay-surface);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }





  .account-pill {
    max-width: min(62vw, 300px);
  }

  .account-pill span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .text-link-danger {
    color: var(--inlay-danger);
  }

  .text-link-btn:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .pro-account-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 16px;
  }

  .pro-status-head {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .pro-status-icon {
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    flex-shrink: 0;
    border-radius: 10px;
    background: var(--inlay-cobalt-pale);
    color: var(--inlay-cobalt-text);
  }

  .pro-status-text {
    display: grid;
    gap: 2px;
    min-width: 0;
  }

  .pro-status-text .muted {
    overflow-wrap: anywhere;
  }

  .pro-facts {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr));
    gap: 12px;
    margin: 0;
  }

  .pro-facts > div {
    padding: 12px 14px;
    border-radius: 10px;
    background: var(--inlay-surface-subtle);
    border: 1px solid var(--inlay-border);
  }

  .pro-facts dt {
    font-size: 11.5px;
    font-weight: 650;
    color: var(--inlay-ink-muted);
  }

  .pro-facts dd {
    display: grid;
    gap: 8px;
    margin: 4px 0 0;
    font-size: 13.5px;
    font-weight: 600;
  }

  .pro-facts progress {
    width: 100%;
    height: 6px;
    accent-color: var(--inlay-cobalt);
  }

  .pro-status-foot {
    padding-top: 12px;
    border-top: 1px solid var(--inlay-border);
  }

  .pro-strip-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px 16px;
  }

  .pro-strip-who {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .pro-strip-email {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 13.5px;
    font-weight: 600;
  }

  .pro-offer-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
  }

  .pro-compare {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--inlay-cobalt-text);
  }

  .pro-offer-features {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: 13.5px;
  }

  .pro-offer-features li {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .pro-offer-features :global(svg) {
    flex-shrink: 0;
    color: var(--inlay-cobalt);
  }

  .pro-byok-note {
    align-items: flex-start;
  }

  .pro-trial {
    padding-top: 12px;
    border-top: 1px solid var(--inlay-border);
  }

  .pro-trial .hint {
    margin-top: 4px;
  }

  .pro-trial-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 12px;
    font-size: 13.5px;
  }

  .source-panel {
    gap: 0;
  }

  .source-summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    list-style: none;
    cursor: pointer;
  }

  .source-summary::-webkit-details-marker {
    display: none;
  }

  .source-summary:focus-visible {
    outline: 2px solid var(--inlay-focus);
    outline-offset: 4px;
    border-radius: 6px;
  }

  .source-summary-text {
    display: grid;
    gap: 4px;
  }

  .source-summary :global(.source-chevron) {
    flex-shrink: 0;
    color: var(--inlay-ink-muted);
    transition: transform 140ms ease;
  }

  .source-panel[open] .source-summary :global(.source-chevron) {
    transform: rotate(180deg);
  }

  .source-body {
    display: flex;
    flex-direction: column;
    gap: 14px;
    margin-top: 16px;
    padding-top: 16px;
    border-top: 1px solid var(--inlay-border);
  }

  .saved-keys-block {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding-top: 14px;
    border-top: 1px solid var(--inlay-border);
  }

  .free-verify-btn {
    align-self: flex-start;
    margin-top: 4px;
  }

  .free-verified {
    margin-top: 4px;
    color: var(--inlay-ink-soft);
  }

  .pro-awaiting {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 12px;
  }

  .segmented-toggle {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 4px;
    padding: 4px;
    border-radius: 12px;
    border: 1px solid var(--inlay-border-strong);
    background: var(--inlay-surface-subtle);
    align-self: flex-start;
  }

  .segmented-option {
    appearance: none;
    display: inline-flex;
    align-items: center;
    padding: 7px 13px;
    border-radius: 8px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--inlay-ink-soft);
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    transition: background-color 140ms ease, color 140ms ease, border-color 140ms ease;
  }

  .segmented-option:hover:not(.segmented-option-active) {
    color: var(--inlay-ink);
  }

  .segmented-option-active {
    background: var(--inlay-cobalt);
    border-color: var(--inlay-cobalt);
    color: #ffffff;
  }

  .test-result-body {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .check-breakdown {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .check-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 9px;
    border-radius: 8px;
    font-size: 12px;
    background: var(--inlay-surface);
    border: 1px solid var(--inlay-border-strong);
  }

  .check-pill-ok {
    border-color: rgba(35, 98, 209, 0.35);
  }

  .check-pill-info {
    border-style: dashed;
  }

  .saved-keys {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
  }

  .saved-key-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 9px 0;
    font-size: 13.5px;
    border-top: 1px solid var(--inlay-border);
  }

  .saved-key-row:first-child {
    border-top: none;
  }

  .test-detail {
    font-size: 12.5px;
    opacity: 0.92;
  }

  .advanced-box {
    border: 1px solid var(--inlay-border);
    border-radius: 12px;
    padding: 10px 14px;
    background: var(--inlay-surface-subtle);
  }

  .advanced-box summary {
    cursor: pointer;
    font-size: 13px;
    font-weight: 600;
    color: var(--inlay-ink-soft);
  }

  .paused-status {
    margin: -4px 0 0;
    font-size: 12.5px;
    color: var(--inlay-ink-muted);
    min-height: 1.4em;
  }

  .paused-status-hit {
    color: var(--inlay-cobalt);
    font-weight: 600;
  }

  .paused-list {
    list-style: none;
    margin: 0;
    padding: 0 12px;
    max-height: 320px;
    overflow-y: auto;
    border: 1px solid var(--inlay-border);
    border-radius: 12px;
    background: var(--inlay-surface-subtle);
  }

  .paused-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 0;
    border-top: 1px solid var(--inlay-border);
    font-size: 13.5px;
  }

  .paused-row:first-child {
    border-top: none;
  }

  .paused-row-hit .paused-host {
    color: var(--inlay-cobalt);
    font-weight: 600;
  }

  .paused-host {
    overflow-wrap: anywhere;
  }

  .row-remove {
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: none;
    background: none;
    color: var(--inlay-ink-muted);
    cursor: pointer;
    padding: 6px;
    margin: -4px -6px -4px 0;
    border-radius: 999px;
  }

  .row-remove:disabled {
    cursor: default;
    opacity: 0.5;
  }

  .row-remove:hover {
    color: var(--inlay-ink);
  }

  :global(.spin) {
    animation: inlay-spin 0.9s linear infinite;
  }

  .skeleton-list {
    list-style: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .skeleton-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 14px;
    border-radius: 10px;
    border: 1px solid var(--inlay-border);
    background: var(--inlay-surface);
  }

  .skeleton-bar {
    display: block;
    height: 12px;
    border-radius: 6px;
    background: var(--inlay-surface-subtle);
    animation: inlay-pulse 1.4s ease-in-out infinite;
  }

  .skeleton-bar-title {
    width: 34%;
    height: 16px;
  }

  .skeleton-bar-wide {
    width: 72%;
  }

  .skeleton-bar-mid {
    width: 52%;
  }

  .skeleton-bar-chip {
    width: 68px;
    height: 22px;
    border-radius: 999px;
  }

  @keyframes inlay-pulse {
    0%,
    100% {
      opacity: 0.55;
    }
    50% {
      opacity: 1;
    }
  }

  @keyframes inlay-spin {
    from {
      transform: rotate(0deg);
    }
    to {
      transform: rotate(360deg);
    }
  }

  button:focus-visible,
  input:focus-visible,
  select:focus-visible,
  textarea:focus-visible {
    outline: 2px solid var(--inlay-focus);
    outline-offset: 2px;
  }

  @media (prefers-reduced-motion: reduce) {
    .tab-btn,
    .btn,
    .pill-interactive,
    .level-pill,
    .provider-card,
    .segmented-option,
    .filter-pill {
      transition: none;
    }
    .skeleton-bar {
      animation: none;
    }
    :global(.spin) {
      animation: none;
    }
  }
</style>
