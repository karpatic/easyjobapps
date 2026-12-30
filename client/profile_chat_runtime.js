import '../shared/model_choices.js'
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
import { createRelayMessage, mergeRelayMessages } from './components/app/apply/chat_relay.js'

const CHAT_STATUS_IDLE = { type: 'idle', message: '' }
const PROFILE_LABEL_ENDPOINTS = [
  ['applySettings', '/userinfo_view/applysettings'],
  ['bio', '/userinfo_view/bio'],
  ['resumes', '/userinfo_view/resumetemplates'],
  ['coverletters', '/userinfo_view/coverlettertemplates'],
  ['openaikey', '/userinfo_view/openaikey'],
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
    if (endpoint === '/extension_chat' || endpoint === '/refine_yaml') {
      requestBody.__aiProfile = { profileId, applySettings: userData.applySettings }
      if (!globalThis.FreeJobModels.connection(userData).local) requestBody.oaikey = openAiKeyFor(userData)
    }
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
  const sharedPostData = await loadSharedPostData(storage, {}, profile.id)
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
    throw new Error(normalized.error || 'Choose a server model or add an OpenAI API key in Settings to chat.')
  }

  const assistantEvent = createRelayMessage({
    id: createId('assistant'),
    role: 'assistant',
    content: normalized.reply || 'I found a few application improvements to review.',
    source: 'browser',
  })
  if (!assistantEvent) throw new Error('Chat did not return a usable reply. Try again in a moment.')

  return {
    assistantMessage: {
      ...assistantEvent,
      followUpQuestions: normalized.followUpQuestions,
      quickActions: normalized.quickActions,
    },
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
  if (!globalThis.FreeJobModels.connection(workspace.userData).ready) {
    const state = await saveProfileChatState(storage, profileId, {
      ...await loadProfileChatState(storage, profileId),
      status: { type: 'error', message: 'Choose a server model or add an OpenAI API key in Settings to chat.' },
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

async function buildProfileApplyPayload({ storage, profile, route } = {}) {
  const workspace = await loadProfileWorkspace({ storage, profile, route })
  return {
    profileId: workspace.profileId,
    profileSession: null,
    hasKey: globalThis.FreeJobModels.connection(workspace.userData).ready,
    userData: globalThis.FreeJobModels.pageProfile(workspace.userData),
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
  getActiveProfileId = () => '',
  isProfileVisible = () => false,
  onVisibleProfileChatState,
} = {}) {
  const queues = new Map()
  const enqueue = (profileId, task) => {
    const previous = queues.get(profileId) || Promise.resolve()
    const next = previous.then(task, task).finally(() => {
      if (queues.get(profileId) === next) queues.delete(profileId)
    })
    queues.set(profileId, next)
    return next
  }

  return {
    applyProfileToContent: (args = {}) => applyProfileToContent({ storage, route, ...args }),
    generateProfileDocument: (args = {}) => generateProfileDocument({ storage, route, ...args }),
    loadProfileChatState: (profileId) => loadProfileChatState(storage, profileId),
    processProfileBrowserChat: (args = {}) => enqueue(profileIdFor(args.profile), () => processProfileBrowserChat({
      storage,
      route,
      getActiveProfileId,
      isProfileVisible,
      onVisibleProfileChatState,
      ...args,
    })),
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
  saveProfileChatState,
}
