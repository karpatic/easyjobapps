import assert from 'node:assert/strict'
import test from 'node:test'
import { applicationPreview, greenhouseReference, readGreenhouseJob } from '../client/greenhouse.js'

const origin = 'https://job-boards.greenhouse.io'
const posting = origin + '/acme/jobs/1234'
const embed = origin + '/embed/job_app?for=acme&token=1234'
const storyblok = 'https://www.storyblok.com/job?gh_jid=1234'
const signal = new AbortController().signal

test('public posting and embedded links retain only board, job number and region', () => {
  for (const eu of [false, true]) {
    for (const host of ['boards', 'job-boards']) {
      const base = 'https://' + host + (eu ? '.eu' : '') + '.greenhouse.io'
      for (const path of [
        '/acme/jobs/1234', '/acme/jobs/1234/?gh_src=private-marker#details',
        '/embed/job_app?token=1234&for=acme&utm_source=private-marker',
      ]) {
        assert.deepEqual(greenhouseReference(base + path), { board: 'acme', id: '1234', eu })
      }
    }
  }
})

test('the public Storyblok job page maps to its fixed board and one numeric job ID', () => {
  for (const host of ['storyblok.com', 'www.storyblok.com']) {
    for (const path of ['/job', '/job/']) {
      const url = 'https://' + host + path + '?ref=private-marker&gh_jid=1234#details'
      assert.deepEqual(greenhouseReference(url), { board: 'storyblok', id: '1234', eu: false })
    }
  }
})

test('ambiguous, private and unrecognized links fail before any request', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected request') })
  for (const link of [
    storyblok.replace('https:', 'http:'), storyblok.replace('.com/', '.com.example/'),
    storyblok.replace('.com/', '.com:443/'), storyblok.replace('://', '://user@'),
    storyblok.replace('/job?', '/other/../job?'), storyblok.replace('/job?', '/acme/jobs/1234?'),
    storyblok.replace('/job?', '/embed/job_app?for=acme&token=1234&'), storyblok.split('?')[0],
    storyblok + '&gh_jid=1234', storyblok + '&gh_jid=4321', storyblok + '&for=acme',
    storyblok + '&GH_JID=4321', storyblok + '&Token=private-marker',
    storyblok + '&token=1234', storyblok + '&invite=private-marker', storyblok + '&%61uth=private-marker',
    'https://employer.example/job?gh_jid=1234', posting.replace('https:', 'http:'),
    posting.replace('.io/', '.io.example/'), posting.replace('.io/', '.io:8443/'),
    posting.replace('://', '://user:private-marker@'), posting.replace('acme', 'acme%2Fother'),
    posting.replace('acme', 'other/../acme'), posting + '/apply',
    posting + '?signature=private-marker', embed + '&invite=private-marker',
    embed + '&token=1234', embed + '&for=other', embed.replace('for=acme&', ''),
    ...['', '0', '-2', '123.4', '12345678901234', '01234'].flatMap(id =>
      [posting.replace('1234', id), embed.replace('1234', id), storyblok.replace('1234', id)]),
  ]) {
    assert.equal(greenhouseReference(link), null, link)
    await assert.rejects(readGreenhouseJob(link, signal), error => !/private-marker/.test(error.message))
  }
  assert.equal(fetch.mock.callCount(), 0)
})

test('only a fixed credentialless public lookup is sent, including for a tracked embed', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('Closed', { status: 404 }))
  const examples = [
    [posting + '?gh_src=private-marker#details', 'acme'],
    [embed + '&source=private-marker', 'acme'],
    [storyblok + '&ref=private-marker#details', 'storyblok'],
  ]
  for (const [url] of examples) {
    await assert.rejects(readGreenhouseJob(url, signal))
  }
  assert.equal(fetch.mock.callCount(), examples.length)
  for (const [index, { arguments: args }] of fetch.mock.calls.entries()) {
    const request = new Request(...args)
    assert.equal(request.url, 'https://boards-api.greenhouse.io/v1/boards/' + examples[index][1] + '/jobs/1234?questions=true')
    assert.equal(request.method, 'GET')
    assert.equal(request.body, null)
    assert.equal(request.credentials, 'omit')
    assert.equal(request.referrerPolicy, 'no-referrer')
    assert.equal(request.redirect, 'error')
    assert.equal(request.cache, 'no-store')
    for (const key of request.headers.keys()) assert.equal(key, 'accept')
  }
})

test('reject bad status, unexpected type, invalid JSON, mismatched ID and oversized bodies before DOM parsing', async t => {
  const body = { id: 1234, company_name: 'Acme', title: 'Tester', content: '<p>Test products</p>' }
  const json = { 'Content-Type': 'application/json' }
  const overLimit = 2 * 1024 * 1024 + 1
  let response, domReads = 0
  t.mock.method(globalThis, 'fetch', async () => response)
  Object.defineProperty(globalThis, 'document', {
    configurable: true, get() { domReads++; throw new Error('Unexpected DOM access') },
  })
  t.after(() => { delete globalThis.document })
  for (response of [
    Response.json(body, { status: 403 }),
    new Response(JSON.stringify(body), { headers: { 'Content-Type': 'text/html' } }),
    new Response('{', { headers: json }),
    Response.json({ ...body, id: 1235 }),
    Response.json(body, { headers: { 'Content-Length': String(overLimit) } }),
    // A server can omit Content-Length. The padded JSON is still a valid job.
    new Response(JSON.stringify(body).padEnd(overLimit), { headers: json }),
  ]) {
    await assert.rejects(readGreenhouseJob(posting, signal))
    assert.equal(domReads, 0)
  }
})

test('preview keeps only question labels, required flags and input types, excluding hidden fields', () => {
  const result = applicationPreview({
    location: { name: 'Remote' },
    questions: [
      { label: 'Drop your resume', required: true, fields: [{ type: 'input_file' }, { type: 'textarea' }] },
      { label: 'Schedule', required: false, fields: [{ type: 'multi_value_single_select', values: ['marker'] }] },
      { label: 'marker', fields: [{ type: 'input_hidden' }] },
    ],
    location_questions: [
      { label: 'City', required: true, fields: [{ type: 'input_text', value: 'marker' }, { type: 'input_hidden' }] },
    ],
    include_ai_disclaimer: true, data_compliance: [{}], demographic_questions: { questions: ['marker'] },
  })
  assert.deepEqual(result.questions, [
    { label: 'Drop your resume', required: true, kind: 'Document' },
    { label: 'Schedule', required: false, kind: 'Choice' },
    { label: 'City', required: true, kind: 'Text' },
  ])
  assert.equal(result.location, 'Remote')
  assert.equal(result.incomplete, false)
  assert.equal(result.notices.length, 3)
  assert.doesNotMatch(JSON.stringify(result), /marker/)
})

test('invalid or excessive preview details stay bounded and never invent a required answer', () => {
  const fields = [{ type: 'input_text' }]
  const result = applicationPreview({
    location: { name: 'a'.repeat(4100) },
    questions: [null, { fields, label: 'a'.repeat(1001) }, { label: 'A\u202e B', fields, required: 'true' }],
    location_questions: 'invalid', data_compliance: [], compliance: {}, demographic_questions: {}, include_ai_disclaimer: 'false',
  })
  assert.equal(result.incomplete, true)
  assert.equal(result.location, '')
  assert.deepEqual(result.notices, [])
  assert.deepEqual(result.questions, [{ label: 'A B', required: false, kind: 'Text' }])
  assert.equal(applicationPreview({ questions: Array(200).fill({ fields, label: 'City' }) }).questions.length, 150)
  assert.deepEqual(applicationPreview({}).questions, [])
})
