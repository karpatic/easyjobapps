import assert from 'node:assert/strict'
import test from 'node:test'
import { SQLDatabase } from '../client/table.js'
import { ensureProfileState, saveProfilePostData } from '../client/profile_storage.js'
import { JOB_FILE_BYTES, parseJobFile } from '../shared/job_transfer.js'
import { queryDb, saveImportedJob } from '../shared/queryDb.js'

const job = { companyName: 'Example Co', jobTitle: 'Tester', text: 'Check\nresults.', link: 'https://example.test/jobs/1' }
const file = { format: 'free-job-apps-job', version: 1, job }
const parse = (fields) => parseJobFile(JSON.stringify({ ...file, job: { ...job, ...fields } }))

test('job-only file accepts the four reviewed fields and only clean HTTPS links', () => {
  assert.deepEqual(parse({ companyName: ' Example Co ' }), job)
  const link = job.link + '?gh_jid=234'
  assert.deepEqual(parse({ link }), { ...job, link })
  for (const bad of [
    'http://example.test/', '/jobs/1', 'javascript:alert(1)', 'https://user:pw@example.test/',
    'https://@example.test/', 'https:///example.test/', 'https://example.test\\@elsewhere.test/',
    ...['#', '#ref', '?', '?utm=1', '?gh_jid=1&token=2', '?gh_jid=1a', '?GH_JID=2',
      '?gh_jid=1&gh_jid=2', '%3Ftoken=2', '/%0D', 'a b'].map(end => job.link + end),
  ]) assert.throws(() => parse({ link: bad }), /HTTPS/)
})

test('rejects profile backups, extra fields, wrong types and invalid lengths before import', () => {
  for (const invalid of [null, [], { ...file, profile: {} }, { ...file, version: '1' }, { ...file, format: 'profile' }])
    assert.throws(() => parseJobFile(JSON.stringify(invalid)))
  for (const key of ['id', 'company_id', 'user_id', 'openaikey', 'resume', 'draft', '__proto__'])
    assert.throws(() => parse({ [key]: 'not a job field' }))
  for (const key of Object.keys(job))
    for (const value of [undefined, 1, {}, [], '', '  ', 'abc\u0000', 'abc\u202e']) assert.throws(() => parse({ [key]: value }))
  assert.throws(() => parseJobFile('{"private":"invalid"'), /^Error: Choose a valid JSON job file\.$/)
  assert.throws(() => parse({ companyName: 'a'.repeat(301) }))
  assert.throws(() => parse({ jobTitle: 'a'.repeat(301) }))
  assert.throws(() => parse({ text: 'a'.repeat(60001) }))
  assert.equal(parse({ text: 'a'.repeat(60000) }).text.length, 60000)
  const raw = JSON.stringify({ ...file, job: { ...job, text: '漢'.repeat(60000) } })
  const atLimit = raw.padEnd(raw.length + JOB_FILE_BYTES - Buffer.byteLength(raw))
  assert.equal(parseJobFile(atLimit).text.length, 60000)
  assert.throws(() => parseJobFile(atLimit + ' '), /256 KiB/)
})

// Simulate queued requests and a commit or rollback of the whole object store.
function memoryDb(data) {
  const database = {
    close() {},
    transaction() {
      const pending = { ...data }
      let count = 0, aborted = false
      const queue = (run) => {
        const request = {}
        count++
        queueMicrotask(() => {
          if (aborted) return
          request.result = run()
          request.onsuccess?.({ target: request })
          if (!--count && !aborted) {
            Object.assign(data, pending)
            tx.oncomplete?.()
          }
        })
        return request
      }
      const tx = {
        objectStore: () => ({
          get: key => queue(() => pending[key]),
          put(value, key) {
            if (key === 'posts' && database.full) throw new Error('quota')
            return queue(() => { pending[key] = value })
          },
        }),
        abort() { aborted = true; tx.onabort?.() },
      }
      return tx
    },
    open() {
      const request = {}
      queueMicrotask(() => request.onsuccess({ target: { result: database } }))
      return request
    },
  }
  return database
}

test('import appends to fresh profile-scoped tables and survives reload without old drafts', async (t) => {
  const data = { userinfo: JSON.stringify({ schema: {}, records: [{ label: 'untouched', value: 'synthetic applicant' }] }) }
  globalThis.indexedDB = memoryDb(data)
  t.after(() => { delete globalThis.indexedDB })
  const id = { type: 'INTEGER', primaryKey: true }, text = { type: 'TEXT' }
  const company = { id: 4, user_id: 'other', companyName: job.companyName }
  const previous = { id: 7, user_id: 'local', text: 'Original', resume: 'Existing resume' }
  data.companies = JSON.stringify({ schema: { id, user_id: text, companyName: text }, records: [company] })
  const schema = { id, user_id: text, company_id: { type: 'INTEGER' }, jobTitle: text, text, link: text, resume: text }
  data.posts = JSON.stringify({ schema, records: [] })
  const select = 'SELECT * FROM posts WHERE id = ? AND user_id = ?'
  await queryDb(select, [7, 'local']) // this panel now has a cached empty table
  data.posts = JSON.stringify({ schema, records: [previous] }) // another panel saved a job
  const initial = { ...data }
  for (const switchAt of [1, 2, 3]) {
    let checks = 0
    await assert.rejects(saveImportedJob(job, 'local', () => ++checks < switchAt))
    assert.deepEqual(data, initial)
  }
  indexedDB.full = true
  await assert.rejects(saveImportedJob(job, 'local', () => true))
  assert.deepEqual(data, initial)
  indexedDB.full = false
  const post = await saveImportedJob(job, 'local', () => true)
  assert.deepEqual(post, { ...job, id: 8, company_id: 5, user_id: 'local' })
  assert.equal((await queryDb(select, [8, 'local']))[0].link, job.link)
  const fresh = new SQLDatabase()
  assert.deepEqual(await fresh.parseQuery(select, [8, 'other']), [])
  assert.equal((await fresh.parseQuery(select, [8, 'local']))[0].text, job.text)
  const { db } = await import('../shared/db.js')
  assert.equal((await db.post_view({ id: post.id, user_id: 'local' })).data.companyName, job.companyName)
  assert.equal((await db.post_update({ postId: post.id, user_id: 'local', postText: 'Updated' })).data.text, 'Updated')
  const second = await saveImportedJob(job, 'local', () => true)
  assert.equal(second.company_id, 5)
  assert.equal(second.id, 9)
  assert.deepEqual(JSON.parse(data.companies).records, [company, { ...company, id: 5, user_id: 'local' }])
  assert.deepEqual(JSON.parse(data.posts).records[0], previous)
  assert.equal(data.userinfo, initial.userinfo)

  const mirror = new Map([['postData', previous], ['userData', { editorData: { resume: 'Template' } }]])
  const storage = { get: key => mirror.get(key), set: (key, value) => mirror.set(key, value) }
  const before = await ensureProfileState(storage)
  await saveProfilePostData(storage, 'local', post)
  const after = await ensureProfileState(storage)
  assert.deepEqual(after.userData, before.userData)
  assert.deepEqual(after.postData, { ...job, id: 8, company_id: 5 })
})
