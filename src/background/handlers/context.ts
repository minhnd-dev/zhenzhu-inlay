import type { InlayDB } from '../../shared/db.js';
import type { ExtensionMessage, Settings } from '../../shared/types.js';
import type { AnkiConnectDeps } from '../anki-connect.js';
import type { BackgroundDeps } from '../deps.js';

/** The message variant with the given `type`. */
export type MessageOf<T extends ExtensionMessage['type']> = Extract<ExtensionMessage, { type: T }>;

/** What every data handler gets: an open database, current settings, and the injected seams. */
export interface HandlerContext {
  db: InlayDB;
  settings: Settings;
  deps: BackgroundDeps;
  nowFn: () => number;
  ankiDeps: AnkiConnectDeps;
}
