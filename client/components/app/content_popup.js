console.log('~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ content popup.js ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~')

console.log('chrome://inspect/#service-workers')
const chromeApi = globalThis.chrome

// chrome.runtime.sendMessage({ toAppAction: 'handleAutoLoad', data : {newPostData, needsCleaning, createNew:true} });
// chrome.runtime.sendMessage({ toAppAction: 'handleAutoLoad', data : {postData, type, text, base64EncodedData} });

async function handleMessage(req) {
  let data = req.data;
  let action = req.toAppAction
  if (!action){
    // console.log('onMessage: No action', req)
    return;
  }
  // console.log('onMessage:', req, action)

  if (action === 'reloadSidePanel') {
    window?.reloadApp?.() // Browser => Content => App
  }
  else if (action === 'handleAutoLoad') { //{ base64EncodedData, postData, text, type }
    window?.handleTabClick('apply')
    if (data?.newPostData && typeof data.needsCleaning !== 'undefined') {
      data.newPostData.needsCleaning = data.needsCleaning
    }
    const result = await window?.handleAutoLoadJobResponse({ ...data.newPostData, profileId: data.profileId, profileSession: data.profileSession })
    if (result?.type !== 'staleProfile') window?.passToContent('postDataUpdated', { postData: result })
  }
  else if (action === 'showApplyResult') window.handleApplyResult?.(data)
  else if (action === 'handleAutoApply') {
    window?.handleAutoApplyResponse(req.data)
  }
  else if (action === 'resumeCareer') {
    return { career: await window.resumeCareerForActiveProfile?.(data) }
  }
  else if (action === 'compileLocalPdf') {
    if (typeof window.compileLocalPdf !== 'function') {
      throw new Error('The local PDF compiler is still loading. Keep the side panel open and try again.')
    }
    const blob = await window.compileLocalPdf(data || {})
    const bytes = new Uint8Array(await blob.arrayBuffer())
    let binary = ''
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
    }
    return { ok: true, dataUrl: `data:${blob.type || 'application/pdf'};base64,${btoa(binary)}` }
  }
  else if (action === 'catalogApplicantInfo') window?.catalogApplicantInfoForActiveProfile?.(data)
  else if (action === 'reviewAssumption') {
    window.pendingAssumptionReview = data
    window?.handleTabClick?.('chat')
    const deliver = () => window?.handleAssumptionReview?.(window.pendingAssumptionReview)
    deliver()
    setTimeout(deliver, 50)
    setTimeout(deliver, 250)
  }
  else if (action === 'qareply') {
    window?.handleTabClick('apply')
  }
}

chromeApi?.runtime?.onMessage?.addListener((req, sender, sendResponse) => {
  if (!req.toAppAction) return
  handleMessage(req).then(sendResponse).catch((error) => {
    console.error('Side-panel message failed:', error, error.log || '')
    sendResponse({ ok: false, error: error.message, log: error.log || '' })
  })
  return true
})

// {action, fillFormOptions}
// actions=["getPost", "apply"(user,postdata)]
window.passToContent = async (action, options) => {
  if (!chromeApi?.tabs)  return { type: "extension", error: 'Chrome tabs API not found.' }
  const [tab] = await chromeApi?.tabs?.query({ active: true, currentWindow: true }) // Active browser tab on the current window.
  if (!tab) return { type: "refresh", error: 'No active tab found.' }
  const response = await chromeApi.tabs.sendMessage(tab.id, { toContentAction: action, data: options })
  if (chromeApi.runtime.lastError) {
    throw new Error(chromeApi.runtime.lastError)
  }
  return response
}

window.updateSW = async (key, value) => {
  // check if started from chrome extension or is localhost or prod
  const flag = window.origin.startsWith('chrome-extension')
  flag &&
    chromeApi.runtime?.sendMessage({ toSwAction: 'updatesw', key, value }, (response) => {
      // console.log('Message sent to background script:', response)
    })
}

async function getChromeStorage(key) {
  let exists = chromeApi?.storage?.local;
  if (exists) {
    return new Promise((resolve, reject) => {
      chromeApi.storage.local.get([key], (result) => {
        if (chromeApi.runtime.lastError) {
          reject(chromeApi.runtime.lastError);
        } else {
          resolve(result[key] !== undefined ? result[key] : null);
        }
      });
    });
  } else {
    let lsVal = localStorage.getItem(key);
    return !lsVal ? null : JSON.parse(lsVal);
  }
}

async function setChromeStorage(key, val) {
  let exists = chromeApi?.storage?.local;
  if (exists) {
    return new Promise((resolve, reject) => {
      chromeApi.storage.local.set({ [key]: val }, () => {
        if (chromeApi.runtime.lastError) {
          reject(chromeApi.runtime.lastError);
        } else {
          resolve();
        }
      });
    });
  } else {
    localStorage.setItem(key, JSON.stringify(val));
  }
}

async function removeChromeStorage(key) {
  let exists = chromeApi?.storage?.local;
  if (exists) {
    return new Promise((resolve, reject) => {
      chromeApi.storage.local.remove([key], () => {
        if (chromeApi.runtime.lastError) {
          reject(chromeApi.runtime.lastError);
        } else {
          resolve();
        }
      });
    });
  } else {
    localStorage.removeItem(key);
  }
}
