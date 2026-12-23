import test from 'node:test'
import assert from 'node:assert/strict'
import { createPractice, months, takeLaunch } from '../miniapp/practice-client.js'

const ticket = 'a-_'.repeat(14) + 'x'
const initData = 'query_id=fictional&auth_date=123&hash=test'
const idle = { phase: 'idle' }
const ready = { phase: 'ready', run: 'fixture', revision: 0, image: 'iVBORw0KGgo=' }
const review = { ...ready, phase: 'review', revision: 1 }
const session = state => ({ token: 'mock', state })

// Never open a socket. Narrow each request to its literal bridge contract.
function bridge(t, ...results) {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    const first = calls.length === 0
    assert.equal(path, first ? '/bridge/session' : '/bridge/run')
    assert.equal(options.method, 'POST')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.cache, 'no-store')
    assert.equal(options.redirect, 'error')
    assert.equal(options.mode, 'same-origin')
    assert.equal(options.referrerPolicy, 'no-referrer')
    assert.equal(options.headers.Authorization, first ? undefined : 'Bearer mock')
    assert.equal(options.headers['Content-Type'], 'application/json')
    calls.push(JSON.parse(options.body))
    const result = results.shift()
    if (result instanceof Error) throw result
    if (typeof result === 'number') return { ok: false, status: result }
    return { ok: true, json: () => result }
  })
  return calls
}

test('launch consumes only a test fragment or raw Telegram initData', () => {
  const location = { hash: '#practice=' + ticket, pathname: '/practice.html', search: '?test=1' }
  const urls = []
  const history = { replaceState: (_, __, url) => urls.push(url) }
  const Telegram = { WebApp: { initDataUnsafe: { user: { id: 123 } } } }
  assert.deepEqual(takeLaunch({ location, history }), { ticket })
  assert.equal(takeLaunch({ location, history, Telegram }), null)
  location.hash += '&other=field'
  assert.equal(takeLaunch({ location, history }), null)
  location.hash = '#tgWebAppData=example'
  assert.equal(takeLaunch({ location, history, Telegram }), null)
  Telegram.WebApp.initData = initData
  assert.deepEqual(takeLaunch({ location, history, Telegram }), { initData })
  assert.deepEqual(urls, Array(3).fill('/practice.html?test=1'))
})

test('practice sends only the chosen actions and server-issued revisions, never profile fields', async t => {
  const state = { ...review, month: months[3], revision: 2 }
  const consent = { ...state, agreed: true, revision: 3 }
  const calls = bridge(t, session(idle), ready, review, state, consent, { ...consent, phase: 'done', revision: 4 }, idle)
  const app = createPractice()
  assert.deepEqual(await app.connect({ ticket, profile: 'omit' }), idle)
  assert.equal((await app.run('start')).image, 'data:image/png;base64,' + ready.image)
  await assert.rejects(app.run('start'))
  await assert.rejects(app.run('action', 'arbitrary text'))
  await assert.rejects(app.run('navigate', 'https://example.invalid'))
  const fill = app.run('action', 'fill')
  await assert.rejects(app.run('action', 'fill'))
  await fill
  assert.equal((await app.run('action', 'April')).month, 'April')
  assert.equal((await app.run('action', 'agree')).agreed, true)
  assert.equal((await app.run('action', 'finish')).phase, 'done')
  assert.deepEqual(await app.run('stop'), idle)
  assert.deepEqual(calls, [
    { ticket }, { op: 'start' },
    ...['fill', 'April', 'agree', 'finish'].map((action, revision) =>
      ({ op: 'action', action, run: ready.run, revision })),
    { op: 'stop', run: ready.run, revision: 4 },
  ])
})

test('the attached PDF is a separate review view with only return or stop available', async t => {
  const application = { ...review, agreed: true, month: 'May' }
  const pdf = { ...application, image: 'iVBORw0KGgoAAA==', view: 'resume', revision: 2 }
  const calls = bridge(t, session(application), pdf, { ...application, view: 'form', revision: 3 },
    { ...pdf, revision: 4 }, idle)
  const app = createPractice()
  const first = await app.connect({ initData })
  assert.equal(first.view, 'form')
  await assert.rejects(app.run('action', 'form'))
  const page = await app.run('action', 'resume')
  assert.equal(page.phase, 'review')
  assert.equal(page.view, 'resume')
  assert.equal(page.image, 'data:image/png;base64,' + pdf.image)
  for (const action of ['resume', 'fill', 'April', 'agree', 'clear', 'finish']) {
    await assert.rejects(app.run('action', action))
  }
  assert.deepEqual(await app.run('action', 'form'), { ...first, revision: 3 })
  await app.run('action', 'resume')
  assert.deepEqual(await app.run('stop'), idle)
  assert.deepEqual(calls, [
    { initData },
    { op: 'action', action: 'resume', run: ready.run, revision: 1 },
    { op: 'action', action: 'form', run: ready.run, revision: 2 },
    { op: 'action', action: 'resume', run: ready.run, revision: 3 },
    { op: 'stop', run: ready.run, revision: 4 },
  ])
})

test('a full browser pool allows a manual retry only after checking the session', async t => {
  const calls = bridge(t, session(idle), 429, idle, ready)
  const app = createPractice()
  await app.connect({ ticket })
  await assert.rejects(app.run('start'), { status: 429 })
  await assert.rejects(app.run('start'))
  assert.deepEqual(await app.run('state'), idle)
  assert.deepEqual(calls, [{ ticket }, { op: 'start' }, { op: 'state' }])
  assert.equal((await app.run('start')).phase, 'ready')
})

test('lost replies, conflicts and unavailable workers need a fresh view before another change', async t => {
  for (const failure of [409, 503, Error('disconnected')]) {
    const calls = bridge(t, session(ready), failure, review, idle)
    const app = createPractice()
    assert.equal((await app.connect({ initData })).phase, 'ready')
    await assert.rejects(app.run('action', 'fill'))
    await assert.rejects(app.run('action', 'fill'))
    await assert.rejects(app.run('stop'))
    await assert.rejects(app.run('start'))
    assert.equal((await app.run('state')).phase, 'review')
    await app.run('stop')
    assert.deepEqual(calls, [
      { initData }, { op: 'action', action: 'fill', run: ready.run, revision: 0 },
      { op: 'state' }, { op: 'stop', run: ready.run, revision: 1 },
    ])
    t.mock.restoreAll()
  }
})

test('invalid launches and non-PNG frames never give control', async t => {
  const calls = bridge(t, session({ ...ready, image: 'https://example.invalid' }))
  const app = createPractice()
  await assert.rejects(app.connect(null))
  await assert.rejects(app.connect({ ticket: 'invalid' }))
  await assert.rejects(app.connect({ initData }), /view/)
  await assert.rejects(app.run('state'))
  assert.deepEqual(calls, [{ initData }])
})

test('an expired session loses its bearer', async t => {
  const calls = bridge(t, session(review), 401)
  const app = createPractice()
  await app.connect({ initData })
  await assert.rejects(app.run('state'), { status: 401 })
  await assert.rejects(app.run('state'))
  assert.deepEqual(calls, [{ initData }, { op: 'state' }])
})
