import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = (file) => readFileSync(file)
const readText = (file) => readFileSync(file, 'utf8')

test('popup.html cache-busts built scripts with their current content hashes in load order', () => {
  const html = readText('dist/popup.html')
  const scriptSources = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((match) => match[1])

  assert.deepEqual(
    scriptSources.map((source) => new URL(source, 'https://easyjobapps.com/dist/').pathname.split('/').pop()),
    ['content_popup.js', 'popup.js'],
  )

  assert.deepEqual(scriptSources, [
    cacheBustedScriptUrl('content_popup.js'),
    cacheBustedScriptUrl('popup.js'),
  ])
})

function cacheBustedScriptUrl(filename) {
  return `${filename}?v=${assetHash(`dist/${filename}`)}`
}

function assetHash(file) {
  return createHash('sha256').update(read(file)).digest('hex').slice(0, 12)
}
