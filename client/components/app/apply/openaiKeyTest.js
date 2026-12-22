export const OPENAI_KEY_TEST_ACTION = 'testOpenAiApiKey'
export const OPENAI_KEY_TEST_TIMEOUT_MS = 15000

export const OPENAI_KEY_TEST_STATUSES = Object.freeze({
  TESTING: 'testing',
  SUCCESS: 'success',
  EMPTY: 'empty',
  UNAUTHORIZED: '401',
  FORBIDDEN: '403',
  RATE_LIMITED: '429',
  SERVER_ERROR: '5xx',
  NETWORK_ERROR: 'network-error',
  CHANGED_DURING_TEST: 'changed-during-test',
})

const openAiKeyTestMessages = {
  [OPENAI_KEY_TEST_STATUSES.TESTING]: 'Testing OpenAI API key...',
  [OPENAI_KEY_TEST_STATUSES.SUCCESS]: 'Confirmed: this key can reach OpenAI models.',
  [OPENAI_KEY_TEST_STATUSES.EMPTY]: 'Enter an OpenAI API key before testing.',
  [OPENAI_KEY_TEST_STATUSES.UNAUTHORIZED]: 'OpenAI returned 401. Check that the key is correct.',
  [OPENAI_KEY_TEST_STATUSES.FORBIDDEN]: 'OpenAI returned 403. This key is not allowed to list models.',
  [OPENAI_KEY_TEST_STATUSES.RATE_LIMITED]: 'OpenAI returned 429. Try again after the rate limit clears.',
  [OPENAI_KEY_TEST_STATUSES.SERVER_ERROR]: 'OpenAI returned a server error. Try again shortly.',
  [OPENAI_KEY_TEST_STATUSES.NETWORK_ERROR]: 'OpenAI timed out or could not be reached. Check your connection and try again.',
  [OPENAI_KEY_TEST_STATUSES.CHANGED_DURING_TEST]: 'The key changed while the test was running. Test the current value again.',
}

export function hasOpenAiKeyForTest(value) {
  return typeof value === 'string' && value.trim().length > 0
}

export function createOpenAiKeyTestMessage(apiKey, timeoutMs = OPENAI_KEY_TEST_TIMEOUT_MS) {
  return {
    toSwAction: OPENAI_KEY_TEST_ACTION,
    apiKey,
    timeoutMs,
  }
}

export function classifyOpenAiKeyTestStatus({ attemptedKey, currentKey, response } = {}) {
  if (!hasOpenAiKeyForTest(attemptedKey)) return OPENAI_KEY_TEST_STATUSES.EMPTY
  if (typeof currentKey === 'string' && currentKey !== attemptedKey) {
    return OPENAI_KEY_TEST_STATUSES.CHANGED_DURING_TEST
  }
  if (!response || response.error || response.errorType) return OPENAI_KEY_TEST_STATUSES.NETWORK_ERROR
  if (response.ok) return OPENAI_KEY_TEST_STATUSES.SUCCESS

  const status = Number(response.status)
  if (status === 401) return OPENAI_KEY_TEST_STATUSES.UNAUTHORIZED
  if (status === 403) return OPENAI_KEY_TEST_STATUSES.FORBIDDEN
  if (status === 429) return OPENAI_KEY_TEST_STATUSES.RATE_LIMITED
  if (status >= 500 && status <= 599) return OPENAI_KEY_TEST_STATUSES.SERVER_ERROR
  return OPENAI_KEY_TEST_STATUSES.NETWORK_ERROR
}

export function getOpenAiKeyTestStatusMessage(status) {
  return openAiKeyTestMessages[status] || ''
}
