import assert from 'node:assert/strict'
import test from 'node:test'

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

async function createTables(queryDb) {
  await queryDb(`CREATE TABLE IF NOT EXISTS userinfo (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT,
    title TEXT,
    label TEXT,
    user_id TEXT
  )`)
  await queryDb(`CREATE TABLE IF NOT EXISTS companies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    companyName TEXT,
    user_id TEXT
  )`)
  await queryDb(`CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT,
    jobTitle TEXT,
    user_id TEXT,
    company_id INTEGER
  )`)
  await queryDb(`CREATE TABLE IF NOT EXISTS junk (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT,
    user_id TEXT
  )`)
  await queryDb(`CREATE TABLE IF NOT EXISTS sitemaps (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    link TEXT,
    user_id TEXT,
    company_id INTEGER
  )`)
  await queryDb(`CREATE TABLE IF NOT EXISTS extracts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT,
    user_id TEXT,
    company_id INTEGER,
    post_id INTEGER
  )`)
}

test('deleting a local profile removes only that profile workspace from SQL-shaped tables', async () => {
  globalThis.indexedDB = createMemoryIndexedDb()
  const { queryDb } = await import('../shared/queryDb.js')
  const { deleteProfileRecords } = await import('../shared/profile_db.js')
  await createTables(queryDb)
  const { db } = await import('../shared/db.js')

  const postIds = {}

  for (const profileId of ['profile-a', 'profile-b']) {
    await queryDb('INSERT INTO userinfo (text, title, label, user_id) VALUES (?, ?, ?, ?)', [`bio-${profileId}`, 'bio', 'bio', profileId])
    const company = await queryDb('INSERT INTO companies (companyName, user_id) VALUES (?, ?)', [`Company ${profileId}`, profileId])
    const post = await queryDb('INSERT INTO posts (text, jobTitle, user_id, company_id) VALUES (?, ?, ?, ?)', [`Post ${profileId}`, `Job ${profileId}`, profileId, company.id])
    postIds[profileId] = post.id
    await queryDb('INSERT INTO junk (text, user_id) VALUES (?, ?)', [`Junk ${profileId}`, profileId])
    await queryDb('INSERT INTO sitemaps (link, user_id, company_id) VALUES (?, ?, ?)', [`https://example.test/${profileId}`, profileId, company.id])
    await queryDb('INSERT INTO extracts (text, user_id, company_id, post_id) VALUES (?, ?, ?, ?)', [`Extract ${profileId}`, profileId, company.id, post.id])
  }

  const wrongProfileUpdate = await db.post_update({
    postId: postIds['profile-a'],
    postText: 'Cross-profile overwrite',
    user_id: 'profile-b',
  })
  assert.equal(wrongProfileUpdate.status, 'failure')
  assert.equal(
    (await queryDb('SELECT * FROM posts WHERE id = ? AND user_id = ?', [postIds['profile-a'], 'profile-a']))[0].text,
    'Post profile-a',
  )

  const ownProfileUpdate = await db.post_update({
    postId: postIds['profile-b'],
    postText: 'Updated profile-b post',
    user_id: 'profile-b',
  })
  assert.equal(ownProfileUpdate.status, 'success')
  assert.equal(ownProfileUpdate.data.text, 'Updated profile-b post')

  await deleteProfileRecords('profile-a')

  for (const table of ['userinfo', 'companies', 'posts', 'junk', 'sitemaps', 'extracts']) {
    assert.deepEqual(await queryDb(`SELECT * FROM ${table} WHERE user_id = ?`, ['profile-a']), [], table)
    assert.equal((await queryDb(`SELECT * FROM ${table} WHERE user_id = ?`, ['profile-b'])).length, 1, table)
  }
})
