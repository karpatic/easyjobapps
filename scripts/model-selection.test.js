import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import '../shared/model_choices.js'
import { callChatGPT } from '../shared/gpt_call.js'

const roots = ['client', 'shared']
const files = roots.flatMap(function walk(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const name = path.join(directory, entry.name)
    return entry.isDirectory() ? walk(name) : entry.name.endsWith('.js') ? [name] : []
  })
})

const model = 'gpt-5.6-terra'
const sources = files.map((file) => [file, readFileSync(file, 'utf8')])
const requestFiles = ['client/components/content.js', 'shared/gpt_call.js']

test('model priority is task-specific and stops on permanent failure', async () => {
  const attempts = []
  const config = { order: ['gpt-a', 'gpt-b', 'gpt-c'], primary: { forms: 'gpt-b' } }
  const user = { applySettings: [{ text: { models: config } }] }
  await globalThis.FreeJobModels.run(user, 'forms', model, id => {
    attempts.push(id)
    return id === 'gpt-b' ? null : false
  })
  assert.deepEqual(attempts, ['gpt-b', 'gpt-a'])
  assert.equal(globalThis.FreeJobModels.defaultModel, model)
  const legacy = sources.filter(([, source]) => source.includes('gpt-4.1-mini')).map(([file]) => file)
  const selected = sources.filter(([, source]) => source.includes(model)).map(([file]) => file)

  assert.deepEqual(legacy, [])
  assert.ok(selected.length > 0, `${model} is not configured in runtime source`)
})

test('GPT-5.6 chat requests use compatible token and reasoning parameters', () => {
  const models = globalThis.FreeJobModels
  assert.equal(models.options(model).reasoning_effort, 'none')
  assert.deepEqual(models.options('gpt-4o'), {})
  const cloud = models.payload(model, 'hello', 120)
  assert.equal(cloud.max_completion_tokens, 120)
  assert.equal(cloud.max_tokens, undefined)
  assert.equal(cloud.reasoning_effort, 'none')
  for (const file of requestFiles) assert.match(readFileSync(file, 'utf8'), /\.payload\(model,/, file)
})

test('custom bases accept HTTPS and retain plain HTTP only on explicit loopback hosts', () => {
  const { localBase } = globalThis.FreeJobModels
  assert.equal(localBase(' https://AI.example.org/tenant/v1/models/ '), 'https://ai.example.org/tenant/v1')
  assert.equal(localBase('https://ai.example.org:8443/v1/chat/completions'), 'https://ai.example.org:8443/v1')
  assert.equal(localBase('https://ai.example.org'), 'https://ai.example.org/v1')
  assert.equal(localBase('http://127.0.0.1:4000'), 'http://127.0.0.1:4000/v1')
  assert.equal(localBase('http://localhost:8081/v1/'), 'http://localhost:8081/v1')
  for (const invalid of [
    'http://ai.example.org', 'http://localhost.example.org', 'http://127.1', 'http://127.0.0.1@other.example',
    'https://key@ai.example.org', 'https://*.example.org', 'https://ai.example.org:99999',
    'https://ai.example.org/?key=abc', 'https://ai.example.org/#token', 'https://ai.example.org/../v1',
    'https://ai.example.org\\@other.example', 'https://ai.example.org//v1', 'file:///v1',
  ]) assert.equal(localBase(invalid), '', invalid)
})

test('Settings requests only the selected HTTPS host and port, inference only checks', async t => {
  const { serverAccess } = globalThis.FreeJobModels
  const calls = []
  globalThis.chrome = { permissions: {
    request: async p => { calls.push(['request', p]); return true },
    contains: async p => { calls.push(['contains', p]); return false },
  } }
  t.after(() => { delete globalThis.chrome })
  assert.equal(await serverAccess('http://localhost:1234', true), true)
  assert.equal(await serverAccess('https://127.0.0.1:443', true), true)
  assert.equal(await serverAccess('http://elsewhere.example.org', true), false)
  assert.equal(await serverAccess('https://ai.example.org/tenant', true), true)
  assert.equal(await serverAccess('https://other.example.org:8443/v1'), false)
  assert.deepEqual(calls, [
    ['request', { origins: ['https://ai.example.org:443/*'] }],
    ['contains', { origins: ['https://other.example.org:8443/*'] }],
  ])
})

test('remote model calls keep keys separate, refuse redirects and stop on permission loss', async t => {
  const base = 'https://ai.example.org/tenant/v1'
  const localAI = { base, key: 'server-only', models: { order: ['custom-chat'] } }
  const profile = { profileId: 'test', openaikey: [{ text: 'hosted-only' }], applySettings: [{ text: { localAI } }] }
  const run = () => callChatGPT('example', undefined, 100, false, false, 'test', false, undefined, 'chat', profile)
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({
    choices: [{ message: { content: 'ok' } }],
  }))
  assert.equal(await run(), false)
  let allowed = true
  globalThis.chrome = { permissions: { contains: async () => allowed } }
  t.after(() => { delete globalThis.chrome })
  assert.equal(await run(), 'ok')
  allowed = false
  assert.equal(await run(), false)
  assert.equal(fetch.mock.callCount(), 1)
  const [url, options] = fetch.mock.calls[0].arguments
  assert.equal(url, base + '/chat/completions')
  assert.equal(options.redirect, 'error')
  assert.equal(options.credentials, 'omit')
  assert.equal(options.headers.Authorization, 'Bearer server-only')
  assert.equal(JSON.parse(options.body).model, 'custom-chat')
  assert.doesNotMatch(options.body, /server-only|hosted-only/)
  assert.doesNotMatch(JSON.stringify(globalThis.FreeJobModels.pageProfile(profile)), /server-only|hosted-only/)
})
