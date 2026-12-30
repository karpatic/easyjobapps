import React, { useEffect, useRef, useState } from 'react'
import { writePortable } from '../../../../miniapp/portable.js'
import { route } from '../../../router.js'
import { getIndexedDbItem, setIndexedDbItem } from '../../../table.js'
import {
  folderSyncStorageKey,
  legacyFolderSyncStorageKeys,
} from '../../../profile_storage.js'
import {
  applyPortableProfile,
  buildPortableProfile,
  createFolderObserver,
  findProfileName,
  migrateProfileFile,
  profileFilename,
  pushPortableProfilePackage,
  readConnectedProfileText,
  readFileText,
  sha256,
  validatePortableProfile,
} from '../local-folder-sync.js'
import {
  CHOOSE_LOCAL_FOLDER_STATUS,
  clearUnavailableFolderSyncHandle,
  enableLocalFolderExport,
  getLocalFolderSyncControls,
  resolveLocalFolderSyncActionFailure,
  resolveLocalFolderSyncRestoreState,
} from './local-folder-sync-ui-state.js'

const LOCAL_SYNC_OWNER = 'local-extension-profile'
const LOCAL_PROFILE_NAMESPACE = 'local'

function stateHash(userData, postData) {
  const profile = buildPortableProfile(userData, postData)
  return sha256(JSON.stringify({ profile: profile.profile, currentApplication: profile.currentApplication }))
}

async function permissionFor(handle, request = false) {
  let permission = await handle.queryPermission({ mode: 'readwrite' })
  if (permission !== 'granted' && request) permission = await handle.requestPermission({ mode: 'readwrite' })
  return permission
}

const iconButtonStyle = {
  alignItems: 'center',
  display: 'inline-flex',
  height: '32px',
  justifyContent: 'center',
  padding: '0',
  width: '32px',
}

function IconSvg({ children }) {
  return (
    <svg aria-hidden="true" fill="none" height="18" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24" width="18">
      {children}
    </svg>
  )
}

function FolderIcon() {
  return (
    <IconSvg>
      <path d="M3 6h7l2 2h9v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <path d="M3 10h18" />
    </IconSvg>
  )
}

function PullIcon() {
  return (
    <IconSvg>
      <path d="M12 3v12" />
      <path d="m7 10 5 5 5-5" />
      <path d="M5 21h14" />
    </IconSvg>
  )
}

function PushIcon() {
  return (
    <IconSvg>
      <path d="M12 21V9" />
      <path d="m7 14 5-5 5 5" />
      <path d="M5 3h14" />
    </IconSvg>
  )
}

function LocalFolderSync({ visible, activeProfile, userData, postData, setUserData, setPostData, showToast }) {
  const supported = typeof window.showDirectoryPicker === 'function'
  const observerSupported = location.protocol === 'chrome-extension:' && typeof globalThis.FileSystemObserver === 'function'
  const profileId = activeProfile?.id || userData?.profileId || userData?.username || LOCAL_PROFILE_NAMESPACE
  const owner = `${LOCAL_SYNC_OWNER}:${profileId}`
  const profileNamespace = userData?.profileName || userData?.username || LOCAL_PROFILE_NAMESPACE
  const folderSyncKey = folderSyncStorageKey(profileId)
  const legacyFolderSyncKeys = legacyFolderSyncStorageKeys(profileId, {
    includeGlobalLegacy: !!activeProfile?.legacyProfile,
  })
  const legacyFolderSyncKeyList = legacyFolderSyncKeys.join('\u0000')
  const [record, setRecord] = useState(null)
  const [, setStatus] = useState('Loading local folder settings...')
  const [busy, setBusy] = useState(false)
  const recordRef = useRef(null)
  const queueRef = useRef(Promise.resolve())
  const keyRef = useRef(folderSyncKey)
  keyRef.current = folderSyncKey

  const saveRecord = async (next) => {
    const owned = { ...next, owner }
    await setIndexedDbItem(folderSyncKey, owned)
    if (keyRef.current === folderSyncKey) {
      recordRef.current = owned
      setRecord(owned)
    }
    return owned
  }

  const enqueue = (operation) => {
    queueRef.current = queueRef.current.then(operation, operation)
    return queueRef.current
  }

  useEffect(() => {
    let active = true
    recordRef.current = null
    setRecord(null)
    setStatus('Loading local folder settings...')
    ;(async () => {
      try {
        const saved = await getIndexedDbItem(folderSyncKey)
        let legacySaved = null
        if (!saved) {
          for (const legacyKey of legacyFolderSyncKeys) {
            legacySaved = await getIndexedDbItem(legacyKey)
            if (legacySaved) break
          }
        }
        const restored = saved || legacySaved
        const normalized = restored ? { ...restored, owner } : null
        let permission = null
        if (supported && normalized?.enabled && normalized?.handle) {
          try {
            permission = await permissionFor(normalized.handle)
          } catch (error) {
            console.warn('Unable to query the restored local folder permission:', error)
            permission = 'unavailable'
          }
        }
        if (!active) return
        const restoredState = resolveLocalFolderSyncRestoreState({
          supported,
          restored: normalized,
          owner,
          permission,
        })
        if (restoredState.record && ((legacySaved && !saved) || (normalized?.handle && !restoredState.record.handle))) {
          await setIndexedDbItem(folderSyncKey, restoredState.record)
        }
        recordRef.current = restoredState.record
        setRecord(restoredState.record)
        setStatus(restoredState.status)
      } catch (error) {
        console.error('Unable to restore local folder synchronization:', error)
        if (!active) return
        const fallback = supported ? enableLocalFolderExport({ owner }) : null
        recordRef.current = fallback
        setRecord(fallback)
        setStatus(supported
          ? 'Unable to restore the local folder connection. Choose a folder so Free Job Apps can import from or export to that folder.'
          : 'Unable to restore the local folder connection.')
      }
    })()
    return () => { active = false }
  }, [supported, folderSyncKey, legacyFolderSyncKeyList, owner])

  useEffect(() => {
    if (!observerSupported || record?.owner !== owner || !record?.enabled || !record?.handle || record?.handleUsable === false) return
    let cancelled = false
    let stop = () => {}
    ;(async () => {
      try {
        if (await permissionFor(record.handle) !== 'granted') return
        const disconnect = createFolderObserver(record.handle)
        stop = disconnect
        await disconnect.ready
        if (cancelled) disconnect()
      } catch (error) {
        console.warn('Unable to start the FileSystemObserver experiment:', error)
      }
    })()
    return () => {
      cancelled = true
      stop()
    }
  }, [observerSupported, owner, record?.owner, record?.enabled, record?.handle])

  const enableExport = async () => {
    if (!supported) return
    setBusy(true)
    try {
      await enqueue(async () => {
        const next = enableLocalFolderExport(recordRef.current)
        await saveRecord(next)
        setStatus(CHOOSE_LOCAL_FOLDER_STATUS)
        showToast('Local folder export enabled. Choose a folder so Free Job Apps can import from or export to that folder.')
      })
    } finally {
      setBusy(false)
    }
  }

  const chooseFolder = async () => {
    if (!supported) return
    try {
      const handle = await window.showDirectoryPicker({ id: 'free-job-apps', mode: 'readwrite', startIn: 'downloads' })
      setBusy(true)
      await enqueue(async () => {
        const foundName = await findProfileName(handle, recordRef.current?.profileName, profileNamespace)
        const name = foundName || profileFilename()
        const existingContents = foundName ? await readFileText(handle, name) : null
        const profile = existingContents
          ? validatePortableProfile(JSON.parse(existingContents))
          : null
        const fileHash = existingContents
          ? await sha256(existingContents)
          : null
        const next = {
          enabled: true,
          handle,
          profileName: name,
          needsPull: !!existingContents,
          revision: profile?.revision || 0,
          createdAt: profile?.createdAt || null,
          lastFileHash: fileHash,
          lastStateHash: existingContents ? await sha256(JSON.stringify({
            profile: profile.profile,
            currentApplication: profile.currentApplication,
          })) : null,
          assetHashes: {},
        }
        await saveRecord(next)
        setStatus(foundName
          ? `Existing profile found in ${handle.name}. Import from folder into Free Job Apps to copy that folder profile into Free Job Apps.`
          : `Connected to ${handle.name}. Export from Free Job Apps to folder to save this Free Job Apps profile in that folder.`)
        showToast('Folder selected for importing from folder into Free Job Apps and exporting from Free Job Apps to folder.')
      })
    } catch (error) {
      if (error?.name !== 'AbortError') {
        console.error('Unable to choose the local synchronization folder:', error)
        setStatus('Unable to connect the selected folder.')
      }
    } finally {
      setBusy(false)
    }
  }

  const pullProfile = async () => {
    const current = recordRef.current
    if (!current?.handle || current.owner !== owner) return chooseFolder()
    setBusy(true)
    try {
      let permission
      try {
        permission = await permissionFor(current.handle, true)
      } catch (error) {
        await saveRecord(clearUnavailableFolderSyncHandle(current))
        throw error
      }
      if (permission !== 'granted') {
        await saveRecord(clearUnavailableFolderSyncHandle(current))
        throw new Error('Folder read/write permission was not granted, so Free Job Apps cannot import from or export to that folder.')
      }
      await enqueue(async () => {
        const connected = recordRef.current
        if (connected?.owner !== owner) return
        const contents = await readConnectedProfileText(connected.handle, connected)
        if (!contents) throw new Error('The connected Free Job Apps profile could not be found.')
        const profile = validatePortableProfile(JSON.parse(contents))
        const expectedKey = folderSyncKey
        const assertActive = () => {
          if (keyRef.current !== expectedKey || recordRef.current?.owner !== owner
            || recordRef.current?.handle !== connected.handle) {
            throw new Error('The active Free Job Apps local folder connection changed during synchronization.')
          }
        }
        const ownedRoute = (...args) => {
          assertActive()
          return route(...args)
        }
        const updatedUser = await applyPortableProfile(profile, userData, {
          route: ownedRoute,
          setUserData,
          setPostData: imported => setPostData(current => globalThis.workspaceJobRequest(current) ? current : imported),
          assertActive,
        })
        assertActive()
        const migrated = await migrateProfileFile(
          connected.handle,
          connected.profileName,
          profile.profile.username || profileNamespace,
          await sha256(contents),
          connected.assetHashes,
        )
        await saveRecord({
          ...connected,
          profileName: migrated.name,
          needsPull: false,
          revision: profile.revision,
          createdAt: profile.createdAt,
          lastFileHash: migrated.hash,
          lastStateHash: await stateHash(updatedUser, profile.currentApplication),
          assetHashes: { ...connected.assetHashes, ...migrated.assetHashes },
        })
        setStatus(`Imported revision ${profile.revision} from ${connected.handle.name} into Free Job Apps.`)
        showToast('Imported profile from folder into Free Job Apps.')
      })
    } catch (error) {
      console.error('Unable to pull the local Free Job Apps profile:', error)
      const latest = recordRef.current
      const resolved = resolveLocalFolderSyncActionFailure({ error, latest, owner })
      if (resolved.record !== latest && latest?.owner === owner) {
        await saveRecord(resolved.record)
      }
      setStatus(resolved.status)
    } finally {
      setBusy(false)
    }
  }

  const pushProfile = async () => {
    const current = recordRef.current
    if (!current?.handle || current.owner !== owner) return chooseFolder()
    setBusy(true)
    try {
      let permission
      try {
        permission = await permissionFor(current.handle, true)
      } catch (error) {
        await saveRecord(clearUnavailableFolderSyncHandle(current))
        throw error
      }
      if (permission !== 'granted') {
        await saveRecord(clearUnavailableFolderSyncHandle(current))
        throw new Error('Folder read/write permission was not granted, so Free Job Apps cannot import from or export to that folder.')
      }
      await enqueue(async () => {
        const connected = recordRef.current
        if (keyRef.current !== folderSyncKey || connected?.owner !== owner || connected?.handle !== current.handle) {
          throw new Error('The active Free Job Apps local folder connection changed during synchronization.')
        }
        const pushed = await pushPortableProfilePackage(connected.handle, connected, userData, postData, { owner })
        if (keyRef.current !== folderSyncKey || recordRef.current?.owner !== owner
          || recordRef.current?.handle !== connected.handle) {
          throw new Error('The active Free Job Apps local folder connection changed during synchronization.')
        }
        await saveRecord({
          ...connected,
          profileName: pushed.profileName,
          needsPull: false,
          revision: pushed.revision,
          createdAt: pushed.createdAt,
          lastFileHash: pushed.lastFileHash,
          lastStateHash: await stateHash(userData, postData),
          assetHashes: pushed.assetHashes,
        })
        setStatus(`Exported revision ${pushed.revision} from Free Job Apps to ${connected.handle.name}.`)
        showToast('Exported profile from Free Job Apps to folder.')
      })
    } catch (error) {
      console.error('Unable to push the local Free Job Apps profile:', error)
      const latest = recordRef.current
      const resolved = resolveLocalFolderSyncActionFailure({ error, latest, owner })
      if (resolved.record !== latest && latest?.owner === owner) {
        await saveRecord(resolved.record)
      }
      setStatus(resolved.status)
    } finally {
      setBusy(false)
    }
  }

  if (!visible) return null

  const downloadMiniAppProfile = () => {
    try {
      const json = writePortable(buildPortableProfile(userData, postData))
      const link = document.createElement('a')
      link.download = profileFilename()
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
      try {
        link.href = url
        link.click()
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000)
      }
    } catch {
      showToast('Could not download the Mini App profile. Check your saved profile and try again.')
    }
  }

  const controls = getLocalFolderSyncControls({ supported, busy, record })
  const folderButtonLabel = controls.folderButtonLabel

  return (
    <div style={{ margin: '12px 10px 10px' }}>
      <h2>Local Folder</h2>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        {controls.showExportButton && (
          <button
            aria-label={controls.exportButtonLabel}
            disabled={controls.exportButtonDisabled}
            onClick={enableExport}
            title={controls.exportButtonLabel}
            type="button"
          >
            Export Data
          </button>
        )}
        {controls.showFolderButton && (
          <button
            aria-label={folderButtonLabel}
            disabled={controls.folderButtonDisabled}
            onClick={chooseFolder}
            style={iconButtonStyle}
            title={folderButtonLabel}
            type="button"
          >
            <FolderIcon />
          </button>
        )}
        {controls.showPullButton && controls.showPushButton && (
          <>
            <button
              aria-label={controls.pullButtonLabel}
              disabled={controls.pullButtonDisabled}
              onClick={pullProfile}
              style={iconButtonStyle}
              title={controls.pullButtonLabel}
              type="button"
            >
              <PullIcon />
            </button>
            <button
              aria-label={controls.pushButtonLabel}
              disabled={controls.pushButtonDisabled}
              onClick={pushProfile}
              style={iconButtonStyle}
              title={controls.pushButtonLabel}
              type="button"
            >
              <PushIcon />
            </button>
          </>
        )}
      </div>
      <small style={{ display: 'block', marginTop: '8px' }}>
        Import gets data from the folder; export saves data to it.
        Linked Workspace jobs and their generated files stay on this device.
      </small>
      <small id="miniAppTransferNotice" style={{ display: 'block', margin: '16px 0 8px' }}>
        Save changes first. The Mini App file includes your personal details, notes and current job
        unless the job is linked to Workspace. Linked jobs and their notes stay on this device.
        It excludes saved API keys and bot tokens. Keep it private.
      </small>
      <button type="button" aria-describedby="miniAppTransferNotice" disabled={busy} onClick={downloadMiniAppProfile}>
        Download profile for Telegram Mini App
      </button>
    </div>
  )
}

export default LocalFolderSync
