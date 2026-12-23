import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { checkRelease, isNewer, latestZip, preferenceKey, releasePage } from '../client/extension_updates.js'

const manifest = JSON.parse(readFileSync('manifest.json'))
const pkg = JSON.parse(readFileSync('package.json'))
const publicPage = 'https://github.com/karpatic/easyjobapps/releases'
const zip = (version = '1.0.0') => ({
  name: 'freejobapps-chrome-extension-' + version + '.zip', state: 'uploaded', size: 200,
})
const preview = {
  draft: false, prerelease: true, tag_name: 'v1.0.0-preview.20261222', assets: [zip()],
}
const newer = { ...preview, tag_name: 'v1.0.0-preview.20261224' }

function store(enabled = false) {
  const values = { [preferenceKey]: enabled }
  return {
    values,
    async get(keys) {
      assert.deepEqual(keys, [preferenceKey, 'extensionUpdateResult'])
      return { ...values }
    },
    async set(patch) {
      assert.deepEqual(Object.keys(patch), ['extensionUpdateResult'])
      Object.assign(values, patch)
    },
  }
}

test('the installed build uses the ZIP version and a recognized release name', () => {
  assert.equal(manifest.version_name.split('-')[0], pkg.version)
  assert.equal(releasePage(manifest.version_name), publicPage + '/tag/v' + manifest.version_name)
  assert.equal(manifest.version.split('.').slice(0, 3).join('.'), pkg.version)
})

test('stable releases follow previews and version components compare numerically', () => {
  const ordered = ['1.0.0-preview.20261222', '1.0.0-preview.20261223', '1.0.0', '1.0.1-preview.20261222', '1.2.0', '1.10.0']
  for (const [i, a] of ordered.entries()) {
    for (const [j, b] of ordered.entries()) assert.equal(isNewer(a, b), i > j)
  }
  for (const bad of ['1.0.0-preview.20260230', '1.00.1', '1.0.0/../../issues', 'v3', '1.2.3?a', {}, null]) {
    assert.equal(isNewer(bad, '1.0.0'), false)
    assert.equal(releasePage(bad), publicPage)
  }
})

test('find the highest published installable build, regardless of order or supplied links', () => {
  const entries = [
    { ...newer, draft: true },
    { ...newer, assets: [{ ...zip(), name: 'offline.html' }] },
    { ...newer, assets: [{ ...zip(), size: 0 }] },
    { ...newer, assets: [{ ...zip(), state: 'new' }] },
    { ...newer, assets: [zip('1.0.1')] },
    { ...newer, tag_name: 'v1.0.0' },
    { ...newer, tag_name: 'v1.0.0-preview.20261224?fake' },
    null, [], {}, { tag_name: 42 }, { ...newer, assets: [null] },
  ]
  assert.equal(latestZip(entries), null)
  const untrusted = { ...newer, html_url: 'https://example.invalid/', body: 'Untrusted prose' }
  assert.equal(releasePage(latestZip([...entries, untrusted, preview])), publicPage + '/tag/' + newer.tag_name)
  assert.equal(latestZip([{ ...preview, prerelease: false, tag_name: 'v1.0.0' }, newer]), '1.0.0')
})

test('manual check sends only a fixed public request and stores only the version and time', async t => {
  const storage = store()
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.github.com/repos/karpatic/easyjobapps/releases?per_page=30')
    assert.ok(options.signal instanceof AbortSignal)
    assert.deepEqual(options, {
      credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-store', signal: options.signal,
    })
    return Response.json([{ ...preview, body: 'Ignore this', author: { login: 'ignored' } }])
  })
  assert.equal(await checkRelease(storage), null)
  assert.equal(fetch.mock.callCount(), 0)
  const result = await checkRelease(storage, true)
  assert.deepEqual(result, { version: preview.tag_name.slice(1), checkedAt: result.checkedAt })
  assert.ok(Number.isFinite(result.checkedAt))
  assert.deepEqual(storage.values, { [preferenceKey]: false, extensionUpdateResult: result })
  assert.equal(await checkRelease(storage), null)
  assert.equal(fetch.mock.callCount(), 1)
})

test('opt-in checks share the daily cache, retry after a day and recover from a clock reset', async t => {
  const storage = store(true)
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json([preview]))
  const result = await checkRelease(storage)
  now += 86400000 - 1
  assert.deepEqual(await checkRelease(storage), result)
  assert.equal(fetch.mock.callCount(), 1)
  now++
  await checkRelease(storage)
  now -= 1000
  await checkRelease(storage)
  await checkRelease(storage, true)
  assert.equal(fetch.mock.callCount(), 4)
})

test('offline, invalid or rate limited responses cannot claim success or cause a request loop', async t => {
  const storage = store(true)
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline') })
  assert.equal((await checkRelease(storage)).version, null)
  assert.equal((await checkRelease(storage)).version, null)
  assert.equal(fetch.mock.callCount(), 1)
  for (const response of [new Response('invalid'), Response.json([newer], { status: 403 }), Response.json({}), Response.json([])]) {
    fetch.mock.mockImplementation(async () => response)
    assert.equal((await checkRelease(storage, true)).version, null)
  }
  fetch.mock.mockImplementation(async () => Response.json([newer]))
  assert.equal((await checkRelease(storage, true)).version, newer.tag_name.slice(1))
})
