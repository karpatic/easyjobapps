import {
  loadProfileData,
  loadSharedPostData,
  mergePostData,
  profileUserData,
  saveProfilePostData,
  saveProfileUserData,
  scopedProfileStorageKey,
  PROFILE_CHAT_STATE_KEY,
} from './profile_storage.js'
import {
  createChatRequestPayload,
  currentTextForTarget,
  normalizeChatResponse,
} from './components/app/apply/chat_helpers.js'
import {
  createRelayMessage,
  createTelegramRelayClient,
  findNextUnpairedTelegramUserMessage,
  getChatRelayId,
  loadChatRelayEnabled,
  mergeRelayMessages,
  persistChatRelayEnabled,
} from './components/app/apply/chat_relay.js'

const CHAT_STATUS_IDLE = { type: 'idle', message: '' }
const PROFILE_LABEL_ENDPOINTS = [
  ['applySettings', '/userinfo_view/applysettings'],
  ['bio', '/userinfo_view/bio'],
  ['resumes', '/userinfo_view/resumetemplates'],
  ['coverletters', '/userinfo_view/coverlettertemplates'],
  ['openaikey', '/userinfo_view/openaikey'],
  ['chatrelay', '/userinfo_view/chatrelay'],
]

const asArray = (value) => Array.isArray(value) ? value : []
const createId = (prefix) => globalThis.crypto?.randomUUID?.() || `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`

function profileIdFor(profile = {}, userData = {}) {
  return profile?.id || userData?.profileId || userData?.username || 'local'
}

function openAiKeyFor(userData = {}) {
  return userData?.openaikey?.[0]?.text?.trim() || ''
}

function chatStateStorageKey(profileId) {
  return scopedProfileStorageKey(profileId, PROFILE_CHAT_STATE_KEY)
}

function normalizeProfileChatState(value = {}) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  return {
    messages: Array.isArray(source.messages) ? mergeRelayMessages(source.messages, []) : [],
    pendingUpdates: Array.isArray(source.pendingUpdates) ? source.pendingUpdates.filter(Boolean) : [],
    status: source.status && typeof source.status === 'object' ? source.status : CHAT_STATUS_IDLE,
    inFlightReplyToIds: Array.isArray(source.inFlightReplyToIds)
      ? source.inFlightReplyToIds.map((id) => String(id || '').trim()).filter(Boolean)
      : [],
    updatedAt: typeof source.updatedAt === 'string' ? source.updatedAt : '',
  }
}

async function loadProfileChatState(storage, profileId) {
  return normalizeProfileChatState(await storage.get(chatStateStorageKey(profileId)))
}

async function saveProfileChatState(storage, profileId, state = {}) {
  const normalized = {
    ...normalizeProfileChatState(state),
    updatedAt: new Date().toISOString(),
  }
  await storage.set(chatStateStorageKey(profileId), normalized)
  return normalized
}

function createProfileRoute({ route, profileId, userData = {} } = {}) {
  if (typeof route !== 'function') throw new Error('Profile chat route is unavailable.')
  return (body = {}, endpoint, fetchType = false, cb = false) => {
    const requestBody = body && typeof body === 'object' && !Array.isArray(body) ? { ...body } : {}
    requestBody.__profileId = profileId
    requestBody.__profileSession = null
    requestBody.__quiet = true
    const key = openAiKeyFor(userData)
    if (key && !requestBody.oaikey) requestBody.oaikey = key
    return route(requestBody, endpoint, fetchType, cb, { quiet: true })
  }
}

async function hydrateProfileUserData({ storage, profile, route } = {}) {
  const profileId = profileIdFor(profile)
  const savedUserData = profileUserData(profile, await storage.get(scopedProfileStorageKey(profileId, 'userData')) || {})
  if (typeof route !== 'function') return savedUserData

  const profileRoute = createProfileRoute({ route, profileId, userData: savedUserData })
  const loaded = await Promise.all(PROFILE_LABEL_ENDPOINTS.map(async ([key, endpoint]) => {
    const value = await profileRoute({}, endpoint)
    return [key, asArray(value)]
  }))
  const nextUserData = {
    ...savedUserData,
    ...Object.fromEntries(loaded),
  }
  await saveProfileUserData(storage, profileId, nextUserData)
  return nextUserData
}

async function loadProfileWorkspace({ storage, profile, route } = {}) {
  const sharedPostData = await loadSharedPostData(storage)
  const stored = await loadProfileData(storage, profile, { sharedPostData })
  const userData = await hydrateProfileUserData({ storage, profile, route })
  const postData = mergePostData(sharedPostData, stored.profilePostData)
  return {
    profile,
    profileId: profileIdFor(profile, userData),
    userData,
    sharedPostData,
    profilePostData: stored.profilePostData,
    postData,
  }
}

function addProposedUpdates(state, userData, proposedUpdates = []) {
  if (!proposedUpdates.length) return state.pendingUpdates
  const nextUpdates = proposedUpdates.map((update) => ({
    ...update,
    id: update.id || createId(update.target || 'update'),
    currentText: update.currentText || currentTextForTarget({ userData, target: update.target }),
  }))
  return [...nextUpdates, ...state.pendingUpdates]
}

function notifyVisibleProfile({ profileId, state, getActiveProfileId, isProfileVisible, onVisibleProfileChatState } = {}) {
  if (typeof onVisibleProfileChatState !== 'function') return
  if (typeof getActiveProfileId === 'function' && getActiveProfileId() !== profileId) return
  if (typeof isProfileVisible === 'function' && !isProfileVisible(profileId)) return
  onVisibleProfileChatState(profileId, state)
}

async function requestAssistantReply({
  profileId,
  route,
  userData,
  postData,
  userMessage,
  conversation,
  replyTo = '',
  telegramMode = false,
} = {}) {
  const profileRoute = createProfileRoute({ route, profileId, userData })
  const payload = createChatRequestPayload({
    message: userMessage.content,
    messages: conversation,
    userData,
    postData,
  })
  const response = await profileRoute(payload, '/extension_chat')
  if (!response) throw new Error('Chat did not return a response. Try again in a moment.')

  const normalized = normalizeChatResponse(response)
  if (normalized.type === 'noGptKey' || normalized.error) {
    throw new Error(normalized.error || 'Add an OpenAI API key in Settings to chat.')
  }

  const assistantEvent = createRelayMessage({
    id: createId('assistant'),
    role: 'assistant',
    content: normalized.reply || 'I found a few application improvements to review.',
    source: 'browser',
    replyTo,
  })
  if (!assistantEvent) throw new Error('Chat did not return a usable reply. Try again in a moment.')

  return {
    assistantMessage: telegramMode
      ? assistantEvent
      : {
          ...assistantEvent,
          followUpQuestions: normalized.followUpQuestions,
          quickActions: normalized.quickActions,
        },
    relayAssistantMessage: assistantEvent,
    proposedUpdates: normalized.proposedUpdates,
  }
}

async function processProfileBrowserChat({
  storage,
  profile,
  route,
  message,
  getActiveProfileId,
  isProfileVisible,
  onVisibleProfileChatState,
} = {}) {
  const workspace = await loadProfileWorkspace({ storage, profile, route })
  const profileId = workspace.profileId
  const text = String(message || '').trim()
  if (!text) return loadProfileChatState(storage, profileId)
  if (!openAiKeyFor(workspace.userData)) {
    const state = await saveProfileChatState(storage, profileId, {
      ...await loadProfileChatState(storage, profileId),
      status: { type: 'error', message: 'Add an OpenAI API key in Settings to chat.' },
    })
    notifyVisibleProfile({ profileId, state, getActiveProfileId, isProfileVisible, onVisibleProfileChatState })
    return state
  }

  const userMessage = createRelayMessage({
    id: createId('user'),
    role: 'user',
    content: text,
    source: 'browser',
  })
  const currentState = await loadProfileChatState(storage, profileId)
  const pendingState = await saveProfileChatState(storage, profileId, {
    ...currentState,
    messages: [...currentState.messages, userMessage],
    status: { type: 'loading', message: 'Chat is reading your profile and job context.' },
  })
  notifyVisibleProfile({ profileId, state: pendingState, getActiveProfileId, isProfileVisible, onVisibleProfileChatState })

  try {
    const reply = await requestAssistantReply({
      profileId,
      route,
      userData: workspace.userData,
      postData: workspace.postData,
      userMessage,
      conversation: pendingState.messages,
    })
    const completeState = await saveProfileChatState(storage, profileId, {
      ...pendingState,
      messages: [...pendingState.messages, reply.assistantMessage],
      pendingUpdates: addProposedUpdates(pendingState, workspace.userData, reply.proposedUpdates),
      status: {
        type: reply.proposedUpdates.length ? 'success' : 'idle',
        message: reply.proposedUpdates.length ? 'Review the proposed update before applying it.' : '',
      },
    })
    notifyVisibleProfile({ profileId, state: completeState, getActiveProfileId, isProfileVisible, onVisibleProfileChatState })
    return completeState
  } catch (error) {
    const errorState = await saveProfileChatState(storage, profileId, {
      ...pendingState,
      status: { type: 'error', message: error.message || 'Chat failed. Try again in a moment.' },
    })
    notifyVisibleProfile({ profileId, state: errorState, getActiveProfileId, isProfileVisible, onVisibleProfileChatState })
    return errorState
  }
}

async function processProfileTelegramQueue({
  storage,
  profile,
  route,
  relayClient,
  beginRelayOperation,
  isRelayOperationCurrent,
  disableRelayOperation,
  getActiveProfileId,
  isProfileVisible,
  onVisibleProfileChatState,
} = {}) {
  const requestedProfileId = profileIdFor(profile)
  const relayOperation = typeof beginRelayOperation === 'function'
    ? await beginRelayOperation(requestedProfileId)
    : await loadChatRelayEnabled(storage, requestedProfileId) ? true : null
  if (relayOperation === null) return loadProfileChatState(storage, requestedProfileId)

  const operationIsCurrent = async () => typeof isRelayOperationCurrent === 'function'
    ? isRelayOperationCurrent(requestedProfileId, relayOperation)
    : loadChatRelayEnabled(storage, requestedProfileId)
  const disableRelay = async () => {
    if (typeof disableRelayOperation === 'function') {
      await disableRelayOperation(requestedProfileId)
      return
    }
    await persistChatRelayEnabled(storage, requestedProfileId, false)
  }

  const workspace = await loadProfileWorkspace({ storage, profile, route })
  const profileId = workspace.profileId
  const relayId = getChatRelayId(workspace.userData)
  if (!relayId || typeof relayClient?.sync !== 'function' || !await operationIsCurrent()) {
    return loadProfileChatState(storage, profileId)
  }

  const currentState = await loadProfileChatState(storage, profileId)
  let syncResult
  try {
    syncResult = await relayClient.sync({ relayId, messages: [] })
  } catch (error) {
    if (!await operationIsCurrent()) return loadProfileChatState(storage, profileId)
    return saveProfileChatState(storage, profileId, {
      ...currentState,
      status: { type: 'error', message: error.message || 'Telegram relay is unavailable. Browser-only chat still works.' },
    })
  }

  if (!await operationIsCurrent()) return loadProfileChatState(storage, profileId)

  const syncedMessages = mergeRelayMessages(currentState.messages, syncResult.messages)
  const syncedState = await saveProfileChatState(storage, profileId, {
    ...currentState,
    messages: syncedMessages,
    inFlightReplyToIds: syncResult.telegramLinked === false ? [] : currentState.inFlightReplyToIds,
    status: syncResult.telegramLinked === false ? CHAT_STATUS_IDLE : currentState.status,
  })

  if (syncResult.telegramLinked === false) {
    await disableRelay()
    return syncedState
  }
  if (syncResult.telegramLinked !== true) return syncedState

  const telegramMessage = findNextUnpairedTelegramUserMessage(syncedMessages, syncedState.inFlightReplyToIds)
  if (!telegramMessage) return syncedState
  if (!openAiKeyFor(workspace.userData)) {
    const missingKeyState = await saveProfileChatState(storage, profileId, {
      ...syncedState,
      status: { type: 'error', message: 'Add an OpenAI API key in Settings to process queued Telegram messages.' },
    })
    notifyVisibleProfile({ profileId, state: missingKeyState, getActiveProfileId, isProfileVisible, onVisibleProfileChatState })
    return missingKeyState
  }

  const inFlightState = await saveProfileChatState(storage, profileId, {
    ...syncedState,
    inFlightReplyToIds: [...new Set([...syncedState.inFlightReplyToIds, telegramMessage.id])],
    status: { type: 'loading', message: 'Replying to queued Telegram message.' },
  })

  const abandonInFlightReply = async () => {
    const latestState = await loadProfileChatState(storage, profileId)
    return saveProfileChatState(storage, profileId, {
      ...latestState,
      inFlightReplyToIds: latestState.inFlightReplyToIds.filter((id) => id !== telegramMessage.id),
      status: latestState.status?.type === 'loading' ? CHAT_STATUS_IDLE : latestState.status,
    })
  }

  try {
    if (!await operationIsCurrent()) return abandonInFlightReply()
    const reply = await requestAssistantReply({
      profileId,
      route,
      userData: workspace.userData,
      postData: workspace.postData,
      userMessage: telegramMessage,
      conversation: syncedMessages,
      replyTo: telegramMessage.id,
      telegramMode: true,
    })
    if (!await operationIsCurrent()) return abandonInFlightReply()
    const relayAck = await relayClient.sync({ relayId, messages: [reply.relayAssistantMessage] })
    if (!await operationIsCurrent()) return abandonInFlightReply()
    const completeMessages = mergeRelayMessages(syncedMessages, [
      reply.assistantMessage,
      ...(relayAck?.messages || []),
    ])
    const completeState = await saveProfileChatState(storage, profileId, {
      ...inFlightState,
      messages: completeMessages,
      pendingUpdates: addProposedUpdates(inFlightState, workspace.userData, reply.proposedUpdates),
      inFlightReplyToIds: inFlightState.inFlightReplyToIds.filter((id) => id !== telegramMessage.id),
      status: {
        type: reply.proposedUpdates.length ? 'success' : 'idle',
        message: reply.proposedUpdates.length ? 'Review the proposed update before applying it.' : '',
      },
    })
    if (relayAck?.telegramLinked === false) await disableRelay()
    notifyVisibleProfile({ profileId, state: completeState, getActiveProfileId, isProfileVisible, onVisibleProfileChatState })
    return completeState
  } catch (error) {
    if (!await operationIsCurrent()) return abandonInFlightReply()
    const errorState = await saveProfileChatState(storage, profileId, {
      ...inFlightState,
      inFlightReplyToIds: inFlightState.inFlightReplyToIds.filter((id) => id !== telegramMessage.id),
      status: { type: 'error', message: error.message || 'Unable to answer the queued Telegram message.' },
    })
    notifyVisibleProfile({ profileId, state: errorState, getActiveProfileId, isProfileVisible, onVisibleProfileChatState })
    return errorState
  }
}

async function buildProfileApplyPayload({ storage, profile, route } = {}) {
  const workspace = await loadProfileWorkspace({ storage, profile, route })
  return {
    profileId: workspace.profileId,
    profileSession: null,
    userData: workspace.userData,
    postData: workspace.postData,
  }
}

async function applyProfileToContent({ storage, profile, route, passToContent } = {}) {
  if (typeof passToContent !== 'function') throw new Error('Apply requires the extension content bridge.')
  const payload = await buildProfileApplyPayload({ storage, profile, route })
  return passToContent('apply', payload)
}

async function generateProfileDocument({ storage, profile, route, documentType = 'resume' } = {}) {
  const workspace = await loadProfileWorkspace({ storage, profile, route })
  const body = {
    __profileId: workspace.profileId,
    __profileSession: null,
    __quiet: true,
    oaikey: openAiKeyFor(workspace.userData),
    type: documentType,
    resumeid: workspace.userData?.editorData?.resume?.id,
    coverletterid: workspace.userData?.editorData?.coverletter?.id,
    companyid: workspace.postData?.company_id,
    postid: workspace.postData?.id,
    editorData: workspace.userData?.editorData || {},
    postData: workspace.postData,
  }
  const profileRoute = createProfileRoute({ route, profileId: workspace.profileId, userData: workspace.userData })
  const result = await profileRoute(body, '/refine_yaml')
  if (!result?.yamlContent) return { ok: false, type: documentType, error: result?.error || 'No generated content received.' }
  const nextPostData = {
    ...workspace.postData,
    [`${documentType}Text`]: result.yamlContent,
  }
  await saveProfilePostData(storage, workspace.profileId, nextPostData)
  return { ok: true, type: documentType, postData: nextPostData }
}

function createProfileChatRuntime({
  storage,
  route,
  relayClient = createTelegramRelayClient(),
  getProfiles = () => [],
  getActiveProfileId = () => '',
  isProfileVisible = () => false,
  onVisibleProfileChatState,
  setIntervalImpl = globalThis.setInterval,
  clearIntervalImpl = globalThis.clearInterval,
  pollIntervalMs = 7000,
} = {}) {
  const queues = new Map()
  const relayPreferences = new Map()
  let stopped = false
  let intervalId = null

  const setProfileRelayEnabled = (profileId, enabled) => {
    const id = profileIdFor({ id: profileId })
    const current = relayPreferences.get(id) || { enabled: false, generation: 0 }
    const next = { enabled: enabled === true, generation: current.generation + 1 }
    relayPreferences.set(id, next)
    return next.generation
  }

  const beginRelayOperation = async (profileId) => {
    const id = profileIdFor({ id: profileId })
    if (!relayPreferences.has(id)) {
      const enabled = await loadChatRelayEnabled(storage, id)
      if (!relayPreferences.has(id)) relayPreferences.set(id, { enabled, generation: 0 })
    }
    const preference = relayPreferences.get(id)
    return preference.enabled ? preference.generation : null
  }

  const isRelayOperationCurrent = (profileId, generation) => {
    const preference = relayPreferences.get(profileIdFor({ id: profileId }))
    return preference?.enabled === true && preference.generation === generation
  }

  const disableRelayOperation = async (profileId) => {
    const id = profileIdFor({ id: profileId })
    setProfileRelayEnabled(id, false)
    await persistChatRelayEnabled(storage, id, false)
  }

  const enqueue = (profileId, task) => {
    const previous = queues.get(profileId) || Promise.resolve()
    const next = previous.then(task, task).finally(() => {
      if (queues.get(profileId) === next) queues.delete(profileId)
    })
    queues.set(profileId, next)
    return next
  }

  const processProfile = (profile) => {
    const profileId = profileIdFor(profile)
    if (!profileId || isProfileVisible(profileId)) return Promise.resolve(null)
    return enqueue(profileId, () => processProfileTelegramQueue({
      storage,
      profile,
      route,
      relayClient,
      beginRelayOperation,
      isRelayOperationCurrent,
      disableRelayOperation,
      getActiveProfileId,
      isProfileVisible,
      onVisibleProfileChatState,
    }))
  }

  const poll = async () => {
    if (stopped) return []
    const profiles = Array.isArray(getProfiles()) ? getProfiles() : []
    return Promise.all(profiles.map(processProfile))
  }

  return {
    applyProfileToContent: (args = {}) => applyProfileToContent({ storage, route, ...args }),
    generateProfileDocument: (args = {}) => generateProfileDocument({ storage, route, ...args }),
    loadProfileChatState: (profileId) => loadProfileChatState(storage, profileId),
    poll,
    processProfileBrowserChat: (args = {}) => enqueue(profileIdFor(args.profile), () => processProfileBrowserChat({
      storage,
      route,
      getActiveProfileId,
      isProfileVisible,
      onVisibleProfileChatState,
      ...args,
    })),
    processProfileTelegramQueue: (args = {}) => enqueue(profileIdFor(args.profile), () => processProfileTelegramQueue({
      storage,
      route,
      relayClient,
      beginRelayOperation,
      isRelayOperationCurrent,
      disableRelayOperation,
      getActiveProfileId,
      isProfileVisible,
      onVisibleProfileChatState,
      ...args,
    })),
    setProfileRelayEnabled,
    start() {
      if (intervalId || typeof setIntervalImpl !== 'function') return
      poll()
      intervalId = setIntervalImpl(poll, pollIntervalMs)
    },
    stop() {
      stopped = true
      if (intervalId && typeof clearIntervalImpl === 'function') clearIntervalImpl(intervalId)
      intervalId = null
    },
  }
}

export {
  buildProfileApplyPayload,
  chatStateStorageKey,
  createProfileChatRuntime,
  createProfileRoute,
  generateProfileDocument,
  hydrateProfileUserData,
  loadProfileChatState,
  loadProfileWorkspace,
  normalizeProfileChatState,
  openAiKeyFor,
  processProfileBrowserChat,
  processProfileTelegramQueue,
  saveProfileChatState,
}
