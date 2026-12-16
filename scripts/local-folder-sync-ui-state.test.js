import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ExternalFileChangedError,
  MissingConnectedProfileFileError,
} from '../client/components/app/local-folder-sync.js'
import {
  clearUnavailableFolderSyncHandle,
  enableLocalFolderExport,
  getLocalFolderSyncControls,
  resolveLocalFolderSyncActionFailure,
  resolveLocalFolderSyncRestoreState,
} from '../client/components/app/apply/local-folder-sync-ui-state.js'

test('local folder controls start with only the Export Data action before folder access is enabled', () => {
  const controls = getLocalFolderSyncControls({ supported: true, record: null })

  assert.equal(controls.stage, 'enable-export')
  assert.equal(controls.showExportButton, true)
  assert.equal(controls.exportButtonLabel, 'Export Data')
  assert.equal(controls.showFolderButton, false)
  assert.equal(controls.showPullButton, false)
  assert.equal(controls.showPushButton, false)
})

test('enabling local folder export moves the UI to only the folder picker action', () => {
  const enabled = enableLocalFolderExport(null)
  const controls = getLocalFolderSyncControls({ supported: true, record: enabled })

  assert.equal(enabled.enabled, true)
  assert.equal(controls.stage, 'choose-folder')
  assert.equal(controls.showExportButton, false)
  assert.equal(controls.showFolderButton, true)
  assert.equal(controls.folderButtonLabel, 'Choose local folder')
  assert.equal(controls.showPullButton, false)
  assert.equal(controls.showPushButton, false)
})

test('a restored usable folder handle hides the picker and shows only import and export actions', () => {
  const controls = getLocalFolderSyncControls({
    supported: true,
    record: {
      enabled: true,
      handle: { name: 'Applications' },
      needsPull: false,
    },
  })

  assert.equal(controls.stage, 'sync-actions')
  assert.equal(controls.showExportButton, false)
  assert.equal(controls.showFolderButton, false)
  assert.equal(controls.showPullButton, true)
  assert.equal(controls.pullButtonLabel, 'Import from folder into Free Job Apps')
  assert.equal(controls.showPushButton, true)
  assert.equal(controls.pushButtonLabel, 'Export from Free Job Apps to folder')
  assert.equal(controls.pushButtonDisabled, false)
})

test('a restored folder that needs import keeps export disabled without showing the picker', () => {
  const controls = getLocalFolderSyncControls({
    supported: true,
    record: {
      enabled: true,
      handle: { name: 'Applications' },
      needsPull: true,
    },
  })

  assert.equal(controls.stage, 'sync-actions')
  assert.equal(controls.showFolderButton, false)
  assert.equal(controls.showPullButton, true)
  assert.equal(controls.pullButtonLabel, 'Import from folder into Free Job Apps')
  assert.equal(controls.showPushButton, true)
  assert.equal(controls.pushButtonLabel, 'Export from Free Job Apps to folder')
  assert.equal(controls.pushButtonDisabled, true)
})

test('missing or unavailable folder handles return enabled export to the folder picker state', () => {
  assert.equal(getLocalFolderSyncControls({
    supported: true,
    record: { enabled: true },
  }).stage, 'choose-folder')

  const cleared = clearUnavailableFolderSyncHandle({
    enabled: true,
    handle: { name: 'Missing' },
    profileName: 'free-job-apps-profile.json',
    needsPull: true,
    lastFileHash: 'old',
    lastStateHash: 'old-state',
    assetHashes: { pdf: { name: 'old.pdf' } },
  })

  assert.equal(cleared.enabled, true)
  assert.equal(cleared.handle, null)
  assert.equal(cleared.profileName, null)
  assert.equal(cleared.needsPull, false)
  assert.deepEqual(cleared.assetHashes, {})
  assert.equal(getLocalFolderSyncControls({ supported: true, record: cleared }).stage, 'choose-folder')
})

test('missing connected profile failures clear the local folder record to the picker state', () => {
  const latest = {
    enabled: true,
    owner: 'local-extension-profile:main',
    handle: { name: 'Applications' },
    profileName: 'free-job-apps-profile.json',
    needsPull: true,
    lastFileHash: 'old',
    lastStateHash: 'old-state',
    assetHashes: { pdf: { name: 'old.pdf' } },
  }

  const resolved = resolveLocalFolderSyncActionFailure({
    error: new MissingConnectedProfileFileError(),
    latest,
    owner: latest.owner,
  })

  assert.equal(resolved.record.enabled, true)
  assert.equal(resolved.record.handle, null)
  assert.equal(resolved.record.profileName, null)
  assert.equal(resolved.record.needsPull, false)
  assert.deepEqual(resolved.record.assetHashes, {})
  assert.equal(resolved.status, 'Choose a folder so Free Job Apps can import from or export to that folder.')
  assert.equal(getLocalFolderSyncControls({ supported: true, record: resolved.record }).stage, 'choose-folder')
})

test('external profile change failures keep the folder connection and require import before export', () => {
  const latest = {
    enabled: true,
    owner: 'local-extension-profile:main',
    handle: { name: 'Applications' },
    profileName: 'free-job-apps-profile.json',
    needsPull: false,
    lastFileHash: 'old',
    lastStateHash: 'old-state',
    assetHashes: {},
  }

  const resolved = resolveLocalFolderSyncActionFailure({
    error: new ExternalFileChangedError(),
    latest,
    owner: latest.owner,
  })
  const controls = getLocalFolderSyncControls({ supported: true, record: resolved.record })

  assert.equal(resolved.record.handle, latest.handle)
  assert.equal(resolved.record.profileName, 'free-job-apps-profile.json')
  assert.equal(resolved.record.needsPull, true)
  assert.equal(resolved.status, 'The profile was edited outside Free Job Apps. Import from folder into Free Job Apps before exporting from Free Job Apps to folder.')
  assert.equal(controls.stage, 'sync-actions')
  assert.equal(controls.showPullButton, true)
  assert.equal(controls.showPushButton, true)
  assert.equal(controls.pushButtonDisabled, true)
})

test('restore state treats denied or unavailable handles as folder picker state', () => {
  const unavailable = resolveLocalFolderSyncRestoreState({
    supported: true,
    owner: 'local-extension-profile:main',
    restored: {
      enabled: true,
      handle: { name: 'Applications' },
      profileName: 'free-job-apps-profile.json',
    },
    permission: 'denied',
  })

  assert.equal(unavailable.record.enabled, true)
  assert.equal(unavailable.record.handle, null)
  assert.equal(unavailable.status, 'Choose a folder so Free Job Apps can import from or export to that folder.')
  assert.equal(unavailable.controls.stage, 'choose-folder')
  assert.equal(unavailable.controls.showFolderButton, true)

  const promptable = resolveLocalFolderSyncRestoreState({
    supported: true,
    owner: 'local-extension-profile:main',
    restored: {
      enabled: true,
      handle: { name: 'Applications' },
      profileName: 'free-job-apps-profile.json',
    },
    permission: 'prompt',
  })

  assert.equal(promptable.record.handle.name, 'Applications')
  assert.equal(promptable.status, 'Folder permission is required. Use Import from folder into Free Job Apps or Export from Free Job Apps to folder to reconnect.')
  assert.equal(promptable.controls.stage, 'sync-actions')
  assert.equal(promptable.controls.showPullButton, true)
  assert.equal(promptable.controls.showPushButton, true)
})

test('restore state explains folder changes with source and destination directions', () => {
  const restored = resolveLocalFolderSyncRestoreState({
    supported: true,
    owner: 'local-extension-profile:main',
    restored: {
      enabled: true,
      handle: { name: 'Applications' },
      needsPull: true,
      profileName: 'free-job-apps-profile.json',
    },
    permission: 'granted',
  })

  assert.equal(restored.status, 'The folder profile has changes. Import from folder into Free Job Apps before exporting from Free Job Apps to folder.')
  assert.equal(restored.controls.showPullButton, true)
  assert.equal(restored.controls.showPushButton, true)
  assert.equal(restored.controls.pushButtonDisabled, true)
})
