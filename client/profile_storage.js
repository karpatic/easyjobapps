import '../shared/application_fields.js'

const DEFAULT_PROFILE_ID = 'local'
const DEFAULT_PROFILE_NAME = 'Default Profile'
const PROFILES_KEY = 'freeJobAppsProfiles'
const ACTIVE_PROFILE_KEY = 'freeJobAppsActiveProfileId'
const FOLDER_SYNC_KEY = 'freeJobAppsLocalFolderSync'
const LEGACY_FOLDER_SYNC_KEY = ['easy', 'Job', 'AppsLocalFolderSync'].join('')
const SHARED_POST_DATA_KEY = 'postData'
// Content scripts read postData for the selected profile. Keep the last
// ordinary job available to other applicants while that mirror shows a link.
const ORDINARY_POST_DATA_KEY = 'freeJobAppsOrdinaryPost'
const PROFILE_CHAT_STATE_KEY = 'chatState'
const PROFILE_CHAT_RELAY_ENABLED_KEY = 'chatRelayEnabled'

const PROFILE_APPLICATION_POST_KEYS = new Set([
  'resume',
  'resumeText',
  'resume64',
  'coverletter',
  'coverletterText',
  'coverletter64',
  'newresume',
  'newresumeText',
  'newcoverletter',
  'newcoverletterText',
])
const SHARED_POST_INTERNAL_KEYS = new Set(['user_id', '__sharedPostIdentity'])

function nowIso(options = {}) {
  return (options.now || new Date()).toISOString()
}

function cleanProfileName(name, fallback = DEFAULT_PROFILE_NAME) {
  const value = String(name || '').trim()
  return value || fallback
}

function initialProfileName(userData = {}) {
  if (userData.profileName) return cleanProfileName(userData.profileName)
  if (userData.username && userData.username !== DEFAULT_PROFILE_ID) return cleanProfileName(userData.username)
  return DEFAULT_PROFILE_NAME
}

function initialProfileId(userData = {}) {
  return cleanProfileId(userData.username || DEFAULT_PROFILE_ID)
}

function cleanProfileId(profileId) {
  const value = String(profileId || '').trim()
  return value || DEFAULT_PROFILE_ID
}

function createProfileId() {
  const random = globalThis.crypto?.randomUUID?.()
  if (random) return `profile-${random}`
  return `profile-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function scopedProfileStorageKey(profileId, key) {
  return `freeJobAppsProfile:${encodeURIComponent(cleanProfileId(profileId))}:${key}`
}

function folderSyncStorageKey(profileId) {
  return `${FOLDER_SYNC_KEY}:${cleanProfileId(profileId)}`
}

function unique(values) {
  return [...new Set(values.filter(Boolean))]
}

function legacyFolderSyncStorageKeys(profileId, options = {}) {
  const id = cleanProfileId(profileId)
  return unique([
    `${FOLDER_SYNC_KEY}:${id}`,
    `${LEGACY_FOLDER_SYNC_KEY}:${id}`,
    ...(options.includeGlobalLegacy ? [
      FOLDER_SYNC_KEY,
      LEGACY_FOLDER_SYNC_KEY,
      `${FOLDER_SYNC_KEY}:${DEFAULT_PROFILE_ID}`,
      `${LEGACY_FOLDER_SYNC_KEY}:${DEFAULT_PROFILE_ID}`,
      `${FOLDER_SYNC_KEY}:guest`,
      `${LEGACY_FOLDER_SYNC_KEY}:guest`,
    ] : []),
  ])
}

function normalizeProfiles(value) {
  if (!Array.isArray(value)) return []
  return value
    .filter((profile) => profile && typeof profile === 'object' && profile.id)
    .map((profile) => ({
      id: cleanProfileId(profile.id),
      name: cleanProfileName(profile.name, initialProfileName({ username: profile.id })),
      createdAt: profile.createdAt || new Date(0).toISOString(),
      updatedAt: profile.updatedAt || profile.createdAt || new Date(0).toISOString(),
      legacyProfile: !!profile.legacyProfile,
    }))
}

function normalizePostData(value) {
  if (!value) return {}
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
    } catch {
      return {}
    }
  }
  return typeof value === 'object' && !Array.isArray(value) ? value : {}
}

function stablePostIdentity(postData = {}) {
  const post = normalizePostData(postData)
  return globalThis.applicationPostIdentity(post)
}

// Ordinary job descriptions are shared. A linked Workspace request and its
// notes belong to one specific applicant even before a PDF is generated.
function forApplicant(post, id) {
  const request = globalThis.workspaceJobRequest(post)
  return request && (!id || request.profileId !== id || !request.requestId) ? {} : post
}

function hasPostContent(postData = {}) {
  const post = normalizePostData(postData)
  return Object.keys(post).some((key) => !SHARED_POST_INTERNAL_KEYS.has(key))
}

function extractSharedPostData(postData = {}) {
  const post = normalizePostData(postData)
  return Object.fromEntries(Object.entries(post).filter(([key]) => (
    !PROFILE_APPLICATION_POST_KEYS.has(key) && !SHARED_POST_INTERNAL_KEYS.has(key)
  )))
}

function extractProfilePostData(postData = {}, sharedPostData = extractSharedPostData(postData)) {
  const post = normalizePostData(postData)
  // A linked job and its generated files form a single profile-local record.
  // The selected job mirror can change underneath it, even with the panel closed.
  if (globalThis.workspaceJobRequest(post)) {
    return Object.fromEntries(Object.entries(post).filter(([key]) => !SHARED_POST_INTERNAL_KEYS.has(key)))
  }
  const applicationData = Object.fromEntries(Object.entries(post).filter(([key]) => (
    PROFILE_APPLICATION_POST_KEYS.has(key)
    || (!SHARED_POST_INTERNAL_KEYS.has(key) && !(key in sharedPostData))
  )))
  const existingIdentity = typeof post.__sharedPostIdentity === 'string' ? post.__sharedPostIdentity : ''
  if (hasPostContent(applicationData) && (existingIdentity || hasPostContent(sharedPostData))) {
    applicationData.__sharedPostIdentity = existingIdentity || stablePostIdentity(sharedPostData)
  }
  return applicationData
}

function mergePostData(sharedPostData = {}, profilePostData = {}, profileId) {
  const shared = forApplicant(extractSharedPostData(sharedPostData), profileId)
  const profilePost = normalizePostData(profilePostData)
  const sharedIdentity = stablePostIdentity(shared)
  const profileIdentity = profilePost.__sharedPostIdentity
  const applicationData = Object.fromEntries(Object.entries(profilePost).filter(([key]) => (
    !SHARED_POST_INTERNAL_KEYS.has(key)
  )))
  if (globalThis.workspaceJobRequest(applicationData)) return forApplicant(applicationData, profileId)

  if ((profileIdentity && sharedIdentity && profileIdentity !== sharedIdentity) ||
      (globalThis.workspaceJobRequest(shared) && !profileIdentity)) {
    return shared
  }

  return {
    ...shared,
    ...applicationData,
  }
}

function profileUserData(profile, userData = {}) {
  const next = userData && typeof userData === 'object' && !Array.isArray(userData)
    ? { ...userData }
    : {}
  return {
    ...next,
    username: profile.id,
    profileId: profile.id,
    profileName: profile.name,
    editorData: next.editorData || {},
  }
}

// Chrome storage has no compare-and-swap. Serialize registry changes and
// active job mirror updates across the panel and the separate workspace tab.
export function withProfileRegistry(operation) {
  if (globalThis.location?.protocol !== 'chrome-extension:') return operation()
  return navigator.locks.request('freejobapps.profile-list', operation)
}

async function readProfiles(storage) {
  return normalizeProfiles(await storage.get(PROFILES_KEY))
}

async function writeProfiles(storage, profiles) {
  await storage.set(PROFILES_KEY, profiles)
}

function findProfile(profiles, profileId) {
  const id = cleanProfileId(profileId)
  return profiles.find((profile) => profile.id === id)
}

function blankUserData(profile) {
  return profileUserData(profile, {})
}

async function loadSharedPostData(storage, fallbackPostData = {}, profileId) {
  const mirror = extractSharedPostData(await storage.get(SHARED_POST_DATA_KEY))
  if (forApplicant(mirror, profileId) !== mirror)
    return forApplicant(extractSharedPostData(await storage.get(ORDINARY_POST_DATA_KEY)), profileId)
  if (hasPostContent(mirror)) return mirror
  return forApplicant(extractSharedPostData(fallbackPostData), profileId)
}

async function loadProfileData(storage, profile) {
  const savedUserData = await storage.get(scopedProfileStorageKey(profile.id, 'userData'))
  const saved = await storage.get(scopedProfileStorageKey(profile.id, 'postData'))
  const savedPostData = forApplicant(normalizePostData(saved), profile.id)
  const sharedPostData = globalThis.workspaceJobRequest(savedPostData)
    ? extractSharedPostData(savedPostData)
    : await loadSharedPostData(storage, savedPostData, profile.id)
  const userData = profileUserData(profile, savedUserData || {})
  const profilePostData = extractProfilePostData(savedPostData, sharedPostData)
  const postData = mergePostData(sharedPostData, profilePostData, profile.id)
  return { userData, postData, sharedPostData, profilePostData }
}

async function mirrorActiveProfile(storage, profile, profiles, userData, postData) {
  const normalizedUserData = profileUserData(profile, userData)
  const normalizedPostData = forApplicant(normalizePostData(postData), profile.id)
  const sharedPostData = extractSharedPostData(normalizedPostData)
  const profilePostData = extractProfilePostData(normalizedPostData, sharedPostData)
  const mergedPostData = mergePostData(sharedPostData, profilePostData, profile.id)
  await storage.set(ACTIVE_PROFILE_KEY, profile.id)
  await storage.set(scopedProfileStorageKey(profile.id, 'userData'), normalizedUserData)
  await storage.set(scopedProfileStorageKey(profile.id, 'postData'), profilePostData)
  await storage.set('userData', normalizedUserData)
  await saveSharedPostData(storage, sharedPostData, profile.id)
  return {
    profiles,
    activeProfile: profile,
    userData: normalizedUserData,
    postData: mergedPostData,
    sharedPostData,
    profilePostData,
  }
}

async function ensureProfileState(storage, options = {}) {
  const profiles = await readProfiles(storage)
  if (profiles.length) {
    const activeId = await storage.get(ACTIVE_PROFILE_KEY)
    const activeProfile = findProfile(profiles, activeId) || profiles[0]
    const { userData, postData } = await loadProfileData(storage, activeProfile)
    return mirrorActiveProfile(storage, activeProfile, profiles, userData, postData)
  }

  const legacyUserData = await storage.get('userData') || {}
  const legacyPostData = normalizePostData(await storage.get(SHARED_POST_DATA_KEY))
  const timestamp = nowIso(options)
  const profile = {
    id: initialProfileId(legacyUserData),
    name: initialProfileName(legacyUserData),
    createdAt: timestamp,
    updatedAt: timestamp,
    legacyProfile: true,
  }
  const nextProfiles = [profile]
  await writeProfiles(storage, nextProfiles)
  return mirrorActiveProfile(
    storage,
    profile,
    nextProfiles,
    profileUserData(profile, legacyUserData),
    legacyPostData,
  )
}

async function switchLocalProfile(storage, profileId) {
  const state = await ensureProfileState(storage)
  const profile = findProfile(state.profiles, profileId)
  if (!profile) throw new Error('Local profile not found.')
  const { userData, postData } = await loadProfileData(storage, profile)
  return mirrorActiveProfile(storage, profile, state.profiles, userData, postData)
}

// A save must not mirror a previous snapshot over another in-flight settings change.
async function profileForSave(storage, profileId) {
  const profiles = await readProfiles(storage)
  const profile = findProfile(profiles.length ? profiles : (await ensureProfileState(storage)).profiles, profileId)
  if (!profile) throw new Error('Local profile not found.')
  return profile
}

async function saveProfileUserData(storage, profileId, userData) {
  const profile = await profileForSave(storage, profileId)
  const normalizedUserData = profileUserData(profile, userData)
  await storage.set(scopedProfileStorageKey(profile.id, 'userData'), normalizedUserData)
  if ((await storage.get(ACTIVE_PROFILE_KEY)) === profile.id) {
    await storage.set('userData', normalizedUserData)
  }
  return normalizedUserData
}

function saveProfilePostData(storage, profileId, postData) {
  return withProfileRegistry(async () => {
    const profile = await profileForSave(storage, profileId)
    const normalizedPostData = normalizePostData(postData)
    if (forApplicant(normalizedPostData, profile.id) !== normalizedPostData)
      throw new Error('This Workspace job belongs to another applicant.')
    const sharedPostData = extractSharedPostData(normalizedPostData)
    const profilePostData = extractProfilePostData(normalizedPostData, sharedPostData)
    await storage.set(scopedProfileStorageKey(profile.id, 'postData'), profilePostData)
    await saveSharedPostData(storage, sharedPostData, profile.id)
    return mergePostData(sharedPostData, profilePostData, profile.id)
  })
}

async function saveSharedPostData(storage, postData, profileId) {
  const sharedPostData = extractSharedPostData(postData)
  const mirror = extractSharedPostData(await storage.get(SHARED_POST_DATA_KEY))
  const active = await storage.get(ACTIVE_PROFILE_KEY)
  if (globalThis.workspaceJobRequest(sharedPostData)) {
    if (profileId !== active || forApplicant(sharedPostData, active) !== sharedPostData) return sharedPostData
    if (!globalThis.workspaceJobRequest(mirror)) await storage.set(ORDINARY_POST_DATA_KEY, mirror)
  } else if (globalThis.workspaceJobRequest(mirror) && profileId !== active) {
    // A chat edit on an inactive profile must not replace a linked panel job.
    await storage.set(ORDINARY_POST_DATA_KEY, sharedPostData)
    return sharedPostData
  }
  await storage.set(SHARED_POST_DATA_KEY, sharedPostData)
  return sharedPostData
}

function nextUniqueProfileId(profiles, idFactory) {
  let id = cleanProfileId(idFactory())
  const existing = new Set(profiles.map((profile) => profile.id))
  if (!existing.has(id)) return id
  let suffix = 2
  while (existing.has(`${id}-${suffix}`)) suffix += 1
  return `${id}-${suffix}`
}

async function createLocalProfile(storage, name, options = {}) {
  const state = await ensureProfileState(storage, options)
  const timestamp = nowIso(options)
  const id = nextUniqueProfileId(state.profiles, options.idFactory || createProfileId)
  const profile = {
    id,
    name: cleanProfileName(name),
    createdAt: timestamp,
    updatedAt: timestamp,
    legacyProfile: false,
  }
  const profiles = [...state.profiles, profile]
  await writeProfiles(storage, profiles)
  await storage.set(scopedProfileStorageKey(id, 'userData'), blankUserData(profile))
  await storage.set(scopedProfileStorageKey(id, 'postData'), {})
  if (options.switchTo === false) {
    const activeProfile = findProfile(profiles, await storage.get(ACTIVE_PROFILE_KEY)) || state.activeProfile
    const { userData, postData } = await loadProfileData(storage, activeProfile)
    return mirrorActiveProfile(storage, activeProfile, profiles, userData, postData)
  }
  return mirrorActiveProfile(storage, profile, profiles, blankUserData(profile), await loadSharedPostData(storage, {}, id))
}

async function renameLocalProfile(storage, profileId, name, options = {}) {
  const state = await ensureProfileState(storage, options)
  const timestamp = nowIso(options)
  const profiles = state.profiles.map((profile) => profile.id === profileId
    ? { ...profile, name: cleanProfileName(name), updatedAt: timestamp }
    : profile)
  const profile = findProfile(profiles, profileId)
  if (!profile) throw new Error('Local profile not found.')
  await writeProfiles(storage, profiles)
  const { userData, postData } = await loadProfileData(storage, profile)
  await storage.set(scopedProfileStorageKey(profile.id, 'userData'), userData)
  if ((await storage.get(ACTIVE_PROFILE_KEY)) === profile.id) {
    return mirrorActiveProfile(storage, profile, profiles, userData, postData)
  }
  return switchLocalProfile(storage, await storage.get(ACTIVE_PROFILE_KEY))
}

async function removeProfileStorage(storage, profileId) {
  await storage.remove(scopedProfileStorageKey(profileId, 'userData'))
  await storage.remove(scopedProfileStorageKey(profileId, 'postData'))
  await storage.remove(scopedProfileStorageKey(profileId, PROFILE_CHAT_STATE_KEY))
  await storage.remove(scopedProfileStorageKey(profileId, PROFILE_CHAT_RELAY_ENABLED_KEY))
  await storage.remove(folderSyncStorageKey(profileId))
}

async function deleteLocalProfile(storage, profileId, options = {}) {
  const state = await ensureProfileState(storage, options)
  const profile = findProfile(state.profiles, profileId)
  if (!profile) return state

  await options.deleteProfileRecords?.(profile.id)
  await removeProfileStorage(storage, profile.id)

  let profiles = state.profiles.filter((candidate) => candidate.id !== profile.id)
  if (!profiles.length) {
    const timestamp = nowIso(options)
    const replacement = {
      id: nextUniqueProfileId([], options.idFactory || createProfileId),
      name: DEFAULT_PROFILE_NAME,
      createdAt: timestamp,
      updatedAt: timestamp,
      legacyProfile: false,
    }
    profiles = [replacement]
    await writeProfiles(storage, profiles)
    return mirrorActiveProfile(storage, replacement, profiles, blankUserData(replacement), await loadSharedPostData(storage, {}, replacement.id))
  }

  await writeProfiles(storage, profiles)
  const currentActiveId = await storage.get(ACTIVE_PROFILE_KEY)
  const nextActiveProfile = currentActiveId === profile.id
    ? profiles[0]
    : findProfile(profiles, currentActiveId) || profiles[0]
  const { userData, postData } = await loadProfileData(storage, nextActiveProfile)
  return mirrorActiveProfile(storage, nextActiveProfile, profiles, userData, postData)
}

async function applyIfCurrentProfileSession(session, getCurrentSession, apply) {
  if (session !== getCurrentSession()) return false
  await apply()
  return true
}

export {
  ACTIVE_PROFILE_KEY,
  DEFAULT_PROFILE_ID,
  DEFAULT_PROFILE_NAME,
  FOLDER_SYNC_KEY,
  LEGACY_FOLDER_SYNC_KEY,
  PROFILE_CHAT_STATE_KEY,
  PROFILE_CHAT_RELAY_ENABLED_KEY,
  PROFILE_APPLICATION_POST_KEYS,
  PROFILES_KEY,
  SHARED_POST_DATA_KEY,
  applyIfCurrentProfileSession,
  createLocalProfile,
  deleteLocalProfile,
  ensureProfileState,
  extractProfilePostData,
  extractSharedPostData,
  folderSyncStorageKey,
  legacyFolderSyncStorageKeys,
  loadProfileData,
  loadSharedPostData,
  mergePostData,
  normalizePostData,
  profileUserData,
  renameLocalProfile,
  saveProfilePostData,
  saveSharedPostData,
  saveProfileUserData,
  scopedProfileStorageKey,
  stablePostIdentity,
  switchLocalProfile,
}
