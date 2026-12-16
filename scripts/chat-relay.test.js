import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import {
  CHAT_RELAY_LABEL,
  RELAY_BASE_URL,
  clearTelegramQueuedReplyBoundaryState,
  createRelayMessage,
  createRelaySynchronizationCoordinator,
  createTelegramQueuedReplyOutbox,
  createTelegramRelayClient,
  findNextUnpairedTelegramUserMessage,
  getChatRelayId,
  getOrCreateChatRelayRecord,
  guardRelayStatusUpdate,
  mergeRelayMessages,
  reconcileTelegramQueuedReplyOutbox,
} from '../client/components/app/apply/chat_relay.js'

const read = (file) => readFileSync(file, 'utf8')

const uuidA = '11111111-1111-4111-8111-111111111111'
const uuidB = '22222222-2222-4222-8222-222222222222'
const tokenA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const tokenB = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'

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

function createFetchRecorder(responseBody = { cursor: 0, events: [] }) {
  const calls = []
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options, body: JSON.parse(options.body) })
    return {
      ok: true,
      status: 200,
      json: async () => responseBody,
    }
  }
  return { calls, fetchImpl }
}

function createFetchSequence(responses = []) {
  const calls = []
  const fetchImpl = async (url, options = {}) => {
    const nextResponse = responses.shift() || {}
    calls.push({
      url: String(url),
      method: options.method || 'GET',
      body: options.body ? JSON.parse(options.body) : undefined,
    })
    return {
      ok: nextResponse.ok !== false,
      status: nextResponse.status || (nextResponse.ok === false ? 500 : 200),
      json: async () => nextResponse.body || {},
    }
  }
  return { calls, fetchImpl }
}

test('chat relay UUID is generated once and persisted through userinfo chatrelay', async () => {
  const routeCalls = []
  const route = async (body, endpoint) => {
    routeCalls.push({ body, endpoint })
    if (endpoint === '/userinfo_view/chatrelay') {
      return [{ id: 8, label: CHAT_RELAY_LABEL, title: CHAT_RELAY_LABEL, text: uuidA }]
    }
    return true
  }

  const created = await getOrCreateChatRelayRecord({
    userData: { username: 'local' },
    route,
    cryptoImpl: { randomUUID: () => uuidA },
  })

  assert.equal(created.relayId, uuidA)
  assert.deepEqual(created.nextUserData.chatrelay, [{ id: 8, label: CHAT_RELAY_LABEL, title: CHAT_RELAY_LABEL, text: uuidA }])
  assert.deepEqual(routeCalls, [
    { body: { chatrelay: uuidA }, endpoint: '/userinfo_update_single' },
    { body: false, endpoint: '/userinfo_view/chatrelay' },
  ])

  routeCalls.length = 0
  const existing = await getOrCreateChatRelayRecord({
    userData: created.nextUserData,
    route,
    cryptoImpl: { randomUUID: () => uuidB },
  })

  assert.equal(existing.relayId, uuidA)
  assert.equal(existing.created, false)
  assert.deepEqual(routeCalls, [])
})

test('chat relay stored UUID is read as a lowercase canonical id', async () => {
  const route = async () => {
    throw new Error('existing chatrelay should not be rewritten')
  }
  const userData = {
    chatrelay: [{ label: CHAT_RELAY_LABEL, title: CHAT_RELAY_LABEL, text: uuidA.toUpperCase() }],
  }

  assert.equal(getChatRelayId(userData), uuidA)
  assert.deepEqual(await getOrCreateChatRelayRecord({
    userData,
    route,
    cryptoImpl: { randomUUID: () => uuidB },
  }), {
    relayId: uuidA,
    nextUserData: userData,
    created: false,
  })
})

test('chat relay generated UUID is rejected when persisted readback does not match', async () => {
  const routeCalls = []
  const route = async (body, endpoint) => {
    routeCalls.push({ body, endpoint })
    if (endpoint === '/userinfo_view/chatrelay') {
      return [{ id: 9, label: CHAT_RELAY_LABEL, title: CHAT_RELAY_LABEL, text: uuidB }]
    }
    return true
  }

  await assert.rejects(
    () => getOrCreateChatRelayRecord({
      userData: { username: 'local' },
      route,
      cryptoImpl: { randomUUID: () => uuidA.toUpperCase() },
    }),
    /verify.*Telegram link ID/i,
  )

  assert.deepEqual(routeCalls, [
    { body: { chatrelay: uuidA }, endpoint: '/userinfo_update_single' },
    { body: false, endpoint: '/userinfo_view/chatrelay' },
  ])
})

test('chat relay client exposes Telegram readiness and linked state from health, link, and sync', async () => {
  const telegramLink = `https://t.me/EasyJobAppsBot?start=${tokenA}`
  const { calls, fetchImpl } = createFetchSequence([
    { body: { telegramReady: true } },
    { body: { uuid: uuidA, telegramLink, telegramReady: true, telegramLinked: false } },
    { body: { uuid: uuidA, cursor: 17, events: [], telegramReady: true, telegramLinked: true } },
  ])
  const client = createTelegramRelayClient({ fetchImpl, timeoutMs: 50 })

  assert.deepEqual(await client.health(), { telegramReady: true })
  assert.deepEqual(await client.link({ relayId: uuidA }), {
    link: telegramLink,
    telegramReady: true,
    telegramLinked: false,
  })
  assert.deepEqual(await client.sync({ relayId: uuidA, messages: [] }), {
    cursor: 17,
    messages: [],
    telegramReady: true,
    telegramLinked: true,
  })

  assert.deepEqual(calls.map((call) => [call.method, call.url]), [
    ['GET', `${RELAY_BASE_URL}/health`],
    ['POST', `${RELAY_BASE_URL}/v1/link`],
    ['POST', `${RELAY_BASE_URL}/v1/sync`],
  ])
  assert.equal(calls[0].body, undefined)
  assert.deepEqual(calls[1].body, { uuid: uuidA })
  assert.deepEqual(calls[2].body, { uuid: uuidA, after: 0, events: [] })
})

test('chat relay unlink posts the exact v1 uuid contract and returns a fresh validated capability link for the same uuid', async () => {
  const telegramLink = `https://t.me/EasyJobAppsBot?start=${tokenB}`
  const { calls, fetchImpl } = createFetchSequence([
    { body: { uuid: uuidA, telegramLink, telegramReady: true, telegramLinked: false } },
  ])
  const client = createTelegramRelayClient({ fetchImpl, timeoutMs: 50 })

  assert.deepEqual(await client.unlink({ relayId: uuidA }), {
    relayId: uuidA,
    link: telegramLink,
    telegramReady: true,
    telegramLinked: false,
  })
  assert.equal(calls[0].method, 'POST')
  assert.equal(calls[0].url, `${RELAY_BASE_URL}/v1/unlink`)
  assert.deepEqual(calls[0].body, { uuid: uuidA })
})

test('chat relay link and unlink reject responses that do not echo the requested uuid', async () => {
  const telegramLink = `https://t.me/EasyJobAppsBot?start=${tokenA}`

  {
    const { fetchImpl } = createFetchSequence([
      { body: { uuid: uuidB, telegramLink, telegramReady: true, telegramLinked: false } },
    ])
    const client = createTelegramRelayClient({ fetchImpl, timeoutMs: 50 })
    await assert.rejects(
      () => client.link({ relayId: uuidA }),
      /same Telegram link ID/,
    )
  }

  {
    const { fetchImpl } = createFetchSequence([
      { body: { telegramLink, telegramReady: true, telegramLinked: false } },
    ])
    const client = createTelegramRelayClient({ fetchImpl, timeoutMs: 50 })
    await assert.rejects(
      () => client.link({ relayId: uuidA }),
      /same Telegram link ID/,
    )
  }

  {
    const { fetchImpl } = createFetchSequence([
      { body: { uuid: uuidB, telegramLink, telegramReady: true, telegramLinked: false } },
    ])
    const client = createTelegramRelayClient({ fetchImpl, timeoutMs: 50 })
    await assert.rejects(
      () => client.unlink({ relayId: uuidA }),
      /same Telegram link ID/,
    )
  }
})

test('chat relay UUID comparisons are canonicalized lowercase across link, unlink, and sync', async () => {
  const uppercaseUuid = uuidA.toUpperCase()
  const telegramLink = `https://t.me/EasyJobAppsBot?start=${tokenA}`
  const { calls, fetchImpl } = createFetchSequence([
    { body: { uuid: uuidA, telegramLink, telegramReady: true, telegramLinked: false } },
    { body: { uuid: uuidA, telegramLink: null, telegramReady: false, telegramLinked: false } },
    { body: { uuid: uuidA, cursor: 4, events: [], telegramReady: true, telegramLinked: true } },
  ])
  const client = createTelegramRelayClient({ fetchImpl, timeoutMs: 50 })

  assert.deepEqual(await client.link({ relayId: uppercaseUuid }), {
    link: telegramLink,
    telegramReady: true,
    telegramLinked: false,
  })
  assert.deepEqual(await client.unlink({ relayId: uppercaseUuid }), {
    relayId: uuidA,
    link: '',
    telegramReady: false,
    telegramLinked: false,
  })
  assert.deepEqual(await client.sync({ relayId: uppercaseUuid, messages: [] }), {
    cursor: 4,
    messages: [],
    telegramReady: true,
    telegramLinked: true,
  })
  assert.deepEqual(calls.map((call) => call.body.uuid), [uuidA, uuidA, uuidA])
})

test('chat relay sync rejects missing or mismatched uuid echoes before returning status or events', async () => {
  for (const responseBody of [
    { cursor: 9, events: [{ origin: 'telegram', role: 'user', type: 'text', text: 'stale' }], telegramReady: true, telegramLinked: true },
    { uuid: uuidB, cursor: 9, events: [{ origin: 'telegram', role: 'user', type: 'text', text: 'stale' }], telegramReady: true, telegramLinked: true },
  ]) {
    const { fetchImpl } = createFetchSequence([{ body: responseBody }])
    const client = createTelegramRelayClient({ fetchImpl, timeoutMs: 50 })

    await assert.rejects(
      () => client.sync({ relayId: uuidA, messages: [] }),
      /same Telegram link ID/,
    )
  }
})

test('chat relay unlink accepts unavailable Telegram setup without a replacement link', async () => {
  const { calls, fetchImpl } = createFetchSequence([
    { body: { uuid: uuidA, telegramLink: null, telegramReady: false, telegramLinked: false } },
  ])
  const client = createTelegramRelayClient({ fetchImpl, timeoutMs: 50 })

  assert.deepEqual(await client.unlink({ relayId: uuidA }), {
    relayId: uuidA,
    link: '',
    telegramReady: false,
    telegramLinked: false,
  })
  assert.equal(calls[0].url, `${RELAY_BASE_URL}/v1/unlink`)
  assert.deepEqual(calls[0].body, { uuid: uuidA })
})

test('chat relay client accepts only the expected bot URL with one safe capability token', async () => {
  const invalidLinks = [
    `https://evil.example/EasyJobAppsBot?start=${tokenA}`,
    `https://t.me/OtherBot?start=${tokenA}`,
    'https://t.me/EasyJobAppsBot',
    'https://t.me/EasyJobAppsBot?start=too-short',
    `https://t.me/EasyJobAppsBot?start=${tokenA}&uuid=${uuidA}`,
    `https://t.me/EasyJobAppsBot?start=${tokenA}#fragment`,
  ]

  for (const telegramLink of invalidLinks) {
    const { fetchImpl } = createFetchSequence([
      { body: { uuid: uuidA, telegramLink, telegramReady: true, telegramLinked: false } },
    ])
    const client = createTelegramRelayClient({ fetchImpl, timeoutMs: 50 })

    await assert.rejects(
      () => client.unlink({ relayId: uuidA }),
      /valid bot link/,
      telegramLink,
    )
  }
})

test('chat relay client maps telegram_unavailable to setup copy', async () => {
  const { calls, fetchImpl } = createFetchSequence([
    {
      ok: false,
      status: 503,
      body: { error: { code: 'telegram_unavailable' } },
    },
  ])
  const client = createTelegramRelayClient({ fetchImpl, timeoutMs: 50 })

  await assert.rejects(
    () => client.link({ relayId: uuidA }),
    (error) => {
      assert.equal(error.message, 'Telegram setup is not active yet.')
      assert.equal(error.code, 'telegram_unavailable')
      return true
    },
  )
  assert.equal(calls[0].url, `${RELAY_BASE_URL}/v1/link`)
  assert.deepEqual(calls[0].body, { uuid: uuidA })
})

test('chat relay client posts only transport-safe message fields', async () => {
  const { calls, fetchImpl } = createFetchRecorder({ uuid: uuidA, cursor: 0, events: [] })
  const client = createTelegramRelayClient({ fetchImpl, timeoutMs: 50 })
  const event = {
    id: 'browser-1',
    role: 'assistant',
    content: 'Here is the answer.',
    source: 'browser',
    createdAt: '2026-07-23T10:00:00.000Z',
    replyTo: 'telegram-1',
    openaikey: 'sk-never',
    userData: { bio: [{ text: 'secret profile' }] },
    postData: { text: 'secret job' },
    context: { selectedResume: { text: 'secret resume' } },
    proposedUpdates: [{ replacement: 'secret update' }],
    quickActions: [{ type: 'regenerateResume' }],
    resumeText: 'secret resume text',
    coverletterText: 'secret cover letter text',
  }

  await client.sync({ relayId: uuidA, messages: [event] })

  assert.equal(calls[0].url, `${RELAY_BASE_URL}/v1/sync`)
  assert.deepEqual(calls[0].body, {
    uuid: uuidA,
    after: 0,
    events: [
      {
        id: 'browser-1',
        role: 'assistant',
        type: 'text',
        text: 'Here is the answer.',
        replyTo: 'telegram-1',
      },
    ],
  })
  assert.doesNotMatch(JSON.stringify(calls[0].body), /relayId|messages|content|source|createdAt|sk-never|secret profile|secret job|secret resume|secret update|quickActions|resumeText|coverletterText/)
})

test('chat relay merge is idempotent and keeps chronological order', () => {
  const current = [
    createRelayMessage({ id: 'a', role: 'user', content: 'First', source: 'browser', createdAt: '2026-07-23T10:00:00.000Z' }),
    createRelayMessage({ id: 'c', role: 'assistant', content: 'Third', source: 'browser', createdAt: '2026-07-23T10:02:00.000Z' }),
  ]
  const incoming = [
    createRelayMessage({ id: 'b', role: 'user', content: 'Second', source: 'telegram', createdAt: '2026-07-23T10:01:00.000Z' }),
    createRelayMessage({ id: 'a', role: 'user', content: 'First duplicate', source: 'telegram', createdAt: '2026-07-23T10:03:00.000Z' }),
  ]

  const mergedOnce = mergeRelayMessages(current, incoming)
  const mergedTwice = mergeRelayMessages(mergedOnce, incoming)

  assert.deepEqual(mergedOnce.map((message) => message.id), ['a', 'b', 'c'])
  assert.deepEqual(mergedTwice, mergedOnce)
  assert.equal(mergedOnce.find((message) => message.id === 'a').content, 'First')
})

test('chat relay detects the oldest Telegram user message without a local assistant reply', () => {
  const messages = [
    createRelayMessage({ id: 'tg-2', role: 'user', content: 'Second', source: 'telegram', createdAt: '2026-07-23T10:02:00.000Z' }),
    createRelayMessage({ id: 'tg-1', role: 'user', content: 'First', source: 'telegram', createdAt: '2026-07-23T10:01:00.000Z' }),
    createRelayMessage({ id: 'reply-1', role: 'assistant', content: 'Answered', source: 'browser', createdAt: '2026-07-23T10:03:00.000Z', replyTo: 'tg-1' }),
  ]

  assert.equal(findNextUnpairedTelegramUserMessage(messages)?.id, 'tg-2')
  assert.equal(findNextUnpairedTelegramUserMessage(messages, ['tg-2']), null)
})

test('chat relay client retrieves history from sync and validates returned bot deep link', async () => {
  const { calls, fetchImpl } = createFetchRecorder({
    uuid: uuidA,
    telegramLink: `https://t.me/EasyJobAppsBot?start=${tokenA}`,
    telegramReady: true,
    telegramLinked: true,
    cursor: 12,
    events: [
      {
        id: 'tg-1',
        origin: 'telegram',
        role: 'user',
        type: 'text',
        text: 'Queued while closed',
        createdAt: '2026-07-23T10:01:00.000Z',
      },
      {
        id: 'browser-1',
        origin: 'extension',
        role: 'assistant',
        type: 'text',
        text: 'Already answered from the browser.',
        createdAt: '2026-07-23T10:02:00.000Z',
        replyTo: 'tg-1',
      },
    ],
  })
  const client = createTelegramRelayClient({ fetchImpl, timeoutMs: 50 })

  assert.equal((await client.link({ relayId: uuidA })).link, `https://t.me/EasyJobAppsBot?start=${tokenA}`)
  assert.deepEqual(await client.sync({ relayId: uuidA, messages: [] }), {
    cursor: 12,
    telegramReady: true,
    telegramLinked: true,
    messages: [
      {
        id: 'tg-1',
        role: 'user',
        content: 'Queued while closed',
        source: 'telegram',
        createdAt: '2026-07-23T10:01:00.000Z',
      },
      {
        id: 'browser-1',
        role: 'assistant',
        content: 'Already answered from the browser.',
        source: 'browser',
        createdAt: '2026-07-23T10:02:00.000Z',
        replyTo: 'tg-1',
      },
    ],
  })

  assert.deepEqual(calls.map((call) => call.url), [`${RELAY_BASE_URL}/v1/link`, `${RELAY_BASE_URL}/v1/sync`])
  assert.deepEqual(calls.map((call) => call.body), [
    { uuid: uuidA },
    { uuid: uuidA, after: 0, events: [] },
  ])
})

test('chat relay reset posts the v1 uuid contract', async () => {
  const { calls, fetchImpl } = createFetchRecorder({ ok: true, uuid: uuidA.toUpperCase() })
  const client = createTelegramRelayClient({ fetchImpl, timeoutMs: 50 })

  assert.deepEqual(await client.reset({ relayId: uuidA }), { ok: true })
  assert.equal(calls[0].url, `${RELAY_BASE_URL}/v1/reset`)
  assert.deepEqual(calls[0].body, { uuid: uuidA })
})

test('chat relay reset rejects missing confirmation or mismatched uuid echoes', async () => {
  for (const responseBody of [
    { uuid: uuidA },
    { uuid: uuidA, ok: false },
    { uuid: uuidB, ok: true },
    { ok: true },
  ]) {
    const { fetchImpl } = createFetchRecorder(responseBody)
    const client = createTelegramRelayClient({ fetchImpl, timeoutMs: 50 })

    await assert.rejects(
      () => client.reset({ relayId: uuidA }),
      /confirm reset|same Telegram link ID/,
    )
  }
})

test('relay sync coordinator serializes same-generation sync requests in request order', async () => {
  const coordinator = createRelaySynchronizationCoordinator()
  const first = createDeferred()
  const second = createDeferred()
  const calls = []
  const applied = []
  const relayClient = {
    sync: async () => {
      calls.push(calls.length + 1)
      return calls.length === 1 ? first.promise : second.promise
    },
  }

  const firstSync = coordinator.runSync({
    relayClient,
    relayId: uuidA,
    messages: [],
    onResult: (result) => applied.push(result.label),
  })
  const secondSync = coordinator.runSync({
    relayClient,
    relayId: uuidA,
    messages: [],
    onResult: (result) => applied.push(result.label),
  })

  await flushMicrotasks()
  assert.deepEqual(calls, [1])

  first.resolve({ label: 'older' })
  await flushMicrotasks()
  assert.deepEqual(applied, ['older'])
  assert.deepEqual(calls, [1, 2])

  second.resolve({ label: 'newer' })
  assert.deepEqual(await firstSync, { stale: false, result: { label: 'older' } })
  assert.deepEqual(await secondSync, { stale: false, result: { label: 'newer' } })
  assert.deepEqual(applied, ['older', 'newer'])
})

test('relay sync coordinator ready waits for already-queued transport before transition mutation', async () => {
  const coordinator = createRelaySynchronizationCoordinator()
  const first = createDeferred()
  const second = createDeferred()
  const events = []
  const applied = []
  let callCount = 0
  const relayClient = {
    sync: async () => {
      callCount += 1
      const syncNumber = callCount
      events.push(`sync:${syncNumber}:start`)
      try {
        return await (syncNumber === 1 ? first.promise : second.promise)
      } finally {
        events.push(`sync:${syncNumber}:end`)
      }
    },
  }

  const firstSync = coordinator.runSync({
    relayClient,
    relayId: uuidA,
    messages: [],
    onResult: (result) => applied.push(result.label),
  })
  const secondSync = coordinator.runSync({
    relayClient,
    relayId: uuidA,
    messages: [],
    onResult: (result) => applied.push(result.label),
  })

  await flushMicrotasks()
  const transition = coordinator.beginTransition('unlink')
  assert.ok(transition)
  assert.equal(coordinator.isTransitioning(), true)

  const mutation = (async () => {
    await transition.ready
    events.push('mutation:start')
    transition.finish()
  })()

  await flushMicrotasks()
  assert.deepEqual(events, ['sync:1:start'])

  first.resolve({ label: 'older' })
  await flushMicrotasks()
  assert.deepEqual(events, ['sync:1:start', 'sync:1:end', 'sync:2:start'])

  second.resolve({ label: 'newer' })
  await Promise.all([firstSync, secondSync, mutation])

  assert.deepEqual(events, ['sync:1:start', 'sync:1:end', 'sync:2:start', 'sync:2:end', 'mutation:start'])
  assert.deepEqual(applied, [])
  assert.equal((await firstSync).stale, true)
  assert.equal((await secondSync).stale, true)
  assert.equal(coordinator.isTransitioning(), false)
})

test('relay sync coordinator skips effect-style nonpoll sync while transition is reserved', async () => {
  const coordinator = createRelaySynchronizationCoordinator()
  let syncCalls = 0
  const relayClient = {
    sync: async () => {
      syncCalls += 1
      return { telegramReady: true, telegramLinked: true, messages: [] }
    },
  }

  const transition = coordinator.beginTransition('link')
  assert.ok(transition)

  const skipped = await coordinator.runSync({
    relayClient,
    relayId: uuidA,
    messages: [],
    onResult: () => {
      throw new Error('saved-link verification should not apply during a transition')
    },
  })

  assert.deepEqual(skipped, { skipped: true, reason: 'transition' })
  assert.equal(syncCalls, 0)

  transition.finish()

  const afterTransition = await coordinator.runSync({
    relayClient,
    relayId: uuidA,
    messages: [],
    onResult: () => {},
  })

  assert.equal(afterTransition.stale, false)
  assert.equal(syncCalls, 1)
})

test('relay sync coordinator ignores older unlinked poll after newer linked transition completes', async () => {
  const coordinator = createRelaySynchronizationCoordinator()
  const olderPoll = createDeferred()
  const applied = []
  const relayClient = {
    sync: async () => olderPoll.promise,
  }

  const pollOperation = coordinator.runSync({
    relayClient,
    relayId: uuidA,
    messages: [],
    poll: true,
    onResult: (result) => applied.push(result.telegramLinked ? 'linked' : 'unlinked'),
  })

  await flushMicrotasks()
  const linkTransition = coordinator.beginTransition('link')
  assert.ok(linkTransition)
  linkTransition.finish()
  applied.push('linked')

  olderPoll.resolve({ telegramReady: true, telegramLinked: false, messages: [] })
  const result = await pollOperation

  assert.equal(result.stale, true)
  assert.deepEqual(applied, ['linked'])
})

test('relay sync coordinator does not launch periodic polls during reset or unlink transitions', async () => {
  const coordinator = createRelaySynchronizationCoordinator()
  let syncCalls = 0
  const relayClient = {
    sync: async () => {
      syncCalls += 1
      return { telegramReady: true, telegramLinked: true, messages: [] }
    },
  }

  for (const transitionName of ['reset', 'unlink']) {
    const transition = coordinator.beginTransition(transitionName)
    assert.ok(transition)

    const poll = await coordinator.runSync({
      relayClient,
      relayId: uuidA,
      messages: [],
      poll: true,
      onResult: () => {
        throw new Error('poll should not apply while a transition is active')
      },
    })

    assert.equal(poll.skipped, true)
    assert.equal(syncCalls, 0)
    transition.finish()
  }
})

test('relay sync coordinator keeps outbound relay POST transactionally busy until it settles', async () => {
  const coordinator = createRelaySynchronizationCoordinator()
  const outbound = createDeferred()
  let syncCalls = 0
  const relayClient = {
    sync: async () => {
      syncCalls += 1
      return outbound.promise
    },
  }

  const operation = coordinator.runSync({
    relayClient,
    relayId: uuidA,
    messages: [createRelayMessage({ id: 'browser-1', role: 'assistant', content: 'Reply', source: 'browser' })],
    transactional: true,
    onResult: () => {},
  })

  await flushMicrotasks()
  assert.equal(syncCalls, 1)
  assert.equal(coordinator.isTransactionBusy(), true)
  assert.equal(coordinator.beginTransition('reset'), null)

  outbound.resolve({ telegramReady: true, telegramLinked: true, messages: [] })
  assert.equal((await operation).stale, false)
  assert.equal(coordinator.isTransactionBusy(), false)

  const resetTransition = coordinator.beginTransition('reset')
  assert.ok(resetTransition)
  resetTransition.finish()
})

test('telegram queued reply outbox retries one stable assistant event only after poll/backoff re-entry', async () => {
  const outbox = createTelegramQueuedReplyOutbox()
  const telegramMessage = createRelayMessage({
    id: 'tg-1',
    role: 'user',
    content: 'Can you help from Telegram?',
    source: 'telegram',
    createdAt: '2026-07-23T10:00:00.000Z',
  })
  let messages = [telegramMessage]
  let openAiGenerations = 0
  let finishCount = 0
  const relayAttempts = []

  const generateReply = () => {
    openAiGenerations += 1
    const assistantMessage = createRelayMessage({
      id: `assistant-${openAiGenerations}`,
      role: 'assistant',
      content: 'Yes, I can help.',
      source: 'browser',
      replyTo: telegramMessage.id,
      createdAt: '2026-07-23T10:01:00.000Z',
    })
    return {
      assistantMessage,
      relayAssistantMessage: assistantMessage,
      proposedUpdates: [{ target: 'bio', replacement: 'Sharper bio.' }],
    }
  }

  const processQueuedReply = async ({ relaySucceeds }) => {
    const next = findNextUnpairedTelegramUserMessage(messages)
    if (!next) return false

    let pendingReply = outbox.get(next.id)
    if (!pendingReply) {
      pendingReply = outbox.remember({ replyTo: next.id, ...generateReply() })
    }

    relayAttempts.push(pendingReply.relayAssistantMessage.id)
    if (!relaySucceeds) return false

    messages = mergeRelayMessages(messages, [pendingReply.assistantMessage])
    finishCount += 1
    outbox.clear(next.id)
    return true
  }

  assert.equal(await processQueuedReply({ relaySucceeds: false }), false)
  assert.equal(openAiGenerations, 1)
  assert.deepEqual(messages.map((message) => message.id), ['tg-1'])
  assert.equal(findNextUnpairedTelegramUserMessage(messages)?.id, 'tg-1')
  assert.equal(outbox.get('tg-1')?.relayAssistantMessage.id, 'assistant-1')

  assert.equal(await processQueuedReply({ relaySucceeds: true }), true)
  assert.equal(openAiGenerations, 1)
  assert.deepEqual(relayAttempts, ['assistant-1', 'assistant-1'])
  assert.deepEqual(messages.map((message) => message.id), ['tg-1', 'assistant-1'])
  assert.equal(findNextUnpairedTelegramUserMessage(messages), null)
  assert.equal(finishCount, 1)
  assert.equal(outbox.get('tg-1'), null)

  assert.equal(await processQueuedReply({ relaySucceeds: true }), false)
  assert.equal(finishCount, 1)
})

test('telegram queued reply outbox finalizes an accepted stable assistant event discovered by later history', () => {
  const outbox = createTelegramQueuedReplyOutbox()
  const telegramMessage = createRelayMessage({
    id: 'tg-accepted',
    role: 'user',
    content: 'Please answer from Telegram.',
    source: 'telegram',
    createdAt: '2026-07-23T10:00:00.000Z',
  })
  const laterTelegramMessage = createRelayMessage({
    id: 'tg-later',
    role: 'user',
    content: 'One more thing.',
    source: 'telegram',
    createdAt: '2026-07-23T10:02:00.000Z',
  })
  const stableAssistantMessage = createRelayMessage({
    id: 'assistant-stable-accepted',
    role: 'assistant',
    content: 'Here is the answer.',
    source: 'browser',
    replyTo: telegramMessage.id,
    createdAt: '2026-07-23T10:01:00.000Z',
  })
  const proposedUpdates = [{ target: 'bio', replacement: 'Accepted proposal.' }]

  const pendingReply = outbox.remember({
    replyTo: telegramMessage.id,
    assistantMessage: stableAssistantMessage,
    relayAssistantMessage: stableAssistantMessage,
    proposedUpdates,
  })

  const retryDecision = reconcileTelegramQueuedReplyOutbox({
    messages: [telegramMessage],
    pendingReplies: outbox.entries(),
  })
  assert.equal(retryDecision.action, 'retry')
  assert.equal(retryDecision.pendingReply.relayAssistantMessage.id, stableAssistantMessage.id)

  let messages = mergeRelayMessages([telegramMessage], [stableAssistantMessage])
  assert.equal(findNextUnpairedTelegramUserMessage(messages), null)

  const finalizeDecision = reconcileTelegramQueuedReplyOutbox({
    messages,
    pendingReplies: outbox.entries(),
  })
  assert.equal(finalizeDecision.action, 'finalize')
  assert.equal(finalizeDecision.replyTo, telegramMessage.id)
  assert.equal(finalizeDecision.pendingReply, pendingReply)
  assert.equal(finalizeDecision.acknowledgedMessage.id, stableAssistantMessage.id)

  let appliedUpdates = []
  let clearCount = 0
  let relayResends = 0
  let openAiGenerations = 0

  if (finalizeDecision.action === 'retry') relayResends += 1
  if (finalizeDecision.action === 'generate') openAiGenerations += 1

  if (outbox.clear(finalizeDecision.replyTo)) {
    clearCount += 1
    messages = mergeRelayMessages(messages, [finalizeDecision.pendingReply.assistantMessage])
    appliedUpdates = [...appliedUpdates, ...finalizeDecision.pendingReply.proposedUpdates]
  }

  const afterFinalizeDecision = reconcileTelegramQueuedReplyOutbox({
    messages,
    pendingReplies: outbox.entries(),
  })

  assert.equal(afterFinalizeDecision.action, 'idle')
  assert.equal(outbox.clear(finalizeDecision.replyTo), false)
  assert.equal(clearCount, 1)
  assert.equal(relayResends, 0)
  assert.equal(openAiGenerations, 0)
  assert.deepEqual(appliedUpdates, proposedUpdates)
  assert.deepEqual(messages.map((message) => message.id), ['tg-accepted', 'assistant-stable-accepted'])

  const nextDecision = reconcileTelegramQueuedReplyOutbox({
    messages: mergeRelayMessages(messages, [laterTelegramMessage]),
    pendingReplies: outbox.entries(),
  })
  assert.equal(nextDecision.action, 'generate')
  assert.equal(nextDecision.telegramMessage.id, laterTelegramMessage.id)
})

test('telegram queued reply outbox requires exact stable assistant id and replyTo before history finalizes', () => {
  const outbox = createTelegramQueuedReplyOutbox()
  const telegramMessage = createRelayMessage({
    id: 'tg-exact',
    role: 'user',
    content: 'Please answer exactly.',
    source: 'telegram',
    createdAt: '2026-07-23T10:00:00.000Z',
  })
  const stableAssistantMessage = createRelayMessage({
    id: 'assistant-exact',
    role: 'assistant',
    content: 'Exact answer.',
    source: 'browser',
    replyTo: telegramMessage.id,
    createdAt: '2026-07-23T10:01:00.000Z',
  })

  outbox.remember({
    replyTo: telegramMessage.id,
    assistantMessage: stableAssistantMessage,
    relayAssistantMessage: stableAssistantMessage,
    proposedUpdates: [{ target: 'bio', replacement: 'Exact proposal.' }],
  })

  const wrongIdSameReplyTo = createRelayMessage({
    ...stableAssistantMessage,
    id: 'assistant-different',
  })
  const sameIdWrongReplyTo = createRelayMessage({
    ...stableAssistantMessage,
    replyTo: 'tg-other',
  })

  assert.equal(reconcileTelegramQueuedReplyOutbox({
    messages: mergeRelayMessages([telegramMessage], [wrongIdSameReplyTo]),
    pendingReplies: outbox.entries(),
  }).action, 'retry')

  assert.equal(reconcileTelegramQueuedReplyOutbox({
    messages: mergeRelayMessages([telegramMessage], [sameIdWrongReplyTo]),
    pendingReplies: outbox.entries(),
  }).action, 'retry')
})

test('telegram queued reply outbox is cleared only after a successful participant boundary', () => {
  const outbox = createTelegramQueuedReplyOutbox()
  const telegramMessage = createRelayMessage({
    id: 'tg-boundary',
    role: 'user',
    content: 'This reply was generated before unlink.',
    source: 'telegram',
    createdAt: '2026-07-23T10:00:00.000Z',
  })
  const stableAssistantMessage = createRelayMessage({
    id: 'assistant-boundary-stable',
    role: 'assistant',
    content: 'Stable reply retained for retry.',
    source: 'browser',
    replyTo: telegramMessage.id,
    createdAt: '2026-07-23T10:01:00.000Z',
  })
  const processingReplyRef = { current: telegramMessage.id }
  const missingKeyMessageRef = { current: 'tg-missing-key' }

  outbox.remember({
    replyTo: telegramMessage.id,
    assistantMessage: stableAssistantMessage,
    relayAssistantMessage: stableAssistantMessage,
    proposedUpdates: [{ target: 'bio', replacement: 'Boundary proposal.' }],
  })

  const afterFailedUnlink = reconcileTelegramQueuedReplyOutbox({
    messages: [telegramMessage],
    pendingReplies: outbox.entries(),
  })
  assert.equal(afterFailedUnlink.action, 'retry')
  assert.equal(afterFailedUnlink.pendingReply.relayAssistantMessage.id, stableAssistantMessage.id)
  assert.deepEqual(outbox.pendingReplyToIds(), [telegramMessage.id])
  assert.equal(processingReplyRef.current, telegramMessage.id)
  assert.equal(missingKeyMessageRef.current, 'tg-missing-key')

  const boundary = clearTelegramQueuedReplyBoundaryState({
    outbox,
    processingReplyRef,
    missingKeyMessageRef,
  })

  assert.deepEqual(boundary, {
    clearedPendingReplyCount: 1,
    clearedProcessingReply: true,
    clearedMissingKeyMessage: true,
  })
  assert.deepEqual(outbox.pendingReplyToIds(), [])
  assert.equal(processingReplyRef.current, '')
  assert.equal(missingKeyMessageRef.current, '')

  const afterReplacementRelink = reconcileTelegramQueuedReplyOutbox({
    messages: [telegramMessage],
    pendingReplies: outbox.entries(),
  })
  assert.notEqual(afterReplacementRelink.action, 'retry')
})

test('pending relay poll status updates do not clobber deferred transactional work', async () => {
  const coordinator = createRelaySynchronizationCoordinator()
  const deferred = createDeferred()
  let status = { type: 'linking', message: 'Open Telegram and tap Start. Waiting for Telegram /start.' }
  const setStatus = (update) => {
    status = typeof update === 'function' ? update(status) : update
  }
  const relayClient = {
    sync: async () => deferred.promise,
  }

  const operation = coordinator.runSync({
    relayClient,
    relayId: uuidA,
    messages: [],
    poll: true,
    onResult: () => {
      guardRelayStatusUpdate(
        setStatus,
        { type: 'success', message: 'Telegram linked. Keep Chat open when you want queued messages processed.' },
        { preserveTransactional: true },
      )
    },
  })

  status = { type: 'loading', message: 'Chat is reading your profile and job context.' }
  deferred.resolve({ telegramReady: true, telegramLinked: true, messages: [] })

  const result = await operation
  assert.equal(result.stale, false)
  assert.deepEqual(status, { type: 'loading', message: 'Chat is reading your profile and job context.' })
})

test('relay status guard preserves every transactional status during pending polls', () => {
  for (const type of ['loading', 'applying', 'regenerating', 'resetting', 'unlinking']) {
    let status = { type, message: `${type} work` }
    guardRelayStatusUpdate(
      (update) => {
        status = typeof update === 'function' ? update(status) : update
      },
      { type: 'linking', message: 'Open Telegram and tap Start. Waiting for Telegram /start.' },
      { preserveTransactional: true },
    )
    assert.deepEqual(status, { type, message: `${type} work` })
  }
})

test('chat relay unlink preserves conversation state and polls only when a fresh link is available', () => {
  const chatSource = read('client/components/app/apply/App_Apply_Tab_Chat.js')
  const unlinkSource = chatSource
    .split('const unlinkTelegramRelay = async () => {')[1]
    ?.split('const updateProposalText =')[0]

  assert.ok(unlinkSource)
  assert.match(unlinkSource, /window\.confirm\([\s\S]*conversation history stays/i)
  assert.match(unlinkSource, /relayClient\.unlink\(\{ relayId \}\)/)
  assert.match(unlinkSource, /const unlinkRelayId = unlinkResult\.relayId \|\| relayId/)
  assert.match(unlinkSource, /setTelegramLinked\(false\)/)
  assert.match(unlinkSource, /if \(unlinkResult\.link && unlinkResult\.telegramReady === true\) \{[\s\S]*setPendingTelegramRelayId\(unlinkRelayId\)[\s\S]*setTelegramLink\(unlinkResult\.link\)[\s\S]*syncRelayHistory\(\{ relayId: unlinkRelayId, waiting: true/)
  assert.match(unlinkSource, /else \{[\s\S]*setPendingTelegramRelayId\(''\)[\s\S]*setTelegramLink\(''\)[\s\S]*setStatus\(\{ type: 'success', message: 'Telegram unlinked\. Browser-only chat is ready\.' \}\)/)
  assert.doesNotMatch(unlinkSource, /clearLocalConversation\(\)/)
  assert.doesNotMatch(unlinkSource, /relayClient\.reset/)
})

test('chat relay reset is awaited before local conversation state is cleared', () => {
  const chatSource = read('client/components/app/apply/App_Apply_Tab_Chat.js')
  const resetSource = chatSource
    .split('const resetConversation = async () => {')[1]
    ?.split('return (')[0]

  assert.ok(resetSource)
  assert.match(resetSource, /await relayClient\.reset\(\{ relayId \}\)/)
  assert.match(resetSource, /clearLocalConversation\(\)/)
  assert.ok(resetSource.indexOf('await relayClient.reset({ relayId })') < resetSource.indexOf('clearLocalConversation()'))
})

test('chat relay UI wiring keeps mode choice quiet and compact', () => {
  const chatSource = read('client/components/app/apply/App_Apply_Tab_Chat.js')
  const styleSource = read('client/style.css')
  const appIndexSource = read('client/components/App_Index.js')
  const dbSource = read('shared/db.js')

  assert.match(chatSource, /aria-label=["']Chat delivery["']/)
  assert.match(chatSource, />\s*Browser-only\s*</)
  assert.match(chatSource, />\s*Telegram\s*</)
  assert.match(chatSource, /getOrCreateChatRelayRecord/)
  assert.match(chatSource, /relayClient\.link\(\{ relayId/)
  assert.match(chatSource, /relayClient\.unlink\(\{ relayId \}\)/)
  assert.match(chatSource, /window\.open\(linkResult\.link,\s*['_"]_blank['_"],\s*['_"]noopener['_"]\)/)
  assert.match(chatSource, /window\.setInterval\(pollRelayHistory/)
  assert.match(chatSource, /syncRelayHistory\(\{ poll: true \}\)/)
  assert.match(chatSource, /reconcileTelegramQueuedReplyOutbox/)
  assert.match(chatSource, /routeForProfile\(payload,\s*['"]\/extension_chat['"]/)
  assert.doesNotMatch(chatSource, /openaikey[\s\S]{0,80}relayClient\.sync/)
  assert.match(styleSource, /\.chatMode\s*\{[\s\S]*display:\s*inline-flex/)
  assert.match(styleSource, /\.chatMode__button\s*\{[\s\S]*font-size:\s*12px/)
  assert.match(appIndexSource, /route\(false,\s*['"]\/userinfo_view\/chatrelay['"]\)/)
  assert.match(appIndexSource, /chatrelay:\s*asArray\(chatrelay\)/)
  assert.match(dbSource, /hasOwnProperty\(['"]chatrelay['"]\)/)
})

test('chat relay UI waits for confirmed Telegram start before enabling linked mode', () => {
  const chatSource = read('client/components/app/apply/App_Apply_Tab_Chat.js')
  const enableSource = chatSource
    .split('const enableTelegramRelay = async () => {')[1]
    ?.split('const updateProposalText =')[0]

  assert.ok(enableSource)
  assert.match(chatSource, /const \[chatMode, setChatMode\] = useState\(CHAT_MODE_BROWSER\)/)
  assert.doesNotMatch(chatSource, /useState\(savedRelayId \? CHAT_MODE_TELEGRAM : CHAT_MODE_BROWSER\)/)
  assert.match(chatSource, /relaySyncCoordinatorRef\.current\.runSync\(\{[\s\S]*relayId: savedRelayId/)
  assert.match(chatSource, /history\.telegramLinked/)
  assert.match(chatSource, /pendingTelegramRelayId/)
  assert.match(enableSource, /Open Telegram and tap Start\. Waiting for Telegram \/start\./)
  assert.match(enableSource, /Telegram setup is not active yet\./)
  assert.match(enableSource, /linkResult\.telegramLinked/)
  assert.doesNotMatch(enableSource, /window\.open\(linkResult\.link,[\s\S]*setStatus\(\{ type: 'success', message: 'Telegram linked/)
})
