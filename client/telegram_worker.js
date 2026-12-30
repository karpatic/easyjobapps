// The classic extension worker loads this bundle even with Telegram off.
import './device_worker.js'
import { PROFILES_KEY } from './profile_storage.js'
import { telegramStateKey } from './telegram_bridge.js'
import { telegramReply } from './telegram_reply.js'
import { BotError } from './telegram_api.js'
import { createTelegramRuntime } from './telegram_runtime.js'

const alarmName = 'free-job-apps-telegram'
const storage = { get: async key => (await chrome.storage.local.get(key))[key] }

// Separate extension-origin database. Neither the content scripts' storage adapter nor
// the portable profile exporter can read the token through their profile records.
async function transaction(mode, operation) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('FreeJobAppsTelegram', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('bots', { keyPath: 'profileId' })
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('bots', mode)
      const request = operation(tx.objectStore('bots'))
      tx.oncomplete = () => resolve(request.result)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

const runtime = createTelegramRuntime({
  records: {
    list: () => transaction('readonly', store => store.getAll()),
    put: state => transaction('readwrite', store => store.put(state)),
    remove: id => transaction('readwrite', store => store.delete(id)),
  },
  profileIds: async () => (await storage.get(PROFILES_KEY) || []).map(p => p.id),
  publish: (id, state) => state.phase === 'off'
    ? chrome.storage.session.remove(telegramStateKey(id))
    : chrome.storage.session.set({ [telegramStateKey(id)]: state }),
  reply: options => telegramReply({ ...options, storage }),
  async watchdog(enabled) {
    const alarm = await chrome.alarms.get(alarmName)
    if (enabled && !alarm) await chrome.alarms.create(alarmName, { periodInMinutes: 0.5 })
    if (!enabled && alarm) await chrome.alarms.clear(alarmName)
  },
})

// Ignore content scripts and other extension pages, even when the sender ID matches.
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!message?.telegramAction || sender.id !== chrome.runtime.id ||
      sender.url?.split(/[?#]/)[0] !== chrome.runtime.getURL('dist/popup.html')) return
  runtime.command(message.profileId, message.telegramAction, message.data)
    .then(() => respond({ ok: true }))
    .catch(error => respond({
      ok: false,
      error: error instanceof BotError ? error.message : 'Unable to update Telegram. Check extension storage.',
    }))
  return true
})

function recover() {
  runtime.reconcile().catch(() => console.warn('Could not restore Telegram state.'))
}
chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === alarmName) recover() })
chrome.runtime.onStartup.addListener(recover)
chrome.runtime.onInstalled.addListener(recover)
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[PROFILES_KEY]) recover()
})
recover()
