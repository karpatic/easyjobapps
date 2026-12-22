import { scopedProfileStorageKey } from './profile_storage.js'

export const telegramStateKey = (profileId) => scopedProfileStorageKey(profileId, 'telegramState')

export async function telegramCommand(profileId, telegramAction, data = {}) {
  // An unpacked extension can load a new panel while Chrome still runs the old worker.
  const manifest = chrome.runtime.getManifest()
  if (!manifest.permissions?.includes('alarms') || !manifest.host_permissions?.includes('https://api.telegram.org/*')) {
    throw new Error('Chrome is still using the older extension permissions. Reload the extension, then reopen Chat → Telegram.')
  }
  const result = await chrome.runtime.sendMessage({ telegramAction, profileId, data }).catch(() => null)
  if (!result?.ok) throw new Error(result?.error || 'The Telegram background worker did not respond. Try again or reload the extension, then reopen Chat → Telegram.')
}
