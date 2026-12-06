import {
  type TabStatusBadgeState
} from '../shared/types.js';
import { type ActionBadgeApi } from './deps.js';

export async function applyTabStatusBadge(
  state: TabStatusBadgeState,
  tabId: number | undefined,
  actionApi: ActionBadgeApi | undefined,
): Promise<boolean> {
  if (tabId === undefined || !actionApi) {
    return false;
  }
  if (state === 'error') {
    await actionApi.setBadgeText({ tabId, text: '!' });
    await actionApi.setBadgeBackgroundColor({ tabId, color: '#b56910' });
    await actionApi.setBadgeTextColor?.({ tabId, color: '#ffffff' });
    return true;
  }
  if (state === 'loading') {
    await actionApi.setBadgeText({ tabId, text: '…' });
    await actionApi.setBadgeBackgroundColor({ tabId, color: '#2362d1' });
    await actionApi.setBadgeTextColor?.({ tabId, color: '#ffffff' });
    return true;
  }
  await actionApi.setBadgeText({ tabId, text: '' });
  return true;
}
