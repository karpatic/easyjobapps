// Keep the Telegram client separate from content-script messages and generic fetches.
importScripts('/dist/telegram.js')

// content:SW trigger calls getPost(e) then passes resp postData to handleAutoLoad()
// content:apply() - calls getPost() runs fillForms. Nothing panel

// panel:handleAutoLoad() calls getPost() to retrieve postData from content if not given
// panel:apply(postData||null) - calls getPost() runs fillForms.

// content script needs to check req is attached and if so check if its a content or panel request
// check against menuItemId

let sidePanelState = {
  isOpen: false,
  tabId: null,
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'qareply',
      title: 'Reply',
      contexts: ['all'],
    })
    chrome.contextMenus.create({
      id: 'loadJob',
      title: 'Load Job',
      contexts: ['all'],
    })
    chrome.contextMenus.create({
      id: 'apply',
      title: 'Apply',
      contexts: ['all'],
    })
  })

  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })

  chrome?.sidePanel?.onOpenStateChanged?.addListener((state) => {
    sidePanelState.isOpen = state.open
    sidePanelState.tabId = state.tabId
  })
})
console.log('Service Worker Loaded')

// Add an event listener for the click event
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  let resp
  if (info.menuItemId === 'loadJob') {
    chrome.sidePanel.open({ windowId: tab.windowId })
    resp = await chrome.tabs.sendMessage(tab.id, { toContentAction: 'getPost', data: info })
  }
  if (info.menuItemId === 'apply') {
    await chrome.sidePanel.open({ windowId: tab.windowId })
    resp = await chrome.tabs.sendMessage(tab.id, { toContentAction: 'apply', data: info })
  }
  if (info.menuItemId === 'qareply') {
    resp = await chrome.tabs.sendMessage(tab.id, { toContentAction: 'qareply', data: info })
  }
  if (info.menuItemId === 'apply' && resp?.message) {
    await chrome.runtime.sendMessage({ toAppAction: 'showApplyResult', data: resp }).catch(() => {})
  }
})
 

chrome.runtime.onMessage.addListener((req, sender, sendResponse) => {
  if (!req.toSwAction) return
  handleMessage(req).then(sendResponse).catch((error) => sendResponse({ error: error.message }))
  return true // Keeps the message channel open for async response if needed
})

// Only responds to SW Actions
async function handleMessage(req, sendResponse) {  
  let result = { test: 'testfailure' } 
  let data = req.data;
  let action = req.toSwAction  
  if (!action){ 
    // console.log('onMessage: No action', req) 
    return;
  }
  // console.log('onMessage:', req, action)  

  if (action == 'fetchData') {   
    result = await fetchData(req) 
    // console.log('RETURNING', result) 
  }
  else if (action == 'testOpenAiApiKey') {
    result = await testOpenAiApiKey(req)
  }
  else if (action == 'openSidepanel') {
    chrome.windows.getCurrent({ populate: false }, (currentWindow) => {
      if (currentWindow && currentWindow.id) {
        // open or close the sidepanel
        chrome.sidePanel.open({ windowId: currentWindow.id });
      } else {
        console.error("Unable to determine current windowId");
      }
    }); 
  }
  else if (action == 'updatesw') { 
    update(req.key, req.value) // content-popup.updateSW
    result = { update: 'updated' } 
    // console.log('UpdatedSw', result)
  } 
  else{ 
    console.log('DONE') 
  }  
  return result
} 

async function loadUserData(profileId) {
  // The active ID and its data mirror are written separately during a switch.
  const { userData, freeJobAppsActiveProfileId } = await chrome.storage.local.get(['userData', 'freeJobAppsActiveProfileId'])
  if (profileId && (profileId !== freeJobAppsActiveProfileId || profileId !== userData?.profileId)) return null
  return userData
}

async function sameFormProvider(profileId, original) {
  const active = FreeJobModels.connection(await loadUserData(profileId))
  return active.ready && active.local === original.local && active.base === original.base &&
    active.key === original.key && JSON.stringify(active.models) === JSON.stringify(original.models)
}
const update = (key, value) => {
  loadUserData()
  return true
}

const OPENAI_MODELS_URL = 'https://api.openai.com/v1/models'
const OPENAI_KEY_TEST_TIMEOUT_MS = 15000

function getOpenAiKeyTestTimeout(timeoutMs) {
  const parsed = Number(timeoutMs)
  if (!Number.isFinite(parsed)) return OPENAI_KEY_TEST_TIMEOUT_MS
  return Math.max(1000, Math.min(parsed, 30000))
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), getOpenAiKeyTestTimeout(timeoutMs))
  try {
    return await fetch(url, { ...options, signal: controller.signal })
  } finally {
    clearTimeout(timeout)
  }
}

async function testOpenAiApiKey(req) {
  const key = req?.apiKey
  if (typeof key !== 'string' || !key.trim()) return { ok: false, status: 0, errorType: 'empty' }

  try {
    const response = await fetchWithTimeout(OPENAI_MODELS_URL, {
      method: 'GET', redirect: 'error', credentials: 'omit',
      headers: { Authorization: `Bearer ${key}` },
    }, req?.timeoutMs)

    return {
      ok: response.ok,
      status: response.status,
      statusText: response.statusText,
    }
  } catch (error) {
    return {
      ok: false,
      status: 0,
      errorType: error?.name === 'AbortError' ? 'timeout' : 'network',
    }
  }
}

const fetchData = async (req) => {
  const { url, options } = req
  if (!url) return { error: 'No URL provided.' }
  const fetchOptions = {
    method: options?.method || 'GET',
    headers: options?.headers || {},
    body: options?.body || null,
  }

  let ai
  const changed = { error: 'The profile or AI settings changed. Try again.', reason: 'changed' }
  if (!url.startsWith(chrome.runtime.getURL(''))) {
    const userData = req.profileId && await loadUserData(req.profileId)
    if (!userData) return changed
    ai = FreeJobModels.connection(userData)
    if (!ai.ready || url !== ai.base + '/chat/completions' || fetchOptions.method !== 'POST') {
      return { error: 'Check the profile AI settings.', reason: 'settings' }
    }
    if (ai.local && !await FreeJobModels.serverAccess(ai.base)) {
      return { error: 'Allow access to the selected AI server in Settings.', reason: 'permission' }
    }
    if (ai.local && !await sameFormProvider(req.profileId, ai)) return changed
    fetchOptions.redirect = 'error'
    fetchOptions.credentials = 'omit'
    fetchOptions.signal = AbortSignal.timeout(req.hasFallback ? 16000 : 28000)
    fetchOptions.headers = FreeJobModels.headers(ai.key)
  }

  let response = false
  let contentType, content
  try {
    response = await fetch(url, fetchOptions)
    contentType = response.headers.get('Content-Type') || ''
    if (contentType.includes('application/json')) {
      content = await response.json()
    } else if (contentType.includes('application/octet-stream') || contentType.includes('application/pdf') || contentType.startsWith('image/')) {
      const arrayBuffer = await response.arrayBuffer()
      content = Array.from(new Uint8Array(arrayBuffer))
    } else {
      content = await response.text()
    }
  } catch (error) {
    if (ai && !await sameFormProvider(req.profileId, ai)) return changed
    // A malformed error body must not turn a rejected key into a retry.
    if (response && !response.ok) return { ok: false, status: response.status }
    if (fetchOptions.signal?.aborted || error?.name === 'TimeoutError') {
      return { error: 'Fetch timed out.', networkError: true, reason: 'timeout' }
    }
    if (response) return { error: 'Could not read the response.', reason: 'invalid' }
    return { error: 'Fetch failed.', networkError: true }
  }

  if (ai && !await sameFormProvider(req.profileId, ai)) return changed

  return {
    ok: response.ok,
    status: response.status,
    statusText: response.statusText,
    headers: Object.fromEntries(response.headers),
    contentType,
    content,
  }
}

// Development reload loop
const DEV_WEBPACK_SOCKET = 'ws://localhost:3011/ws'
const DEV_WEBPACK_HASH_KEY = 'freeJobAppsDevWebpackHash'
const DEV_PENDING_TABS_KEY = 'freeJobAppsDevPendingTabReloads'
let devWebpackHash
let devWebpackStoredHash
let devWebpackReloading = false

async function restoreDevState() {
  const state = await chrome.storage.local.get([DEV_WEBPACK_HASH_KEY, DEV_PENDING_TABS_KEY])
  const tabIds = state[DEV_PENDING_TABS_KEY] || []
  devWebpackStoredHash = state[DEV_WEBPACK_HASH_KEY]
  if (!Array.isArray(tabIds) || !tabIds.length) return
  await chrome.storage.local.remove(DEV_PENDING_TABS_KEY)
  await Promise.allSettled(tabIds.map((tabId) => chrome.tabs.reload(tabId)))
}

async function reloadDevExtension(hash) {
  if (devWebpackReloading || (hash && hash === devWebpackStoredHash)) return
  devWebpackReloading = true
  try {
    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
    const nextState = { [DEV_PENDING_TABS_KEY]: tabs.map(({ id }) => id).filter(Number.isInteger) }
    if (hash) nextState[DEV_WEBPACK_HASH_KEY] = hash
    await chrome.storage.local.set(nextState)
    devWebpackStoredHash = hash || devWebpackStoredHash
    chrome.runtime.reload()
  } catch (error) {
    devWebpackReloading = false
    console.error('Development reload failed:', error)
  }
}

function watchWebpackBuilds() {
  const socket = new WebSocket(DEV_WEBPACK_SOCKET)
  socket.onmessage = ({ data }) => {
    let message
    try {
      message = JSON.parse(data)
    } catch {
      return
    }
    if (message.type === 'hash') devWebpackHash = message.data
    else if (message.type === 'ok' || message.type === 'warnings') reloadDevExtension(devWebpackHash)
    else if (message.type === 'static-changed') reloadDevExtension()
  }
  socket.onclose = () => setTimeout(watchWebpackBuilds, 2000)
}

restoreDevState().catch((error) => console.error('Development state restore failed:', error)).finally(watchWebpackBuilds)
