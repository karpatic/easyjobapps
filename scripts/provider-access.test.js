import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { callChatGPT } from '../shared/gpt_call.js'
import { base, page, Control } from './application-fixture.js'

const profile = () => ({
  profileId: 'sample',
  applySettings: [{ text: { localAI: { base, key: 'fixture-only', models: { order: ['writer', 'alternate'] } } } }],
})
const draft = signal => callChatGPT('draft', undefined, 120, false, true, 'sample', profile(), signal, 'docs')

test('retry checks the grant again after the first model is rate-limited', async t => {
  let allowed = true
  let checks = 0
  globalThis.chrome = { permissions: { contains: async () => { checks++; return allowed } } }
  t.after(() => { delete globalThis.chrome })
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    allowed = false
    return Response.json({}, { status: 429 })
  })
  assert.equal(await draft(), false)
  assert.equal(fetch.mock.callCount(), 1)
  assert.equal(checks, 2)
})

test('canceling a draft while Chrome checks permission sends nothing', async t => {
  const controller = new AbortController()
  globalThis.chrome = { permissions: { contains: async () => { controller.abort(); return true } } }
  t.after(() => { delete globalThis.chrome })
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({}))
  assert.equal(await draft(controller.signal), false)
  assert.equal(fetch.mock.callCount(), 0)
})

// Exercise the production worker message handler with an isolated Chrome storage mirror.
function worker({ check, reply, store = { freeJobAppsActiveProfileId: 'sample', userData: profile() } } = {}) {
  const calls = []
  let receive
  const chrome = {
    runtime: {
      getURL: () => 'chrome-extension://fixture/',
      onMessage: { addListener(fn) { receive = fn } }, onInstalled: { addListener() {} },
    },
    contextMenus: { onClicked: { addListener() {} } },
    permissions: { contains: async () => check?.(store) !== false },
    storage: { local: { get(keys, callback) {
      const result = structuredClone(Object.fromEntries(keys.map(key => [key, store[key]])))
      return callback ? callback(result) : Promise.resolve(result)
    } } },
  }
  const source = readFileSync('client/components/service-worker.js', 'utf8').split('// Development reload loop')[0]
  const models = readFileSync('shared/model_choices.js', 'utf8')
  runInNewContext(models + '\n' + source, {
    chrome, importScripts() {}, URL, AbortSignal,
    async fetch(url, options) {
      calls.push({ url, options })
      const content = reply?.(store) ?? 'synthetic answer'
      if (content instanceof Response) return content
      return Response.json({ choices: [{ message: { content } }] })
    },
  })
  const request = {
    toSwAction: 'fetchData', profileId: 'sample', url: base + '/chat/completions',
    options: { method: 'POST', body: JSON.stringify({ model: 'writer' }) },
  }
  return { store, calls, run: (message = request) => new Promise(resolve => receive(message, {}, resolve)) }
}

test('form worker uses the selected server and keeps credentials out of the reply', async () => {
  const { calls, run } = worker()
  const result = await run()
  assert.equal(result.content.choices[0].message.content, 'synthetic answer')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, base + '/chat/completions')
  assert.equal(calls[0].options.redirect, 'error')
  assert.equal(calls[0].options.credentials, 'omit')
  assert.equal(calls[0].options.headers.Authorization, 'Bearer fixture-only')
  assert.doesNotMatch(JSON.stringify(result), /fixture-only/)
})

test('a profile switch takes effect even before the worker mirror catches up', async () => {
  const { store, calls, run } = worker()
  store.freeJobAppsActiveProfileId = 'other'
  assert.ok((await run()).error)
  assert.equal(calls.length, 0)
})

test('a provider edit during permission lookup stops form data leaving the browser', async () => {
  const { calls, run } = worker({ check(store) { store.userData.applySettings[0].text.localAI.base = base + '/other/v1' } })
  assert.ok((await run()).error)
  assert.equal(calls.length, 0)
})

for (const [name, change] of Object.entries({
  profile(store) { store.freeJobAppsActiveProfileId = 'other' },
  provider(store) { store.userData.applySettings[0].text.localAI = null },
  key(store) { store.userData.applySettings[0].text.localAI.key = 'replacement' },
  models(store) { store.userData.applySettings[0].text.localAI.models.order = ['other'] },
})) {
  test('form worker drops a late response after changing ' + name, async () => {
    const { calls, run } = worker({ reply: change })
    const result = await run()
    assert.equal(calls.length, 1)
    assert.ok(result.error)
    assert.equal(result.content, undefined)
    assert.equal(result.networkError, undefined)
  })
}

test('form pipeline applies a current answer and leaves an obsolete answer for review', async () => {
  for (const edit of [false, true]) {
    const name = new Control('First name')
    const { apply, context, storage } = page([name])
    const { run, calls } = worker({
      store: storage,
      reply(store) {
        if (edit) store.userData.applySettings[0].text = JSON.stringify({ localAI: null })
        return JSON.stringify({ answers: [{ id: 'field_1', value: 'Jana' }] })
      },
    })
    context.chrome.runtime.sendMessage = async message => message.toSwAction === 'fetchData' ? run(message) : undefined
    const result = await apply()
    assert.equal(calls.length, 1)
    assert.equal(result.filled, edit ? 0 : 1)
    assert.equal(name.value, edit ? '' : 'Jana')
    if (edit) {
      assert.equal(result.stage, 'review')
      assert.match(result.message, /settings changed/)
    }
  }
})

test('network failure after a key change must not trigger another attempt', async () => {
  const { run, calls } = worker({ reply(store) {
    store.userData.applySettings[0].text.localAI.key = 'replacement'
    throw new Error('Connection lost')
  } })
  const result = await run()
  assert.equal(calls.length, 1)
  assert.ok(result.error)
  assert.equal(result.networkError, undefined)
})

const rejected = status => Response.json({ error: { message: 'private-details' } }, { status })
const malformed = status => new Response('private-details', { status, headers: { 'Content-Type': 'application/json' } })

for (const [name, reply, warning, attempts] of [
  ['bad key', () => rejected(401), /API key/, 1],
  ['forbidden with malformed body', () => malformed(403), /model access/, 1],
  ['rate limit', () => rejected(429), /request limit/, 2],
  ['server failure', () => rejected(500), /unavailable/, 2],
  ['lost connection', () => { throw new Error('private-details') }, /connection/, 2],
  ['timeout', () => { throw new DOMException('private-details', 'TimeoutError') }, /timed out/, 2],
  ['invalid HTTP body', () => malformed(200), /read the AI answer/, 1],
  ['invalid model output', () => 'private-details', /read the AI answer/, 1],
  ['missing answers', () => '{"private-details":true}', /read the AI answer/, 1],
  ['refusal', () => Response.json({ choices: [{ message: { refusal: 'private-details' } }] }), /declined/, 1],
]) {
  test('Apply explains ' + name + ' without disclosing the provider response', async () => {
    const field = new Control('First name')
    const { apply, context, storage, review } = page([field])
    const { calls, run } = worker({ store: storage, reply })
    context.chrome.runtime.sendMessage = message => run(message)
    const result = await apply()
    assert.equal(calls.length, attempts)
    assert.equal(field.value, '')
    assert.equal(result.stage, 'review')
    assert.match(result.message, warning)
    assert.equal(result.review.status, result.message)
    assert.doesNotMatch(JSON.stringify(result), /private-details|fixture-custom-key|models\.example/)
    assert.ok((await review(result.review, { fieldId: 'review_1', value: 'Jana' })).ok)
    assert.equal(field.value, 'Jana')
  })
}

test('missing server access explains how to grant it and still attaches an existing PDF', async () => {
  const file = new Control('Resume/CV', '', 'file')
  const { apply, context, storage } = page([new Control('First name'), file])
  storage.postData.resume64 = 'data:application/pdf;base64,' + btoa('sample')
  const { calls, run } = worker({ store: storage, check: () => false })
  context.chrome.runtime.sendMessage = message => run(message)
  const result = await apply()
  assert.equal(calls.length, 0)
  assert.match(result.message, /Filled 1 of 2.*List models.*Chrome/)
  assert.equal(await file.files[0].text(), 'sample')
})

test('only the final model result appears, including a valid response with no answers', async () => {
  for (const [final, expected, name] of [
    [rejected(401), /API key/, ''],
    ['{"answers":[]}', /Review the rest below/, ''],
    ['{"answers":[{"id":"field_1","value":"Jana"}]}', /Filled 1 of 2.*Review the rest below/, 'Jana'],
  ]) {
    const field = new Control('First name')
    const { apply, context, storage } = page([field, new Control('Veteran status')])
    const { calls, run } = worker({ store: storage, reply: () => calls.length === 1 ? rejected(429) : final })
    context.chrome.runtime.sendMessage = async message => message.toSwAction === 'fetchData' ? run(message) : undefined
    const result = await apply()
    assert.equal(calls.length, 2)
    assert.doesNotMatch(result.message, /request limit/)
    assert.match(result.message, expected)
    assert.equal(field.value, name)
  }
})
