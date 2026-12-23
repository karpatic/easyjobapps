import assert from 'node:assert/strict'
import test, { mock } from 'node:test'
import { SQLDatabase } from '../client/table.js'
import { mergeRecords, splitTextIntoChunks } from '../shared/gpt_call.js'

test('job and company extraction stop once the last chunk reaches the end', () => {
  const chunks = text => splitTextIntoChunks(text, 24000, 0.2)
  assert.deepEqual(chunks(''), [])
  for (const [length, sizes] of [
    [24000, [24000]], [24001, [24000, 4801]], [30000, [24000, 10800]],
    [43200, [24000, 24000]], [60000, [24000, 24000, 21600]],
  ]) {
    const text = '0123456789abcdefg'.repeat(3600).slice(0, length)
    const pieces = chunks(text)
    assert.deepEqual(pieces.map(piece => piece.length), sizes)
    assert.equal(pieces.map((piece, i) => i ? piece.slice(4800) : piece).join(''), text)
  }
})

test('chunk overlap is bounded and invalid steps cannot stall the splitter', () => {
  assert.deepEqual(splitTextIntoChunks('123456789', 4, 0), ['1234', '5678', '9'])
  assert.deepEqual(splitTextIntoChunks('123456789', 4, 0.25), ['1234', '4567', '789'])
  for (const size of [0, -1, 0.5, NaN]) assert.throws(() => splitTextIntoChunks('text', size), RangeError)
  for (const ratio of [-1, 1, NaN]) assert.throws(() => splitTextIntoChunks('text', 4, ratio), RangeError)
})

const profile = {
  profileId: 'sample',
  applySettings: [{ text: { localAI: { base: 'http://localhost:8081', models: { order: ['example'] } } } }],
}
const parts = [{ skills: ['Math', 'QA'], tasks: [] }, { skills: ['QA', 'Testing'], tasks: ['Test'] }]
const combined = { skills: ['Math', 'QA', 'Testing'], tasks: ['Test'] }
const answer = content => Response.json({ choices: [{ message: { content } }] })

test('one usable extraction needs no additional request', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => answer('{}'))
  for (const entries of [[], [false, null], [{}]]) assert.deepEqual(await mergeRecords(entries, 'sample', profile), [{}])
  for (const entries of [[parts[0]], [null, false, parts[0]]]) {
    assert.deepEqual(await mergeRecords(entries, 'sample', profile), [parts[0]])
  }
  assert.equal(fetch.mock.callCount(), 0)
})

test('successful consolidation keeps the same one-record array that extraction consumers read', async t => {
  const refined = { skills: ['Math', 'Testing'], tasks: ['Test'] }
  const fetch = t.mock.method(globalThis, 'fetch', async () => answer(JSON.stringify(refined)))
  assert.deepEqual(await mergeRecords(parts, 'sample', profile), [refined])
  assert.equal(fetch.mock.callCount(), 1)
  const [url, options] = fetch.mock.calls[0].arguments
  assert.equal(url, 'http://localhost:8081/v1/chat/completions')
  const data = JSON.parse(options.body)
  assert.equal(data.model, 'example')
  assert.deepEqual(JSON.parse(data.messages[1].content), combined)
})

test('keep the deduplicated local record on rate limits, missing fields or invalid model replies', async t => {
  let response
  t.mock.method(globalThis, 'fetch', async () => response)
  for (const result of [Response.json({}, { status: 429 }), ...[
    'invalid', 'false', '[]', '{}', '{"skills":["QA"]}', '{"tasks":[],"skills":[]}',
    '{"tasks":["Test"],"skills":"QA"}', '{"tasks":["Test"],"skills":[{}]}',
    '{"tasks":["Test"],"skills":["QA"],"extra":[]}',
  ].map(answer)]) {
    response = result
    assert.deepEqual(await mergeRecords(parts, 'sample', profile), [combined])
  }
})

// Importing the shared routes normally initializes browser tables at startup.
const setup = mock.method(SQLDatabase.prototype, 'parseQuery', async () => {})
const { gptutils } = await import('../shared/gpt_utils.js')
setup.mock.restore()

const record = { text: 'Sample job at Example', user_id: 'sample', oaikey: profile }

test('a new post extracts job and company fields in one flat request to the chosen server', async t => {
  const server = { base: 'https://models.example.org/v1', models: { order: ['example'] } }
  const oaikey = { profileId: 'sample', applySettings: [{ text: JSON.stringify({ localAI: server }) }] }
  t.mock.method(globalThis.FreeJobModels, 'serverAccess', async () => true)
  const result = { skills: ['Math'], industry: ['Education'], applicationUrl: ['https://example.org/apply'] }
  const fetch = t.mock.method(globalThis, 'fetch', async () => answer(JSON.stringify(result)))
  assert.deepEqual(await gptutils.extractFromPost({ ...record, oaikey }), result)
  assert.equal(fetch.mock.callCount(), 1)
  const [url, options] = fetch.mock.calls[0].arguments
  assert.equal(url, server.base + '/chat/completions')
  const { messages, model, response_format, max_tokens } = JSON.parse(options.body)
  assert.equal(model, 'example')
  assert.equal(max_tokens, 4096)
  assert.deepEqual(response_format, { type: 'json_object' })
  for (const field of Object.keys(result)) assert.ok(messages[0].content.includes(field))
  assert.deepEqual(messages[1], { role: 'user', content: record.text })
})

test('custom servers receive one chunk at a time and no follow-up consolidation call', async t => {
  let active = 0, peak = 0
  const sizes = []
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const part = parts[sizes.length]
    sizes.push(JSON.parse(options.body).messages[1].content.length)
    peak = Math.max(peak, ++active)
    await new Promise(resolve => setImmediate(resolve))
    active--
    return answer(JSON.stringify(part))
  })
  const result = await gptutils.extractFromPost({ ...record, text: 'a'.repeat(30000) })
  assert.deepEqual(sizes, [24000, 10800])
  assert.equal(peak, 1)
  assert.deepEqual(result, combined)
})

test('single-purpose lookups keep separate fields and a one-record array', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => answer('{}'))
  assert.deepEqual(await gptutils.extractCompanyInfo(record), [{}])
  assert.deepEqual(await gptutils.extractJobInfo(record), [{}])
  const prompts = fetch.mock.calls.map(call => JSON.parse(call.arguments[1].body).messages[0].content)
  assert.equal(prompts.length, 2)
  assert.match(prompts[0], /industry/)
  assert.doesNotMatch(prompts[0], /skills/)
  assert.match(prompts[1], /skills/)
  assert.doesNotMatch(prompts[1], /industry/)
})

test('empty posts and invalid custom replies do not trigger extra extraction attempts', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => answer('invalid'))
  assert.deepEqual(await gptutils.extractFromPost({ ...record, text: '' }), {})
  assert.equal(fetch.mock.callCount(), 0)
  assert.deepEqual(await gptutils.extractFromPost(record), {})
  assert.equal(fetch.mock.callCount(), 1)
})

test('OpenAI still refines the merged results for a multi-chunk post', async t => {
  const refined = { skills: ['Math', 'Testing'], tasks: ['Test'] }
  const replies = [...parts, refined]
  const fetch = t.mock.method(globalThis, 'fetch', async () => answer(JSON.stringify(replies.shift())))
  const oaikey = { profileId: 'sample', openaikey: [{ text: 'example' }] }
  assert.deepEqual(await gptutils.extractFromPost({ ...record, oaikey, text: 'a'.repeat(30000) }), refined)
  assert.equal(fetch.mock.callCount(), 3)
  const prompt = JSON.parse(fetch.mock.calls[2].arguments[1].body).messages[1].content
  assert.deepEqual(JSON.parse(prompt), combined)
})
