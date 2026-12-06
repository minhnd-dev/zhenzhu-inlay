import {
  exportUserBackupJson, importUserBackupJson
} from '../../shared/db.js';
import {
  MANAGED_CLOUD_BASE_URL, saveSettings
} from '../../shared/settings.js';
import {
  type ExtensionResponse
} from '../../shared/types.js';
import { type HandlerContext, type MessageOf } from './context.js';

export async function handleExportBackup(
  _msg: MessageOf<'EXPORT_BACKUP'>,
  ctx: HandlerContext,
): Promise<ExtensionResponse> {
  const { db, settings } = ctx;
  const json = await exportUserBackupJson(db, settings);
  return {
    ok: true,
    type: 'EXPORT_BACKUP',
    data: { json },
  };
}

export async function handleImportBackup(
  msg: MessageOf<'IMPORT_BACKUP'>,
  ctx: HandlerContext,
): Promise<ExtensionResponse> {
  const { db, deps } = ctx;
  const imported = await importUserBackupJson(db, msg.payload.json);
  await saveSettings(
    {
      ...imported.settings,
      cloudBaseUrl: MANAGED_CLOUD_BASE_URL,
    },
    deps.storage,
  );
  return {
    ok: true,
    type: 'IMPORT_BACKUP',
    data: {
      knownCount: imported.knownCount,
      dueCount: imported.dueCount,
      savedCount: imported.savedCount,
    },
  };
}
