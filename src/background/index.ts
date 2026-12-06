/**
 * Service-worker entry: parses each runtime message, authorizes its sender, and routes it to the
 * handler for its type (in `./handlers/`). Handlers never see an unparsed or unauthorized message.
 */
import { openInlayDb, type InlayDB } from '../shared/db.js';
import { InlayError, InlayInvariantError } from '../shared/errors.js';
import { logger } from '../shared/logger.js';
import { getSettings } from '../shared/settings.js';
import { ExtensionMessageSchema, type ExtensionMessage, type ExtensionResponse } from '../shared/types.js';
import type { AnkiConnectDeps } from './anki-connect.js';
import type { BackgroundDeps } from './deps.js';
import type { HandlerContext } from './handlers/context.js';
import { handleProcessViewport } from './handlers/viewport.js';
import { handleMarkKnown, handleRateDueWord, handleImportVocab, handleApplyLevelPreset, handleListVocabItems, handleRemoveKnownWord, handleRemoveDueCard, handleAddStudyWord, handleRestoreStudyCard } from './handlers/vocab.js';
import { handleSaveSentence, handleSoftDeleteSentence, handleRestoreSentence } from './handlers/sentences.js';
import { handleSyncAnki } from './handlers/anki.js';
import { handleExportBackup, handleImportBackup } from './handlers/backup.js';
import { handleTestProvider } from './handlers/provider-test.js';
import {
  handleProDeleteAccount,
  handleProGetAccount,
  handleProLogout,
  handleProOpenBillingPortal,
  handleProStartCheckout,
  handleProStartMagicLogin,
  handleProVerifyMagicLogin,
} from './handlers/pro.js';
import { handleGetDashboardState, handleClearL1Cache } from './handlers/dashboard.js';
import {
  handleCompleteCloudTurnstile,
  handleOpenCloudTurnstile,
} from './handlers/turnstile.js';
import { handleOpenOptionsPage, handleSetTabStatusBadge } from './handlers/ui.js';
import { handleExtensionInstalled } from './install.js';
import { toExtensionErrorResponse } from './responses.js';
import {
  authorizeForSettings,
  authorizeMessageType,
  classifyMessageSender,
  type MessageSenderContext,
} from './sender-gate.js';

export async function handleExtensionMessage<T extends ExtensionMessage>(
  rawMessage: T,
  deps: BackgroundDeps,
): Promise<ExtensionResponse<T['type']>>;
export async function handleExtensionMessage(
  rawMessage: unknown,
  deps: BackgroundDeps,
): Promise<ExtensionResponse>;
export async function handleExtensionMessage(
  rawMessage: unknown,
  deps: BackgroundDeps,
): Promise<ExtensionResponse> {
  const parsedMsg = ExtensionMessageSchema.safeParse(rawMessage);
  if (!parsedMsg.success) {
    return toExtensionErrorResponse(
      new InlayError('invalid_request', 'Invalid extension message payload.'),
    );
  }
  const msg = parsedMsg.data;

  const deniedType = authorizeMessageType(msg, deps.sender);
  if (deniedType) {
    return refuse(deniedType, msg, deps.sender);
  }
  // UI-only messages need neither settings nor the database.
  if (msg.type === 'OPEN_OPTIONS_PAGE') {
    return handleOpenOptionsPage(msg, deps);
  }
  if (msg.type === 'OPEN_CLOUD_TURNSTILE') {
    return handleOpenCloudTurnstile(msg, deps);
  }
  if (msg.type === 'SET_TAB_STATUS_BADGE') {
    return handleSetTabStatusBadge(msg, deps);
  }

  let ownedDb: InlayDB | undefined;
  try {
    const settings = await getSettings(deps.storage);
    const deniedForSettings = authorizeForSettings(msg, deps.sender, settings);
    if (deniedForSettings) {
      return refuse(deniedForSettings, msg, deps.sender);
    }

    const nowFn = deps.nowFn ?? Date.now;
    const ankiDeps: AnkiConnectDeps = {
      fetchFn: deps.fetchFn,
      hasPermission: deps.ankiHasPermission,
      nowFn,
    };
    const db = deps.db ?? (ownedDb = await openInlayDb({ storage: deps.storage }));
    const ctx: HandlerContext = { db, settings, deps, nowFn, ankiDeps };

    switch (msg.type) {
      case 'PROCESS_VIEWPORT':
        return await handleProcessViewport(msg, ctx);
      case 'MARK_KNOWN':
        return await handleMarkKnown(msg, ctx);
      case 'SAVE_SENTENCE':
        return await handleSaveSentence(msg, ctx);
      case 'SOFT_DELETE_SENTENCE':
        return await handleSoftDeleteSentence(msg, ctx);
      case 'RESTORE_SENTENCE':
        return await handleRestoreSentence(msg, ctx);
      case 'RATE_DUE_WORD':
        return await handleRateDueWord(msg, ctx);
      case 'SYNC_ANKI':
        return await handleSyncAnki(msg, ctx);
      case 'IMPORT_VOCAB':
        return await handleImportVocab(msg, ctx);
      case 'APPLY_LEVEL_PRESET':
        return await handleApplyLevelPreset(msg, ctx);
      case 'EXPORT_BACKUP':
        return await handleExportBackup(msg, ctx);
      case 'IMPORT_BACKUP':
        return await handleImportBackup(msg, ctx);
      case 'TEST_PROVIDER':
        return await handleTestProvider(msg, ctx);
      case 'GET_DASHBOARD_STATE':
        return await handleGetDashboardState(msg, ctx);
      case 'LIST_VOCAB_ITEMS':
        return await handleListVocabItems(msg, ctx);
      case 'REMOVE_KNOWN_WORD':
        return await handleRemoveKnownWord(msg, ctx);
      case 'REMOVE_DUE_CARD':
        return await handleRemoveDueCard(msg, ctx);
      case 'ADD_STUDY_WORD':
        return await handleAddStudyWord(msg, ctx);
      case 'RESTORE_STUDY_CARD':
        return await handleRestoreStudyCard(msg, ctx);
      case 'CLEAR_L1_CACHE':
        return await handleClearL1Cache(msg, ctx);
      case 'PRO_GET_ACCOUNT':
        return await handleProGetAccount(msg, ctx);
      case 'PRO_START_MAGIC_LOGIN':
        return await handleProStartMagicLogin(msg, ctx);
      case 'PRO_VERIFY_MAGIC_LOGIN':
        return await handleProVerifyMagicLogin(msg, ctx);
      case 'PRO_START_CHECKOUT':
        return await handleProStartCheckout(msg, ctx);
      case 'PRO_OPEN_BILLING_PORTAL':
        return await handleProOpenBillingPortal(msg, ctx);
      case 'PRO_LOGOUT':
        return await handleProLogout(msg, ctx);
      case 'PRO_DELETE_ACCOUNT':
        return await handleProDeleteAccount(msg, ctx);
      case 'COMPLETE_CLOUD_TURNSTILE':
        return await handleCompleteCloudTurnstile(msg, ctx);
      default: {
        const _exhaustive: never = msg;
        return toExtensionErrorResponse(
          new InlayError('invalid_request', `Unsupported message type: ${String(_exhaustive)}`),
        );
      }
    }
  } catch (err) {
    logMessageFailure(msg.type, err);
    return toExtensionErrorResponse(err, msg.type);
  } finally {
    ownedDb?.close();
  }
}

/**
 * Expected failures (bad input, offline, quota, no key) are warnings: the user sees them and can act.
 * Anything else is a bug and logged as an error; an invariant's message is our own text, so it is
 * logged with where it was thrown, while other errors log only their name (their message may quote
 * page text or a key).
 */
function logMessageFailure(type: ExtensionMessage['type'], err: unknown): void {
  if (err instanceof InlayError) {
    logger.warn('background.message_failed', { type, code: err.code });
  } else if (err instanceof InlayInvariantError) {
    logger.error('background.invariant_failed', {
      type,
      message: err.message,
      where: firstStackFrame(err.stack),
    });
  } else {
    logger.error('background.message_failed', {
      type,
      code: 'internal',
      errorName: err instanceof Error ? err.name : typeof err,
    });
  }
}

function firstStackFrame(stack: string | undefined): string {
  const frame = stack?.split('\n').find((line) => line.trim().startsWith('at '));
  return frame?.trim() ?? 'unknown';
}

function refuse(
  error: InlayError,
  msg: ExtensionMessage,
  sender: MessageSenderContext,
): ExtensionResponse {
  // The sender's hostname is browsing history: log only its kind.
  logger.warn('background.message_forbidden', { type: msg.type, sender: sender.kind });
  return toExtensionErrorResponse(error, msg.type);
}

if (typeof chrome !== 'undefined' && chrome.runtime) {
  if (chrome.runtime.onInstalled) {
    chrome.runtime.onInstalled.addListener((details) => {
      void handleExtensionInstalled(details);
    });
  }

  chrome.runtime.onMessage?.addListener((message, sender, sendResponse) => {
    // Only accept messages originating from this extension's own scripts/pages
    if (!chrome.runtime.id || sender.id !== chrome.runtime.id) {
      sendResponse(
        toExtensionErrorResponse(new InlayError('forbidden', 'Untrusted message sender.')),
      );
      return false;
    }

    void handleExtensionMessage(message, {
      sender: classifyMessageSender({ url: sender.url }, chrome.runtime.getURL('')),
      senderTabId: sender.tab?.id,
    }).then((response) => {
      sendResponse(response);
    });
    return true;
  });
}
