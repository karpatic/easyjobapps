import test from 'node:test'
import assert from 'node:assert/strict'
import { postingRef, postingText } from '../miniapp/posting.js'
import { createPractice } from '../miniapp/practice-client.js'

const ref = { board: 'Demo_Inc-1', id: '12345' }
const link = 'https://job-boards.greenhouse.io/Demo_Inc-1/jobs/12345'
const job = {
  link, companyName: 'Demo Inc.', jobTitle: 'Designer', location: 'Remote', text: 'A sample job.',
  questions: [{ kind: 'Text', label: 'Name', required: true }],
  disclosures: ['Review the employer’s consent terms on the form.'],
}

test('the posting reader accepts only the public board paths supported by the bridge', () => {
  for (const host of ['job-boards.greenhouse.io', 'boards.greenhouse.io',
    'job-boards.eu.greenhouse.io', 'BOARDS.eu.greenhouse.io']) {
    const base = 'https://' + host
    assert.deepEqual(postingRef(base + '/Demo_Inc-1/jobs/12345/?tracking=abc#id'), ref)
    assert.deepEqual(postingRef(base + '/embed/job_app?token=12345&for=Demo%5FInc-1'), ref)
  }
  for (const host of ['storyblok.com', 'www.storyblok.com']) {
    assert.deepEqual(postingRef('https://' + host + '/job/?ref=example&gh_jid=567'),
      { board: 'storyblok', id: '567' })
  }
})

test('ambiguous and unsupported job links are rejected before a request', () => {
  const gh = 'https://boards.greenhouse.io'
  const embed = gh + '/embed/job_app?for=Example&token=123'
  for (const url of [
    null, '', ref, 'http://boards.greenhouse.io/a/jobs/1', 'https://other.invalid/a/jobs/1',
    gh + '.other.invalid/a/jobs/1', gh + ':443/a/jobs/1', gh + '/x/../a/jobs/1', gh + '/a/jobs/1/2',
    gh + '/a/jobs/01', gh + '/a/jobs/-1', gh + '/a/jobs/12345678901234', gh + '/a/jobs/%31',
    gh + '/a/jobs/1\\', gh + '/a/jobs/1#bad path', gh + '/' + 'a'.repeat(81) + '/jobs/1',
    'https://user@boards.greenhouse.io/a/jobs/1', 'https://storyblok.com/job?gh_jid=2&gh_jid=3',
    'https://www.storyblok.com/job?gh_jid=', embed + '&for=a', embed + '&token=123',
    embed + '&a=b'.repeat(63), embed + '#' + 'a'.repeat(8192),
  ]) assert.equal(postingRef(url), null)
})

test('only text for the requested job survives a response', () => {
  const result = postingText({ ...job, metadata: 'discard' }, ref)
  const { link, ...expected } = job
  assert.deepEqual(result, expected)
  for (const invalid of [{ link: link + '4' }, { companyName: '' }, { text: 'x'.repeat(60001) },
    { questions: [null] }, { questions: [{ ...job.questions[0], required: 'false' }] },
    { disclosures: [42] }]) assert.throws(() => postingText({ ...job, ...invalid }, ref))
})

test('public review uses its own authorized read request with no link, profile or browser action', async t => {
  const app = createPractice()
  const calls = []
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    calls.push([path, JSON.parse(options.body)])
    if (calls.length === 1) return { ok: true, json: () => ({ token: 'mock', state: { phase: 'idle' } }) }
    assert.equal(options.headers.Authorization, 'Bearer mock')
    assert.equal(options.mode, 'same-origin')
    assert.equal(options.redirect, 'error')
    assert.equal(options.method, 'POST')
    if (calls.length === 3) return { ok: false, status: 401 }
    return { ok: true, json: () => ({ job }) }
  })
  await assert.rejects(app.readPosting(link))
  await app.connect({ initData: 'mock' })
  await assert.rejects(app.readPosting('https://other.invalid'), { status: 400 })
  const text = await app.readPosting(link + '?ref=private#fragment')
  assert.equal(text.jobTitle, 'Designer')
  await assert.rejects(app.readPosting(link), { status: 401 })
  await assert.rejects(app.readPosting(link))
  await assert.rejects(app.run('start'))
  assert.deepEqual(calls, [
    ['/bridge/session', { initData: 'mock' }],
    ['/bridge/posting', ref], ['/bridge/posting', ref],
  ])
})

const draftId = 'a-_'.repeat(8)
const idle = { phase: 'idle' }
const ready = { phase: 'ready', run: 'mock-run', revision: 0, image: 'iVBORw0KGgo=', draft: job }
const review = { ...ready, phase: 'review', revision: 1 }

async function service(t, state, ...responses) {
  return signedIn(t, { state }, ...responses)
}

async function signedIn(t, session, ...responses) {
  const calls = []
  const client = createPractice()
  assert.deepEqual(client.profiles(), [])
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body)
    if (url === '/bridge/session') return { ok: true, json: () => ({ token: 'mock', ...session }) }
    assert.equal(options.headers.Authorization, 'Bearer mock')
    assert.equal(options.method, 'POST')
    assert.equal(url, body.op ? '/bridge/run' : '/bridge/posting')
    calls.push(body)
    const value = responses.shift()
    if (typeof value === 'number') return { ok: false, status: value }
    return { ok: true, json: () => value }
  })
  const view = await client.connect({ initData: 'mock' })
  return { client, view, calls }
}

test('sample drafts send only a server-issued handle, then a restricted list of changes', async t => {
  const { client, calls } = await service(t, idle, { job, draftId }, ready, review,
    { ...review, view: 'resume', revision: 2 }, { ...review, revision: 3 }, idle)
  const listing = await client.readPosting(link + '?ref=ignore')
  assert.equal(listing.canDraft, true)
  assert.ok(!JSON.stringify(listing).includes(draftId))
  const started = await client.run('draft')
  assert.equal(started.draft.jobTitle, job.jobTitle)
  assert.ok(!('link' in started.draft || 'text' in started.draft))
  await client.run('action', 'fill')
  for (const action of ['fill', 'April', 'no-month', 'agree', 'clear', 'finish']) {
    await assert.rejects(client.run('action', action))
  }
  assert.equal((await client.run('action', 'resume')).view, 'resume')
  assert.equal((await client.run('action', 'form')).view, 'form')
  await client.run('stop')
  await assert.rejects(client.run('draft'))
  assert.deepEqual(calls, [ref, { op: 'draft', draftId },
    ...['fill', 'resume', 'form'].map((action, revision) => ({ op: 'action', action, run: ready.run, revision })),
    { op: 'stop', run: ready.run, revision: 3 }])
})

test('missing or invalid handles keep the preview read only and closing forgets a valid handle', async t => {
  const bad = [undefined, '', 123, 'a'.repeat(25), draftId.slice(0, 23) + '/']
  const { client, calls } = await service(t, idle, ...bad.map(draftId => ({ job, draftId })), { job, draftId })
  for (const value of bad) {
    assert.ok(!(await client.readPosting(link)).canDraft)
    await assert.rejects(client.run('draft', value))
  }
  await client.readPosting(link)
  client.discardPosting()
  await assert.rejects(client.run('draft', draftId))
  assert.deepEqual(calls, Array(bad.length + 1).fill(ref))
})

test('draft capacity needs a state check and stale handles require fresh posting reads', async t => {
  const { client, calls } = await service(t, idle, { job, draftId }, 429, idle, 410, { job, draftId }, 400, { job, draftId }, 404)
  await client.readPosting(link)
  await assert.rejects(client.run('draft'), { status: 429 })
  await assert.rejects(client.run('draft'))
  await client.run('state')
  for (const status of [410, 400, 404]) {
    if (status !== 410) await client.readPosting(link)
    await assert.rejects(client.run('draft'), { status, expiredDraft: true })
    await assert.rejects(client.run('draft'))
  }
  assert.deepEqual(calls.map(body => body.op || 'read'), ['read', 'draft', 'state', 'draft', 'read', 'draft', 'read', 'draft'])
})

test('reopening a draft restores the review and rejects a switch to a regular receipt', async t => {
  const { client, view, calls } = await service(t, { ...review, view: 'resume' }, { ...review, phase: 'done' })
  assert.deepEqual(view.draft.questions, job.questions)
  assert.deepEqual(view.draft.disclosures, job.disclosures)
  assert.equal(view.view, 'resume')
  await assert.rejects(client.run('action', 'finish'))
  await assert.rejects(client.run('action', 'form'), /Invalid practice view/)
  assert.deepEqual(calls, [{ op: 'action', action: 'form', run: ready.run, revision: 1 }])
})

const first = { id: 'a'.repeat(22), label: 'Fixture one', pages: 1 }
const second = { id: 'b'.repeat(22), label: 'Fixture two', pages: 2 }
const profiles = [first, second]
const privateReady = { ...ready, draft: { ...job, profile: second }, pdfPage: 0, pdfPages: 2 }
const filled = { ...privateReady, phase: 'review', revision: 1 }
const pdf = { ...filled, view: 'resume', revision: 2, pdfPage: 1 }

test('authorized profiles only send the chosen ID for a draft and allow bounded PDF paging', async t => {
  const { client, calls } = await signedIn(t, { state: idle, profiles }, { job, draftId }, privateReady, filled,
    pdf, { ...pdf, revision: 3, pdfPage: 2 }, { ...pdf, revision: 4 }, { ...filled, revision: 5 }, idle)
  assert.deepEqual(client.profiles(), profiles)
  await client.readPosting(link)
  await assert.rejects(client.run('draft', 'unknown'))
  await assert.rejects(client.run('draft', second))
  const started = await client.run('draft', second.id)
  assert.deepEqual(started.draft.profile, second)
  await client.run('action', 'fill')
  for (const action of ['next', 'prev', 'finish', 'agree', 'July']) await assert.rejects(client.run('action', action))
  assert.equal((await client.run('action', 'resume')).pdfPage, 1)
  await assert.rejects(client.run('action', 'prev'))
  assert.equal((await client.run('action', 'next')).pdfPage, 2)
  await assert.rejects(client.run('action', 'next'))
  assert.equal((await client.run('action', 'prev')).pdfPage, 1)
  assert.equal((await client.run('action', 'form')).pdfPage, 0)
  await client.run('stop')
  assert.deepEqual(calls, [ref, { op: 'draft', draftId, profileId: second.id },
    ...['fill', 'resume', 'next', 'prev', 'form'].map((action, revision) =>
      ({ op: 'action', action, run: ready.run, revision })),
    { op: 'stop', run: ready.run, revision: 5 }])
})

test('a sample selection stays anonymous even when named profiles are available', async t => {
  const { client, calls } = await signedIn(t, { state: idle, profiles }, { job, draftId }, ready)
  await client.readPosting(link)
  const started = await client.run('draft')
  assert.equal(started.draft.profile, undefined)
  assert.deepEqual(calls, [ref, { op: 'draft', draftId }])
})

test('private drafts refuse images for a different applicant or run, including after a conflict', async t => {
  for (const unexpected of [ready, { ...privateReady, run: 'other' },
    { ...privateReady, draft: { ...job, profile: first }, pdfPages: 1 }]) {
    const { client, view } = await signedIn(t, { state: pdf, profiles }, 409, unexpected)
    assert.equal(view.pdfPage, 1)
    await assert.rejects(client.run('action', 'next'), { status: 409 })
    await assert.rejects(client.run('state'), { status: 403 })
    assert.deepEqual(client.profiles(), [])
    await assert.rejects(client.run('state'))
    t.mock.restoreAll()
  }
})

test('a private draft must match the chosen profile even after the first request is lost', async t => {
  const { client } = await signedIn(t, { state: idle, profiles }, { job, draftId }, 503, privateReady)
  await client.readPosting(link)
  await assert.rejects(client.run('draft', first.id), { status: 503 })
  await assert.rejects(client.run('state'), { status: 403 })
  assert.deepEqual(client.profiles(), [])
})

test('unauthorized, inconsistent and out-of-range data never opens the private viewer', async t => {
  for (const invalid of [
    { state: pdf }, { state: pdf, profiles: [first] }, { state: idle, profiles: [first, first] },
    { state: idle, profiles: [{ ...second, id: 'bad' }] }, { state: idle, profiles: [{ ...second, pages: 7 }] },
    { state: idle, profiles: [{ ...second, label: 'Sample applicant' }] },
    { state: { ...privateReady, pdfPage: 1 }, profiles }, { state: { ...pdf, pdfPages: 3 }, profiles },
    { state: { ...pdf, pdfPage: 0 }, profiles }, { state: { ...pdf, pdfPage: 3 }, profiles },
  ]) {
    await assert.rejects(signedIn(t, invalid))
    t.mock.restoreAll()
  }
})
