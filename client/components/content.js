window.delay = ms => new Promise(resolve => setTimeout(resolve, ms))
window.devSettings = { message: true, submit: true, submitDelay: true }

// Keep the message channel open until a slow page or model finishes.
let applying = false
chrome.runtime.onMessage.addListener((request, sender, respond) => {
  const action = request?.toContentAction
  if (!action || sender.id !== chrome.runtime.id) return
  handlePageAction(action, request.data || {}).then(respond).catch(() => {
    respond({ error: 'page', message: 'Check the current application page. Refresh it if the form has changed.' })
  })
  return true
})

const getChromeStorage = async key => (await chrome.storage.local.get(key))[key]

// Some boards use a second page for the same opening. Never accept a
// different employer, job ID, query, origin or arbitrary path suffix.
function linkedApplicationPage(saved) {
  if (saved === location.href) return true
  if (typeof saved !== 'string') return false
  const job = saved.match(/^https:\/\/(jobs(?:\.eu)?\.lever\.co|jobs\.ashbyhq\.com)\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+\/?$/)
  if (!job) return false
  const suffix = job[1] === 'jobs.ashbyhq.com' ? '/application' : '/apply'
  const target = saved.replace(/\/$/, '') + suffix
  return location.href === target || location.href === target + '/'
}

async function handlePageAction(action, data) {
  if (action === 'getPost') return getPost(data)
  if (action === 'postDataUpdated') {
    window.postData = data.postData
    return { updated: 'postData' }
  }
  if (action === 'reviewField') return window.applicationForm.reviewField(data)
  if (action === 'applyAssumptionCorrection') return window.applyAssumptionCorrection?.({ data })
  if (action === 'askQuestion') return window.askQuestion?.({ data })
  if (action !== 'apply') return { error: 'Unknown page action.' }
  if (applying) return { message: 'An application is already in progress.' }
  applying = true
  try {
    const keys = ['freeJobAppsActiveProfileId', 'postData']
    if (!data.userData) keys.push('userData')
    const active = await chrome.storage.local.get(keys)
    const profile = data.userData || active.userData
    if (!profile) return { message: 'Open your profile in Free Job Apps first.' }
    const user = FreeJobModels.pageProfile(profile)
    const profileId = data.profileId || user.profileId
    if (!profileId || profileId !== user.profileId || profileId !== active.freeJobAppsActiveProfileId) {
      return { type: 'staleProfile', message: 'Check the active profile before applying.' }
    }
    if (!window.applicationForm.availableFor(profileId))
      return { stage: 'blocked', message: 'This page already has answers for another applicant. Open a fresh form in a new tab.' }
    const postData = data.postData ?? active.postData
    if (applicationPostIdentity(postData) !== applicationPostIdentity(active.postData))
      return { stage: 'blocked', message: 'The selected job changed. Check the saved posting before applying.' }
    const request = globalThis.workspaceJobRequest(postData)
    if (request && (!request.requestId || request.profileId !== profileId || !linkedApplicationPage(postData.link)))
      return { stage: 'blocked', message: 'Open the exact saved Workspace posting with its linked applicant selected.' }
    const hasKey = data.hasKey ?? FreeJobModels.connection(profile).ready
    // Keep the panel job fixed even when LinkedIn changes the current card and clears source.postData.
    const source = {
      userData: user, postData, postIdentity: applicationPostIdentity(postData),
      profileId, profileSession: data.profileSession, url: location.href, hasKey,
    }
    window.userData = user
    window.editorData = user.editorData || {}
    window.postData = postData
    window.jobPost = postData?.text ? { text: postData.text } : window.jobPage.posting() || {}
    const settings = user.applySettings?.[0]?.text
    window.applySettings = typeof settings === 'string' ? JSON.parse(settings || '{}') : settings || {}
    if (jobPage.blocked()) return { stage: 'blocked', message: jobPage.missing() }
    const linkedin = jobPage.site === 'LinkedIn' && location.pathname.startsWith('/jobs/')
    // A saved Workspace job never authorizes visiting or applying to another card.
    if (linkedin && !request && hasKey && !document.querySelector(jobPage.application)) {
      const result = await linkedInAutoApply(source).catch(() => null)
      if (result) return { ...result, profileId, profileSession: source.profileSession }
      if (source.submitted) return { message: 'Check the application status on LinkedIn before retrying.' }
    }
    const result = await window.applicationForm.apply(source, linkedin)
    return { ...result, profileId, profileSession: source.profileSession }
  } finally {
    applying = false
    window.toggleStatusNotification(false)
  }
}

// Never pass provider error text, response headers or rejected inputs into the review.
function formModelProblem(response) {
  const { reason, status } = response || {}
  if (reason === 'permission') return 'In Settings, choose List models and allow Chrome access to this server.'
  if (reason === 'changed') return 'The profile or AI settings changed. Check them before trying again.'
  if (reason === 'timeout' || status === 408 || status === 504) return 'The AI request timed out. Try again later.'
  if (!response) return 'Could not reach the extension. Refresh the job page and try again.'
  if (response.networkError) return 'Could not reach the AI provider. Check your connection and server URL.'
  if (status === 401 || status === 403) return 'Check your API key and model access in Settings.'
  if (status === 429) return 'You reached the AI provider’s request limit. Try again later.'
  if (status >= 500) return 'The AI provider is unavailable. Try again later.'
  if (reason === 'invalid') return 'Could not read the AI answer. Try another model.'
  return 'Check the AI provider and model in Settings.'
}

async function requestPageModel(post, type = FreeJobModels.defaultModel, max_tokens = 4096, tools = false, chat = false, task = 'forms') {
  const user = window.userData
  const ai = FreeJobModels.connection(user)
  let problem
  const value = await FreeJobModels.run(user, task, type, async (model, hasFallback) => {
    const data = FreeJobModels.payload(model, post, max_tokens, tools, chat, ai.local)
    const response = await chrome.runtime.sendMessage({
      toSwAction: 'fetchData', url: ai.base + '/chat/completions',
      profileId: user.profileId, hasFallback,
      options: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) },
    }).catch(() => null)
    if (!response?.ok) {
      problem = formModelProblem(response)
      return !response || response.networkError || FreeJobModels.retryable(response.status, response.content?.error) ? null : false
    }
    const message = response.content?.choices?.[0]?.message
    problem = message?.refusal ? 'The model declined this request. Fill in the remaining fields manually.' : ''
    if (problem) return false
    return (tools ? message?.tool_calls?.[0] : message?.content) || false
  })
  return { value, problem }
}

async function callChatGPT(...args) {
  return (await requestPageModel(...args)).value
}

if (jobPage.site && (jobPage.site !== 'LinkedIn' || location.pathname.startsWith('/jobs/'))) {
  const open = document.createElement('button')
  open.id = 'freejobapps-button'
  open.type = 'button'
  open.textContent = 'Free Job Apps'
  open.style.cssText = 'position:fixed;bottom:10px;left:10px;z-index:9999;padding:10px;background:#187739;color:white;border:0;border-radius:4px;cursor:pointer'
  open.onclick = () => chrome.runtime.sendMessage({ toSwAction: 'openSidepanel' })
  document.body.appendChild(open)
}

let notice
function toggleStatusNotification(show, text) {
  notice?.remove()
  if (!show) return
  notice = document.createElement('div')
  notice.id = 'status-toast-outer'
  notice.setAttribute('role', 'status')
  notice.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483647;padding:14px;background:#942b18;color:white;border-radius:6px;pointer-events:none'
  notice.textContent = text
  document.body.appendChild(notice)
}
