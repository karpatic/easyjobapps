import assert from 'node:assert/strict'
import test from 'node:test'
import { emptyPortable, readPortable, writePortable } from '../miniapp/portable.js'
import { applyPortableProfile, buildPortableProfile, validatePortableProfile } from '../client/components/app/local-folder-sync.js'

const apiKey = 'sk-proj-' + 'A'.repeat(35)
const botToken = '123456:' + 'B'.repeat(35)
const models = { order: ['gpt-4.1', 'o3'], primary: { chat: 'o3' } }

test('a Chrome export round-trips as editable v1 data without credentials or device fields', () => {
  const settings = { continuousMode: false, aiNotes: 'Ask about location.', models }
  const post = { jobTitle: 'Forester', companyName: 'Example', link: 'https://example.org/jobs?id=2', text: 'Work outside.', resumeText: 'Draft' }
  const resume = { title: 'Main', text: 'Sample résumé', template: 'Advanced', latexText: 'Example', tailor: true, tailorText: 'Use bullets.' }
  const source = buildPortableProfile({
    profileName: 'Sample', bio: [{ text: 'Field experience' }], openaikey: [{ text: apiKey }],
    applySettings: [{ text: settings }],
    resumes: [{ title: 'Main', text: JSON.stringify(resume) }],
    coverletters: [{ title: 'Letter', text: 'Dear team' }],
  }, post, { revision: 3, now: new Date('2025-01-01T00:00:00Z') })
  source.profile.applySettings.localAI = { base: 'http://localhost', key: 'local-only' }
  source.profile.applySettings.models.primary.private = apiKey
  source.profile.resumes[0].text.file = 'hidden attachment'
  source.profile.resumes[0].text.password = 'private password'
  source.profile.telegram = { token: botToken, messages: ['private message'] }
  source.currentApplication.resume64 = 'data:application/pdf;base64,JVBERi0='
  source.currentApplication.authorization = apiKey
  source.session = { token: botToken }
  const original = JSON.stringify(source)
  const clean = readPortable(original)
  assert.deepEqual(clean, readPortable(source))
  assert.deepEqual(clean.profile, {
    username: 'Sample', bio: 'Field experience', applySettings: settings,
    resumes: [{ title: 'Main', text: resume }],
    coverletters: [{ title: 'Letter', text: { title: 'Letter', text: 'Dear team' } }],
  })
  assert.deepEqual(clean.currentApplication, post)
  const raw = writePortable(source)
  const restored = validatePortableProfile(JSON.parse(raw))
  assert.deepEqual(restored.profile, clean.profile)
  assert.equal(Object.hasOwn(restored.profile, 'openaikey'), false)
  assert.equal(restored.revision, 5)
  assert.equal(restored.createdAt, source.createdAt)
  assert.notEqual(restored.updatedAt, source.updatedAt)
  assert.equal(JSON.stringify(source), original)
  assert.doesNotMatch(raw, /telegram|openaikey|localAI|local-only|private|attachment|session|resume64|JVBER|sk-proj-/i)
})

test('blank profiles and edited templates remain compatible with the extension', () => {
  const data = emptyPortable('First profile')
  validatePortableProfile(data)
  data.profile.resumes.push({ title: 'Personal', text: { title: 'Old', text: 'Revised' } })
  const edited = validatePortableProfile(JSON.parse(writePortable(data)))
  assert.equal(edited.profile.resumes[0].text.title, 'Personal')
  assert.equal(edited.profile.resumes[0].text.text, 'Revised')
  assert.deepEqual(edited.currentApplication, {})
  assert.deepEqual(edited.profile.applySettings, {})
})

test('an edited transfer imports into Chrome without changing either saved key or the active profile identity', async () => {
  const { defaultModel, settings } = globalThis.FreeJobModels
  const hosted = settings({ order: [defaultModel, 'o3'], primary: { docs: defaultModel, chat: 'o3' } })
  assert.ok(hosted)
  const source = buildPortableProfile({
    profileName: 'Export', openaikey: [{ text: apiKey }],
    applySettings: [{ text: JSON.stringify({ models: hosted, continuousMode: false }) }],
    resumes: [{ title: 'Main', text: JSON.stringify({
      id: 7, title: 'Main', text: 'First draft', tailor: true, tailorText: 'Short', template: 'Expanded',
    }) }],
    coverletters: [{ title: 'Letter', text: 'Hello' }],
  }, { companyName: 'Example', text: 'Job description' })
  const edited = readPortable(JSON.stringify(source))
  edited.profile.bio = 'New bio'
  edited.profile.resumes[0].text.text = 'Revised résumé'
  edited.profile.coverletters[0].text.text = 'Revised letter'
  edited.currentApplication.jobTitle = 'New job'

  const localAI = { base: 'http://127.0.0.1:8081/v1', key: 'destination-local', models: { order: ['local-model'] } }
  const destination = {
    profileId: 'destination', openaikey: [{ text: 'destination-hosted' }],
    applySettings: [{ text: JSON.stringify({ localAI }) }],
    resumes: [{ id: 42, title: 'Main', text: 'Previous résumé' }], coverletters: [],
  }
  const tables = { resumetemplates: structuredClone(destination.resumes), coverlettertemplates: [] }
  const route = async (body, endpoint) => {
    if (endpoint === '/userinfo_update_single') {
      assert.equal(Object.hasOwn(body, 'openaikey'), false)
      const [[label, text]] = Object.entries(body)
      tables[label] = [{ text }]
      return true
    }
    if (endpoint.startsWith('/userinfo_view/')) return tables[endpoint.split('/').at(-1)]
    if (endpoint === '/userinfo_upload') {
      const row = { id: 43, title: body.title, text: body.text }
      tables[body.label].push(row)
      return row
    }
    assert.equal(endpoint, '/userinfo_update')
    tables[body.label].find(row => row.id === body.userinfoid).text = body.text
    return true
  }
  let user, job
  await applyPortableProfile(JSON.parse(writePortable(edited)), destination, {
    route, setUserData: value => { user = value }, setPostData: value => { job = value },
  })
  assert.equal(user.profileId, destination.profileId)
  assert.equal(user.openaikey[0].text, 'destination-hosted')
  assert.deepEqual(user.applySettings[0].text, { localAI, models: hosted, continuousMode: false })
  assert.equal(user.bio[0].text, 'New bio')
  assert.equal(user.editorData.resume.id, 42)
  assert.equal(user.editorData.resume.text, 'Revised résumé')
  assert.equal(user.editorData.resume.tailor, true)
  assert.equal(user.editorData.coverletter.id, 43)
  assert.equal(user.editorData.coverletter.text, 'Revised letter')
  assert.deepEqual(job, { companyName: 'Example', text: 'Job description', jobTitle: 'New job' })
})

test('credentials in transferred text, URL parameters or documents fail without echoing sensitive content', () => {
  const data = emptyPortable()
  for (const secret of [
    apiKey, botToken, 'Bearer ' + 'X'.repeat(30), 'ghp_' + 'A'.repeat(30),
    'password=not-for-export', '{"openaikey":"do-not-send"}', 'https://example.org/job?key=secret',
    '-----BEGIN PRIVATE KEY-----', 'data:application/pdf;base64,JVBERi0=',
  ]) {
    data.profile.bio = 'About me ' + secret
    for (const fn of [readPortable, writePortable]) {
      assert.throws(() => fn(data), error => /credentials/.test(error.message) && !error.message.includes(secret))
    }
  }
  const fresh = emptyPortable()
  fresh.profile.coverletters.push({ title: 'A', text: { text: 'Hello', tailorText: apiKey } })
  assert.throws(() => writePortable(fresh), /credentials/)
  const job = emptyPortable()
  job.currentApplication.link = 'https://example.org/job?access%5Ftoken=unsafe'
  assert.throws(() => readPortable(job), /credentials/)
  assert.throws(() => readPortable('{' + apiKey), error => !error.message.includes(apiKey))
})

test('unsupported types, invalid structure, unsafe links and oversized transfers fail closed', () => {
  const data = emptyPortable()
  const profile = fields => ({ ...data, profile: { ...data.profile, ...fields } })
  const item = { title: 'Same', text: { text: 'Test' } }
  for (const input of [
    null, 'null', '[]', {}, { ...data, format: 'other' }, { ...data, schemaVersion: 2 },
    { ...data, revision: 0 }, { ...data, createdAt: 'bad-date' },
    { ...data, currentApplication: { link: 'javascript:void(0)' } },
    { ...data, currentApplication: { text: { nested: true } } },
    profile({ bio: false }), profile({ applySettings: [] }),
    profile({ applySettings: { continuousMode: 'true' } }),
    profile({ applySettings: { models: { order: ['http://localhost'] } } }),
    profile({ resumes: [item, item] }), profile({ coverletters: [{ title: 'A', text: { text: [] } }] }),
    profile({ applySettings: JSON.parse('{"__proto__":{"unsafe":true}}') }),
  ]) assert.throws(() => readPortable(input), /Invalid/)
  assert.throws(() => readPortable('💻'.repeat(530000)), /2 MiB/)
  assert.throws(() => writePortable({ ...data, extra: 'x'.repeat(2100000) }), /2 MiB/)
})
