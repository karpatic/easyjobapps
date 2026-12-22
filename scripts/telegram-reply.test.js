import assert from 'node:assert/strict'
import test from 'node:test'
import { PROFILES_KEY, scopedProfileStorageKey } from '../client/profile_storage.js'
import { telegramReply } from '../client/telegram_reply.js'

function fixture() {
  const profileId = 'linked'
  const user = {
    profileId,
    openaikey: [{ text: 'linked-test-key' }],
    bio: [{ text: 'Linked applicant' }],
    editorData: { resume: { title: 'Analyst', text: 'SQL and Python', token: 'private-editor-field' } },
  }
  const data = {
    [PROFILES_KEY]: [{ id: 'other' }, { id: profileId }],
    userData: { profileId: 'other', openaikey: [{ text: 'wrong-test-key' }] },
    postData: { jobTitle: 'Data analyst', resumeText: 'other profile document' },
    [scopedProfileStorageKey(profileId, 'userData')]: user,
    [scopedProfileStorageKey(profileId, 'postData')]: { resumeText: 'Linked draft' },
  }
  const request = {
    storage: { get: async key => data[key] },
    profileId,
    message: 'How do I improve my bio?',
    messages: [{ role: 'assistant', content: 'Tell me more.', token: 'private-message-field' }],
  }
  return { data, user, request }
}

test('a worker with no panel uses only its linked profile and returns review-only suggestions', async t => {
  const { request } = fixture()
  const content = JSON.stringify({
    reply: 'Emphasize SQL.',
    proposedUpdates: [
      { target: 'bio', replacement: 'SQL analyst' },
      { target: 'openaikey', replacement: 'invalid' },
    ],
    quickActions: [{ type: 'regenerateResume' }],
  })
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ choices: [{ message: { content } }] }))
  const result = await telegramReply(request)
  assert.equal(fetch.mock.callCount(), 1)
  const [url, options] = fetch.mock.calls[0].arguments
  assert.equal(url, 'https://api.openai.com/v1/chat/completions')
  assert.equal(options.headers.Authorization, 'Bearer linked-test-key')
  assert.equal(options.redirect, 'error')
  assert.ok(options.signal instanceof AbortSignal)
  assert.doesNotMatch(options.body, /test-key|private-.*-field|other profile document/)
  for (const included of ['Linked applicant', 'SQL and Python', 'Data analyst', 'Linked draft', 'Tell me more.']) {
    assert.ok(options.body.includes(included))
  }
  const payload = JSON.parse(options.body)
  assert.match(payload.messages[0].content, /private Telegram conversation/)
  assert.equal(payload.messages.at(-1).content, request.message)
  assert.equal(payload.tools, undefined)
  assert.deepEqual(result, {
    reply: 'Emphasize SQL.',
    proposedUpdates: [{ target: 'bio', title: 'bio', rationale: '', replacement: 'SQL analyst', currentText: 'Linked applicant' }],
  })
})

test('a suggested edit is bound to the original saved template even if another has the same text', async t => {
  const { request, user } = fixture()
  user.editorData.resume.id = 123
  const content = JSON.stringify({
    reply: 'Review your edit in Chrome.',
    proposedUpdates: [{ target: 'resumeText', replacement: 'Python and SQL' }],
  })
  t.mock.method(globalThis, 'fetch', async () => Response.json({ choices: [{ message: { content } }] }))
  const { proposedUpdates } = await telegramReply(request)
  user.editorData.resume.id = 456
  assert.equal(proposedUpdates[0].documentId, '123')
  assert.equal(proposedUpdates[0].currentText, user.editorData.resume.text)
})

test('missing key, mismatched profile, and deleted profiles never fall back to active credentials', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected request') })
  const { user, request } = fixture()
  user.openaikey = []
  await assert.rejects(telegramReply(request), /API key/)
  const mismatch = fixture()
  mismatch.user.profileId = 'other'
  await assert.rejects(telegramReply(mismatch.request), /linked profile/)
  const removed = fixture()
  removed.data[PROFILES_KEY] = []
  await assert.rejects(telegramReply(removed.request), /linked profile/)
  assert.equal(fetch.mock.callCount(), 0)
})

test('provider failures do not log or return remote error text or applicant context', async t => {
  const { request } = fixture()
  const log = t.mock.method(console, 'log', () => {})
  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: { message: 'private-provider-text' } }, { status: 401 }))
  await assert.rejects(telegramReply(request), error => {
    assert.match(error.message, /OpenAI/)
    assert.doesNotMatch(error.message, /private-provider-text|test-key|Linked applicant/)
    return true
  })
  assert.equal(log.mock.callCount(), 0)
})

test('cancelling the worker aborts an in-progress model fetch without exposing the abort reason', async t => {
  const { request } = fixture()
  const controller = new AbortController()
  let observed
  t.mock.method(globalThis, 'fetch', async (_url, { signal }) => {
    observed = signal
    controller.abort('private-reason')
    signal.throwIfAborted()
  })
  await assert.rejects(telegramReply({ ...request, signal: controller.signal }), error => {
    assert.equal(error.name, 'AbortError')
    assert.doesNotMatch(error.message, /private-reason/)
    return true
  })
  assert.equal(observed.aborted, true)
})

test('local Telegram replies never use the hosted key or silently fall back to OpenAI', async t => {
  const { user, request } = fixture()
  const localAI = { base: 'http://127.0.0.1:1234/', models: { order: ['org/model:latest', 'second'] } }
  user.applySettings = [{ text: { localAI } }]
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({
    choices: [{ message: { content: JSON.stringify({ reply: 'Local reply.' }) } }],
  }))
  assert.equal((await telegramReply(request)).reply, 'Local reply.')
  const [url, options] = fetch.mock.calls[0].arguments
  assert.equal(url, 'http://127.0.0.1:1234/v1/chat/completions')
  assert.equal(options.headers.Authorization, undefined)
  assert.equal(options.redirect, 'error')
  assert.doesNotMatch(options.body, /test-key|max_completion_tokens|reasoning_effort/)
  assert.equal(JSON.parse(options.body).model, 'org/model:latest')
  assert.equal(JSON.parse(options.body).max_tokens, 4096)
  localAI.base = 'http://localhost.example.org/v1'
  await assert.rejects(telegramReply(request))
  assert.equal(fetch.mock.callCount(), 1)
})
