<script lang="ts">
  import type { Snippet } from 'svelte';
  import { getProCopy } from '../shared/pro-copy.js';
  import type { NativeLang, TargetLang } from '../shared/types.js';

  interface Props {
    nativeLang: NativeLang;
    targetLang: TargetLang;
    paid: boolean;
    busy: boolean;
    onChoose: (plan: 'monthly' | 'annual') => void;
    onByok: () => void;
    children?: Snippet;
  }

  const { nativeLang, targetLang, paid, busy, onChoose, onByok, children }: Props = $props();
  const copy = $derived(getProCopy(nativeLang));

  const samples: Record<TargetLang, { word: string; sentence: string; reading?: string; wordReading?: string }> = {
    zh: { word: '图书馆', wordReading: 'túshūguǎn', sentence: '我们今天去图书馆吧。', reading: 'Wǒmen jīntiān qù túshūguǎn ba.' },
    ja: { word: '図書館', wordReading: 'としょかん', sentence: '今日は図書館に行こう。', reading: 'きょうは としょかんに いこう。' },
    ko: { word: '도서관', sentence: '오늘 도서관에 가자.' },
    es: { word: 'biblioteca', sentence: 'Vamos a la biblioteca hoy.' },
    en: { word: 'library', sentence: 'Let’s go to the library today.' },
  };
  const sample = $derived(samples[targetLang]);
</script>

<section class="pro-intro" aria-labelledby="inlay-pro-name">
  <div>
    <p class="product-name">Inlay Pro</p>
    <h2 id="inlay-pro-name">{copy.title}</h2>
    <p>{copy.intro}</p>
  </div>
  <div class="demo">
    <h3>{copy.demoTitle}</h3>
    <div class="example">
      <span>{copy.word}</span>
      <p>
        {#if targetLang === 'en' || nativeLang === 'vi'}
          Hôm nay mình đến <mark lang={targetLang}><ruby>{sample.word}{#if sample.wordReading}<rt>{sample.wordReading}</rt>{/if}</ruby></mark> nhé.
        {:else}
          Let’s go to the <mark lang={targetLang}><ruby>{sample.word}{#if sample.wordReading}<rt>{sample.wordReading}</rt>{/if}</ruby></mark> today.
        {/if}
      </p>
    </div>
    <div class="example sentence">
      <span>{copy.sentence}</span>
      <p lang={targetLang}>{sample.sentence}</p>
      {#if sample.reading}<small lang={targetLang === 'zh' ? 'zh-Latn' : targetLang}>{sample.reading}</small>{/if}
    </div>
    <small>{copy.demoNote}</small>
  </div>
</section>

{@render children?.()}

<div class="plan-grid">
  <section class="plan">
    <h3>{copy.free}</h3>
    <p class="price">{copy.freePrice}</p>
    <ul>{#each copy.freeFeatures as feature (feature)}<li>{feature}</li>{/each}</ul>
  </section>
  <section class="plan featured">
    <h3>Inlay Pro</h3>
    <ul>{#each copy.proFeatures as feature (feature)}<li>{feature}</li>{/each}</ul>
    {#if !paid}
      <div class="plan-actions">
        <button class="annual" type="button" disabled={busy} onclick={() => onChoose('annual')}>
          <span>{copy.getAnnual} · {copy.annual}</span><small>{copy.savings}</small>
        </button>
        <button type="button" disabled={busy} onclick={() => onChoose('monthly')}>
          {copy.getMonthly} · {copy.monthly}
        </button>
      </div>
    {/if}
  </section>
  <section class="plan">
    <h3>{copy.byok}</h3>
    <p class="price">{copy.byokPrice}</p>
    <ul>{#each copy.byokFeatures as feature (feature)}<li>{feature}</li>{/each}</ul>
    <button type="button" onclick={onByok}>{copy.setupKey}</button>
  </section>
</div>

<section class="faq">
  <h3>{copy.faq}</h3>
  {#each copy.faqItems as [question, answer] (question)}
    <details><summary>{question}</summary><p>{answer}</p></details>
  {/each}
  <a href="https://github.com/minhnd-dev/zhenzhu-inlay" target="_blank" rel="noopener noreferrer">{copy.source}</a>
</section>

<style>
  h2, h3, p { margin: 0; }
  .pro-intro {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 0.9fr);
    gap: clamp(18px, 3vw, 40px);
    align-items: center;
    padding: clamp(18px, 3.5vw, 42px);
    border: 1px solid var(--inlay-border-strong);
    border-radius: 16px;
    background: var(--inlay-surface);
  }
  .product-name { font-weight: 700; color: var(--inlay-cobalt-text); }
  h2 {
    margin: 10px 0 14px;
    font-family: ui-serif, Georgia, serif;
    font-weight: 600;
    font-size: clamp(1.8rem, 4vw, 2.75rem);
    line-height: 1.06;
    letter-spacing: -0.035em;
  }
  .pro-intro p, .faq p { color: var(--inlay-ink-soft); line-height: 1.55; }
  .demo { display: grid; gap: 8px; min-width: 0; }
  h3 { font-size: 1rem; line-height: 1.3; }
  .example {
    padding: 12px;
    border: 1px solid var(--inlay-border);
    border-radius: 10px;
    background: var(--inlay-surface-subtle);
  }
  .example span, small { color: var(--inlay-ink-muted); }
  .example span { font-size: 0.78rem; font-weight: 700; }
  .example p { font-size: 1rem; margin-top: 4px; }
  .sentence { background: var(--inlay-cobalt-pale); }
  mark { background: var(--inlay-cobalt-pale); color: var(--inlay-cobalt-text); }
  ruby { ruby-align: center; }
  .plan-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.35fr) minmax(0, 1fr);
    gap: 12px;
  }
  .plan, .faq {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 16px;
    background: var(--inlay-surface);
    border: 1px solid var(--inlay-border-strong);
    border-radius: 12px;
  }
  .featured { border-color: var(--inlay-cobalt-text); }
  .price { color: var(--inlay-ink-muted); font-weight: 600; }
  ul { flex: 1; margin: 0; padding-inline-start: 1.25em; color: var(--inlay-ink-soft); }
  li + li { margin-top: 0.35em; }
  .plan-actions { display: grid; gap: 7px; }
  button {
    border: 1px solid var(--inlay-border-strong);
    background: var(--inlay-surface-subtle);
    color: var(--inlay-ink);
    border-radius: 8px;
    padding: 8px 10px;
    font: inherit;
    font-weight: 650;
    cursor: pointer;
  }
  button:hover:not(:disabled) { border-color: var(--inlay-cobalt-text); }
  button:disabled { opacity: 0.65; cursor: wait; }
  .annual { display: grid; gap: 1px; background: var(--inlay-cobalt); color: #fff; }
  .annual small { color: inherit; }
  .faq details { border-top: 1px solid var(--inlay-border); padding-top: 8px; }
  summary { cursor: pointer; font-weight: 600; }
  .faq p { margin-top: 6px; }
  .faq a { color: var(--inlay-cobalt-text); align-self: flex-start; }
  @media (max-width: 700px) {
    .pro-intro, .plan-grid { grid-template-columns: minmax(0, 1fr); }
    .featured { grid-row: 1; }
  }
</style>
