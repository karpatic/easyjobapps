import assert from 'node:assert/strict'
import test from 'node:test'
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
