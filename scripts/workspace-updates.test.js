import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { watchRelease } from '../workspace/peer.js'

test('a new workspace release signals a change without reloading or trusting response text', () => {
  let updates = 0
  const check = watchRelease(() => updates++)
  for (const version of [null, 'bad input', 'abcdef0123456789', 'abcdef0123456789', undefined]) check(version)
  assert.equal(updates, 0)
  check('1234567890abcdef')
  assert.equal(updates, 1)
})

test('offline editor refreshes unchanged asset URLs and excludes personal requests', async () => {
  const scope = 'https://example.invalid/workspace/'
  const events = {}
  let cached = 'old'
  let online = true
  const cache = {
    async put(req, response) { cached = await response.text() },
    async match() { return new Response(cached) },
  }
  runInNewContext(readFileSync('workspace/sw.js', 'utf8'), {
    self: { registration: { scope }, addEventListener: (name, fn) => { events[name] = fn } },
    location: new URL(scope), URL, AbortSignal, caches: { open: async () => cache },
    fetch: async (req, options) => {
      if (!online) throw Error('offline')
      assert.equal(options.credentials, 'omit')
      assert.equal(options.cache, 'no-store')
      return new Response('new')
    },
  })
  async function open(path, opts) {
    let work, result
    events.fetch({request: new Request(scope + path, opts), waitUntil: (p) => { work=p }, respondWith: (p) => { result=p }})
    await work
    return result && (await result).text()
  }
  assert.equal(await open('app.js'), 'new')
  online = false
  assert.equal(await open('app.js'), 'new')
  assert.equal(await open('board-handlers.json'), 'new')
  for (const path of ['../api/boards', '?tgWebAppData=example', 'unknown.js']) assert.equal(await open(path), undefined)
  assert.equal(await open('app.js', { headers: { Authorization: 'test' } }), undefined)
  assert.equal(await open('app.js', { method: 'POST' }), undefined)
})
