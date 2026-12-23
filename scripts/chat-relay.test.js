import assert from 'node:assert/strict'
import test from 'node:test'
import { createRelayMessage, mergeRelayMessages } from '../client/components/app/apply/chat_relay.js'
import { botRequest, BotError } from '../client/telegram_api.js'
import { createTelegramRuntime } from '../client/telegram_runtime.js'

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

const wait = () => new Promise(resolve => setImmediate(resolve))
const token = '123456:' + 'A'.repeat(35)
const workspaceBotId = 8877128331
const workspaceToken = workspaceBotId + ':' + 'X'.repeat(35)

function message(update_id, text, id = 77, type = 'private') {
  return { update_id, message: { text, from: { id, is_bot: false }, chat: { id, type } } }
}

function fixture() {
  const persisted = new Map()
  const views = new Map()
  const polls = new Map()
  const sent = []
  const generated = []
  const settings = { time: Date.now(), profiles: ['a', 'b'], webhook: '' }
  const records = {
    list: async () => structuredClone([...persisted.values()]),
    put: async state => persisted.set(state.profileId, structuredClone(state)),
    remove: async id => persisted.delete(id),
  }
  const options = {
    records,
    now: () => settings.time,
    profileIds: async () => settings.profiles,
    publish: async (id, view) => views.set(id, structuredClone(view)),
    watchdog: async enabled => { settings.alarm = enabled },
    reply: async args => {
      generated.push(args)
      return { reply: 'Answer ' + args.message, proposedUpdates: [{ target: 'bio', replacement: 'Updated bio' }] }
    },
    request: async (key, method, body, signal) => {
      if (method === 'getMe') return { is_bot: true, username: 'TestBot', id: Number(key.split(':')[0]) }
      if (method === 'getWebhookInfo') return { url: settings.webhook }
      if (method === 'sendMessage') {
        if (settings.deliveryError) throw settings.deliveryError
        sent.push(body)
        return true
      }
      assert.equal(method, 'getUpdates')
      assert.equal(body.timeout, 20)
      assert.deepEqual(body.allowed_updates, ['message'])
      return new Promise((resolve, reject) => {
        polls.set(key, { ...body, resolve, signal })
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
    },
  }
  const runtime = createTelegramRuntime(options)
  async function connect(id = 'a', key = token) {
    await runtime.command(id, 'connect', { token: key })
    await wait()
    return '/start ' + new URL(views.get(id).link).searchParams.get('start')
  }
  async function feed(updates, key = token) {
    polls.get(key).resolve(updates)
    await wait()
  }
  return { runtime, connect, feed, persisted, settings, views, polls, generated, sent, options }
}

test('pairing is single-use, private and profile-bound, ignoring old or foreign updates', async () => {
  const f = fixture()
  const start = await f.connect()
  assert.equal(f.settings.alarm, true)
  assert.ok(!JSON.stringify(f.views.get('a')).includes(token))
  await f.feed([message(1, 'prior'), message(2, '/start invalid'), message(3, start, 88, 'group')])
  assert.equal(f.views.get('a').phase, 'pairing')
  await f.feed([message(4, start), message(5, start, 88), message(6, 'bad', 88), message(7, 'Question')])
  await f.feed([message(7, 'Question'), message(8, 'bad', 77, 'group')])
  const view = f.views.get('a')
  assert.equal(view.phase, 'connected')
  assert.equal(view.link, '')
  assert.equal(view.pendingUpdates.length, 1)
  assert.equal(view.messages.length, 2)
  assert.deepEqual(f.generated.map(x => [x.profileId, x.message]), [['a', 'Question']])
  assert.deepEqual(f.sent.map(m => m.chat_id), [77, 77])
  assert.ok(!JSON.stringify(view).includes('bad'))
  assert.equal(f.polls.get(token).offset, 9)
  await f.runtime.command('a', 'dismiss', { id: view.pendingUpdates[0].id })
  assert.equal(f.views.get('a').pendingUpdates.length, 0)
  await f.runtime.command('a', 'reset')
  assert.equal(f.polls.get(token).offset, 9)
  assert.equal(f.views.get('a').messages.length, 0)
})

test('after a quiet week the bot accepts a lower randomized Telegram update ID', async () => {
  const f = fixture()
  const start = await f.connect()
  await f.feed([message(9000, start)])
  await f.runtime.command('a', 'pause')
  f.settings.time += 8 * 86400000
  await f.runtime.command('a', 'resume')
  await wait()
  assert.equal(f.polls.get(token).offset, 0)
  await f.feed([message(100, 'New question')])
  assert.equal(f.polls.get(token).offset, 101)
  assert.equal(f.sent.at(-1).text, 'Answer New question')
})

test('failed generation preserves the question for manual retry without exposing provider errors', async () => {
  const f = fixture()
  const generate = f.options.reply
  let attempts = 0
  const runtime = createTelegramRuntime({
    ...f.options,
    reply: async args => {
      if (!attempts++) throw new Error('secret provider error')
      return generate(args)
    },
  })
  await runtime.command('a', 'connect', { token })
  const start = '/start ' + new URL(f.views.get('a').link).searchParams.get('start')
  await f.feed([message(1, start), message(2, 'Retry me')])
  assert.equal(f.views.get('a').phase, 'error')
  assert.equal(f.views.get('a').hasQueuedWork, true)
  assert.doesNotMatch(JSON.stringify(f.views.get('a')), /secret provider error/)
  await runtime.reconcile()
  assert.equal(attempts, 1)
  await runtime.command('a', 'resume')
  await wait()
  assert.equal(f.views.get('a').phase, 'connected')
  assert.equal(f.views.get('a').hasQueuedWork, false)
  assert.equal(f.sent.at(-1).text, 'Answer Retry me')
  assert.equal(f.polls.get(token).offset, 3)
})

test('a bot cannot serve two profiles or displace an existing webhook', async () => {
  const f = fixture()
  f.settings.webhook = 'https://test.invalid/'
  await assert.rejects(f.connect(), /webhook/)
  assert.equal(f.persisted.size, 0)
  f.settings.webhook = ''
  const start = await f.connect()
  await assert.rejects(f.connect('b'), /another profile/)
  const second = token.replace('123456', '123457')
  const linkB = await f.connect('b', second)
  await f.feed([message(1, start), message(2, 'A')])
  await f.feed([message(1, linkB, 95), message(2, 'B', 95)], second)
  assert.deepEqual(f.generated.map(x => [x.profileId, x.message]), [['a', 'A'], ['b', 'B']])
  assert.equal(f.views.get('b').messages[0].content, 'B')
  f.settings.profiles = ['a']
  await f.runtime.reconcile()
  assert.ok(f.polls.get(second).signal.aborted)
  assert.equal(f.persisted.has('b'), false)
  assert.equal(f.views.get('b').phase, 'off')
  assert.equal(f.settings.alarm, true)
})

test('the hosted bot cannot pair by token, public ID or username', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw Error('Unexpected network request') })
  await assert.rejects(botRequest(workspaceToken, 'getUpdates'), /Mini App/)
  await assert.rejects(botRequest(workspaceToken, 'sendMessage'), /Mini App/)
  assert.equal(fetch.mock.callCount(), 0)
  const f = fixture()
  const calls = []
  let bot = { id: workspaceBotId, username: 'RenamedBot' }
  const runtime = createTelegramRuntime({
    ...f.options,
    request: async (_, method) => {
      calls.push(method)
      return { is_bot: true, ...bot }
    },
  })
  const connect = key => runtime.command('a', 'connect', { token: key })
  await assert.rejects(connect(workspaceToken), /Mini App/)
  assert.deepEqual(calls, [])
  await assert.rejects(connect(token), /Mini App/)
  bot = { id: 123456, username: 'EaSyJoBaPpSbOt' }
  await assert.rejects(connect(token), /Mini App/)
  assert.deepEqual(calls, ['getMe', 'getMe'])
  assert.equal(f.persisted.size, 0)
  assert.equal(f.views.size, 0)
  assert.equal(f.settings.alarm, false)
})

test('saved hosted bot stays dormant through recovery and resume while personal bots still run', async () => {
  for (const legacy of [
    { phase: 'pairing', botId: workspaceBotId, nonce: 'n', expires: Date.now() + 60000, queue: [] },
    { phase: 'connected', token: workspaceToken, queue: [{ id: '1', parts: ['Old reply'] }] },
    { phase: 'connected', username: 'EasyJobAppsBot', queue: [{ id: '2', text: 'open' }] },
    { phase: 'paused', botId: String(workspaceBotId), queue: [] },
  ]) {
    const f = fixture()
    const saved = {
      profileId: 'a', token: token.replace('123456', '123457'), botId: 123457, username: 'LegacyBot',
      messages: [{ content: 'Prior chat' }], pendingUpdates: [{ id: 'review' }], offset: 19, ...legacy,
    }
    f.persisted.set('a', structuredClone(saved))
    for (const runtime of [f.runtime, createTelegramRuntime(f.options)]) {
      await runtime.reconcile()
      await runtime.command('a', 'status')
      await assert.rejects(runtime.command('a', 'resume'), /Mini App/)
      await runtime.reconcile()
      await wait()
      const view = f.views.get('a')
      assert.equal(view.reserved, true)
      assert.equal(view.phase, 'error')
      assert.equal(view.link, '')
      assert.equal(view.busy, false)
      assert.match(view.error, /Mini App/)
      assert.equal(JSON.stringify(view).includes(saved.token), false)
      assert.deepEqual(view.messages, saved.messages)
      assert.deepEqual(view.pendingUpdates, saved.pendingUpdates)
      assert.deepEqual(f.persisted.get('a'), saved)
      assert.equal(f.settings.alarm, false)
      assert.equal(f.polls.size + f.sent.length + f.generated.length, 0)
    }
    const start = await f.connect('b')
    await f.feed([message(1, start), message(2, 'Question')])
    assert.deepEqual(f.generated.map(g => g.profileId), ['b'])
    assert.equal(f.sent.at(-1).text, 'Answer Question')
    assert.equal(f.settings.alarm, true)
    await f.runtime.command('b', 'pause')
    assert.equal(f.settings.alarm, false)
    assert.deepEqual(f.persisted.get('a'), saved)
  }
})

test('expired pairing links fail closed and retry generates a fresh link', async () => {
  const f = fixture()
  const start = await f.connect()
  f.settings.time += 601000
  await f.feed([message(1, start)])
  assert.equal(f.views.get('a').phase, 'error')
  assert.equal(f.settings.alarm, false)
  await f.runtime.command('a', 'resume')
  const fresh = '/start ' + new URL(f.views.get('a').link).searchParams.get('start')
  assert.notEqual(start, fresh)
  await f.feed([message(2, start), message(3, fresh)])
  assert.equal(f.views.get('a').phase, 'connected')
})

test('suspended worker retries the stored outbound reply without another AI call', async () => {
  const f = fixture()
  const start = await f.connect()
  await f.feed([message(1, start)])
  f.settings.deliveryError = new BotError('Rate limited.', 40)
  await f.feed([message(2, 'First'), message(3, 'Second')])
  assert.equal(f.persisted.get('a').offset, 4)
  assert.deepEqual(f.persisted.get('a').queue[0].parts, ['Answer First'])
  const restarted = createTelegramRuntime(f.options)
  f.settings.deliveryError = null
  await restarted.reconcile()
  await wait()
  assert.equal(f.sent.length, 1)
  f.settings.time += 41000
  await restarted.reconcile()
  await wait()
  assert.deepEqual(f.sent.slice(1).map(m => m.text), ['Answer First', 'Answer Second'])
  assert.equal(f.generated.length, 2)
  assert.equal(f.generated[1].messages.at(-1).content, 'Answer First')
  assert.equal(f.polls.get(token).offset, 4)
  assert.equal(f.views.get('a').pendingUpdates.length, 2)
})

test('pause cancels active generation and disconnect permanently removes credentials and queue', async () => {
  const f = fixture()
  let finish, observed
  f.options.reply = async ({ signal }) => new Promise(resolve => { observed = signal; finish = resolve })
  const runtime = createTelegramRuntime(f.options)
  await runtime.command('a', 'connect', { token })
  const start = '/start ' + new URL(f.views.get('a').link).searchParams.get('start')
  await f.feed([message(1, start), message(2, 'Important')])
  assert.equal(f.persisted.get('a').queue[0].text, 'Important')
  await runtime.command('a', 'pause')
  assert.ok(observed.aborted)
  finish({ reply: 'Stale', proposedUpdates: [] })
  await wait()
  assert.equal(f.views.get('a').phase, 'paused')
  assert.equal(f.sent.length, 1)
  await runtime.command('a', 'resume')
  await wait()
  await runtime.command('a', 'disconnect')
  finish({ reply: 'Stale again', proposedUpdates: [] })
  await wait()
  assert.equal(f.persisted.size, 0)
  assert.equal(f.sent.length, 1)
  assert.equal(f.settings.alarm, false)
})

test('bot transport is restricted to Telegram and redacts provider and network errors', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.telegram.org/bot' + token + '/getMe')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'error')
    throw new Error('Network failure ' + token)
  })
  await assert.rejects(botRequest('invalid/token', 'getMe'), /valid token/)
  await assert.rejects(botRequest(token, 'deleteWebhook'), /Unsupported/)
  assert.equal(fetch.mock.callCount(), 0)
  await assert.rejects(botRequest(token, 'getMe'), e => e.retrySeconds === 5 && !e.message.includes(token))
  fetch.mock.mockImplementation(async () => Response.json({ ok: false, description: token }, { status: 401 }))
  await assert.rejects(botRequest(token, 'getMe'), e => e.message.includes('rejected') && !e.message.includes(token))
})
