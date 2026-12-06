<script lang="ts">
  import { getProCopy } from '../shared/pro-copy.js';
  import type { NativeLang } from '../shared/types.js';

  const { nativeLang }: { nativeLang: NativeLang } = $props();
  const copy = $derived(getProCopy(nativeLang));
</script>

<section class="faq" aria-labelledby="pro-faq-title">
  <h3 id="pro-faq-title">{copy.faq}</h3>
  {#each copy.faqItems as [question, answer] (question)}
    <details>
      <summary>{question}</summary>
      <p>{answer}</p>
    </details>
  {/each}
  <a href="https://github.com/minhnd-dev/zhenzhu-inlay" target="_blank" rel="noopener noreferrer">{copy.source}</a>
</section>

<style>
  .faq {
    display: flex;
    flex-direction: column;
    padding: 18px 22px;
    background: var(--inlay-surface);
    border: 1px solid var(--inlay-border);
    border-radius: 14px;
  }
  h3 { margin: 0 0 6px; font-size: 15px; font-weight: 700; }
  details { border-top: 1px solid var(--inlay-border); }
  summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 11px 0;
    list-style: none;
    font-size: 13.5px;
    font-weight: 600;
    cursor: pointer;
  }
  summary::-webkit-details-marker { display: none; }
  summary::after {
    content: '+';
    flex-shrink: 0;
    font-size: 17px;
    font-weight: 500;
    color: var(--inlay-ink-muted);
  }
  details[open] summary::after { content: '−'; }
  summary:focus-visible { outline: 2px solid var(--inlay-focus); outline-offset: 2px; border-radius: 4px; }
  p { margin: 0 0 12px; font-size: 13px; line-height: 1.55; color: var(--inlay-ink-soft); }
  a {
    align-self: flex-start;
    margin-top: 10px;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--inlay-cobalt-text);
  }
</style>
