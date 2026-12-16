import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ACTIVE_PROFILE_KEY,
  PROFILES_KEY,
  ensureProfileState,
  saveProfilePostData,
  scopedProfileStorageKey,
} from '../client/profile_storage.js'
import {
  createProfileChatRuntime,
  loadProfileChatState,
  processProfileTelegramQueue,
} from '../client/profile_chat_runtime.js'

const profileA = { id: 'local', name: 'Default Profile', createdAt: '2026-07-24T12:00:00.000Z', updatedAt: '2026-07-24T12:00:00.000Z' }
const profileB = { id: 'profile-b', name: 'Carlos B', createdAt: '2026-07-24T12:00:00.000Z', updatedAt: '2026-07-24T12:00:00.000Z' }
const profileC = { id: 'profile-c', name: 'Carlos C', createdAt: '2026-07-24T12:00:00.000Z', updatedAt: '2026-07-24T12:00:00.000Z' }
const relayB = '11111111-1111-4111-8111-111111111111'

function createDeferred() {
  let resolve
  let reject
  const promise = new Promise((nextResolve, nextReject) => {
    resolve = nextResolve
    reject = nextReject
  })
  return { promise, resolve, reject }
}

const flushMicrotasks = () => new Promise((resolve) => setImmediate(resolve))

function createMemoryStorage(initial = {}) {
  const values = new Map(Object.entries(structuredClone(initial)))

  return {
    async get(key) {
      return values.has(key) ? structuredClone(values.get(key)) : null
    },
    async set(key, value) {
      values.set(key, structuredClone(value))
    },
    async remove(key) {
      values.delete(key)
    },
    snapshot() {
      return Object.fromEntries([...values.entries()].map(([key, value]) => [key, structuredClone(value)]))
    },
  }
}

function recordFor(label, text) {
  return [{ id: `${label}-${text}`, label, title: label, text }]
}

function createStorage({ activeProfileId = 'local', sharedPostData, profilePostData = {} } = {}) {
  const profiles = [profileA, profileB, profileC]
  return createMemoryStorage({
    [PROFILES_KEY]: profiles,
    [ACTIVE_PROFILE_KEY]: activeProfileId,
    postData: sharedPostData || {
      id: 42,
      company_id: 5,
      companyName: 'SharedCo',
      jobTitle: 'Shared Engineer',
      link: 'https://jobs.example/shared',
      text: 'One shared job post for every profile.',
    },
    [scopedProfileStorageKey('local', 'userData')]: {
      username: 'local',
      profileId: 'local',
      profileName: 'Default Profile',
      editorData: { resume: { id: 7, text: 'Resume A' }, coverletter: { id: 8, text: 'Cover A' } },
    },
    [scopedProfileStorageKey('profile-b', 'userData')]: {
      username: 'profile-b',
      profileId: 'profile-b',
      profileName: 'Carlos B',
      editorData: { resume: { id: 17, text: 'Resume B' }, coverletter: { id: 18, text: 'Cover B' } },
    },
    [scopedProfileStorageKey('profile-c', 'userData')]: {
      username: 'profile-c',
      profileId: 'profile-c',
      profileName: 'Carlos C',
      editorData: { resume: { id: 27, text: 'Resume C' }, coverletter: { id: 28, text: 'Cover C' } },
    },
    ...Object.fromEntries(Object.entries(profilePostData).map(([profileId, postData]) => [
      scopedProfileStorageKey(profileId, 'postData'),
      postData,
    ])),
  })
}

function createRouteStub({ chatHandler } = {}) {
  const calls = []
  const labels = {
    local: {
      applySettings: recordFor('applysettings', '{}'),
      bio: recordFor('bio', 'Bio A'),
      resumes: [{ id: 7, label: 'resumetemplates', title: 'A Resume', text: JSON.stringify({ id: 7, text: 'Resume A' }) }],
      coverletters: [{ id: 8, label: 'coverlettertemplates', title: 'A Cover', text: JSON.stringify({ id: 8, text: 'Cover A' }) }],
      openaikey: recordFor('openaikey', 'sk-a'),
      chatrelay: [],
    },
    'profile-b': {
      applySettings: recordFor('applysettings', '{}'),
      bio: recordFor('bio', 'Bio B'),
      resumes: [{ id: 17, label: 'resumetemplates', title: 'B Resume', text: JSON.stringify({ id: 17, text: 'Resume B' }) }],
      coverletters: [{ id: 18, label: 'coverlettertemplates', title: 'B Cover', text: JSON.stringify({ id: 18, text: 'Cover B' }) }],
      openaikey: recordFor('openaikey', 'sk-b'),
      chatrelay: recordFor('chatrelay', relayB),
    },
    'profile-c': {
      applySettings: recordFor('applysettings', '{}'),
      bio: recordFor('bio', 'Bio C'),
      resumes: [{ id: 27, label: 'resumetemplates', title: 'C Resume', text: JSON.stringify({ id: 27, text: 'Resume C' }) }],
      coverletters: [{ id: 28, label: 'coverlettertemplates', title: 'C Cover', text: JSON.stringify({ id: 28, text: 'Cover C' }) }],
      openaikey: recordFor('openaikey', 'sk-c'),
      chatrelay: [],
    },
  }

  const route = async (body = {}, endpoint) => {
    calls.push({ body: structuredClone(body), endpoint })
    const profileId = body.__profileId
    const profileLabels = labels[profileId] || labels.local
    if (endpoint === '/userinfo_view/applysettings') return profileLabels.applySettings
    if (endpoint === '/userinfo_view/bio') return profileLabels.bio
    if (endpoint === '/userinfo_view/resumetemplates') return profileLabels.resumes
    if (endpoint === '/userinfo_view/coverlettertemplates') return profileLabels.coverletters
    if (endpoint === '/userinfo_view/openaikey') return profileLabels.openaikey
    if (endpoint === '/userinfo_view/chatrelay') return profileLabels.chatrelay
    if (endpoint === '/extension_chat') {
      if (chatHandler) return chatHandler(body)
      return {
        reply: `Reply for ${profileId}`,
        followUpQuestions: [`Question for ${profileId}`],
        proposedUpdates: [],
        quickActions: [],
      }
    }
    if (endpoint === '/refine_yaml') {
      return { error: 'No generated content in test stub.' }
    }
    throw new Error(`Unexpected endpoint ${endpoint}`)
  }
  route.calls = calls
  return route
}

test('inactive profile Telegram chat is processed and persisted without mutating the active UI', async () => {
  const storage = createStorage({ activeProfileId: 'local' })
  const route = createRouteStub()
  const visibleUpdates = []
  const relayCalls = []
  const relayClient = {
    async sync({ relayId, messages }) {
      relayCalls.push({ relayId, messages })
      if (relayCalls.length === 1) {
        return {
          telegramReady: true,
          telegramLinked: true,
          messages: [{ id: 'tg-b-1', role: 'user', content: 'Help me with this job', source: 'telegram', createdAt: '2026-07-24T12:01:00.000Z' }],
        }
      }
      return { telegramReady: true, telegramLinked: true, messages: [] }
    },
  }

  await processProfileTelegramQueue({
    storage,
    profile: profileB,
    route,
    relayClient,
    getActiveProfileId: () => 'local',
    isProfileVisible: (profileId) => profileId === 'local',
    onVisibleProfileChatState: (...args) => visibleUpdates.push(args),
  })

  const state = await loadProfileChatState(storage, 'profile-b')
  assert.deepEqual(state.messages.map((message) => [message.role, message.content]), [
    ['user', 'Help me with this job'],
    ['assistant', 'Reply for profile-b'],
  ])
  assert.deepEqual(visibleUpdates, [])
  assert.equal(relayCalls[0].relayId, relayB)
  assert.equal(relayCalls[1].messages[0].replyTo, 'tg-b-1')

  const chatCall = route.calls.find((call) => call.endpoint === '/extension_chat')
  assert.equal(chatCall.body.__profileId, 'profile-b')
  assert.equal(chatCall.body.oaikey, 'sk-b')
  assert.equal(chatCall.body.context.applicantBio, 'Bio B')
  assert.equal(chatCall.body.context.selectedResume.text, 'Resume B')
  assert.equal(chatCall.body.context.currentJob.text, 'One shared job post for every profile.')
})

test('two profiles process independently with their own profile data and shared job context', async () => {
  const storage = createStorage({
    profilePostData: {
      local: { resumeText: 'Generated A' },
      'profile-b': { resumeText: 'Generated B' },
    },
  })
  const deferredA = createDeferred()
  const deferredB = createDeferred()
  const started = []
  const route = createRouteStub({
    chatHandler: async (body) => {
      started.push(body.__profileId)
      await (body.__profileId === 'local' ? deferredA.promise : deferredB.promise)
      return {
        reply: `Done ${body.__profileId}`,
        followUpQuestions: [],
        proposedUpdates: [],
        quickActions: [],
      }
    },
  })
  const runtime = createProfileChatRuntime({
    storage,
    route,
    getActiveProfileId: () => '',
    isProfileVisible: () => false,
    setIntervalImpl: null,
  })

  const first = runtime.processProfileBrowserChat({ profile: profileA, message: 'A asks' })
  const second = runtime.processProfileBrowserChat({ profile: profileB, message: 'B asks' })
  await flushMicrotasks()

  assert.deepEqual(started.sort(), ['local', 'profile-b'])
  const chatCalls = route.calls.filter((call) => call.endpoint === '/extension_chat')
  assert.equal(chatCalls.find((call) => call.body.__profileId === 'local').body.oaikey, 'sk-a')
  assert.equal(chatCalls.find((call) => call.body.__profileId === 'profile-b').body.oaikey, 'sk-b')
  assert.equal(chatCalls.find((call) => call.body.__profileId === 'local').body.context.generatedResumeText, 'Generated A')
  assert.equal(chatCalls.find((call) => call.body.__profileId === 'profile-b').body.context.generatedResumeText, 'Generated B')
  assert.equal(chatCalls[0].body.context.currentJob.text, chatCalls[1].body.context.currentJob.text)

  deferredB.resolve()
  await second
  deferredA.resolve()
  await first

  assert.ok((await loadProfileChatState(storage, 'local')).messages.some((message) => message.content === 'Done local'))
  assert.ok((await loadProfileChatState(storage, 'profile-b')).messages.some((message) => message.content === 'Done profile-b'))
})

test('switching profiles hydrates the latest persisted inactive chat result', async () => {
  const storage = createStorage({ activeProfileId: 'local' })
  const route = createRouteStub()
  const runtime = createProfileChatRuntime({
    storage,
    route,
    getActiveProfileId: () => 'local',
    isProfileVisible: (profileId) => profileId === 'local',
    setIntervalImpl: null,
  })

  await runtime.processProfileBrowserChat({ profile: profileB, message: 'Work while hidden' })
  const switched = await ensureProfileState(storage)
  assert.equal(switched.activeProfile.id, 'local')

  await storage.set(ACTIVE_PROFILE_KEY, 'profile-b')
  const afterSwitch = await ensureProfileState(storage)
  const chatState = await runtime.loadProfileChatState(afterSwitch.activeProfile.id)

  assert.equal(afterSwitch.activeProfile.id, 'profile-b')
  assert.ok(chatState.messages.some((message) => message.content === 'Reply for profile-b'))
})

test('delayed completion for a previous active profile does not corrupt the newly active visible UI', async () => {
  const storage = createStorage({ activeProfileId: 'local' })
  const deferred = createDeferred()
  let activeProfileId = 'local'
  const visibleUpdates = []
  const route = createRouteStub({
    chatHandler: async (body) => {
      await deferred.promise
      return {
        reply: `Late ${body.__profileId}`,
        followUpQuestions: [],
        proposedUpdates: [],
        quickActions: [],
      }
    },
  })
  const runtime = createProfileChatRuntime({
    storage,
    route,
    getActiveProfileId: () => activeProfileId,
    isProfileVisible: (profileId) => profileId === activeProfileId,
    onVisibleProfileChatState: (profileId, state) => visibleUpdates.push({ profileId, state }),
    setIntervalImpl: null,
  })

  const pending = runtime.processProfileBrowserChat({ profile: profileA, message: 'Slow foreground request' })
  await flushMicrotasks()
  assert.equal(visibleUpdates.length, 1)
  assert.equal(visibleUpdates[0].profileId, 'local')

  activeProfileId = 'profile-b'
  deferred.resolve()
  await pending

  assert.equal(visibleUpdates.length, 1)
  assert.ok((await loadProfileChatState(storage, 'local')).messages.some((message) => message.content === 'Late local'))
  assert.equal((await loadProfileChatState(storage, 'profile-b')).messages.length, 0)
})

test('profile apply and generate payloads use the requested profile data with the shared job', async () => {
  const storage = createStorage({ activeProfileId: 'local' })
  const route = createRouteStub({
    chatHandler: () => ({ reply: 'unused', followUpQuestions: [], proposedUpdates: [], quickActions: [] }),
  })
  const runtime = createProfileChatRuntime({
    storage,
    route,
    getActiveProfileId: () => 'local',
    isProfileVisible: () => false,
    setIntervalImpl: null,
  })
  const applyCalls = []

  await saveProfilePostData(storage, 'profile-b', {
    companyName: 'SharedCo',
    jobTitle: 'Shared Engineer',
    text: 'One shared job post for every profile.',
    coverletterText: 'B cover generated',
  })

  await runtime.applyProfileToContent({
    profile: profileB,
    passToContent: async (action, payload) => {
      applyCalls.push({ action, payload })
      return { ok: true }
    },
  })
  const generated = await runtime.generateProfileDocument({ profile: profileB, documentType: 'resume' })

  assert.equal(applyCalls[0].action, 'apply')
  assert.equal(applyCalls[0].payload.profileId, 'profile-b')
  assert.equal(applyCalls[0].payload.userData.openaikey[0].text, 'sk-b')
  assert.equal(applyCalls[0].payload.postData.text, 'One shared job post for every profile.')
  assert.equal(applyCalls[0].payload.postData.coverletterText, 'B cover generated')
  assert.equal(generated.ok, false)
  const refineCall = route.calls.find((call) => call.endpoint === '/refine_yaml')
  assert.equal(refineCall.body.__profileId, 'profile-b')
  assert.equal(refineCall.body.oaikey, 'sk-b')
  assert.equal(refineCall.body.postData.text, 'One shared job post for every profile.')
})
