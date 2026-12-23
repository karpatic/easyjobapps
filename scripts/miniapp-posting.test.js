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
