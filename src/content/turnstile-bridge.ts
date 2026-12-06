import type { ExtensionResponse } from '../shared/types.js';
import { extractTurnstileTokenFromHash } from '../shared/turnstile.js';

export interface TurnstileBridgeOptions {
  win?: Window;
  doc?: Document;
  sendComplete: (token: string) => Promise<ExtensionResponse<'COMPLETE_CLOUD_TURNSTILE'>>;
}

function setStatusText(doc: Document, message: string): void {
  const container = doc.querySelector('main') ?? doc.body;
  if (!container) {
    return;
  }
  let statusEl = doc.getElementById('inlay-turnstile-status');
  if (!statusEl) {
    statusEl = doc.createElement('p');
    statusEl.id = 'inlay-turnstile-status';
    statusEl.setAttribute('role', 'status');
    statusEl.style.marginTop = '12px';
    statusEl.style.fontSize = '14px';
    statusEl.style.color = '#3d4350';
    container.appendChild(statusEl);
  }
  statusEl.textContent = message;
}

/**
 * Watches `#turnstile_token=...` on the hosted `/v1/auth/turnstile` verification page, clears the
 * token from the URL bar, and forwards it once to the background worker to complete setup.
 */
export function attachTurnstileBridge(options: TurnstileBridgeOptions): () => void {
  const win = options.win ?? window;
  const doc = options.doc ?? document;
  let inFlight = false;
  let completed = false;

  async function submitToken(token: string): Promise<void> {
    if (inFlight || completed) {
      return;
    }
    inFlight = true;
    try {
      win.history.replaceState(null, '', win.location.pathname);
    } catch {
      // Ignore history manipulation errors in restricted test contexts.
    }
    setStatusText(doc, 'Verifying with Inlay…');

    try {
      const response = await options.sendComplete(token);
      if (response.ok) {
        completed = true;
        setStatusText(doc, 'Verified! Returning to Inlay…');
        return;
      }
      setStatusText(
        doc,
        response.error.message || 'Verification failed. Reload this page to try again.',
      );
    } catch {
      setStatusText(doc, 'Verification failed. Reload this page to try again.');
    } finally {
      inFlight = false;
    }
  }

  function handleHash(): void {
    const token = extractTurnstileTokenFromHash(win.location.hash);
    if (token) {
      void submitToken(token);
    }
  }

  win.addEventListener('hashchange', handleHash);
  handleHash();

  return () => {
    win.removeEventListener('hashchange', handleHash);
  };
}
