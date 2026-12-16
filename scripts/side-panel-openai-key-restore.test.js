import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = (file) => readFileSync(file, 'utf8')

function createRequest() {
  return {}
}

function createMemoryIndexedDb() {
  const databases = new Map()

  const createDbHandle = (databaseRecord) => ({
    objectStoreNames: {
      contains: (storeName) => databaseRecord.stores.has(storeName),
    },
    createObjectStore: (storeName) => {
      if (!databaseRecord.stores.has(storeName)) databaseRecord.stores.set(storeName, new Map())
    },
    transaction: (storeName) => ({
      objectStore: () => ({
        get: (key) => {
          const request = createRequest()
          queueMicrotask(() => {
            request.result = databaseRecord.stores.get(storeName)?.get(key)
            request.onsuccess?.({ target: request })
          })
          return request
        },
        put: (value, key) => {
          const request = createRequest()
          queueMicrotask(() => {
            databaseRecord.stores.get(storeName).set(key, value)
            request.result = key
            request.onsuccess?.({ target: request })
          })
          return request
        },
      }),
    }),
  })

  return {
    databases: async () => [...databases.keys()].map((name) => ({ name })),
    open: (name) => {
      const request = createRequest()
      queueMicrotask(() => {
        let databaseRecord = databases.get(name)
        const isNew = !databaseRecord
        if (!databaseRecord) {
          databaseRecord = { stores: new Map() }
          databases.set(name, databaseRecord)
        }
        const db = createDbHandle(databaseRecord)
        request.result = db
        if (isNew) request.onupgradeneeded?.({ target: { result: db } })
        request.onsuccess?.({ target: { result: db } })
      })
      return request
    },
  }
}

function installBrowserHarness() {
  const storage = new Map()
  globalThis.indexedDB = createMemoryIndexedDb()
  globalThis.localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
  }
  globalThis.document = {
    getElementById: () => ({
      classList: { add: () => {}, remove: () => {} },
      innerText: '',
    }),
  }
  globalThis.window = {
    origin: 'chrome-extension://free-job-apps-test',
    location: { origin: 'chrome-extension://free-job-apps-test' },
    loading: { style: { display: 'none' } },
    userData: { username: 'local' },
  }
}

async function waitForUserInfoTable(getIndexedDbItem) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const raw = await getIndexedDbItem('userinfo')
    if (raw) return JSON.parse(raw)
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  throw new Error('userinfo table was not created')
}

test('reopened side panel restores the OpenAI key from IndexedDB before GPT routes run', async () => {
  installBrowserHarness()
  const requests = []
  globalThis.fetch = async (url, options = {}) => {
    requests.push({ url: String(url), options })
    if (String(url).endsWith('/rsc/compressed.txt')) {
      return { text: async () => 'Applicant: $applicant$' }
    }
    if (String(url) === 'https://api.openai.com/v1/chat/completions') {
      return {
        json: async () => ({
          choices: [{ message: { content: '---\nname: Restored Key\n---' } }],
        }),
      }
    }
    throw new Error(`Unexpected fetch: ${url}`)
  }

  const { route } = await import('../client/router.js')
  const { getIndexedDbItem } = await import('../client/table.js')
  await waitForUserInfoTable(getIndexedDbItem)

  const savedKey = 'sk-reopened-panel-key'
  assert.ok(await route({ openaikey: savedKey }, '/userinfo_update_single'))

  window.userData = { username: 'local', editorData: {} }

  const openaikey = await route(false, '/userinfo_view/openaikey')
  const reopenedUserData = {
    username: 'local',
    editorData: {
      resume: { id: 1, title: 'Resume', template: 'Compressed', text: 'Resume text' },
      coverletter: { id: 2, title: 'Cover Letter', template: 'Compressed', text: 'Cover letter text' },
    },
    openaikey: Array.isArray(openaikey) ? openaikey : [],
  }
  window.userData = reopenedUserData

  assert.equal(reopenedUserData.openaikey[0]?.text, savedKey)

  const result = await route({
    type: 'resume',
    resumeid: 1,
    coverletterid: 2,
    companyid: 1,
    postid: 1,
    editorData: reopenedUserData.editorData,
  }, '/refine_yaml')

  assert.equal(result?.type, 'resume')
  assert.equal(result?.yamlContent, '---\nname: Restored Key\n---')
  assert.equal(
    requests.find(({ url }) => url === 'https://api.openai.com/v1/chat/completions')?.options?.headers?.Authorization,
    `Bearer ${savedKey}`,
  )
})

test('side-panel OpenAI key path does not log raw API key containers or values', () => {
  const sources = [
    read('client/components/app/content_popup.js'),
    read('client/router.js'),
    read('shared/db.js'),
    read('shared/gpt_call.js'),
  ].join('\n')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n')
  const logCalls = sources.match(/console\.(?:log|debug|info|warn|error|group|groupCollapsed)\([^)]*\)/g) || []

  for (const logCall of logCalls) {
    assert.doesNotMatch(logCall, /openaikey|oaikey|apiKey|Authorization|Bearer|Using key|userData|\bval\b|\bvalue\b/i)
  }
})
