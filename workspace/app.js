import { bindInstall, takeBrowserLink } from './install.js'
import { dashboard, mark, icon, navigation, applicationTabs, timeline, jobLabel } from './home.js'
import { load, save, blank } from './store.js'
import { materialize, skillKey } from './merge.js'
import {
  localProfile,
  profileById,
  select,
  applySnapshot,
  edit,
  hosted,
  api,
  syncAll,
  syncHosted,
  refresh,
  forgetSession,
  teamFor,
  setTeam,
} from './sync.js'
import { pair, readTicket, endpoint, receive, deliveryReport, receiveFinal, encode, rpc } from './peer.js'
import { direct } from './direct.js'
import { isExtension, readProfiles, readProfile, writeProfile, linkProfile, transferJob } from './extension.js'
import { renderWork, handleWork, posting } from './work.js'
import { boardView, findEmployerBoard, postingLink, preparationRequest, savedPosting } from './boards.js'
import { teamView, needsYou, paused } from './team.js'

const $ = (s) => document.querySelector(s)
const app = $('#app'),
  dialog = $('#dialog')
// Remove sign-in fragments before any rendering or requests. Never pass them to
// the Mini App parser, a host supplied by a form, or a persistent store.
const pilot = location.origin === 'https://app.easyjobapps.com' && location.pathname === '/workspace/'
let initialLink = takeBrowserLink()
// Telegram appends launch parameters to an existing invitation fragment.
const launchParams = new URLSearchParams(location.hash.slice(1).replaceAll('#', '&'))
const initData = launchParams.get('tgWebAppData')
const managerPrefix = 'https://t.me/EasyJobAppsBot?start='
const managerToken = /^manager_[A-Za-z0-9_-]{32}$/
function managerCode(value) {
  const token = value.startsWith(managerPrefix) ? value.slice(managerPrefix.length) : value
  return managerToken.test(token) ? token : ''
}
// Both hosted entry points use the same account API and a fresh memory-only store.
const webLogin = pilot && !initData
// Only an ordinary browser launch can restore an account. A malformed or expired
// sign-in link must never silently land in another person's saved workspace.
const resumeOnOpen = webLogin && window.top === window && !location.search &&
  initialLink === null && (!location.hash || location.hash === '#install')
const telegramSession = !!initData || pilot
const webEntry = pilot && initData && launchParams.has('web-login') && !launchParams.has('join')
const webLink = 'https://t.me/EasyJobAppsBot?start=web'
bindInstall({ telegram: !!initData, installRequested: webLogin && launchParams.has('install') })
let invitation = initData && pilot ? managerCode(launchParams.get('join') || '') : ''
let pendingJob = pilot && initData && !invitation ? postingLink(launchParams.get('job')) : ''
let focusJob
let launchUsed = false
let canRegister = false
if (initData || (webLogin && location.hash)) history.replaceState(null, '', location.pathname)
if (pilot) {
  window.addEventListener('fja-release-changed', () => {
    const banner = $('#new-release')
    banner.textContent = webLogin
      ? 'Update available. Save your changes, then reload.'
      : 'Update available. Keep a copy of any unsaved edits, then close this app and tap Open app in Telegram.'
    banner.hidden = false
  }, { once: true })
}
const scope = telegramSession ? 'telegram-' + crypto.randomUUID() : 'workspace'
const channel = new BroadcastChannel('fja-' + scope)
const ext = isExtension()
let deviceApply
function wakeDevice() {
  if (deviceApply) chrome.runtime.sendMessage({ deviceApply: 'wake' }).catch(() => {})
}
const h = (x) =>
  String(x ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
const button = (action, text, key = '', type = '') =>
  `<button type="button" data-action="${action}" data-key="${h(key)}" class="${type}">${h(text)}</button>`
const field = (label, name, value = '', attrs = '') =>
  `<label>${h(label)}<input name="${name}" value="${h(value)}" ${attrs}></label>`
const textarea = (label, name, value = '', attrs = '') =>
  `<label>${h(label)}<textarea name="${name}" ${attrs}>${h(value)}</textarea></label>`
const submit = (text) => `<button class="primary" type="submit">${h(text)}</button>`
const format = (t) => new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const overview = dashboard({h,button})
const teamUI = teamView({ h, button, submit, field, textarea, format })
const boardUI = boardView({ h, button, submit, field, modal, notice })
const withBoards = (p) => pilot && telegramSession && p && hosted(p) && state.auth?.boardsEnabled && state.auth.origin === location.origin
const withTeam = (p) => p && hosted(p) && state.auth?.teamEnabled && p.role !== 'viewer'
const pendingApprovals = (p) => p.telegram?.pending?.filter((x) => x.proof).length || 0
const unread = (p) => withTeam(p) ? needsYou(teamFor(p), state.auth.account.id) : 0
const warning =
  'Recipients can read past versions and save copies. Removing access stops future sync but cannot erase copies.'
const access = `<label>Permission<select name="role"><option value="viewer">Viewer · read only</option><option value="manager">Manager · edit and prepare</option></select></label><label class="check"><input type="checkbox" name="allow"> Allow managers to start and record submissions</label>`
const languages = { local: 'On this device', hosted: 'Hosted', peer: 'Shared device' }
const titles = (p) => ['Home', 'Profile', ...(withBoards(p) ? ['Job boards'] : []), 'Applications', ...(withTeam(p) ? ['Questions'] : []), 'Work', 'Sharing', 'Sync history']
let jobFilter = 'all', jobLimit = 15, catalog
let state,
  tab = 'Home',
  timer,
  busy = false,
  dirty = false,
  stale = false,
  connection,
  lastStatus = '',
  issue = '',
  historyLimit = 30
let draftUrl
let telegramReady = !telegramSession
let expiresAt = 0, expiryTimer, browserOpened = false

// Installed windows have no visible browser Back button. Only an opaque
// position goes into history. Never put links, applicant IDs or form data there.
const installedNav = webLogin && window.top === window &&
  (navigator.standalone === true || window.matchMedia?.('(display-mode: standalone), (display-mode: window-controls-overlay)').matches)
  ? bindWorkspaceBack() : null

function bindWorkspaceBack() {
  // After a reload the old views are gone. Rewind their markers on the first
  // render so Back from Home doesn't walk through a string of empty screens.
  const saved = history.state
  const reload = typeof saved?.workspace === 'string' && Number.isSafeInteger(saved.position) &&
    saved.position >= 0 && saved.position < history.length
  const session = reload ? saved.workspace : crypto.randomUUID()
  let views = [], position = reload ? saved.position : 0, account, applicant
  let restoring = false, returningHome = false, closingOverlay = false
  const marker = () => ({ workspace: session, position })
  const menu = () => app.querySelector('details.switcher[open]')
  const snapshot = () => ({ tab, jobFilter, jobLimit, historyLimit, scroll: 0 })
  history.scrollRestoration = 'manual'
  history.replaceState(marker(), '')

  function remember(view) {
    view.scroll = window.scrollY
    if (view.tab === 'Applications') {
      view.expanded = new Set([...app.querySelectorAll('details[data-job][open]')].map(el => el.dataset.job))
    }
  }
  function add(view) {
    // A menu choice replaces the menu, so Back never reopens a closed form.
    // Keep Home within the browser's history limit even in a long session.
    // Markers store offsets, so we can drop the oldest inner view in place.
    const replace = views[position]?.overlay || position >= 40
    if (!views[position]?.overlay) {
      if (replace) views.splice(1, 1)
      else position++
    }
    views.splice(position, Infinity, view)
    if (replace) history.replaceState(marker(), '')
    else history.pushState(marker(), '')
  }
  function home() {
    views[0].scroll = 0
    if (!position || returningHome) return
    returningHome = true
    history.go(-position)
  }
  function record(p) {
    if (restoring) return
    const owner = telegramReady && !state.auth?.locked ? state.auth?.account.id : undefined
    if (owner !== account || p?.id !== applicant || !views.length) {
      account = owner
      applicant = p?.id
      views = [{ ...snapshot(), tab: 'Home', jobFilter: 'all' }]
      home()
      if (returningHome || !p || tab === 'Home') return
    }
    if (returningHome || closingOverlay || !p) return
    const previous = views[position - (views[position]?.overlay ? 1 : 0)]
    if (tab === 'Home' && previous.tab !== 'Home') return home()
    if (tab !== previous.tab || (tab === 'Applications' && jobFilter !== previous.jobFilter)) {
      remember(previous)
      add(snapshot())
    } else {
      previous.jobLimit = jobLimit
      previous.historyLimit = historyLimit
      // A render can detach the menu before its toggle event is delivered.
      if (views[position]?.overlay) queueMicrotask(overlay)
    }
  }
  function overlay() {
    if (returningHome || !views.length || restoring || closingOverlay) return
    if (dialog.open || menu()) {
      if (!views[position]?.overlay) add({ overlay: true })
    } else if (views[position]?.overlay) {
      closingOverlay = true
      history.back()
    }
  }
  app.addEventListener('toggle', e => {
    if (e.target.matches('details.switcher')) overlay()
  }, true)
  dialog.addEventListener('close', overlay)

  window.addEventListener('popstate', event => {
    if (event.state?.workspace !== session) return
    const target = event.state.position
    const dismissed = closingOverlay
    closingOverlay = false
    if (returningHome) {
      if (target !== 0) return
      returningHome = false
      position = 0
      overlay()
      return
    }
    const view = views[target]
    if (target === position) return
    // Never replay a modal, a submission or a former profile from Forward.
    if (!view || view.overlay || !state?.auth || state.auth.locked ||
        state.auth.account.id !== account || current()?.id !== applicant) {
      history.go(position - target)
      return
    }
    if (views[position]?.overlay && target === position - 1) {
      position = target
      if (dismissed) {
        // A menu action can finish while its Back event is still in flight.
        record(current())
        return overlay()
      }
      if (dialog.open) dialog.close()
      const open = menu()
      if (open) open.open = false
      return
    }
    if (!titles(current()).includes(view.tab)) {
      history.go(target < position ? -1 : position - target)
      return
    }
    if (busy || (dirty && !window.confirm('Discard the unsaved form changes?'))) {
      history.go(position - target)
      return
    }
    remember(views[position])
    position = target
    restoring = true
    try {
      dialog.close()
      tab = view.tab
      jobFilter = view.jobFilter
      jobLimit = view.jobLimit
      historyLimit = view.historyLimit
      focusJob = null
      render(view.expanded)
      window.scrollTo(0, view.scroll)
    } finally {
      restoring = false
    }
  })
  return { record, overlay }
}
// Hide private views when a sleeping or disconnected browser reaches its session limit.
// Keep any pending changes only for the same identity, as on a server-side expiry.
async function expireBrowser() {
  if (!expiresAt || Date.now() < expiresAt) return
  await lock(async () => {
    if (!expiresAt || Date.now() < expiresAt || !state?.auth) return
    expiresAt = 0
    state = await load(scope)
    if (!state.auth) return
    if (state.profiles.some((p) => hosted(p) && p.pending.length)) state.auth.locked = true
    else forgetSession(state)
    state.revision++
    await save(scope, state)
    moved()
    render()
    notice('This tab timed out. Continue here or sign out of this browser.')
  })
}
if (webLogin) {
  window.addEventListener('pageshow', expireBrowser)
  document.addEventListener('visibilitychange', expireBrowser)
}
const current = () => profileById(state)
function canHandle(p, job) {
  if (p.role === 'viewer') return false
  if (!withTeam(p) || p.role === 'owner') return true
  const team = teamFor(p)
  const route = team?.jobs[job]
  return !!team && (!route || route.manager === state.auth.account.id)
}
function workSnapshot(p, snapshot) {
  if (!withTeam(p) || p.role !== 'manager') return snapshot
  const jobs = Object.entries(snapshot.applications).filter(([id]) => canHandle(p, id))
  return { ...snapshot, applications: Object.fromEntries(jobs) }
}
function notice(text) {
  const box = $('#notice')
  box.textContent = text
  box.hidden = !text
  clearTimeout(timer)
  timer = setTimeout(() => (box.hidden = true), 6500)
}
function problem(e) {
  const msg = e.message || 'Something went wrong. Try again.'
  if (dialog.open) $('#problem').textContent = msg
  else notice(msg)
}
function modal(title, body) {
  dialog.innerHTML = `<div class="row between"><h2>${h(title)}</h2>${button('close', 'Close', '', 'subtle')}</div>${body}<div role="alert" id="problem"></div>`
  if (!dialog.open) dialog.showModal()
  installedNav?.overlay()
}
function secret(title, code, description) {
  modal(
    title,
    `<p>${h(description)}</p><textarea id="code" aria-label="Private code" readonly>${h(code)}</textarea>${button('copy', 'Copy code', '', 'primary')}`,
  )
}
function confirmAction(text) {
  if (!window.confirm(text)) throw Error('Canceled.')
}
function offlineLabel(p) {
  if (!navigator.onLine) return telegramSession ? 'Offline · Reconnect to sync' : 'Offline · Saved on this device'
  if (p?.error) return p.error
  if (telegramSession)
    return p.pending?.length ? 'Waiting to sync. Keep this window open.' : (webLogin ? 'Signed in with Telegram · Synced online' : 'Telegram session · Stored on the host')
  if (p?.pending?.length) return p.pending.length + ' waiting to sync'
  if (p?.updated) return 'Last sync ' + format(p.updated)
  return 'Saved on this device'
}
function railBadge(p) {
  const count = unread(p) + pendingApprovals(p)
  return count ? '<span class="queue-count" aria-label="' + count + ' need your attention">' + count + '</span>' : ''
}
function roleLabel(p) {
  if (!telegramSession || !hosted(p)) return languages[p.mode] + ' · ' + p.role
  return { owner: 'You own this profile', manager: 'You manage this profile', viewer: 'View only' }[p.role]
}
function header(p) {
  const account = state.auth?.account
  const switcher = `<details class="switcher"><summary>
    <span class="avatar">${h((p?.name || account?.name || 'F').slice(0,1).toUpperCase())}</span>
    <span class="switch-name">${h(p?.name || account?.name || 'Account')}</span>
    ${p ? railBadge(p) : ''}${icon('down')}</summary>
    <aside><div class="row between"><small>Applicants</small>
    ${state.auth?.canCreate === false ? '' : button('new','+ New','','small')}</div>
    <nav aria-label="Applicants">${state.profiles.map(x =>
    `<button type="button" data-action="select" data-key="${h(x.id)}" class="profile ${x.id === p?.id ? 'selected' : ''}"><span class="avatar">${h(x.name.slice(0,1).toUpperCase())}</span><span>${h(x.name)}<em>${h(roleLabel(x))}</em></span>${railBadge(x)}</button>`).join('')}</nav>
    ${p ? `<div class="shortcuts">${titles(p).filter(t => !['Home','Job boards','Applications','Profile'].includes(t)).map(t=>button('page',t,t)).join('')}</div>` : ''}
    <div class="account-list"><button type="button" data-install hidden>Install app</button>
      ${button('join','Join a profile') }${ext ? button('import','Import from extension') : ''}
      ${button('account',account?.name || 'Sign in or register')}
      ${webLogin ? button('logout','Sign out') : ''}
    </div></aside></details>`
  return `<div class="topbar"><div class="top-inner">
    <div class="wordmark">${mark} Free Job Apps</div>
    ${p ? navigation(tab,withBoards(p),unread(p)) : ''}${switcher}</div></div>`
}
// Keep the editor and its write lock available while fetching the dashboard.
// The in-memory context is deliberately discarded on account or applicant change.
function forgetCatalog() {
  clearTimeout(catalog?.timer)
  catalog = undefined
  boardUI.clear()
}
function live(ctx) {
  const p = current()
  return ctx && catalog === ctx && telegramReady && !state.auth?.locked &&
    ctx.token === state.auth?.token && p?.id === ctx.id && withBoards(p) &&
    p.role === ctx.role && p.canSubmit === ctx.canSubmit && p.telegram?.enabled === ctx.enabled
}
function boardContext(p) {
  if (catalog && !live(catalog)) forgetCatalog()
  if (!withBoards(p) || !telegramReady || state.auth?.locked) return
  return catalog ??= {id:p.id, role:p.role, canSubmit:p.canSubmit, enabled:p.telegram?.enabled,
    token:state.auth.token, value:'', at:0}
}
function updateView(ctx) {
  if (!live(ctx)) return
  if (dialog.open || dirty || busy || app.querySelector('.inline-answer :focus')) {
    stale = true
    return
  }
  if (['Home','Job boards','Applications','Questions'].includes(tab)) render()
}
async function updateCatalog(ctx, force = false) {
  if (!live(ctx) || ctx.loading || ctx.posting || dialog.open || dirty || busy) return
  const prior = boardUI.catalog(current())
  if (!force && (prior || ctx.error) && Date.now() - ctx.at < 30000) return
  ctx.loading = true
  try {
    const result = await api(state,'boards',{profile:ctx.id,op:'list'})
    if (!live(ctx) || prior !== boardUI.catalog(current()) || ctx.posting) return
    if (dirty || busy || dialog.open) return
    // Use the same board URL and permission filtering as the management page.
    if (tab === 'Job boards' && prior && !force) return
    await boardUI.run('board-load',{},current(),async () => result)
    if (!live(ctx)) return
    ctx.at = Date.now()
    ctx.error = false
    const latest = boardUI.catalog(current())?.links || []
    if (ctx.request?.ref) ctx.request = latest.find(x => x.ref === ctx.request.ref) || ctx.request
    else if (!ctx.request && latest.length) ctx.request = latest[0]
  } catch {
    if (!live(ctx) || prior !== boardUI.catalog(current()) || ctx.posting || (prior && (busy || dialog.open))) return
    ctx.error = true
    ctx.at = Date.now()
    boardUI.clear()
  } finally {
    ctx.loading = false
  }
  updateView(ctx)
}
function followLink(ctx, step = 0) {
  clearTimeout(ctx.timer)
  const ref = ctx.request?.ref
  if (!ref || !['checking','queued','unknown'].includes(ctx.request.state) || step >= 5) return
  ctx.timer = setTimeout(async () => {
    if (!live(ctx) || ctx.request?.ref !== ref) return
    try {
      const result = await api(state,'boards',{profile:ctx.id,op:'link-status',ref})
      if (!live(ctx) || ctx.request?.ref !== ref || result.ref !== ref) return
      ctx.request = result
      if (result.job) schedule()
      updateView(ctx)
    } catch {
      if (!live(ctx) || ctx.request?.ref !== ref) return
      if (step === 4) {
        ctx.request.message = 'Status unavailable. Check Applications before trying again.'
        updateView(ctx)
      }
    }
    followLink(ctx,step+1)
  },[1500,2500,4000,8000,12000][step])
}
async function sendLink(ctx,data,form) {
  if (!live(ctx) || ctx.posting || !form?.isConnected) return
  const feed = boardUI.catalog(current())
  const apply = data.intent === 'apply'
  const url = postingLink(data.url.trim())
  if (!url) return notice('Paste a public link to one job, without login codes.')
  if (!feed?.linkImport || (apply && (!feed.linkApply || !current().canSubmit || feed.mode !== 'auto')) ||
      (!apply && data.intent !== 'draft')) return notice('Check your access and application mode.')
  ctx.posting = true
  clearTimeout(ctx.timer)
  ctx.request = {message:apply ? 'Checking this job and your permission…' : 'Saving this job…'}
  const box = form.closest('.link-box')
  box.querySelectorAll('input,button').forEach(x => { x.disabled = true })
  box.querySelector('[role=status]').textContent = ctx.request.message
  try {
    const result = await api(state,'boards',{profile:ctx.id,op:apply ? 'apply-link' : 'draft-link',url})
    if (!live(ctx)) return
    ctx.request = result
    if (result.state !== 'failed') ctx.value = ''
    followLink(ctx)
    schedule()
  } catch (e) {
    if (!live(ctx)) return
    ctx.request = {message:e.status && e.status < 500 ? e.message :
      'Response missing. Check Applications before trying again.'}
  } finally {
    ctx.posting = false
    if (box.isConnected) {
      box.querySelectorAll('input,button').forEach(x => { x.disabled = false })
      box.querySelector('[role=status]').textContent = ctx.request.message
      form.elements.url.value = ctx.value
    }
    updateView(ctx)
  }
}
function browserSignIn() {
  if (window.top !== window)
    return '<main><h1>Open Free Job Apps in your browser</h1><a target="_blank" rel="noopener noreferrer" href="/workspace/">Open workspace</a></main>'
  return `<main class="web-entry">
    <div class="web-top"><span><img src="./icon-192.png" width="36" height="36" alt="">Free Job Apps</span>
      <button type="button" data-install hidden>Install app</button></div>
    <div class="web-card">
      <div class="web-panel">
        <small>Applicant workspace</small>
        <h1>Pick up where<br>you left off.</h1>
        <p>Open the same profiles, job searches and drafts you use in Telegram.</p>
        <figure>${teamUI.invitationQR(webLink, true)}<figcaption>Scan to open<br><strong>@EasyJobAppsBot</strong><br>on your phone.<br>Choose the code option to sign in here.</figcaption></figure>
      </div>
      <div class="web-steps">
        <h2>Sign in with Telegram</h2>
        ${browserOpened ? `<div class="row">${button('web-resume', 'Continue in this browser', '', 'primary')}${button('logout', 'Sign out')}</div>` : ''}
        ${state.auth?.locked ? '<p class="alert">Your changes are waiting. Use the same account to finish syncing.</p>' : ''}
        <p>Open the bot, then tap <b>Sign in to Free Job Apps</b>. Your workspace opens where you tap the link.</p>
        <div id="link-error" class="alert" role="alert" hidden></div>
        <a class="web-open" href="${webLink}" rel="noopener noreferrer">
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24"><path fill="currentColor" d="M21 3 2 11q-1 .6.2 1.1l5 1.7L19 6 10 15l-.4 4 3.4-3 5.3 4q1 .6 1.3-.8l2.6-15Q22.3 2.4 21 3"/></svg>Open Telegram</a>
        <p class="web-hint">Tap <b>Start</b> if asked. No button? Send <b>/web</b> for a fresh link. Each link works once for two minutes.</p>
        <details class="web-alternate">
        <summary>Use a code on this device instead</summary>
        <p>To sign in here from another device or in the installed app, tap <b>Open app</b> in the bot. Tap your name, then <b>Sign in on another device → Show code</b>.</p>
        <form data-action="web-signin" method="post" autocomplete="off">
          <label for="browser-code">One-time code</label>
          <input id="browser-code" name="browserCode" placeholder="XXXX-XXXX-XXXX" spellcheck="false" autocomplete="one-time-code" autocapitalize="characters" required maxlength="32" aria-describedby="web-error">
          <div id="web-error" class="alert" role="alert"></div>
          ${submit('Sign in')}
        </form>
        <p class="web-hint">Enter your code here within two minutes. Never share it.</p>
        </details>
        <p class="web-hint">This browser stays signed in for up to 30 days. Sign out on shared devices.</p>
      </div>
    </div>
  </main>`
}
function browserOffer() {
  if (!initData || !pilot || !telegramReady || !state.auth || state.auth.locked) return
  modal('Sign in on another device', `<p>Only use this code if you opened <b>app.easyjobapps.com</b> yourself. Anyone with the code could stay signed in for up to 30 days.</p>
    <p>Never share it or send it in a chat.</p>${button('issue-web-code', 'Show code', '', 'primary')}`)
}
function render(restoredJobs) {
  const ctx = boardContext(current())
  const previous = document.activeElement
  const editingLink = previous?.matches?.('form[data-action="quick-link"] input')
  const priorList = app.querySelector('.job-list')
  const companiesOpen = app.querySelector('.company-controls[open]')?.dataset.profile === state?.active
  const expanded = restoredJobs ?? (priorList && priorList.dataset.profile === state?.active && !focusJob ?
    new Set([...priorList.querySelectorAll('details[data-job][open]')].map(el=>el.dataset.job)) : null)
  const menuOpen = !!app.querySelector('details.switcher[open]')
  if (webLogin && (!telegramReady || !state.auth || state.auth.locked)) {
    dirty = stale = false
    telegramReady = false
    dialog.close()
    installedNav?.record(null)
    app.innerHTML = browserSignIn()
    return
  }
  if (!telegramReady || state.auth?.locked || (telegramSession && !state.auth)) {
    app.innerHTML = `<main><section class="card"><small>Free Job Apps</small><h1>Open your workspace</h1>${button('account', initData ? 'Continue with Telegram' : 'Sign in again', '', 'primary')}</section></main>`
    return
  }
  const p = current()
  const snapshot = p && materialize(p.log)
  if (p && !titles(p).includes(tab)) tab = 'Home'
  const team = withTeam(p) ? teamFor(p) : undefined
  const uid = state.auth?.account.id
  const waiting = p && unread(p)
  const approvals = p && pendingApprovals(p)
  const applications = tab === 'Applications' || tab === 'Questions'
  const feed = ctx && (boardUI.catalog(p) || {error:ctx.error})
  const composer = tab === 'Job boards' && ctx && overview.linkBox(p,feed,ctx.value,ctx.request)
  const main = p
    ? `<div class="context">
      <div><strong>${tab === 'Home' ? h(p.name) : applications ? 'Applications' : h(tab)}</strong>
        <span>${tab === 'Home' ? h(roleLabel(p)) : h(p.name)}${p.owner && p.role !== 'owner' ? ' · Owner ' + h(p.owner) : ''}</span></div>
    </div>
    ${applications && withTeam(p) ? applicationTabs(tab,waiting) : ''}
    ${tab !== 'Home' && approvals && tab !== 'Sharing' ? button('page','Review Telegram requests · ' + approvals,'Sharing','small') : ''}
    ${pendingJob && withBoards(p) ? button('pick-applicant', 'Choose applicant for Telegram link') : ''}
    <div class="stack page-content">${tab === 'Home' ?
      overview.home({p,s:snapshot,team,uid,receipts:firstSubmissions(snapshot.submissions),feed,
        value:ctx?.value,request:ctx?.request,device:deviceApply?.status(state,p,snapshot),approvals}) :
      tab === 'Profile' ? profileView(p, snapshot) :
      tab === 'Job boards' ? (feed?.boards ? boardUI.show(p,state.auth?.deliveryEnabled,composer) :
        (composer || (feed?.error ? button('retry-boards','Retry') : '<p role="status">Loading boards…</p>'))) :
      tab === 'Applications' ? jobs(p,snapshot,team,uid) :
      tab === 'Questions' ? teamUI.inbox(team,uid,snapshot,id =>
        !Object.values(snapshot.submissions).some(s => s.job === id) ? jobApproval(p,id,snapshot.applications[id],team) : '') :
      tab === 'Sync history' ? historyView(p) : tab === 'Work' ? renderWork(p,workSnapshot(p,snapshot)) : sharing(p)}</div>
    <footer class="sync-line">${h(offlineLabel(p))} ${button('sync','Sync now','','home-text')}</footer>`
    : `<section class="welcome"><small>Workspace</small><h1>${state.auth?.approvalPending ? 'Waiting for approval' : 'Who are you helping?'}</h1>
 <p>${telegramSession ? (state.auth?.approvalPending ? 'Compare the confirmation code with the person who invited you. Sync again after they accept.' : state.auth?.canCreate === false ? 'Ask for a new invitation to open another profile.' : 'Create an applicant profile or join someone else’s.') : 'Keep applications, resumes and updates together for each person. Start on this device or sign in to share a profile.'}</p>
 <div class="row">${state.auth?.canCreate === false ? '' : `${button('new', 'Create a profile', '', 'primary')}`}${button('join', 'Join a profile')}${telegramSession ? button('sync', 'Sync now') : ''}</div></section>
 ${telegramSession ? '' : `<section class="grid"><div class="card"><h2>On this device</h2><p>Work offline. Pair directly with another device when you want to share updates.</p>${ext ? button('import', 'Import from extension') : ''}</div>
 <div class="card"><h2>On a trusted host</h2><p>Use one account across devices. Invite people as managers or viewers and control access.</p>${button('account', state.auth ? 'Manage account' : 'Sign in or register')}</div></section>`}`
  installedNav?.record(p)
  app.innerHTML = header(p) + `<main class="workspace-page"><div id="sync-status" role="status"></div>${main}</main>`
  if (companiesOpen) app.querySelector('.company-controls')?.setAttribute('open','')
  if (expanded) for (const el of app.querySelectorAll('details[data-job]')) {
    if (expanded.has(el.dataset.job)) el.open = true
  }
  if (menuOpen && previous?.closest('.switcher') && !dialog.open) app.querySelector('.switcher').open = true
  const input = app.querySelector('form[data-action="quick-link"] input')
  if (ctx?.posting && input) {
    input.form.querySelectorAll('input,button').forEach(x => {x.disabled = true})
  } else if (editingLink && input && previous.value === input.value) {
    input.focus({preventScroll:true})
    input.setSelectionRange(previous.selectionStart,previous.selectionEnd)
  }
  if (ctx && (['Home','Applications','Questions'].includes(tab) || (tab === 'Job boards' && !feed.boards)))
    setTimeout(() => updateCatalog(ctx), 0)
  if (focusJob) {
    const card = app.querySelector('[data-open-posting]')
    if (card) card.scrollIntoView({ block: 'start' })
    focusJob = null
  }
  dirty = false
  stale = false
  syncStatus()
}
function syncStatus() {
  const box = $('#sync-status')
  if (box) box.textContent = stale ? 'New changes are ready. Finish editing, then refresh.' : issue || lastStatus
}
const standard = {
  name: 'Full name',
  email: 'Email',
  phone: 'Phone',
  location: 'Location',
  currentEmployer: 'Current employer',
  currentJobTitle: 'Current job title',
  salary: 'Salary preference',
  bio: 'Experience and goals',
}
function panelLink(p) {
  if (!ext || p.mode !== 'local' || p.role !== 'owner') return ''
  const target = p.preferences?.extension
  return `<section class="card"><h2>Side panel on this computer</h2>${
    target
      ? `<p>Linked to ${h(target.label)}. Use Applications to copy individual jobs to that profile. Unlinking keeps saved jobs.</p>
         ${button('unlink-panel', 'Unlink side panel', target.linkId)}`
      : `<p>Choose the same applicant in the side panel to save jobs there. Profile details stay separate.</p>
         ${button('choose-panel', 'Link side panel profile', p.id)}`
  }</section>`
}
const careerPrefix = 'careerItem:'
const careerTypes = { work: 'Work', project: 'Project', award: 'Award', education: 'Education', language: 'Language', other: 'Other' }
const careerGroups = { work: 'Work experience', project: 'Projects', award: 'Awards', education: 'Education', language: 'Languages', other: 'Other' }
const careerText = ['title', 'organization', 'dates', 'details', 'notes']
const careerNotesHint = 'Visible to everyone with profile access. Left off tailored résumés.'
function careerItem(value) {
  try {
    const item = JSON.parse(value)
    if (typeof item?.type !== 'string' || !Object.hasOwn(careerTypes, item.type)) return null
    if (careerText.some(k => typeof (item[k] ?? '') !== 'string')) return null
    return item
  } catch {
    return null
  }
}
function careerEntry(key, item, lock) {
  if (!item) return '<p>This career entry couldn’t be read.</p>'
  const meta = [item.organization, item.dates].filter(Boolean).join(' · ')
  const lines = (item.details || '').split(/\r?\n/).filter(line => line.trim())
  return `<details class="job-detail career-entry"><summary>
    <span><strong>${h(item.title)}</strong>${meta ? `<span>${h(meta)}</span>` : ''}</span>${icon('down')}</summary>
    <div class="job-content">
    ${lines.length ? `<ul>${lines.map(line => `<li>${h(line)}</li>`).join('')}</ul>` : ''}
    ${item.notes ? `<div class="career-notes"><b>Profile notes</b><p class="lines">${h(item.notes)}</p></div>` : ''}
    ${!lines.length && !item.notes ? '<p>No accomplishments or notes yet.</p>' : ''}
    ${lock ? '' : `<div class="row">${button('career', 'Edit', key)}${button('remove-career', 'Remove', key, 'danger')}</div>`}
    </div></details>`
}
function careerHistory(fields, lock) {
  // Numbered imports come first. Keep manually added entries in log order.
  const numbered = [], manual = []
  for (const key of Object.keys(fields)) {
    if (!key.startsWith(careerPrefix)) continue
    if (/^\d+$/.test(key.slice(careerPrefix.length))) numbered.push(key)
    else manual.push(key)
  }
  const keys = [...numbered.sort(), ...manual]
  const groups = Object.fromEntries(Object.keys(careerGroups).map(type => [type, []]))
  for (const key of keys) {
    const item = careerItem(fields[key])
    groups[item?.type || 'other'].push(careerEntry(key, item, lock))
  }
  return `<section class="card career"><div class="row between"><h2>Career history</h2>
    ${lock ? 'Read only' : button('career', 'Add entry', '', 'primary')}</div>
    ${lock ? (keys.length ? '' : '<p>No entries yet.</p>') : `<p>${keys.length ? '' : 'Add work, projects, awards, education or languages. '}
      Auto-apply uses your current career history to tailor résumés. Previously selected fixed PDFs stay unchanged. Private notes stay out.</p>`}
    ${Object.entries(groups).map(([type, rows]) => rows.length ? `<details class="career-group">
      <summary>${careerGroups[type]}<span>${rows.length}</span>${icon('down')}</summary>
      ${rows.join('')}</details>` : '').join('')}</section>`
}
function careerEditor(p, key) {
  if (p.role === 'viewer') throw Error('This profile is read only.')
  const item = key ? careerItem(materialize(p.log).fields[key]) : { type: 'work' }
  if (!item || (key && !key.startsWith(careerPrefix))) throw Error('This entry is no longer available.')
  modal(key ? 'Edit career entry' : 'Add career entry', `<form class="stack career-editor" data-action="save-career" data-profile="${h(p.id)}">
    <input type="hidden" name="key" value="${h(key)}">
    <label>Type<select name="type">${Object.entries(careerTypes).map(([type, label]) =>
      `<option value="${type}"${type === item.type ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
    ${field('Title or name', 'title', item.title, 'required')}
    ${field('Organization', 'organization', item.organization)}
    ${field('Dates', 'dates', item.dates, 'placeholder="2022 to present"')}
    ${textarea('Accomplishments · one per line', 'details', item.details, 'rows="4"')}
    <div>${textarea('Profile notes', 'notes', item.notes, 'rows="2" aria-describedby="career-notes-hint"')}
      <p id="career-notes-hint">${careerNotesHint}</p></div>
    ${submit('Save entry')}</form>`)
}
function profileExtras(fields, lock) {
  const extra = [], templates = []
  for (const k of Object.keys(fields)) {
    if (Object.hasOwn(standard, k) || k.startsWith(careerPrefix)) continue
    const template = /^(?:Resume|Résumé|Cover letter) · /i.test(k)
    const collapse = template || fields[k].length > 420
    const editor = textarea(collapse ? (template ? 'Template text' : 'Field value') : k,
      'extra:' + h(k), fields[k], lock ? 'readonly' : '') + (lock ? '' : button('remove', 'Remove field', k, 'subtle'))
    const row = collapse ? `<details class="profile-text"><summary>${h(k)}</summary>${editor}</details>` : `<div>${editor}</div>`
    if (template) templates.push(row)
    else extra.push(row)
  }
  return extra.join('') + (templates.length ? `<div><h3>Original templates</h3>${templates.join('')}</div>` : '')
}
function profileView(p, s) {
  const lock = p.role === 'viewer',
    attr = lock ? 'readonly' : ''
  const link = hosted(p) && state.auth?.telegramEnabled
  return `<div class="profile-tools">${['Sharing','Work','Sync history'].map(t => button('page',t,t)).join('')}</div>
    ${link ? `<div class="telegram-entry">
      <span>${p.telegram?.enabled ? 'Connected to Telegram' : 'Telegram for ' + h(p.name)}</span>
      ${button('page', p.telegram?.enabled ? 'Manage Telegram' : 'Link to Telegram', 'Sharing', 'small')}</div>` : ''}
    ${careerHistory(s.fields, lock)}
    <section class="card"><div class="row between"><h2>Applicant details</h2>${lock ? 'Read only' : button('field', 'Add field')}</div>
 <form data-action="details" class="stack"><div class="grid">${Object.keys(standard)
   .filter((k) => k !== 'bio')
   .map((key) => field(standard[key], key, s.fields[key], attr))
   .join('')}</div>
 <p>Applications use your current employer and title together when the form accepts your current role.</p>
 ${textarea(standard.bio, 'bio', s.fields.bio, attr)}
 ${profileExtras(s.fields, lock)}
 ${lock ? '' : submit('Save details')}</form></section>
 <section class="card"><h2>Skills</h2><div class="row skills">${
   Object.entries(s.skills)
     .map(([key, label]) =>
       lock ? `<span class="tag">${h(label)}</span>` : button('unskill', label + ' ×', key, 'tag'),
     )
     .join('') || '<p>No skills yet.</p>'
 }</div>
 ${lock ? '' : `<form data-action="skill" class="row"><input name="label" aria-label="New skill" placeholder="Add a skill" required maxlength="512">${submit('Add skill')}</form>`}</section>
 <section class="card"><h2>Documents</h2><p>PDF files up to 6 MB. Upload the same file name to keep a new version.</p>
 ${Object.entries(s.documents)
   .map(
     ([id, d]) =>
       `<div class="line">${button('download', d.name, id, 'subtle')}${lock ? '' : button('undoc', 'Remove', id, 'danger')}</div>`,
   )
   .join('')}
 ${lock ? '' : `<form class="row" data-action="pdf"><input type="file" name="pdf" required accept="application/pdf" aria-label="PDF document">${submit('Save PDF')}</form>`}</section>
 ${withTeam(p) && p.role === 'owner' ? teamUI.savedAnswers(teamFor(p), state.auth.account.id) : ''}
 ${panelLink(p)}
 <div class="row">${ext && p.role === 'owner' ? button('export', 'Copy into extension') : ''}
 ${p.role === 'owner' && !telegramSession ? button('clone', hosted(p) ? 'Make a local copy' : 'Copy to host') : ''}${p.role === 'owner' || p.mode === 'peer' ? button('delete', p.mode === 'peer' ? 'Leave device share' : 'Delete profile', p.id, 'danger') : ''}</div>`
}
// Rebuild updates from the durable receipts. A job can be removed or have
// duplicate receipts after an offline sync, but only its first receipt counts.
function firstSubmissions(submissions) {
  const records = Object.values(submissions).map(({ job, title, at, resume, resumeMode }) => {
    const time = Date.parse(at)
    return { job, title, at, resume, resumeMode, time: Number.isFinite(time) ? time : Infinity }
  })
  const first = new Map()
  for (const record of records.sort((a, b) => a.time - b.time)) {
    if (!first.has(record.job)) first.set(record.job, record)
  }
  return first
}
const checkinKey = 'applications:checkin'
const checkinIntervals = ['5', '10', '20']
function applicationProgress(applications, team, submitted, interval, owner) {
  const pending = Object.keys(applications).filter((id) => !submitted.has(id))
  const teamCounts = []
  if (team) {
    const labels = { active: 'in progress', waiting: 'waiting', review: 'ready for review', skipped: 'skipped' }
    for (const [status, label] of Object.entries(labels)) {
      const count = pending.filter((id) => team.jobs[id]?.status === status).length
      if (count) teamCounts.push(count + ' ' + label)
    }
  }
  const size = checkinIntervals.includes(interval) ? Number(interval) : 20
  const preference = owner ? `<form data-action="checkin-interval" class="checkin-interval">
    <label>Check in every
      <select name="interval" aria-label="Submissions per check-in">
        ${checkinIntervals.map((n) => `<option value="${n}"${Number(n) === size ? ' selected' : ''}>${n} submissions</option>`).join('')}
      </select>
    </label>
    <button type="submit" aria-label="Save check-in interval">Save</button>
  </form>` : ''
  const receipts = [...submitted.values()]
  const remainder = receipts.length % size
  const completed = receipts.length - remainder
  const updates = []
  for (let end = completed; end > 0; end -= size) {
    const titles = new Map()
    for (const record of receipts.slice(end - size, end)) {
      const title = record.title?.trim() || 'Untitled'
      titles.set(title, (titles.get(title) || 0) + 1)
    }
    const roles = [...titles].sort((a, b) => b[1] - a[1])
    const breakdown = roles.slice(0, 3).map(([title, n]) => n + ' × ' + h(title.length > 48 ? title.slice(0, 47) + '…' : title))
    const others = roles.slice(3).reduce((sum, [, n]) => sum + n, 0)
    if (others) breakdown.push(others + ' more')
    const date = receipts[end - 1].time
    updates.push(`<details${end === completed ? ' open' : ''}>
      <summary>Submissions ${end - size + 1}–${end}${Number.isFinite(date) ? ' · ' + h(new Date(date).toLocaleDateString()) : ''}</summary>
      <p>${breakdown.join(' · ')}</p></details>`)
  }
  return `<div class="application-progress">
    <strong>${submitted.size} unique submission${submitted.size === 1 ? '' : 's'} recorded</strong>
    <p>${pending.length} saved without a submission${teamCounts.length ? ' · ' + teamCounts.join(' · ') : ''}</p>
    <progress aria-label="Submissions toward the next update" value="${remainder}" max="${size}"></progress>
    <p>${remainder} of ${size} · Next update at ${completed + size} submissions</p>
    ${preference}
    ${updates.join('')}</div>`
}
function openPosting(p, url) {
  const id = savedPosting(materialize(p.log).applications, url)
  if (!id) return false
  tab = 'Applications'
  focusJob = { profile: p.id, id }
  return true
}

async function reviewLink(profile) {
  if (!pendingJob) return
  const candidates = state.profiles.filter((p) => withBoards(p) && p.role !== 'viewer')
  if (!candidates.length) return notice('Choose a profile you can edit, then reopen the job link.')
  if (!profile && candidates.length > 1) {
    return modal('Who is this job for?', `<div class="stack">
      <p>Select the applicant before opening or saving this posting.</p>
      ${candidates.map((p) => {
        const saved = savedPosting(materialize(p.log).applications, pendingJob)
        return button('review-link', p.name + ' · ' + roleLabel(p) + (saved ? ' · Already saved' : ''), p.id)
      }).join('')}
    </div>`)
  }
  const p = profile ? candidates.find((p) => p.id === profile) : candidates[0]
  if (!p) throw Error('Check your profile access before opening this link.')
  if (profile) await syncHosted(state, p)
  select(state, p.id)
  moved()
  if (openPosting(p, pendingJob)) notice('Opened the saved application for ' + p.name + '.')
  else {
    await run('page', { key: 'Job boards' })
    if (!boardUI.prefill(pendingJob)) throw Error('Review this posting in Job boards.')
    boardContext(p).value = pendingJob
    notice('This link is ready in Job boards. Existing applications won’t be sent twice.')
  }
  pendingJob = ''
}

function jobApproval(p, id, application, team) {
  return withBoards(p) && p.role === 'owner' && p.canSubmit && team
    ? boardUI.jobApproval?.(p, id, application, team) || '' : ''
}
function resumeFiles(s, job) {
  // Keep the general PDF first for search approvals. Only promote the copy for this exact job.
  const rank = id => id === 'tailored:' + job && job ? -1 : id.startsWith('tailored:') ? 1 : 0
  return Object.entries(s.documents).filter(([id]) => !id.startsWith('draft-'))
    .sort(([a], [b]) => rank(a) - rank(b))
}
function jobs(p, s, team, uid) {
  const locked = p.role === 'viewer'
  const panel = ext && p.mode === 'local' && p.role === 'owner' && p.preferences?.extension
  const submitted = firstSubmissions(s.submissions)
  const feed = boardUI.catalog(p)
  const searchMode = feed?.mode === 'auto' && feed.autoSearches
  const focus = focusJob?.profile === p.id && focusJob.id
  if (focus) jobFilter = 'all'
  const list = timeline(p,s,submitted).filter(x =>
    jobFilter === 'all' || (jobFilter === 'sent' ? !!x.receipt : !x.receipt))
  if (focus) {
    const i = list.findIndex(x => x.id === focus)
    if (i > 0) list.unshift(...list.splice(i,1))
  }
  return `${deviceApply?.summary(state,p,s) || ''}${boardUI.applicationControls(p)}
 <section class="card job-list" data-profile="${h(p.id)}"><div class="row between"><h2>Saved jobs</h2>${locked ? '' : button('job','+ Add job','','primary')}</div>
 <div class="job-filters" role="group" aria-label="Show applications">${[['all','All'],['open','Open'],['sent','Submitted']].map(([value,label]) =>
    `<button data-action="filter-jobs" data-key="${value}" aria-pressed="${jobFilter === value}">${label}</button>`).join('')}</div>
 ${
   list.slice(0,jobLimit)
     .map(({id, a}) => {
       const editable = canHandle(p, id)
       const tailored = s.documents['tailored:' + id]
       const onHold = withTeam(p) && (!team || paused(team, id))
       const record = submitted.get(id)
       const opened = focusJob?.profile === p.id && focusJob.id === id
       const board = withBoards(p)
       const workday = board && /^https:\/\/[a-z0-9-]+\.wd\d+\.myworkdayjobs\.com\//i.test(a.url)
       const question = team?.questions.find(q => q.job === id && q.answer == null && q.assignee === uid && team.jobs[id]?.status !== 'skipped')
       const outcome = catalog?.request?.job === id ? catalog.request : feed?.links.find(r => r.job === id)
       const blocked = question || team?.questions.find(q => q.job === id && q.answer == null)
       const delivery = feed?.greenhouse?.jobs?.[id]?.status
       const label = jobLabel(a,record,team?.jobs[id],blocked,uid,outcome,delivery,feed?.greenhouse?.jobs?.[id]?.companyBlock)
       return `<details class="job-detail" data-job="${h(id)}"${opened ? ' open data-open-posting' : ''}><summary>
       <span><strong>${h(a.title || 'Saved posting')}</strong><span>${h(a.company)}</span></span>
       <span class="activity-state ${record ? 'success' : question || outcome?.state === 'unknown' ? 'attention' : ''}">${h(label)}</span>${icon('down')}</summary>
       <div class="job-content"><p>${record ? 'Submission recorded · ' + h(Number.isFinite(record.time) ? format(record.time) : record.at) : h(outcome?.message || 'No submission recorded')}</p>
 ${record?.resume ? `<p>${record.resumeMode === 'tailored' ? 'Tailored résumé' : 'Saved résumé'} · ${h(record.resume)}</p>` : ''}
 ${boardUI.jobCompany(p,id,a,record ? '' : jobApproval(p,id,a,team))}
 ${hosted(p) && state.auth.browserEnabled && editable && !record ? `<details class="resume-tools">
   <summary>Résumé copy · Optional</summary>
   <p>${tailored ? h(tailored.name) + ' is in Documents.' : 'Save a copy for your records.'}
   Auto-apply uses your current career history or general PDF. Existing fixed PDF selections stay unchanged.</p>
   <div class="row">${button('tailor', tailored ? 'Refresh copy' : 'Save tailored copy', id)}
   ${tailored ? button('download', 'Download PDF', 'tailored:' + id, 'subtle') : ''}</div>
 </details>` : ''}
 ${!record && board && team ? boardUI.nextStep(team, id, uid) : ''}
 ${team ? teamUI.jobLine(team, id, uid, !!record, state.auth.postingsEnabled && a.url, delivery) : ''}
 ${!record && workday ? '<p>Check Job boards for Workday Auto-apply and delivery status. If a result is uncertain, check the employer site before trying again.</p>' : ''}
 <p>${h(a.url)}</p>${a.notes?.length > 420 ? `<details><summary>Job description and notes</summary><p class="lines">${h(a.notes)}</p></details>` : `<p class="lines">${h(a.notes)}</p>`}
 ${s.duplicates.includes(id) ? '<strong class="alert">Possible duplicate submissions. Check receipts.</strong>' : ''}
 ${!record && deviceApply ? deviceApply.jobControls(state,p,s,id) : ''}
 <div class="row">${!editable ? '' : button('job', 'Edit', id) + button('unjob', 'Remove', id, 'subtle')}
 ${panel && a.url && !record ? button('panel-job', 'Save to ' + panel.label + ' in side panel', JSON.stringify([p.id, panel.linkId, id])) : ''}
 ${p.canSubmit && editable && !record && !onHold ? (a.url ? button('handoff', board ? 'View original posting' : 'Review for submission', id) : '') + button('record', 'Record submission', id) : ''}
 ${feed && !searchMode && p.role === 'owner' && p.canSubmit && !record && !onHold && /^https:\/\/[a-z0-9-]+\.recruitee\.com\/o\//i.test(a.url) ? button('delivery-select', 'Check eligibility', id) : ''}
 ${hosted(p) && state.auth.browserEnabled && editable && !onHold ? button('hostdraft', 'Application worksheet', id) : ''}</div>
 </div></details>`
     }).join('') || '<p>No jobs in this view yet.</p>'
 }
 ${list.length > jobLimit ? button('more-jobs','Show more jobs') : ''}
 </section><details class="card history"><summary>Progress and check-ins</summary>
 ${applicationProgress(s.applications, team, submitted, s.settings[checkinKey], p.role === 'owner')}</details>
 <details class="card history"><summary>Submission log · ${Object.keys(s.submissions).length}</summary>
 <p>For jobs you submitted elsewhere, choose Record submission on the job.</p>${Object.values(s.submissions)
   .sort((a,b)=>Date.parse(b.at)-Date.parse(a.at))
   .map((x) => `<p class="line">${h(x.title || x.job)} · ${h(Number.isFinite(Date.parse(x.at)) ? format(Date.parse(x.at)) : x.at)}</p>`)
   .join('')}</details>`
}
function sharing(p) {
  if (hosted(p))
    return `${teamUI.telegram(p, state.auth, !!telegramSession)}<section class="card"><h2>Account access</h2><p>Hosted at ${h(state.auth.origin)}. Owned by ${h(p.owner)}.</p>${p.role === 'owner' ? `<p>${warning}</p><div class="row">${button('members', 'Manage access', '', 'primary')}${state.auth.inviteOnly ? '' : `${button('invite', 'Invite someone')}${button('transfer', 'Transfer ownership')}`}</div>` : '<p>Only the owner can invite people or change your access.</p>'}</section>`
  return `<section class="card"><div class="row between"><h2>Paired devices</h2>${p.mode === 'local' ? button('pair', 'Pair a device', '', 'primary') : ''}</div>
 <p>Exchange changes directly while both browsers are open, or use an encrypted mailbox to sync at different times.</p><p>${warning}</p>
 ${p.links
   .map(
     (
       l,
     ) => `<article><h3>${h(l.label)}</h3><p>${l.role} · ${l.mail ? 'Relay at ' + h(l.mail.origin) : 'Direct only'}${l.revoking ? ' · Stop pending. The other computer can still apply until it connects.' : l.stopped ? ' · Access removed.' : l.disabled ? ' · Blocked, retrying mailbox removal' : ''}</p><p>${h(l.error)}</p>
 <div class="row">${l.disabled && l.mail ? '' : button('direct', l.revoking ? 'Deliver stop' : l.stopped ? 'Confirm removal' : 'Connect directly', l.id)}${l.host && !l.revoking ? button('unpair', l.disabled ? 'Retry removal' : 'Revoke device', l.id, 'danger') : ''}</div></article>`,
   )
   .join('')}
 </section><section class="card"><h2>Sharing by account</h2><p>For invitations, Telegram and ownership transfers, make a separate copy on a trusted host. Local device pairings stay here.</p>${p.mode === 'local' ? button('clone', 'Copy to host') : ''}</section>`
}
function historyView(p) {
  return `<section class="card"><h2>Sync history</h2><p>Separate edits combine. For the same field the newer edit wins. Restoring creates a new edit.</p>
 ${
   p.log
     .slice(-historyLimit)
     .reverse()
     .map((c) => {
       const career = c.collection === 'fields' && c.key.startsWith(careerPrefix)
       const item = career && c.kind !== 'remove' && careerItem(c.value)
       const label = career ? 'Career history' + (item ? ' · ' + item.title : '') : c.collection + ' · ' + c.key
       const desc =
         c.kind === 'remove'
           ? 'Removed'
           : career
             ? item ? [careerTypes[item.type], item.organization, item.dates, item.details,
               item.notes && 'Profile notes · ' + item.notes].filter(Boolean).join('\n') : 'Unreadable career entry'
           : c.collection === 'documents'
             ? c.value.name
             : typeof c.value === 'string'
               ? c.value
               : JSON.stringify(c.value)
       const who =
         state.people?.[c.actor] ||
         (c.device === state.device ? 'This device' : '') ||
         p.links.find((l) => l.id === c.actor)?.label ||
         'Account ' + c.actor.slice(0, 8)
       return `<article><small>${h(who)} · ${format(c.clock[0])}</small><h3>${h(label)}</h3><p class="lines">${h(desc.slice(0, 500))}</p>${p.role === 'viewer' || (c.collection === 'applications' && !canHandle(p,c.key)) || ['submissions', 'settings'].includes(c.collection) ? '' : button('restore', 'Restore this version', c.id)}</article>`
     })
     .join('') || '<p>Saved changes will appear here.</p>'
 }
 ${p.log.length > historyLimit ? button('more', 'Show older changes') : ''}</section>`
}

function showManagerOffer() {
  modal('Manager invitation', `<p>Accept only if you know the person who sent this link. You’ll use your Telegram account to view and edit their profile and prepare applications. They keep ownership and submission rights.</p>
    <p>If you’re new, accepting creates your Free Job Apps account.</p>
    <div class="row">${button('accept-manager', 'Accept', '', 'primary')}${button('close', 'Cancel', '', 'subtle')}</div>`)
}
function showAccount() {
  if (invitation && !launchUsed && !telegramReady) return showManagerOffer()
  if (initData && (!telegramReady || !state.auth || state.auth.locked)) {
    if (launchUsed) return modal('Reopen from Telegram', '<p>Close this window and tap Open app in the bot again for a fresh sign-in.</p>')
    const title = !pilot ? 'Continue with Telegram' : canRegister ? 'Create your account' : 'Private beta'
    return modal(title, teamUI.telegramLogin(pilot, canRegister))
  }
  const a = state.auth
  if (a && !a.locked)
    return modal(
      a.account.name,
      `<p>${h(a.origin)}</p>
 ${initData && pilot && !a.approvalPending ? button('browser-offer', 'Sign in on another device') : ''}
 ${a.telegramEnabled && !telegramSession ? (a.account.telegram ? button('unlink', 'Unlink Telegram from account') : '<p>To link Telegram, select the hosted applicant and open Sharing.</p>') : ''}
 <p class="muted">${telegramSession ? 'Signing out clears this session. Your synced profiles stay in your account.' : 'Signing out removes this browser’s hosted copies and their device preferences. Local profiles remain available on this device.'}</p>${button('logout', 'Sign out', '', 'danger')}`,
    )
  modal(
    'Your account',
    `<form data-action="signin" class="stack">
 <p>Choose a host you trust with your profiles. You can continue locally without joining.</p>
 ${field('Host', 'host', a?.origin || (ext ? 'http://127.0.0.1:18170' : location.origin), 'type="url" required')}
 ${field('Account name', 'name', a?.account.name, 'required minlength="3" maxlength="48" autocomplete="username"')}
 ${field('Password · 12 or more characters', 'password', '', 'required type="password" minlength="12" maxlength="256" autocomplete="current-password"')}
 <div class="row">${submit('Sign in')}<button name="register" value="yes">Create account</button></div></form>`,
  )
}
async function members(p) {
  const result = await api(state, 'members', { profile: p.id })
  modal(
    'Manage access',
    `<p>Revoking a member cancels all pending invitations for this profile.</p>
 ${result.members.map((m) => `<div class="line"><span>${h(m.name)} · ${m.role}${m.canSubmit ? ' · Can start and record submissions' : ''}</span>${m.role !== 'owner' ? button('revoke', 'Revoke', m.id, 'danger') : ''}</div>`).join('')}
 ${result.pending.map((m) => `<div class="line"><span>Pending ${m.role} · Expires ${format(m.expires * 1000)}</span>${button('cancel', 'Cancel invitation', m.id)}</div>`).join('')}`,
  )
}
function showDirect(p, link) {
  const usable = l => l && (!l.disabled || l.revoking || l.stopped)
  if (!usable(link)) throw Error('Select an active pairing.')
  connection?.close()
  const { id } = p
  const status = (text) => {
    lastStatus = text
    syncStatus()
    if ($('#direct-status')) $('#direct-status').textContent = text
  }
  connection = direct(
    link,
    async () => {
      const s = await load(scope),
        current = profileById(s, id)
      if (!current?.links.some((l) => l.id === link.id && usable(l))) throw Error('Pairing removed.')
      return current
    },
    (parts) =>
      mutate(async () => {
        const profile = profileById(state, id)
        const current = profile.links.find(l => l.id === link.id)
        for (const changes of parts) receive(profile, current, changes)
        profile.updated = Date.now()
      }, true),
    status,
    (nonce, reports) => mutate(async () => {
      const profile = profileById(state, id)
      const target = profile?.links.find(l => l.id === link.id)
      if (!target || target.mail || !/^[a-f0-9-]{36}$/.test(nonce)) throw Error('Invalid removal request.')
      if (target.host) {
        receiveFinal(profile,target,nonce,reports)
      } else {
        if (profile.mode !== 'peer') throw Error('Invalid device share.')
        state.revokedLinks ??= []
        if (!state.revokedLinks.includes(target.id)) state.revokedLinks.push(target.id)
        if (target.stopped) return
        // Keep only this device's delivery reports to retry a lost acknowledgement.
        const finalReports = profile.log.filter(c => deliveryReport(target,c))
        state.profiles[state.profiles.indexOf(profile)] = {
          id, name:'Removed share', mode:'peer', log:[], role:'viewer', canSubmit:false,
          links:[{ ...target, disabled:true, stopped:nonce, role:'viewer', canSubmit:false, sent:[], finalReports }],
        }
      }
    }, true),
  )
  modal(
    'Direct connection',
    `<p>Use the same network where possible. Share codes privately. The connection can reveal your network address to this peer.</p>
 <p>One person creates an offer. The other pastes it below and creates an answer. The first pastes that answer and connects.</p>
 <div class="stack">${button('offer', 'Create offer')}${textarea('Code from the other device', 'signal')}<div class="row">${button('answer', 'Create answer')}${button('finish', 'Connect', '', 'primary')}</div>
 <textarea id="code" aria-label="Your connection code" readonly></textarea>${button('copy', 'Copy code')}<div id="direct-status" role="status"></div>${button('disconnect', 'Disconnect')}</div>`,
  )
}
function stopDirect() {
  connection?.close()
  connection = null
  lastStatus = ''
}
function modalAction(action, key, p, s) {
  switch (action) {
    case 'account':
      return showAccount()
    case 'new':
      return modal(
        'New profile',
        `<form data-action="create" class="stack">
 ${field('Applicant name', 'label', '', 'required maxlength="100"')}
 <label>Where should it live?<select name="mode">${!telegramSession ? '<option value="local">This device · offline first</option>' : ''}${state.auth ? ' <option value="hosted">Hosted · ' + h(state.auth.origin) + '</option>' : ''}</select></label>
 <p>${state.auth ? 'Hosted profiles sync through the account server.' : 'Sign in to create a hosted profile.'}</p>${submit('Create profile')}</form>`,
      )
    case 'join':
      return modal(
        'Join a profile',
        `${telegramSession ? `<form class="stack" data-action="tg-claim"><p>Request access from the person who invited you, then compare the confirmation code.</p>
          ${field('Telegram invitation code', 'code', '', 'required autocomplete="off" maxlength="128" autocapitalize="off"')}
          ${submit('Request access')}</form>` : ''}
        ${state.auth?.inviteOnly ? '' : `<form data-action="claim" class="stack"><p>${telegramSession ? 'Have a regular Workspace invitation instead?' : 'Use a one-time account invitation or paste a private device pairing code beginning with FJA1.'}</p>${textarea('Invitation code', 'code', '', 'required autocomplete="off"')}${submit('Join profile')}</form>`}`,
      )
    case 'field':
      return modal(
        'New field',
        `<form data-action="add-field" class="stack">${field('Field name', 'label', '', 'required maxlength="120"')}${textarea('Value', 'value', '', 'required')}${submit('Save field')}</form>`,
      )
    case 'job': {
      const a = Object.hasOwn(s.applications, key) ? s.applications[key] : {}
      return modal(
        key ? 'Edit application' : 'Add application',
        `<form class="stack" data-action="save-job"><input name="id" type="hidden" value="${h(key)}">
 ${field('Position', 'title', a.title, 'required maxlength="240"')}${field('Company', 'company', a.company, 'required maxlength="240"')}
 ${field('Posting link', 'url', a.url, 'type="url" maxlength="2048"')}
 ${button('find-board', 'Find employer board')}
 <div role="status" data-board-found>Find other openings from this job link. Lookup runs on this device.</div>
 ${field('Stage', 'status', a.status || 'Considering', 'maxlength="120"')}${textarea('Notes', 'notes', a.notes)}
 ${!key && deviceApply ? deviceApply.newJob(state,p,s) : ''}
 ${submit('Save application')}</form>`,
      )
    }
    case 'invite':
      return modal(
        'Invite someone',
        `<form data-action="make-invite" class="stack">${access}<p>${warning}</p>${submit('Create invitation')}</form>`,
      )
    case 'pair':
      return modal(
        'Pair another device',
        `<form data-action="make-pair" class="stack">
 ${field('Device or person', 'label', '', 'required maxlength="80"')}${access}
 <details><summary>Add an encrypted relay (optional)</summary><p>Both devices can exchange changes at different times. The relay sees traffic and packet sizes. Mailboxes expire after 30 days of inactivity.</p>
 ${field('Relay origin', 'origin', '', 'type="url" placeholder="https://…"')}${field('Mailbox creation code', 'setup', '', 'type="password" autocomplete="off"')}</details>
 <p>${warning}</p>${submit('Create pairing code')}</form>`,
      )
    case 'direct':
      return showDirect(
        p,
        p.links.find((l) => l.id === key),
      )
  }
}
function moved() {
  forgetCatalog()
  tab = 'Home'
  jobFilter = 'all'
  jobLimit = 15
  historyLimit = 30
  dialog.close()
  stopDirect()
}
async function createProfile(name, mode, snapshot) {
  let p = localProfile(name)
  if (mode === 'hosted') {
    if (!state.auth) throw Error('Sign in first.')
    // Validate a requested local copy before creating anything on the host.
    if (snapshot) applySnapshot(state, p, snapshot)
    const result = await api(state, 'create', { name: p.name })
    p = { ...p, mode, id: result.id, owner: state.auth.account.name, cursor: 0, log: [], pending: [] }
  }
  if (snapshot) applySnapshot(state, p, snapshot)
  state.profiles.push(p)
  select(state, p.id)
  moved()
}
function showProof(proof) {
  modal('Access requested', `<p>Compare this code with the person who invited you in a separate conversation.</p>
    <strong class="proof">${h(proof)}</strong><p>They need to approve your request. Sync after they approve to open the profile.</p>
    ${button('sync', 'Sync now', '', 'primary')}`)
}
async function teamAction(action, data, p, call) {
  if (!withTeam(p)) throw Error('Choose an active hosted profile.')
  const name = action.slice('team-'.length)
  if (name === 'prepare') {
    if (!withBoards(p) || p.role !== 'owner') throw Error('Only the applicant can request help from their manager.')
    const [job, manager] = JSON.parse(data.key)
    await syncHosted(state, p)
    const snapshot = materialize(p.log)
    const request = preparationRequest(teamFor(p), job, state.auth.account.id)
    if (!request || request.recipient !== manager || !Object.hasOwn(snapshot.applications, job) ||
        Object.values(snapshot.submissions).some((item) => item.job === job))
      return notice('Check the current assignment and questions before asking for help.')
    const team = await call('ask', request)
    setTeam(p, team)
    focusJob = { profile: p.id, id: job }
    return notice('Request saved in Questions. No application was submitted.')
  }
  if (name === 'check-posting') {
    const job = materialize(p.log).applications[data.key]
    confirmAction('Read the public posting for ' + job.title + ' at ' + job.company +
      ' and route its required questions to this team? Only the listing is fetched. No applicant data or submission goes to the employer.')
    const trigger = [...app.querySelectorAll('[data-action="team-check-posting"]')].find((b) => b.dataset.key === data.key)
    if (trigger) {
      trigger.disabled = true
      trigger.textContent = 'Checking posting…'
    }
    try {
      if (p.pending?.length) await syncHosted(state, p)
      const { added, ...team } = await call(name, { job: data.key })
      setTeam(p, team)
      tab = 'Questions'
      notice(added ? 'Added ' + added + (added === 1 ? ' question.' : ' questions.') : 'No new questions found.')
    } finally {
      if (trigger) {
        trigger.disabled = false
        trigger.textContent = 'Check posting for questions'
      }
    }
    return
  }
  if (p.pending?.length) await syncHosted(state, p)
  if (name === 'delegate' || name === 'take-back') {
    const currentTeam = teamFor(p)
    const manager = currentTeam?.members.find(m => m.role === 'manager' && m.id === data.key)
    if (p.role !== 'owner' || !manager || !Array.isArray(currentTeam.questionManagers))
      throw Error('Sync to check who can answer questions for this profile.')
    const delegate = name === 'delegate'
    const team = await call('redirect', { manager: manager.id, delegate })
    setTeam(p, team)
    return notice(delegate ? manager.name + ' will answer personal questions for jobs they handle.' :
      'You’ll answer personal questions for jobs handled by ' + manager.name + '.')
  }
  if (name === 'redirect') confirmAction('Pass this question to the other person?')
  if (name === 'forget') confirmAction('Remove this saved answer? Past replies will remain.')
  if (name === 'event' && data.kind === 'skip') confirmAction('Skip this job and pause its questions?')
  const request = name === 'redirect' || name === 'forget' ? { id: data.key }
    : name === 'answer' ? { id: data.id, answer: data.answer.trim(), remember: !!data.remember }
    : data
  const team = name === 'answers' || name === 'edit-answer'
    ? await call('answer', { ...request, op:name }) : await call(name, request)
  setTeam(p, team)
  dialog.close()
  if (name === 'ask') tab = 'Questions'
  if (name === 'answer' || name === 'answers') {
    const answers = name === 'answers' ? data.answers : [data]
    const remaining = needsYou(team, state.auth.account.id)
    const jobs = new Set(team.questions.filter(q => answers.some(a => a.id === q.id)).map(q => q.job))
    const waiting = team.questions.some(q => jobs.has(q.job) && q.answer == null)
    const scheduled = [...jobs].some(id => {
      const delivery = boardUI.catalog(p)?.greenhouse?.jobs?.[id]
      return !delivery?.companyBlock && ['queued','running','question'].includes(delivery?.status)
    })
    const saved = answers.length === 1 ? 'Answer saved.' : answers.length + ' answers saved.'
    notice(saved + (remaining ? ' ' + remaining + ' left for you.' : waiting ? ' Waiting for other replies.' :
      scheduled ? ' Auto-apply will continue.' : ' Check Applications for submission status.'))
    const q = team.questions.find(q => jobs.has(q.job) && q.job === catalog?.request?.job)
    if (q && !team.questions.some(row => row.job === q.job && row.answer == null)) {
      catalog.request = {...catalog.request,state:'checking',message:'Answer saved. Checking status…'}
      followLink(catalog)
    }
  } else notice(({ ask: 'Question saved.', redirect: 'Question reassigned.', assign: 'Assignment saved.',
    event: 'Team updated.', 'edit-answer': 'Saved answer updated.', forget: 'Answer removed from reuse.' })[name])
}
async function telegramAction(action, data, p, call) {
  if (action === 'tg-claim') {
    if (!telegramSession) throw Error('Open the Mini App in Telegram first.')
    const result = await api(state, 'telegram-claim', { code: data.code.trim() })
    return showProof(result.proof)
  }
  if (!p || !hosted(p)) throw Error('Choose a hosted profile.')
  if (action === 'tg-create-owner' || action === 'tg-create-manager') {
    const owner = action === 'tg-create-owner'
    if (!owner && telegramSession && pilot) {
      const invite = await call('telegram-invite', { role: 'manager', direct: true })
      if (!managerToken.test(invite.code)) throw Error('Update the workspace before creating a link.')
      await refresh(state)
      return modal('Invite a manager', teamUI.managerLink(managerPrefix + invite.code, invite.expires))
    }
    confirmAction(owner
      ? 'Invite the applicant to own ' + p.name + '? When you approve, you become a manager without submission permission. This replaces any previous ownership invitation.'
      : 'Invite a manager to edit ' + p.name + ' and prepare applications? Once approved they can read earlier versions and save copies.')
    const invite = await call('telegram-invite', { role: owner ? 'owner' : 'manager' })
    await refresh(state)
    return secret(owner ? 'Applicant invitation' : 'Manager invitation', invite.code,
      'Share privately with the intended person. They enter this code in the Telegram Mini App, then compare the confirmation code with you. Expires ' + format(invite.expires * 1000) + '.')
  }
  if (action === 'tg-approve' || action === 'tg-cancel') {
    const request = p.telegram?.pending?.find((i) => i.id === data.key)
    if (!request) throw Error('Check the current invitations and try again.')
    const approve = action === 'tg-approve'
    if (approve) {
      if (!request.proof) throw Error('Wait for the recipient to request access.')
      confirmAction('Does ' + request.name + ' have code ' + request.proof + '? Approving grants access to ' +
        p.name + ' and its history. ' + (request.role === 'owner'
          ? 'They become owner and you remain a manager without submission permission.'
          : 'They become a manager without submission permission.'))
    }
    await call(approve ? 'telegram-approve' : 'telegram-cancel', { id: request.id })
  } else {
    if (action === 'tg-disable') {
      if (p.pending?.length) throw Error('Sync pending changes before disconnecting.')
      confirmAction('Turn off access to ' + p.name + ' through your Telegram and stop its alerts? Re-enable access on the web or in the extension.')
    }
    if (action === 'tg-notify') confirmAction('Send bot alerts for ' + p.name + ' to your Telegram chat?')
    await call('telegram-settings', { enabled: action !== 'tg-disable', alerts: action === 'tg-notify' })
    const feed = boardUI.catalog(p)
    if (feed) feed.alertsEnabled = action === 'tg-notify'
  }
  issue = (await syncAll(state)).join(' ')
  if (state.active !== p.id) moved()
  if (!issue) notice('Telegram access updated.')
}
async function checkPdf(s, doc, review) {
  const bytes = Uint8Array.from(atob(s.documents[doc].data), (c) => c.charCodeAt(0))
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    (byte) => byte.toString(16).padStart(2, '0')).join('')
  if (digest !== review.digest || s.documents[doc].name !== review.file)
    throw Error('Your PDF changed. Sync the profile and review again.')
}

async function delivery(action, data, p, s, call) {
  if (!withBoards(p) || p.role !== 'owner' || !p.canSubmit) throw Error('Only the owner can submit this application.')
  const job = data.key
  if (!Object.hasOwn(s.applications, job) || !canHandle(p, job) || paused(teamFor(p), job) ||
      firstSubmissions(s.submissions).has(job)) throw Error('Review this application first.')
  if (p.pending.length) throw Error('Sync this profile before applying.')
  const hidden = (key, value) => `<input type="hidden" name="${key}" value="${h(value)}">`
  if (action === 'delivery-select') {
    const { mode, autoSearches } = await call({ op: 'list' })
    if (mode === 'auto' && autoSearches) return notice('Auto-apply handles eligible search matches. Check Job boards for details.')
    if (mode !== 'auto') return modal('Save drafts only', '<p>Nothing will be sent. You can turn on Auto-apply for supported scheduled searches in Job boards.</p>')
    const docs = resumeFiles(s, job)
    if (!docs.length) throw Error('Add your résumé PDF under Profile first.')
    return modal('Choose your résumé', `<form class="stack" data-action="delivery-review">${hidden('key', job)}
      <p>${h(p.name)} · ${h(s.applications[job].title)}</p>
      <label>Résumé PDF<select name="doc">${docs.map(([id, pdf]) =>
        `<option value="${h(id)}">${h(pdf.name)}</option>`).join('')}</select></label>
      <p>This checks the employer’s public form. No personal information is sent yet.</p>${submit('Check eligibility')}</form>`)
  }
  const doc = data.doc
  if (!Object.hasOwn(s.documents, doc)) throw Error('Select your résumé again.')
  if (action === 'delivery-review') {
    const review = await call({ op: 'review', job, doc })
    const selected = new URL(s.applications[job].url)
    if (selected.origin + selected.pathname.replace(/\/$/, '') !== review.url)
      throw Error('This destination changed. Sync your profile and check the job again.')
    await checkPdf(s, doc, review)
    return modal('Review one application', `<form class="stack" data-action="delivery-send">
      ${hidden('key',job)}${hidden('doc',doc)}${hidden('expires',review.expires)}${hidden('proof',review.proof)}
      <div><h3>${h(review.title)} · ${h(review.company)}</h3><p>${h(review.url)}</p></div>
      <p class="lines">${h([review.name,review.email,review.phone,review.file].filter(Boolean).join('\n'))}</p>
      ${button('download','Check PDF',doc)}
      <p>Submitting sends these details and the selected PDF directly to this employer through Recruitee for this job only. Check your email for confirmation.</p>
      <label class="check"><input type="checkbox" name="approve" required> I want to apply for this job with these details.</label>
      ${submit('Send application now')}</form>`)
  }
  if (action !== 'delivery-send' || data.approve !== 'on') throw Error('Review the application first.')
  modal('Sending this application', '<p>Waiting for the employer’s response. Please leave this window open.</p>')
  let result
  try {
    const response = await call({ op: 'submit', job, doc, proof: data.proof, expires: Number(data.expires), approve: true })
    result = response.result
  } catch (e) {
    if (e.status && e.status < 500) return modal('Application stopped', `<p>${h(e.message)}</p>`)
  }
  if (result === 'sent') {
    modal('Application sent', '<p>Recruitee accepted your application. Check your email for confirmation.</p>')
    issue = (await syncAll(state)).join(' ')
  } else if (result === 'rejected') {
    modal('Application declined by the form', '<p>Use the employer site to check this job. No automatic retry will occur.</p>')
  } else {
    modal('Delivery unconfirmed', '<p>Check your email and the employer site before applying again. We won’t retry automatically.</p>')
  }
}

async function run(action, data, origin) {
  const p = current(),
    s = p && materialize(p.log)
  const key = data.key
  const change = (collection, key, value) => {
    if (collection === 'applications' && Object.hasOwn(s.applications, key) && !canHandle(p,key))
      throw Error('Check the assigned manager before updating this job.')
    edit(state, p, collection, key, value)
  }
  const call = (action, body = {}) => api(state, action, { profile: p.id, ...body })
  if (deviceApply && action.startsWith('device-')) {
    deviceApply.handle(state,action,data)
    dialog.close()
    return
  }
  if (action === 'tg-ai-connect' || action === 'tg-ai-remove') {
    if (!pilot || !telegramSession || !hosted(p) || state.auth?.origin !== location.origin ||
        !state.auth.deliveryEnabled || !p.telegram?.enabled || p.role === 'viewer')
      throw Error('Open your account in Telegram.')
    const connect = action === 'tg-ai-connect'
    if (connect) {
      if (!data.consent) throw Error('Confirm which provider receives your messages.')
      const target = new URL(data.endpoint.trim())
      if (target.protocol !== 'https:' || target.password || target.username || target.search || target.hash)
        throw Error('Use a public HTTPS base URL without credentials or query parameters.')
      confirmAction('Connect your Telegram chat to ' + target.hostname + '? The provider may charge for messages.')
    } else confirmAction('Disconnect AI for your Telegram account across profiles and clear recent context?')
    await call('telegram-settings', connect ? { chat: 'connect', endpoint: data.endpoint.trim(),
      key: data.providerKey.trim(), model: data.model.trim(), consent: true } : { chat: 'remove' })
    await refresh(state)
    return notice(connect ? 'Settings saved. Ask the bot a question to try your connection.' : 'AI disconnected.')
  }
  if (action.startsWith('delivery-')) return delivery(action, data, p, s, (body) => call('boards', body))
  if (action.startsWith('board-')) {
    if (!withBoards(p)) throw Error('Reopen the app in Telegram.')
    if (action === 'board-preview' && p.role !== 'viewer') {
      if (!boardUI.catalog(p)) await run('board-load', {})
      await syncHosted(state, p)
      if (openPosting(p, data.url)) return notice('Opened the saved application for ' + p.name + '.')
    }
    const setup = action === 'board-greenhouse'
    const enabling = action === 'board-mode' && ['auto','auto-alerts'].includes(data.key)
    if ((setup || enabling) && p.role === 'owner' && p.canSubmit && p.pending.length) await syncHosted(state, p)
    const profile = setup ? materialize(p.log) : s
    if (setup && p.role === 'owner' && p.canSubmit &&
        !resumeFiles(profile).some(([id]) => !id.startsWith('tailored:')) &&
        Object.keys(profile.fields).some(k => k.startsWith(careerPrefix) && careerItem(profile.fields[k]))) {
      // Career history alone is enough. Supply the ordinary fallback automatically.
      const { resume } = await call('boards', { op: 'career-resume' })
      if (resume && current()?.id === p.id) {
        change('documents', 'career:' + crypto.randomUUID(), resume)
        await syncHosted(state, p)
      }
    }
    const ready = setup ? materialize(p.log) : s
    const savedPdfs = resumeFiles(ready, action === 'board-greenhouse' ? data.key : null)
      .map(([id, pdf]) => ({ id, name: pdf.name }))
    const boardCall = async (body) => {
      if (body.op === 'greenhouse-enable') {
        if (p.role !== 'owner' || !p.canSubmit || p.pending.length || !Object.hasOwn(s.documents, body.document))
          throw Error('Sync your profile and résumé first.')
        const bytes = Uint8Array.from(atob(s.documents[body.document].data), c => c.charCodeAt(0))
        const hash = await crypto.subtle.digest('SHA-256', bytes)
        const digest = Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2, '0')).join('')
        return call('boards', { ...body, digest, email: (s.fields.email || '').trim() })
      }
      const result = await call('boards', body)
      if (p.telegram && typeof result?.alertsEnabled === 'boolean') p.telegram.alerts = result.alertsEnabled
      return result
    }
    return boardUI.run(action, data, p, boardCall, async (job) => {
      if (p.role === 'viewer') throw Error('This profile is read only.')
      // Telegram can finish importing while the preview is open.
      await syncHosted(state, p)
      if (openPosting(p, job.url)) return notice('Opened the saved application for ' + p.name + '.')
      if (action !== 'board-add' && !job.text) {
        try {
          const detail = await call('boards', { op: 'preview', url: job.url })
          if (detail.url === job.url) job.text = detail.text
        } catch (e) {
          if ([401, 403].includes(e.status)) throw e
        }
      }
      await run('save-job', { title: job.title, company: job.company, url: job.url, status: 'Draft',
        notes: [job.location, job.text].filter(Boolean).join('\n\n').slice(0, 64000) })
      openPosting(p, job.url)
      if (catalog) catalog.value = ''
      notice('Draft added for ' + p.name + '. Keep this window open until it syncs.')
    }, savedPdfs, ready.fields.email, teamFor(p), ready.applications, ready.fields.name)
  }
  if (action.startsWith('team-')) return teamAction(action, data, p, call)
  if (action.startsWith('tg-') && action !== 'tg-register') return telegramAction(action, data, p, call)
  if (action.startsWith('work-')) {
    await handleWork(action, data, {
      p,
      snapshot: workSnapshot(p, s),
      edit: change,
      save: (pref) => {
        p.preferences = pref
      },
      notice,
      confirm: (msg) => window.confirm(msg),
    })
    return
  }
  switch (action) {
    case 'select':
      select(state, key)
      moved()
      return
    case 'pick-applicant':
      return reviewLink()
    case 'review-link':
      return reviewLink(key)
    case 'page':
      if (key === 'Job boards') {
        if (tab === 'Job boards') return
        await run('board-load', {})
      }
      tab = key
      historyLimit = 30
      return
    case 'more':
      historyLimit += 30
      return
    case 'sync':
      issue = (await syncAll(state)).join(' ')
      if (!issue) notice('Up to date.')
      if (dialog.open && current()) dialog.close()
      return
    case 'accept-manager':
      if (!initData || !managerToken.test(invitation)) throw Error('Open the invitation again in Telegram.')
      if (telegramReady && state.auth && !state.auth.locked) {
        const result = await api(state, 'telegram-claim', { code: invitation, accept: true })
        invitation = ''
        issue = (await syncAll(state)).join(' ')
        if (profileById(state, result.joined)) state.active = result.joined
        moved()
        notice(issue || 'You now have manager access.')
        return
      }
      return run('telegram', { code: invitation, accept: true })
    case 'web-resume':
    case 'web-link':
    case 'web-signin':
    case 'signin':
    case 'tg-register':
    case 'telegram': {
      const browser = action === 'web-signin' || action === 'web-link' || action === 'web-resume'
      if (browser !== webLogin || (browser && window.top !== window)) throw Error('Open your workspace directly.')
      const viaTelegram = action !== 'signin'
      const target = viaTelegram ? location.origin : endpoint(data.host)
      const req = action === 'web-resume' ? { resume: true }
        : action === 'web-link' ? { browserLink: data.browserLink, remember: true }
        : browser ? { browserCode: data.browserCode.trim(), remember: true }
        : action === 'tg-register' ? { initData, register: true, name: data.name.trim() }
        : action === 'telegram' ? { initData, code: data.code.trim() } : { name: data.name, password: data.password }
      if (action === 'telegram' && req.code.startsWith('invite_') && data.display?.trim()) req.name = data.display.trim()
      if (action === 'telegram' && data.auto === true) req.auto = true
      if (action === 'telegram' && data.accept === true) req.accept = true
      if (viaTelegram && !browser) {
        if (launchUsed) throw Error('Reopen the app in Telegram to sign in again.')
        launchUsed = true
      }
      const started = Date.now()
      const auth = await rpc(
        target,
        '/api/' + (viaTelegram ? 'telegram' : data.register ? 'register' : 'login'),
        null,
        req,
        browser,
      )
      if (req.auto && auth.needsRegistration) {
        launchUsed = false
        canRegister = auth.canRegister === true
        showAccount()
        return
      }
      if (state.auth?.locked && (state.auth.account.id !== auth.account.id || state.auth.origin !== target))
        throw Error('Sign back into the same account to recover pending edits.')
      state.auth = { token: auth.token, account: auth.account, origin: target }
      if (browser) {
        browserOpened = true
        clearTimeout(expiryTimer)
        expiresAt = started + 3600000
        expiryTimer = setTimeout(expireBrowser, Math.max(0, expiresAt - Date.now()))
      }
      telegramReady = true
      issue = (await syncAll(state)).join(' ')
      if (auth.joined) invitation = ''
      const first = viaTelegram && !auth.joined && state.profiles.find((profile) => unread(profile))
      state.active = auth.joined || first?.id || state.profiles.find(hosted)?.id || state.active
      if (auth.joined) notice(issue || 'You now have manager access.')
      moved()
      if (pendingJob && !auth.joined && withBoards(current())) {
        try {
          await reviewLink()
        } catch {
          notice('Choose an applicant to review the link again.')
        }
      }
      if (auth.proof) showProof(auth.proof)
      return
    }
    case 'logout':
      if (state.profiles.some((p) => hosted(p) && p.pending.length))
        throw Error('Sync pending changes before signing out.')
      try {
        if (webLogin) await rpc(location.origin, '/api/logout', state.auth?.token, {}, true)
        else await api(state, 'logout')
      } catch (e) {
        if (e.status !== 401) throw e
      }
      if (webLogin) {
        browserOpened = false
        notice('Signed out of this browser.')
      }
      pendingJob = ''
      forgetSession(state)
      issue = ''
      clearTimeout(expiryTimer)
      expiresAt = 0
      if (telegramSession) telegramReady = false
      moved()
      return
    case 'telegram-code':
      return secret(
        'Link Telegram',
        (await call('telegram-link')).code,
        'For your own Telegram only. Enter this code in the Mini App within five minutes to open ' + p.name + '. Never share this sign-in code or send it in a chat.',
      )
    case 'unlink':
      confirmAction('Unlink Telegram and end its sessions?')
      await api(state, 'telegram-unlink')
      await refresh(state)
      break
    case 'create':
      return createProfile(data.label, data.mode)
    case 'save-career': {
      if (origin.dataset.profile !== p.id) throw Error('The selected profile changed.')
      const current = key && key.startsWith(careerPrefix) && careerItem(s.fields[key])
      if (key && !current) throw Error('This entry is no longer available.')
      // Keep edits synced from another device for inputs left untouched here.
      const type = origin.elements.namedItem('type')
      const item = { type: current && type.selectedOptions[0].defaultSelected ? current.type : data.type }
      for (const name of careerText) {
        const input = origin.elements.namedItem(name)
        item[name] = current && input.value === input.defaultValue ? current[name] ?? '' : data[name].trim()
      }
      if (!item.title) throw Error('Enter a title or name.')
      if (JSON.stringify(item) !== s.fields[key]) change('fields', key || careerPrefix + crypto.randomUUID(), JSON.stringify(item))
      notice('Career entry saved.')
      break
    }
    case 'remove-career': {
      const item = key.startsWith(careerPrefix) && careerItem(s.fields[key])
      if (!item) throw Error('This entry is no longer available.')
      confirmAction('Remove “' + item.title + '” from career history?')
      change('fields', key)
      notice('Career entry removed.')
      break
    }
    case 'details':
      for (const [name, value] of Object.entries(data)) {
        const k = name.startsWith('extra:') ? name.slice(6) : name
        if ((s.fields[k] ?? '') !== value) change('fields', k, value === '' ? undefined : value)
      }
      notice('Details saved.')
      break
    case 'add-field':
      if (Object.hasOwn(standard, data.label.trim()) || Object.hasOwn(s.fields, data.label.trim()))
        throw Error('This field already exists.')
      change('fields', data.label.trim(), data.value)
      break
    case 'skill':
      change('skills', skillKey(data.label), data.label.trim())
      break
    case 'unskill':
      change('skills', key)
      break
    case 'remove':
      change('fields', key)
      break
    case 'pdf': {
      const f = data.pdf
      if (!f.size || f.size > 6 * 1024 * 1024) throw Error('Choose a PDF up to 6 MB.')
      const doc = { name: f.name, mime: 'application/pdf', data: encode(new Uint8Array(await f.arrayBuffer())) }
      const previous = Object.keys(s.documents).find((k) => s.documents[k].name === doc.name)
      change('documents', previous || crypto.randomUUID(), doc)
      break
    }
    case 'undoc':
      confirmAction('Remove this PDF? Earlier versions will remain in history.')
      change('documents', key)
      break
    case 'save-job': {
      const { id, automatic, ...job } = data
      if (job.url && !/^https?:\/\//i.test(job.url)) throw Error('Use a web link for the posting.')
      const existing = job.url && Object.entries(s.applications).find(([k, a]) => k !== id && a.url === job.url)
      if (existing) throw Error('This posting is already saved. Edit the existing application.')
      if (id && !Object.hasOwn(s.applications, id))
        throw Error('That application was removed. Check Sync history.')
      if (id && !Object.keys(job).length) break
      const jobId =
        id ||
        (job.url
          ? 'job-' +
            encode(
              new Uint8Array(
                await crypto.subtle.digest('SHA-256', new TextEncoder().encode(new URL(job.url).href)),
              ),
            )
              .replaceAll('/', '_')
              .replaceAll('+', '-')
              .replaceAll('=', '')
          : crypto.randomUUID())
      change('applications', jobId, job)
      if (!id && automatic) deviceApply?.saved(state,p,jobId,automatic)
      break
    }
    case 'checkin-interval':
      if (p?.role !== 'owner' || !checkinIntervals.includes(data.interval))
        throw Error('Only the profile owner can choose a check-in interval.')
      if (s.settings[checkinKey] !== data.interval) change('settings', checkinKey, data.interval)
      notice('Applications will show a summary every ' + data.interval + ' submissions.')
      break
    case 'unjob':
      confirmAction('Remove this application? Submission records will remain.')
      change('applications', key)
      break
    case 'handoff': {
      if (hosted(p)) {
        issue = (await syncAll(state)).join(' ')
        if (issue || !current()?.canSubmit || current().id !== p.id || !hosted(current()) || state.auth?.locked) {
          notice('Check access and sync before starting a submission.')
          return
        }
      }
      if (withTeam(current())) {
        const latest = await call('team')
        setTeam(current(), latest)
        if (!canHandle(current(), key) || paused(latest, key)) {
          notice('Check the assignment and resolve any blockers before submission.')
          return
        }
      }
      const live = materialize(current().log)
      const job = live.applications[key]
      if (
        !current().canSubmit ||
        !job ||
        job.url !== s.applications[key].url ||
        Object.values(live.submissions).some((x) => x.job === key)
      ) {
        notice('This job or your access changed. Check the submission log.')
        return
      }
      const url = withBoards(current()) ? postingLink(job.url) : posting(job.url)
      if (!url) throw Error('Use a public HTTPS posting link without private codes.')
      return modal(
        withBoards(current()) ? 'View original posting' : 'Review for submission',
        `<h3>${h(job.title)} · ${h(job.company)}</h3><p>Applying for <strong>${h(live.fields.name || p.name)}</strong></p>
   <p>Opening this site shares your visit with the employer. Your draft stays here. Only choose Record submission after the employer confirms receipt.</p>
   <p>${h(url)}</p><a class="handoff" target="_blank" rel="noopener noreferrer" href="${h(url)}">Open employer site ↗</a>`,
      )
    }
    case 'record': {
      if (withTeam(p)) {
        const team = await call('team')
        setTeam(p, team)
        if (!canHandle(p, key) || paused(team, key)) {
          notice('Resolve this job’s questions or resume it before recording a submission.')
          return
        }
      }
      if (Object.values(s.submissions).some((x) => x.job === key)) throw Error('Already recorded.')
      confirmAction(
        'Have you already submitted this application? This records it permanently. Nothing will be sent.',
      )
      change('submissions', undefined, {
        job: key,
        at: new Date().toISOString(),
        title: s.applications[key].title,
      })
      break
    }
    case 'tailor': {
      if (!Object.keys(s.fields).some(k => k.startsWith(careerPrefix) && careerItem(s.fields[k])))
        return modal('Add your career history', '<p>In Profile, add a role or project first. Include one accomplishment per line.</p>' + button('career-profile', 'Go to Profile', '', 'primary'))
      notice('Choosing experience for this job and making your résumé…')
      if (p.pending.length) await syncHosted(state, p)
      const { resume } = await call('draft', { job: key, purpose: 'resume' })
      if (!resume || current()?.id !== p.id) throw Error('The app changed. Refresh and try again.')
      change('documents', 'tailored:' + key, resume)
      focusJob = {profile:p.id, id:key}
      notice('Résumé saved for this job. Your original PDF is unchanged.')
      break
    }
    case 'hostdraft': {
      confirmAction(
        'Create a PDF with the hosted browser? Drafts with answers are private downloads. Other drafts go to shared Documents. No employer will be contacted.',
      )
      if (p.pending.length) throw Error('Sync the profile first.')
      const { draft, private: personal } = await call('draft', { job: key })
      if (personal) {
        draftUrl = URL.createObjectURL(new Blob([Uint8Array.from(atob(draft.data), (c) => c.charCodeAt(0))], { type: 'application/pdf' }))
        return modal('Private application draft', `<p>Your PDF contains answers. Only download it on a trusted device. It stays out of shared Documents.</p>
          <a class="handoff" download="Application draft.pdf" href="${h(draftUrl)}">Download private draft</a>`)
      }
      change('documents', 'draft-' + key.slice(0, 500), draft)
      notice('Draft saved in Documents.')
      break
    }
    case 'restore': {
      const item = p.log.find((c) => c.id === key)
      if (item.collection === 'applications' && !canHandle(p, item.key)) throw Error('Check the job assignment before restoring.')
      confirmAction('Restore this version of ' + item.key + '? Newer versions remain in history.')
      edit(state, p, item.collection, item.key, undefined, key)
      break
    }
    case 'clone':
      if (!state.auth) return showAccount()
      confirmAction(
        hosted(p)
          ? 'Save a separate local copy of the current profile? It stays here after sign-out.'
          : 'Send a copy of the current applicant, documents, applications and submission log to ' +
              state.auth.origin +
              '? The host can read them. Device settings, keys, pairings and previous versions stay here.',
      )
      return createProfile(p.name, hosted(p) ? 'local' : 'hosted', s)
    case 'transfer':
    case 'make-invite': {
      const owner = action === 'transfer'
      if (owner)
        confirmAction(
          'Anyone who redeems this private code becomes owner. You will lose access and other invitations will be canceled. Existing managers and viewers keep access. Continue?',
        )
      const result = await call('invite', {
        role: owner ? 'owner' : data.role,
        canSubmit: !!data.allow && data.role === 'manager',
      })
      return secret(
        owner ? 'Transfer ownership' : 'Invitation ready',
        result.code,
        'Share privately with one person. Sign in to ' +
          state.auth.origin +
          ' and choose Join a profile. Expires ' +
          format(result.expires * 1000) +
          '.',
      )
    }
    case 'claim': {
      const code = data.code.trim()
      if (code.startsWith('FJA1.')) {
        if (telegramSession) throw Error('Pair devices outside Telegram.')
        const peer = readTicket(code)
        if (state.revokedLinks?.includes(peer.links[0].id)) throw Error('The owner revoked this invitation.')
        if (profileById(state, peer.id)) throw Error('This profile is already on your device.')
        const mail = peer.links[0].mail
        confirmAction(
          'Join ' +
            peer.name +
            ' as ' +
            peer.role +
            '? ' +
            (mail ? 'Allow ongoing encrypted sync with ' + mail.origin + '?' : 'Use direct sync only.'),
        )
        state.profiles.push(peer)
        state.active = peer.id
      } else {
        if (!state.auth) throw Error('Sign in to the same host as the sender before joining.')
        const result = await api(state, 'claim', { code })
        issue = (await syncAll(state)).join(' ')
        select(state, result.id)
      }
      moved()
      break
    }
    case 'revoke':
    case 'cancel':
      confirmAction(
        action === 'revoke' ? 'Revoke this member and cancel outstanding invitations?' : 'Cancel this invitation?',
      )
      await call(action, action === 'revoke' ? { member: key } : { invite: key })
      return members(p)
    case 'make-pair': {
      let relay = null
      if (data.origin || data.setup) {
        const target = endpoint(data.origin)
        if (!data.setup) throw Error('Enter the relay creation code.')
        confirmAction('Use ' + target + ' to deliver encrypted profile updates whenever this workspace is open?')
        relay = { origin: target, ...(await rpc(target, '/mail/create', data.setup.trim(), {})) }
      }
      const { link, ticket } = pair(p, data.label.trim(), data.role, !!data.allow, relay)
      p.links.push(link)
      return secret(
        'Private device invitation',
        ticket,
        'Give this code to one trusted device only. It contains the pairing secret. On that device choose Join a profile. Revoke this device if the code is copied.',
      )
    }
    case 'unpair': {
      const link = p.links.find((l) => l.id === key)
      if (!link?.host || p.role !== 'owner') throw Error('Only the owner can revoke a pairing.')
      const notify = !link.mail && p.log.some(op => op.collection === 'settings' &&
        op.key.startsWith('apply:grant:') && op.value?.includes(link.id))
      confirmAction(notify ? 'Stop this device? Connect directly to deliver the stop. Until then it can still apply.'
        : 'Stop future exchange with this device? It keeps data it already received.')
      stopDirect()
      if (notify) {
        deviceApply?.revoke(state,p,link)
        link.revoking = crypto.randomUUID()
        link.disabled = true
        notice('Use Deliver stop and connect to the paired computer to finish revoking access.')
        break
      }
      if (link.mail) {
        link.disabled = true
        try {
          await rpc(link.mail.origin, '/mail/revoke', link.mail.token, {})
        } catch (e) {
          if (e.status !== 403) {
            notice('Blocked here. Relay cleanup pending.')
            break
          }
        }
      }
      p.links = p.links.filter((l) => l.id !== key)
      break
    }
    case 'delete':
      if (p.mode === 'local' && p.links.length) throw Error('Revoke paired devices before deleting this profile.')
      confirmAction(
        'Remove ' +
          p.name +
          (hosted(p) ? ' from the host for everyone?' : ' and its history from this device?') +
          ' This cannot be undone.',
      )
      if (hosted(p)) await call('delete')
      state.profiles = state.profiles.filter((x) => x.id !== p.id)
      state.active = state.profiles[0]?.id || null
      moved()
      break
    case 'choose-panel': {
      if (!ext || p?.id !== key || p.mode !== 'local' || p.role !== 'owner' || p.preferences?.extension)
        throw Error('Check the applicant before linking.')
      const choices = (await readProfiles({ forLink: true })).filter(row =>
        row.createdAt && !state.profiles.some(other => other.preferences?.extension?.id === row.id))
      return modal('Link ' + p.name + ' to the side panel', choices.length
        ? `<form class="stack" data-action="link-panel">
           <input type="hidden" name="applicant" value="${h(p.id)}">
           <label>Choose the matching applicant<select name="target" required>
             <option value="">Select a side panel profile</option>
             ${choices.map(row => `<option value="${h(JSON.stringify(row))}">${h(row.label)} · ${h(row.id.slice(-8))}</option>`).join('')}
           </select></label><p>This saves a link on this computer. No documents are copied and no applications are sent.</p>
           ${submit('Link profile')}</form>`
        : '<p>No unlinked profiles available. Create a profile in the side panel first.</p>')
    }
    case 'link-panel': {
      if (!ext || p?.id !== data.applicant) throw Error('Check the applicant before linking.')
      const target = JSON.parse(data.target)
      confirmAction('Link ' + p.name + ' to ' + target.label + ' in the side panel on this computer?')
      const extension = await linkProfile(state.profiles, p, target)
      p.preferences = { ...p.preferences, extension }
      notice('Linked. Choose a saved job in Applications to copy it.')
      break
    }
    case 'unlink-panel':
      if (!ext || p?.mode !== 'local' || p.role !== 'owner' || !key || p.preferences?.extension?.linkId !== key)
        throw Error('Check the current side panel link.')
      delete p.preferences.extension
      notice('Unlinked. Both profiles and their jobs are unchanged.')
      break
    case 'panel-job': {
      const [applicant, link, id] = JSON.parse(key)
      if (!ext || p?.id !== applicant || p.mode !== 'local' || p.role !== 'owner' ||
          !link || p.preferences?.extension?.linkId !== link || !Object.hasOwn(s.applications, id) ||
          firstSubmissions(s.submissions).has(id))
        throw Error('Check the applicant, linked profile and job status before copying.')
      const job = s.applications[id]
      const url = posting(job.url)
      const name = p.preferences.extension.label
      confirmAction('Copy ' + job.title + ' at ' + job.company + ' from ' + p.name + ' to ' + name +
        ' in the side panel?\n\n' + url + '\n\nIncludes the job description and notes. No profile details or files will be copied. Nothing will be submitted.')
      const saved = await transferJob(state.profiles, p, link, id, job)
      notice(saved.duplicate ? 'Job already saved. Kept the side panel copy unchanged.'
        : 'Saved for ' + name + '. Search for ' + job.company + ' in the side panel.')
      break
    }
    case 'import-copy': {
      const snapshot = await readProfile(data.id)
      return createProfile(data.label, 'local', snapshot)
    }
    case 'export':
      if (p.role !== 'owner') throw Error('Only owners can copy to the extension.')
      confirmAction(
        'Create a separate extension profile with contact details, bio, career history and notes, editable templates, jobs and PDFs? The copy remains even if sharing stops.',
      )
      notice('Created ' + (await writeProfile(p.name, s)).label + ' in the extension.')
      break
    default:
      throw Error('Unknown workspace action.')
  }
  dialog.close()
}

// Discarding a stale form is never an implicit side effect of a background pull.
// Web Locks covers multiple windows. Keep changes in memory only until IDB commits.
const lock = (fn) => navigator.locks.request('free-job-apps-' + scope, fn)
async function mutate(fn, background = false) {
  return lock(async () => {
    const old = state
    const fresh = await load(scope)
    if (old.auth?.account.id !== fresh.auth?.account.id || old.auth?.token !== fresh.auth?.token) {
      boardUI.clear()
      state = fresh
      dialog.close()
      stopDirect()
      render()
      throw Error('The account changed in another tab. Review the current profile.')
    }
    if (!background && old.active !== fresh.active) {
      state = fresh
      dialog.close()
      render()
      throw Error('The selected profile changed in another tab.')
    }
    try {
      state = fresh
      await fn()
      state.revision++
      await save(scope, state)
      channel.postMessage({ revision: state.revision, account: state.auth?.account.id })
      wakeDevice()
    } catch (e) {
      state = old
      throw e
    }
    if (background && (dirty || dialog.open)) {
      const profile = current()
      if (state.active !== old.active || state.auth?.locked || state.auth?.account.id !== old.auth?.account.id) {
        dialog.close()
        stopDirect()
        render()
      } else {
        stale = old.profiles.some((p) => {
          const next = profileById(state, p.id)
          return next?.log.length !== p.log.length || next?.links?.length !== p.links?.length ||
            next?.role !== p.role
        }) || stale
        state = old
        syncStatus()
      }
    } else render()
  })
}
async function hostPermission(raw) {
  if (!ext || !raw) return
  const url = endpoint(raw)
  if (!(await chrome.permissions.request({ origins: [url + '/*'] }))) throw Error('Host permission was declined.')
}
async function action(name, data = {}, origin) {
  if (name === 'quick-link') {
    if (data.intent !== 'preview') return sendLink(catalog,data,origin)
    name = 'board-preview'
  }
  if (busy) {
    notice('A sync or save is in progress. Please try again in a moment.')
    return
  }
  busy = true
  try {
    if (name === 'close') return dialog.close()
    if (name === 'share-manager' || name === 'copy-manager') {
      const field = $('#manager-link')
      if (!field || !field.value.startsWith(managerPrefix) || !managerCode(field.value)) return
      try {
        if (name === 'share-manager') {
          await navigator.share({ title: 'Free Job Apps manager invitation', url: field.value })
          return
        }
        await navigator.clipboard.writeText(field.value)
        $('#problem').textContent = 'Link copied.'
      } catch (e) {
        if (e.name === 'AbortError') return
        field.focus()
        field.select()
        $('#problem').textContent = 'Link selected. Copy it to share privately.'
      }
      return
    }
    if (pilot && initData && (name === 'telegram' || name === 'tg-claim') && !data.auto) {
      const token = managerCode(data.code.trim())
      if (token) {
        invitation = token
        return showManagerOffer()
      }
    }
    if (name === 'browser-offer') return browserOffer()
    if (name === 'issue-web-code') {
      if (!initData || !pilot || !telegramReady || !state.auth || state.auth.locked) return
      const offer = dialog.querySelector('[data-action="issue-web-code"]')
      if (!dialog.open || !offer) return
      const { code, expires } = await api(state, 'browser-code')
      if (!dialog.open || !offer.isConnected) return
      const remaining = Math.min(120000, expires * 1000 - Date.now())
      if (!/^[2-9A-HJKMNP-TV-Z]{4}(?:-[2-9A-HJKMNP-TV-Z]{4}){2}$/.test(code) || !(remaining > 0))
        throw Error('Reopen from Telegram and try again. Check your device clock.')
      secret('Your sign-in code', code, 'Enter this once at app.easyjobapps.com within ' + Math.ceil(remaining / 1000) + ' seconds. Never share it.')
      const field = $('#code')
      setTimeout(() => {
        if (field.isConnected) browserOffer()
      }, remaining)
      return
    }
    if (name === 'copy') {
      const code = $('#code')
      code.select()
      try {
        await navigator.clipboard.writeText(code.value)
        $('#problem').textContent = 'Copied.'
      } catch {
        $('#problem').textContent = 'Code selected. Copy it manually.'
      }
      return
    }
    const p = current()
    if (name === 'offer' || name === 'answer' || name === 'finish') {
      const result = await connection[name](dialog.querySelector('[name="signal"]').value.trim())
      if (result) $('#code').value = result
      else $('#direct-status').textContent = 'Connecting…'
      return
    }
    if (name === 'disconnect') {
      stopDirect()
      return dialog.close()
    }
    if (name === 'find-board') {
      const result = dialog.querySelector('[data-board-found]')
      if (!result) return
      const form = result.closest('form')
      const input = form.elements.namedItem('url')
      const raw = input.value
      if (!raw.trim()) {
        result.textContent = 'Paste a public job link first.'
        return
      }
      result.textContent = 'Finding board…'
      let board
      try {
        board = await findEmployerBoard(raw)
      } catch {
        if (raw === input.value) result.textContent = 'Board lookup is unavailable. You can still save the original link.'
        return
      }
      if (!result.isConnected || raw !== input.value) return
      if (!board) {
        result.textContent = 'Use a public Greenhouse, Lever, Ashby, Workday or Recruitee link without private codes.'
        return
      }
      if (form.dataset.action === 'board-save') input.value = board.url
      const link = document.createElement('a')
      link.href = link.textContent = board.url
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      result.replaceChildren('Employer board · ', link)
      return
    }
    if (name === 'download') {
      const doc = materialize(p.log).documents[data.key]
      const url = URL.createObjectURL(
        new Blob([Uint8Array.from(atob(doc.data), (c) => c.charCodeAt(0))], { type: 'application/pdf' }),
      )
      const a = document.createElement('a')
      a.href = url
      a.download = doc.name
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 30000)
      return
    }
    if (dirty && !dialog.open && !origin && name !== 'more') {
      if (name === 'board-greenhouse' && app.querySelector('form[data-action="team-answers"]'))
        return notice('Save your answers before starting a separate application.')
      confirmAction('Discard the unsaved form changes?')
      render()
    }
    if (name === 'retry-boards') {
      const ctx = catalog
      if (live(ctx)) {
        ctx.error = false
        ctx.at = 0
        render()
      }
      return
    }
    if (p && ['page','open-job','filter-jobs','more-jobs'].includes(name)) {
      if (name === 'more-jobs') {
        jobLimit += 15
        return render()
      }
      const next = name === 'page' ? data.key : 'Applications'
      if (!titles(p).includes(next)) throw Error('This page isn’t available for this applicant.')
      if (name === 'open-job') {
        if (!Object.hasOwn(materialize(p.log).applications,data.key)) {
          schedule()
          return notice('This job is syncing. It will appear in Applications.')
        }
        focusJob = {profile:p.id,id:data.key}
      }
      jobFilter = name === 'filter-jobs' && ['open','sent'].includes(data.key) ? data.key : 'all'
      jobLimit = 15
      historyLimit = 30
      const enteringBoards = next === 'Job boards' && tab !== next
      tab = next
      render()
      if (enteringBoards && catalog && boardUI.catalog(p)) {
        const ctx = catalog
        setTimeout(() => updateCatalog(ctx,true),0)
      }
      if (name !== 'open-job') window.scrollTo(0,0)
      return
    }
    if (name === 'career-profile') {
      dialog.close()
      tab = 'Profile'
      render()
      return app.querySelector('.career')?.scrollIntoView({block:'start'})
    }
    if (name === 'career') return careerEditor(p, data.key)
    if (['new', 'join', 'account', 'job', 'field', 'pair', 'invite', 'direct'].includes(name))
      return modalAction(name, data.key, p, p && materialize(p.log))
    if (['team-compose','team-reply','team-choose','team-events','team-edit-saved'].includes(name))
      return teamUI.show(name, data.key, {
        team: teamFor(p), uid: state.auth.account.id, snapshot: materialize(p.log), modal,
      })
    if (name === 'members') return members(p)
    if (name === 'import') {
      const options = await readProfiles()
      return modal(
        'Copy an extension profile',
        options.length
          ? `<form class="stack" data-action="import-copy"><p>Only approved applicant fields, editable templates, jobs and documents are copied to this device. Provider credentials stay separate.</p><label>Source<select name="id">${options.map((x) => `<option value="${h(x.id)}">${h(x.label)}</option>`).join('')}</select></label>${field('Name for new copy', 'label', options[0].label, 'required maxlength="100"')}${submit('Copy profile')}</form>`
          : '<p>No extension profiles yet.</p>',
      )
    }
    if (name === 'signin') await hostPermission(data.host)
    if (deviceApply && name.startsWith('device-') && await deviceApply.before(state,name,data)) return
    if (name === 'make-pair') await hostPermission(data.origin)
    if (name === 'claim' && data.code.trim().startsWith('FJA1.'))
      await hostPermission(readTicket(data.code.trim()).links[0].mail?.origin)
    // Only apply fields that were actually edited, even if a peer synced mid-form.
    if (name === 'details' || name === 'save-job') {
      for (const input of origin.querySelectorAll('input,textarea')) {
        if (input.name === 'id' || (name === 'save-job' && !data.id)) continue
        if (input.value === input.defaultValue) delete data[input.name]
      }
    }
    if (name === 'team-edit-answer') {
      data.answer = data.answer.trim()
      if (!data.answer) throw Error('Enter your answer first.')
    }
    if (name === 'team-answer' || name === 'team-answers') {
      const answers = name === 'team-answers' ? data.answers : [data]
      if (!answers.length) throw Error('Enter at least one answer.')
      const team = teamFor(p)
      for (const answer of answers) {
        if (!answer.answer?.trim()) throw Error('Enter your answer first.')
        const question = team?.questions.find(q => q.id === answer.id)
        if (!origin?.isConnected || !question || question.answer != null || question.assignee !== state.auth.account.id ||
            team.jobs[question.job]?.status === 'skipped') throw Error('A question has changed. Sync to see current questions.')
      }
    }
    await mutate(() => run(name, data, origin))
    if (name !== 'sync' && !name.startsWith('work-draft')) schedule()
  } catch (e) {
    if (name === 'web-resume' && e.status === 401) {
      browserOpened = false
      render()
      return notice('Please sign in with Telegram again.')
    }
    if (name === 'web-signin' && $('#web-error')) {
      $('#web-error').textContent = e.message || 'Sign-in failed. Please try again.'
      $('#browser-code').focus()
      return
    }
    if (name === 'accept-manager' && !telegramReady) {
      invitation = ''
      modal('Invitation unavailable', '<p>This link may have expired, been used or been cancelled. Ask the profile owner for a new link. To return to your workspace, close this window and open the app from the bot.</p>')
    } else if ((name === 'telegram' || name === 'tg-register') && launchUsed) showAccount()
    problem(e)
  } finally {
    busy = false
  }
}
let scheduled
function schedule() {
  clearTimeout(scheduled)
  scheduled = setTimeout(background, 1100)
}
// Never hold the editor's write lock over an unattended network request.
// Only commit the new cursor if the outbox has not changed in the meantime.
// Operations have stable ids, so the next poll may safely retry after a race.
async function background() {
  if (
    !telegramReady ||
    state.auth?.locked ||
    busy ||
    !navigator.onLine ||
    (!state.auth && !state.profiles.some((p) => p.links.some((l) => l.mail)))
  )
    return
  try {
    await navigator.locks.request('fja-poll-' + scope, { ifAvailable: true }, async (lease) => {
      if (!lease) return
      const next = await load(scope)
      if (!next || next.auth?.locked || next.auth?.token !== state.auth?.token) return
      const issues = await syncAll(next)
      await lock(async () => {
        if ((await load(scope)).revision !== next.revision) {
          schedule()
          return
        }
        const changed =
          state.active !== next.active ||
          state.auth?.account.telegram !== next.auth?.account.telegram ||
          state.auth?.deliveryEnabled !== next.auth?.deliveryEnabled ||
          state.auth?.teamEnabled !== next.auth?.teamEnabled ||
          state.auth?.postingsEnabled !== next.auth?.postingsEnabled ||
          state.auth?.boardsEnabled !== next.auth?.boardsEnabled ||
          state.profiles.length !== next.profiles.length ||
          state.profiles.some((p) => {
            const n = profileById(next, p.id)
            return (
              !n ||
              p.log.length !== n.log.length ||
              p.pending?.length !== n.pending?.length ||
              p.role !== n.role ||
              p.canSubmit !== n.canSubmit ||
              p.teamVersion !== n.teamVersion ||
              JSON.stringify(p.telegram) !== JSON.stringify(n.telegram) ||
              p.links.length !== n.links.length
            )
          })
        const reset =
          state.auth?.token !== next.auth?.token ||
          next.auth?.locked ||
          state.active !== next.active ||
          current()?.role !== profileById(next)?.role ||
          current()?.canSubmit !== profileById(next)?.canSubmit
        next.revision++
        await save(scope, next)
        issue = issues.join(' ')
        if (changed || reset) channel.postMessage({ revision: next.revision, account: next.auth?.account.id })
        if (reset) {
          boardUI.clear()
          stopDirect()
          dialog.close()
          state = next
          render()
        } else if (!busy && !dirty && !dialog.open) {
          state = next
          if (changed) render()
        } else if (changed) stale = true
        syncStatus()
      })
    })
  } catch (e) {
    issue = e.message
    syncStatus()
  }
}
function resetView() {
  if (!busy && !dirty && !dialog.open && stale)
    load(scope).then((s) => {
      state = s
      render()
    })
}
dialog.addEventListener('close', () => {
  if (dialog.open) return
  if (draftUrl) {
    URL.revokeObjectURL(draftUrl)
    draftUrl = null
  }
  dialog.replaceChildren()
  resetView()
})
function batchAnswers(form) {
  const answers = []
  for (const row of form.querySelectorAll('[data-question]')) {
    const answer = row.querySelector('textarea, select, input[type=radio]:checked')?.value.trim()
    if (answer) answers.push({ id: row.dataset.question, answer, remember: !!row.querySelector('input[type=checkbox]:checked') })
  }
  return answers
}
app.addEventListener('change', e => {
  if (!e.target.matches('[data-choose-role]') || !e.target.value) return
  const job = e.target.closest('.answer-job')
  const selected = e.target.selectedOptions[0].dataset
  const inputs = ['employer','title'].map(key => [job.querySelector('[data-role-field="'+key+'"] textarea'),selected[key]])
  e.target.value = ''
  if (inputs.some(([input,value]) => !input || !value)) return
  if (inputs.some(([input,value]) => input.value.trim() && input.value.trim() !== value)
       && !window.confirm('Replace the employer and title you entered for this application?')) return
  for (const [input,value] of inputs) {
    input.value = value
    input.dispatchEvent(new Event('input', {bubbles:true}))
  }
})
app.addEventListener('input', e => {
  const form = e.target.closest('form[data-action="team-answers"]')
  if (!form) return
  const row = e.target.closest('[data-question]')
  const clear = row?.querySelector('[data-clear-answer]')
  if (clear) clear.hidden = !row.querySelector('input[type=radio]:checked')
  const count = batchAnswers(form).length
  form.querySelector('.save-answers button').disabled = count < 1
  form.querySelector('.save-answers span').textContent = count ? count + ' ready to save' : 'Choose or enter an answer'
})
document.addEventListener('click', (e) => {
  const suggestion = e.target.closest('button[data-suggestion], button[data-clear-answer]')
  if (suggestion) {
    const row = suggestion.closest('[data-question]')
    const value = suggestion.dataset.suggestion ?? ''
    let target = row.querySelector('textarea, select')
    if (target) target.value = value
    else {
      for (const radio of row.querySelectorAll('input[type=radio]')) {
        radio.checked = radio.value === value
        if (radio.checked || !value) target = radio
      }
    }
    target?.dispatchEvent(new Event('input', {bubbles:true}))
    return
  }
  const menu = app.querySelector('.switcher[open]')
  if (menu && (!menu.contains(e.target) || e.target.closest('button'))) menu.open = false
  const target = e.target.closest('button[data-action]')
  if (!target) return
  e.preventDefault()
  action(target.dataset.action, { key: target.dataset.key })
})
document.addEventListener('keydown', e => {
  const menu = app.querySelector('.switcher[open]')
  if (e.key === 'Escape' && menu) {
    menu.open = false
    menu.querySelector('summary').focus()
  }
})
document.addEventListener('submit', (e) => {
  e.preventDefault()
  const batch = e.target.dataset.action === 'team-answers'
  const answering = batch || e.target.dataset.action === 'team-answer'
  const values = batch ? { answers: batchAnswers(e.target) } : Object.fromEntries(new FormData(e.target, e.submitter))
  if (e.target.dataset.action === 'web-signin') {
    if (busy) return notice('Sign-in is in progress.')
    $('#web-error').textContent = ''
    e.target.elements.browserCode.value = ''
  }
  if (e.target.dataset.action === 'tg-ai-connect') e.target.elements.providerKey.value = ''
  const trigger = e.submitter
  const text = trigger?.textContent
  if (trigger && !busy) {
    trigger.disabled = true
    trigger.setAttribute('aria-busy','true')
    if (answering) trigger.textContent = 'Saving…'
    if (batch) for (const fields of e.target.querySelectorAll('fieldset')) fields.disabled = true
  }
  action(e.target.dataset.action, values, e.target).finally(() => {
    if (trigger?.isConnected && trigger.getAttribute('aria-busy')) {
      trigger.removeAttribute('aria-busy')
      trigger.disabled = false
      if (answering) trigger.textContent = text
      if (batch) for (const fields of e.target.querySelectorAll('fieldset')) fields.disabled = false
    }
  })
})
dialog.addEventListener('input', (e) => {
  if (e.target.matches('form[data-action="import-copy"] select[name="id"]')) {
    const label = e.target.form.elements.label
    if (label.value === label.defaultValue) {
      label.defaultValue = label.value = e.target.selectedOptions[0].textContent
    }
  }
  if (e.target.name === 'url') {
    const result = e.target.form?.querySelector('[data-board-found]')
    if (result) result.textContent = ''
  }
  if (e.target.matches('form[data-action="telegram"] [name="code"]'))
    dialog.querySelector('[data-invite-name]').hidden = !e.target.value.trim().startsWith('invite_')
})
dialog.addEventListener('change', (e) => {
  if (e.target.matches('[data-action="team-ask"] [name="kind"]'))
    teamUI.updateRecipient(e.target, teamFor(current()), state.auth.account.id)
})
app.addEventListener('input', (e) => {
  if (e.target.closest('[data-action="quick-link"]') && catalog) {
    catalog.value = e.target.value
    return
  }
  if (!e.target.closest('[data-action="web-signin"]')) dirty = true
})
app.addEventListener('change', (e) => {
  if (!e.target.closest('[data-action="web-signin"],[data-action="quick-link"]')) dirty = true
})
channel.onmessage = async (e) => {
  if (!telegramReady || !state) return
  if (e.data.account !== state.auth?.account.id) {
    stopDirect()
    dialog.close()
    state = await load(scope)
    render()
  } else {
    stale = true
    syncStatus()
    resetView()
  }
}
window.addEventListener('online', () => {
  schedule()
  wakeDevice()
  if (catalog && (['Home','Applications','Questions'].includes(tab) || (tab === 'Job boards' && !boardUI.catalog(current()))))
    updateCatalog(catalog,true)
})
if (telegramSession)
  window.addEventListener('beforeunload', (event) => {
    if (dirty || state?.profiles.some((p) => p.pending?.length)) {
      event.preventDefault()
      event.returnValue = true
    }
  })
window.addEventListener('pagehide', stopDirect)
// A normal HTTPS link may also target an already-open app. It must never
// switch the active account or overwrite work in a sleeping tab.
async function openBrowser(browserLink) {
  if (!webLogin || window.top !== window) return render()
  if (document.prerendering)
    await new Promise((resolve) => document.addEventListener('prerenderingchange', resolve, { once: true }))
  if (state.auth || busy) {
    notice('This workspace already has a session. Open your link in a new browser tab.')
    return
  }
  const resume = browserLink === null
  let message = 'This link is invalid, expired or already used. Send /web to the bot for a new one.'
  if (resume || browserLink) {
    busy = true
    app.innerHTML = '<main role="status">Signing you in…</main>'
    try {
      await mutate(() => resume ? run('web-resume', {}) : run('web-link', { browserLink }))
      schedule()
      return
    } catch (error) {
      telegramReady = false
      if (resume && error.status === 401) return render()
      if (resume) message = 'We couldn’t restore this browser’s sign-in. Reload to try again.'
      else if (error.status === 429) message = 'Too many tries. Wait a minute, then send /web for a new link.'
      else if (!error.status || error.status >= 500)
        message = 'We couldn’t reach your workspace. Check your connection, then send /web for a fresh link.'
    } finally {
      busy = false
    }
  }
  render()
  const alert = $('#link-error')
  alert.textContent = message
  alert.hidden = false
}
async function start() {
  if (ext && !telegramSession) {
    const { controls } = await import('./device-panel.js')
    deviceApply = controls({ h, field, submit, button, modal, notice })
  }
  await lock(async () => {
    state = await load(scope)
    if (!state || telegramSession) {
      state = blank()
      await save(scope, state)
    }
  })
  // An invitation never joins on opening or preview. Only Accept can redeem it.
  if (webLogin) window.addEventListener('hashchange', () => {
    const link = takeBrowserLink()
    if (link !== null) openBrowser(link)
  })
  if (webLogin && (initialLink !== null || resumeOnOpen)) {
    const link = initialLink
    initialLink = null
    await openBrowser(link)
  } else if (initData && pilot && !invitation) {
    await action('telegram', { auto: true, code: '' })
    if (!telegramReady) render()
    else if (webEntry && !dialog.open) browserOffer()
  } else {
    render()
    if (initData) showAccount()
  }
  if (!ext && !initData && 'serviceWorker' in navigator)
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch(() => notice(webLogin ? 'App installation is unavailable in this browser.' : 'Offline loading unavailable in this browser.'))
  setInterval(background, 30000)
  setInterval(() => {
    if (['Home','Applications','Questions'].includes(tab) && !document.hidden && navigator.onLine && catalog) updateCatalog(catalog)
  }, 45000)
  wakeDevice()
  schedule()
}
start().catch((e) => {
  app.textContent = 'Could not open local storage. ' + e.message
})
