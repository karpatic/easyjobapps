import React, { useEffect, useRef, useState } from 'react'
import { checkRelease, isNewer, preferenceKey, releasePage } from '../../extension_updates.js'
import './extension_updates.css'

export default function ExtensionUpdates() {
  const dialog = useRef(null)
  const [automatic, setAutomatic] = useState(false)
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState(false)
  const [storageError, setStorageError] = useState(false)
  const installed = chrome.runtime.getManifest().version_name
  const available = isNewer(result?.version, installed)

  async function check(manual = false) {
    setBusy(true)
    try {
      const value = await navigator.locks.request('extension-update-check',
        () => checkRelease(chrome.storage.local, manual))
      setResult(value)
      setStorageError(false)
    } catch {
      setStorageError(true)
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    const changed = changes => {
      if (changes[preferenceKey]) setAutomatic(changes[preferenceKey].newValue === true)
    }
    chrome.storage.local.onChanged.addListener(changed)
    chrome.storage.local.get(preferenceKey).then(saved => {
      if (saved[preferenceKey] === true) {
        setAutomatic(true)
        check()
      }
    }).catch(() => setStorageError(true))
    return () => chrome.storage.local.onChanged.removeListener(changed)
  }, [])

  async function toggle(enabled) {
    try {
      await chrome.storage.local.set({ [preferenceKey]: enabled })
      setAutomatic(enabled)
      setStorageError(false)
      if (enabled) check()
    } catch {
      setStorageError(true)
    }
  }

  return (
    <>
      <button type="button" className="requestTrigger updatesTrigger" data-available={available}
        aria-haspopup="dialog" onClick={() => dialog.current.showModal()}>
        {available ? 'Update available' : 'Updates'}
      </button>
      <dialog className="extensionUpdates" aria-labelledby="updates-title" ref={dialog}>
        <header>
          <h2 id="updates-title">Extension updates</h2>
          <button type="button" onClick={() => dialog.current.close()} aria-label="Close updates">×</button>
        </header>
        <p>Installed · {installed}</p>
        <div className="updatesResult" role="status" aria-live="polite">
          {busy ? 'Checking GitHub…' : storageError ? 'Could not access Chrome storage. Try reopening the panel.'
            : !result ? 'Check GitHub for a newer extension ZIP.'
            : !result.version ? 'Could not verify a release. Try again later.'
            : available ? <><strong>Update available</strong><br />{result.version}</>
            : 'No newer extension ZIP found.'}
          {result && !busy && !storageError && <small>Last checked {new Date(result.checkedAt).toLocaleString()}</small>}
        </div>
        <div className="updatesActions">
          <button type="button" onClick={() => check(true)} disabled={busy}>Check now</button>
          <a href={releasePage(available ? result.version : null)} target="_blank" rel="noopener noreferrer">
            {available ? 'View release' : 'GitHub releases'} ↗
          </a>
        </div>
        <label>
          <input type="checkbox" checked={automatic} disabled={busy} onChange={e => toggle(e.target.checked)} />
          Check when I open Free Job Apps
        </label>
        <p>Automatic checks run at most once a day across all profiles. No job, profile or API key is sent.</p>
        <details open={available}>
          <summary>Update without losing profiles</summary>
          <ol>
            <li>Download the extension ZIP under Assets. Save your work and close the panel.</li>
            <li>Extract the ZIP. Replace the files in the <strong>same extension folder</strong>.</li>
            <li>Open <code>chrome://extensions</code> and click <strong>Reload</strong> on Free Job Apps. Removing it can erase your data.</li>
          </ol>
        </details>
      </dialog>
    </>
  )
}
