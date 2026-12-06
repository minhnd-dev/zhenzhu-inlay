<script lang="ts">
  import InlayMark from '../shared/InlayMark.svelte';
  import { onMount } from 'svelte';
  import { getUiCopy } from '../shared/i18n.js';
  import { ICON_PATHS, type IconName } from '../shared/icons.js';
  import {
    defaultLevelForTarget,
    defaultReadingModeForTarget,
    getProficiencyLevels,
    TARGET_LANGUAGE_OPTIONS,
    UI_LANGUAGE_OPTIONS,
  } from '../shared/languages.js';
  import {
    configuredKeySlots,
    DEFAULT_SETTINGS,
    detectBrowserNativeLang,
    getSettings,
    saveSettings,
    SettingsSchema,
  } from '../shared/settings.js';
  import type {
    AnkiRating,
    ExtensionMessage,
    ExtensionResponse,
    NativeLang,
    ProficiencyLevel,
    Settings,
    TargetLang,
  } from '../shared/types.js';

  type WizardStep = 1 | 2 | 'done';
  type TokenKind = 'new' | 'due';

  interface SampleSegment {
    id: string;
    text: string;
    kind?: TokenKind;
    reading?: string;
    glossEn?: string;
    glossVi?: string;
    glosses?: Partial<Record<NativeLang, string>>;
    originalText?: string;
  }

  interface CopyStrings {
    step1Title: string;
    iSpeakLabel: string;
    imLearningLabel: string;
    levelLabel: string;
    continueBtn: string;
    preparingBtn: string;
    step2Title: string;
    hintLine: string;
    backBtn: string;
    startReadingBtn: string;
    savingBtn: string;
    byokLink: string;
    doneTitle: string;
    doneSubtitle: string;
    closeTabBtn: string;
    openSettingsBtn: string;
    newBadge: string;
    dueBadge: string;
    originalBtn: string;
    restoredBtn: string;
    ratings: Record<AnkiRating, { label: string; interval: string }>;
    saveError: string;
    presetError: string;
  }

  const EN_ONBOARD_COPY: CopyStrings = {
    step1Title: 'Quick setup',
    iSpeakLabel: 'I speak',
    imLearningLabel: "I'm learning",
    levelLabel: 'Current level',
    continueBtn: 'Continue',
    preparingBtn: 'Preparing…',
    step2Title: 'Hover a word to try',
    hintLine: 'Hover any word for meaning · Hold Option / Alt to peek original',
    backBtn: 'Back',
    startReadingBtn: 'Start Reading',
    savingBtn: 'Saving…',
    byokLink: 'Have your own API key for Phrase & Sentence i+1? Open Settings',
    doneTitle: "You're ready!",
    doneSubtitle: 'Open any webpage to start reading with Inlay.',
    closeTabBtn: 'Close Tab',
    openSettingsBtn: 'Open Settings',
    newBadge: 'New',
    dueBadge: 'Due',
    originalBtn: 'Original',
    restoredBtn: 'Translated',
    ratings: {
      again: { label: 'Again', interval: '1m' },
      hard: { label: 'Hard', interval: '12h' },
      good: { label: 'Good', interval: '3d' },
      easy: { label: 'Easy', interval: '7d' },
    },
    saveError: 'Could not save settings right now. Please try again.',
    presetError: 'Could not apply your level preset. Please try again.',
  };

  const COPY: Record<NativeLang, CopyStrings> = {
    en: EN_ONBOARD_COPY,
    vi: {
      step1Title: 'Thiết lập nhanh',
      iSpeakLabel: 'Ngôn ngữ của bạn',
      imLearningLabel: 'Bạn đang học',
      levelLabel: 'Trình độ hiện tại',
      continueBtn: 'Tiếp tục',
      preparingBtn: 'Đang chuẩn bị…',
      step2Title: 'Di chuột vào một từ để thử',
      hintLine: 'Di chuột vào từ để xem nghĩa · Giữ Option / Alt để soi bản gốc',
      backBtn: 'Quay lại',
      startReadingBtn: 'Bắt đầu đọc',
      savingBtn: 'Đang lưu…',
      byokLink: 'Dùng API key riêng cho Phrase & Sentence i+1? Mở Cài đặt',
      doneTitle: 'Bạn đã sẵn sàng!',
      doneSubtitle: 'Mở bất kỳ trang web nào để bắt đầu đọc cùng Inlay.',
      closeTabBtn: 'Đóng tab',
      openSettingsBtn: 'Mở Cài đặt',
      newBadge: 'Mới',
      dueBadge: 'Cần ôn',
      originalBtn: 'Bản gốc',
      restoredBtn: 'Bản dịch',
      ratings: {
        again: { label: 'Học lại', interval: '1p' },
        hard: { label: 'Khó', interval: '12g' },
        good: { label: 'Tốt', interval: '3n' },
        easy: { label: 'Dễ', interval: '7n' },
      },
      saveError: 'Không thể lưu cài đặt lúc này. Vui lòng thử lại.',
      presetError: 'Không thể áp dụng trình độ. Vui lòng thử lại.',
    },
    zh: {
      ...EN_ONBOARD_COPY,
      step1Title: '快速设置',
      iSpeakLabel: '我的语言',
      imLearningLabel: '我想学习',
      levelLabel: '当前水平',
      continueBtn: '继续',
      preparingBtn: '准备中…',
      step2Title: '悬停任意词汇试试看',
      hintLine: '悬停查看释义 · 按住 Option / Alt 预览原文',
      backBtn: '返回',
      startReadingBtn: '开始阅读',
      savingBtn: '保存中…',
      doneTitle: '已准备就绪！',
      doneSubtitle: '打开任意网页即可与 Inlay 一起阅读。',
      closeTabBtn: '关闭标签页',
      openSettingsBtn: '打开设置',
      newBadge: '生词',
      dueBadge: '待复习',
      originalBtn: '原文',
      restoredBtn: '译文',
    },
    ja: {
      ...EN_ONBOARD_COPY,
      step1Title: 'クイック設定',
      iSpeakLabel: '表示言語',
      imLearningLabel: '学習中の言語',
      levelLabel: '現在のレベル',
      continueBtn: '次へ',
      preparingBtn: '準備中…',
      step2Title: '単語にカーソルを合わせて体験',
      hintLine: '単語にホバーで意味を表示 · Option / Alt 長押しで原文確認',
      backBtn: '戻る',
      startReadingBtn: '読書を始める',
      savingBtn: '保存中…',
      doneTitle: '準備完了！',
      doneSubtitle: '任意のWebページを開いてInlayで学習を始めましょう。',
      closeTabBtn: 'タブを閉じる',
      openSettingsBtn: '設定を開く',
      newBadge: '新出',
      dueBadge: '復習',
      originalBtn: '原文',
      restoredBtn: '訳語',
    },
    ko: {
      ...EN_ONBOARD_COPY,
      step1Title: '빠른 설정',
      iSpeakLabel: '사용 언어',
      imLearningLabel: '학습 언어',
      levelLabel: '현재 수준',
      continueBtn: '계속',
      preparingBtn: '준비 중…',
      step2Title: '단어에 마우스를 올려 보세요',
      hintLine: '단어에 마우스를 올리면 뜻 표시 · Option / Alt로 원문 보기',
      backBtn: '뒤로',
      startReadingBtn: '읽기 시작',
      savingBtn: '저장 중…',
      doneTitle: '준비 완료!',
      doneSubtitle: '원하는 웹페이지를 열어 Inlay로 학습을 시작하세요.',
      closeTabBtn: '탭 닫기',
      openSettingsBtn: '설정 열기',
      newBadge: '새 단어',
      dueBadge: '복습',
      originalBtn: '원문',
      restoredBtn: '번역',
    },
    es: {
      ...EN_ONBOARD_COPY,
      step1Title: 'Configuración rápida',
      iSpeakLabel: 'Mi idioma',
      imLearningLabel: 'Estoy aprendiendo',
      levelLabel: 'Nivel actual',
      continueBtn: 'Continuar',
      preparingBtn: 'Preparando…',
      step2Title: 'Pasa el cursor sobre una palabra',
      hintLine: 'Pasa el cursor para ver el significado · Mantén Option / Alt para ver el original',
      backBtn: 'Atrás',
      startReadingBtn: 'Empezar a leer',
      savingBtn: 'Guardando…',
      doneTitle: '¡Todo listo!',
      doneSubtitle: 'Abre cualquier página web para empezar a leer con Inlay.',
      closeTabBtn: 'Cerrar pestaña',
      openSettingsBtn: 'Abrir ajustes',
      newBadge: 'Nueva',
      dueBadge: 'Repasar',
      originalBtn: 'Original',
      restoredBtn: 'Traducida',
    },
  };

  const TARGET_SCRIPT_BADGES: Record<TargetLang, string> = {
    zh: '中文',
    ja: '日本語',
    ko: '한국어',
    es: 'Español',
    en: 'English',
  };

  const SAMPLE_PARAGRAPHS: Record<TargetLang, { en: readonly SampleSegment[]; vi: readonly SampleSegment[] }> = {
    zh: {
      en: [
        { id: 't1', text: 'On my way to the ' },
        { id: 'zh-en-bank', text: '银行', kind: 'new', reading: 'yínháng', glossEn: 'bank (financial)', glossVi: 'ngân hàng', originalText: 'bank' },
        { id: 't2', text: ', I stopped at a quiet café for hot ' },
        { id: 'zh-en-coffee', text: '咖啡', kind: 'new', reading: 'kāfēi', glossEn: 'coffee', glossVi: 'cà phê', originalText: 'coffee' },
        { id: 't3', text: ' and read the morning ' },
        { id: 'zh-en-news', text: '新闻', kind: 'due', reading: 'xīnwén', glossEn: 'news', glossVi: 'tin tức', originalText: 'news' },
        { id: 't4', text: '.' },
      ],
      vi: [
        { id: 't1', text: 'Trên ' },
        { id: 'zh-vi-road', text: '路', kind: 'new', reading: 'lù', glossEn: 'road / way', glossVi: 'con đường', originalText: 'đường' },
        { id: 't2', text: ' đến ' },
        { id: 'zh-vi-bank', text: '银行', kind: 'due', reading: 'yínháng', glossEn: 'bank', glossVi: 'ngân hàng', originalText: 'ngân hàng' },
        { id: 't3', text: ', tôi ghé quán quen mua một ly ' },
        { id: 'zh-vi-coffee', text: '咖啡', kind: 'new', reading: 'kāfēi', glossEn: 'coffee', glossVi: 'cà phê', originalText: 'cà phê' },
        { id: 't4', text: ' nóng.' },
      ],
    },
    ja: {
      en: [
        { id: 't1', text: 'On my way to the ' },
        { id: 'ja-en-bank', text: '銀行', kind: 'new', reading: 'ぎんこう', glossEn: 'bank (financial)', glossVi: 'ngân hàng', originalText: 'bank' },
        { id: 't2', text: ', I stopped at a quiet café for hot ' },
        { id: 'ja-en-coffee', text: 'コーヒー', kind: 'new', reading: 'kōhī', glossEn: 'coffee', glossVi: 'cà phê', originalText: 'coffee' },
        { id: 't3', text: ' and read the morning ' },
        { id: 'ja-en-news', text: 'ニュース', kind: 'due', reading: 'nyūsu', glossEn: 'news', glossVi: 'tin tức', originalText: 'news' },
        { id: 't4', text: '.' },
      ],
      vi: [
        { id: 't1', text: 'Trên ' },
        { id: 'ja-vi-road', text: '道', kind: 'new', reading: 'みち', glossEn: 'road / way', glossVi: 'con đường', originalText: 'đường' },
        { id: 't2', text: ' đến ' },
        { id: 'ja-vi-bank', text: '銀行', kind: 'due', reading: 'ぎんこう', glossEn: 'bank', glossVi: 'ngân hàng', originalText: 'ngân hàng' },
        { id: 't3', text: ', tôi ghé quán quen mua một ly ' },
        { id: 'ja-vi-coffee', text: 'コーヒー', kind: 'new', reading: 'kōhī', glossEn: 'coffee', glossVi: 'cà phê', originalText: 'cà phê' },
        { id: 't4', text: ' nóng.' },
      ],
    },
    ko: {
      en: [
        { id: 't1', text: 'On my way to the ' },
        { id: 'ko-en-bank', text: '은행', kind: 'new', reading: 'eunhaeng', glossEn: 'bank (financial)', glossVi: 'ngân hàng', originalText: 'bank' },
        { id: 't2', text: ', I stopped at a café for hot ' },
        { id: 'ko-en-coffee', text: '커피', kind: 'due', reading: 'keopi', glossEn: 'coffee', glossVi: 'cà phê', originalText: 'coffee' },
        { id: 't3', text: ' and read a ' },
        { id: 'ko-en-book', text: '책', kind: 'new', reading: 'chaek', glossEn: 'book', glossVi: 'sách', originalText: 'book' },
        { id: 't4', text: '.' },
      ],
      vi: [
        { id: 't1', text: 'Trên đường đến ' },
        { id: 'ko-vi-bank', text: '은행', kind: 'new', reading: 'eunhaeng', glossEn: 'bank', glossVi: 'ngân hàng', originalText: 'ngân hàng' },
        { id: 't2', text: ', tôi mua một ly ' },
        { id: 'ko-vi-coffee', text: '커피', kind: 'due', reading: 'keopi', glossEn: 'coffee', glossVi: 'cà phê', originalText: 'cà phê' },
        { id: 't3', text: ' và đọc ' },
        { id: 'ko-vi-book', text: '책', kind: 'new', reading: 'chaek', glossEn: 'book', glossVi: 'sách', originalText: 'sách' },
        { id: 't4', text: '.' },
      ],
    },
    es: {
      en: [
        { id: 't1', text: 'On my way to the ' },
        { id: 'es-en-lib', text: 'biblioteca', kind: 'new', reading: 'biβljoˈteka', glossEn: 'library', glossVi: 'thư viện', originalText: 'library' },
        { id: 't2', text: ', I stopped for hot ' },
        { id: 'es-en-coffee', text: 'café', kind: 'due', reading: 'kaˈfe', glossEn: 'coffee', glossVi: 'cà phê', originalText: 'coffee' },
        { id: 't3', text: ' and read a ' },
        { id: 'es-en-book', text: 'libro', kind: 'new', reading: 'ˈliβɾo', glossEn: 'book', glossVi: 'sách', originalText: 'book' },
        { id: 't4', text: '.' },
      ],
      vi: [
        { id: 't1', text: 'Trên đường tới ' },
        { id: 'es-vi-lib', text: 'biblioteca', kind: 'new', reading: 'biβljoˈteka', glossEn: 'library', glossVi: 'thư viện', originalText: 'thư viện' },
        { id: 't2', text: ', tôi ghé mua ' },
        { id: 'es-vi-coffee', text: 'café', kind: 'due', reading: 'kaˈfe', glossEn: 'coffee', glossVi: 'cà phê', originalText: 'cà phê' },
        { id: 't3', text: ' nóng.' },
      ],
    },
    en: {
      en: [
        { id: 't1', text: '今天我去 ' },
        { id: 'en-cjk-bank', text: 'bank', kind: 'new', reading: 'bæŋk', glossEn: 'financial bank', glossVi: 'ngân hàng', glosses: { zh: '银行', ja: '銀行', ko: '은행' }, originalText: '银行' },
        { id: 't2', text: ' 顺便买了热 ' },
        { id: 'en-cjk-coffee', text: 'coffee', kind: 'due', reading: 'ˈkɔːfi', glossEn: 'coffee', glossVi: 'cà phê', glosses: { zh: '咖啡', ja: 'コーヒー', ko: '커피' }, originalText: '咖啡' },
        { id: 't3', text: ' 并读了一本 ' },
        { id: 'en-cjk-book', text: 'book', kind: 'new', reading: 'bʊk', glossEn: 'book', glossVi: 'sách', glosses: { zh: '书', ja: '本', ko: '책' }, originalText: '书' },
        { id: 't4', text: '.' },
      ],
      vi: [
        { id: 't1', text: 'Trên đường đến ' },
        { id: 'en-vi-bank', text: 'bank', kind: 'new', reading: 'bæŋk', glossEn: 'financial bank', glossVi: 'ngân hàng', originalText: 'ngân hàng' },
        { id: 't2', text: ', tôi ghé mua một ly ' },
        { id: 'en-vi-coffee', text: 'coffee', kind: 'due', reading: 'ˈkɔːfi', glossEn: 'coffee', glossVi: 'cà phê', originalText: 'cà phê' },
        { id: 't3', text: ' nóng và đọc ' },
        { id: 'en-vi-news', text: 'news', kind: 'new', reading: 'njuːz', glossEn: 'news', glossVi: 'tin tức', originalText: 'tin tức' },
        { id: 't4', text: '.' },
      ],
    },
  };

  let loading = $state(true);
  let step = $state<WizardStep>(1);
  let settings = $state<Settings>({ ...DEFAULT_SETTINGS });
  let errorBanner = $state<string | null>(null);

  // Step 1 state
  let nativeLang = $state<NativeLang>('en');
  let targetLang = $state<TargetLang>('zh');
  let level = $state<ProficiencyLevel>('hsk2');
  let savingStep1 = $state(false);

  // Step 2 state
  let activeTokenId = $state<string | null>(null);
  let flippedTokenIds = $state<Record<string, boolean>>({});
  let peekingOriginal = $state(false);
  let ratedFeedback = $state<string | null>(null);
  let finishing = $state(false);

  const t = $derived(COPY[nativeLang]);
  const uiCopy = $derived(getUiCopy(nativeLang));
  const levelBands = $derived([
    { value: 'beginner' as ProficiencyLevel, label: uiCopy.options.beginnerPresetLabel },
    ...getProficiencyLevels(targetLang),
  ]);
  const selectedBand = $derived(
    levelBands.find((band) => band.value === level) ?? levelBands[0]!,
  );
  const sampleSegments = $derived(
    SAMPLE_PARAGRAPHS[targetLang][nativeLang === 'vi' ? 'vi' : 'en'],
  );
  const interactiveTokens = $derived(
    sampleSegments.filter((seg): seg is SampleSegment & { kind: TokenKind } => Boolean(seg.kind)),
  );
  const inspectedToken = $derived(
    interactiveTokens.find((tok) => tok.id === activeTokenId) ?? null,
  );
  const stepCounterText = $derived(step === 1 ? '1 / 2' : '2 / 2');

  async function sendBg<T extends ExtensionMessage['type']>(
    message: Extract<ExtensionMessage, { type: T }>,
  ): Promise<ExtensionResponse<T>> {
    return (await chrome.runtime.sendMessage(message)) as ExtensionResponse<T>;
  }

  onMount(() => {
    void (async () => {
      try {
        const loaded = await getSettings();
        settings = loaded;
        nativeLang = loaded.onboardingComplete ? loaded.nativeLang : detectBrowserNativeLang();
        targetLang = loaded.targetLang;
        level =
          loaded.level !== 'none'
            ? loaded.level
            : defaultLevelForTarget(loaded.targetLang);
      } catch {
        nativeLang = detectBrowserNativeLang();
      } finally {
        loading = false;
      }
    })();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Alt' && step === 2) {
        peekingOriginal = true;
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Alt') {
        peekingOriginal = false;
      }
    };
    const onBlur = () => {
      peekingOriginal = false;
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  });

  function selectNativeLang(lang: NativeLang): void {
    nativeLang = lang;
    ratedFeedback = null;
    flippedTokenIds = {};
    activeTokenId = null;
  }

  function selectTargetLang(lang: TargetLang): void {
    targetLang = lang;
    if (level !== 'beginner') level = defaultLevelForTarget(lang);
    ratedFeedback = null;
    flippedTokenIds = {};
    activeTokenId = null;
  }

  async function handleStep1Continue(): Promise<void> {
    if (savingStep1) return;
    savingStep1 = true;
    errorBanner = null;
    try {
      const shouldDefaultManagedDepth1 =
        !settings.onboardingComplete && configuredKeySlots(settings).length === 0;
      const patch: Partial<Settings> = {
        nativeLang,
        targetLang,
        level,
        readingMode: defaultReadingModeForTarget(targetLang),
        ...(shouldDefaultManagedDepth1
          ? {
              wordSenseProvider: 'inlay_cloud' as const,
              translationProvider: 'inlay_cloud' as const,
              depth: 1 as const,
            }
          : {}),
      };
      const check = SettingsSchema.safeParse({ ...settings, ...patch });
      if (!check.success) {
        errorBanner = check.error.issues[0]?.message ?? t.saveError;
        return;
      }
      settings = await saveSettings(patch);
      const res = await sendBg({
        type: 'APPLY_LEVEL_PRESET',
        payload: { targetLang, level },
      });
      if (!res.ok) {
        errorBanner = res.error.message || t.presetError;
        return;
      }
      activeTokenId = null;
      flippedTokenIds = {};
      ratedFeedback = null;
      step = 2;
    } catch {
      errorBanner = t.presetError;
    } finally {
      savingStep1 = false;
    }
  }

  function activateToken(id: string): void {
    activeTokenId = id;
    ratedFeedback = null;
  }

  function toggleTokenOriginal(id: string): void {
    flippedTokenIds = {
      ...flippedTokenIds,
      [id]: !flippedTokenIds[id],
    };
  }

  function rateSampleToken(rating: AnkiRating): void {
    const meta = t.ratings[rating];
    ratedFeedback = `${meta.label} · ${meta.interval}`;
  }

  async function handleStartReading(): Promise<void> {
    if (finishing) return;
    finishing = true;
    errorBanner = null;
    try {
      const shouldDefaultManagedDepth1 =
        !settings.onboardingComplete && configuredKeySlots(settings).length === 0;
      const patch: Partial<Settings> = {
        nativeLang,
        targetLang,
        level,
        readingMode: defaultReadingModeForTarget(targetLang),
        ...(shouldDefaultManagedDepth1
          ? {
              wordSenseProvider: 'inlay_cloud' as const,
              translationProvider: 'inlay_cloud' as const,
              depth: 1 as const,
            }
          : {}),
        enabled: true,
        onboardingComplete: true,
      };
      const check = SettingsSchema.safeParse({ ...settings, ...patch });
      if (!check.success) {
        errorBanner = check.error.issues[0]?.message ?? t.saveError;
        return;
      }
      settings = await saveSettings(patch);
      step = 'done';
    } catch {
      errorBanner = t.saveError;
    } finally {
      finishing = false;
    }
  }

  function openOptionsPage(): void {
    const url =
      typeof chrome !== 'undefined' && chrome.runtime?.getURL
        ? chrome.runtime.getURL('options.html')
        : 'options.html';
    if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
      void chrome.tabs.create({ url });
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  function shortTargetLabel(lang: TargetLang, fallback: string): string {
    const raw = (uiCopy.options.targetLabels[lang] || fallback).replace(/\s*\([^)]*\)\s*$/, '').trim();
    if (raw.toLowerCase() === TARGET_SCRIPT_BADGES[lang].toLowerCase()) {
      return lang.toUpperCase();
    }
    return raw;
  }

  function closeOnboardingTab(): void {
    if (typeof chrome !== 'undefined' && chrome.tabs?.getCurrent && chrome.tabs?.remove) {
      chrome.tabs.getCurrent((tab) => {
        if (tab?.id !== undefined) {
          void chrome.tabs.remove(tab.id);
        } else {
          window.close();
        }
      });
      return;
    }
    window.close();
  }
</script>

{#snippet icon(name: IconName, size = 15)}
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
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

<main class="shell" lang={nativeLang}>
  <header class="topbar">
    <div class="brand">
      <InlayMark sizePx={24} />
      <span class="brand-name">Inlay</span>
    </div>

    <div class="step-pill" class:step-pill-done={step === 'done'} aria-label={`Step ${stepCounterText}`}>
      {#if step === 'done'}
        {@render icon('check', 12)}
      {/if}
      <span>{stepCounterText}</span>
    </div>
  </header>

  {#if errorBanner}
    <div class="banner-error" role="alert">
      {@render icon('alert', 15)}
      <span>{errorBanner}</span>
    </div>
  {/if}

  {#if loading}
    <section class="card card-loading" aria-busy="true">
      <div class="skeleton-line skeleton-lg"></div>
      <div class="skeleton-line skeleton-md"></div>
      <div class="skeleton-line skeleton-sm"></div>
    </section>
  {:else if step === 1}
    <section class="card" aria-labelledby="step1-heading">
      <h1 id="step1-heading" class="heading">{t.step1Title}</h1>

      <div class="block">
        <span class="block-label">{t.iSpeakLabel}</span>
        <div class="seg-pills" role="radiogroup" aria-label={t.iSpeakLabel}>
          {#each UI_LANGUAGE_OPTIONS as opt (opt.value)}
            <button
              type="button"
              role="radio"
              aria-checked={nativeLang === opt.value}
              class="seg-pill"
              class:seg-pill-active={nativeLang === opt.value}
              onclick={() => selectNativeLang(opt.value)}
            >
              {opt.nativeLabel}
            </button>
          {/each}
        </div>
      </div>

      <div class="block">
        <span class="block-label">{t.imLearningLabel}</span>
        <div class="lang-pair" role="radiogroup" aria-label={t.imLearningLabel}>
          {#each TARGET_LANGUAGE_OPTIONS as opt (opt.value)}
            <button
              type="button"
              role="radio"
              aria-checked={targetLang === opt.value}
              class="lang-card"
              class:lang-card-active={targetLang === opt.value}
              onclick={() => selectTargetLang(opt.value)}
            >
              <span class="lang-script">{TARGET_SCRIPT_BADGES[opt.value]}</span>
              <span class="lang-name">{shortTargetLabel(opt.value, opt.nativeLabel)}</span>
            </button>
          {/each}
        </div>
      </div>

      <div class="block">
        <span class="block-label">{t.levelLabel}</span>
        <div class="level-row" role="radiogroup" aria-label={t.levelLabel}>
          {#each levelBands as band (band.value)}
            <button
              type="button"
              role="radio"
              aria-checked={level === band.value}
              class="level-pill"
              class:level-pill-active={level === band.value}
              onclick={() => (level = band.value)}
            >
              {band.label}
            </button>
          {/each}
        </div>
        <p class="level-caption">
          {uiCopy.options.levelDesc(selectedBand.value, targetLang)}
        </p>
      </div>

      <div class="cta-row">
        <button
          type="button"
          class="btn-primary"
          disabled={savingStep1}
          onclick={() => void handleStep1Continue()}
        >
          <span>{savingStep1 ? t.preparingBtn : t.continueBtn}</span>
        </button>
      </div>
    </section>
  {:else if step === 2}
    <section class="card" aria-labelledby="step2-heading">
      <h1 id="step2-heading" class="heading">{t.step2Title}</h1>

      <div class="reading-card" class:reading-card-peek={peekingOriginal}>
        <p class="sample-copy">
          {#each sampleSegments as seg (seg.id)}
            {#if !seg.kind}
              <span>{seg.text}</span>
            {:else}
              {@const showOrig = peekingOriginal || Boolean(flippedTokenIds[seg.id])}
              <button
                type="button"
                class="sample-word"
                class:sample-word-new={seg.kind === 'new' && !showOrig}
                class:sample-word-due={seg.kind === 'due' && !showOrig}
                class:sample-word-orig={showOrig}
                class:sample-word-active={activeTokenId === seg.id}
                onmouseenter={() => activateToken(seg.id)}
                onfocus={() => activateToken(seg.id)}
                onclick={() => activateToken(seg.id)}
              >
                {showOrig ? seg.originalText : seg.text}
              </button>
            {/if}
          {/each}
        </p>

        {#if inspectedToken}
          {@const isTokenOrig = peekingOriginal || Boolean(flippedTokenIds[inspectedToken.id])}
          {@const glossText =
            inspectedToken.glosses?.[nativeLang] ||
            (nativeLang === 'vi' ? inspectedToken.glossVi : inspectedToken.glossEn)}
          <div class="mini-hover" role="region" aria-label={inspectedToken.text}>
            <div class="mini-hover-top">
              <div class="mini-word-meta">
                <strong class="mini-lemma">{inspectedToken.text}</strong>
                {#if inspectedToken.reading}
                  <span class="mini-reading">{inspectedToken.reading}</span>
                {/if}
                <span class="mini-badge" class:mini-badge-due={inspectedToken.kind === 'due'}>
                  {inspectedToken.kind === 'due' ? t.dueBadge : t.newBadge}
                </span>
              </div>
              <button
                type="button"
                class="mini-orig-btn"
                class:mini-orig-btn-active={isTokenOrig}
                onclick={() => toggleTokenOriginal(inspectedToken.id)}
              >
                {@render icon('eye', 12)}
                <span>{isTokenOrig ? t.restoredBtn : t.originalBtn}</span>
              </button>
            </div>

            <p class="mini-gloss">
              <span>{glossText}</span>
              {#if inspectedToken.originalText}
                <span class="mini-source">· {inspectedToken.originalText}</span>
              {/if}
            </p>

            <div class="mini-fsrs">
              <div class="mini-fsrs-btns">
                {#each ['again', 'hard', 'good', 'easy'] as const as rating (rating)}
                  <button
                    type="button"
                    class="fsrs-chip"
                    onclick={() => rateSampleToken(rating)}
                  >
                    <span>{t.ratings[rating].label}</span>
                  </button>
                {/each}
              </div>
              {#if ratedFeedback}
                <span class="fsrs-status">{ratedFeedback}</span>
              {/if}
            </div>
          </div>
        {/if}
      </div>

      <p class="hint-line">{t.hintLine}</p>

      <div class="action-row">
        <button type="button" class="btn-ghost" onclick={() => (step = 1)}>
          {t.backBtn}
        </button>
        <button
          type="button"
          class="btn-primary"
          disabled={finishing}
          onclick={() => void handleStartReading()}
        >
          {finishing ? t.savingBtn : t.startReadingBtn}
        </button>
      </div>
    </section>

    <button type="button" class="whisper-link" onclick={openOptionsPage}>
      {t.byokLink}
    </button>
  {:else}
    <section class="card card-done" aria-labelledby="done-heading">
      <div class="done-mark">
        {@render icon('checkCircle', 22)}
      </div>
      <h1 id="done-heading" class="heading">{t.doneTitle}</h1>
      <p class="done-sub">{t.doneSubtitle}</p>

      <div class="done-actions">
        <button type="button" class="btn-primary" onclick={closeOnboardingTab}>
          {t.closeTabBtn}
        </button>
        <button type="button" class="btn-secondary" onclick={openOptionsPage}>
          {@render icon('settings', 14)}
          <span>{t.openSettingsBtn}</span>
          {@render icon('externalLink', 13)}
        </button>
      </div>
    </section>
  {/if}
</main>

<style>
  :global(:root) {
    --paper: #faf8f4;
    --surface: #f2efe8;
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
    --line: rgba(22, 24, 29, 0.08);
    --line-strong: rgba(22, 24, 29, 0.15);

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
    --inlay-cobalt-text: #1c52b3;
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
      --inlay-border: rgba(255, 255, 255, 0.09);
      --inlay-border-strong: rgba(255, 255, 255, 0.16);
      --inlay-cobalt: #3b82f6;
      --inlay-cobalt-deep: #2563eb;
      --inlay-cobalt-pale: rgba(59, 130, 246, 0.18);
      --inlay-cobalt-text: #8ab4fa;
      --inlay-amber: #e59a3a;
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
    font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', 'PingFang SC',
      'Noto Sans SC', sans-serif;
    font-size: 15px;
    line-height: 1.55;
    -webkit-font-smoothing: antialiased;
    text-rendering: optimizeLegibility;
  }

  .shell {
    max-width: 520px;
    margin: 0 auto;
    min-height: 100vh;
    padding: 48px 20px 64px;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 18px;
  }

  .topbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 2px;
  }

  .brand {
    display: inline-flex;
    align-items: center;
    gap: 9px;
  }

  .brand-name {
    font-family: 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Noto Sans SC',
      sans-serif;
    font-size: 17px;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: var(--inlay-ink);
  }

  .step-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 11px;
    border-radius: 999px;
    border: 1px solid var(--inlay-border);
    background: var(--inlay-surface);
    color: var(--inlay-ink-muted);
    font-size: 12px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .step-pill-done {
    color: var(--inlay-cobalt-text);
    background: var(--inlay-cobalt-pale);
    border-color: rgba(35, 98, 209, 0.28);
  }

  .banner-error {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 14px;
    border-radius: 12px;
    background: var(--inlay-danger-soft);
    border: 1px solid var(--inlay-danger);
    color: var(--inlay-danger);
    font-size: 13px;
  }

  .card {
    background: var(--inlay-surface);
    border: 1px solid var(--inlay-border);
    border-radius: 18px;
    padding: 28px;
    box-shadow: 0 4px 20px rgba(22, 24, 29, 0.035);
    display: flex;
    flex-direction: column;
    gap: 24px;
  }

  .card-loading {
    gap: 14px;
  }

  .skeleton-line {
    height: 14px;
    border-radius: 999px;
    background: var(--inlay-surface-subtle);
  }

  .skeleton-lg {
    width: 48%;
    height: 22px;
  }

  .skeleton-md {
    width: 100%;
    height: 44px;
    border-radius: 12px;
  }

  .skeleton-sm {
    width: 72%;
  }

  .heading {
    margin: 0;
    font-family: 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Noto Sans SC',
      sans-serif;
    font-size: 22px;
    font-weight: 700;
    letter-spacing: -0.025em;
    line-height: 1.25;
    color: var(--inlay-ink);
  }

  .block {
    display: flex;
    flex-direction: column;
    gap: 9px;
  }

  .block-label {
    font-size: 13px;
    font-weight: 600;
    color: var(--inlay-ink-soft);
  }

  .seg-pills {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    width: 100%;
    box-sizing: border-box;
    gap: 4px;
    padding: 4px;
    border-radius: 12px;
    background: var(--inlay-surface-subtle);
    border: 1px solid var(--inlay-border);
  }

  .seg-pill {
    appearance: none;
    border: none;
    background: transparent;
    color: var(--inlay-ink-soft);
    padding: 7px 8px;
    border-radius: 9px;
    font-size: 13px;
    font-weight: 600;
    text-align: center;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    cursor: pointer;
    transition: background-color 140ms ease, color 140ms ease, box-shadow 140ms ease;
  }

  .seg-pill:hover:not(.seg-pill-active) {
    color: var(--inlay-ink);
  }

  .seg-pill-active {
    background: var(--inlay-surface);
    color: var(--inlay-ink);
    box-shadow: 0 1px 3px rgba(22, 24, 29, 0.08);
  }

  .lang-pair {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(128px, 1fr));
    gap: 10px;
  }

  .lang-card {
    appearance: none;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
    gap: 4px;
    min-width: 0;
    padding: 12px 14px;
    border-radius: 14px;
    border: 1px solid var(--inlay-border-strong);
    background: var(--inlay-bg);
    color: var(--inlay-ink);
    cursor: pointer;
    text-align: left;
    transition: border-color 140ms ease, background-color 140ms ease, box-shadow 140ms ease;
  }

  .lang-card:hover:not(.lang-card-active) {
    border-color: var(--inlay-cobalt);
  }

  .lang-card-active {
    border-color: var(--inlay-cobalt);
    background: var(--inlay-cobalt-pale);
    box-shadow: 0 0 0 1px var(--inlay-cobalt);
  }

  .lang-script {
    font-family: 'SF Pro Display', 'PingFang SC', 'Hiragino Sans', 'Noto Sans SC', sans-serif;
    font-size: 17px;
    font-weight: 700;
    color: var(--inlay-ink);
    line-height: 1.2;
    white-space: nowrap;
  }

  .lang-name {
    font-size: 12.5px;
    font-weight: 500;
    color: var(--inlay-ink-muted);
    line-height: 1.3;
  }

  .level-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .level-pill {
    appearance: none;
    /* Natural width: a stretched last row reads as a different kind of choice. */
    flex: 0 1 auto;
    min-width: 52px;
    padding: 8px 10px;
    border-radius: 10px;
    border: 1px solid var(--inlay-border-strong);
    background: var(--inlay-bg);
    color: var(--inlay-ink-soft);
    font-size: 13px;
    font-weight: 600;
    text-align: center;
    cursor: pointer;
    white-space: nowrap;
    transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
  }

  .level-pill:hover:not(.level-pill-active) {
    border-color: var(--inlay-cobalt);
    color: var(--inlay-ink);
  }

  .level-pill-active {
    background: var(--inlay-cobalt);
    border-color: var(--inlay-cobalt);
    color: #ffffff;
  }

  .level-caption {
    margin: 0;
    font-size: 12.5px;
    color: var(--inlay-ink-muted);
    font-variant-numeric: tabular-nums;
  }

  .cta-row {
    display: flex;
    justify-content: flex-end;
    padding-top: 2px;
  }

  .reading-card {
    border: 1px solid var(--inlay-border-strong);
    border-radius: 14px;
    background: var(--inlay-bg);
    padding: 18px 20px;
    display: flex;
    flex-direction: column;
    gap: 14px;
    transition: border-color 140ms ease;
  }

  .reading-card-peek {
    border-color: var(--inlay-cobalt);
  }

  .sample-copy {
    margin: 0;
    font-size: 16.5px;
    line-height: 1.78;
    color: var(--inlay-ink);
  }

  .sample-word {
    appearance: none;
    display: inline;
    font: inherit;
    line-height: inherit;
    padding: 1px 6px;
    margin: 0 1px;
    border: none;
    border-radius: 6px;
    cursor: pointer;
    font-weight: 600;
    transition: background-color 120ms ease, box-shadow 120ms ease, color 120ms ease;
  }

  .sample-word-new {
    background: var(--inlay-cobalt-pale);
    color: var(--inlay-cobalt-text);
    border-bottom: 1.5px solid var(--inlay-cobalt);
  }

  .sample-word-due {
    background: var(--inlay-amber-soft);
    color: var(--inlay-amber-text);
    border-bottom: 1.5px solid var(--inlay-amber);
  }

  .sample-word-orig {
    background: var(--inlay-surface-subtle);
    color: var(--inlay-ink-soft);
    border-bottom: 1.5px dashed var(--inlay-border-strong);
  }

  .sample-word-active.sample-word-new {
    box-shadow: 0 0 0 2px var(--inlay-cobalt);
  }

  .sample-word-active.sample-word-due {
    box-shadow: 0 0 0 2px var(--inlay-amber);
  }

  .mini-hover {
    border-radius: 12px;
    border: 1px solid var(--inlay-border-strong);
    background: var(--inlay-surface);
    padding: 12px 14px;
    box-shadow: 0 6px 18px rgba(22, 24, 29, 0.06);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .mini-hover-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .mini-word-meta {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 7px;
  }

  .mini-lemma {
    font-size: 17px;
    font-weight: 700;
    color: var(--inlay-ink);
  }

  .mini-reading {
    font-size: 13px;
    color: var(--inlay-ink-muted);
  }

  .mini-badge {
    font-size: 11px;
    font-weight: 600;
    padding: 1px 7px;
    border-radius: 999px;
    background: var(--inlay-cobalt-pale);
    color: var(--inlay-cobalt-text);
  }

  .mini-badge-due {
    background: var(--inlay-amber-soft);
    color: var(--inlay-amber-text);
  }

  .mini-orig-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 9px;
    border-radius: 999px;
    border: 1px solid var(--inlay-border-strong);
    background: var(--inlay-bg);
    color: var(--inlay-ink-soft);
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }

  .mini-orig-btn-active {
    border-color: var(--inlay-cobalt);
    background: var(--inlay-cobalt-pale);
    color: var(--inlay-cobalt-text);
  }

  .mini-gloss {
    margin: 0;
    font-size: 14px;
    color: var(--inlay-ink);
  }

  .mini-source {
    color: var(--inlay-ink-muted);
    font-size: 13px;
  }

  .mini-fsrs {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--inlay-border);
  }

  .mini-fsrs-btns {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 5px;
  }

  .fsrs-chip {
    appearance: none;
    padding: 4px 10px;
    border-radius: 7px;
    border: 1px solid var(--inlay-border-strong);
    background: var(--inlay-bg);
    color: var(--inlay-ink);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    transition: border-color 120ms ease, color 120ms ease;
  }

  .fsrs-chip:hover {
    border-color: var(--inlay-cobalt);
    color: var(--inlay-cobalt-text);
  }

  .fsrs-status {
    font-size: 12px;
    font-weight: 600;
    color: var(--inlay-cobalt-text);
    font-variant-numeric: tabular-nums;
  }

  .hint-line {
    margin: -8px 0 0;
    font-size: 12.5px;
    color: var(--inlay-ink-muted);
    text-align: center;
  }

  .action-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .btn-primary,
  .btn-secondary,
  .btn-ghost {
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    padding: 10px 18px;
    border-radius: 11px;
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
  }

  .btn-primary {
    border: 1px solid var(--inlay-cobalt);
    background: var(--inlay-cobalt);
    color: #ffffff;
  }

  .btn-primary:hover:not(:disabled) {
    background: var(--inlay-cobalt-deep);
    border-color: var(--inlay-cobalt-deep);
  }

  .btn-primary:disabled {
    opacity: 0.65;
    cursor: not-allowed;
  }

  .btn-secondary {
    border: 1px solid var(--inlay-border-strong);
    background: var(--inlay-surface-subtle);
    color: var(--inlay-ink);
  }

  .btn-secondary:hover {
    border-color: var(--inlay-cobalt);
  }

  .btn-ghost {
    border: 1px solid transparent;
    background: transparent;
    color: var(--inlay-ink-muted);
    padding-left: 10px;
    padding-right: 10px;
  }

  .btn-ghost:hover {
    color: var(--inlay-ink);
  }

  .whisper-link {
    appearance: none;
    align-self: center;
    border: none;
    background: transparent;
    padding: 4px 8px;
    color: var(--inlay-ink-muted);
    font-size: 12px;
    cursor: pointer;
    text-align: center;
    transition: color 140ms ease;
  }

  .whisper-link:hover {
    color: var(--inlay-cobalt-text);
    text-decoration: underline;
    text-underline-offset: 3px;
  }

  .card-done {
    align-items: center;
    text-align: center;
    gap: 12px;
    padding: 36px 28px;
  }

  .done-mark {
    width: 44px;
    height: 44px;
    border-radius: 999px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: var(--inlay-cobalt-pale);
    color: var(--inlay-cobalt-text);
    margin-bottom: 4px;
  }

  .done-sub {
    margin: 0 0 8px;
    font-size: 14.5px;
    color: var(--inlay-ink-soft);
  }

  .done-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 10px;
  }

  button:focus-visible {
    outline: 2px solid var(--inlay-focus);
    outline-offset: 2px;
  }

  @media (max-width: 520px) {
    .shell {
      padding: 24px 14px 48px;
    }

    .card {
      padding: 22px 18px;
    }

    .lang-pair {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  @media (max-width: 420px) {
    .seg-pills {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .seg-pill,
    .lang-card,
    .level-pill,
    .reading-card,
    .sample-word,
    .fsrs-chip,
    .btn-primary,
    .btn-secondary,
    .btn-ghost,
    .whisper-link {
      transition: none;
    }
  }
</style>
