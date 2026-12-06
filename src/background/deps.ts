import { type InlayDB } from '../shared/db.js';
import { type loadLanguagePacks } from '../shared/pack-loader.js';
import { type StorageAreaLike } from '../shared/settings.js';
import { type FetchLike, type SleepLike } from './providers/http.js';
import { type MessageSenderContext } from './sender-gate.js';

export interface ActionBadgeApi {
  setBadgeText(details: { tabId?: number; text: string }): Promise<void> | void;
  setBadgeBackgroundColor(details: { tabId?: number; color: string }): Promise<void> | void;
  setBadgeTextColor?(details: { tabId?: number; color: string }): Promise<void> | void;
}

export interface BackgroundDeps {
  db?: InlayDB;
  storage?: StorageAreaLike;
  fetchFn?: FetchLike;
  sleepFn?: SleepLike;
  randomFn?: () => number;
  nowFn?: () => number;
  cloudBaseUrlOverride?: string;
  ankiHasPermission?: () => Promise<boolean>;
  getCloudAccessToken?: () => Promise<string>;
  senderTabId?: number;
  /** Who sent the message. Required so no entry point gets full access by leaving it out. */
  sender: MessageSenderContext;
  action?: ActionBadgeApi;
  openOptionsPage?: (hash?: string) => Promise<void> | void;
  createTab?: (url: string) => Promise<void> | void;
  removeTab?: (tabId: number) => Promise<void> | void;
  loadPacks?: typeof loadLanguagePacks;
}
