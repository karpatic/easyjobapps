import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { isExtension, readProfile, readProfiles, writeProfile } from '../workspace/extension.js'
import { ACTIVE_PROFILE_KEY, PROFILES_KEY, scopedProfileStorageKey } from '../client/profile_storage.js'

// Process queued requests like IndexedDB, commit all stores together.
function memoryTables(data) {
  return {
    open() {
      const request = {}
      queueMicrotask(() => request.onsuccess({ target: { result: this } }))
      return request
    },
    close() {},
    transaction() {
      let queue = 0,
        aborted = false
      const pending = { ...data }
      function request(fn) {
        const req = {}
        queue++
        queueMicrotask(() => {
          if (aborted) return
          req.result = fn()
          req.onsuccess?.({ target: req })
          if (!--queue && !aborted) {
            for (const key of Object.keys(data)) if (!(key in pending)) delete data[key]
            Object.assign(data, pending)
            tx.oncomplete?.()
          }
        })
        return req
      }
      const tx = {
        objectStore: () => ({
          get: (key) => request(() => pending[key]),
          delete: (key) => request(() => delete pending[key]),
          put: (value, key) => {
            if (this.full && key === 'posts') throw Error('Quota')
            return request(() => (pending[key] = value))
          },
        }),
        abort() {
          aborted = true
          tx.onabort?.()
        },
      }
      return tx
    },
  }
}

function setup(t) {
  const table = (fields, records) =>
    JSON.stringify({
      schema: {
        id: { type: 'INTEGER', primaryKey: true },
        ...Object.fromEntries(['user_id', ...fields].map((k) => [k, { type: 'TEXT' }])),
      },
      records,
    })
  const data = {
    userinfo: table(
      ['title', 'text', 'label'],
      [
        { id: 1, user_id: 'a', label: 'bio', text: 'I like math.' },
        { id: 2, user_id: 'b', label: 'bio', text: 'Other applicant' },
        { id: 3, user_id: 'a', label: 'openaikey', text: 'secretA' },
        { id: 4, user_id: 'a', label: 'applysettings', text: { localAI: { key: 'secretB' } } },
        {
          id: 5,
          user_id: 'a',
          label: 'resumetemplates',
          title: 'One',
          text: JSON.stringify({ text: 'Experience', tailorText: 'secretC' }),
        },
        { id: 6, user_id: 'a', label: 'coverlettertemplates', title: 'Two', text: { text: 'Letter' } },
      ],
    ),
    companies: table(
      ['companyName'],
      [
        { id: 2, user_id: 'b', companyName: 'Other company' },
        { id: 3, user_id: 'a', companyName: 'Fictional employer' },
      ],
    ),
    posts: table(
      ['jobTitle', 'company_id', 'text', 'status', 'link', 'meta'],
      [
        { id: 4, user_id: 'b', company_id: 2, jobTitle: 'Other posting' },
        {
          id: 5,
          user_id: 'a',
          company_id: 3,
          jobTitle: 'Teacher',
          text: 'Math',
          status: 1,
          link: 'https://example.test/x?token=secretD#p',
        },
        { id: 6, user_id: 'a', company_id: 2, jobTitle: 'From elsewhere', link: 'javascript:alert(1)' },
      ],
    ),
  }
  const store = {
    [PROFILES_KEY]: [
      { id: 'a', name: 'Alpha' },
      { id: 'b', name: 'Beta' },
    ],
    [ACTIVE_PROFILE_KEY]: 'b',
    userData: { profileId: 'b', openaikey: 'private' },
    postData: { text: 'Current private job' },
  }
  const local = {
    async get(key) {
      return { [key]: structuredClone(store[key]) }
    },
    async set(changes) {
      if (this.full) throw Error('Quota')
      Object.assign(store, structuredClone(changes))
    },
  }
  const mocked = {
    location: { protocol: 'chrome-extension:' },
    indexedDB: memoryTables(data),
    navigator: { locks: { request: (name, task) => task() } },
    chrome: { storage: { local }, runtime: { id: 'example', getURL: (path) => pathToFileURL(path).href } },
  }
  for (const [name, value] of Object.entries(mocked)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value })
    t.after(() => (old ? Object.defineProperty(globalThis, name, old) : delete globalThis[name]))
  }
  return { local, store, data }
}

test('ordinary browser pages cannot open the extension adapter', async () => {
  assert.equal(isExtension(), false)
  await assert.rejects(readProfiles(), /extension/)
})

test('reads only selected profile, text templates and safe job fields without touching mirrored credentials', async (t) => {
  const { store, data } = setup(t)
  const before = structuredClone({ store, data })
  assert.equal(isExtension(), true)
  assert.deepEqual(await readProfiles(), [
    { id: 'a', label: 'Alpha' },
    { id: 'b', label: 'Beta' },
  ])
  await assert.rejects(readProfile('absent'), /existing/)
  const profile = await readProfile('a')
  assert.deepEqual(profile.fields, {
    bio: 'I like math.',
    'Resume · One': 'Experience',
    'Cover letter · Two': 'Letter',
  })
  assert.equal(profile.applications['post-5'].url, 'https://example.test/x')
  assert.equal(profile.applications['post-6'].url, '')
  assert.equal(profile.applications['post-6'].company, '')
  assert.doesNotMatch(JSON.stringify(profile), /secret|Other|private/)
  assert.deepEqual({ store, data }, before)
})

test('copy creates an independent local applicant, preserves originals and never activates a new profile', async (t) => {
  const { store } = setup(t)
  const before = structuredClone(store)
  const profile = await readProfile('a')
  const copy = structuredClone(profile)
  copy.fields.name = 'Alex'
  copy.fields.email = 'alex@example.test'
  copy.skills.python = 'Python'
  copy.documents.cv = { name: 'CV.pdf', mime: 'application/pdf', data: btoa('%PDF-fixture') }
  copy.settings = { secret: 'must stay local' }
  const created = await writeProfile('Alpha', copy)
  assert.equal(created.label, 'Alpha (2)')
  assert.match(created.id, /^profile-/)
  for (const key of [ACTIVE_PROFILE_KEY, 'userData', 'postData']) assert.deepEqual(store[key], before[key])
  assert.deepEqual(store[PROFILES_KEY].slice(0, 2), before[PROFILES_KEY])
  assert.deepEqual(await readProfile('a'), profile)
  assert.equal(store[scopedProfileStorageKey(created.id, 'userData')].editorData.resume.text, 'Experience')
  assert.equal(store[scopedProfileStorageKey(created.id, 'userData')].editorData.resume.template, 'Expanded')
  const after = await readProfile(created.id)
  for (const field of ['fields', 'skills', 'documents']) assert.deepEqual(after[field], copy[field])
  assert.deepEqual(Object.values(after.applications), Object.values(copy.applications))
  assert.doesNotMatch(JSON.stringify(after), /must stay local|private/)
})

test('reject credential-bearing free text and roll back either IndexedDB or Chrome storage failure', async (t) => {
  const { data, store, local } = setup(t)
  const before = structuredClone({ data, store })
  await assert.rejects(writeProfile('Bad', { fields: { bio: 'api key: pretend' } }), /credentials/)
  await assert.rejects(writeProfile('Bad', { fields: { password: 'pretend' } }), /Credentials/)
  globalThis.indexedDB.full = true
  await assert.rejects(writeProfile('Fail', { fields: { bio: 'Test' } }))
  assert.deepEqual({ data, store }, before)
  globalThis.indexedDB.full = false
  local.full = true
  await assert.rejects(
    writeProfile('Fail', {
      fields: { bio: 'Test' },
      documents: { cv: { name: 'Test.pdf', mime: 'application/pdf', data: btoa('%PDF-test') } },
    }),
    /storage/,
  )
  assert.deepEqual({ data, store }, before)
})

test('extracts familiar contact lines and keeps unrecognized bio text', async (t) => {
  const { data } = setup(t)
  const table = JSON.parse(data.userinfo)
  table.records[0].text =
    'First Name: Alex\nLast Name: Student\nEmail Address: alex@example.test\nCity: Annapolis\nState: MD\nPhone: 555-0100\nOther text'
  data.userinfo = JSON.stringify(table)
  const { fields } = await readProfile('a')
  assert.equal(fields.name, 'Alex Student')
  assert.equal(fields.email, 'alex@example.test')
  assert.equal(fields.location, 'Annapolis, MD')
  assert.equal(fields.phone, '555-0100')
  assert.equal(fields.bio, 'Other text')
})
