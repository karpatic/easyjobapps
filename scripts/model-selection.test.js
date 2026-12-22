import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import '../shared/model_choices.js'

const roots = ['client', 'shared']
const files = roots.flatMap(function walk(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const name = path.join(directory, entry.name)
    return entry.isDirectory() ? walk(name) : entry.name.endsWith('.js') ? [name] : []
  })
})

const model = 'gpt-5.6-terra'
const sources = files.map((file) => [file, readFileSync(file, 'utf8')])
const requestFiles = ['client/components/content.js', 'shared/gpt_call.js']

test('model priority is task-specific and stops on permanent failure', async () => {
  const attempts = []
  const config = { order: ['gpt-a', 'gpt-b', 'gpt-c'], primary: { forms: 'gpt-b' } }
  const user = { applySettings: [{ text: { models: config } }] }
  await globalThis.FreeJobModels.run(user, 'forms', model, id => {
    attempts.push(id)
    return id === 'gpt-b' ? null : false
  })
  assert.deepEqual(attempts, ['gpt-b', 'gpt-a'])
  assert.equal(globalThis.FreeJobModels.defaultModel, model)
  const legacy = sources.filter(([, source]) => source.includes('gpt-4.1-mini')).map(([file]) => file)
  const selected = sources.filter(([, source]) => source.includes(model)).map(([file]) => file)

  assert.deepEqual(legacy, [])
  assert.ok(selected.length > 0, `${model} is not configured in runtime source`)
})

test('GPT-5.6 chat requests use compatible token and reasoning parameters', () => {
  const models = globalThis.FreeJobModels
  assert.equal(models.options(model).reasoning_effort, 'none')
  assert.deepEqual(models.options('gpt-4o'), {})
  const cloud = models.payload(model, 'hello', 120)
  assert.equal(cloud.max_completion_tokens, 120)
  assert.equal(cloud.max_tokens, undefined)
  assert.equal(cloud.reasoning_effort, 'none')
  for (const file of requestFiles) assert.match(readFileSync(file, 'utf8'), /\.payload\(model,/, file)
})
