import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import {
  OPENAI_KEY_TEST_ACTION,
  OPENAI_KEY_TEST_STATUSES,
  classifyOpenAiKeyTestStatus,
  createOpenAiKeyTestMessage,
  getOpenAiKeyTestStatusMessage,
  hasOpenAiKeyForTest,
} from '../client/components/app/apply/openaiKeyTest.js'

const read = (file) => readFileSync(file, 'utf8')

test('OpenAI key test helper keeps the candidate key exact in the service-worker message', () => {
  const candidateKey = '  sk-current-field-value  '

  assert.deepEqual(createOpenAiKeyTestMessage(candidateKey, 1234), {
    toSwAction: OPENAI_KEY_TEST_ACTION,
    apiKey: candidateKey,
    timeoutMs: 1234,
  })
})

test('OpenAI key test helper detects empty field values', () => {
  assert.equal(hasOpenAiKeyForTest('sk-test'), true)
  assert.equal(hasOpenAiKeyForTest(''), false)
  assert.equal(hasOpenAiKeyForTest('   '), false)
  assert.equal(hasOpenAiKeyForTest(null), false)
})

test('OpenAI key test helper classifies service-worker results for each user-facing state', () => {
  const cases = [
    { attemptedKey: '', currentKey: '', response: { ok: true, status: 200 }, expected: OPENAI_KEY_TEST_STATUSES.EMPTY },
    { attemptedKey: '   ', currentKey: '   ', response: { ok: true, status: 200 }, expected: OPENAI_KEY_TEST_STATUSES.EMPTY },
    { attemptedKey: 'sk-old', currentKey: 'sk-new', response: { ok: true, status: 200 }, expected: OPENAI_KEY_TEST_STATUSES.CHANGED_DURING_TEST },
    { attemptedKey: 'sk-test', currentKey: 'sk-test', response: { ok: true, status: 200 }, expected: OPENAI_KEY_TEST_STATUSES.SUCCESS },
    { attemptedKey: 'sk-test', currentKey: 'sk-test', response: { ok: false, status: 401 }, expected: OPENAI_KEY_TEST_STATUSES.UNAUTHORIZED },
    { attemptedKey: 'sk-test', currentKey: 'sk-test', response: { ok: false, status: 403 }, expected: OPENAI_KEY_TEST_STATUSES.FORBIDDEN },
    { attemptedKey: 'sk-test', currentKey: 'sk-test', response: { ok: false, status: 429 }, expected: OPENAI_KEY_TEST_STATUSES.RATE_LIMITED },
    { attemptedKey: 'sk-test', currentKey: 'sk-test', response: { ok: false, status: 500 }, expected: OPENAI_KEY_TEST_STATUSES.SERVER_ERROR },
    { attemptedKey: 'sk-test', currentKey: 'sk-test', response: { ok: false, status: 503 }, expected: OPENAI_KEY_TEST_STATUSES.SERVER_ERROR },
    { attemptedKey: 'sk-test', currentKey: 'sk-test', response: { errorType: 'timeout' }, expected: OPENAI_KEY_TEST_STATUSES.NETWORK_ERROR },
    { attemptedKey: 'sk-test', currentKey: 'sk-test', response: { errorType: 'network' }, expected: OPENAI_KEY_TEST_STATUSES.NETWORK_ERROR },
    { attemptedKey: 'sk-test', currentKey: 'sk-test', response: { ok: false, status: 418 }, expected: OPENAI_KEY_TEST_STATUSES.NETWORK_ERROR },
  ]

  for (const { expected, ...input } of cases) {
    assert.equal(classifyOpenAiKeyTestStatus(input), expected)
  }
})

test('OpenAI key test helper has live-region copy for every status', () => {
  for (const status of Object.values(OPENAI_KEY_TEST_STATUSES)) {
    assert.notEqual(getOpenAiKeyTestStatusMessage(status), '', status)
  }
})

test('settings UI wires the current password field value through the service worker', () => {
  const settingsSource = read('client/components/app/apply/App_Apply_Tab_Settings.js')

  assert.match(settingsSource, /type="password"/)
  assert.match(settingsSource, /const candidateKey = latestOpenAiKeyRef\.current/)
  assert.match(settingsSource, /chromeApi\.runtime\.sendMessage\(createOpenAiKeyTestMessage\(candidateKey, OPENAI_KEY_TEST_TIMEOUT_MS\)\)/)
  assert.match(settingsSource, /role="status"/)
  assert.match(settingsSource, /aria-live="polite"/)
  assert.match(settingsSource, /disabled=\{openAiKeyTestRunning\}/)
  assert.doesNotMatch(settingsSource, /\bfetch\(/)
})

test('service worker allows only the models endpoint needed for the key test', () => {
  const serviceWorkerSource = read('client/components/service-worker.js')
  const manifest = JSON.parse(read('manifest.json'))
  const testActionSource = serviceWorkerSource
    .split('async function testOpenAiApiKey(req) {')[1]
    ?.split('const fetchData = async (req) => {')[0]

  assert.ok(testActionSource)
  assert.match(serviceWorkerSource, /const OPENAI_MODELS_URL = 'https:\/\/api\.openai\.com\/v1\/models'/)
  assert.match(serviceWorkerSource, /parsed\.pathname === '\/v1\/models' && parsed\.search === ''/)
  assert.match(serviceWorkerSource, /else if \(action == 'testOpenAiApiKey'\)/)
  assert.match(testActionSource, /fetchWithTimeout\(OPENAI_MODELS_URL/)
  assert.match(testActionSource, /method: 'GET'/)
  assert.match(testActionSource, /Authorization: `Bearer \$\{key\}`/)
  assert.doesNotMatch(testActionSource, /chat\/completions|max_completion_tokens|max_tokens|messages|prompt|completion/i)
  assert.doesNotMatch(testActionSource, /console\./)
  assert.equal(manifest.host_permissions.includes('https://api.openai.com/v1/models'), true)
})

test('OpenAI key test sources do not add key or Authorization logging', () => {
  const sources = [
    read('client/components/app/apply/App_Apply_Tab_Settings.js'),
    read('client/components/service-worker.js'),
  ].join('\n')
  const logCalls = sources.match(/console\.(?:log|debug|info|warn|error)\([^)]*\)/g) || []

  for (const logCall of logCalls) {
    assert.doesNotMatch(logCall, /apiKey|Authorization|Bearer|openaikey|localOpenAiKey|headers/i)
  }
})
