<script lang="ts">
  import InlayMark from '../shared/InlayMark.svelte';
  import { onMount } from 'svelte';
  import { getProCopy } from '../shared/pro-copy.js';
  import { getUiCopy } from '../shared/i18n.js';
  import { FILLED_ICONS, ICON_PATHS, type IconName } from '../shared/icons.js';
  import {
    defaultLevelForTarget,
    defaultReadingModeForTarget,
    getProficiencyLevels,
    hasReadingGuide,
    TARGET_LANGUAGE_OPTIONS,
    targetLangShortTag,
  } from '../shared/languages.js';
  import {
    BYOK_PROVIDER_PRESETS,
    CLOUD_SESSION_STORAGE_KEY,
    deepModesNeedPro,
    DEFAULT_SETTINGS,
    getSettings,
    isHostDisabled,
    saveSettings,
    usesInlayCloud,
  } from '../shared/settings.js';
  import type {
    BlockTransformError,
    DashboardStatePayload,
    ExtensionMessage,
    ExtensionResponse,
    ImmersionDepth,
    InlaySkipReason,
    LlmProvider,
    PinyinMode,
    ProficiencyLevel,
    ProviderMode,
    Settings,
    SourceLang,
    TargetLang,
    TranslationStyle,
  } from '../shared/types.js';

  interface TabPingStatus {
    hostname: string;
    pageLang: SourceLang | null;
    activeBlocks: number;
    lastError: BlockTransformError | null;
    offlineFallback: 'daily_quota' | null;
    skipReason?: InlaySkipReason;
    reachable: boolean;
  }

  let settings = $state<Settings>({ ...DEFAULT_SETTINGS });
  let dashboard = $state<DashboardStatePayload | null>(null);
  let tabId = $state<number | null>(null);
  let tabStatus = $state<TabPingStatus>({
    hostname: '',
    pageLang: null,
    activeBlocks: 0,
    lastError: null,
    offlineFallback: null,
    reachable: false,
  });
  let loading = $state(true);
  let bannerError = $state<string | null>(null);
  let retrying = $state(false);
  let offeredDepth = $state<ImmersionDepth | null>(null);

  // Onboarding state
  let onboardTarget = $state<TargetLang>('zh');
  let onboardLevel = $state<ProficiencyLevel>('hsk2');
  let onboardProvider = $state<ProviderMode>('byok');
  let onboardApiKey = $state('');
  let onboardSaving = $state(false);

  const ui = $derived(getUiCopy(settings.nativeLang));
  const proCopy = $derived(getProCopy(settings.nativeLang));
  const needsOnboarding = $derived(
    !loading && !settings.onboardingComplete && settings.level === 'none',
  );
  const hostPaused = $derived(
    tabStatus.hostname.length > 0 && isHostDisabled(tabStatus.hostname, settings.disabledHosts),
  );
  const errorGuidance = $derived(
    tabStatus.lastError ? ui.toast.byCode[tabStatus.lastError.code] : null,
  );
  const errorDetailText = $derived.by(() => {
    const err = tabStatus.lastError;
    if (!err) return '';
    if (err.code === 'rate_limited') {
      if (typeof err.retryAfterMs === 'number' && err.retryAfterMs > 60_000) {
        return ui.toast.dailyLimitDetail;
      }
      const base = errorGuidance?.detail ?? err.message;
      if (typeof err.retryAfterMs === 'number' && err.retryAfterMs > 0) {
        const secs = Math.max(1, Math.ceil(err.retryAfterMs / 1000));
        return `${base} ${ui.toast.waitHint(secs)}`;
      }
      return base;
    }
    return errorGuidance?.detail ?? err.message;
  });
  const zeroBlocksReasonText = $derived.by(() => {
    if (!tabStatus.reachable || tabStatus.activeBlocks > 0 || tabStatus.lastError || hostPaused) {
      return null;
    }
    if (!settings.enabled || tabStatus.skipReason === 'disabled') {
      return ui.popup.globallyPaused;
    }
    switch (tabStatus.skipReason) {
      case 'onboarding_needed':
        return ui.popup.onboardingNeeded;
      case 'unsupported_lang':
        return ui.popup.unsupportedLang;
      case 'host_paused':
        return null;
      case 'no_eligible_blocks':
      default:
        return ui.popup.noEligibleBlocks;
    }
  });
  const trialRemaining = $derived(dashboard?.trialImmerseRemaining ?? 0);
  const showManagedFreeNotice = $derived(isLockedDepth(offeredDepth ?? settings.depth));
  /** Signed-out readers may still have the one-time Sentence trial; the server decides on sign-in. */
  const canOfferTrial = $derived(
    (offeredDepth ?? settings.depth) === 3 && dashboard?.trialImmerseRemaining === undefined,
  );

  /** Unknown until the dashboard loads: the background still refuses a locked depth on its own. */
  function isLockedDepth(depth: ImmersionDepth): boolean {
    return dashboard !== null && deepModesNeedPro(settings) && dashboard.cloudTier !== 'paid' &&
      (depth === 4 || (depth === 3 && trialRemaining === 0));
  }

  const depthButtons: HTMLButtonElement[] = [];

  /** Closing the gate removes the focused button, so focus goes back to the depth that opened it. */
  function closeProGate(): void {
    const depth = offeredDepth;
    offeredDepth = null;
    if (depth !== null) depthButtons[depth]?.focus();
  }

  const levelBadgeText = $derived(
    formatLevelBadge(settings.targetLang, settings.level, ui.popup.customLevel, ui.options.beginnerPresetLabel),
  );
  const onboardPresets = $derived([
    { value: 'beginner' as ProficiencyLevel, label: ui.options.beginnerPresetLabel },
    ...getProficiencyLevels(onboardTarget),
  ]);
  /** Quick setup keys the translation LLM already chosen, else Gemini. */
  const onboardLlm = $derived<LlmProvider>(
    settings.translationProvider === 'inlay_cloud' ? 'gemini' : settings.translationProvider,
  );
  const onboardByokPreset = $derived(BYOK_PROVIDER_PRESETS[onboardLlm]);

  function formatLevelBadge(
    lang: TargetLang,
    lvl: ProficiencyLevel,
    customLabel: string,
    beginnerLabel: string,
  ): string {
    const langTag = targetLangShortTag(lang);
    if (lvl === 'none') return `${langTag} · ${customLabel}`;
    if (lvl === 'beginner') return `${langTag} · ${beginnerLabel}`;
    return `${langTag} · ${lvl.toUpperCase().replace('_', ' ')}`;
  }

  async function sendBg<T extends ExtensionMessage['type']>(
    message: Extract<ExtensionMessage, { type: T }>,
  ): Promise<ExtensionResponse<T>> {
    return (await chrome.runtime.sendMessage(message)) as ExtensionResponse<T>;
  }

  async function refreshTabStatus(): Promise<void> {
    try {
      const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!active?.id) {
        return;
      }
      tabId = active.id;
      let hostname = '';
      if (active.url) {
        try {
          hostname = new URL(active.url).hostname;
        } catch {
          hostname = '';
        }
      }
      try {
        const ping = (await chrome.tabs.sendMessage(active.id, {
          type: 'INLAY_PING',
        })) as
          | {
              ok: boolean;
              hostname: string;
              pageLang: SourceLang | null;
              activeBlocks: number;
              lastError: BlockTransformError | null;
              offlineFallback?: 'daily_quota' | null;
              skipReason?: InlaySkipReason;
            }
          | undefined;

        if (ping?.ok) {
          tabStatus = {
            hostname: ping.hostname || hostname,
            pageLang: ping.pageLang,
            activeBlocks: ping.activeBlocks,
            lastError: ping.lastError,
            offlineFallback: ping.offlineFallback ?? null,
            ...(ping.skipReason !== undefined ? { skipReason: ping.skipReason } : {}),
            reachable: true,
          };
          return;
        }
      } catch {
        // Content script not injected (e.g. chrome:// or extension gallery)
      }
      tabStatus = {
        hostname,
        pageLang: null,
        activeBlocks: 0,
        lastError: null,
        offlineFallback: null,
        reachable: false,
      };
    } catch {
      // Ignore tab query failure in non-tab contexts
    }
  }

  async function refreshDashboard(): Promise<void> {
    try {
      const res = await sendBg({
        type: 'GET_DASHBOARD_STATE',
        payload: { targetLang: settings.targetLang },
      });
      if (res.ok) {
        dashboard = res.data;
      }
    } catch {
      // Background may still be waking up
    }
  }

  onMount(() => {
    void (async () => {
      try {
        settings = await getSettings();
        onboardTarget = settings.targetLang;
        onboardLevel =
          settings.level !== 'none' ? settings.level : defaultLevelForTarget(settings.targetLang);
        onboardProvider = usesInlayCloud(settings) ? 'managed_free' : 'byok';
        await Promise.all([refreshDashboard(), refreshTabStatus()]);
      } catch {
        bannerError = ui.popup.loadError;
      } finally {
        loading = false;
      }
    })();

    const onStorageChanged: Parameters<typeof chrome.storage.onChanged.addListener>[0] = (
      changes,
      areaName,
    ) => {
      if (areaName !== 'local' || !changes[CLOUD_SESSION_STORAGE_KEY]) {
        return;
      }
      void refreshDashboard();
      if (
        tabStatus.lastError?.action === 'verify_human' ||
        tabStatus.lastError?.action === 'upgrade_pro'
      ) {
        void handleRetryTab();
      }
    };
    chrome.storage?.onChanged?.addListener(onStorageChanged);
    return () => {
      chrome.storage?.onChanged?.removeListener(onStorageChanged);
    };
  });

  async function patchSettings(patch: Partial<Settings>): Promise<void> {
    bannerError = null;
    try {
      settings = await saveSettings(patch);
    } catch {
      bannerError = ui.popup.saveSettingsError;
    }
  }

  async function toggleGlobalEnabled(): Promise<void> {
    await patchSettings({ enabled: !settings.enabled });
  }

  async function toggleSitePause(): Promise<void> {
    const host = tabStatus.hostname.trim().toLowerCase();
    if (!host) return;
    const next = hostPaused
      ? settings.disabledHosts.filter(
          (entry) =>
            entry.trim().toLowerCase() !== host && !host.endsWith(`.${entry.trim().toLowerCase()}`),
        )
      : [...settings.disabledHosts, host];
    await patchSettings({ disabledHosts: next });
  }

  async function setDepth(depth: ImmersionDepth): Promise<void> {
    if (isLockedDepth(depth)) {
      offeredDepth = depth;
      return;
    }
    offeredDepth = null;
    await patchSettings({ depth });
  }

  async function setStyle(style: TranslationStyle): Promise<void> {
    await patchSettings({ style });
  }

  async function setReadingMode(readingMode: PinyinMode): Promise<void> {
    await patchSettings({ readingMode });
  }

  type AmountLevel = 'light' | 'balanced' | 'heavy';
  const AMOUNT_DENSITY: Record<AmountLevel, number> = {
    light: 3,
    balanced: 8,
    heavy: 20,
  };
  const activeAmountLevel = $derived<AmountLevel>(
    settings.densityPercent <= 5 ? 'light' : settings.densityPercent <= 13 ? 'balanced' : 'heavy',
  );

  async function setAmountLevel(level: AmountLevel): Promise<void> {
    await patchSettings({ densityPercent: AMOUNT_DENSITY[level] });
  }

  function openDueVocab(): void {
    const url = chrome.runtime.getURL('options.html#vocab-study');
    if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
      void chrome.tabs.create({ url });
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  async function handleRetryTab(): Promise<void> {
    if (tabId === null || retrying) return;
    retrying = true;
    try {
      await chrome.tabs.sendMessage(tabId, { type: 'INLAY_RETRY' });
      await refreshTabStatus();
    } catch {
      bannerError = ui.popup.reloadTabError;
    } finally {
      retrying = false;
    }
  }

  function openOptions(): void {
    void chrome.runtime.openOptionsPage();
  }

  /** `trial` and `upgrade-*` ask the settings page to start that step as soon as it opens. */
  type SettingsHash = 'pro' | 'ai-byok' | 'trial' | 'upgrade-annual' | 'upgrade-monthly';

  function openSettingsTab(hash: SettingsHash): void {
    const url = chrome.runtime.getURL(`options.html#${hash}`);
    void chrome.tabs.create({ url });
  }

  async function handleVerifyHuman(): Promise<void> {
    bannerError = null;
    try {
      const res = await sendBg({ type: 'OPEN_CLOUD_TURNSTILE' });
      if (!res.ok) {
        bannerError = res.error.message;
      }
    } catch {
      bannerError = ui.popup.loadError;
    }
  }

  function openOnboardingGuide(): void {
    const url = chrome.runtime.getURL('onboarding.html');
    if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
      void chrome.tabs.create({ url });
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  function handleOnboardTargetChange(lang: TargetLang): void {
    onboardTarget = lang;
    if (onboardLevel !== 'beginner') onboardLevel = defaultLevelForTarget(lang);
  }

  async function completeOnboarding(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (onboardSaving) return;
    onboardSaving = true;
    bannerError = null;
    try {
      const presetRes = await sendBg({
        type: 'APPLY_LEVEL_PRESET',
        payload: { targetLang: onboardTarget, level: onboardLevel },
      });
      if (!presetRes.ok) {
        bannerError = presetRes.error.message;
        return;
      }
      const trimmedKey = onboardApiKey.trim();
      settings = await saveSettings({
        enabled: true,
        targetLang: onboardTarget,
        level: onboardLevel,
        readingMode: defaultReadingModeForTarget(onboardTarget),
        ...(onboardProvider === 'managed_free'
          ? { wordSenseProvider: 'inlay_cloud' as const, translationProvider: 'inlay_cloud' as const }
          : {
              // Gemini keys also unlock Gemini Decisions, the cheaper word-sense model.
              wordSenseProvider: onboardLlm === 'gemini' ? ('gemini_decision' as const) : onboardLlm,
              translationProvider: onboardLlm,
              ...(trimmedKey.length > 0 ? { apiKeys: { [onboardLlm]: trimmedKey } } : {}),
            }),
        onboardingComplete: true,
      });
      await Promise.all([refreshDashboard(), refreshTabStatus()]);
    } catch {
      bannerError = ui.popup.applyPresetError;
    } finally {
      onboardSaving = false;
    }
  }
</script>

{#snippet icon(name: IconName, size = 14)}
  <svg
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

<main class="popup-shell">
  <header class="top-bar">
    <div class="brand">
      <InlayMark sizePx={22} />
      <h1 class="brand-title">Inlay</h1>
    </div>

    {#if !needsOnboarding}
      <div class="header-controls">
        {#if tabStatus.hostname}
          <button
            type="button"
            class="pill-btn"
            class:pill-paused={hostPaused}
            onclick={() => void toggleSitePause()}
            title={hostPaused
              ? ui.popup.resumeOnHost(tabStatus.hostname)
              : ui.popup.pauseOnHost(tabStatus.hostname)}
          >
            {hostPaused ? ui.popup.sitePaused : ui.popup.pauseSite}
          </button>
        {/if}
        <button
          type="button"
          role="switch"
          aria-checked={settings.enabled}
          aria-label={ui.popup.toggleGloballyAria}
          class="switch"
          class:switch-on={settings.enabled}
          onclick={() => void toggleGlobalEnabled()}
        >
          <span class="switch-thumb"></span>
        </button>
      </div>
    {/if}
  </header>

  {#if loading}
    <section class="card skeleton-card" aria-busy="true">
      <p class="muted">{ui.popup.loadingProfile}</p>
    </section>
  {:else if needsOnboarding}
    <form class="card onboarding" onsubmit={(e) => void completeOnboarding(e)}>
      <div class="row-between">
        <p class="eyebrow">{ui.popup.quickStart}</p>
        <button type="button" class="badge-link" onclick={openOnboardingGuide}>
          <span class="inline-row-tight">
            {@render icon('sparkles', 12)}
            <span>{ui.popup.setupGuide}</span>
          </span>
        </button>
      </div>
      <h2 class="section-heading">{ui.popup.onboardingHeading}</h2>
      <p class="muted">{ui.popup.onboardingDesc}</p>

      <div class="field-group">
        <label class="field-label" for="onboard-target">{ui.popup.targetLanguage}</label>
        <select
          id="onboard-target"
          class="input"
          value={onboardTarget}
          onchange={(e) => handleOnboardTargetChange(e.currentTarget.value as TargetLang)}
        >
          {#each TARGET_LANGUAGE_OPTIONS as opt (opt.value)}
            <option value={opt.value}>{ui.popup.targetLabels[opt.value] || opt.nativeLabel}</option>
          {/each}
        </select>
      </div>

      <div class="field-group">
        <span class="field-label">{ui.popup.proficiencyPreset}</span>
        <div class="seg-grid three-col">
          {#each onboardPresets as preset (preset.value)}
            <button
              type="button"
              class="seg-btn"
              class:seg-wide={preset.value === 'beginner'}
              class:seg-active={onboardLevel === preset.value}
              onclick={() => (onboardLevel = preset.value)}
            >
              {preset.label}
            </button>
          {/each}
        </div>
      </div>

      <div class="field-group">
        <label class="field-label" for="onboard-provider">{ui.popup.aiEngine}</label>
        <select id="onboard-provider" class="input" bind:value={onboardProvider}>
          <option value="byok">{ui.popup.providerLabels.byok}</option>
          <option value="managed_free">{ui.popup.providerLabels.managed_free}</option>
        </select>
      </div>

      {#if onboardProvider === 'byok'}
        <div class="field-group">
          <label class="field-label" for="onboard-key">
            {ui.popup.apiKeyOptional(onboardByokPreset.label)}
          </label>
          <input
            id="onboard-key"
            type="password"
            class="input"
            placeholder={onboardByokPreset.keyPlaceholder}
            bind:value={onboardApiKey}
          />
          <span class="hint">{ui.popup.apiKeyHint}</span>
        </div>
      {/if}

      {#if bannerError}
        <div class="alert alert-warn" role="alert">
          <div class="alert-left">
            <span class="inline-icon">{@render icon('alert', 14)}</span>
            <span>{bannerError}</span>
          </div>
        </div>
      {/if}

      <button type="submit" class="primary-btn" disabled={onboardSaving}>
        {onboardSaving ? ui.popup.preparingVocab : ui.popup.startImmersion}
      </button>
    </form>
  {:else}
    {#if !settings.onboardingComplete}
      <div class="alert alert-guide">
        <div class="alert-left">
          <span class="inline-icon-cobalt">{@render icon('sparkles', 14)}</span>
          <span>{ui.popup.guideBannerText}</span>
        </div>
        <button type="button" class="mini-btn mini-btn-accent" onclick={openOnboardingGuide}>
          {ui.popup.setupGuide}
        </button>
      </div>
    {/if}
    {#if bannerError}
      <div class="alert alert-warn" role="alert">
        <div class="alert-left">
          <span class="inline-icon">{@render icon('alert', 14)}</span>
          <span>{bannerError}</span>
        </div>
      </div>
    {:else if tabStatus.lastError}
      <div class="alert alert-warn" role="alert">
        <div class="alert-left">
          <span class="inline-icon">{@render icon('alert', 14)}</span>
          <div class="alert-text">
            <strong>
              {tabStatus.lastError.action === 'verify_human'
                ? ui.toast.verifyHumanTitle
                : tabStatus.lastError.action === 'upgrade_pro'
                  ? ui.toast.upgradeProTitle
                  : (errorGuidance?.title ??
                    (tabStatus.lastError.code === 'rate_limited'
                      ? ui.popup.limitReached
                      : ui.popup.aiPaused))}
            </strong>
            <span>
              {tabStatus.lastError.action === 'verify_human'
                ? ui.toast.verifyHumanDetail
                : tabStatus.lastError.action === 'upgrade_pro'
                  ? ui.toast.upgradeProDetail
                  : errorDetailText}
            </span>
            <span class="alert-safe">{ui.toast.dataSafeNote}</span>
          </div>
        </div>
        <div class="alert-actions">
          {#if tabStatus.lastError.action === 'verify_human'}
            <button
              type="button"
              class="mini-btn mini-btn-accent"
              onclick={() => void handleVerifyHuman()}
            >
              {ui.popup.verifyHumanBtn}
            </button>
          {:else if tabStatus.lastError.action === 'upgrade_pro'}
            <button type="button" class="mini-btn mini-btn-accent" onclick={() => openSettingsTab('pro')}>
              {ui.popup.viewProBtn}
            </button>
          {:else if tabStatus.lastError.retryable}
            <button
              type="button"
              class="mini-btn"
              disabled={retrying}
              onclick={() => void handleRetryTab()}
            >
              {@render icon('refresh', 12)}
              <span>{retrying ? ui.popup.retrying : ui.popup.retry}</span>
            </button>
          {/if}
          {#if tabStatus.lastError.action !== 'upgrade_pro' && (tabStatus.lastError.code === 'unauthenticated' || tabStatus.lastError.code === 'forbidden' || tabStatus.lastError.code === 'rate_limited' || tabStatus.lastError.code === 'unavailable' || tabStatus.lastError.code === 'invalid_request' || tabStatus.lastError.code === 'not_found')}
            <button type="button" class="mini-btn mini-btn-accent" onclick={openOptions}>
              {ui.popup.settings}
            </button>
          {/if}
        </div>
      </div>
    {:else if !settings.enabled}
      <div class="alert alert-neutral">
        <span>{ui.popup.globallyPaused}</span>
      </div>
    {:else if hostPaused}
      <div class="alert alert-neutral">
        <span>
          {ui.popup.pausedOnHostPrefix}<strong>{tabStatus.hostname}</strong>{ui.popup.pausedOnHostSuffix}
        </span>
      </div>
    {:else if tabStatus.hostname && !tabStatus.reachable}
      <div class="alert alert-neutral">
        <span>{ui.popup.restrictedPage}</span>
      </div>
    {:else if zeroBlocksReasonText}
      <div class="alert alert-neutral">
        <span>{zeroBlocksReasonText}</span>
      </div>
    {:else if tabStatus.offlineFallback === 'daily_quota' && settings.wordSenseProvider === 'inlay_cloud'}
      <div class="alert alert-guide" role="status">
        <div class="alert-left">
          <span class="inline-icon-cobalt">{@render icon('sparkles', 14)}</span>
          <div class="alert-text">
            <strong>{ui.popup.offlineFallbackTitle}</strong>
            <span>{ui.popup.offlineFallbackDetail}</span>
          </div>
        </div>
        <button type="button" class="mini-btn mini-btn-accent" onclick={openOptions}>
          {ui.popup.settings}
        </button>
      </div>
    {/if}

    <section class="card">
      <div class="row-between">
        <span class="field-label">{ui.popup.immersionDepth}</span>
        <button
          type="button"
          class="badge-link"
          onclick={openOptions}
          title={ui.popup.changeTargetOrLevel}
        >
          {levelBadgeText}
        </button>
      </div>

      <div class="depth-track" role="radiogroup" aria-label={ui.popup.immersionDepth}>
        {#each [1, 2, 3, 4] as const as step (step)}
          <button
            type="button"
            role="radio"
            aria-checked={settings.depth === step}
            title={ui.popup.depths[step].desc}
            class="depth-step"
            bind:this={depthButtons[step]}
            class:depth-active={settings.depth === step}
            class:depth-offered={offeredDepth === step}
            onclick={() => void setDepth(step)}
          >
            <span class="depth-name">{ui.popup.depths[step].short}</span>
            {#if isLockedDepth(step)}
              <span class="pearl depth-pearl" aria-hidden="true"></span>
              <span class="sr-only">{proCopy.optionNeedsPro}</span>
            {/if}
          </button>
        {/each}
      </div>

      <p class="sr-only" role="status">{showManagedFreeNotice ? proCopy.gateTitle : ''}</p>
      {#if showManagedFreeNotice}
        <div class="pro-gate" role="region" aria-labelledby="pro-gate-title">
          <div class="pro-gate-head">
            <span class="pro-gate-eyebrow"><span class="pearl" aria-hidden="true"></span>Inlay Pro</span>
            {#if offeredDepth !== null}
              <button
                type="button"
                class="pro-gate-close"
                aria-label={proCopy.close}
                onclick={closeProGate}
              >
                {@render icon('x', 12)}
              </button>
            {/if}
          </div>
          <strong id="pro-gate-title" class="pro-gate-title">{proCopy.gateHeadline}</strong>
          <p class="pro-gate-body">{proCopy.gateBody}</p>
          {#if canOfferTrial}
            <button type="button" class="pro-gate-cta" onclick={() => openSettingsTab('trial')}>
              {proCopy.tryFree}
            </button>
          {:else}
            <button type="button" class="pro-gate-cta" onclick={() => openSettingsTab('upgrade-annual')}>
              {proCopy.upgradeAnnual}
            </button>
          {/if}
          <div class="pro-gate-meta">
            {#if canOfferTrial}
              <button type="button" class="pro-gate-link" onclick={() => openSettingsTab('upgrade-annual')}>
                {proCopy.upgradeAnnual}
              </button>
            {:else}
              <button type="button" class="pro-gate-link" onclick={() => openSettingsTab('upgrade-monthly')}>
                {proCopy.upgradeMonthly}
              </button>
            {/if}
            <span aria-hidden="true">·</span>
            <button type="button" class="pro-gate-link" onclick={() => openSettingsTab('ai-byok')}>
              {proCopy.gateKey}
            </button>
          </div>
        </div>
      {/if}

      {#if settings.depth >= 3}
        <div class="sub-section">
          <span class="field-label">{ui.popup.style}</span>
          <div class="seg-grid two-col">
            <button
              type="button"
              class="seg-btn"
              class:seg-active={settings.style === 'literal'}
              onclick={() => void setStyle('literal')}
            >
              {ui.popup.styles.literal}
            </button>
            <button
              type="button"
              class="seg-btn"
              class:seg-active={settings.style === 'simplify'}
              onclick={() => void setStyle('simplify')}
            >
              {ui.popup.styles.simplify}
            </button>
          </div>
        </div>
      {/if}

      <div class="sub-section">
        <span class="field-label">{ui.popup.amount}</span>
        <div class="seg-grid three-col" role="radiogroup" aria-label={ui.popup.amount}>
          {#each ['light', 'balanced', 'heavy'] as const as level (level)}
            <button
              type="button"
              role="radio"
              aria-checked={activeAmountLevel === level}
              class="seg-btn"
              class:seg-active={activeAmountLevel === level}
              onclick={() => void setAmountLevel(level)}
            >
              {ui.popup.amountLevels[level]}
            </button>
          {/each}
        </div>
      </div>

      {#if hasReadingGuide(settings.targetLang)}
        <div class="sub-section">
          <span class="field-label">{ui.popup.readingGuide(settings.targetLang)}</span>
          <div
            class="seg-grid three-col"
            role="group"
            aria-label={ui.popup.readingGuide(settings.targetLang)}
          >
            <button
              type="button"
              class="seg-btn"
              class:seg-active={settings.readingMode === 'auto'}
              onclick={() => void setReadingMode('auto')}
            >
              {ui.popup.readingModes.auto}
            </button>
            <button
              type="button"
              class="seg-btn"
              class:seg-active={settings.readingMode === 'always'}
              onclick={() => void setReadingMode('always')}
            >
              {ui.popup.readingModes.always}
            </button>
            <button
              type="button"
              class="seg-btn"
              class:seg-active={settings.readingMode === 'never'}
              onclick={() => void setReadingMode('never')}
            >
              {ui.popup.readingModes.never}
            </button>
          </div>
        </div>
      {/if}
    </section>
  {/if}

  <footer class="footer">
    <div class="footer-links">
      <div class="footer-left">
        <button type="button" class="link-btn" onclick={openOptions}>
          {@render icon('settings', 14)}
          <span>{ui.popup.settings}</span>
        </button>
        {#if (dashboard?.dueCount ?? 0) > 0}
          <button
            type="button"
            class="due-pill"
            title={ui.popup.duePillTitle}
            onclick={openDueVocab}
          >
            {ui.popup.duePill(dashboard?.dueCount ?? 0)}
          </button>
        {/if}
        {#if usesInlayCloud(settings) && dashboard?.cloudTier !== 'paid'}
          <button type="button" class="pro-pill" onclick={() => openSettingsTab('pro')}>
            <span class="pearl" aria-hidden="true"></span><span>{ui.popup.proPill}</span>
          </button>
        {/if}
      </div>
      <a
        class="zhenzhu-link"
        href="https://zhenzhu.app"
        target="_blank"
        rel="noopener noreferrer"
      >
        <span>{ui.popup.byZhenzhu}</span>
        {@render icon('externalLink', 12)}
      </a>
    </div>
  </footer>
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
    --inlay-focus: var(--cobalt);
    --pro-card: #fcfcfd;
    --pro-nacre: linear-gradient(125deg, #d9cff2 0%, #c9def6 32%, #f2dccd 64%, #cfe8dc 100%);
    --pro-cta: #16181d;
    --pro-cta-ink: #ffffff;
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
      --inlay-focus: #60a5fa;
      --pro-card: #1e2330;
      --pro-nacre: linear-gradient(125deg, #5d5480 0%, #3f5a7e 32%, #7a5f50 64%, #3f6a5a 100%);
      --pro-cta: #f3f5f8;
      --pro-cta-ink: #12151d;
    }
  }

  :global(body) {
    margin: 0;
    background: var(--inlay-bg);
    color: var(--inlay-ink);
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", "PingFang SC", "Noto Sans SC", sans-serif;
    font-size: 14px;
    line-height: 1.45;
    text-rendering: optimizeLegibility;
    -webkit-font-smoothing: antialiased;
  }

  .popup-shell {
    width: 348px;
    max-width: 100%;
    min-width: 320px;
    padding: 14px;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .top-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .brand-title {
    margin: 0;
    font-family: "SF Pro Display", -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", sans-serif;
    font-size: 17px;
    font-weight: 700;
    letter-spacing: -0.025em;
  }

  .header-controls {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .pill-btn {
    appearance: none;
    background: var(--inlay-surface);
    color: var(--inlay-ink-soft);
    border: 1px solid var(--inlay-border-strong);
    border-radius: 999px;
    padding: 4px 10px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }

  .pill-paused {
    color: var(--inlay-amber-text);
    background: var(--inlay-amber-soft);
    border-color: rgba(181, 105, 16, 0.35);
  }

  .switch {
    position: relative;
    width: 40px;
    height: 22px;
    border-radius: 999px;
    border: 1px solid var(--inlay-border-strong);
    background: var(--inlay-surface-subtle);
    cursor: pointer;
    padding: 0;
    transition: background-color 150ms ease, border-color 150ms ease;
  }

  .switch-on {
    background: var(--inlay-cobalt);
    border-color: var(--inlay-cobalt);
  }

  .switch-thumb {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 16px;
    height: 16px;
    border-radius: 999px;
    background: #ffffff;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
    transition: transform 150ms ease;
  }

  .switch-on .switch-thumb {
    transform: translateX(18px);
  }

  .card {
    background: var(--inlay-surface);
    border: 1px solid var(--inlay-border);
    border-radius: 14px;
    padding: 13px;
    box-shadow: 0 1px 3px rgba(22, 24, 29, 0.04);
    display: flex;
    flex-direction: column;
    gap: 9px;
  }

  .eyebrow {
    margin: 0;
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    font-weight: 700;
    color: var(--inlay-cobalt-text);
  }

  .section-heading {
    margin: 0;
    font-family: "SF Pro Display", -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", sans-serif;
    font-size: 16px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }

  .muted {
    margin: 0;
    font-size: 12.5px;
    color: var(--inlay-ink-muted);
  }

  .field-group {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .field-label {
    font-size: 12px;
    font-weight: 600;
    color: var(--inlay-ink-soft);
  }

  .hint {
    font-size: 11.5px;
    color: var(--inlay-ink-muted);
  }

  .input {
    width: 100%;
    box-sizing: border-box;
    padding: 7px 10px;
    border-radius: 9px;
    border: 1px solid var(--inlay-border-strong);
    background: var(--inlay-bg);
    color: var(--inlay-ink);
    font-size: 13px;
  }

  .row-between {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .badge-link {
    appearance: none;
    border: 1px solid var(--inlay-border-strong);
    background: var(--inlay-surface-subtle);
    color: var(--inlay-ink-soft);
    border-radius: 999px;
    padding: 2px 9px;
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }

  .badge-link:hover {
    border-color: var(--inlay-cobalt);
    color: var(--inlay-cobalt-text);
  }

  .depth-track {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 3px;
    padding: 3px;
    border-radius: 11px;
    background: var(--inlay-surface-subtle);
    border: 1px solid var(--inlay-border);
  }

  .depth-step {
    position: relative;
    appearance: none;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 7px 4px;
    border-radius: 8px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--inlay-ink-soft);
    cursor: pointer;
    transition: background-color 140ms ease, color 140ms ease, box-shadow 140ms ease;
  }

  .depth-step:hover:not(.depth-active) {
    color: var(--inlay-ink);
  }

  .depth-active {
    background: var(--inlay-cobalt);
    color: #ffffff;
    box-shadow: 0 1px 3px rgba(35, 98, 209, 0.25);
  }

  .depth-name {
    font-size: 12px;
    font-weight: 600;
    white-space: nowrap;
  }

  .depth-offered:not(.depth-active) {
    background: var(--inlay-surface);
    color: var(--inlay-ink);
    box-shadow: 0 1px 2px rgba(22, 24, 29, 0.08), 0 0 0 1px var(--inlay-border);
  }

  /* Zhenzhu means pearl: a small pearl marks what Pro adds, without crowding the labels. */
  .pearl {
    display: inline-block;
    flex-shrink: 0;
    width: 7px;
    height: 7px;
    border-radius: 999px;
    background: radial-gradient(circle at 34% 30%, #ffffff 0%, #f3eff8 28%, #d9d4e6 62%, #b9bfd3 100%);
    box-shadow: 0 0 0 0.5px rgba(22, 24, 29, 0.14), 0 1px 1.5px rgba(22, 24, 29, 0.2);
  }

  .depth-pearl {
    position: absolute;
    top: 3px;
    right: 3px;
    width: 5px;
    height: 5px;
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

  /* Quiet by design: a nacre hairline and a serif headline carry the premium feel, not colour. */
  .pro-gate {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin: 2px 0;
    padding: 14px 16px 12px;
    border: 1px solid transparent;
    border-radius: 14px;
    background:
      linear-gradient(var(--pro-card), var(--pro-card)) padding-box,
      var(--pro-nacre) border-box;
    box-shadow: 0 6px 20px -12px rgba(22, 24, 29, 0.25);
    color: var(--inlay-ink);
  }

  .pro-gate-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 18px;
  }

  .pro-gate-eyebrow {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--inlay-ink-muted);
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.02em;
  }

  .pro-gate-title {
    margin-top: 2px;
    font-family: ui-serif, "New York", "Songti SC", "Noto Serif CJK SC", Georgia, serif;
    font-size: 18px;
    font-weight: 600;
    line-height: 1.25;
    letter-spacing: -0.01em;
    text-wrap: balance;
  }

  .pro-gate-body {
    margin: 0 0 8px;
    font-size: 12px;
    line-height: 1.5;
    color: var(--inlay-ink-muted);
  }

  .pro-gate-cta {
    appearance: none;
    width: 100%;
    padding: 9px 14px;
    border: none;
    border-radius: 999px;
    background: var(--pro-cta);
    color: var(--pro-cta-ink);
    font: inherit;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    transition: opacity 140ms ease;
  }

  .pro-gate-cta:hover {
    opacity: 0.88;
  }

  .pro-gate-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 2px 8px;
    margin-top: 6px;
    color: var(--inlay-ink-muted);
    font-size: 11.5px;
  }

  .pro-gate-link {
    appearance: none;
    padding: 2px 0;
    border: none;
    background: none;
    color: var(--inlay-ink-soft);
    font: inherit;
    font-weight: 500;
    cursor: pointer;
    text-decoration: underline;
    text-decoration-color: transparent;
    text-underline-offset: 3px;
    transition: text-decoration-color 140ms ease;
  }

  .pro-gate-link:hover {
    text-decoration-color: currentColor;
  }

  .pro-gate-close {
    appearance: none;
    display: inline-flex;
    padding: 4px;
    margin: -4px -6px -4px 0;
    border: none;
    border-radius: 6px;
    background: none;
    color: var(--inlay-ink-muted);
    cursor: pointer;
  }

  .pro-gate-close:hover {
    background: var(--inlay-surface-subtle);
    color: var(--inlay-ink);
  }

  .pro-gate button:focus-visible {
    outline: 2px solid var(--inlay-focus);
    outline-offset: 2px;
  }

  .sub-section {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-top: 8px;
    border-top: 1px solid var(--inlay-border);
  }

  .seg-grid {
    display: grid;
    gap: 5px;
  }

  .seg-wide {
    grid-column: 1 / -1;
  }

  .two-col {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .three-col {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .seg-btn {
    appearance: none;
    padding: 6px 8px;
    border-radius: 9px;
    border: 1px solid var(--inlay-border);
    background: var(--inlay-surface-subtle);
    color: var(--inlay-ink-soft);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
  }

  .seg-active {
    background: var(--inlay-cobalt);
    border-color: var(--inlay-cobalt);
    color: #ffffff;
  }

  .primary-btn {
    appearance: none;
    width: 100%;
    padding: 9px 14px;
    border-radius: 10px;
    border: 1px solid var(--inlay-cobalt);
    background: var(--inlay-cobalt);
    color: #ffffff;
    font-size: 13.5px;
    font-weight: 600;
    cursor: pointer;
    transition: background-color 140ms ease, border-color 140ms ease;
  }

  .primary-btn:hover:not(:disabled) {
    background: var(--inlay-cobalt-deep);
    border-color: var(--inlay-cobalt-deep);
  }

  .primary-btn:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .alert {
    padding: 9px 11px;
    border-radius: 12px;
    font-size: 12px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .alert-warn,
  .alert-guide {
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
  }

  .alert-guide > .mini-btn {
    align-self: flex-start;
    margin-left: 21px;
  }

  .alert-left {
    display: flex;
    align-items: flex-start;
    gap: 7px;
  }

  .inline-icon {
    display: inline-flex;
    align-items: center;
    margin-top: 1px;
    flex-shrink: 0;
    color: var(--inlay-amber-text);
  }

  .inline-icon-cobalt {
    display: inline-flex;
    align-items: center;
    margin-top: 1px;
    flex-shrink: 0;
    color: var(--inlay-cobalt-text);
  }

  .inline-row-tight {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  .alert-guide {
    background: var(--inlay-cobalt-pale);
    border: 1px solid rgba(35, 98, 209, 0.28);
    color: var(--inlay-ink);
  }

  .alert-warn {
    background: var(--inlay-amber-soft);
    border: 1px solid rgba(181, 105, 16, 0.32);
    color: var(--inlay-ink);
  }

  .alert-neutral {
    background: var(--inlay-surface-subtle);
    border: 1px solid var(--inlay-border);
    color: var(--inlay-ink-soft);
  }

  .alert-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .alert-safe {
    font-size: 11px;
    font-weight: 600;
    color: var(--inlay-ink-muted);
  }

  .alert-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding-left: 21px;
  }

  .mini-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 5px 9px;
    border-radius: 8px;
    border: 1px solid var(--inlay-border-strong);
    background: var(--inlay-surface);
    color: var(--inlay-ink);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }

  .mini-btn-accent {
    background: var(--inlay-cobalt);
    border-color: var(--inlay-cobalt);
    color: #ffffff;
  }

  .mini-btn-accent:hover {
    background: var(--inlay-cobalt-deep);
    border-color: var(--inlay-cobalt-deep);
  }

  .footer {
    padding-top: 2px;
  }

  .footer-links {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .footer-left {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .due-pill {
    appearance: none;
    border: 1px solid rgba(181, 105, 16, 0.32);
    background: var(--inlay-amber-soft);
    color: var(--inlay-amber-text);
    border-radius: 999px;
    padding: 2px 9px;
    font-size: 11.5px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    cursor: pointer;
    white-space: nowrap;
  }

  .due-pill:hover {
    border-color: var(--inlay-amber-text);
  }

  .pro-pill {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    border: 1px solid transparent;
    background:
      linear-gradient(var(--inlay-surface), var(--inlay-surface)) padding-box,
      var(--pro-nacre) border-box;
    color: var(--inlay-ink-soft);
    border-radius: 999px;
    padding: 2px 10px 2px 8px;
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }

  .pro-pill:hover {
    color: var(--inlay-ink);
  }

  .link-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    background: none;
    border: none;
    padding: 3px 0;
    color: var(--inlay-cobalt-text);
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
  }

  .link-btn:hover {
    text-decoration: underline;
  }

  .zhenzhu-link {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--inlay-ink-muted);
    font-size: 12px;
    text-decoration: none;
  }

  .zhenzhu-link:hover {
    text-decoration: underline;
  }

  button:focus-visible,
  a:focus-visible,
  input:focus-visible,
  select:focus-visible {
    outline: 2px solid var(--inlay-focus);
    outline-offset: 2px;
  }

  @media (prefers-reduced-motion: reduce) {
    .switch,
    .switch-thumb,
    .depth-step,
    .seg-btn,
    .primary-btn {
      transition: none;
    }
  }
</style>
