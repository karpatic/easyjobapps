import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = (file) => readFileSync(file, 'utf8')

const expectedWelcomeCopy = [
  'Add your details and application materials once, then open a job posting to tailor your resume, cover letter, and application answers automatically, or with a chatbot.',
  'Stored on your device',
  'Free Job Apps stores your profile, applications, API keys, and application materials on your device. You can also sync them to a folder you choose.',
  'Telegram relay',
  'If you enable Telegram chat, chat messages are stored on the relay so the bot can deliver them. API keys and application materials remain on-device except for content sent directly to OpenAI when you run AI operations.',
  'Free PDF generation',
  'PDFs are generated in your browser with packaged Pandoc and SwiftLaTeX compiler files. Document and template content is not uploaded to a PDF service.',
]

const replacedWelcomeJargon = [
  'Build a profile locally',
  'Profile, templates, settings, job data, and generated PDF state stay in Chrome storage and IndexedDB.',
  'your data stays on your device unless you run AI or generate a PDF',
  'Network boundary',
  'PDF conversion uses the configured Pandoc endpoint.',
  'your application is sent to our free PDF service',
  'except when you run existing AI or PDF operations',
]

const sourceOnlyJargon = [
  '<strong>Local profile</strong>',
]

test('welcome splash uses plain benefit-led copy in source and generated bundle', () => {
  for (const file of ['client/components/App_Index.js', 'dist/popup.js']) {
    const source = normalizeWhitespace(read(file))

    for (const copy of expectedWelcomeCopy) {
      assert.equal(source.includes(copy), true, `${file} is missing: ${copy}`)
    }

    for (const jargon of replacedWelcomeJargon) {
      assert.equal(source.includes(jargon), false, `${file} still contains: ${jargon}`)
    }
  }

  const appIndexSource = normalizeWhitespace(read('client/components/App_Index.js'))
  for (const jargon of sourceOnlyJargon) {
    assert.equal(appIndexSource.includes(jargon), false, `source still contains: ${jargon}`)
  }
})

function normalizeWhitespace(value) {
  return value.replace(/\s+/g, ' ')
}
