<script lang="ts">
  /**
   * The Inlay app icon: a page of text with one word set in as a pearl. Same geometry as
   * DETAILED_DRAWING / COMPACT_DRAWING in scripts/generate-icons.mjs and apps/site/public/icon.svg;
   * change them together. Brand colours are fixed, so the mark matches the toolbar icon in both themes.
   */
  interface Props {
    /** Rendered width and height in CSS pixels. */
    sizePx: number;
  }

  const { sizePx }: Props = $props();
  // Below 24 px the 5-unit outline and the thin text lines blur, as in the 16 px toolbar icon.
  const compact = $derived(sizePx < 24);
</script>

<svg width={sizePx} height={sizePx} viewBox="0 0 96 96" aria-hidden="true" class="inlay-mark">
  <rect width="96" height="96" rx="22" fill="#2362D1" />
  {#if compact}
    <rect x="21" y="13" width="54" height="70" rx="8.5" fill="#FFFFFF" stroke="#12203F" stroke-width="8" />
    <path d="M35 32H61" stroke="#A8BFEC" stroke-width="8" stroke-linecap="round" />
    <circle cx="50" cy="56" r="12" fill="#12203F" />
  {:else}
    <rect x="21" y="14" width="54" height="68" rx="7" fill="#FFFFFF" stroke="#12203F" stroke-width="5" />
    <g stroke="#A8BFEC" stroke-width="6" stroke-linecap="round">
      <path d="M33 32H63" />
      <path d="M33 48H38" />
      <path d="M33 64H55" />
    </g>
    <circle cx="53" cy="48" r="8.5" fill="#12203F" />
  {/if}
</svg>

<style>
  .inlay-mark {
    flex-shrink: 0;
    display: block;
  }
</style>
