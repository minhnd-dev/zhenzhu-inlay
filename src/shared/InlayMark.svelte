<script lang="ts">
  interface Props {
    /** Rendered width and height in CSS pixels. */
    sizePx: number;
  }

  const { sizePx }: Props = $props();
</script>

<svg width={sizePx} height={sizePx} viewBox="0 0 96 96" aria-hidden="true" class="inlay-mark">
  <!-- Keep the mark in sync with scripts/generate-icons.mjs and the inlay-site SVGs. -->
  <rect width="96" height="96" rx="22" fill="#2362D1" />
  <path d="M32 27H23V69H32M64 27H73V69H64" fill="none" stroke="#C1D9FF" stroke-width="9" stroke-linecap="round" stroke-linejoin="round" />
  <circle cx="48" cy="48" r="10" fill="#FFFFFF" />
</svg>

<style>
  .inlay-mark {
    flex-shrink: 0;
    display: block;
  }
</style>
