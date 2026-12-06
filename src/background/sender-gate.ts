import { InlayError } from '../shared/errors.js';
import { isHostDisabled } from '../shared/settings.js';
import type { ExtensionMessage, Settings } from '../shared/types.js';

/**
 * Who sent a message. Content scripts run inside arbitrary web pages, so a compromised page
 * context must not reach data-wide or destructive operations (backup import/export, deletes,
 * provider tests). Every caller states its kind: there is no default, so a new entry point
 * cannot get full access by forgetting to say who is calling.
 */
export type MessageSenderContext =
  | { kind: 'extension_page' }
  | { kind: 'content_script'; hostname: string }
  /** Code inside the service worker itself (and tests), which already has full access. */
  | { kind: 'in_process' };

export const IN_PROCESS_SENDER: MessageSenderContext = { kind: 'in_process' };

/** The only message types a content script may send; everything else is extension-page only. */
export const CONTENT_SCRIPT_MESSAGE_TYPES: ReadonlySet<ExtensionMessage['type']> = new Set([
  'PROCESS_VIEWPORT',
  'MARK_KNOWN',
  'SAVE_SENTENCE',
  'RATE_DUE_WORD',
  'SET_TAB_STATUS_BADGE',
  'OPEN_OPTIONS_PAGE',
  'GET_DASHBOARD_STATE',
]);

/**
 * Classifies a runtime message sender. Anything not served from this extension's own origin is
 * treated as a content script; a sender without a parseable URL gets an empty hostname, which
 * the PROCESS_VIEWPORT host check rejects.
 */
export function classifyMessageSender(
  sender: { url?: string },
  extensionOrigin: string,
): MessageSenderContext {
  const origin = extensionOrigin.replace(/\/+$/, '');
  if (sender.url !== undefined && origin !== '' && sender.url.startsWith(`${origin}/`)) {
    return { kind: 'extension_page' };
  }
  let hostname = '';
  try {
    hostname = sender.url !== undefined ? new URL(sender.url).hostname : '';
  } catch {
    // Unparseable sender URL: keep the empty hostname so host-gated work is refused.
    hostname = '';
  }
  return { kind: 'content_script', hostname };
}

/**
 * Decides from the message type alone whether `sender` may send `msg`. Runs before anything is
 * read or opened. Returns the error to answer with, or `undefined` when the message may proceed.
 */
export function authorizeMessageType(
  msg: ExtensionMessage,
  sender: MessageSenderContext,
): InlayError | undefined {
  if (sender.kind === 'content_script' && !CONTENT_SCRIPT_MESSAGE_TYPES.has(msg.type)) {
    return new InlayError('forbidden', 'This action is only available from Inlay settings.');
  }
  return undefined;
}

/**
 * Refuses page work for a site Inlay is off on. Runs once settings are read and before the
 * database is opened; it repeats the page-side check because a content script can run on stale
 * settings.
 */
export function authorizeForSettings(
  msg: ExtensionMessage,
  sender: MessageSenderContext,
  settings: Settings,
): InlayError | undefined {
  if (
    sender.kind === 'content_script' &&
    msg.type === 'PROCESS_VIEWPORT' &&
    (!settings.enabled ||
      sender.hostname === '' ||
      isHostDisabled(sender.hostname, settings.disabledHosts))
  ) {
    return new InlayError('forbidden', 'Inlay is turned off for this site.');
  }
  return undefined;
}
