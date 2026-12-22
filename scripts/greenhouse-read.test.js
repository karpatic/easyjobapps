import assert from 'node:assert/strict'
import test from 'node:test'
import { greenhouseReference, readGreenhouseJob } from '../client/greenhouse.js'

const origin = 'https://job-boards.greenhouse.io'
const posting = origin + '/acme/jobs/1234'
const embed = origin + '/embed/job_app?for=acme&token=1234'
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

test('ambiguous, private and unrecognized links fail before any request', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected request') })
  for (const link of [
    'https://employer.example/job?gh_jid=1234', posting.replace('https:', 'http:'),
    posting.replace('.io/', '.io.example/'), posting.replace('.io/', '.io:8443/'),
    posting.replace('://', '://user:private-marker@'), posting.replace('acme', 'acme%2Fother'),
    posting.replace('acme', 'other/../acme'), posting + '/apply',
    posting + '?signature=private-marker', embed + '&invite=private-marker',
    embed + '&token=1234', embed + '&for=other', embed.replace('for=acme&', ''),
    ...['', '0', '-2', '123.4', '12345678901234', '01234'].flatMap(id =>
      [posting.replace('1234', id), embed.replace('1234', id)]),
  ]) {
    assert.equal(greenhouseReference(link), null, link)
    await assert.rejects(readGreenhouseJob(link, signal), error => !/private-marker/.test(error.message))
  }
  assert.equal(fetch.mock.callCount(), 0)
})

test('only a fixed credentialless public lookup is sent, including for a tracked embed', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('Closed', { status: 404 }))
  for (const url of [posting + '?gh_src=private-marker#details', embed + '&source=private-marker']) {
    await assert.rejects(readGreenhouseJob(url, signal))
  }
  assert.equal(fetch.mock.callCount(), 2)
  for (const { arguments: args } of fetch.mock.calls) {
    const request = new Request(...args)
    assert.equal(request.url, 'https://boards-api.greenhouse.io/v1/boards/acme/jobs/1234')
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
