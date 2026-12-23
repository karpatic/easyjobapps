import assert from 'node:assert/strict'
import test from 'node:test'
import { draftRequest, issueLink, privacyWarning, requestEnvironment } from '../client/support_request.js'

const input = {
  kind: 'Bug report',
  area: 'PDF',
  description: 'Selecting Preview leaves the PDF blank. I expected one page.',
  environment: 'Free Job Apps 1.0 · Chrome 158 · Linux',
}
const apiKey = 'synthetic-profile-key'
const ai = {
  title: 'Blank PDF preview',
  steps: 'Select Preview',
  actual: 'The preview is blank.',
  expected: 'One page should appear.',
  hypothesis: 'The PDF worker may have stopped.',
  verification: 'Try previewing a one-page sample.',
}
const response = data => Response.json({ choices: [{ message: { content: JSON.stringify(data) } }] })

test('reports include only coarse operating system, browser major and extension version', () => {
  const manifest = { version: '1.0', name: 'Private' }
  assert.equal(requestEnvironment(manifest, {
    userAgent: 'Other data Chrome/158.2.3.4 machine', platform: 'Linux x86_64',
  }), input.environment)
  assert.match(requestEnvironment(manifest, { userAgentData: { platform: 'Windows' } }), /Windows$/)
  assert.match(requestEnvironment(manifest, { platform: 'MacIntel' }), /macOS$/)
  assert.equal(requestEnvironment(manifest, { platform: 'personal computer' }), 'Free Job Apps 1.0 · Unknown OS')
  assert.equal(requestEnvironment({ ...manifest, version_name: '1.0.0-preview.20261223' }, {}),
    'Free Job Apps 1.0.0-preview.20261223 · Unknown OS')
})

test('manual review makes no network calls and final edits stay in the fixed GitHub issue fields', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error() })
  const report = await draftRequest({ ...input, kind: 'Feature request', profile: 'private-record' })
  assert.ok(report.body.includes('Feature request · PDF'))
  assert.ok(report.body.includes(input.description))
  assert.doesNotMatch(report.body, /private-record|AI suggestions/)
  report.title = 'Preview & edit #2'
  report.body += '\nExpected + actual? &labels=invalid&assignees=other'
  const url = new URL(issueLink(report).href)
  assert.equal(url.origin + url.pathname, 'https://github.com/karpatic/easyjobapps/issues/new')
  assert.deepEqual(Object.fromEntries(url.searchParams), report)
  assert.equal(url.hash, '')
  assert.equal(fetch.mock.callCount(), 0)
})

test('a user-funded AI draft separates reported facts from a possible cause and verification steps', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => response({ ...ai, privateNotes: 'private-record' }))
  const signal = new AbortController().signal
  const draft = await draftRequest({ ...input, userData: { bio: 'private-record' }, postData: 'secret-resume' }, { apiKey, useAI: true, signal })
  assert.equal(fetch.mock.callCount(), 1)
  const [url, options] = fetch.mock.calls[0].arguments
  assert.equal(url, 'https://api.openai.com/v1/chat/completions')
  assert.equal(options.headers.Authorization, 'Bearer ' + apiKey)
  assert.equal(options.signal, signal)
  assert.equal(options.redirect, 'error')
  const payload = JSON.parse(options.body)
  assert.equal(payload.tools, undefined)
  assert.deepEqual(JSON.parse(payload.messages.at(-1).content), input)
  assert.doesNotMatch(options.body, /private-record|secret-resume|synthetic-profile-key/)
  assert.equal(draft.title, ai.title)
  assert.ok(draft.body.includes(input.description))
  assert.match(draft.body, /Possible cause \(unverified\)/)
  assert.ok(draft.body.includes(ai.verification))
  assert.doesNotMatch(draft.body, /private-record|synthetic-profile-key/)
})

test('common secrets and personal details stop both drafting and sharing, including after edits', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error() })
  for (const description of [
    apiKey, 'sk-proj-' + 'x'.repeat(18), 'ghp_' + 'y'.repeat(36), '12345678:' + 'z'.repeat(35),
    'Bearer example', 'password = example', 'person@example.invalid', 'https://example.invalid/private?data=fixture',
    '/home/example/job.txt', 'C:\\Users\\Example\\file.txt', '555-111-2222',
  ]) {
    assert.ok(privacyWarning(description, apiKey))
    await assert.rejects(draftRequest({ ...input, description }, { apiKey, useAI: true }), /Remove/)
    assert.equal(issueLink({ title: 'Test', body: description }, apiKey).href, undefined)
    assert.equal(issueLink({ title: description, body: 'Test' }, apiKey).href, undefined)
  }
  await assert.rejects(draftRequest(input, { useAI: true }), /OpenAI key/)
  assert.equal(fetch.mock.callCount(), 0)
})

test('malformed or unsafe AI responses fail closed and allow manual review', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ error: { message: apiKey } }, { status: 401 }))
  const options = { apiKey, useAI: true }
  await assert.rejects(draftRequest(input, options), /Could not draft/)
  fetch.mock.mockImplementation(async () => response({ title: 'Missing analysis' }))
  await assert.rejects(draftRequest(input, options), /Could not draft/)
  fetch.mock.mockImplementation(async () => response({ ...ai, steps: 'A sample person@example.invalid' }))
  await assert.rejects(draftRequest(input, options), /potentially sensitive/)
  assert.ok((await draftRequest(input)).body.includes(input.description))
  assert.equal(fetch.mock.callCount(), 3)
})

test('previews require nonempty fields and never silently truncate the encoded report', () => {
  assert.equal(issueLink({ title: ' ', body: 'A' }).href, undefined)
  assert.equal(issueLink({ title: 'A', body: ' ' }).href, undefined)
  assert.match(issueLink({ title: 'Sample', body: '🧪'.repeat(600) }).error, /Shorten/)
})
