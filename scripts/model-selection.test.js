import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'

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

test(`runtime AI calls use ${model}`, () => {
  const legacy = sources.filter(([, source]) => source.includes('gpt-4.1-mini')).map(([file]) => file)
  const selected = sources.filter(([, source]) => source.includes(model)).map(([file]) => file)

  assert.deepEqual(legacy, [])
  assert.ok(selected.length > 0, `${model} is not configured in runtime source`)
})

test('GPT-5.6 chat requests use compatible token and reasoning parameters', () => {
  for (const file of requestFiles) {
    const source = readFileSync(file, 'utf8')
    assert.doesNotMatch(source, /\bmax_tokens:/, file)
    assert.match(source, /\bmax_completion_tokens:/, file)
    assert.match(source, /\breasoning_effort:\s*['"]none['"]/, file)
  }
})
