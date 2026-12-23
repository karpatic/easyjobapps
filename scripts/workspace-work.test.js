import assert from 'node:assert/strict'
import test from 'node:test'

import { makeChange, mergeChanges, materialize } from '../workspace/merge.js'
import { handleWork, renderWork } from '../workspace/work.js'

const job = {
  title: 'Designer',
  company: 'Test Co',
  url: 'https://jobs.example.org/1?gh_jid=7',
  notes: 'Private notes',
}
const local = {
  provider: 'local',
  endpoint: 'http://localhost:8081/v1',
  model: 'test/local',
  key: 'fake-local-key',
}
const custom = {
  provider: 'custom',
  endpoint: 'https://model.example.org/v1',
  model: 'model/test',
  key: 'example-only-key',
}

function browser(role = 'owner') {
  const p = { id: 'profile-1', role, log: [], preferences: { other: 'unrelated' } }
  const device = crypto.randomUUID()
  const ctx = {
    p,
    get snapshot() {
      return materialize(p.log)
    },
    notice: () => {},
    confirm: () => true,
    save: async (preferences) => {
      p.preferences = preferences
    },
    edit(collection, key, value) {
      const op = makeChange(p.log, {
        profile: p.id,
        actor: device,
        device,
        collection,
        key,
        value,
        kind: value === undefined ? 'remove' : 'set',
      })
      p.log = mergeChanges(p.log, [op])
    },
    view() {
      return renderWork(p, ctx.snapshot)
    },
    run(action, data = {}) {
      return handleWork('work-' + action, data, ctx)
    },
  }
  return ctx
}

function mock(t, prop, value) {
  const old = Object.getOwnPropertyDescriptor(globalThis, prop)
  Object.defineProperty(globalThis, prop, { configurable: true, value })
  t.after(() => {
    if (old) Object.defineProperty(globalThis, prop, old)
    else delete globalThis[prop]
  })
}

function sync(a, b) {
  a.p.log = b.p.log = mergeChanges(a.p.log, b.p.log)
}

test('a direct review request waits for sync and an explicit, local decision to open', async (t) => {
  const opened = []
  mock(t, 'open', (...args) => opened.push(args))
  const a = browser(),
    b = browser('manager')
  a.edit('applications', 'job', job)
  await a.run('register', { label: 'Phone' })
  await b.run('register', { label: 'Laptop' })
  sync(a, b)
  assert.match(a.view(), /Laptop/)
  const request = { job: 'job', target: b.p.preferences.work.device }
  a.confirm = () => false
  await a.run('send', request)
  assert.equal(Object.keys(a.snapshot.settings).length, 2)
  a.confirm = () => true
  await a.run('send', request)
  await assert.rejects(a.run('send', request), /pending request/)
  assert.doesNotMatch(b.view(), /Review link/)
  sync(a, b)
  assert.match(b.view(), /Review link/)
  const key = Object.keys(a.snapshot.settings).find((k) => k.startsWith('work:request:'))
  await assert.rejects(a.run('review', { key }), /no longer available/)
  b.confirm = () => false
  await b.run('review', { key })
  assert.deepEqual(opened, [])
  b.confirm = (msg) => msg.includes(job.url)
  await b.run('review', { key })
  assert.deepEqual(opened, [[job.url, '_blank', 'noopener,noreferrer']])
  await assert.rejects(b.run('review', { key }), /no longer available/)
  sync(a, b)
  assert.match(a.view(), /reviewed/)
  assert.equal(a.snapshot.submissions && Object.keys(a.snapshot.submissions).length, 0)
})

test('withdrawals, changed URLs, disconnected devices and read-only profiles stop review', async (t) => {
  mock(t, 'open', () => assert.fail('No job page should open'))
  const a = browser(),
    b = browser('manager')
  a.edit('applications', 'job', job)
  await a.run('register', { label: 'Phone' })
  await b.run('register', { label: 'Laptop' })
  sync(a, b)
  const request = { job: 'job', target: b.p.preferences.work.device }
  await a.run('send', request)
  const key = Object.keys(a.snapshot.settings).find((k) => k.startsWith('work:request:'))
  await a.run('cancel', { key })
  sync(a, b)
  await assert.rejects(b.run('review', { key }), /no longer available/)
  await a.run('send', request)
  const next = Object.keys(a.snapshot.settings).find((k) => k.startsWith('work:request:') && k !== key)
  sync(a, b)
  b.edit('applications', 'job', { url: 'https://jobs.example.org/changed' })
  await assert.rejects(b.run('review', { key: next }), /changed/)
  await b.run('dismiss', { key: next })
  await b.run('disconnect')
  sync(a, b)
  await assert.rejects(a.run('send', request), /Connect both/)
  const viewer = browser('viewer')
  await assert.rejects(viewer.run('provider', local), /owners and managers/)
  assert.doesNotMatch(viewer.view(), /data-action="work-/)
})

test('untrusted labels, malformed requests and non-public links never execute', async (t) => {
  mock(t, 'open', () => assert.fail('Should not open'))
  const a = browser()
  await a.run('register', { label: '"><img src=x>' })
  a.edit('settings', 'work:request:' + crypto.randomUUID(), '{')
  for (const url of [
    'javascript:alert(1)',
    'https://a:b@example.org',
    'http://jobs.example.org',
    'https://127.0.0.1',
    'https://localhost',
    'https://example.org?token=abc',
    'https://example.org/#key',
    'https://jobs.example.org/%3Fsecret',
  ]) {
    a.edit('applications', 'job', { title: '</option><script>', url })
    await assert.rejects(a.run('send', { job: 'job', target: 'local' }), /public HTTPS/)
    assert.doesNotMatch(a.view(), /<script>|<img/)
  }
})

test('provider settings are local, URL changes forget secrets and disabling clears settings', async (t) => {
  mock(t, 'fetch', () => assert.fail('Saving a provider must not use the network'))
  const a = browser()
  const options = a.view().match(/<select name="provider">(.*?)<\/select>/)[1]
  assert.deepEqual([...options.matchAll(/value="([^"]+)"/g)].map((m) => m[1]), ['none', 'local', 'custom'])
  await a.run('provider', local)
  assert.equal(a.p.preferences.other, 'unrelated')
  await a.run('provider', { ...local, key: '', model: 'different' })
  assert.equal(a.p.preferences.work.ai.key, local.key)
  await a.run('provider', { ...custom, key: '' })
  assert.equal(a.p.preferences.work.ai.key, '')
  await a.run('provider', custom)
  await a.run('provider', { ...custom, key: '', endpoint: 'https://model.example.org/new' })
  assert.equal(a.p.preferences.work.ai.key, '')
  await a.run('provider', custom)
  assert.deepEqual(a.p.preferences.work.ai, custom)
  assert.doesNotMatch(a.view(), /example-only-key/)
  await a.run('provider', { provider: 'none' })
  assert.deepEqual(a.p.preferences.work.ai, { provider: 'none' })
  assert.equal(a.p.log.length, 0)
  for (const bad of [
    { ...custom, provider: 'retired' },
    { ...local, endpoint: 'https://foo.example.org/' },
    { ...local, endpoint: 'http://127.1/' },
    { ...custom, endpoint: 'https://localhost:12345' },
    { ...custom, endpoint: 'http://remote.example.org' },
    { ...custom, endpoint: 'https://secret@foo.example.org' },
    { ...custom, endpoint: 'https://foo.example.org/?key=foo' },
    { ...custom, endpoint: 'https://foo.example.org/#secret' },
  ])
    await assert.rejects(a.run('provider', bad))
})

test('a saved preset keeps its explicit endpoint and key as a custom server on this device', async (t) => {
  const calls = []
  mock(t, 'fetch', async (url, options) => {
    calls.push({ url, options })
    return Response.json({ choices: [{ message: { content: 'Test draft' } }] })
  })
  const a = browser()
  a.edit('applications', 'job', job)
  const ai = { ...custom, provider: 'retired' }
  a.p.preferences.work = { device: crypto.randomUUID(), ai }
  const view = a.view()
  assert.match(view, /value="custom" selected/)
  assert.ok(view.includes(`value="${custom.endpoint}"`) && view.includes(`value="${custom.model}"`))
  assert.doesNotMatch(view, /retired|example-only-key/)
  assert.equal(calls.length, 0)
  a.confirm = (msg) => msg.includes(custom.endpoint) && msg.includes(custom.model)
  await a.run('draft', { job: 'job', prompt: 'Prepare a sample.' })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, custom.endpoint + '/chat/completions')
  assert.equal(calls[0].options.headers.Authorization, 'Bearer ' + custom.key)
  assert.equal(JSON.parse(calls[0].options.body).model, custom.model)
  await a.run('provider', { ...custom, key: '' })
  assert.deepEqual(a.p.preferences.work.ai, custom)
  a.p.preferences.work.ai = ai
  await a.run('provider', { ...custom, endpoint: 'https://other.example.org/v1', key: '' })
  assert.equal(a.p.preferences.work.ai.key, '')
  assert.doesNotMatch(JSON.stringify(a.p.log), /example-only-key|model\.example\.org/)
})

test('unconfigured and unsafe old presets stay disabled', async (t) => {
  mock(t, 'fetch', () => assert.fail('An invalid preset must not make a request'))
  const a = browser()
  a.edit('applications', 'job', job)
  for (const settings of [{}, { ...custom, endpoint: 'http://model.example.org/v1' }, { ...custom, model: '' }]) {
    a.p.preferences.work = { device: crypto.randomUUID(), ai: { ...settings, provider: 'retired' } }
    assert.match(a.view(), /value="none" selected/)
    await assert.rejects(a.run('draft', { job: 'job', prompt: 'test' }), /save a provider/)
  }
})

test('model requests need explicit approval, send only listed fields and keep drafts local until reviewed', async (t) => {
  const calls = []
  mock(t, 'fetch', async (url, options) => {
    calls.push({ url, options })
    return Response.json({ choices: [{ message: { content: '</textarea><script>Example</script>' } }] })
  })
  const a = browser()
  a.edit('fields', 'Name', 'Private Person')
  a.edit('applications', 'job', job)
  const count = a.p.log.length
  await a.run('provider', local)
  const data = { job: 'job', prompt: 'No invented details please.' }
  a.confirm = () => false
  await a.run('draft', data)
  assert.equal(calls.length, 0)
  a.confirm = (msg) => msg.includes(data.prompt) && msg.includes(local.endpoint)
  await a.run('draft', data)
  assert.equal(calls.length, 1)
  const { url, options } = calls[0]
  assert.equal(url, local.endpoint + '/chat/completions')
  assert.equal(options.redirect, 'error')
  assert.equal(options.credentials, 'omit')
  assert.equal(options.headers.Authorization, 'Bearer ' + local.key)
  assert.doesNotMatch(options.body, /Private|gh_jid|fake-local-key/)
  assert.deepEqual(JSON.parse(JSON.parse(options.body).messages[1].content), {
    title: job.title,
    company: job.company,
    instructions: data.prompt,
  })
  const rendered = a.view()
  assert.match(rendered, /&lt;script&gt;Example/)
  assert.doesNotMatch(rendered, /<script>|fake-local-key/)
  assert.equal(a.p.log.length, count)
  const id = rendered.match(/name="id" value="([^"]+)"/)[1]
  const review = { id, text: 'My edited draft.' }
  await a.run('append', review)
  assert.equal(a.p.log.length, count)
  a.confirm = () => true
  await a.run('append', review)
  assert.equal(a.snapshot.applications.job.notes, job.notes + '\n\n' + review.text)
  assert.doesNotMatch(a.view(), /Draft for Designer/)
  await assert.rejects(a.run('append', review), /no longer available/)
})

test('Chrome permission is requested on setup, rechecked at use and never bypassed', async (t) => {
  let permitted = false
  const requests = []
  mock(t, 'location', { protocol: 'chrome-extension:' })
  mock(t, 'chrome', {
    permissions: {
      contains: async () => permitted,
      request: async (grant) => {
        requests.push(grant)
        return (permitted = true)
      },
    },
  })
  mock(t, 'fetch', () => assert.fail('Revoked Chrome permission should block inference'))
  const a = browser()
  a.edit('applications', 'job', job)
  a.confirm = () => false
  await assert.rejects(a.run('provider', custom), /Site access/)
  assert.deepEqual(requests, [])
  a.confirm = () => true
  await a.run('provider', custom)
  assert.deepEqual(requests, [{ origins: ['https://model.example.org:443/*'] }])
  permitted = false
  await assert.rejects(a.run('draft', { job: 'job', prompt: 'test' }), /Site access/)
  assert.equal(requests.length, 1)
})

test('a paired manager can exchange only work settings and never forwards model credentials', async () => {
  const { localProfile, edit } = await import('../workspace/sync.js')
  const { pair, readTicket, receive, outgoing } = await import('../workspace/peer.js')
  const owner = localProfile('Example')
  const { link, ticket } = pair(owner, 'Reviewer', 'manager')
  owner.links.push(link)
  const peer = readTicket(ticket)
  function context(p, device) {
    return {
      p,
      get snapshot() {
        return materialize(p.log)
      },
      edit: (...args) => edit({ device }, p, ...args),
      save: (preferences) => {
        p.preferences = preferences
      },
      notice() {},
      confirm: () => true,
    }
  }
  const desk = context(owner, 'desk'),
    phone = context(peer, 'phone')
  desk.edit('applications', 'job', job)
  await handleWork('work-register', { label: 'Desk' }, desk)
  await handleWork('work-register', { label: 'Phone' }, phone)
  await handleWork('work-provider', custom, phone)
  receive(peer, peer.links[0], outgoing(owner, link))
  await handleWork('work-send', { target: owner.preferences.work.device, job: 'job' }, phone)
  assert.throws(() => phone.edit('settings', 'other', 'restricted'), /permission/)
  const changes = outgoing(peer, peer.links[0])
  assert.equal(changes.length, 2)
  assert.doesNotMatch(JSON.stringify(changes), /example-only-key|model\.example\.org/)
  receive(owner, link, changes)
  assert.match(renderWork(owner, desk.snapshot), /Review link/)
  assert.throws(() => receive(owner, link, [{ ...changes[0], key: 'other' }]), /permissions/)
})
