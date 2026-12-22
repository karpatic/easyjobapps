import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

import { unwrapRouteResponse } from '../client/route_response.js'
import {
  createMissingCompanyError,
  isMissingCompanyError,
  normalizeJobMetadataExtraction,
} from '../shared/job_metadata.js'

const read = (file) => readFileSync(file, 'utf8')

test('normalizes array-based GPT company metadata', () => {
  const metadata = normalizeJobMetadataExtraction({
    companyName: ['Acme Labs'],
    websiteUrl: ['https://acme.example'],
    jobs: [{ jobTitle: ['Platform Engineer'], link: ['https://acme.example/jobs/1'] }],
  }, { jobPost: 'job text' })

  assert.equal(metadata.companyName, 'Acme Labs')
  assert.equal(metadata.companyNameSource, 'gpt')
  assert.equal(metadata.websiteUrl, 'https://acme.example')
  assert.deepEqual(metadata.jobs, [{ jobTitle: 'Platform Engineer', link: 'https://acme.example/jobs/1' }])
  assert.equal(metadata.text, 'job text')
})

test('normalizes string-based GPT company metadata', () => {
  const metadata = normalizeJobMetadataExtraction(JSON.stringify({
    companyName: 'Beta Works',
    websiteUrl: 'https://beta.example',
    jobs: { jobTitle: 'Product Engineer', link: '' },
  }))

  assert.equal(metadata.companyName, 'Beta Works')
  assert.equal(metadata.websiteUrl, 'https://beta.example')
  assert.deepEqual(metadata.jobs, [{ jobTitle: 'Product Engineer', link: '' }])
  assert.equal(metadata.parseError, false)
})

test('keeps valid jobs when GPT omits company metadata', () => {
  const metadata = normalizeJobMetadataExtraction({
    companyName: [],
    websiteUrl: [],
    jobs: [{ jobTitle: 'Frontend Engineer', link: 'https://jobs.example/frontend' }],
  })

  assert.equal(metadata.companyName, '')
  assert.equal(metadata.websiteUrl, '')
  assert.deepEqual(metadata.jobs, [{ jobTitle: 'Frontend Engineer', link: 'https://jobs.example/frontend' }])
})

test('uses explicit company hint only when GPT has no company', () => {
  const hinted = normalizeJobMetadataExtraction({
    companyName: [],
    jobs: [{ jobTitle: 'Support Engineer', link: '' }],
  }, { explicitCompanyName: '  Manual Co  ' })

  const detected = normalizeJobMetadataExtraction({
    companyName: 'Detected Co',
    jobs: [{ jobTitle: 'Support Engineer', link: '' }],
  }, { explicitCompanyName: 'Manual Co' })

  assert.equal(hinted.companyName, 'Manual Co')
  assert.equal(hinted.companyNameSource, 'explicit')
  assert.equal(detected.companyName, 'Detected Co')
  assert.equal(detected.companyNameSource, 'gpt')
})

test('normalizes parse failures without throwing', () => {
  const metadata = normalizeJobMetadataExtraction('{not json')

  assert.equal(metadata.companyName, '')
  assert.deepEqual(metadata.jobs, [])
  assert.equal(metadata.parseError, true)
})

test('missing-company response contract is success-route data', () => {
  const payload = createMissingCompanyError('job text')

  assert.equal(isMissingCompanyError(payload), true)
  assert.deepEqual(payload, {
    error: 'Enter Company Name, then click Upload again.',
    type: 'nocompany',
    missing: 'companyName',
    postText: 'job text',
  })
})

test('route response unwrap preserves successful error payloads for callers', () => {
  const payload = createMissingCompanyError('job text')

  assert.equal(unwrapRouteResponse({ status: 'error', data: payload }), false)
  assert.deepEqual(unwrapRouteResponse({ status: 'success', data: payload }), payload)
})

test('manual Load Post UI wires Company Name as upload fallback while preserving search', () => {
  const source = read('client/components/app/apply/App_Apply_Upload_Post.js')

  assert.match(source, /const \[manualCompanyName, setManualCompanyName\] = useState\(''\)/)
  assert.match(source, /placeholder="Search or enter company name"/)
  assert.match(source, /value=\{companyName\}/)
  assert.match(source, /setManualCompanyName\(nextCompanyName\)/)
  assert.match(source, /route\(\{ postText, companyName: manualCompanyName \}, "\/post_create"\)/)
  assert.match(source, /role="alert"/)
  assert.match(source, /isMissingCompanyError\(newPostData\)/)
})

test('side-panel bridge forwards Load Job cleaning flag into the route body', async () => {
  let listener = null
  const bodies = []
  const nextTurn = () => new Promise((resolve) => setImmediate(resolve))
  const sandbox = {
    chrome: {
      runtime: {
        onMessage: {
          addListener(fn) {
            listener = fn
          },
        },
      },
    },
    console: { log() {} },
    handleAutoLoadJobResponse: async (body) => {
      bodies.push(body)
      return { id: bodies.length }
    },
    handleTabClick() {},
    localStorage: { getItem() { return null }, setItem() {}, removeItem() {} },
    origin: 'chrome-extension://test',
    setTimeout(fn) {
      fn()
      return 0
    },
  }
  sandbox.window = sandbox
  sandbox.globalThis = sandbox

  vm.runInNewContext(read('client/components/app/content_popup.js'), sandbox, {
    filename: 'client/components/app/content_popup.js',
  })

  listener({ toAppAction: 'handleAutoLoad', data: { newPostData: { text: ['raw text'] }, needsCleaning: true } })
  await nextTurn()

  listener({ toAppAction: 'handleAutoLoad', data: { newPostData: { text: 'clean text' }, needsCleaning: false } })
  await nextTurn()

  assert.equal(bodies[0].needsCleaning, true)
  assert.equal(bodies[1].needsCleaning, false)
})
