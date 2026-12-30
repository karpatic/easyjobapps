import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import {
  ExternalFileChangedError,
  MissingConnectedProfileFileError,
  applyPortableProfile,
  buildPortableProfile,
  createFolderObserver,
  findProfileName,
  migrateProfileFile,
  profileFilename,
  pdfFilename,
  pushPortableProfilePackage,
  readConnectedProfileText,
  sha256,
  validatePortableProfile,
  writeDocumentAssets,
  writePdfAssets,
  writeProfileSafely,
} from '../client/components/app/local-folder-sync.js'

class MemoryFileHandle {
  constructor(name) {
    this.name = name
    this.contents = ''
  }

  async getFile() {
    const contents = this.contents
    return {
      text: async () => typeof contents === 'string' ? contents : contents.text(),
      arrayBuffer: async () => typeof contents === 'string'
        ? new TextEncoder().encode(contents).buffer
        : contents.arrayBuffer(),
    }
  }

  async createWritable() {
    return {
      write: async (contents) => {
        this.contents = contents
      },
      close: async () => {},
    }
  }
}

class MemoryDirectoryHandle {
  constructor(name = 'Free Job Apps') {
    this.name = name
    this.files = new Map()
  }

  async getFileHandle(name, options = {}) {
    if (!this.files.has(name)) {
      if (!options.create) throw new DOMException('Missing file', 'NotFoundError')
      this.files.set(name, new MemoryFileHandle(name))
    }
    return this.files.get(name)
  }

  async *values() {
    for (const file of this.files.values()) yield { ...file, kind: 'file' }
  }

  async removeEntry(name) {
    if (!this.files.delete(name)) throw new DOMException('Missing file', 'NotFoundError')
  }
}

const date = new Date(2026, 6, 16, 12)

function userData() {
  return {
    username: 'Carlos',
    jwt: 'do-not-export',
    openaikey: [{ text: 'portable-api-key' }],
    creditsBought: '10',
    applySettings: [{ text: { continuousMode: true } }],
    bio: [{ text: 'Bio text' }],
    resumes: [{ id: 7, title: 'Main Resume', text: JSON.stringify({ id: 7, title: 'Main Resume', template: 'Expanded' }) }],
    coverletters: [{ id: 9, title: 'Main Cover Letter', text: JSON.stringify({ id: 9, title: 'Main Cover Letter', template: 'Expanded' }) }],
  }
}

test('a linked job cannot turn into a shared job or export generated files through a profile folder', async () => {
  const request = { workspaceRequest: { profileId: 'first', requestId: 'one' } }
  for (const meta of [request, JSON.stringify(request)]) {
    const directory = new MemoryDirectoryHandle()
    const linked = {
      meta, companyName: 'Sample', jobTitle: 'Tester', text: 'Private notes', link: 'https://example.org/jobs/1',
      resumeText: 'Private draft', resume64: 'data:application/pdf;base64,JVBERi0xLjQgcmVzdW1l',
    }
    await pushPortableProfilePackage(directory, {}, userData(), linked, { now: date })
    const profile = await directory.files.get(profileFilename()).getFile()
    const imported = validatePortableProfile(JSON.parse(await profile.text()))
    assert.deepEqual(imported.currentApplication, {})
    assert.equal(imported.profile.bio, 'Bio text')
    assert.equal([...directory.files.keys()].some(name => name.endsWith('.pdf')), false)
  }
})

test('portable profile preserves the API key and application data without exporting session credentials or database ids', () => {
  const stored = userData()
  stored.applySettings[0].text.localAI = { base: 'http://localhost:8081/v1', key: 'device-only' }
  const profile = buildPortableProfile(stored, {
    id: 42,
    user_id: 12,
    companyName: 'Acme',
    jobTitle: 'Engineer',
    meta: { internal: true },
    status: 'working',
    resume64: 'data:application/pdf;base64,JVBERi0xLjQgcmVzdW1l',
  }, { now: date, revision: 3 })

  assert.equal(profile.format, 'free-job-apps-profile')
  assert.equal(profile.schemaVersion, 1)
  assert.equal(profile.revision, 4)
  assert.equal(profile.profile.username, 'Carlos')
  assert.deepEqual(profile.profile.applySettings, { continuousMode: true })
  assert.equal(profile.profile.bio, 'Bio text')
  assert.deepEqual(profile.profile.resumes, [{ title: 'Main Resume', text: { title: 'Main Resume', template: 'Expanded' } }])
  assert.equal('resume64' in profile.currentApplication, false)
  assert.equal('coverletter64' in profile.currentApplication, false)
  assert.equal('id' in profile.currentApplication, false)
  assert.equal('user_id' in profile.currentApplication, false)
  assert.equal('meta' in profile.currentApplication, false)
  assert.equal('status' in profile.currentApplication, false)
  assert.equal('jwt' in profile.profile, false)
  assert.equal(profile.profile.openaikey, 'portable-api-key')
  assert.equal('creditsBought' in profile.profile, false)
  assert.doesNotMatch(JSON.stringify(profile), /localAI|device-only|localhost/)
})

test('portable profile normalizes stored JSON settings into editable objects', () => {
  const stored = userData()
  stored.applySettings = [{ text: '{"continuousMode":false}' }]
  assert.deepEqual(buildPortableProfile(stored, {}, { now: date }).profile.applySettings, { continuousMode: false })
})

test('profile name is stable while PDF names are date-first and filesystem-safe', () => {
  assert.equal(profileFilename('Carlos / Agent', date), 'free-job-apps-profile.json')
  assert.equal(
    pdfFilename({ id: 42, companyName: 'Acme / Labs', jobTitle: 'Senior: Engineer' }, 'resume', date),
    '2026-07-16_Acme-Labs_Senior-Engineer_42_resume.pdf',
  )
  assert.equal(pdfFilename({ id: '../../escape' }, 'resume', date).includes('../'), false)
})

test('folder connection reuses the newest existing portable profile', async () => {
  const directory = new MemoryDirectoryHandle()
  await directory.getFileHandle('2026-07-14_Carlos_easy-job-apps-profile.json', { create: true })
  await directory.getFileHandle('2026-07-15_Carlos_easy-job-apps-profile.json', { create: true })
  await directory.getFileHandle('2026-07-16_Naomi_easy-job-apps-profile.json', { create: true })
  await directory.getFileHandle('notes.txt', { create: true })

  assert.equal(await findProfileName(directory, null, 'Carlos'), '2026-07-15_Carlos_easy-job-apps-profile.json')
  assert.equal(await findProfileName(directory, '2026-07-14_Carlos_easy-job-apps-profile.json', 'Carlos'), '2026-07-15_Carlos_easy-job-apps-profile.json')
  await directory.getFileHandle('easy-job-apps-profile.json', { create: true })
  assert.equal(await findProfileName(directory, '2026-07-14_Carlos_easy-job-apps-profile.json', 'Carlos'), 'easy-job-apps-profile.json')
  await directory.getFileHandle('free-job-apps-profile.json', { create: true })
  assert.equal(await findProfileName(directory, '2026-07-14_Carlos_easy-job-apps-profile.json', 'Carlos'), 'free-job-apps-profile.json')
})

test('standalone folder sync accepts portable profile usernames from pre-standalone accounts', async () => {
  const profile = buildPortableProfile(userData(), { companyName: 'Acme' }, { now: date })
  const stableDirectory = new MemoryDirectoryHandle()
  const stableWrite = await writeProfileSafely(stableDirectory, profileFilename(), profile)

  const migratedStable = await migrateProfileFile(stableDirectory, profileFilename(), 'local', stableWrite.hash)
  assert.equal(migratedStable.name, profileFilename())
  assert.equal(JSON.parse(migratedStable.contents).profile.username, 'Carlos')

  const legacyDirectory = new MemoryDirectoryHandle()
  const legacyName = '2026-07-15_Carlos_easy-job-apps-profile.json'
  const legacyWrite = await writeProfileSafely(legacyDirectory, legacyName, profile)

  assert.equal(await findProfileName(legacyDirectory, null, 'local'), legacyName)

  const migratedLegacy = await migrateProfileFile(legacyDirectory, legacyName, 'local', legacyWrite.hash)
  assert.equal(migratedLegacy.name, profileFilename())
  assert.equal(legacyDirectory.files.has(legacyName), false)
  assert.equal(JSON.parse(legacyDirectory.files.get(profileFilename()).contents).profile.username, 'Carlos')
})

test('dated profiles migrate to the single stable profile filename', async () => {
  const directory = new MemoryDirectoryHandle()
  const legacyName = '2026-07-15_Carlos_easy-job-apps-profile.json'
  const profile = buildPortableProfile(userData(), {}, { now: date })
  await writeProfileSafely(directory, '2026-07-14_Carlos_easy-job-apps-profile.json', profile)
  const legacy = await writeProfileSafely(directory, legacyName, profile)

  const migrated = await migrateProfileFile(directory, legacyName, 'Carlos', legacy.hash)

  assert.equal(migrated.name, 'free-job-apps-profile.json')
  assert.equal(directory.files.has(legacyName), false)
  assert.equal(directory.files.has('2026-07-14_Carlos_easy-job-apps-profile.json'), false)
  assert.equal(directory.files.has('free-job-apps-profile.json'), true)
  assert.deepEqual(JSON.parse(directory.files.get('free-job-apps-profile.json').contents), profile)

  const recovered = await migrateProfileFile(directory, legacyName, 'Carlos', legacy.hash)
  assert.equal(recovered.name, 'free-job-apps-profile.json')
  assert.equal(recovered.hash, migrated.hash)
})

test('stable migration preserves a divergent dated profile for explicit resolution', async () => {
  const directory = new MemoryDirectoryHandle()
  const stable = buildPortableProfile(userData(), {}, { now: date })
  const changedUser = userData()
  changedUser.bio = [{ text: 'Different bio' }]
  const dated = buildPortableProfile(changedUser, {}, { now: date })
  const stableWrite = await writeProfileSafely(directory, 'free-job-apps-profile.json', stable)
  await writeProfileSafely(directory, '2026-07-15_Carlos_easy-job-apps-profile.json', dated)

  await assert.rejects(
    migrateProfileFile(directory, 'free-job-apps-profile.json', 'Carlos', stableWrite.hash),
    ExternalFileChangedError,
  )
  assert.equal(directory.files.has('free-job-apps-profile.json'), true)
  assert.equal(directory.files.has('2026-07-15_Carlos_easy-job-apps-profile.json'), true)
})

test('stable profiles are normalized without legacy PDF payloads', async () => {
  const directory = new MemoryDirectoryHandle()
  const name = 'free-job-apps-profile.json'
  const profile = buildPortableProfile(userData(), {}, { now: date })
  profile.currentApplication.resume64 = 'data:application/pdf;base64,JVBERi0xLjQgcmVzdW1l'
  const handle = await directory.getFileHandle(name, { create: true })
  handle.contents = JSON.stringify(profile, null, 2)

  const migrated = await migrateProfileFile(directory, name, 'Carlos', await sha256(handle.contents))

  assert.equal('resume64' in JSON.parse(migrated.contents).currentApplication, false)
  assert.equal(directory.files.has('free-job-apps-profile.json'), true)
  assert.equal([...directory.files.keys()].some((file) => file.endsWith('_resume.pdf')), true)
})

test('legacy profile PDFs become export-only package files before removal', async () => {
  const directory = new MemoryDirectoryHandle()
  const name = '2026-07-15_Carlos_easy-job-apps-profile.json'
  const profile = buildPortableProfile(userData(), { companyName: 'Acme', jobTitle: 'Engineer' }, { now: date })
  profile.currentApplication.resume64 = 'data:application/pdf;base64,JVBERi0xLjQgcmVzdW1l'
  const handle = await directory.getFileHandle(name, { create: true })
  handle.contents = JSON.stringify(profile, null, 2)

  const migrated = await migrateProfileFile(directory, name, 'Carlos', await sha256(handle.contents), {})

  assert.equal(directory.files.has('2026-07-16_Acme_Engineer_resume.pdf'), true)
  assert.equal('resume64' in JSON.parse(migrated.contents).currentApplication, false)
  assert.equal(Object.keys(migrated.assetHashes).length, 1)
})

test('portable profile validation rejects unknown or malformed documents', () => {
  assert.throws(() => validatePortableProfile({}), /Free Job Apps profile/)
  assert.throws(
    () => validatePortableProfile({ format: 'free-job-apps-profile', schemaVersion: 2, profile: {}, currentApplication: {} }),
    /schema version/,
  )
  const profile = buildPortableProfile(userData(), {}, { now: date })
  assert.throws(() => validatePortableProfile({ ...profile, jwt: 'unexpected' }), /Unknown profile field/)
  assert.throws(() => validatePortableProfile({ ...profile, profile: { ...profile.profile, unexpected: [] } }), /Unknown portable profile field/)
  assert.throws(() => validatePortableProfile({ ...profile, profile: { ...profile.profile, openaikey: [] } }), /API key must be text/)
  assert.throws(() => validatePortableProfile({
    ...profile,
    profile: { ...profile.profile, applySettings: { unexpected: true } },
  }), /Unknown apply setting/)
  assert.throws(() => validatePortableProfile({
    ...profile,
    profile: { ...profile.profile, resumes: [{ title: 'Broken', text: null }] },
  }), /invalid template/)
  assert.throws(() => validatePortableProfile({
    ...profile,
    profile: { ...profile.profile, resumes: [profile.profile.resumes[0], profile.profile.resumes[0]] },
  }), /duplicate template title/)
  assert.throws(() => validatePortableProfile({ ...profile, currentApplication: { meta: {} } }), /Unknown current application field/)
  assert.throws(() => validatePortableProfile({ ...profile, currentApplication: { companyName: [] } }), /invalid current application value/)
  assert.throws(() => validatePortableProfile({
    ...profile,
    currentApplication: { resume64: 'data:text/html;base64,PGgxPm5vPC9oMT4=' },
  }), /invalid current application value/)

  const legacy = structuredClone(profile)
  legacy.currentApplication.resume64 = 'data:application/pdf;base64,JVBERi0xLjQgcmVzdW1l'
  validatePortableProfile(legacy)
  assert.equal('resume64' in legacy.currentApplication, false)

  const legacyFormat = structuredClone(profile)
  legacyFormat.format = 'easy-job-apps-profile'
  legacyFormat.updatedBy = 'easy-job-apps'
  validatePortableProfile(legacyFormat)
  assert.equal(legacyFormat.format, 'free-job-apps-profile')
  assert.equal(legacyFormat.updatedBy, 'free-job-apps')

  const nested = structuredClone(profile)
  nested.profile.resumes[0].text.resume64 = 'data:application/pdf;base64,JVBERi0xLjQgcmVzdW1l'
  assert.throws(() => validatePortableProfile(nested), /invalid template field/)

  const stored = userData()
  stored.resumes[0].text = JSON.stringify({ title: 'Main Resume', text: 'Body', resume64: 'do-not-export' })
  assert.equal('resume64' in buildPortableProfile(stored, {}, { now: date }).profile.resumes[0].text, false)
})

test('safe profile writes refuse to overwrite an externally edited file', async () => {
  const directory = new MemoryDirectoryHandle()
  const name = profileFilename('Carlos', date)
  const first = buildPortableProfile(userData(), {}, { now: date })
  const initial = await writeProfileSafely(directory, name, first)

  await assert.rejects(
    writeProfileSafely(directory, name, buildPortableProfile(userData(), { id: 2 }, { now: date, revision: 1 })),
    ExternalFileChangedError,
  )

  directory.files.delete(name)
  await assert.rejects(
    writeProfileSafely(directory, name, buildPortableProfile(userData(), {}, { now: date, revision: 1 }), initial.hash),
    ExternalFileChangedError,
  )
  await directory.getFileHandle(name, { create: true })
  directory.files.get(name).contents = JSON.stringify({ changedBy: 'openclaw' })

  await assert.rejects(
    writeProfileSafely(directory, name, buildPortableProfile(userData(), { id: 2 }, { now: date, revision: 1 }), initial.hash),
    ExternalFileChangedError,
  )
  assert.equal(directory.files.get(name).contents, JSON.stringify({ changedBy: 'openclaw' }))
})

test('connected canonical profile reads report a removed tracked file as an unavailable connection', async () => {
  const directory = new MemoryDirectoryHandle()
  const written = await writeProfileSafely(
    directory,
    profileFilename(),
    buildPortableProfile(userData(), {}, { now: date }),
  )
  directory.files.delete(profileFilename())

  await assert.rejects(
    readConnectedProfileText(directory, {
      profileName: profileFilename(),
      lastFileHash: written.hash,
    }),
    MissingConnectedProfileFileError,
  )
})

test('FileSystemObserver experiment only logs received event records', async () => {
  const directory = new MemoryDirectoryHandle()
  const calls = []
  let observer

  class FakeObserver {
    constructor(callback) {
      this.callback = callback
      observer = this
    }

    async observe(handle, options) {
      calls.push(['observe', handle, options])
    }

    disconnect() {
      calls.push(['disconnect'])
    }
  }

  const stop = createFolderObserver(directory, FakeObserver, (...args) => calls.push(['log', ...args]))
  await stop.ready
  const records = [{ type: 'modified', relativePathComponents: ['profile.json'] }]
  observer.callback(records)

  assert.deepEqual(calls[0], ['observe', directory, { recursive: false }])
  assert.deepEqual(calls[1], ['log', 'Free Job Apps FileSystemObserver event:', records])
  assert.equal(calls.length, 2)

  stop()
  stop()
  assert.deepEqual(calls[2], ['disconnect'])
  observer.callback(records)
  assert.equal(calls.length, 3)
})

test('FileSystemObserver cleanup disconnects when observation startup fails', async () => {
  let disconnects = 0
  class RejectingObserver {
    constructor() {}
    observe() { throw new Error('unsupported handle') }
    disconnect() { disconnects += 1 }
  }
  const stop = createFolderObserver(new MemoryDirectoryHandle(), RejectingObserver)
  await assert.rejects(stop.ready, /unsupported handle/)
  stop()
  assert.equal(disconnects, 1)
})

test('pull applies portable settings through existing routes and updates existing React state', async () => {
  const profile = buildPortableProfile(userData(), { id: 42 }, { now: date })
  const calls = []
  let nextId = 100
  const stored = userData()
  stored.openaikey = [{ text: 'old-api-key' }]
  stored.editorData = { resume: { id: 8, title: 'Remove Me', text: 'stale editor content' } }
  stored.resumes.push({ id: 8, title: 'Remove Me', text: 'old' })
  let resumes = structuredClone(stored.resumes)
  let coverletters = structuredClone(stored.coverletters)
  const route = async (body, endpoint) => {
    calls.push([endpoint, body])
    if (endpoint === '/userinfo_upload') {
      const record = { id: nextId++, title: body.title, text: body.text }
      ;(body.label === 'resumetemplates' ? resumes : coverletters).push(record)
      return record
    }
    if (endpoint === '/userinfo_update') {
      for (const records of [resumes, coverletters]) {
        const index = records.findIndex((record) => record.id === body.userinfoid)
        if (index >= 0) records[index] = { ...records[index], ...body }
      }
      return true
    }
    if (endpoint === '/userinfo_remove') {
      resumes = resumes.filter((record) => record.id !== body.userinfoid)
      coverletters = coverletters.filter((record) => record.id !== body.userinfoid)
      return true
    }
    if (endpoint === '/userinfo_view/applysettings') return [{ text: profile.profile.applySettings }]
    if (endpoint === '/userinfo_view/openaikey') return [{ text: profile.profile.openaikey }]
    if (endpoint === '/userinfo_view/bio') return [{ text: profile.profile.bio }]
    if (endpoint === '/userinfo_view/resumetemplates') return resumes
    if (endpoint === '/userinfo_view/coverlettertemplates') return coverletters
    return true
  }
  let updatedUser
  let updatedPost

  await applyPortableProfile(profile, stored, {
    route,
    setUserData: (value) => { updatedUser = value },
    setPostData: (value) => { updatedPost = value },
  })

  assert.deepEqual(calls[0], ['/userinfo_update_single', { applysettings: { continuousMode: true } }])
  assert.equal(calls.some(([endpoint, body]) => endpoint === '/userinfo_update_single' && body.openaikey === 'portable-api-key'), true)
  assert.equal(updatedUser.openaikey[0].text, 'portable-api-key')
  assert.equal(updatedUser.jwt, 'do-not-export')
  assert.equal(updatedUser.resumes[0].id, 7)
  assert.equal(JSON.parse(updatedUser.resumes[0].text).id, 7)
  assert.equal(updatedUser.coverletters[0].id, 9)
  assert.equal(calls.some(([endpoint]) => endpoint === '/userinfo_upload'), false)
  assert.equal(calls.some(([endpoint, body]) => endpoint === '/userinfo_remove' && body.userinfoid === 8), true)
  assert.equal(updatedUser.resumes.some((record) => record.title === 'Remove Me'), false)
  assert.equal(updatedUser.editorData.resume.title, 'Main Resume')
  assert.equal(updatedUser.editorData.resume.template, 'Expanded')
  assert.deepEqual(updatedPost, profile.currentApplication)
})

test('pull uses persisted values when guest-mode dynamic reload routes are unavailable', async () => {
  const guest = { ...userData(), username: 'guest', resumes: [], coverletters: [] }
  const profile = buildPortableProfile(guest, {}, { now: date })
  delete profile.profile.openaikey
  let updatedUser
  let updatedPost

  await applyPortableProfile(profile, guest, {
    route: async (body, endpoint) => endpoint.startsWith('/userinfo_view/') ? false : true,
    setUserData: (value) => { updatedUser = value },
    setPostData: (value) => { updatedPost = value },
  })

  assert.deepEqual(updatedUser.applySettings, [{ text: profile.profile.applySettings }])
  assert.deepEqual(updatedUser.openaikey, guest.openaikey)
  assert.deepEqual(updatedUser.bio, [{ text: profile.profile.bio }])
  assert.deepEqual(updatedUser.resumes, [])
  assert.deepEqual(updatedUser.coverletters, [])
  assert.deepEqual(updatedPost, profile.currentApplication)
})

test('profile pull ignores export-only package documents', async () => {
  const guest = { ...userData(), username: 'guest', resumes: [], coverletters: [] }
  const profile = buildPortableProfile(guest, {}, { now: date })
  const directory = new MemoryDirectoryHandle()
  const textFile = await directory.getFileHandle('Resume_resume.txt', { create: true })
  const pdfFile = await directory.getFileHandle('2026-07-16_Resume_resume-original.pdf', { create: true })
  textFile.contents = 'Do not import this text'
  pdfFile.contents = new Blob(['%PDF-1.4 do not import'], { type: 'application/pdf' })
  const calls = []

  await applyPortableProfile(profile, guest, {
    route: async (body, endpoint) => {
      calls.push([endpoint, body])
      return endpoint.startsWith('/userinfo_view/') ? false : true
    },
    setUserData: () => {},
    setPostData: () => {},
  })

  assert.equal(JSON.stringify(calls).includes('Do not import'), false)
  assert.equal(textFile.contents, 'Do not import this text')
  assert.equal(await pdfFile.contents.text(), '%PDF-1.4 do not import')
})

test('explicit push writes canonical profile JSON and outbound package assets', async () => {
  const directory = new MemoryDirectoryHandle()
  const previousProfile = buildPortableProfile(userData(), { companyName: 'Old' }, { now: date })
  const previous = await writeProfileSafely(
    directory,
    profileFilename(),
    previousProfile,
  )
  const currentUser = {
    ...userData(),
    resumes: [{ id: 7, title: 'Main Resume', text: JSON.stringify({ text: 'Updated resume text' }) }],
  }
  const postData = {
    companyName: 'Acme',
    jobTitle: 'Engineer',
    resume64: 'data:application/pdf;base64,JVBERi0xLjQgcmVzdW1l',
  }

  const pushed = await pushPortableProfilePackage(directory, {
    owner: 'Carlos',
    profileName: profileFilename(),
    revision: 1,
    createdAt: previousProfile.createdAt,
    lastFileHash: previous.hash,
    lastStateHash: 'stale',
    assetHashes: {},
  }, currentUser, postData, { now: date })

  const saved = JSON.parse(directory.files.get(profileFilename()).contents)
  assert.equal(saved.profile.openaikey, 'portable-api-key')
  assert.equal(saved.currentApplication.companyName, 'Acme')
  assert.equal('resume64' in saved.currentApplication, false)
  assert.equal(directory.files.has('2026-07-16_Acme_Engineer_resume.pdf'), true)
  assert.equal(directory.files.has('Main-Resume_7_resume.txt'), false)
  assert.equal(directory.files.has('Main-Cover-Letter_9_coverletter.txt'), true)
  assert.equal(pushed.profileName, profileFilename())
  assert.equal(pushed.revision, 2)
  assert.equal(pushed.lastFileHash, await sha256(directory.files.get(profileFilename()).contents))
  assert.equal(Object.keys(pushed.assetHashes).length, 2)
})

test('explicit push refuses pending pull or external profile changes before exporting assets', async () => {
  const directory = new MemoryDirectoryHandle()
  const previous = await writeProfileSafely(directory, profileFilename(), buildPortableProfile(userData(), {}, { now: date }))
  const postData = {
    companyName: 'Acme',
    jobTitle: 'Engineer',
    resume64: 'data:application/pdf;base64,JVBERi0xLjQgcmVzdW1l',
  }

  await assert.rejects(
    pushPortableProfilePackage(directory, {
      owner: 'Carlos',
      profileName: profileFilename(),
      needsPull: true,
      lastFileHash: previous.hash,
      assetHashes: {},
    }, userData(), postData, { now: date }),
    /Import from folder into Free Job Apps before exporting local changes from Free Job Apps to folder/,
  )
  assert.deepEqual([...directory.files.keys()], [profileFilename()])

  directory.files.get(profileFilename()).contents = JSON.stringify({ externally: 'changed' })
  await assert.rejects(
    pushPortableProfilePackage(directory, {
      owner: 'Carlos',
      profileName: profileFilename(),
      lastFileHash: previous.hash,
      assetHashes: {},
    }, userData(), postData, { now: date }),
    ExternalFileChangedError,
  )
  assert.deepEqual([...directory.files.keys()], [profileFilename()])
})

test('explicit push reports a removed tracked profile separately from an edited profile', async () => {
  const directory = new MemoryDirectoryHandle()
  const previous = await writeProfileSafely(directory, profileFilename(), buildPortableProfile(userData(), {}, { now: date }))
  directory.files.delete(profileFilename())

  await assert.rejects(
    pushPortableProfilePackage(directory, {
      owner: 'Carlos',
      profileName: profileFilename(),
      lastFileHash: previous.hash,
      assetHashes: {},
    }, userData(), {
      companyName: 'Acme',
      jobTitle: 'Engineer',
      resume64: 'data:application/pdf;base64,JVBERi0xLjQgcmVzdW1l',
    }, { now: date }),
    MissingConnectedProfileFileError,
  )

  assert.deepEqual([...directory.files.keys()], [])
})

test('explicit push refuses a newly appeared untracked profile before exporting assets', async () => {
  const directory = new MemoryDirectoryHandle()
  await writeProfileSafely(directory, profileFilename(), buildPortableProfile(userData(), {}, { now: date }))

  await assert.rejects(
    pushPortableProfilePackage(directory, {
      owner: 'Carlos',
      profileName: profileFilename(),
      lastFileHash: null,
      assetHashes: {},
    }, userData(), {
      companyName: 'Acme',
      jobTitle: 'Engineer',
      resume64: 'data:application/pdf;base64,JVBERi0xLjQgcmVzdW1l',
    }, { now: date }),
    ExternalFileChangedError,
  )
  assert.deepEqual([...directory.files.keys()], [profileFilename()])
})

test('local folder UI exposes accessible actions and only the short visible folder explanation', () => {
  const source = readFileSync(new URL('../client/components/app/apply/App_Apply_Local_Folder_Sync.js', import.meta.url), 'utf8')

  assert.match(source, />\s*Export Data\s*</)
  assert.match(source, /aria-label=\{controls\.exportButtonLabel\}/)
  assert.match(source, /title=\{controls\.exportButtonLabel\}/)
  assert.match(source, /aria-label=\{folderButtonLabel\}/)
  assert.match(source, /title=\{folderButtonLabel\}/)
  assert.match(source, /aria-label=\{controls\.pullButtonLabel\}/)
  assert.match(source, /title=\{controls\.pullButtonLabel\}/)
  assert.match(source, /aria-label=\{controls\.pushButtonLabel\}/)
  assert.match(source, /title=\{controls\.pushButtonLabel\}/)
  assert.doesNotMatch(source, /type="checkbox"/)
  assert.doesNotMatch(source, />\s*(Sync Now|Choose Folder|Choose Another Folder|Pull|Push)\s*</)
  assert.doesNotMatch(source, /setTimeout[\s\S]*writeProfileSafely/)
  assert.doesNotMatch(source, /setTimeout[\s\S]*writePdfAssets/)
  assert.doesNotMatch(source, /setTimeout[\s\S]*writeDocumentAssets/)
  assert.match(source, /Existing profile found in \$\{handle\.name\}\. Import from folder into Free Job Apps to copy that folder profile into Free Job Apps\./)
  assert.match(source, /Connected to \$\{handle\.name\}\. Export from Free Job Apps to folder to save this Free Job Apps profile in that folder\./)
  assert.match(source, /Imported revision \$\{profile\.revision\} from \$\{connected\.handle\.name\} into Free Job Apps\./)
  assert.match(source, /Exported revision \$\{pushed\.revision\} from Free Job Apps to \$\{connected\.handle\.name\}\./)
  assert.match(source, /Imported profile from folder into Free Job Apps\./)
  assert.match(source, /Exported profile from Free Job Apps to folder\./)
  assert.match(source, /Local folder export enabled\. Choose a folder so Free Job Apps can import from or export to that folder\./)
  assert.match(source, /Folder selected for importing from folder into Free Job Apps and exporting from Free Job Apps to folder\./)
  assert.match(source, /Folder read\/write permission was not granted, so Free Job Apps cannot import from or export to that folder\./)
  assert.match(source, /Import gets data from the folder; export saves data to it\./)
  assert.equal((source.match(/Import gets data from the folder; export saves data to it\./g) || []).length, 1)
  assert.doesNotMatch(source, /\{showStatus && <p/)
  assert.doesNotMatch(source, /Profile:\s*\{record\.profileName\}/)
  assert.doesNotMatch(source, /FileSystemObserver test:/)
  assert.doesNotMatch(source, /Import from folder into Free Job Apps reads the profile JSON from the folder into Free Job Apps\./)
  assert.doesNotMatch(source, /Export from Free Job Apps to folder writes the profile JSON plus generated PDFs, available uploaded PDFs, and saved cover-letter text from Free Job Apps to the folder\./)
  assert.doesNotMatch(source, /aria-label="Pull local profile"|title="Pull local profile"|aria-label="Push local profile"|title="Push local profile"/)
  assert.doesNotMatch(source, /Press Pull|Press Push|Pulled revision|Pushed revision|Local profile pulled|Local profile pushed/)
  assert.doesNotMatch(source, /The OpenAI API key is included; sign-in credentials are excluded\./)
  assert.doesNotMatch(source, /Credentials and API keys are excluded/)
})

test('pull fails without replacing React state when an existing persistence route fails', async () => {
  const profile = buildPortableProfile(userData(), {}, { now: date })
  let updated = false
  await assert.rejects(
    applyPortableProfile(profile, userData(), {
      route: async () => false,
      setUserData: () => { updated = true },
      setPostData: () => { updated = true },
    }),
    /apply settings/,
  )
  assert.equal(updated, false)
})

test('new PDF base64 values are mirrored once with date-first filenames', async () => {
  const directory = new MemoryDirectoryHandle()
  const postData = {
    id: 42,
    companyName: 'Acme',
    jobTitle: 'Engineer',
    resume64: 'data:application/pdf;base64,JVBERi0xLjQgcmVzdW1l',
    coverletter64: 'data:application/pdf;base64,JVBERi0xLjQgY292ZXI=',
  }

  const hashes = await writePdfAssets(directory, postData, {}, date)
  assert.deepEqual([...directory.files.keys()], [
    '2026-07-16_Acme_Engineer_42_resume.pdf',
    '2026-07-16_Acme_Engineer_42_coverletter.pdf',
  ])
  assert.equal(Object.keys(hashes).length, 2)

  await writePdfAssets(directory, postData, hashes, date)
  await writePdfAssets(directory, postData, hashes, new Date(2026, 6, 17, 12))
  assert.equal(directory.files.size, 2)

  const secondJob = { ...postData, id: 43, jobTitle: 'Architect' }
  const secondHashes = await writePdfAssets(directory, secondJob, hashes, date)
  assert.equal(directory.files.size, 4)

  directory.files.get('2026-07-16_Acme_Engineer_42_resume.pdf').contents = new Blob(['external edit'], { type: 'application/pdf' })
  await assert.rejects(
    writePdfAssets(directory, { ...postData, resume64: 'data:application/pdf;base64,JVBERi0xLjQgbmV3' }, secondHashes, date),
    ExternalFileChangedError,
  )
})

test('generated PDFs for same-title jobs use the job link as a fallback identity', async () => {
  const directory = new MemoryDirectoryHandle()
  const first = {
    companyName: 'Acme', jobTitle: 'Engineer', link: 'https://jobs.example/one',
    resume64: 'data:application/pdf;base64,JVBERi0xLjQgZmlyc3Q=',
  }
  const second = {
    ...first, link: 'https://jobs.example/two',
    resume64: 'data:application/pdf;base64,JVBERi0xLjQgc2Vjb25k',
  }

  const hashes = await writePdfAssets(directory, first, {}, date)
  await writePdfAssets(directory, second, hashes, date)

  assert.equal(directory.files.size, 2)
  assert.equal(new Set(directory.files.keys()).size, 2)
})

test('saved documents export cover-letter text and available original PDFs without resume text', async () => {
  const directory = new MemoryDirectoryHandle()
  const originalPdf = new Blob(['%PDF-1.4 original'], { type: 'application/pdf' })
  const legacyResume = await directory.getFileHandle('Main-Resume_resume.txt', { create: true })
  legacyResume.contents = 'Resume body'
  const legacyResumeHash = await sha256(legacyResume.contents)
  const documents = {
    resumes: [{ title: 'Main Resume', text: JSON.stringify({ title: 'Main Resume', text: 'Resume body' }) }],
    coverletters: [{ title: 'General Letter', text: 'Cover letter body' }],
    editorData: { resume: { title: 'Main Resume', file: originalPdf } },
  }

  const hashes = await writeDocumentAssets(directory, documents, {
    'text:resume:Main-Resume': {
      name: 'Main-Resume_resume.txt',
      sourceHash: legacyResumeHash,
      fileHash: legacyResumeHash,
    },
  }, date)
  assert.deepEqual([...directory.files.keys()].sort(), [
    '2026-07-16_Main-Resume_resume-original.pdf',
    'General-Letter_coverletter.txt',
  ])
  assert.equal(directory.files.has('Main-Resume_resume.txt'), false)
  assert.equal(directory.files.get('General-Letter_coverletter.txt').contents, 'Cover letter body')

  await writeDocumentAssets(directory, documents, hashes, new Date(2026, 6, 17, 12))
  assert.equal(directory.files.size, 2)

  directory.files.get('General-Letter_coverletter.txt').contents = 'external edit'
  await assert.rejects(
    writeDocumentAssets(directory, {
      ...documents,
      coverletters: [{ title: 'General Letter', text: 'Updated cover letter body' }],
    }, hashes, date),
    ExternalFileChangedError,
  )
})

test('cover-letter text export disambiguates path-equivalent saved titles', async () => {
  const directory = new MemoryDirectoryHandle()
  const documents = {
    coverletters: [
      { id: 1, title: 'A/B', text: JSON.stringify({ text: 'First' }) },
      { id: 2, title: 'A:B', text: JSON.stringify({ text: 'Second' }) },
    ],
  }
  const hashes = await writeDocumentAssets(directory, documents, {}, date)

  assert.deepEqual([...directory.files.keys()].sort(), ['A-B_1_coverletter.txt', 'A-B_2_coverletter.txt'])

  const pruned = await writeDocumentAssets(directory, { coverletters: documents.coverletters.slice(0, 1) }, hashes, date)
  assert.deepEqual([...directory.files.keys()], ['A-B_1_coverletter.txt'])
  assert.equal(Object.values(pruned).some(({ name }) => name === 'A-B_2_coverletter.txt'), false)
})
