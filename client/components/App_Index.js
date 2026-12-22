import React, { useEffect, useRef, useState } from 'react'
import ReactDOM from 'react-dom'
import './../style.css'
import Apply from './app/App_Apply.js'
import SubmitRequest from './app/SubmitRequest.js'
import { Popover } from './app/App_Popover.js'
import { route, showToast } from '../router.js'
import Tour from './app/App_Tour.js'
import { getIndexedDbItem, removeIndexedDbItem, setIndexedDbItem } from '../table.js'
import { telegramCommand } from '../telegram_bridge.js'
import { createProfileChatRuntime } from '../profile_chat_runtime.js'
import {
  createLocalProfile,
  deleteLocalProfile,
  ensureProfileState,
  profileUserData,
  renameLocalProfile,
  saveProfilePostData,
  saveProfileUserData,
  switchLocalProfile,
} from '../profile_storage.js'
import { deleteProfileRecords } from '../../shared/profile_db.js'

const LOCAL_USERNAME = 'local'

const asArray = (value) => Array.isArray(value) ? value : []

function createStorageAdapter() {
  const hasChromeStorage = () => !!globalThis.chrome?.storage?.local
  return {
    get: async (key) => {
      if (hasChromeStorage() && window.getChromeStorage) return window.getChromeStorage(key)
      return getIndexedDbItem(key)
    },
    set: async (key, value) => {
      if (hasChromeStorage() && window.setChromeStorage) return window.setChromeStorage(key, value)
      return setIndexedDbItem(key, value)
    },
    remove: async (key) => {
      if (hasChromeStorage() && window.removeChromeStorage) return window.removeChromeStorage(key)
      return removeIndexedDbItem(key)
    },
  }
}

function ProfileSwitcher({ profiles, activeProfile, onSwitch, onCreate, onRename, onDelete }) {
  const [busy, setBusy] = useState(false)
  const activeId = activeProfile?.id || ''

  const run = async (operation) => {
    if (busy) return
    setBusy(true)
    try {
      await operation()
    } finally {
      setBusy(false)
    }
  }

  const handleCreate = () => run(async () => {
    const name = window.prompt('Profile name', `Profile ${(profiles?.length || 0) + 1}`)
    if (!name?.trim()) return
    await onCreate(name.trim())
  })

  const handleRename = () => run(async () => {
    if (!activeProfile) return
    const name = window.prompt('Profile name', activeProfile.name)
    if (!name?.trim()) return
    await onRename(activeProfile.id, name.trim())
  })

  const handleDelete = () => run(async () => {
    if (!activeProfile) return
    const isLast = profiles.length <= 1
    const confirmed = window.confirm(isLast
      ? 'Delete this profile and start a blank one?'
      : 'Delete this profile?')
    if (!confirmed) return
    await onDelete(activeProfile.id)
  })

  return (
    <div className="profileSwitcher" aria-label="Profiles">
      <label className="visuallyHidden" htmlFor="profile-switcher-select">Profile</label>
      <select
        id="profile-switcher-select"
        name="profileSwitcher"
        aria-label="Profile"
        disabled={busy}
        value={activeId}
        onChange={(event) => run(() => onSwitch(event.target.value))}
      >
        {profiles.map((profile) => (
          <option key={profile.id} value={profile.id}>{profile.name}</option>
        ))}
      </select>
      <button type="button" disabled={busy} onClick={handleCreate}>New</button>
      <button type="button" disabled={busy || !activeProfile} onClick={handleRename}>Rename</button>
      <button type="button" className="remove" disabled={busy || !activeProfile} onClick={handleDelete}>Delete</button>
    </div>
  )
}

function App({ initialProfileState, storage }) {
  const [tour, setTour] = useState(localStorage.getItem('tour'))
  const [showWelcome, setShowWelcome] = useState(tour !== 'never')
  const [hideStorageNotice, setHideStorageNotice] = useState(localStorage.getItem('storageNotice'))
  const [profiles, setProfiles] = useState(initialProfileState.profiles)
  const [activeProfile, setActiveProfile] = useState(initialProfileState.activeProfile)
  const [userData, setUserData] = useState(initialProfileState.userData || {})
  const [postData, setPostData] = useState(initialProfileState.postData || {})
  const [init, setInit] = useState(true)
  const activeProfileRef = useRef(initialProfileState.activeProfile)
  const profilesRef = useRef(initialProfileState.profiles)
  const profileSessionRef = useRef(1)
  const profileChatRuntimeRef = useRef(null)

  const setProfileGlobals = (profile, user, post) => {
    activeProfileRef.current = profile
    window.activeProfileId = profile.id
    window.profileSession = profileSessionRef.current
    window.userData = user
    window.postData = post
  }
  const activeProfileTurn = (profileId, session) => profileId === activeProfileRef.current?.id && (session === null || session === undefined || session === profileSessionRef.current), applySettingsFromRows = (rows) => { let value = rows?.[0]?.text || {}; try { if (typeof value === 'string') value = JSON.parse(value) } catch { value = {} } return value && typeof value === 'object' && !Array.isArray(value) ? value : {} }
  const catalogApplicantInfoForActiveProfile = async ({ profileId = activeProfileRef.current?.id, profileSession = profileSessionRef.current, source = '', context = {} } = {}) => {
    try {
      if (!activeProfileTurn(profileId, profileSession)) return { type: 'staleProfile' }
      let rows = await route({ profileId, profileSession }, '/userinfo_view/applysettings'); if (!activeProfileTurn(profileId, profileSession) || rows?.type === 'staleProfile') return { type: 'staleProfile' }; const aiNotes = applySettingsFromRows(rows).aiNotes || ''
      const update = await route({ catalogAiNotes: true, aiNotes, context: { source, ...context, applicantBio: window.userData?.bio?.[0]?.text || '', selectedResume: window.userData?.editorData?.resume || {} }, profileId, profileSession }, '/extension_chat')
      if (!activeProfileTurn(profileId, profileSession) || typeof update?.aiNotes !== 'string') return { type: 'staleProfile' }
      rows = await route({ profileId, profileSession }, '/userinfo_view/applysettings')
      if (!activeProfileTurn(profileId, profileSession) || rows?.type === 'staleProfile' || (applySettingsFromRows(rows).aiNotes || '') !== aiNotes) return { type: 'staleProfile' }
      const applySettings = { ...applySettingsFromRows(rows), aiNotes: update.aiNotes }
      if (!await route({ applysettings: applySettings, profileId, profileSession }, '/userinfo_update_single')) return
      if (!activeProfileTurn(profileId, profileSession)) return { type: 'staleProfile' }
      window.userData = { ...(window.userData || {}), applySettings: rows?.length ? [{ ...rows[0], text: applySettings }] : [{ text: applySettings }] }
    } catch (error) { console.log('catalogApplicantInfoForActiveProfile:', error) }
  }

  useEffect(() => {
    localStorage.setItem('tour', tour)
  }, [tour])

  useEffect(() => {
    profilesRef.current = profiles
  }, [profiles])

  useEffect(() => {
    if (hideStorageNotice) localStorage.setItem('storageNotice', hideStorageNotice)
  }, [hideStorageNotice])

  const loadLocalUserData = async (storedUserData = userData, session = profileSessionRef.current) => {
    const profile = activeProfileRef.current || activeProfile || { id: LOCAL_USERNAME, name: 'Default Profile' }
    const baseUserData = profileUserData(profile, {
      ...storedUserData,
      username: storedUserData?.username || profile.id || LOCAL_USERNAME,
      editorData: storedUserData?.editorData || {},
    })

    window.userData = baseUserData

    const [applySettings, bio, resumes, coverletters, openaikey] = await Promise.all([
      route(false, '/userinfo_view/applysettings'),
      route(false, '/userinfo_view/bio'),
      route(false, '/userinfo_view/resumetemplates'),
      route(false, '/userinfo_view/coverlettertemplates'),
      route(false, '/userinfo_view/openaikey'),
    ])

    if (session !== profileSessionRef.current || profile.id !== activeProfileRef.current?.id) return false

    const nextUserData = {
      ...baseUserData,
      applySettings: asArray(applySettings),
      bio: asArray(bio),
      resumes: asArray(resumes),
      coverletters: asArray(coverletters),
      openaikey: asArray(openaikey),
    }

    setUserData(nextUserData)
    window.userData = nextUserData
    await saveProfileUserData(storage, profile.id, nextUserData)
    return nextUserData
  }

  const reloadApp = async () => {
    await loadLocalUserData(userData, profileSessionRef.current)
  }

  const activateWorkspace = async (workspace) => {
    const session = profileSessionRef.current + 1
    profileSessionRef.current = session
    const baseUserData = profileUserData(workspace.activeProfile, workspace.userData)
    const nextPostData = workspace.postData || {}

    setProfiles(workspace.profiles)
    profilesRef.current = workspace.profiles
    setActiveProfile(workspace.activeProfile)
    setProfileGlobals(workspace.activeProfile, baseUserData, nextPostData)
    setUserData(baseUserData)
    setPostData(nextPostData)
    localStorage.setItem('postText', nextPostData?.text || '')

    await loadLocalUserData(baseUserData, session)
  }

  const handleCreateProfile = async (name) => {
    const workspace = await createLocalProfile(storage, name, { switchTo: true })
    await activateWorkspace(workspace)
    showToast('Profile created.')
  }

  const handleSwitchProfile = async (profileId) => {
    if (!profileId || profileId === activeProfileRef.current?.id) return
    const workspace = await switchLocalProfile(storage, profileId)
    await activateWorkspace(workspace)
    showToast('Profile switched.')
  }

  const handleRenameProfile = async (profileId, name) => {
    const workspace = await renameLocalProfile(storage, profileId, name)
    await activateWorkspace(workspace)
    showToast('Profile renamed.')
  }

  const handleDeleteProfile = async (profileId) => {
    if (window.location.protocol === 'chrome-extension:') {
      await telegramCommand(profileId, 'disconnect')
    }
    const workspace = await deleteLocalProfile(storage, profileId, { deleteProfileRecords })
    await activateWorkspace(workspace)
    showToast('Profile deleted.')
  }

  useEffect(() => {
    if (postData && typeof postData === 'object') {
      if (postData.text) localStorage.setItem('postText', postData.text)
      saveProfilePostData(storage, activeProfileRef.current.id, postData)
        .catch((error) => console.error('Unable to save profile post data:', error))
      window.postData = postData
    }
  }, [postData])

  useEffect(() => {
    if (init) {
      setInit(false)
      return
    }
    saveProfileUserData(storage, activeProfileRef.current.id, userData)
      .catch((error) => console.error('Unable to save profile user data:', error))
    window.userData = userData
  }, [userData])

  useEffect(() => {
    const initializeApp = async () => {
      setProfileGlobals(activeProfileRef.current, userData, postData)
      await loadLocalUserData(userData, profileSessionRef.current)
    }

    window.setPostData = setPostData
    window.reloadApp = reloadApp
    window.catalogApplicantInfoForActiveProfile = catalogApplicantInfoForActiveProfile
    const profileChatRuntime = createProfileChatRuntime({
      storage,
      route,
      getActiveProfileId: () => activeProfileRef.current?.id || '',
      isProfileVisible: (profileId) => window.visibleChatProfileId === profileId,
      onVisibleProfileChatState: (profileId, state) => window.handleProfileChatStateUpdate?.(profileId, state),
    })
    profileChatRuntimeRef.current = profileChatRuntime
    window.profileChatRuntime = profileChatRuntime
    window.applyProfileToContent = async (profileId) => {
      const profile = profilesRef.current.find((candidate) => candidate.id === profileId)
      if (!profile) throw new Error('Local profile not found.')
      return profileChatRuntime.applyProfileToContent({ profile, passToContent: window.passToContent })
    }
    window.generateProfileDocument = async (profileId, documentType = 'resume') => {
      const profile = profilesRef.current.find((candidate) => candidate.id === profileId)
      if (!profile) throw new Error('Local profile not found.')
      return profileChatRuntime.generateProfileDocument({ profile, documentType })
    }
    initializeApp()
    return () => {
      if (window.profileChatRuntime === profileChatRuntime) delete window.profileChatRuntime
      if (window.catalogApplicantInfoForActiveProfile === catalogApplicantInfoForActiveProfile) delete window.catalogApplicantInfoForActiveProfile
      if (profileChatRuntimeRef.current === profileChatRuntime) profileChatRuntimeRef.current = null
      delete window.applyProfileToContent
      delete window.generateProfileDocument
    }
  }, [])

  const isEx = window.origin.startsWith('chrome-extension')
  const welcomeView = showWelcome && (
    <Popover id="popover-welcome"
      title="Welcome to Free Job Apps"
      onClose={() => setShowWelcome(false)}
    >
      <div className="welcomeSplash">
        <div className="welcomeSplash__intro">
          <span className="welcomeSplash__eyebrow">Chrome side panel</span>
          <p>
            Add your details and application materials once, then open a job posting
            to tailor your resume, cover letter, and application answers automatically,
            or with a chatbot.
          </p>
        </div>

        <div className="welcomeSplash__workflow" aria-label="Free Job Apps workflow">
          <div>
            <strong>1. Prepare</strong>
            <span>Add your resume, bio, AI provider, and application settings.</span>
          </div>
          <div>
            <strong>2. Load</strong>
            <span>Use Load Job while browsing a job page, or paste a job description manually.</span>
          </div>
          <div>
            <strong>3. Apply</strong>
            <span>Use Apply on supported forms to fill answers and upload generated PDFs.</span>
          </div>
        </div>

        <div className="welcomeSplash__mode">
          <div>
            <strong>Stored on your device</strong>
            <span>Free Job Apps stores your profile, applications, API keys, and application materials on your device. You can also sync them to a folder you choose.</span>
          </div>
          <div>
            <strong>Personal Telegram bot</strong>
            <span>Link a dedicated bot in Chat to ask questions from your phone. Telegram receives bot messages and replies. Replies use the AI provider you choose in Settings.</span>
          </div>
          <div>
            <strong>Free PDF generation</strong>
            <span>PDFs are generated in your browser with packaged Pandoc and SwiftLaTeX compiler files. Document and template content is not uploaded to a PDF service.</span>
          </div>
        </div>

        <div className="welcomeSplash__actions">
          <button onClick={() => { setShowWelcome(false); setTour('never') }} className="remove welcomeSplash__secondary">
            Don't Show Again
          </button>
          <Tour setShowWelcome={setShowWelcome} className="welcomeSplash__primary" />
        </div>
      </div>
    </Popover>
  )

  const storageNotice = !hideStorageNotice && (
    <div id="gdpr">
      <p>
        Your profile and documents are saved locally. AI requests send relevant content to your selected provider. Optional bot chats also send messages and replies through Telegram.
      </p>
      <div>
        <button onClick={() => setHideStorageNotice(Date.now())}>Okay</button>
      </div>
    </div>
  )

  const toast = (msg) => <div id="toast" className="toast">{msg}</div>
  const loading = (msg) => <div id="loading">{msg} <div className="spinner"></div></div>

  if (!userData) return <div>{toast('Loading...')}{loading('Loading...')}</div>

  const logoStyle = { fontSize: '1.5rem', padding: '1rem 0px 0px 1rem', fontWeight: 'bold' }

  return (
    <div id="resumetool">
      {welcomeView}
      {storageNotice}
      {toast('Success!')}
      {loading('Running Requested Task...')}

      <div id="topnav">
        <div className={isEx ? 'requestBar' : undefined} style={logoStyle}>
          <b>Free Job Apps</b>
          {isEx && <SubmitRequest key={activeProfile.id}
            profile={userData.profileId === activeProfile.id ? userData : null} />}
        </div>
        <ProfileSwitcher
          profiles={profiles}
          activeProfile={activeProfile}
          onSwitch={handleSwitchProfile}
          onCreate={handleCreateProfile}
          onRename={handleRenameProfile}
          onDelete={handleDeleteProfile}
        />
      </div>

      <Apply
        key={activeProfile?.id || LOCAL_USERNAME}
        activeProfile={activeProfile}
        storage={storage}
        userData={userData}
        postData={postData}
        setPostData={setPostData}
        showToast={showToast}
        setUserData={setUserData}
        getProfileSession={() => profileSessionRef.current}
      />
      {!hideStorageNotice && <div style={{ marginBottom: isEx ? '5rem' : '3rem' }}></div>}
    </div>
  )
}

(async () => {
  const storage = createStorageAdapter()
  const profileState = await ensureProfileState(storage)
  window.activeProfileId = profileState.activeProfile.id
  window.profileSession = 1
  window.userData = profileState.userData
  window.postData = profileState.postData || {}
  ReactDOM.render(<App initialProfileState={profileState} storage={storage} />, document.getElementById('root'))
})()

if (window.origin.startsWith('chrome-extension')) {
  document.body.setAttribute('data-chrome-extension', 'true')
}

export default App
