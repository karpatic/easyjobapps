import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'

const read = (file) => readFileSync(file, 'utf8')

const homepageFiles = ['static/index.html']
if (existsSync('dist/index.html')) homepageFiles.push('dist/index.html')
const productName = 'Free Job Apps'
const websiteName = ['Easy', 'Job', 'Apps'].join(' ')
const canonicalUrl = 'https://easyjobapps.com/'
const title = `${websiteName} | Free Online Job Application Helper`
const description = `${productName} is a free online job application helper for resume tailoring, cover letter drafts, application answers, and repetitive form work.`
const pkg = JSON.parse(read('package.json'))
const downloadUrl = `${canonicalUrl}${pkg.name}-${pkg.version}.zip`

const visibleSearchPhrases = [
  'free online job application helper',
  'AI job application assistant',
  'resume tailoring',
  'cover letter drafts',
  'application question answers',
  'job application autofill',
  'local-first job application help',
  'private Telegram beta',
]

const expectedHeadings = [
  '<h1>Your job search,<br><em>all in one place.',
  '<h2>From job link to application.</h2>',
  '<h2>Get help with the details.</h2>',
  '<h2>Keep your workspace one tap away.</h2>',
  '<h2>Frequently asked questions</h2>',
]

const expectedSupportedContexts = [
  'LinkedIn job pages',
  'Greenhouse',
  'Ashby',
  'Common form fields',
]

const expectedQuestions = [
  'Can I use the same account on my phone and computer?',
  'Do I need a Chrome extension?',
  'Which sites support job application autofill?',
  'Can I tailor a resume and cover letter to a job?',
  'Where does my information go?',
  'How does the AI job application assistant work?',
  'What can a manager do in Telegram?',
  'Will Free Job Apps submit applications for me?',
]

test('homepage exposes natural SEO metadata and crawlable search-aligned copy', () => {
  for (const file of homepageFiles) {
    const source = read(file)
    const normalized = section(source, 'main')
    const lower = normalized.toLowerCase()

    assert.match(source, new RegExp(`<title>${escapeRegExp(title)}</title>`), `${file} title`)
    assert.match(source, new RegExp(`<meta name="description" content="${escapeRegExp(description)}">`), `${file} description`)
    assert.match(source, /<meta name="robots" content="index,follow">/, `${file} robots`)
    assert.match(source, new RegExp(`<link rel="canonical" href="${escapeRegExp(canonicalUrl)}">`), `${file} canonical`)
    assert.match(source, /<meta property="og:type" content="website">/, `${file} og type`)
    assert.match(source, new RegExp(`<meta property="og:title" content="${escapeRegExp(title)}">`), `${file} og title`)
    assert.match(source, new RegExp(`<meta property="og:url" content="${escapeRegExp(canonicalUrl)}">`), `${file} og url`)
    assert.match(source, /<meta name="twitter:card" content="summary_large_image">/, `${file} twitter card`)

    assert.equal((source.match(/<h1\b/g) || []).length, 1, `${file} has one h1`)
    for (const heading of expectedHeadings) {
      assert.match(normalized, new RegExp(escapeRegExp(heading)), `${file} missing heading: ${heading}`)
    }

    for (const phrase of visibleSearchPhrases) {
      assert.equal(lower.includes(phrase.toLowerCase()), true, `${file} missing phrase: ${phrase}`)
    }

    for (const context of expectedSupportedContexts) {
      assert.equal(normalized.includes(context), true, `${file} missing supported context: ${context}`)
    }

    assert.doesNotMatch(source, /Workable/, `${file} does not overclaim Workable support`)
  }
})

test('workspace sign-in, installation, bot access and device-only tools have distinct paths', () => {
  for (const file of homepageFiles) {
    const main = section(read(file), 'main')
    const hero = section(main, 'section', 'workspace')
    const install = section(main, 'section', 'install')
    const tools = section(main, 'section', 'tools')
    const workspace = 'https://app.easyjobapps.com/workspace/'
    assert.ok(hero.includes('href="https://t.me/EasyJobAppsBot?start=web"'))
    assert.match(hero, /Sign in with Telegram/)
    assert.ok(hero.includes(`href="${workspace}#install">Install on your device`))
    assert.match(hero, /Use your existing Telegram profile/)
    assert.doesNotMatch(hero, /popup\.html|data-download-open|#signin=/)
    assert.ok(install.includes(`href="${workspace}#install">Install app`))
    assert.ok(install.includes('href="https://t.me/EasyJobAppsBot?start=web"'))
    assert.match(install, /internet access to sync/)
    assert.match(install, /Safari.*Add to Home Screen/)
    assert.match(install, /Android.*Chrome.*Install/)
    assert.match(install, /Desktop Chrome.*Install page as app/)
    assert.match(tools, /without an account.*href="\/popup\.html">Open offline editor/)
    assert.match(tools, /data-download-open>Download Extension/)
    assert.match(hero, /Sample workspace/)
    for (const label of ['Applications', 'Questions', 'Job boards']) assert.ok(hero.includes(label))
    assert.match(hero, /Profile owner.*Manager.*Next daily scan/)
    assert.match(main, /up to 10 boards per profile.*Scheduling alone never sends an application/)
  }
})

test('homepage sign-in, install, Telegram and offline destinations remain distinct', () => {
  const workspace = 'https://app.easyjobapps.com/workspace/'
  const install = workspace + '#install'
  for (const file of homepageFiles) {
    const source = read(file)
    const routes = [...source.matchAll(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)]
      .map(([, url, contents]) => [url, contents.replace(/<[^>]+>/g, '').trim()])
    for (const [pattern, expected, count] of [
      [/^Sign in with Telegram$/, 'https://t.me/EasyJobAppsBot?start=web', 2], [/^Open web app$/, workspace, 2],
      [/^Install(?: app| on your device)?$/, install, 5],
      [/^(?:Open in Telegram|Telegram|Telegram bot)$/, 'https://t.me/EasyJobAppsBot', 3],
      [/^get a sign-in link in Telegram$/, 'https://t.me/EasyJobAppsBot?start=web', 1],
      [/^Open offline editor$/, '/popup.html', 1],
    ]) {
      const matches = routes.filter(([, label]) => pattern.test(label))
      assert.equal(matches.length, count, String(pattern))
      for (const [url] of matches) assert.equal(url, expected)
    }
    assert.doesNotMatch(source, /href="chrome:|workspace\/#telegram/)
    assert.equal(extractJsonLd(source)['@graph'][0].installUrl, install)
  }
  const redirect = read('static/workspace.html')
  assert.ok(redirect.includes(`http-equiv="refresh" content="0; url=${workspace}"`))
  assert.ok(redirect.includes(`href="${workspace}"`))
  assert.doesNotMatch(redirect, /<script/)
  if (existsSync('dist/index.html')) assert.equal(read('dist/workspace/index.html'), redirect)
})

test('private Telegram beta explains access and sharing separately from browser storage', () => {
  for (const file of homepageFiles) {
    const source = read(file)
    const main = section(source, 'main')
    const telegram = section(main, 'section', 'telegram')
    const privacy = section(main, 'section', 'local-first')

    assert.match(section(source, 'nav'), /href="#telegram"/)
    assert.match(telegram, /Private Telegram beta/)
    assert.match(telegram, /<a [^>]*href="https:\/\/t\.me\/EasyJobAppsBot"[^>]*>.*?Open in Telegram<\/a>/)
    assert.match(telegram, /Approved applicants can create a profile in Telegram and sign in automatically/)
    assert.match(telegram, /Sharing.*one-use link or QR code privately/)
    assert.match(telegram, /first person to accept within 10 minutes gets manager access/)
    assert.match(telegram, /keep ownership and can revoke access anytime/)
    assert.match(privacy, /offline editor or Chrome extension.*records stay in the browser by default/)
    assert.match(privacy, /the app sends relevant details to your chosen provider/)
    assert.match(privacy, /folder sync saves a copy of your profile, including any saved API key/)
    assert.match(privacy, /signed-in web app and private Telegram beta share a workspace.*host stores your profile, documents and history/)
    assert.match(privacy, /A manager can read your profile history, edit details and documents, and prepare drafts/)
    assert.match(privacy, /New Telegram profiles start with Auto-apply on for all supported scheduled searches\. .*Greenhouse.*Recruitee.*Workday.*Pause a board.*Save drafts only.*Apply on LinkedIn can submit a real application after 20 seconds/)
    assert.doesNotMatch(main, /no (?:app|application) backend/i)
  }
})

test('homepage JSON-LD describes the visible product and FAQ without fabricated proof or pricing', () => {
  for (const file of homepageFiles) {
    const source = read(file)
    const jsonLd = extractJsonLd(source)
    const graph = jsonLd['@graph']
    const app = graph.find((entry) => Array.isArray(entry['@type']) && entry['@type'].includes('WebApplication'))
    const faq = graph.find((entry) => entry['@type'] === 'FAQPage')

    assert.equal(jsonLd['@context'], 'https://schema.org')
    assert.ok(app, `${file} has WebApplication schema`)
    assert.ok(faq, `${file} has FAQPage schema`)
    assert.equal(app.name, productName)
    assert.equal(app.alternateName, websiteName)
    assert.equal(app.url, canonicalUrl)
    assert.equal(app.downloadUrl, downloadUrl)
    assert.equal(app.applicationCategory, 'BusinessApplication')
    assert.match(app.description, /local-first job application helper/)
    assert.match(app.description, /reviewing results before submitting/)
    assert.equal(faq['@id'], `${canonicalUrl}#faq`)
    assert.match(app.description, /private Telegram beta/)
    assert.deepEqual(faq.mainEntity.map((entry) => entry.name), expectedQuestions)

    assert.deepEqual(findForbiddenSchemaClaims(jsonLd), [])

    const visibleFaq = section(section(source, 'main'), 'div', 'faq')
    const entries = [...visibleFaq.matchAll(/<details>\s*<summary>\s*<h3>(.*?)<\/h3>\s*<\/summary>\s*<p>(.*?)<\/p>\s*<\/details>/g)]
    assert.equal(entries.length, faq.mainEntity.length, `${file} visible and structured FAQ lengths`)
    faq.mainEntity.forEach((entity, index) => {
      const [, question, answer] = entries[index]
      assert.equal(entity['@type'], 'Question')
      assert.equal(entity.name, question)
      assert.equal(entity.acceptedAnswer['@type'], 'Answer')
      assert.equal(entity.acceptedAnswer.text, answer, `${file} visible answer: ${question}`)
    })
  }
})

function section(source, tag, id) {
  const attributes = id ? `[^>]* id="${id}"` : ''
  const match = source.match(new RegExp(`<${tag}\\b${attributes}[^>]*>([\\s\\S]*?)</${tag}>`))
  assert.ok(match, `homepage includes ${id || tag}`)
  return normalizeWhitespace(match[1])
}

function extractJsonLd(source) {
  const match = source.match(/<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/)
  assert.ok(match, 'homepage includes a JSON-LD script')
  return JSON.parse(match[1])
}

function findForbiddenSchemaClaims(value, path = '$') {
  const forbiddenKeys = new Set(['aggregateRating', 'offers', 'price', 'priceRange', 'review', 'reviews'])
  if (!value || typeof value !== 'object') return []

  if (Array.isArray(value)) {
    return value.flatMap((item, index) => findForbiddenSchemaClaims(item, `${path}[${index}]`))
  }

  return Object.entries(value).flatMap(([key, child]) => {
    const currentPath = `${path}.${key}`
    const ownHits = forbiddenKeys.has(key) ? [currentPath] : []
    return [...ownHits, ...findForbiddenSchemaClaims(child, currentPath)]
  })
}

function normalizeWhitespace(value) {
  return value.replace(/\s+/g, ' ')
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
