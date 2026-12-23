import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { extname } from 'node:path'
import test from 'node:test'

const PRODUCT_NAME = 'Free Job Apps'
const PRODUCT_SLUG = 'freejobapps'
const WEBSITE_NAME = ['Easy', 'Job', 'Apps'].join(' ')
const WEBSITE_TITLE = `${WEBSITE_NAME} | Free Online Job Application Helper`
const LEGACY_COMPACT = ['easy', 'job', 'apps'].join('')
const LEGACY_CAMEL = ['easy', 'Job', 'Apps'].join('')
const LEGACY_PASCAL = ['Easy', 'Job', 'Apps'].join('')
const LEGACY_VISIBLE = new RegExp(`${['Easy', 'Job', 'Apps'].join('\\s+')}|${['EASY', 'JOB', 'APPS'].join('\\s+')}`)
const LEGACY_PROJECT_IDENTIFIER = new RegExp(`${LEGACY_COMPACT}|${LEGACY_CAMEL}|${LEGACY_PASCAL}`)
const CANONICAL_REPOSITORY_CONTEXT = /(?:https:\/\/github\.com\/karpatic\/easyjobapps\/(?:issues\/new|releases)\b|https:\/\/api\.github\.com\/repos\/karpatic\/easyjobapps\/releases\b|\/GitHub\/easyjobapps\b|`easyjobapps`|easyjobapps\.com|chatbot\\\.easyjobapps\\\.com|EasyJobAppsBot)/
const WEBSITE_COVER_FILES = new Set(['static/index.html', 'dist/index.html', 'output/dist/index.html'])
const TEXT_EXTENSIONS = new Set(['.css', '.html', '.js', '.json', '.md', '.txt'])

const read = (file) => readFileSync(file, 'utf8')

function trackedTextFiles() {
  let trackedFiles
  try {
    trackedFiles = execFileSync('git', ['ls-files'], { encoding: 'utf8' })
  } catch (error) {
    if (!error.stdout) throw error
    trackedFiles = error.stdout.toString()
  }

  return trackedFiles
    .trim()
    .split('\n')
    .filter(Boolean)
    .filter((file) => TEXT_EXTENSIONS.has(extname(file)))
}

test('extension and app use product branding while the website uses its cover branding', () => {
  const manifest = JSON.parse(read('manifest.json'))
  const webpackSource = read('webpack.config.js')

  assert.equal(manifest.name, PRODUCT_NAME)
  assert.equal(manifest.action.default_title, PRODUCT_NAME)
  assert.match(webpackSource, new RegExp(`rsc/${PRODUCT_SLUG}\\.ico`))
  assert.match(webpackSource, new RegExp(`<title>${PRODUCT_NAME}</title>`))
  assert.doesNotMatch(webpackSource, LEGACY_VISIBLE)
  assert.doesNotMatch(webpackSource, LEGACY_PROJECT_IDENTIFIER)
  assert.equal(existsSync(`rsc/${PRODUCT_SLUG}.ico`), true)
  assert.equal(existsSync(`rsc/${LEGACY_COMPACT}.ico`), false)

  if (existsSync('dist/index.html')) {
    const generatedCover = read('dist/index.html')
    const generatedApp = read('dist/popup.html')
    assert.match(generatedCover, new RegExp(`<title>${WEBSITE_TITLE}</title>`))
    assert.match(generatedCover, new RegExp(`${PRODUCT_SLUG}\\.ico`))
    assert.match(generatedApp, new RegExp(`<title>${PRODUCT_NAME}</title>`))
    assert.match(generatedApp, new RegExp(`${PRODUCT_SLUG}\\.ico`))
    assert.doesNotMatch(generatedApp, LEGACY_VISIBLE)
    assert.doesNotMatch(generatedApp, LEGACY_PROJECT_IDENTIFIER)
    assert.equal(existsSync(`dist/${PRODUCT_SLUG}.ico`), true)
    assert.equal(existsSync(`dist/${LEGACY_COMPACT}.ico`), false)
  }
})

test('tracked text files avoid legacy visible branding outside canonical repository and website references', () => {
  const hits = []
  for (const file of trackedTextFiles()) {
    if (WEBSITE_COVER_FILES.has(file)) continue
    if (!existsSync(file)) continue
    const source = read(file)
    const lines = source.split('\n')
    lines.forEach((line, index) => {
      if (line.includes('LEGACY_')) return
      if (LEGACY_VISIBLE.test(line)) hits.push(`${file}:${index + 1}: legacy visible product name`)
      if (LEGACY_PROJECT_IDENTIFIER.test(line) && !CANONICAL_REPOSITORY_CONTEXT.test(line)) {
        hits.push(`${file}:${index + 1}: legacy project identifier`)
      }
    })
  }

  assert.deepEqual(hits, [])
})
