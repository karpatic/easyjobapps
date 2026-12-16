import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'

const read = (file) => readFileSync(file, 'utf8')

const homepageFiles = ['static/index.html', 'dist/index.html'].filter((file) => existsSync(file))
const productName = 'Free Job Apps'
const websiteName = ['Easy', 'Job', 'Apps'].join(' ')
const canonicalUrl = 'https://easyjobapps.com/'
const title = `${websiteName} | Free Online Job Application Helper`
const description = `${productName} is a free online job application helper for resume tailoring, cover letter drafts, application answers, and repetitive form work.`
const downloadUrl = `${canonicalUrl}freejobapps-chrome-extension-1.0.0.zip`

const visibleSearchPhrases = [
  'free online job application helper',
  'AI job application assistant',
  'resume tailoring',
  'cover letter drafts',
  'application question answers',
  'job application autofill',
  'local-first job application help',
  'no app backend',
]

const expectedHeadings = [
  `<h1>${websiteName}</h1>`,
  '<h2>A free job application helper for resumes, cover letters, and forms.</h2>',
  '<h2>Job application tools for the repetitive parts of applying.</h2>',
  '<h2>Local-first job application help, with no app backend.</h2>',
  `<h2>FAQ about ${productName} and online job applications.</h2>`,
]

const expectedSupportedContexts = [
  'LinkedIn job pages',
  'Greenhouse',
  'Ashby',
  'Common form fields',
]

const expectedFaq = [
  {
    question: `How does ${productName} help with online job applications?`,
    answer: `${productName} helps with online job applications by keeping profile details local, tailoring resume and cover letter drafts, drafting application answers, and assisting supported forms while you review everything before submitting.`,
  },
  {
    question: `Is ${websiteName} a job application autofill tool?`,
    answer: `${productName} can help with autofill-style work in supported Chrome extension contexts. It can fill known fields and draft answers on supported forms, but you should review every field and it does not claim support for every job site.`,
  },
  {
    question: `Can ${productName} tailor my resume and cover letter to a job description?`,
    answer: 'Yes. You can paste or load a job description, then use your saved profile, resume, and cover-letter materials to create job-specific drafts. The drafts are meant for review and editing before you download or submit anything.',
  },
  {
    question: `Does ${websiteName} store my job applications online?`,
    answer: `No. ${productName} is local-first and has no application backend for profile or application records. Your browser stores the main profile and application data, and optional local-folder sync writes to a folder you choose.`,
  },
  {
    question: `Do I need the Chrome extension to use ${websiteName}?`,
    answer: `You can open the ${productName} web app in a browser for local profile setup, job details, resume drafts, cover letter drafts, and application answer drafts. The Chrome extension adds the side panel and supported job-page form help.`,
  },
  {
    question: `Which job sites and application forms does ${productName} support?`,
    answer: 'The extension includes dedicated handling for LinkedIn job pages, Greenhouse, and Ashby, plus generic support for common application fields. Support can vary by page and form.',
  },
  {
    question: 'Can it answer job application questions?',
    answer: `${productName} can draft job application answers using your profile and the job description as context. Treat those answers as starting points, then edit them so the final application sounds accurate and genuinely yours.`,
  },
]

test('homepage exposes natural SEO metadata and crawlable search-aligned copy', () => {
  for (const file of homepageFiles) {
    const source = read(file)
    const normalized = normalizeWhitespace(source)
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
    assert.equal(faq.mainEntity.length, expectedFaq.length)

    assert.deepEqual(findForbiddenSchemaClaims(jsonLd), [])

    expectedFaq.forEach(({ question, answer }, index) => {
      const entity = faq.mainEntity[index]
      assert.equal(entity['@type'], 'Question')
      assert.equal(entity.name, question)
      assert.equal(entity.acceptedAnswer['@type'], 'Answer')
      assert.equal(entity.acceptedAnswer.text, answer)
      assert.match(source, new RegExp(`<h3>${escapeRegExp(question)}</h3>`), `${file} visible question: ${question}`)
      assert.equal(normalizeWhitespace(source).includes(answer), true, `${file} visible answer: ${question}`)
    })
  }
})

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
