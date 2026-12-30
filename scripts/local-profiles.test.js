import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ACTIVE_PROFILE_KEY,
  DEFAULT_PROFILE_ID,
  FOLDER_SYNC_KEY,
  LEGACY_FOLDER_SYNC_KEY,
  PROFILES_KEY,
  applyIfCurrentProfileSession,
  createLocalProfile,
  deleteLocalProfile,
  ensureProfileState,
  folderSyncStorageKey,
  legacyFolderSyncStorageKeys,
  loadProfileData,
  renameLocalProfile,
  saveProfilePostData,
  saveProfileUserData,
  scopedProfileStorageKey,
  switchLocalProfile,
} from '../client/profile_storage.js'

function createMemoryStorage(initial = {}) {
  const values = new Map(Object.entries(structuredClone(initial)))

  return {
    async get(key) {
      return values.has(key) ? structuredClone(values.get(key)) : null
    },
    async set(key, value) {
      values.set(key, structuredClone(value))
    },
    async remove(key) {
      values.delete(key)
    },
    snapshot() {
      return Object.fromEntries([...values.entries()].map(([key, value]) => [key, structuredClone(value)]))
    },
  }
}

const now = new Date('2026-07-24T12:00:00.000Z')

test('initial profile migration preserves current unscoped user and post mirrors', async () => {
  const legacyUserData = {
    username: DEFAULT_PROFILE_ID,
    openaikey: [{ text: 'sk-existing-local-key' }],
    editorData: { resume: { id: 7, title: 'Main Resume' } },
  }
  const legacyPostData = {
    companyName: 'Acme',
    jobTitle: 'Engineer',
    text: 'Build useful things.',
  }
  const storage = createMemoryStorage({
    userData: legacyUserData,
    postData: legacyPostData,
  })

  const state = await ensureProfileState(storage, { now })

  assert.equal(state.activeProfile.id, DEFAULT_PROFILE_ID)
  assert.equal(state.activeProfile.name, 'Default Profile')
  assert.equal(state.userData.username, DEFAULT_PROFILE_ID)
  assert.equal(state.userData.profileId, DEFAULT_PROFILE_ID)
  assert.equal(state.userData.profileName, 'Default Profile')
  assert.deepEqual(state.userData.openaikey, legacyUserData.openaikey)
  assert.deepEqual(state.userData.editorData, legacyUserData.editorData)
  assert.deepEqual(state.postData, legacyPostData)
  assert.deepEqual(await storage.get(scopedProfileStorageKey(DEFAULT_PROFILE_ID, 'userData')), state.userData)
  assert.deepEqual(await storage.get(scopedProfileStorageKey(DEFAULT_PROFILE_ID, 'postData')), {})
  assert.deepEqual(await storage.get('userData'), state.userData)
  assert.deepEqual(await storage.get('postData'), legacyPostData)
})

test('profile migration keeps a legacy non-local username as the stable workspace id', async () => {
  const storage = createMemoryStorage({
    userData: { username: 'Carlos', bio: [{ text: 'Existing bio' }] },
    postData: { companyName: 'ExistingCo' },
  })

  const state = await ensureProfileState(storage, { now })

  assert.equal(state.activeProfile.id, 'Carlos')
  assert.equal(state.activeProfile.name, 'Carlos')
  assert.equal(state.userData.username, 'Carlos')
  assert.equal(state.userData.profileName, 'Carlos')
  assert.deepEqual(await storage.get(scopedProfileStorageKey('Carlos', 'userData')), state.userData)
})

test('profiles isolate user data, OpenAI keys, application data, and share the active job while switching', async () => {
  const storage = createMemoryStorage({
    userData: { username: DEFAULT_PROFILE_ID, openaikey: [{ text: 'sk-first' }] },
    postData: { companyName: 'FirstCo' },
  })

  await ensureProfileState(storage, { now })
  await saveProfileUserData(storage, DEFAULT_PROFILE_ID, {
    username: DEFAULT_PROFILE_ID,
    profileId: DEFAULT_PROFILE_ID,
    profileName: 'Default Profile',
    openaikey: [{ text: 'sk-first-updated' }],
  })
  await saveProfilePostData(storage, DEFAULT_PROFILE_ID, { companyName: 'FirstCo', jobTitle: 'One' })
  await saveProfilePostData(storage, DEFAULT_PROFILE_ID, { companyName: 'FirstCo', jobTitle: 'One', resumeText: 'first generated resume' })

  const second = await createLocalProfile(storage, 'Side Project', {
    idFactory: () => 'profile-second',
    now,
    switchTo: true,
  })
  assert.equal(second.activeProfile.id, 'profile-second')
  assert.equal(second.userData.username, 'profile-second')
  assert.equal(second.userData.profileName, 'Side Project')
  assert.equal(second.postData.companyName, 'FirstCo')
  assert.equal(second.postData.jobTitle, 'One')
  assert.equal(second.postData.resumeText, undefined)
  assert.deepEqual(await storage.get('userData'), second.userData)
  assert.deepEqual(await storage.get('postData'), { companyName: 'FirstCo', jobTitle: 'One' })

  await saveProfileUserData(storage, 'profile-second', {
    username: 'profile-second',
    profileId: 'profile-second',
    profileName: 'Side Project',
    openaikey: [{ text: 'sk-second' }],
  })
  await saveProfilePostData(storage, 'profile-second', { companyName: 'FirstCo', jobTitle: 'One', resumeText: 'second generated resume' })

  const switchedBack = await switchLocalProfile(storage, DEFAULT_PROFILE_ID)

  assert.equal(switchedBack.userData.openaikey[0].text, 'sk-first-updated')
  assert.equal(switchedBack.postData.companyName, 'FirstCo')
  assert.equal(switchedBack.postData.resumeText, 'first generated resume')
  assert.equal((await storage.get('userData')).openaikey[0].text, 'sk-first-updated')
  assert.equal((await storage.get('postData')).jobTitle, 'One')
  assert.equal((await storage.get(scopedProfileStorageKey('profile-second', 'userData'))).openaikey[0].text, 'sk-second')
  assert.equal((await storage.get(scopedProfileStorageKey('profile-second', 'postData'))).resumeText, 'second generated resume')

  await saveProfilePostData(storage, 'profile-second', { companyName: 'SecondCo', jobTitle: 'Two', resumeText: 'second generated resume' })
  const afterSharedJobChange = await switchLocalProfile(storage, DEFAULT_PROFILE_ID)
  assert.equal(afterSharedJobChange.postData.companyName, 'SecondCo')
  assert.equal(afterSharedJobChange.postData.resumeText, undefined)
})

test('linked jobs retain edited notes and generated documents across switches without crossing applicants', async () => {
  const storage = createMemoryStorage()
  const { activeProfile: first } = await ensureProfileState(storage, { now })
  const { activeProfile: second } = await createLocalProfile(storage, 'Second', { now })
  const ordinary = { jobTitle: 'Ordinary', text: 'Public listing' }
  const secondDraft = { ...ordinary, resumeText: 'Second draft' }
  await saveProfilePostData(storage, second.id, secondDraft)
  await switchLocalProfile(storage, first.id)
  const linked = {
    jobTitle: 'Linked', text: 'Edited private notes', link: 'https://example.org/jobs/123',
    meta: JSON.stringify({ workspaceRequest: { profileId: first.id, requestId: 'one' } }),
    resumeText: 'Private draft', coverletter64: 'Private PDF',
  }
  await saveProfilePostData(storage, first.id, linked)
  assert.deepEqual((await loadProfileData(storage, second)).postData, secondDraft)
  assert.deepEqual((await switchLocalProfile(storage, second.id)).postData, secondDraft)
  assert.deepEqual(await storage.get('postData'), ordinary)
  await assert.rejects(saveProfilePostData(storage, second.id, linked), /another applicant/)
  assert.deepEqual((await loadProfileData(storage, first)).postData, linked)
  assert.deepEqual((await switchLocalProfile(storage, first.id)).postData, linked)
  assert.deepEqual((await ensureProfileState(storage)).postData, linked)
  await saveProfilePostData(storage, second.id, { jobTitle: 'Another job' })
  assert.equal((await storage.get('postData')).text, linked.text)
  assert.equal((await switchLocalProfile(storage, second.id)).postData.jobTitle, 'Another job')
  assert.deepEqual((await switchLocalProfile(storage, first.id)).postData, linked)
})

test('rename changes only the profile display name and leaves the storage id intact', async () => {
  const storage = createMemoryStorage({
    userData: { username: DEFAULT_PROFILE_ID, openaikey: [{ text: 'sk-stable-id' }] },
    postData: {},
  })
  await ensureProfileState(storage, { now })

  const renamed = await renameLocalProfile(storage, DEFAULT_PROFILE_ID, 'Applications 2026')

  assert.equal(renamed.activeProfile.id, DEFAULT_PROFILE_ID)
  assert.equal(renamed.activeProfile.name, 'Applications 2026')
  assert.equal(renamed.userData.username, DEFAULT_PROFILE_ID)
  assert.equal(renamed.userData.profileName, 'Applications 2026')
  assert.equal(renamed.userData.openaikey[0].text, 'sk-stable-id')
  assert.equal((await storage.get(scopedProfileStorageKey(DEFAULT_PROFILE_ID, 'userData'))).username, DEFAULT_PROFILE_ID)
})

test('deleting the active profile falls back safely and deleting the last profile creates a blank replacement', async () => {
  const storage = createMemoryStorage({
    userData: { username: DEFAULT_PROFILE_ID, openaikey: [{ text: 'sk-first' }] },
    postData: { companyName: 'FirstCo' },
  })
  const deletedRecords = []

  await ensureProfileState(storage, { now })
  await createLocalProfile(storage, 'Second', {
    idFactory: () => 'profile-second',
    now,
    switchTo: true,
  })
  await saveProfileUserData(storage, 'profile-second', {
    username: 'profile-second',
    profileId: 'profile-second',
    profileName: 'Second',
    openaikey: [{ text: 'sk-second' }],
  })
  await saveProfilePostData(storage, 'profile-second', { companyName: 'SecondCo' })

  const fallback = await deleteLocalProfile(storage, 'profile-second', {
    deleteProfileRecords: async (profileId) => { deletedRecords.push(profileId) },
    idFactory: () => 'unused',
    now,
  })

  assert.deepEqual(deletedRecords, ['profile-second'])
  assert.equal(fallback.activeProfile.id, DEFAULT_PROFILE_ID)
  assert.equal(fallback.userData.openaikey[0].text, 'sk-first')
  assert.equal(fallback.postData.companyName, 'SecondCo')
  assert.equal(await storage.get(scopedProfileStorageKey('profile-second', 'userData')), null)
  assert.equal(await storage.get(scopedProfileStorageKey('profile-second', 'postData')), null)

  const replacement = await deleteLocalProfile(storage, DEFAULT_PROFILE_ID, {
    deleteProfileRecords: async (profileId) => { deletedRecords.push(profileId) },
    idFactory: () => 'profile-replacement',
    now,
  })

  assert.deepEqual(deletedRecords, ['profile-second', DEFAULT_PROFILE_ID])
  assert.equal(replacement.profiles.length, 1)
  assert.equal(replacement.activeProfile.id, 'profile-replacement')
  assert.equal(replacement.userData.username, 'profile-replacement')
  assert.equal(replacement.userData.profileName, 'Default Profile')
  assert.equal(replacement.postData.companyName, 'SecondCo')
  assert.equal((await storage.get('postData')).companyName, 'SecondCo')
  assert.equal((await storage.get(PROFILES_KEY))[0].id, 'profile-replacement')
  assert.equal(await storage.get(ACTIVE_PROFILE_KEY), 'profile-replacement')
})

test('folder sync metadata is keyed by profile and legacy globals migrate only for the initial profile', () => {
  assert.equal(folderSyncStorageKey(DEFAULT_PROFILE_ID), `${FOLDER_SYNC_KEY}:${DEFAULT_PROFILE_ID}`)
  assert.equal(folderSyncStorageKey('profile-second'), `${FOLDER_SYNC_KEY}:profile-second`)
  assert.deepEqual(
    legacyFolderSyncStorageKeys(DEFAULT_PROFILE_ID, { includeGlobalLegacy: true }),
    [
      `${FOLDER_SYNC_KEY}:${DEFAULT_PROFILE_ID}`,
      `${LEGACY_FOLDER_SYNC_KEY}:${DEFAULT_PROFILE_ID}`,
      FOLDER_SYNC_KEY,
      LEGACY_FOLDER_SYNC_KEY,
      `${FOLDER_SYNC_KEY}:guest`,
      `${LEGACY_FOLDER_SYNC_KEY}:guest`,
    ],
  )
  assert.deepEqual(
    legacyFolderSyncStorageKeys('profile-second'),
    [
      `${FOLDER_SYNC_KEY}:profile-second`,
      `${LEGACY_FOLDER_SYNC_KEY}:profile-second`,
    ],
  )
})

test('stale profile sessions cannot apply async results after a switch', async () => {
  let session = 1
  const applied = []

  await applyIfCurrentProfileSession(1, () => session, () => applied.push('first'))
  session = 2
  const stale = await applyIfCurrentProfileSession(1, () => session, () => applied.push('stale'))
  const current = await applyIfCurrentProfileSession(2, () => session, () => applied.push('second'))

  assert.equal(stale, false)
  assert.equal(current, true)
  assert.deepEqual(applied, ['first', 'second'])
})
