import {
  ExternalFileChangedError,
  MissingConnectedProfileFileError,
} from '../local-folder-sync.js'

const CONTROL_STAGES = {
  enableExport: 'enable-export',
  chooseFolder: 'choose-folder',
  syncActions: 'sync-actions',
  unsupported: 'unsupported',
}
const LOCAL_FOLDER_IMPORT_LABEL = 'Import from folder into Free Job Apps'
const LOCAL_FOLDER_EXPORT_LABEL = 'Export from Free Job Apps to folder'
const CHOOSE_LOCAL_FOLDER_STATUS = 'Choose a folder so Free Job Apps can import from or export to that folder.'

function hasUsableFolderHandle(record) {
  return !!record?.enabled && !!record?.handle && record.handleUsable !== false
}

function blankControls(stage, supported, busy) {
  return {
    stage,
    showExportButton: false,
    exportButtonLabel: 'Export Data',
    exportButtonDisabled: !supported || busy,
    showFolderButton: false,
    folderButtonLabel: 'Choose local folder',
    folderButtonDisabled: !supported || busy,
    showPullButton: false,
    pullButtonLabel: LOCAL_FOLDER_IMPORT_LABEL,
    pullButtonDisabled: busy,
    showPushButton: false,
    pushButtonLabel: LOCAL_FOLDER_EXPORT_LABEL,
    pushButtonDisabled: busy,
  }
}

function getLocalFolderSyncControls({ supported = true, busy = false, record = null } = {}) {
  if (!supported) {
    return {
      ...blankControls(CONTROL_STAGES.unsupported, supported, busy),
      showExportButton: !record?.enabled,
    }
  }

  if (!record?.enabled) {
    return {
      ...blankControls(CONTROL_STAGES.enableExport, supported, busy),
      showExportButton: true,
    }
  }

  if (!hasUsableFolderHandle(record)) {
    return {
      ...blankControls(CONTROL_STAGES.chooseFolder, supported, busy),
      showFolderButton: true,
    }
  }

  return {
    ...blankControls(CONTROL_STAGES.syncActions, supported, busy),
    showPullButton: true,
    showPushButton: true,
    pushButtonDisabled: busy || !!record.needsPull,
  }
}

function enableLocalFolderExport(record = null) {
  return {
    ...(record || {}),
    enabled: true,
  }
}

function clearUnavailableFolderSyncHandle(record = null) {
  return {
    ...(record || {}),
    enabled: true,
    handle: null,
    profileName: null,
    needsPull: false,
    lastFileHash: null,
    lastStateHash: null,
    assetHashes: {},
  }
}

function resolveLocalFolderSyncRestoreState({ supported = true, restored = null, owner, permission = null } = {}) {
  let record = restored ? { ...restored, owner } : null
  let status = 'Local folder export is not enabled.'

  if (!supported) {
    status = 'Local folder synchronization is not supported in this browser.'
  } else if (!record?.enabled) {
    status = 'Local folder export is not enabled.'
  } else if (!record.handle) {
    status = CHOOSE_LOCAL_FOLDER_STATUS
  } else if (permission === 'denied' || permission === 'unavailable') {
    record = clearUnavailableFolderSyncHandle(record)
    status = CHOOSE_LOCAL_FOLDER_STATUS
  } else if (record.needsPull) {
    status = 'The folder profile has changes. Import from folder into Free Job Apps before exporting from Free Job Apps to folder.'
  } else if (permission === 'granted') {
    status = `Connected to ${record.handle.name}.`
  } else {
    status = 'Folder permission is required. Use Import from folder into Free Job Apps or Export from Free Job Apps to folder to reconnect.'
  }

  return {
    record,
    status,
    controls: getLocalFolderSyncControls({ supported, record }),
  }
}

function resolveLocalFolderSyncActionFailure({ error, latest, owner } = {}) {
  if (error instanceof MissingConnectedProfileFileError && latest?.owner === owner) {
    return {
      record: clearUnavailableFolderSyncHandle(latest),
      status: CHOOSE_LOCAL_FOLDER_STATUS,
    }
  }

  if (error?.assetHashes && latest?.owner === owner) {
    return {
      record: { ...latest, assetHashes: { ...latest.assetHashes, ...error.assetHashes } },
      status: 'A local package document changed outside Free Job Apps and was not overwritten.',
    }
  }

  if (error instanceof ExternalFileChangedError && latest?.owner === owner) {
    return {
      record: { ...latest, needsPull: true },
      status: 'The profile was edited outside Free Job Apps. Import from folder into Free Job Apps before exporting from Free Job Apps to folder.',
    }
  }

  return {
    record: latest,
    status: error?.message || 'Unable to synchronize the local folder.',
  }
}

export {
  CHOOSE_LOCAL_FOLDER_STATUS,
  CONTROL_STAGES,
  LOCAL_FOLDER_EXPORT_LABEL,
  LOCAL_FOLDER_IMPORT_LABEL,
  clearUnavailableFolderSyncHandle,
  enableLocalFolderExport,
  getLocalFolderSyncControls,
  hasUsableFolderHandle,
  resolveLocalFolderSyncActionFailure,
  resolveLocalFolderSyncRestoreState,
}
