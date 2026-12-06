<script lang="ts">
  import { tick } from 'svelte';
  import InlayMark from '../shared/InlayMark.svelte';
  import { getUiCopy } from '../shared/i18n.js';
  import { getProCopy } from '../shared/pro-copy.js';
  import type { NativeLang } from '../shared/types.js';

  interface Props {
    nativeLang: NativeLang;
    title: string;
    email: string;
    code: string;
    codeSent: boolean;
    expiresMins: number;
    devCode: string | null;
    request: 'send' | 'verify' | null;
    error: string | null;
    resendAt: number;
    onSend: () => void;
    onVerify: () => void;
    onEditEmail: () => void;
    onClose: () => void;
  }

  let {
    nativeLang, title, email = $bindable(), code = $bindable(), codeSent, expiresMins, devCode,
    request, error, resendAt, onSend, onVerify, onEditEmail, onClose,
  }: Props = $props();
  const busy = $derived(request !== null);
  const ui = $derived(getUiCopy(nativeLang).options);
  const copy = $derived(getProCopy(nativeLang));
  let dialog: HTMLDialogElement;
  let emailInput: HTMLInputElement | undefined = $state();
  let codeInput: HTMLInputElement | undefined = $state();
  let seconds = $state(0);

  export async function open(): Promise<void> {
    await tick();
    if (!dialog.open && dialog.isConnected) dialog.showModal();
    emailInput?.focus();
  }

  export function close(): void {
    dialog.close();
  }

  $effect(() => {
    const deadline = resendAt;
    if (!deadline) {
      seconds = 0;
      return;
    }
    const update = () => {
      seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  });

  $effect(() => {
    if (codeSent && codeInput && !busy) codeInput.focus();
  });

  function acceptCode(value: string): void {
    code = value.replace(/[^0-9]/g, '').slice(0, 6);
    if (codeInput && codeInput.value !== code) codeInput.value = code;
    if (code.length === 6) onVerify();
  }

  async function editEmail(): Promise<void> {
    onEditEmail();
    await tick();
    emailInput?.focus();
  }
</script>

<dialog
  bind:this={dialog}
  aria-labelledby="sign-in-title"
  onclose={onClose}
  oncancel={(event) => { if (busy) event.preventDefault(); }}
>
  <div class="heading">
    <InlayMark sizePx={36} />
    <h2 id="sign-in-title">{title}</h2>
  </div>

  {#if codeSent}
    <p>{copy.sentTo(email)}</p>
    <p>{ui.proCodeSentHint(expiresMins)}</p>
    {#if devCode}<code>(dev: {devCode})</code>{/if}
  {:else}
    <p>{copy.welcome}</p>
  {/if}

  <form onsubmit={(event) => {
    event.preventDefault();
    if (!busy) (codeSent ? onVerify : onSend)();
  }}>
    {#if codeSent}
      <label for="pro-otp">{ui.proCodeLabel}</label>
      <div class="otp">
        <div class="digits" aria-hidden="true">
          {#each [0, 1, 2, 3, 4, 5] as index (index)}
            <span class:current={Math.min(code.length, 5) === index}>{code[index] ?? ''}</span>
          {/each}
        </div>
        <input
          id="pro-otp"
          bind:this={codeInput}
          value={code}
          type="text"
          inputmode="numeric"
          autocomplete="one-time-code"
          pattern="[0-9]{6}"
          required
          readonly={busy}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? 'pro-sign-in-error' : undefined}
          oninput={(event) => acceptCode(event.currentTarget.value)}
          onpaste={(event) => {
            if (!event.clipboardData || busy) return;
            event.preventDefault();
            acceptCode(event.clipboardData.getData('text'));
          }}
        />
      </div>
      <div class="links">
        <button type="button" disabled={busy} onclick={() => void editEmail()}>{copy.changeEmail}</button>
        <button type="button" disabled={busy || seconds > 0} onclick={onSend}>
          {request === 'send' ? copy.sending : seconds > 0 ? copy.resendIn(seconds) : ui.proResendCodeBtn}
        </button>
      </div>
    {:else}
      <label for="pro-email">{ui.proEmailLabel}</label>
      <input
        id="pro-email"
        bind:this={emailInput}
        bind:value={email}
        type="email"
        autocomplete="email"
        maxlength="254"
        required
        readonly={busy}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? 'pro-sign-in-error' : undefined}
        placeholder={ui.proEmailPlaceholder}
      />
    {/if}

    {#if error}<p class="error" id="pro-sign-in-error" role="alert">{error}</p>{/if}

    <div class="actions">
      <button type="button" disabled={busy} onclick={close}>{ui.proCancelBtn}</button>
      <button class="primary" type="submit" disabled={busy || (codeSent && code.length !== 6)}>
        {#if codeSent}{request === 'verify' ? copy.checking : ui.proVerifyCodeBtn}
        {:else}{busy ? copy.sending : copy.continueButton}{/if}
      </button>
    </div>
  </form>
</dialog>

<style>
  dialog {
    color: var(--inlay-ink);
    background: var(--inlay-surface);
    border: 1px solid var(--inlay-border-strong);
    border-radius: 16px;
    width: min(420px, calc(100% - 32px));
    max-height: calc(100% - 32px);
    padding: clamp(16px, 4vw, 26px);
    box-sizing: border-box;
  }
  dialog::backdrop { background: rgb(12 19 33 / 62%); }
  .heading, form { display: grid; gap: 10px; }
  h2 { margin: 0; font-size: 1.25rem; line-height: 1.25; }
  p { margin: 8px 0; color: var(--inlay-ink-soft); overflow-wrap: anywhere; }
  form { margin-top: 18px; }
  label { font-weight: 650; }
  input, button {
    font: inherit;
    min-width: 0;
    color: var(--inlay-ink);
    background: var(--inlay-surface-subtle);
    border: 1px solid var(--inlay-border-strong);
    border-radius: 8px;
    padding: 9px 12px;
  }
  button { cursor: pointer; }
  button:disabled { opacity: 0.65; cursor: default; }
  .primary { background: var(--inlay-cobalt); color: #fff; font-weight: 650; }
  .otp { position: relative; }
  .otp input { position: absolute; inset: 0; width: 100%; opacity: 0; cursor: text; }
  .digits { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: clamp(4px, 1.5vw, 8px); }
  .digits span {
    display: grid;
    min-height: 2.5em;
    place-items: center;
    border: 1px solid var(--inlay-border-strong);
    border-radius: 8px;
    font-size: 1.2rem;
    font-variant-numeric: tabular-nums;
  }
  .otp:focus-within .current { outline: 2px solid var(--inlay-focus); outline-offset: 1px; }
  .links, .actions { display: flex; flex-wrap: wrap; gap: 8px; justify-content: space-between; }
  .links button { padding-inline: 0; background: transparent; border: 0; color: var(--inlay-cobalt-text); }
  .actions { justify-content: flex-end; }
  .error { color: var(--inlay-danger); }
</style>
