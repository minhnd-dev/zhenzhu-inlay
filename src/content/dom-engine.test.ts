import { afterEach, describe, expect, it } from 'vitest';
import type { SentenceTransform, SpanReplacement } from '../shared/types.js';
import {
  applySentenceBlock,
  applyWordPhraseBlock,
  getOverlayTargetPayload,
  getWordMetadata,
  INLAY_STYLE_ID,
  markLemmaKnownLive,
  revertAll,
  setAltPeekActive,
  toggleTargetOriginal,
} from './dom-engine.js';

afterEach(() => {
  revertAll(document);
  document.body.innerHTML = '';
  document.head.innerHTML = '';
});

describe('applyWordPhraseBlock & revertAll', () => {
  it('replaces words across nested inline tags and restores exact original child nodes on revertAll', () => {
    document.body.innerHTML = '<p id="p1">Walk by the <strong>bank</strong> today.</p>';
    const p = document.getElementById('p1')!;
    const originalHtml = p.innerHTML;

    const replacements: SpanReplacement[] = [
      {
        spanId: 's0',
        start: 12,
        end: 16,
        matchedText: 'bank',
        replacementText: '银行',
        lemma: '银行',
        reading: 'yínháng',
        gloss: 'financial bank',
        confidence: 0.96,
        usedAi: true,
        isDue: false,
      },
    ];

    const applied = applyWordPhraseBlock(p, replacements, 'auto');
    expect(applied).toBe(true);
    expect(document.getElementById(INLAY_STYLE_ID)).not.toBeNull();
    expect(p.querySelector('strong .inlay-token')?.textContent).toContain('银行');
    expect(p.querySelector('strong .inlay-rt')?.textContent).toBe('yínháng');

    // Live mark known fades/removes reading & target styling
    const updated = markLemmaKnownLive('银行', 'auto', document);
    expect(updated).toBe(1);
    expect(p.querySelector('.inlay-rt')).toBeNull();
    expect(p.querySelector('.inlay-token')?.classList.contains('inlay-token-known')).toBe(true);

    // Exact revertAll restoration
    revertAll(document);
    expect(p.innerHTML).toBe(originalHtml);
    expect(document.getElementById(INLAY_STYLE_ID)).toBeNull();
  });

  it('never mutates protected code, pre, or contenteditable descendants', () => {
    document.body.innerHTML =
      '<div id="wrap"><div id="p1">Check <code>bank</code> and <pre>bank</pre> and <span contenteditable="true">bank</span> at the bank.</div></div>';
    const p = document.getElementById('p1')!;

    const replacements: SpanReplacement[] = [
      {
        spanId: 's1',
        start: 23,
        end: 27,
        matchedText: 'bank',
        replacementText: '银行',
        lemma: '银行',
        reading: 'yínháng',
        gloss: 'financial bank',
        confidence: 0.95,
        usedAi: true,
        isDue: true,
      },
    ];

    applyWordPhraseBlock(p, replacements, 'auto');
    expect(p.querySelector('code')?.textContent).toBe('bank');
    expect(p.querySelector('pre')?.textContent).toBe('bank');
    expect(p.querySelector('[contenteditable="true"]')?.textContent).toBe('bank');
    const token = p.querySelector('.inlay-token');
    expect(token?.classList.contains('inlay-token-due')).toBe(true);
  });

  it('regression: keeps <code>bank</code> 100% intact in both Word/Phrase and Sentence modes even if a range spans across it', () => {
    // Word/Phrase mode: span matching across text before & after <code>bank</code> must skip deleteContents()
    document.body.innerHTML = '<p id="wp">Walk to the <code>bank</code> to buy apples.</p>';
    const wp = document.getElementById('wp')!;
    const crossCodeSpan: SpanReplacement[] = [
      {
        spanId: 'cross_wp',
        start: 8,
        end: 15,
        matchedText: 'the to ',
        replacementText: '到',
        lemma: '到',
        reading: 'dào',
        gloss: 'to',
        confidence: 0.95,
        usedAi: true,
        isDue: false,
      },
    ];
    applyWordPhraseBlock(wp, crossCodeSpan, 'auto');
    expect(wp.querySelector('code')?.outerHTML).toBe('<code>bank</code>');
    expect(wp.querySelector('.inlay-token')).toBeNull();

    // Sentence mode: sentence spanning across <code>bank</code> must NOT delete <code>bank</code>
    document.body.innerHTML = '<p id="sp">Walk to the <code>bank</code> to buy apples.</p>';
    const sp = document.getElementById('sp')!;
    const crossCodeSentence: SentenceTransform[] = [
      {
        sentenceId: 'cross_sent',
        sourceSentence: 'Walk to the to buy apples.',
        targetSentence: '走去买苹果。',
        style: 'literal',
        triageScore: 3,
        unknownCount: 1,
        learningTargetCount: 1,
        hasDueWord: false,
        usedFallbackGloss: false,
        cacheHit: false,
        tokens: [
          {
            surface: '苹果',
            lemma: '苹果',
            reading: 'píngguǒ',
            gloss: 'apple',
            isKnown: false,
            isDue: false,
            isLearningTarget: true,
            showInlineGloss: false,
          },
        ],
      },
    ];
    applySentenceBlock(sp, crossCodeSentence, 'auto');
    expect(sp.querySelector('code')?.outerHTML).toBe('<code>bank</code>');
    expect(sp.querySelector('.inlay-sentence-wrap')).toBeNull();
  });
});

describe('applySentenceBlock', () => {
  it('renders pure inline sentences, preserves 100% punctuation/particles, omits inline badges/glosses, and attaches per-word metadata', () => {
    document.body.innerHTML = '<p id="s1">Yesterday, I walked to the bank to buy apples.</p>';
    const p = document.getElementById('s1')!;

    const transforms: SentenceTransform[] = [
      {
        sentenceId: 'sent_0',
        sourceSentence: 'Yesterday, I walked to the bank to buy apples.',
        targetSentence: '昨天，我走到银行买新鲜的苹果。',
        style: 'simplify',
        triageScore: 0.9,
        unknownCount: 3,
        learningTargetCount: 1,
        hasDueWord: true,
        usedFallbackGloss: true,
        cacheHit: false,
        tokens: [
          {
            surface: '昨天',
            lemma: '昨天',
            reading: 'zuótiān',
            gloss: 'yesterday',
            isKnown: true,
            isDue: false,
            isLearningTarget: false,
            showInlineGloss: false,
          },
          // Note: '，' is intentionally omitted from tokens
          {
            surface: '我',
            lemma: '我',
            reading: 'wǒ',
            gloss: 'I',
            isKnown: true,
            isDue: false,
            isLearningTarget: false,
            showInlineGloss: false,
          },
          {
            surface: '走到',
            lemma: '走到',
            reading: 'zǒudào',
            gloss: 'walk to',
            isKnown: false,
            isDue: false,
            isLearningTarget: false,
            showInlineGloss: true,
          },
          {
            surface: '银行',
            lemma: '银行',
            reading: 'yínháng',
            gloss: 'bank',
            isKnown: false,
            isDue: true,
            isLearningTarget: true,
            showInlineGloss: false,
          },
          // Note: '买', '新鲜', '的', and trailing '。' are omitted from tokens!
          {
            surface: '苹果',
            lemma: '苹果',
            reading: 'píngguǒ',
            gloss: 'apple',
            isKnown: true,
            isDue: false,
            isLearningTarget: false,
            showInlineGloss: false,
          },
        ],
      },
    ];

    const ok = applySentenceBlock(p, transforms, 'auto');
    expect(ok).toBe(true);

    const wrap = p.querySelector<HTMLElement>('.inlay-sentence-wrap')!;
    expect(wrap).not.toBeNull();
    // Pure inline rendering: no block layout, no SIMPLIFIED inline badge, no (gloss) parentheses
    const styleText = document.getElementById(INLAY_STYLE_ID)?.textContent ?? '';
    expect(styleText).toContain('.inlay-sentence-wrap {\n  display: inline;');
    expect(styleText).not.toContain('display: block');
    expect(styleText).not.toContain('display: inline-block');
    expect(p.querySelector('.inlay-simplify-pill')).toBeNull();
    expect(p.querySelector('.inlay-mini-gloss')).toBeNull();
    expect(wrap.textContent).not.toContain('Simplified');
    expect(wrap.textContent).not.toContain('(walk to)');

    // 100% of punctuation and omitted particles ('，', '买新鲜的', '。') preserved verbatim!
    const clone = wrap.cloneNode(true) as Element;
    for (const rt of clone.querySelectorAll('rt, rp')) rt.remove();
    expect(clone.textContent).toBe('昨天，我走到银行买新鲜的苹果。');

    // Every word wrapped in .inlay-word carrying word + enclosing sentence metadata (including gap-filled 买, 新鲜, 的)
    const words = wrap.querySelectorAll<HTMLElement>('.inlay-word');
    expect(words.length).toBe(8);
    const bankWord = wrap.querySelector<HTMLElement>('.inlay-word[data-inlay-lemma="银行"]')!;
    expect(bankWord.classList.contains('inlay-word-target')).toBe(true);
    expect(bankWord.classList.contains('inlay-word-due')).toBe(true);
    expect(bankWord.dataset.inlayLemma).toBe('银行');
    expect(bankWord.dataset.inlaySentenceId).toBe('sent_0');

    const meta = getWordMetadata(bankWord)!;
    expect(meta.word.lemma).toBe('银行');
    expect(meta.sentenceWrapEl).toBe(wrap);
    expect(meta.transform.sourceSentence).toBe('Yesterday, I walked to the bank to buy apples.');

    const payload = getOverlayTargetPayload(bankWord);
    expect(payload).toMatchObject({
      kind: 'sentence_i1',
      element: wrap,
      focusedToken: expect.objectContaining({ lemma: '银行' }),
      isReverted: false,
    });

    // Known word should not render ruby in auto mode
    expect(words[0]!.querySelector('rt')).toBeNull();

    // Live mark known updates .inlay-word cleanly
    expect(markLemmaKnownLive('银行', 'auto', document)).toBe(1);
    expect(bankWord.classList.contains('inlay-token-known')).toBe(true);
    expect(bankWord.classList.contains('inlay-word-due')).toBe(false);
    expect(bankWord.querySelector('rt')).toBeNull();
  });

  it('regression: makes 100% of words hoverable when LLM omits 的/了/朋友 or mis-orders tokens, keeping 。 as plain text', () => {
    document.body.innerHTML = '<p id="s_gap">She ordered a cup of coffee and drank it with her friend.</p>';
    const p = document.getElementById('s_gap')!;

    const transforms: SentenceTransform[] = [
      {
        sentenceId: 'sent_gap',
        sourceSentence: 'She ordered a cup of coffee and drank it with her friend.',
        targetSentence: '她点了一杯咖啡和朋友一起喝。',
        style: 'literal',
        triageScore: 3,
        unknownCount: 1,
        learningTargetCount: 1,
        hasDueWord: false,
        usedFallbackGloss: false,
        cacheHit: false,
        // Intentionally omit '了', '朋友' (and include '的' test in second sentence), and swap '喝' before '一起'
        tokens: [
          {
            surface: '她',
            lemma: '她',
            reading: 'tā',
            gloss: 'she',
            isKnown: true,
            isDue: false,
            isLearningTarget: false,
            showInlineGloss: false,
          },
          {
            surface: '点',
            lemma: '点',
            reading: 'diǎn',
            gloss: 'order',
            isKnown: true,
            isDue: false,
            isLearningTarget: false,
            showInlineGloss: false,
          },
          {
            surface: '一杯',
            lemma: '一杯',
            reading: 'yībēi',
            gloss: 'a cup of',
            isKnown: true,
            isDue: false,
            isLearningTarget: false,
            showInlineGloss: false,
          },
          {
            surface: '咖啡',
            lemma: '咖啡',
            reading: 'kāfēi',
            gloss: 'coffee',
            isKnown: false,
            isDue: false,
            isLearningTarget: true,
            showInlineGloss: false,
          },
          {
            surface: '和',
            lemma: '和',
            reading: 'hé',
            gloss: 'and / with',
            isKnown: true,
            isDue: false,
            isLearningTarget: false,
            showInlineGloss: false,
          },
          // Mis-ordered: '喝' comes before '一起', and '朋友' is completely omitted!
          {
            surface: '喝',
            lemma: '喝',
            reading: 'hē',
            gloss: 'drink',
            isKnown: true,
            isDue: false,
            isLearningTarget: false,
            showInlineGloss: false,
          },
          {
            surface: '一起',
            lemma: '一起',
            reading: 'yīqǐ',
            gloss: 'together',
            isKnown: true,
            isDue: false,
            isLearningTarget: false,
            showInlineGloss: false,
          },
        ],
      },
    ];

    applySentenceBlock(p, transforms, 'auto', { targetLang: 'zh', nativeLang: 'vi' });
    const wrap = p.querySelector<HTMLElement>('.inlay-sentence-wrap')!;

    // Verify full text is preserved verbatim
    const clone = wrap.cloneNode(true) as Element;
    for (const rt of clone.querySelectorAll('rt, rp')) rt.remove();
    expect(clone.textContent).toBe('她点了一杯咖啡和朋友一起喝。');

    // Omitted '了' and '朋友' are BOTH wrapped in hoverable .inlay-word spans with real reading & VI gloss!
    const leWord = wrap.querySelector<HTMLElement>('.inlay-word[data-inlay-surface="了"]')!;
    expect(leWord).not.toBeNull();
    expect(leWord.dataset.inlayReading).toBe('le');
    expect(leWord.dataset.inlayGloss).toContain('rồi');
    expect(getWordMetadata(leWord)?.word.reading).toBe('le');

    const friendWord = wrap.querySelector<HTMLElement>('.inlay-word[data-inlay-surface="朋友"]')!;
    expect(friendWord).not.toBeNull();
    expect(friendWord.dataset.inlayReading).toBe('péngyou');
    expect(friendWord.dataset.inlayGloss).toBe('bạn bè');

    // Mis-ordered '一起' kept its token gloss, and trailing '。' stayed plain text!
    const togetherWord = wrap.querySelector<HTMLElement>('.inlay-word[data-inlay-surface="一起"]')!;
    expect(togetherWord).not.toBeNull();
    expect(togetherWord.dataset.inlayGloss).toBe('together');
    expect(wrap.querySelector('.inlay-word[data-inlay-surface="。"]')).toBeNull();
    expect(wrap.lastChild?.nodeType).toBe(Node.TEXT_NODE);
    expect(wrap.lastChild?.textContent).toBe('。');

    // Also verify '的' in English gloss mode & Japanese particle lookup
    document.body.innerHTML = '<p id="s_de">My friend likes hot coffee.</p><p id="s_ja">She drinks coffee.</p>';
    const pDe = document.getElementById('s_de')!;
    const pJa = document.getElementById('s_ja')!;
    applySentenceBlock(
      pDe,
      [
        {
          sentenceId: 's_de',
          sourceSentence: 'My friend likes hot coffee.',
          targetSentence: '我的朋友喜欢热咖啡。',
          style: 'literal',
          triageScore: 2,
          unknownCount: 1,
          learningTargetCount: 1,
          hasDueWord: false,
          usedFallbackGloss: false,
          cacheHit: false,
          tokens: [],
        },
      ],
      'auto',
      { targetLang: 'zh', nativeLang: 'en' },
    );
    const deWord = pDe.querySelector<HTMLElement>('.inlay-word[data-inlay-surface="的"]')!;
    expect(deWord).not.toBeNull();
    expect(deWord.dataset.inlayReading).toBe('de');
    expect(deWord.dataset.inlayGloss).toContain('possessive');

    applySentenceBlock(
      pJa,
      [
        {
          sentenceId: 's_ja',
          sourceSentence: 'She drinks coffee.',
          targetSentence: '彼女はコーヒーを飲みました。',
          style: 'literal',
          triageScore: 2,
          unknownCount: 1,
          learningTargetCount: 1,
          hasDueWord: false,
          usedFallbackGloss: false,
          cacheHit: false,
          tokens: [],
        },
      ],
      'auto',
      { targetLang: 'ja', nativeLang: 'vi' },
    );
    const waWord = pJa.querySelector<HTMLElement>('.inlay-word[data-inlay-surface="は"]')!;
    expect(waWord).not.toBeNull();
    expect(waWord.dataset.inlayReading).toBe('wa');
    expect(waWord.dataset.inlayGloss).toContain('chủ đề');
  });

  it('toggleTargetOriginal flips both Sentence i+1 and Word/Phrase spans cleanly to Original and back', () => {
    document.body.innerHTML =
      '<p id="mix">Walk to the bank today.</p><p id="sent">She went home early.</p>';
    const mix = document.getElementById('mix')!;
    const sent = document.getElementById('sent')!;

    applyWordPhraseBlock(
      mix,
      [
        {
          spanId: 'w0',
          start: 12,
          end: 16,
          matchedText: 'bank',
          replacementText: '银行',
          lemma: '银行',
          reading: 'yínháng',
          gloss: 'bank',
          confidence: 0.96,
          usedAi: true,
          isDue: false,
        },
      ],
      'auto',
    );

    applySentenceBlock(
      sent,
      [
        {
          sentenceId: 's_toggle',
          sourceSentence: 'She went home early.',
          targetSentence: '她很早就回家了。',
          style: 'literal',
          triageScore: 2,
          unknownCount: 1,
          learningTargetCount: 1,
          hasDueWord: false,
          usedFallbackGloss: false,
          cacheHit: false,
          tokens: [
            {
              surface: '回家',
              lemma: '回家',
              reading: 'huíjiā',
              gloss: 'go home',
              isKnown: false,
              isDue: false,
              isLearningTarget: true,
              showInlineGloss: false,
            },
          ],
        },
      ],
      'auto',
    );

    // Toggle Word/Phrase to Original and back
    const tokenEl = mix.querySelector<HTMLElement>('.inlay-token')!;
    const wpToOrig = toggleTargetOriginal(tokenEl)!;
    expect(wpToOrig.isReverted).toBe(true);
    expect(tokenEl.classList.contains('inlay-reverted')).toBe(true);
    expect(tokenEl.textContent).toBe('bank');

    const wpToTrans = toggleTargetOriginal(tokenEl)!;
    expect(wpToTrans.isReverted).toBe(false);
    expect(tokenEl.classList.contains('inlay-reverted')).toBe(false);
    expect(tokenEl.querySelector('rt')?.textContent).toBe('yínháng');

    // Toggle Sentence i+1 via a child .inlay-word to Original and back
    const wordEl = sent.querySelector<HTMLElement>('.inlay-word')!;
    const wrapEl = sent.querySelector<HTMLElement>('.inlay-sentence-wrap')!;
    const sentToOrig = toggleTargetOriginal(wordEl)!;
    expect(sentToOrig.isReverted).toBe(true);
    expect(sentToOrig.targetEl).toBe(wrapEl);
    expect(wrapEl.classList.contains('inlay-reverted')).toBe(true);
    expect(wrapEl.textContent).toBe('She went home early.');

    const sentToTrans = toggleTargetOriginal(wrapEl)!;
    expect(sentToTrans.isReverted).toBe(false);
    expect(wrapEl.classList.contains('inlay-reverted')).toBe(false);
    const homeWord = wrapEl.querySelector<HTMLElement>('.inlay-word[data-inlay-lemma="回家"]')!;
    expect(homeWord).not.toBeNull();
    expect(getWordMetadata(homeWord)?.word.lemma).toBe('回家');
  });
});

describe('Fault injection: SPA mid-flight detachment', () => {
  it('safely no-ops with zero exception when block is detached before apply runs', () => {
    document.body.innerHTML = '<p id="detached">Walk by the bank today.</p>';
    const p = document.getElementById('detached')!;
    p.remove();

    const replacements: SpanReplacement[] = [
      {
        spanId: 's0',
        start: 12,
        end: 16,
        matchedText: 'bank',
        replacementText: '银行',
        lemma: '银行',
        reading: 'yínháng',
        gloss: 'bank',
        confidence: 0.96,
        usedAi: true,
        isDue: false,
      },
    ];

    const transforms: SentenceTransform[] = [
      {
        sentenceId: 'sent_0',
        sourceSentence: 'Walk by the bank today.',
        targetSentence: '今天去银行散步。',
        style: 'literal',
        triageScore: 0.85,
        unknownCount: 1,
        learningTargetCount: 1,
        hasDueWord: false,
        usedFallbackGloss: false,
        cacheHit: false,
        tokens: [],
      },
    ];

    expect(() => applyWordPhraseBlock(p, replacements, 'auto')).not.toThrow();
    expect(applyWordPhraseBlock(p, replacements, 'auto')).toBe(false);
    expect(() => applySentenceBlock(p, transforms, 'auto')).not.toThrow();
    expect(applySentenceBlock(p, transforms, 'auto')).toBe(false);
  });
});

describe('Depth 2 Phrase per-word hover & Hold-Alt global peek', () => {
  it('renders Depth 2 Phrase tokens as individually hoverable .inlay-word spans, preserves punctuation, and flips the whole phrase on toggleTargetOriginal', () => {
    document.body.innerHTML = '<p id="p2">Let us go to the bank right now.</p>';
    const p = document.getElementById('p2')!;

    const phraseRep: SpanReplacement = {
      spanId: 'phrase_0',
      start: 7,
      end: 21,
      matchedText: 'go to the bank',
      replacementText: '去一下银行，',
      lemma: '银行',
      reading: 'qù yīxià yínháng',
      gloss: 'go to the bank',
      confidence: 0.94,
      usedAi: true,
      isDue: false,
      isPhrase: true,
      tokens: [
        {
          surface: '去',
          lemma: '去',
          reading: 'qù',
          gloss: 'go',
          isKnown: true,
          isDue: false,
          isLearningTarget: false,
          showInlineGloss: false,
        },
        {
          surface: '银行',
          lemma: '银行',
          reading: 'yínháng',
          gloss: 'bank',
          isKnown: false,
          isDue: true,
          isLearningTarget: true,
          showInlineGloss: false,
        },
      ],
    };

    const ok = applyWordPhraseBlock(p, [phraseRep], 'auto');
    expect(ok).toBe(true);

    const phraseWrap = p.querySelector<HTMLElement>('.inlay-token.inlay-phrase-wrap')!;
    expect(phraseWrap).not.toBeNull();

    // Preserves omitted '一下' and trailing '，' verbatim!
    const clone = phraseWrap.cloneNode(true) as Element;
    for (const rt of clone.querySelectorAll('rt, rp')) rt.remove();
    expect(clone.textContent).toBe('去一下银行，');

    const words = phraseWrap.querySelectorAll<HTMLElement>('.inlay-word');
    expect(words.length).toBe(3);
    const bankWord = phraseWrap.querySelector<HTMLElement>('.inlay-word[data-inlay-lemma="银行"]')!;
    expect(bankWord.classList.contains('inlay-word-due')).toBe(true);

    const payload = getOverlayTargetPayload(bankWord);
    expect(payload).toMatchObject({
      kind: 'sentence_i1',
      element: phraseWrap,
      focusedToken: expect.objectContaining({ lemma: '银行' }),
      transform: expect.objectContaining({
        sourceSentence: 'go to the bank',
        targetSentence: '去一下银行，',
      }),
      isReverted: false,
    });

    // Toggling any child word flips the whole phrase back to matchedText and restores cleanly
    const toOrig = toggleTargetOriginal(bankWord)!;
    expect(toOrig.isReverted).toBe(true);
    expect(toOrig.targetEl).toBe(phraseWrap);
    expect(phraseWrap.textContent).toBe('go to the bank');

    const toTrans = toggleTargetOriginal(phraseWrap)!;
    expect(toTrans.isReverted).toBe(false);
    expect(phraseWrap.querySelectorAll('.inlay-word').length).toBe(3);
  });

  it('setAltPeekActive(true) temporarily shows original text while leaving user-reverted spans untouched, and restores translated nodes on false', () => {
    document.body.innerHTML =
      '<p id="w1">Walk to the bank and park.</p><p id="s1">She went home early.</p>';
    const w1 = document.getElementById('w1')!;
    const s1 = document.getElementById('s1')!;

    applyWordPhraseBlock(
      w1,
      [
        {
          spanId: 'w_bank',
          start: 12,
          end: 16,
          matchedText: 'bank',
          replacementText: '银行',
          lemma: '银行',
          reading: 'yínháng',
          gloss: 'bank',
          confidence: 0.96,
          usedAi: true,
          isDue: false,
        },
        {
          spanId: 'w_park',
          start: 21,
          end: 25,
          matchedText: 'park',
          replacementText: '公园',
          lemma: '公园',
          reading: 'gōngyuán',
          gloss: 'park',
          confidence: 0.96,
          usedAi: true,
          isDue: false,
        },
      ],
      'auto',
    );

    applySentenceBlock(
      s1,
      [
        {
          sentenceId: 'sent_peek',
          sourceSentence: 'She went home early.',
          targetSentence: '她很早就回家了。',
          style: 'literal',
          triageScore: 2,
          unknownCount: 1,
          learningTargetCount: 1,
          hasDueWord: false,
          usedFallbackGloss: false,
          cacheHit: false,
          tokens: [
            {
              surface: '回家',
              lemma: '回家',
              reading: 'huíjiā',
              gloss: 'go home',
              isKnown: false,
              isDue: false,
              isLearningTarget: true,
              showInlineGloss: false,
            },
          ],
        },
      ],
      'auto',
    );

    const tokens = w1.querySelectorAll<HTMLElement>('.inlay-token');
    const bankSpan = tokens[0]!;
    const parkSpan = tokens[1]!;
    const sentWrap = s1.querySelector<HTMLElement>('.inlay-sentence-wrap')!;

    // User manually reverts 'park' beforehand
    toggleTargetOriginal(parkSpan);
    expect(parkSpan.classList.contains('inlay-reverted')).toBe(true);

    // Hold Alt -> active non-reverted spans show original text with .inlay-alt-peek
    const peeked = setAltPeekActive(true, document);
    expect(peeked).toBe(2);
    expect(bankSpan.classList.contains('inlay-alt-peek')).toBe(true);
    expect(bankSpan.textContent).toBe('bank');
    expect(sentWrap.classList.contains('inlay-alt-peek')).toBe(true);
    expect(sentWrap.textContent).toBe('She went home early.');
    // User-reverted span was left untouched
    expect(parkSpan.classList.contains('inlay-alt-peek')).toBe(false);
    expect(parkSpan.classList.contains('inlay-reverted')).toBe(true);

    // Release Alt -> restores translated DOM nodes cleanly while keeping user-reverted span reverted
    const restored = setAltPeekActive(false, document);
    expect(restored).toBe(2);
    expect(bankSpan.classList.contains('inlay-alt-peek')).toBe(false);
    expect(bankSpan.querySelector('rt')?.textContent).toBe('yínháng');
    expect(sentWrap.classList.contains('inlay-alt-peek')).toBe(false);
    expect(sentWrap.querySelector<HTMLElement>('.inlay-word[data-inlay-lemma="回家"]')).not.toBeNull();
    expect(parkSpan.classList.contains('inlay-reverted')).toBe(true);
    expect(parkSpan.textContent).toBe('park');
  });

  it('leaves a sentence untranslated when it starts or ends inside a link, and keeps the page\'s empty anchors', () => {
    document.body.innerHTML = '';
    const p = document.createElement('p');
    // The second sentence starts inside the link; the empty named anchor belongs to the page.
    p.innerHTML =
      '<a id="top" name="top"></a>First one. <a href="https://example.com/x">Second starts here</a> and ends out here.';
    document.body.appendChild(p);
    const transform = (id: string, source: string) => ({
      sentenceId: id,
      sourceSentence: source,
      targetSentence: '译文。',
      style: 'literal' as const,
      triageScore: 4,
      unknownCount: 0,
      learningTargetCount: 0,
      hasDueWord: false,
      usedFallbackGloss: false,
      tokens: [],
      cacheHit: false,
    });

    applySentenceBlock(
      p,
      [transform('s1', 'First one.'), transform('s2', 'here and ends out here.')],
      'auto',
    );

    const link = p.querySelector('a[href]');
    expect(link?.textContent).toBe('Second starts here');
    expect(p.textContent).toContain('and ends out here.');
    expect(p.querySelector('a#top')).not.toBeNull();
    expect(p.querySelectorAll('.inlay-sentence-wrap')).toHaveLength(1);
  });

  it('restores clickable <a> links on Show Original and Alt-peek, and keeps dominant links clickable while translated', () => {
    document.body.innerHTML = '';

    // 1. Sentence spanning an inline link
    const pInline = document.createElement('p');
    pInline.innerHTML = 'Read the <a href="https://example.com/post" target="_blank">full article</a> today.';
    document.body.appendChild(pInline);

    applySentenceBlock(
      pInline,
      [
        {
          sentenceId: 's_inline',
          sourceSentence: 'Read the full article today.',
          targetSentence: '今天阅读完整文章。',
          style: 'literal',
          triageScore: 4,
          unknownCount: 1,
          learningTargetCount: 1,
          hasDueWord: false,
          usedFallbackGloss: false,
          tokens: [
            {
              surface: '完整',
              lemma: '完整',
              reading: 'wánzhěng',
              gloss: 'complete',
              isKnown: false,
              isDue: false,
              isLearningTarget: true,
              showInlineGloss: false,
            },
          ],
          cacheHit: false,
        },
      ],
      'auto',
    );

    const inlineWrap = pInline.querySelector<HTMLElement>('.inlay-sentence-wrap')!;
    expect(inlineWrap).not.toBeNull();
    // No phantom empty <a> left behind
    expect(pInline.querySelectorAll('a')).toHaveLength(0);

    // Alt-peek restores the clickable <a>
    setAltPeekActive(true, document);
    const peekLink = inlineWrap.querySelector('a');
    expect(peekLink?.getAttribute('href')).toBe('https://example.com/post');
    expect(peekLink?.textContent).toBe('full article');
    setAltPeekActive(false, document);
    expect(inlineWrap.querySelector('a')).toBeNull();

    // Show Original restores the clickable <a> and can toggle back to translated & original again
    toggleTargetOriginal(inlineWrap);
    const restoredLink = inlineWrap.querySelector('a');
    expect(restoredLink?.getAttribute('href')).toBe('https://example.com/post');
    expect(restoredLink?.textContent).toBe('full article');
    toggleTargetOriginal(inlineWrap);
    expect(inlineWrap.querySelector('a')).toBeNull();
    toggleTargetOriginal(inlineWrap);
    expect(inlineWrap.querySelector('a')?.getAttribute('href')).toBe('https://example.com/post');

    // 2. Linked headline (<p><a href="...">Title</a>.</p>) stays clickable while translated AND reverted
    const pHeadline = document.createElement('p');
    pHeadline.innerHTML = '<a href="https://example.com/news" rel="noopener">Breaking news today</a>.';
    document.body.appendChild(pHeadline);

    applySentenceBlock(
      pHeadline,
      [
        {
          sentenceId: 's_head',
          sourceSentence: 'Breaking news today.',
          targetSentence: '今日突发新闻。',
          style: 'literal',
          triageScore: 4,
          unknownCount: 0,
          learningTargetCount: 0,
          hasDueWord: false,
          usedFallbackGloss: false,
          tokens: [],
          cacheHit: false,
        },
      ],
      'auto',
    );

    const headWrap = pHeadline.querySelector<HTMLElement>('.inlay-sentence-wrap')!;
    const translatedAnchor = headWrap.querySelector('a');
    expect(translatedAnchor?.getAttribute('href')).toBe('https://example.com/news');
    expect(translatedAnchor?.textContent).toBe('今日突发新闻。');
    expect(headWrap.querySelectorAll('a')).toHaveLength(1);
    // The link was moved into the translation whole: no empty <a> shell is left beside it.
    expect(pHeadline.querySelectorAll('a')).toHaveLength(1);

    toggleTargetOriginal(headWrap);
    const origAnchor = headWrap.querySelector('a');
    expect(origAnchor?.getAttribute('href')).toBe('https://example.com/news');
    expect(origAnchor?.textContent).toBe('Breaking news today');

    // 3. Word/Phrase skips spans crossing an <a> boundary, while replacing words cleanly inside an <a>
    const pWord = document.createElement('p');
    pWord.innerHTML = 'Visit the <a href="https://example.com/bank">downtown bank</a> now.';
    document.body.appendChild(pWord);

    applyWordPhraseBlock(
      pWord,
      [
        {
          spanId: 'cross_link',
          start: 6,
          end: 23,
          matchedText: 'the downtown bank',
          replacementText: '市中心银行',
          lemma: '市中心银行',
          reading: 'shìzhōngxīn yínháng',
          gloss: 'downtown bank',
          confidence: 0.95,
          usedAi: true,
          isDue: false,
        },
        {
          spanId: 'inside_link',
          start: 19,
          end: 23,
          matchedText: 'bank',
          replacementText: '银行',
          lemma: '银行',
          reading: 'yínháng',
          gloss: 'bank',
          confidence: 0.95,
          usedAi: true,
          isDue: false,
        },
      ],
      'auto',
    );

    const anchor = pWord.querySelector('a');
    expect(anchor?.getAttribute('href')).toBe('https://example.com/bank');
    expect(pWord.querySelector('[data-inlay-span-id="cross_link"]')).toBeNull();
    const insideToken = anchor?.querySelector<HTMLElement>('[data-inlay-span-id="inside_link"]');
    expect(insideToken).not.toBeNull();
    toggleTargetOriginal(insideToken!);
    expect(anchor?.textContent).toBe('downtown bank');
  });
});
