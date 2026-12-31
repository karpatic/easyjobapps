import React, { useEffect, useRef, useState } from 'react'
import ReactDOM from 'react-dom'
import './../style.css'
import Apply from './app/App_Apply.js'
import { updateAutomaticNotes } from './app/apply/automaticNotes.js'
import SubmitRequest from './app/SubmitRequest.js'
import ExtensionUpdates from './app/ExtensionUpdates.js'
import { Popover } from './app/App_Popover.js'
import { route, showToast } from '../router.js'
import Tour from './app/App_Tour.js'
import { getIndexedDbItem, removeIndexedDbItem, setIndexedDbItem } from '../table.js'
import { telegramCommand } from '../telegram_bridge.js'
import { createProfileChatRuntime } from '../profile_chat_runtime.js'
import {
  PROFILES_KEY,
  withProfileRegistry,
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
import { getResumeCareer } from '../../shared/gpt_db.js'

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
      {window.location.protocol === 'chrome-extension:' &&
        <button type="button" disabled={busy} title="Open profiles, sharing and sync in a new tab"
          onClick={() => run(async () => {
            try {
              await chrome.tabs.create({ url: chrome.runtime.getURL('workspace/index.html') })
            } catch {
              showToast('Could not open Workspace. Update the extension and try again.')
            }
          })}>Workspace</button>}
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
  const catalogApplicantInfoForActiveProfile = async ({ profileId = activeProfileRef.current?.id, profileSession = profileSessionRef.current, source = '', context = {} } = {}) => {
    const current = () => profileId === activeProfileRef.current?.id &&
      (profileSession == null || profileSession === profileSessionRef.current)
    try {
      return await updateAutomaticNotes({ profileId, profileSession, source, context }, current, route)
    } catch {
      // Optional notes must not block the application or log applicant information.
    }
  }

  useEffect(() => {
    localStorage.setItem('tour', tour)
  }, [tour])

  // A copy imported in Workspace appears here without switching the current applicant.
  useEffect(() => {
    const changes = globalThis.chrome?.storage?.onChanged
    if (!changes) return
    const refresh = (records, area) => {
      const next = records[PROFILES_KEY]?.newValue
      if (area === 'local' && Array.isArray(next) && next.some(p => p.id === activeProfileRef.current?.id)) {
        setProfiles(next)
      }
    }
    changes.addListener(refresh)
    return () => changes.removeListener(refresh)
  }, [])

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
    localStorage.setItem('postText', globalThis.workspaceJobRequest(nextPostData) ? '' : nextPostData?.text || '')

    await loadLocalUserData(baseUserData, session)
  }

  const handleCreateProfile = async (name) => {
    const workspace = await withProfileRegistry(() => createLocalProfile(storage, name, { switchTo: true }))
    await activateWorkspace(workspace)
    showToast('Profile created.')
  }

  const handleSwitchProfile = async (profileId) => {
    if (!profileId || profileId === activeProfileRef.current?.id) return
    const workspace = await withProfileRegistry(() => switchLocalProfile(storage, profileId))
    await activateWorkspace(workspace)
    showToast('Profile switched.')
  }

  const handleRenameProfile = async (profileId, name) => {
    const workspace = await withProfileRegistry(() => renameLocalProfile(storage, profileId, name))
    await activateWorkspace(workspace)
    showToast('Profile renamed.')
  }

  const handleDeleteProfile = async (profileId) => {
    if (window.location.protocol === 'chrome-extension:') {
      await telegramCommand(profileId, 'disconnect')
    }
    const workspace = await withProfileRegistry(() => deleteLocalProfile(storage, profileId, { deleteProfileRecords }))
    await activateWorkspace(workspace)
    showToast('Profile deleted.')
  }

  useEffect(() => {
    if (postData && typeof postData === 'object') {
      if (postData.text && !globalThis.workspaceJobRequest(postData)) localStorage.setItem('postText', postData.text)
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
    window.resumeCareerForActiveProfile = async ({ profileId, profileSession, posting }) => {
      const current = () => profileId === activeProfileRef.current?.id &&
        (profileSession == null || profileSession === profileSessionRef.current)
      if (!current()) return null
      const career = await getResumeCareer(profileId, posting)
      return current() ? career : null
    }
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
      delete window.resumeCareerForActiveProfile
      delete window.applyProfileToContent
      delete window.generateProfileDocument
    }
  }, [])

  const isEx = window.origin.startsWith('chrome-extension')
  const hostedLink = !isEx && (
    <a className="hostedWorkspaceLink" href="https://t.me/EasyJobAppsBot?start=web" target="_blank" rel="noopener noreferrer">
      Sign in with Telegram
    </a>
  )
  const welcomeView = showWelcome && (
    <Popover id="popover-welcome"
      title="Welcome to Free Job Apps"
      onClose={() => setShowWelcome(false)}
    >
      <div className="welcomeSplash">
        <div className="welcomeSplash__intro">
          <span className="welcomeSplash__eyebrow">{isEx ? 'Chrome side panel' : 'Offline editor'}</span>
          {!isEx && <p>{hostedLink} to open your online profiles. Your files here stay separate.</p>}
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
        <div className={isEx ? 'requestBar' : undefined} style={isEx ? undefined : logoStyle}>
          <b>Free Job Apps</b>
          {!isEx && <div className="offlineWorkspace">Offline editor · {hostedLink}</div>}
          {isEx && <div className="panelTools">
            <ExtensionUpdates />
            <SubmitRequest key={activeProfile.id}
              profile={userData.profileId === activeProfile.id ? userData : null} />
          </div>}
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
  const profileState = await withProfileRegistry(() => ensureProfileState(storage))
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
