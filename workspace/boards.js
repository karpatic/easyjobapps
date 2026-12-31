// This tab is a temporary view of one hosted profile. Only an explicit import
// goes through addJob and into the application's shared history.
export function publicLink(raw) {
  if (typeof raw !== 'string') return ''
  const value = raw.trim()
  if (!/^https:\/\/[a-z0-9.-]+(?:[/?#]|$)/i.test(value) ||
      /[\\\s\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value)) return ''
  try {
    const url = new URL(value)
    if (!/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(url.hostname) ||
        /\.(?:localhost|local|internal|lan|home|arpa)$/i.test(url.hostname) ||
        /\/(?:log[-_]?in|sign[-_]?in|auth|oauth2?|sso|reset[-_]?password)(?:\/|$)/i.test(decodeURIComponent(url.pathname))) return ''
    url.hash = ''
    for (const key of [...url.searchParams.keys()]) {
      if (/^(?:utm_.*|gclid|fbclid|gh_src|source|ref|referrer|trackingId)$/i.test(key)) url.searchParams.delete(key)
      if (/(?:token|secret|password|session|signature|auth|api[_-]?key)|^(?:code|key|pwd|pass|otp|email|user|login|sso|sig)$/i.test(key)) return ''
    }
    return url.href.length <= 2048 ? url.href : ''
  } catch {
    return ''
  }
}

// Public rules only describe known board paths. They cannot supply a URL,
// executable pattern, request, form action or destination for applicant data.
const boardDomains = new Map([
  ['greenhouse', ['job-boards.greenhouse.io', 'job-boards.eu.greenhouse.io', 'boards.greenhouse.io', 'boards.eu.greenhouse.io']],
  ['lever', ['jobs.lever.co', 'jobs.eu.lever.co']],
  ['ashby', ['jobs.ashbyhq.com']],
  ['recruitee', [':tenant.recruitee.com']],
  ['workday', [':tenant.wd:region.myworkdayjobs.com']],
])
const boardSegments = new Map([
  [':board', /^[A-Za-z0-9][\w-]{0,79}$/],
  [':number', /^[1-9]\d{0,12}$/],
  [':uuid', /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i],
  [':offer', /^[A-Za-z0-9][\w-]{0,199}$/],
  [':locale', /^[a-z]{2}-(?:[A-Z][a-z]{3}-)?[A-Z]{2}$/],
  [':place', /^[\p{L}\p{N}_ .,'()+&~-]{1,400}$/u],
  [':posting', /^(?=.{1,400}$)[\p{L}\p{N}_ .,'()+&~-]+_[\w-]+$/u],
])
const literalSegments = new Set(['job', 'jobs', 'o', 'apply', 'application'])
const parts = (path) => path === '/' ? [] : path.slice(1).split('/')

function handlerHost(host) {
  const match = host.match(/^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.(?:wd\d{1,3}\.myworkdayjobs|recruitee)\.com$/)
  if (!match) return host
  if (host.endsWith('.myworkdayjobs.com')) return ':tenant.wd:region.myworkdayjobs.com'
  return ['api', 'app', 'auth', 'docs', 'support', 'www'].includes(match[1]) ? '' : ':tenant.recruitee.com'
}

function validHandlers(registry) {
  if (registry?.version !== 1 || Object.keys(registry).length !== 2 || !Array.isArray(registry.handlers) ||
      !registry.handlers.length || registry.handlers.length > boardDomains.size) return false
  const seen = new Set()
  return registry.handlers.every((rule) => {
    const allowed = boardDomains.get(rule?.provider)
    if (!allowed || seen.has(rule.provider) || Object.keys(rule).length !== 3 ||
        !Array.isArray(rule.hosts) || !rule.hosts.length || rule.hosts.length > allowed.length ||
        !rule.hosts.every((host) => allowed.includes(host)) ||
        !Array.isArray(rule.paths) || !rule.paths.length || rule.paths.length > 32) return false
    seen.add(rule.provider)
    return rule.paths.every((path) => {
      if (typeof path !== 'string' || !path.startsWith('/') || path.length > 128) return false
      const tokens = parts(path)
      const index = rule.provider === 'recruitee' ? -1 : tokens[0] === ':locale' && rule.provider === 'workday' ? 1 : 0
      return tokens.indexOf(':board') === index && tokens.lastIndexOf(':board') === index &&
        tokens.every((part) => boardSegments.has(part) || literalSegments.has(part))
    })
  })
}

export function employerBoard(raw, registry) {
  const clean = publicLink(raw)
  if (!clean || !validHandlers(registry)) return
  const { hostname, origin, pathname } = new URL(clean)
  const host = handlerHost(hostname)
  const rule = registry.handlers.find(({ hosts }) => hosts.includes(host))
  if (!rule) return
  const segments = parts(pathname.replace(/\/$/, '') || '/').map((part) => decodeURIComponent(part))
  for (const path of rule.paths) {
    const tokens = parts(path)
    if (tokens.length !== segments.length || !tokens.every((token, i) =>
      boardSegments.has(token) ? boardSegments.get(token).test(segments[i]) : token === segments[i])) continue
    const board = segments[tokens.indexOf(':board')] || ''
    const url = origin + '/' + board
    if (publicLink(url)) return { provider: rule.provider, url }
  }
}

let cachedHandlers
export async function findEmployerBoard(raw) {
  if (!cachedHandlers) {
    const response = await fetch(new URL('./board-handlers.json', import.meta.url), {
      credentials: 'omit', referrerPolicy: 'no-referrer', mode: 'same-origin', redirect: 'error',
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok || response.redirected || Number(response.headers.get('content-length')) > 16384) throw Error()
    const text = await response.text()
    if (text.length > 16384) throw Error()
    const registry = JSON.parse(text)
    if (!validHandlers(registry)) throw Error()
    cachedHandlers = registry
  }
  return employerBoard(raw, cachedHandlers)
}

function requireLink(value) {
  const link = publicLink(value)
  if (!link) throw Error('Use a public HTTPS link without sign-in details or private codes.')
  return link
}

// Keep board URLs and posting URLs separate. A LinkedIn search can refer to
// a single vacancy, but its query also includes the sender's search history.
export function postingLink(raw) {
  const clean = publicLink(raw)
  if (!clean) return ''
  const { hostname, pathname, searchParams } = new URL(clean)
  const path = pathname.replace(/\/$/, '')
  if (/^(?:www\.)?linkedin\.com$/.test(hostname)) {
    const ids = searchParams.getAll('currentJobId')
    const view = path.match(/^\/jobs\/view\/(?:[a-z0-9][\w-]{0,299}-)?([1-9]\d{0,12})$/i)
    const list = /^\/jobs(?:\/search(?:-results)?|\/view|\/collections\/[\w-]{1,80})?$/.test(path)
    const id = view?.[1] || (list && ids[0])
    if (!id || !/^[1-9]\d{0,12}$/.test(id) || ids.length > 1 || (ids.length && ids[0] !== id)) return ''
    return 'https://www.linkedin.com/jobs/view/' + id
  }
  if (/^[a-z0-9-]+\.wd\d{1,3}\.myworkdayjobs\.com$/.test(hostname)) {
    const job = path.match(/^\/(?:[a-z]{2}-(?:[A-Z][a-z]{3}-)?[A-Z]{2}\/)?([\w-]+\/job\/(?:[^/]+\/)?[^/]+_[^/]+?)(?:\/apply)?$/)
    if (job) return 'https://' + hostname + '/' + job[1]
  }
  if (/^(?:jobs(?:\.eu)?\.lever\.co|jobs\.ashbyhq\.com)$/.test(hostname) &&
      /^\/[\w-]+\/[a-f0-9-]{36}(?:\/(?:apply|application))?$/i.test(path))
    return 'https://' + hostname + path.replace(/\/(?:apply|application)$/, '')
  if (/^[a-z0-9-]+\.recruitee\.com$/.test(hostname) && /^\/o\/[\w-]+$/.test(path))
    return 'https://' + hostname + path
  return clean
}

function postingIdentity(raw) {
  const url = postingLink(raw)
  const match = url.match(/^(https:\/\/[^/]+\.myworkdayjobs\.com\/[\w-]+)\/job\/.*_([^/_]+)$/i)
  if (match && /\d/.test(match[2])) return (match[1] + '/job/' + match[2]).toLowerCase()
  const greenhouse = url.match(/^https:\/\/(?:job-)?boards\.(?:eu\.)?greenhouse\.io\/([\w-]+)\/jobs\/(\d+)\/?(?:\?|$)/)
  return greenhouse ? 'greenhouse/' + greenhouse[1].toLowerCase() + '/' + greenhouse[2] : url
}

export function savedPosting(applications, raw) {
  const target = postingIdentity(raw)
  return target && Object.keys(applications).find((id) => postingIdentity(applications[id].url) === target)
}

// Mirror the host's routing default. A pre-existing assignment wins. Never
// choose arbitrarily between managers or turn a manager request into self-mail.
const helpPrompt = 'Can you prepare this application and let me know what you need from me?'
export function preparationRequest(team, job, uid) {
  const route = team?.jobs[job]
  if (!team || !team.members.some((m) => m.id === uid && m.role === 'owner') ||
      ['waiting', 'skipped'].includes(route?.status) ||
      team.questions.some((q) => q.job === job && (q.answer == null || q.prompt === helpPrompt))) return
  const managers = team.members.filter((m) => m.role === 'manager')
  const person = route ? managers.find((m) => m.id === route.manager) : managers.length === 1 && managers[0]
  if (!person) return
  return { job, kind: 'review', prompt: helpPrompt, recipient: person.id, expectedManager: person.id }
}

const listings = (jobs) => jobs.map(({ title, company, location, url }) => ({ title, company, location, url: publicLink(url) }))
  .filter((job) => job.url)
const checkedAt = (seconds) => new Date(seconds * 1000).toLocaleString(undefined, {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
})
const clock = (time) => new Date('2000-01-01T' + time + ':00Z').toLocaleTimeString(undefined, {
  hour: 'numeric', minute: '2-digit', timeZone: 'UTC',
})
const minutes = (time) => typeof time === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time) ?
  60 * Number(time.slice(0, 2)) + Number(time.slice(3)) : NaN
const sameSchedule = (first, second) => !first || !second ? !first && !second :
  first.zone === second.zone && first.scan === second.scan && first.apply === second.apply &&
  (first.secondScan ?? '') === (second.secondScan ?? '')

function scanSettings({ scan, zone }) {
  if (!Number.isFinite(minutes(scan))) throw Error('Choose a daily scan time.')
  try {
    if (!zone) throw Error()
    new Intl.DateTimeFormat(undefined, { timeZone: zone })
  } catch {
    throw Error('Choose a time zone for the scan.')
  }
  return { zone, scan }
}

function dailySchedule(data, canArm) {
  const { zone, scan } = scanSettings(data)
  const secondScan = data.secondScan ?? ''
  if (secondScan !== '') {
    const gap = minutes(secondScan) - minutes(scan)
    if (!Number.isFinite(gap) || gap < 120 || gap > 1320)
      throw Error('Choose a second scan 2 to 22 hours after the first on the same day. Leave at least 2 hours before tomorrow’s first scan.')
  }
  const apply = data.slot === 'on' ? data.apply : ''
  if (data.slot === 'on') {
    if (!canArm) throw Error('This board only supports scheduled scans.')
    if (!Number.isFinite(minutes(apply)) || minutes(apply) < minutes(secondScan || scan) + 5)
      throw Error('Choose an Auto-apply time at least 5 minutes after the last scan on the same day.')
  }
  return { zone, scan, ...(secondScan && { secondScan }), apply }
}

function workdayBoard(url) {
  const parts = publicLink(url).match(/^(https:\/\/[a-z0-9-]+\.wd\d{1,3}\.myworkdayjobs\.com)\/(?:[a-z]{2}-(?:[A-Z][a-z]{3}-)?[A-Z]{2}\/)?([\w-]+)\/?(?:\?.*)?$/)
  return parts && parts[1] + '/' + parts[2]
}

const workdayStatus = new Map([
  ['idle', ''], ['ready', 'Waiting for an eligible match.'], ['running', 'An application is in progress.'],
  ['verification', 'Workday needs verification. Check the employer site.'],
  ['login', 'Check your Workday account and the private login under Manage.'],
  ['question', 'Check Questions to answer a Workday question. Only you can make personal attestations.'],
  ['form', 'The form needs your help. Check Workday for saved fields.'],
  ['existing', 'Check Workday for an existing application before trying again.'],
  ['changed', 'Check your schedule, daily limit and approved details before setting up a new rule.'],
  ['sent', 'Workday confirmed submission.'],
  ['unknown', 'Submission unconfirmed. Check Workday and your email before applying again.'],
  ['unavailable', 'Workday Auto-apply is unavailable.'], ['expired', 'Approval expired.'],
])
const exactValue = (value, max = 200) => typeof value === 'string' && value.trim().length > 0 &&
  value.trim().length <= max && !/[\x00-\x1f\x7f-\x9f]/.test(value)
const exactJob = ({ title, location }, max = 200) =>
  exactValue(title, max) && exactValue(location, max) && !/[*?]/.test(title + location)
const ongoingUntil = 253402300799

function applicationScope(data, query, max) {
  if (data.scope === 'schedule' && query?.trim())
    return { continuous: true, matchSchedule: true }
  if (data.scope !== 'exact' || !exactJob(data, max))
    throw Error(`Choose a saved search or enter an exact title and location without wildcards, up to ${max} characters each.`)
  return { continuous: true, matchSchedule: false, title: data.title.trim(), location: data.location.trim() }
}

function draftSchedule(data) {
  const query = (data.query || '').trim()
  const location = (data.location || '').trim()
  if (!query || query.length > 100) throw Error('Enter job keywords in 100 characters or fewer.')
  if (location.length > 160 || (location && location.split(',').some((item) => !item.trim())))
    throw Error('Separate locations with commas and use 160 characters or fewer.')
  const { zone, scan } = scanSettings(data)
  const { draft } = data
  if (!Number.isFinite(minutes(draft)) || minutes(draft) < minutes(scan) + 5)
    throw Error('Choose a time at least 5 minutes after the scan on the same day.')
  return { query, location, zone, scan, draft }
}

export function boardView({ h, button, submit, field, modal, notice }) {
  let view
  const btn = (action, label, key, type) => button('board-' + action, label, key, type)
  const keyField = (key) => `<input type="hidden" name="key" value="${h(key)}">`
  const link = (url, label) => `<a class="board-link" target="_blank" rel="noopener noreferrer" href="${h(url)}">${h(label)} ↗</a>`
  const urlAttrs = 'type="url" inputmode="url" placeholder="https://…" required maxlength="2048" autocomplete="off" spellcheck="false" autocapitalize="none"'
  const matches = (p) => view && p?.id === view.id && p.role === view.role
  const dialog = () => globalThis.document?.querySelector('#dialog')
  dialog()?.addEventListener('change', ({ target }) => {
    if (target.name === 'scope' && target.matches('[data-action="board-plan"] select, [data-action="board-workday-enable"] select')) {
      const section = target.form.querySelector('[data-exact]')
      section.hidden = target.value !== 'exact'
      for (const input of section.querySelectorAll('select, input')) input.disabled = section.hidden
    }
    if (target.matches('[data-action="board-workday-enable"] [name]:not([name="approve"])')) {
      const fields = target.form.elements
      fields.namedItem('approve').checked = false
      const job = target.name === 'reference' && view?.workdaySetup?.references[target.value]
      if (job) {
        fields.namedItem('title').value = job.title
        fields.namedItem('location').value = job.location
      }
      return
    }
    if (!target.matches('.board-schedule [name="slot"]')) return
    const section = target.form.querySelector('.board-slot-time')
    section.hidden = !target.checked
    section.querySelector('input').disabled = !target.checked
  })
  dialog()?.addEventListener('close', () => {
    if (!view || dialog().open) return
    delete view.preview
    delete view.manage
    delete view.setup
    delete view.plan
    delete view.editSchedule
    delete view.editPrep
    delete view.workdaySetup
  })
  function clear() {
    view = undefined
    if (dialog()?.querySelector('.board-modal')) dialog().close()
  }
  function prefill(url) {
    if (!view?.boards || view.role === 'viewer') return false
    view.url = postingLink(url)
    return !!view.url
  }

  function coverageNote(info) {
    if (!info || !['board', 'query'].includes(info.scope)) return ''
    const details = [info.scope === 'board' ? 'Public board' : 'Filtered search']
    if (Number.isSafeInteger(info.pages) && info.pages > 0)
      details.push(info.pages === 1 ? '1 page read' : info.pages + ' pages read')
    if (info.reused === true) details.push('Reused recent results')
    if (Number.isSafeInteger(info.started) && info.started > 0) details.push('Scanned ' + checkedAt(info.started))
    if (Number.isSafeInteger(info.refreshAfter) && info.refreshAfter > Date.now() / 1000)
      details.push('Next fresh scan available ' + checkedAt(info.refreshAfter))
    return `<p>${h(details.join(' · '))}</p>
      ${info.complete === false ? '<p>Partial scan. More jobs may be available on the employer’s site.</p>' : ''}
      ${info.truncated === true ? '<p>Showing up to 30 matches. Narrow your search to see other jobs.</p>' : ''}`
  }

  function results({ jobs, query, checked, failed, coverage }, scheduled = false) {
    const status = failed ? 'Couldn’t check this board.' : jobs.length ?
      jobs.length + (jobs.length === 1 ? ' job found' : ' jobs found') :
      coverage?.complete === false ? 'No matches in the results available.' : 'No jobs found. Try a different search.'
    return `<div class="board-results">${scheduled ? '' : `<strong role="status">${status}</strong>
      <p>${query ? 'Filter · ' + h(query) : 'All jobs'} · ${h(checkedAt(checked))}</p>`}
      ${coverageNote(coverage)}
      ${failed ? `<p>${jobs.length ? 'These matches are from a previous check.' : 'Open the board to browse jobs or try again later.'}</p>` : ''}
      ${jobs.map((job) => `<article class="row between">
        <div><h3>${link(job.url, job.title || 'View posting')}</h3>
        <p>${h([job.company, job.location].filter(Boolean).join(' · '))}</p></div>
        ${btn(scheduled ? 'match' : 'import', 'Add to Applications', job.url)}
      </article>`).join('')}</div>`
  }

  const scheduled = (board) => board.watch || board.prep
  const scheduleLimit = 10
  const watchLimit = () => view.boards.filter(scheduled).length >= scheduleLimit
  const searchMode = () => view.mode === 'auto' && view.autoSearches === true
  const autoPrep = row => view.canSubmit && (row.workday || row.greenhouse || workdayBoard(row.url) ||
    /^https:\/\/(?:job-)?boards\.greenhouse\.io\//.test(row.url))
  const armed = (row) => view.rules.find(rule => rule.id === row.id && rule.state === 'armed')
  const canPreapprove = (row) => !searchMode() && view.role === 'owner' && view.mode === 'auto' && row?.watch &&
    row.canArm === true && (!row.watch.schedule || row.watch.schedule.apply) && !view.rules.some(rule => ['armed', 'pending'].includes(rule.state))

  function scopeFields(query, max, references = []) {
    const search = !!query?.trim()
    const attrs = `required maxlength="${max}" autocomplete="off"${search ? ' disabled' : ''}`
    return `${search ? `<label>Apply to<select name="scope" required>
        <option value="schedule">Eligible matches from this search</option>
        <option value="exact">Only an exact title and location</option>
      </select></label>` : `<input type="hidden" name="scope" value="exact">
      <p>This schedule has no keywords. Enter an exact title and location, or add a filter to the schedule first.</p>`}
      <div data-exact ${search ? 'hidden' : ''}>
        ${references.length ? `<label>Copy from a board match (optional)<select name="reference" ${search ? 'disabled' : ''}><option value="">Enter details yourself</option>
          ${references.map((job, i) => `<option value="${i}">${h(job.title)} · ${h(job.location)}</option>`).join('')}</select></label>` : ''}
        ${field('Exact job title', 'title', '', attrs)}
        ${field('Exact location', 'location', '', attrs)}
      </div>`
  }

  function timeZoneSelect(schedule) {
    const zone = schedule?.zone || Intl.DateTimeFormat().resolvedOptions().timeZone || ''
    const zones = new Set([zone, 'UTC', ...(Intl.supportedValuesOf?.('timeZone') || [])])
    return `<label>Time zone<select name="zone" required>
        ${[...zones].map((item) => `<option value="${h(item)}">${h(item?.replaceAll('_', ' ') || 'Choose a time zone')}</option>`).join('')}
      </select></label>`
  }

  function editPreparation(row, query) {
    view.editPrep = row.id
    const prep = row.prep
    const auto = view.mode === 'auto' && (searchMode() ? autoPrep(row) : row.workday?.available || row.greenhouse?.available)
    return modal(auto ? 'Daily schedule' : 'Scheduled drafts', `<form class="board-modal board-schedule stack" data-action="board-prepare">
      ${keyField(row.id)}
      <div><strong>${h(row.name)}</strong>
        <p>${auto ? (searchMode() ? 'When you save, Auto-apply can send one eligible match a day using these keywords and locations. Paused boards stay paused.' :
          'Save the search and enable Auto-apply once. Jim can submit one eligible match each day.') :
          'Each day, save up to one new matching job to Applications. A schedule alone never submits an application.'}</p></div>
      <div>${field('Job keywords', 'query', prep?.query ?? query, 'type="search" required maxlength="100" placeholder="Technical writer" autocomplete="off"')}
        <p>Every word must match. Use job keywords only.</p></div>
      <div>${field('Locations (optional)', 'location', prep?.location, 'maxlength="160" placeholder="Remote, Boston" autocomplete="off"')}
        <p>Separate places with commas. Any one can match. Leave blank for all locations.</p></div>
      ${timeZoneSelect(prep)}
      ${field('Scan every day at', 'scan', prep?.scan || '09:00', 'type="time" required')}
      <div>${field(auto ? 'Auto-apply at' : 'Save draft at', 'draft', prep?.draft || '09:15', 'type="time" required')}
        <p>Choose a time at least 5 minutes after the scan on the same day.</p></div>
      ${submit(auto ? 'Save daily schedule' : 'Save draft schedule')}
    </form>`)
  }

  function editSchedule(row, query) {
    view.editSchedule = row.id
    const schedule = row.watch?.schedule
    const slot = schedule ? !!schedule.apply : view.mode === 'auto' && !searchMode()
    return modal('Daily schedule', `<form class="board-modal board-schedule stack" data-action="board-schedule">
      ${keyField(row.id)}
      <strong>${h(row.name)}</strong>
      ${field('Filter jobs (optional)', 'query', query, 'type="search" maxlength="160" placeholder="Job title or keyword" autocomplete="off"')}
      ${timeZoneSelect(schedule)}
      ${field('Scan every day at', 'scan', schedule?.scan || '09:00', 'type="time" required')}
      <div>${field('Second daily scan (optional)', 'secondScan', schedule?.secondScan || '', 'type="time"')}
        <p>Choose a later time on the same day. Leave at least 2 hours between scans, including overnight.</p></div>
      ${row.canArm ? `<div class="board-slot">
        <label class="check"><input type="checkbox" name="slot" ${slot ? 'checked' : ''}> Set an Auto-apply time${searchMode() ? ' (optional)' : ''}</label>
        <div class="board-slot-time" ${slot ? '' : 'hidden'}>
          ${field('Auto-apply at', 'apply', schedule?.apply || '09:15', 'type="time" required' + (slot ? '' : ' disabled'))}
          <p>Choose one time at least 5 minutes after the last scan on the same day.</p>
        </div>
        <p>${searchMode() ? 'Save with keywords to apply automatically after a scan or at the time you choose. Leave keywords blank to scan only. Paused boards stay paused.' :
          'Enter job keywords to apply to search matches. Choose Auto-apply in Job boards to allow submissions.'}</p>
      </div>` : '<p>We’ll scan for matches. Finish applications on the employer’s site.</p>'}
      ${!searchMode() && armed(row) ? '<label class="check"><input type="checkbox" name="cancelApproval" required> Turn off Auto-apply for this board when I save these changes.</label>' : ''}
      ${submit('Save daily schedule')}
    </form>`)
  }

  function dailyTimes(schedule, watch = schedule, auto = false) {
    const { scan, secondScan, apply, draft, zone } = schedule
    const next = (seconds, includeTime = false) => {
      if (!Number.isSafeInteger(seconds)) return ''
      try {
        return '<span>Next ' + h(new Date(seconds * 1000).toLocaleDateString(undefined,
          { timeZone: zone, month: 'short', day: 'numeric',
            ...(includeTime && { hour: 'numeric', minute: '2-digit' }) })) + '</span>'
      } catch {
        // Older WebViews may not recognize a newer IANA zone. Keep its local clock times.
        return ''
      }
    }
    return `<div class="board-times"><div><small>${secondScan ? 'Scans' : 'Scan'}</small><strong>${h(clock(scan))}</strong>
      ${secondScan ? `<strong>${h(clock(secondScan))}</strong>` : ''}${next(watch.nextScan, !!secondScan)}</div>
      ${apply ? `<div><small>Auto-apply</small><strong>${h(clock(apply))}</strong>${next(watch.nextApply)}</div>` : ''}
      ${draft ? `<div><small>${auto ? 'Auto-apply' : 'Save draft'}</small><strong>${h(clock(draft))}</strong>${next(watch.nextDraft)}</div>` : ''}
      <span>Daily · ${h(zone.replaceAll('_', ' '))}</span></div>`
  }

  function scheduleHint(row, owner) {
    if (searchMode()) return row.deliveryState === 'active' && !row.watch.schedule.apply ?
      'Auto-apply runs after the scan.' : ''
    if (!row.watch.schedule.apply) return owner && row.canArm && view.mode === 'auto' ?
      'Scanning only. Edit the schedule to add an Auto-apply time.' : 'Scanning only.'
    if (!owner) return 'Only the owner can approve a submission for this time.'
    const rule = armed(row)
    if (rule) return rule.continuous ? 'Auto-apply is on for this board.' : 'One exact match preapproved.'
    if (view.rules.some(rule => rule.state === 'pending')) return 'Wait for the current submission to finish before changing the schedule.'
    if (view.rules.some(rule => rule.state === 'armed')) return 'Auto-apply is already set up for another Recruitee board.'
    return view.mode === 'auto' ? 'Time reserved. Set up Recruitee Auto-apply to start submitting.' :
      'Time reserved. Choose Auto-apply above to set it up on this board.'
  }

  function scheduleChoices(row, owner) {
    if (scheduled(row) || (!owner && row.prep === undefined)) return ''
    if (watchLimit()) return `<p class="board-watch">All ${scheduleLimit} schedule slots are in use. Stop a schedule to add another.</p>`
    const auto = owner && view.mode === 'auto'
    const daily = row.prep === null && (searchMode() ? autoPrep(row) : auto && (row.workday?.available || row.greenhouse?.available))
    const recruitee = auto && row.canArm
    const prep = row.prep === null ? `<button class="board-watch" type="submit" name="prep" value="setup">${daily ? 'Set daily schedule' : 'Schedule drafts'}</button>` : ''
    if (daily && searchMode()) return prep
    const scans = owner ? `<details class="board-watch" ${recruitee ? 'open' : ''}>
      <summary>${daily ? 'Scan only' : recruitee ? 'Schedule a search for Auto-apply' : 'Schedule one or two scans a day'}</summary>
      <p>${recruitee ? (searchMode() ? 'Use the filter above to apply automatically to eligible matches. Leave it blank to scan only.' :
        'Use the filter above for matching jobs, then enable Auto-apply on this board.') : 'Your team sees the results. Scheduling a scan never authorizes an application.'}</p>
      <div class="row board-actions"><button type="submit" name="watch" value="daily">${daily ? 'Scan daily' : 'Set daily schedule'}</button>
      <button type="submit" name="watch" value="on">Check every 12 hours</button></div>
    </details>` : ''
    return recruitee ? scans + (searchMode() ? '' : prep) : prep + scans
  }

  function matchSummary({ checked, failed, jobs }, daily) {
    return `<summary>${daily ? (daily.secondScan ? 'Twice daily' : 'Daily') : 'Every 12 hours'} · ${checked ?
      `${failed ? 'Check failed · ' : ''}${jobs.length}${jobs.length === 1 ? ' match' : ' matches'}
        <span>Last checked ${h(checkedAt(checked))}</span>` :
      'Waiting for first scan'}</summary>`
  }

  function scheduledDrafts(row) {
    const { id, prep, url, workday, greenhouse } = row
    const { query, location, created, canEdit, canStop } = prep
    const auto = view.mode === 'auto' && (searchMode() ? autoPrep(row) : workday?.available || workday?.enabled || greenhouse?.available)
    const sending = searchMode() ? activeSearch(row) : workday?.enabled || greenhouse?.enabled
    return `<div class="board-alerts">
        <strong>${auto ? 'Daily schedule' : 'Scheduled drafts'}</strong>
        <p>${h(query)} · ${h(location || 'All locations')}</p>
        ${dailyTimes(prep, prep, sending)}
        <p>${h(created)} ${created === 1 ? 'draft' : 'drafts'} saved in total. ${searchMode() || sending ? '' : greenhouse?.available || workdayBoard(url) ? 'Auto-apply requires owner approval.' : 'Up to one new draft a day. No automatic submission.'}</p>
        ${canEdit || canStop ? `<div class="row board-actions">
          ${canEdit ? btn('edit-prep', auto ? 'Edit schedule' : 'Edit draft schedule', id) : ''}
          ${canStop ? btn('unprepare', auto ? 'Stop daily schedule' : 'Stop scheduled drafts', id) : ''}
        </div>` : ''}
      </div>
      <details class="board-watch">${matchSummary(prep, true)}
        ${prep.jobs.length || prep.failed || prep.coverage ? results(prep, true) : '<p>New matches will appear here.</p>'}
      </details>`
  }

  function checks(row, owner) {
    if (row.prep) return scheduledDrafts(row)
    const watch = row.watch
    if (!watch) return ''
    const daily = watch.schedule
    const hint = daily && scheduleHint(row, owner)
    return `${daily ? dailyTimes(daily, watch) : ''}${hint ? '<p>' + hint + '</p>' : ''}
      ${daily && owner ? `<div class="row board-actions">${btn('edit', 'Edit schedule', row.id)}${btn('unwatch', 'Stop daily scans', row.id)}</div>` : ''}
      <details class="board-watch">${matchSummary(watch, daily)}
      <p>${watch.query ? 'Filter · ' + h(watch.query) : 'All jobs'}<br>${searchMode() ?
        'Adding a match saves it in Applications. Eligible matches may still apply automatically.' : 'Adding a match saves a draft.'}</p>
      ${!daily && owner ? `<div class="row board-actions">${btn('edit', 'Choose scan times', row.id)}${btn('unwatch', 'Stop 12-hour checks', row.id)}</div>` : ''}
      ${watch.jobs.length || watch.failed || watch.coverage ? results(watch, true) : ''}
    </details>`
  }

  function workdayHint(row, p) {
    if (p.role !== 'owner' || p.canSubmit !== true || p.telegram?.enabled !== true || !row?.workday)
      return 'Only the owner with submission permission can set this up in Telegram.'
    if (row.workday.enabled) return 'Turn off the current approval before setting up another.'
    if (['running', 'unknown'].includes(row.workday.status)) return workdayStatus.get(row.workday.status)
    if (!row.workday.available) return 'Workday Auto-apply is unavailable.'
    if (view.mode !== 'auto') return 'Choose Auto-apply above to get started.'
    if (row.connected !== true) return 'Choose Manage and save your private login for this Workday site.'
    if (row.watch) return 'Stop the current scans, then choose Set daily schedule on this board.'
    if (row.prep === null) return 'Choose Set daily schedule on this board and set both times.'
    if (!row.prep?.version) return 'Refresh this board to check for a daily schedule.'
    if (p.pending?.length) return 'Sync your latest profile changes before continuing.'
    return ''
  }

  function workdayPanel(row, p) {
    if (p.role === 'manager' && workdayBoard(row.url))
      return '<p>Only the owner can approve Workday Auto-apply. A manager can schedule drafts.</p>'
    if (!row.workday) return ''
    const { enabled, status, title, location, expires, continuous, matchSchedule } = row.workday
    const progress = status === 'ready' && matchSchedule ? 'Waiting for an eligible search match.' : workdayStatus.get(status)
    const hint = enabled ? '' : workdayHint(row, p)
    return `<div class="board-alerts">
      <strong>Workday Auto-apply · ${enabled ? 'On' : 'Off'}</strong>
      ${matchSchedule ? '<p>Eligible matches from this daily search.</p>' : title && location ? `<p>${h(title)} · ${h(location)}</p>` : ''}
      ${enabled ? `<p>Up to one application a day.${continuous ? ' This continues until you turn it off or change the schedule.' : Number.isSafeInteger(expires) && expires > 0 && expires < ongoingUntil ? ' Expires ' + h(checkedAt(expires)) + '.' : ''}</p>` : ''}
      ${progress && progress !== hint ? `<p>${h(progress)}</p>` : ''}
      ${enabled ? btn('workday-disable', 'Turn off Workday Auto-apply', row.id, 'danger') :
        hint ? `<p>${h(hint)}</p>` : btn('workday-setup', 'Set up Workday Auto-apply', row.id, 'primary')}
    </div>`
  }

  function resumeChoice(documents, name, job) {
    const general = documents.filter(d => !d.id.startsWith('tailored:'))
    const selected = general[0] || documents.find(d => job && d.id === 'tailored:' + job)
    return `<label>Résumé<select name="${name}" required>
      ${selected ? '' : '<option value="">Choose a saved PDF</option>'}
      ${documents.map(d => `<option value="${h(d.id)}"${selected === d ? ' selected' : ''}>${h(d.name)}</option>`).join('')}</select></label>
      <p>Auto-apply picks relevant experience from Career history for each job. It uses the selected PDF if it can’t tailor one.</p>
      <label class="check"><input type="checkbox" name="fixedPdf"> Always send this PDF unchanged</label>`
  }

  function workdaySetup(row, p, documents, email, fullName) {
    delete view.workdaySetup
    if (!email) throw Error('Save your Workday account email in Profile and sync it first.')
    const pdfs = documents.filter(({ id }) => id && !id.startsWith('draft-')).map(({ id, name }) => ({ id, name }))
    if (!pdfs.length) return modal('Add a résumé first', '<p class="board-modal">Add work history or a résumé PDF in Profile.</p>')
    const site = workdayBoard(row.url)
    const names = (fullName || '').trim().split(/\s+/)
    const jobs = [...row.prep.jobs, ...(view.scan?.id === row.id ? view.scan.jobs : [])]
    const references = jobs.filter((job) => exactJob(job) && postingLink(job.url).startsWith(site + '/job/'))
      .filter((job, i, list) => i === list.findIndex((item) => item.title === job.title && item.location === job.location))
    view.workdaySetup = { id: row.id, version: row.prep.version, pdfs, email, references }
    return modal('Workday Auto-apply', `<form class="board-modal stack" data-action="board-workday-enable" autocomplete="off">
      ${keyField(row.id)}
      <div><strong>${h(row.name)}</strong><p>${h(site)}</p>
        <p>${row.prep.canEdit ? 'Your daily search' : 'Manager’s daily search'} · ${h(row.prep.query)} · ${h(row.prep.location || 'All locations')}</p>
        ${dailyTimes(row.prep, row.prep, true)}</div>
      <p>Jim can submit up to one application per day to this employer. Existing drafts are eligible unless you explicitly chose to save them only. Changing the schedule ends this permission.</p>
      ${scopeFields(row.prep.query, 200, references)}
      ${resumeChoice(pdfs, 'document')}
      <p>${h(p.name)} · ${h(email)}<br>This profile email and the names below must match your Workday account. Names are saved for this rule only.</p>
      ${field('First name', 'firstName', names[0] || '', 'required maxlength="80"')}
      ${field('Last name', 'lastName', names.slice(1).join(' '), 'required maxlength="80"')}
      <p>The employer receives your contact details, answers and PDF. Workday may save each field as soon as it arrives, even if the application stops before submission.</p>
      <p>Provide missing details in Questions so Jim can continue. Verification, personal attestations or unsupported forms may need your help on Workday. Check unconfirmed submissions before applying again.</p>
      <label class="check"><input type="checkbox" name="approve" required> I allow Jim to sign in, fill out and submit matching applications automatically until I turn this off.</label>
      ${submit('Enable Workday Auto-apply')}</form>`)
  }

  const ghLink = (raw) => {
    const match = postingLink(raw || '').match(/^https:\/\/(?:job-)?boards\.greenhouse\.io\/([\w-]+)\/jobs\/(\d+)\/?(?:\?|$)/)
    return match && 'https://job-boards.greenhouse.io/' + match[1] + '/jobs/' + match[2]
  }
  function jobApproval(p, id, application, team) {
    if (!matches(p) || p.role !== 'owner' || !p.canSubmit || !ghLink(application?.url) ||
        application.status !== 'Draft' || team.jobs?.[id]?.status === 'skipped') return ''
    const gh = view.greenhouse
    if (!gh?.available) return '<p>Greenhouse submission is unavailable. You can still save answers.</p>'
    const status = gh.jobs?.[id]?.status
    const open = team.questions.some(q => q.job === id && q.answer == null)
    const messages = {
      unknown: 'Submission unconfirmed. Check the employer’s records before trying again.',
      sent: 'Greenhouse confirmed submission.',
      running: 'Completing the employer’s form…',
      verification: 'Verification required. Continue on the employer’s website.',
      existing: 'An application already exists. Check with the employer.',
      changed: 'The job or your profile changed. Review the details before enabling again.',
      form: 'This form needs a step the browser cannot complete. Open the original posting.',
      unavailable: 'The job could not be reached. Check that it is still open.',
      interrupted: 'The browser stopped before submission. You can start again.',
      paused: 'Automatic submission is off for this job.'
    }
    if (['unknown','sent','running','existing','verification','form'].includes(status))
      return '<p role="status">' + h(messages[status]) + '</p>'
    if (['queued','question'].includes(status)) return `<div class="board-alerts"><strong>Auto-apply on</strong>
      <p>${open ? 'I’ll continue once the missing answers are saved.' : 'Queued for automatic submission.'}</p>
      ${btn('greenhouse-disable','Stop Auto-apply for this job',id,'subtle')}</div>`
    if (view.mode !== 'auto') return '<p>Save drafts only is on. Change it in Job boards to enable Auto-apply.</p>'
    if (searchMode()) return status && messages[status] ? '<p role="status">' + h(messages[status]) + '</p>' : ''
    return `<div class="board-alerts">${status && messages[status] ? '<p>'+h(messages[status])+'</p>' : ''}
      ${btn('greenhouse',open ? 'Set up Auto-apply for this job' : 'Auto-apply to this job',id,open ? 'subtle' : 'primary')}</div>`
  }

  function greenPanel(row, owner) {
    if (!owner || !row.greenhouse?.available || !row.prep || view.mode !== 'auto') return ''
    return `<div class="board-alerts"><strong>Greenhouse Auto-apply · ${row.greenhouse.enabled ? 'On' : 'Off'}</strong>
      <p>${row.greenhouse.enabled ? 'I’ll apply to one eligible new match a day. Missing answers go to Questions.' :
        'Approve this daily search once to apply to future matches. Existing drafts stay as they are.'}</p>
      ${row.greenhouse.enabled ? btn('greenhouse-stop','Stop automatic submissions',row.id,'danger') :
        btn('greenhouse-search','Set up Greenhouse Auto-apply',row.id,'primary')}</div>`
  }

  function greenSetup(row, job, application, documents, email, fullName) {
    const url = job && ghLink(application?.url)
    if (view.mode !== 'auto' || !view.greenhouse?.available ||
        (job ? !url || !application.title : !row?.greenhouse || !row.prep?.version))
      throw Error('Refresh this application or schedule first.')
    if (!documents.length || !email) throw Error('Save a contact email and either work history or a résumé PDF in Profile.')
    const scope = job ? { job, url, title:application.title.trim() } : { board:row.id, schedule:row.prep.version }
    view.greenSetup = { scope, email }
    const names = (fullName || '').trim().split(/\s+/)
    return modal(job ? 'Auto-apply to this job' : 'Approve this search', `<form class="board-modal stack" autocomplete="off" data-action="board-greenhouse-enable">
      ${keyField(job || row.id)}
      ${job ? `<strong>${h(application.title)}</strong>${link(url, application.company || url)}<p>Only this posting. I’ll continue automatically when the required answers are ready.</p>` :
        `<strong>${h(row.name)}</strong>${link(row.url, row.url)}<p>${h(row.prep.query)} · ${h(row.prep.location || 'All locations')}</p>
          ${dailyTimes(row.prep,row.prep,true)}<p>One new matching job per day until you stop or change the schedule. Existing drafts stay unchanged.</p>`}
      ${resumeChoice(documents, 'document', job)}
      ${field('First name','firstName',names[0] || '', 'required maxlength="80"')}
      ${field('Last name','lastName',names.slice(1).join(' '), 'required maxlength="80"')}
      <p>${h(email)} · Greenhouse receives your contact details, PDF and relevant answers while filling the form. Verification or unsupported fields can require your help.</p>
      <label class="check"><input type="checkbox" name="approve" required> Allow automatic submission for ${job ? 'this job only' : 'new matches from this search'}.</label>
      ${submit('Enable Auto-apply')}</form>`)
  }

  const deliveryRule = row => armed(row) || (row.workday?.enabled && row.workday) ||
    (row.greenhouse?.enabled && row.greenhouse)

  const activeSearch = row => row.deliveryState === 'active' || (row.deliveryState === 'limited' && deliveryRule(row))
  const deliveryLabels = new Map([
    ['active', 'Auto-apply on'], ['paused', 'Auto-apply paused'], ['unsupported', 'Search only'],
    ['keywords', 'Add keywords'], ['login', 'Login needed'], ['profile', 'Complete your profile'],
    ['inactive', 'No active search'], ['scheduled', 'Scheduled'], ['unavailable', 'Auto-apply unavailable'],
    ['limited', 'Auto-apply limited'], ['draft', 'Drafts only'], ['attention', 'Needs attention'],
  ])
  function deliveryPanel(row) {
    const label = deliveryLabels.get(row.deliveryState)
    if (!label && !row.deliveryDetail) return ''
    const paused = row.deliveryState === 'paused'
    const rule = row.deliveryState === 'limited' && deliveryRule(row)
    const scope = rule && [rule.matchSchedule ? rule.query : rule.title, rule.location,
      rule.tailor ? 'Tailored résumé' : 'Fixed PDF', rule.file,
      rule.expires && rule.expires < ongoingUntil ? 'Until ' + checkedAt(rule.expires) : ''].filter(Boolean).join(' · ')
    const workday = row.workday?.status
    const progress = workday && !['idle','ready','expired'].includes(workday) && workdayStatus.get(workday)
    const canPause = scheduled(row) && label && !['unsupported', 'draft', 'inactive'].includes(row.deliveryState)
    return `<div class="board-alerts board-delivery">
      <div>${label ? '<strong>' + h(label) + '</strong>' : ''}
        ${row.deliveryDetail ? '<p>' + h(row.deliveryDetail) + '</p>' : ''}
        ${scope ? '<p>' + h(scope) + '</p>' : ''}
        ${progress ? '<p>' + h(progress) + '</p>' : ''}</div>
      ${paused ? btn('resume-auto', 'Resume Auto-apply', row.id) :
        canPause ? btn('pause-auto', 'Pause Auto-apply', row.id) : ''}
    </div>`
  }

  function board(row, owner, editor, p) {
    const scan = view.scan?.id === row.id ? view.scan : null
    const host = new URL(row.url).hostname
    const delivery = deliveryRule(row)
    return `<article class="board-item">
      <div class="board-meta"><h3>${link(row.url, row.name)}</h3>
        ${owner ? btn('manage', 'Manage', row.id) : ''}
        <p>${h(host)}${owner && row.connected ? ' · Login saved' : ''}</p>
        ${!searchMode() && owner && scheduled(row) ? `<strong>${delivery ? 'Auto-apply · ' + (delivery.tailor ? 'Tailored résumé' : 'Fixed PDF') :
          'Search only' + (row.canArm || row.workday || row.greenhouse ? '' : ' · Auto-apply unavailable on this site')}</strong>` : ''}</div>
      ${owner && searchMode() ? deliveryPanel(row) : ''}
      ${!editor ? '' : !row.canScan ? '<p>Open this site to browse jobs. You can paste a posting link above.</p>' : `
        <form class="board-form" data-action="board-scan">${keyField(row.id)}
          ${field('Filter jobs (optional)', 'query', scan?.query ?? scheduled(row)?.query, 'type="search" maxlength="160" placeholder="Job title or keyword" autocomplete="off"')}
          ${submit('Check for jobs')}
          ${scheduleChoices(row, owner)}
        </form>
        ${host.endsWith('.myworkdayjobs.com') ? '<p>Workday receives your search terms. Use job keywords only.</p>' : ''}
        ${checks(row, owner)}
        ${canPreapprove(row) ? btn('preapprove', 'Set up Recruitee Auto-apply', row.id, 'primary') : ''}
        ${scan ? results(scan) : ''}`}
      ${searchMode() ? '' : workdayPanel(row, p) + greenPanel(row, owner)}
    </article>`
  }

  function ruleStatus(rule) {
    const row = view.boards.find((entry) => entry.id === rule.id)
    const status = {
      armed: rule.continuous ? 'Recruitee Auto-apply · On' : 'Waiting for one exact match', pending: 'Submission in progress', sent: 'Application sent',
      unknown: 'Delivery unconfirmed. Check with the employer before applying again.',
      rejected: 'The employer’s form rejected the application.', stopped: rule.continuous ? 'Recruitee Auto-apply · Off' : 'Preapproval stopped', expired: 'Preapproval expired',
    }[rule.state]
    const progress = {
      sent: 'Last application sent.', rejected: 'The employer rejected the last application.',
      unknown: 'Delivery unconfirmed. Check with the employer before applying again.',
      question: 'Provide the missing information in Questions so Auto-apply can continue.',
      manual: 'This form needs your help on the employer’s site.',
      changed: 'Check the saved search and your application details.', unavailable: 'Submission unavailable.',
    }[rule.lastResult]
    const url = publicLink(rule.url)
    return `<div class="board-results">
      <strong role="status">${h(status)}</strong>
      <p>${row ? h(new URL(row.url).hostname) + '<br>' : ''}${rule.matchSchedule ? 'Search · ' + h(rule.query) : h(rule.title) + ' · ' + h(rule.location)}<br>${h(rule.file)}</p>
      ${rule.state === 'armed' ? `${row?.watch?.schedule ? dailyTimes(row.watch.schedule) : ''}
        <p>${rule.continuous ? (row?.watch?.schedule ? 'Eligible matches can be submitted within 10 minutes of the Auto-apply time.' : 'Eligible matches can be submitted automatically at each check.') : 'One application approved' + (rule.expires < ongoingUntil ? ' until ' + h(checkedAt(rule.expires)) : '') + '.'}
          Choosing Save drafts only, stopping scans or changing this schedule ends permission.</p>
        ${rule.continuous && rule.catchUp && row?.watch?.schedule ? '<p>If the computer misses that window, it can apply when it reconnects.</p>' : ''}
        ${rule.direct ? (rule.workspaceLinks ? '<p>Matching links from you or an authorized manager can apply immediately in this app and Telegram.</p>' : '<p>Immediate links are approved for Telegram only. To include this app, turn off this rule and set it up again.</p>') : ''}
        ${btn('disarm', rule.continuous ? 'Turn off Recruitee Auto-apply' : 'Cancel preapproval', rule.id, 'danger')}` : ''}
      ${rule.reason || (rule.state === 'armed' && progress) ? `<p>${h(rule.reason || progress)}</p>` : ''}
      ${url ? link(url, 'View posting') : ''}
    </div>`
  }

  function modePanel(owner) {
    const auto = view.mode === 'auto'
    const global = searchMode()
    const active = view.boards.filter(activeSearch).length
    const count = active + (active === 1 ? ' active search' : ' active searches')
    const legacy = auto && !global
    return `<section class="card boards">
      <div class="row between"><h2>Application mode</h2>
      ${owner && !legacy ? `<div role="group" aria-label="Application mode" class="board-mode">
        ${global ? '<span aria-current="true">Auto-apply</span>' : btn('mode', 'Auto-apply', 'auto')}
        ${global ? btn('mode', 'Save drafts only', 'draft') : '<span aria-current="true">Save drafts only</span>'}
      </div>` : `<span class="tag">${legacy ? 'Individual settings' : global ? 'Auto-apply' : 'Save drafts only'}</span>`}</div>
      ${!auto ? '<p>Automatic submissions are off. Saved jobs stay in Applications.</p>' :
        legacy ? '<p>Only previously approved jobs and searches can apply automatically.</p>' :
        owner ? '<p><strong>Auto-apply is on · ' + count + '</strong></p>' : ''}
      ${owner ? `<p>Auto-apply covers eligible existing and future matches from supported scheduled searches. Employers receive your contact details, saved answers and a résumé tailored from your current Career history or your latest general PDF. Existing rules keep their settings.</p>
        <p>Pause a board here or skip a job in Applications under Update team. Choose Save only to keep a pasted job out of Auto-apply.</p>
        ${legacy ? `<div class="row board-actions">${btn('mode', 'Enable Auto-apply for my searches', 'auto', 'primary')}${btn('mode', 'Save drafts only', 'draft')}</div>` : ''}` : ''}
      ${owner ? view.rules.filter(rule => !global || ['pending','unknown','rejected'].includes(rule.state))
        .map(ruleStatus).join('') : ''}
    </section>`
  }

  function show(p, deliveryEnabled, composer = '') {
    if (!matches(p) || !view.boards) {
      clear()
      return `<section class="card boards"><h2>Job boards</h2>${btn('load', 'Load job boards')}</section>`
    }
    const owner = p.role === 'owner'
    const editor = owner || p.role === 'manager'
    return `${modePanel(owner)}${composer || (editor ? `<section class="card boards board-paste">
      <div class="row between"><h2>Paste a job link</h2>${btn('help', 'Help', '', 'subtle')}</div>
      <form class="board-form" data-action="board-preview">
        ${field('Public posting URL for ' + p.name, 'url', view.url, urlAttrs)}${submit('Preview job')}
      </form>
      <p>Use a public link, including Workday or LinkedIn. If the preview fails, save just the link for review.</p>
    </section>` : '')}
    <section class="card boards">
      <div class="row between"><h2>Saved boards</h2>${editor ? btn('new', '+ Add board') : ''}</div>
      ${editor && p.telegram?.enabled && deliveryEnabled ? `<div class="board-alerts">
        ${p.telegram.alerts ? '<strong>Telegram alerts on</strong><p>Watch for new matches and questions. Reply to a question alert in Telegram or open Questions to answer privately.</p>' :
          `<p>Get new matches and questions for ${h(p.name)} in Telegram.</p>${button('tg-notify', 'Turn on bot alerts')}`}
      </div>` : ''}
      ${editor ? `<p>${view.boards.filter(scheduled).length} of ${scheduleLimit} boards scheduled for this profile.</p>
        <p>Manual and scheduled checks reuse public results for at least 2 hours across profiles. On filtered boards, similar searches share results.</p>` : ''}
      ${view.boards.some(scheduled) ? btn('load', 'Refresh results', '', 'subtle') : ''}
      ${view.boards.map((row) => board(row, owner, editor, p)).join('') || `<p>${editor ?
        'Save a company’s careers page here to find jobs again.' : 'No boards saved yet.'}</p>`}
    </section>`
  }

  function help() {
    return modal('How to add a job', `<ol class="board-modal board-steps">
      <li><strong>Auto-apply.</strong> The owner can turn it on once in Job boards for eligible existing and future matches from supported scheduled searches. Choose Save drafts only to stop automatic submissions.</li>
      <li><strong>Workday and Greenhouse.</strong> Set a daily schedule. For Workday, save your private login under Manage. The employer may save details while filling in the form.</li>
      <li><strong>Recruitee.</strong> Enter keywords and check every 12 hours or schedule daily scans. Auto-apply runs after a scan unless you set a later time.</li>
      <li><strong>Fill in missing details.</strong> Open Questions or choose Turn on bot alerts and reply in Telegram. Finish unsupported forms on the employer’s site.</li>
      <li><strong>Send a link to the bot.</strong> Send a public posting and name the applicant if you manage several profiles. Eligible matches can apply automatically. Check /drafts and /questions for missing details.</li>
      <li><strong>Find a posting.</strong> Paste a public link and tap Preview job. Check for jobs also works on saved Greenhouse, Workday, Ashby, Lever and Recruitee boards.</li>
      <li><strong>Save the job.</strong> Tap Add to Applications or Save link for review if the preview is unavailable. You can add details later.</li>
      <li><strong>Get help.</strong> Open Applications to see who handles each job. You can ask your manager to prepare a draft. If you have several managers, choose Assign manager first. Check Questions for replies and missing details.</li>
      ${view.boards.some((row) => row.prep !== undefined) ? '<li><strong>Schedule drafts.</strong> Choose Save drafts only to keep scheduled matches in Applications without sending them.</li>' : ''}
      <li><strong>Schedule scans.</strong> Choose one or two times a day or check every 12 hours. Each profile can schedule up to ${scheduleLimit} boards, including scheduled drafts.</li>
      <li><strong>Reuse the readers.</strong> <a href="https://app.easyjobapps.com/workspace/board-readers.zip" download="board-readers.zip" rel="noopener noreferrer" referrerpolicy="no-referrer">Download the free Python readers and tests</a>. No account required.</li>
    </ol>`)
  }

  function manage(row) {
    view.manage = row.id
    const privateAttrs = 'required type="password" autocomplete="off" autocapitalize="none" spellcheck="false"'
    return modal('Private board settings', `<div class="board-modal stack">
      <div><h3>${h(row.name)}</h3><p>Save a private login only for this exact site</p>
        <strong>${h(new URL(row.url).origin)}</strong></div>
      <form class="stack" data-action="board-credentials" method="post" autocomplete="off">
        ${keyField(row.id)}
        ${field('Username or email', 'username', '', privateAttrs + ' maxlength="512"')}
        ${field('Password', 'password', '', privateAttrs + ' maxlength="4096"')}
        <p>Only save a login if you trust this host. Logins are encrypted on the server and hidden from managers. The host can decrypt them. Saving a login does not sign you in. Searches use public listings.</p>
        ${submit(row.connected ? 'Replace private login' : 'Save private login')}
      </form>
      <div class="row">${row.connected ? btn('forget', 'Clear login', row.id, 'danger') : ''}${btn('remove', 'Remove board', row.id, 'danger')}</div>
    </div>`)
  }

  function preview(p, url, job) {
    view.preview = { url, text: typeof job?.text === 'string' ? job.text : '' }
    const details = `<form class="board-modal stack" data-action="board-add">
      ${field('Job title', 'title', job?.title, 'required maxlength="240"')}
      ${field('Company', 'company', job?.company, 'required maxlength="240"')}
      ${field('Location (optional)', 'location', job?.location, 'maxlength="240"')}
      ${view.preview.text ? `<details><summary>View posting text</summary><p class="lines">${h(view.preview.text)}</p></details>` : ''}
      <p>Everyone with access to <strong>${h(p.name)}</strong> can read this in Applications. ${searchMode() ? 'Auto-apply can send eligible search matches.' : 'Nothing will be submitted.'}</p>
      ${submit('Add to Applications')}</form>`
    const source = link(url, new URL(url).hostname)
    if (job) return modal('Review job', source + details)
    view.preview.linkOnly = true
    return modal('Save this job link?', `<div class="board-modal stack">
      <p>The preview is unavailable. Save the link in <strong>${h(p.name)}</strong>’s Applications so you or your manager can review it later.</p>
      ${source}
      ${btn('save-link', 'Save link for review', '', 'primary')}
      <p>Everyone with access to this profile can see the link. ${searchMode() ? 'Auto-apply can send eligible search matches.' : 'Nothing goes to the employer.'}</p>
      <details><summary>Enter job details (optional)</summary>${details}</details>
    </div>`)
  }

  function nextStep(team, job, uid) {
    const request = preparationRequest(team, job, uid)
    if (request) {
      const person = team.members.find((m) => m.id === request.recipient)
      return `<div class="routing">
        ${button('team-prepare', 'Ask ' + person.name + ' to prepare this application',
          JSON.stringify([job, person.id]), 'primary')}
        <p>This adds a request to Questions. You’ll see the reply there.</p>
      </div>`
    }
    const route = team?.jobs[job]
    if (!team || route?.status === 'skipped') return ''
    const waiting = team.questions.filter((q) => q.job === job && q.answer == null)
    if (waiting.length) {
      const mine = waiting.some((q) => q.assignee === uid)
      return mine ? `<div class="row">${button('page', 'Answer in Questions', 'Questions', 'primary')}</div>` : ''
    }
    if (team.questions.some((q) => q.job === job && q.prompt === helpPrompt))
      return `<div class="row">${button('page', 'View reply in Questions', 'Questions')}</div>`
    if ((!route || route.manager === uid) && team.members.length > 1 &&
        team.members.some((m) => m.id === uid && m.role === 'owner'))
      return '<p>Choose Assign manager to pick who prepares this application.</p>'
    if (route?.manager === uid && team.members.some((m) => m.id === uid && m.role === 'manager'))
      return '<p>You handle this draft. Use Ask a question for missing applicant details.</p>'
    return ''
  }

  function chooseMatch(row, documents) {
    if (!documents.length) return modal('Add a resume first', '<p class="board-modal">Add work history or a résumé PDF in Profile.</p>')
    view.setup = row.id
    delete view.plan
    return modal('Recruitee Auto-apply', `<form class="board-modal stack" data-action="board-plan">
      ${keyField(row.id)}
      <div><strong>${h(new URL(row.url).hostname)}</strong>
        <p>${row.watch.schedule ? 'Daily schedule' : 'Every 12 hours'} · ${h(row.watch.query || 'All jobs')}</p>
        <p>One Recruitee board per profile can apply automatically.</p></div>
      ${scopeFields(row.watch.query, 240)}
      ${row.watch.schedule ? `<label class="check"><input type="checkbox" name="catchUp" checked>
        If the computer running this search misses the 10-minute Auto-apply window, allow it to apply when it reconnects.</label>` :
        `<label class="check"><input type="checkbox" name="direct" checked>
        Also apply immediately to matching links I send in Telegram or Free Job Apps. Include links from my managers with submission access.</label>`}
      ${resumeChoice(documents, 'doc')}
      ${submit('Continue')}</form>`)
  }

  function reviewMatch(plan) {
    return modal('Enable Recruitee Auto-apply?', `<form class="board-modal stack" data-action="board-arm">
      ${keyField(plan.id)}
      <div><strong>${h(plan.host)}</strong>
        ${plan.query ? `<p>Search · ${h(plan.query)}</p>` : ''}
        ${plan.matchSchedule ? '<p>Eligible matches from this search</p>' : `<p>Exact match · ${h(plan.title)} · ${h(plan.location)}</p>`}</div>
      <div><strong>${h(plan.name)}</strong><p>${h(plan.email)}${plan.phone ? '<br>' + h(plan.phone) + ' if required' : ''}<br>${h(plan.file)}</p></div>
      ${plan.tailor ? '<p>Tailor each résumé from Career history. Use the selected PDF as a fallback.</p>' : ''}
      ${button('download', plan.tailor ? 'View fallback PDF' : 'Check PDF', view.plan.doc)}
      ${plan.schedule ? dailyTimes(plan.schedule) +
        '<p>After a successful scan, applications can go out within 10 minutes of the Auto-apply time.</p>' : '<p>Applications can go out at each 12-hour check.</p>'}
      ${plan.schedule && plan.catchUp ? '<p>You also allow missed applications to go out when the computer reconnects, even after the 10-minute window.</p>' : ''}
      ${plan.direct ? '<p>Matching links you or an authorized manager send in Telegram or Free Job Apps can submit immediately. If your phone number is missing, answering can trigger submission.</p>' : ''}
      <p>Multiple eligible applications can be sent with these details. Existing postings count. Changing the schedule ends permission.</p>
      <p>If the employer requires a phone number, we’ll use the one in your profile or ask you in Questions for this job. Finish manually if the form needs other answers. Check any unconfirmed delivery before applying again.</p>
      <label class="check"><input type="checkbox" name="approve" required> I allow automatic submissions to this employer for matching jobs until I turn this off.</label>
      ${submit('Enable Recruitee Auto-apply')}</form>`)
  }

  async function run(action, data, p, call, addJob, documents = [], email = '', team, applications = {}, fullName = '') {
    if (!p?.id || !['owner', 'manager', 'viewer'].includes(p.role)) throw Error('Choose a profile first.')
    if (action === 'board-load') {
      clear()
      view = { id: p.id, role: p.role }
    }
    if (!matches(p) || (!view.boards && action !== 'board-load')) throw Error('Reopen Job boards for the current profile.')
    const active = view
    const request = async (body) => {
      const progress = { preview: 'Reading the posting…', scan: 'Checking for jobs…' }[body.op]
      if (progress) notice(progress)
      try {
        return await call(body)
      } catch (error) {
        if (active === view && [401, 403].includes(error.status)) clear()
        throw error
      } finally {
        if (progress && active === view) notice('')
      }
    }
    const refresh = async (body, message) => {
      const result = await request(body)
      if (active !== view) return
      const boards = []
      for (const { id, name, url, connected, canScan, canArm, watch, prep, workday, greenhouse, deliveryState, deliveryDetail } of result.boards) {
        const safe = publicLink(url)
        if (!safe) continue
        const row = { id, name, url: safe, connected: p.role === 'owner' && connected, canScan, canArm: canArm === true && p.canSubmit === true }
        if (p.role === 'owner') {
          row.deliveryState = typeof deliveryState === 'string' ? deliveryState : ''
          row.deliveryDetail = typeof deliveryDetail === 'string' ? deliveryDetail : ''
        }
        if (p.role === 'owner' && p.telegram?.enabled === true && workday && typeof workday.enabled === 'boolean' && workdayBoard(safe)) {
          const { available, enabled, title, location, expires, status, continuous, matchSchedule } = workday
          row.workday = { available: available === true, enabled, title, location, expires, status, tailor:workday.tailor === true,
            continuous: continuous === true, matchSchedule: matchSchedule === true }
        }
        if (canScan && watch && p.role !== 'viewer') {
          const { query, checked, failed, jobs, schedule, nextScan, nextApply, coverage, version } = watch
          row.watch = { query, checked, failed, jobs: listings(jobs), schedule, nextScan, nextApply, coverage,
            version: typeof version === 'string' ? version : null }
        }
        // Older hosts omit prep entirely. Only an explicit null invites creation.
        if (p.role === 'owner' && greenhouse) row.greenhouse = { available:greenhouse.available === true, enabled:greenhouse.enabled === true, tailor:greenhouse.tailor === true }
        if (canScan && !watch && prep !== undefined && p.role !== 'viewer') {
          if (prep === null) row.prep = null
          else {
            const { query, location, scan, draft, zone, checked, failed, jobs, nextScan, nextDraft, created, canEdit, canStop } = prep
            row.prep = { query, location, scan, draft, zone, checked, failed, jobs: listings(jobs), nextScan, nextDraft,
              created, coverage: prep.coverage, canEdit: canEdit === true, canStop: canStop === true }
            if ((row.workday || row.greenhouse) && typeof prep.version === 'string') row.prep.version = prep.version.trim()
          }
        }
        boards.push(row)
      }
      view = { id: p.id, role: p.role, boards, mode: result.mode, canSubmit: p.canSubmit === true,
        autoSearches: result.autoSearches === true, greenhouse:result.greenhouse,
        links: Array.isArray(result.links) ? result.links : [],
        linkImport: result.linkImport === true, linkApply: result.linkApply === true }
      // Older hosts returned only the first Recruitee rule.
      view.rules = p.role !== 'owner' ? [] : Array.isArray(result.rules) ? result.rules : result.rule ? [result.rule] : []
      if (body.op === 'mode' && body.mode === 'auto' && !searchMode())
        message = 'The host did not confirm Auto-apply for your searches. Check Application mode.'
      if (searchMode() && ['watch', 'prepare'].includes(body.op)) {
        const saved = boards.find(board => board.id === body.id)
        const status = deliveryLabels.get(saved?.deliveryState)
        if (status) message += ' ' + status + '.'
      }
      if (body.op === 'watch') {
        const saved = boards.find(board => board.id === body.id)?.watch
        if (!saved || !sameSchedule(body.schedule, saved.schedule) || body.query !== saved.query)
          message = 'The host did not confirm your schedule. Check the saved times and search.'
      }
      if (message) {
        dialog()?.close()
        notice(message)
      }
    }
    if (action === 'board-load') return refresh({ op: 'list' })
    if (p.role === 'viewer') throw Error('This profile is read only.')
    const row = view.boards.find((entry) => entry.id === data.key)
    if (action === 'board-help') return help()
    if (action === 'board-preview') {
      const url = postingLink(requireLink(data.url))
      if (!url) throw Error('Paste a public link to one job, without login codes.')
      let job
      try {
        job = await request({ op: 'preview', url })
      } catch (error) {
        if ([401, 403].includes(error.status)) throw error
      }
      if (active === view) {
        view.url = url
        return preview(p, url, job)
      }
      return
    }
    if (action === 'board-scan') {
      if (!row?.canScan) throw Error('Open the board to browse jobs on its site.')
      const query = (data.query || '').trim()
      if (query.length > 160) throw Error('Use a shorter search.')
      if (data.prep === 'setup' || data.watch === 'on' || data.watch === 'daily') {
        if (scheduled(row)) throw Error('This board already has a schedule.')
        if (watchLimit()) throw Error('Stop checks on another board first.')
        if (data.prep === 'setup') {
          if (row.prep !== null) throw Error('Scheduled drafts are unavailable on this board.')
          return editPreparation(row, query)
        }
        if (p.role !== 'owner') throw Error('Only the owner can schedule scans.')
        if (data.watch === 'daily') return editSchedule(row, query)
        return refresh({ op: 'watch', id: row.id, query, expectedVersion: null }, 'Checks scheduled every 12 hours.')
      }
      const scan = { id: row.id, query, jobs: [] }
      try {
        const { jobs, coverage } = await request({ op: 'scan', id: row.id, query })
        scan.jobs = listings(jobs)
        scan.coverage = coverage
      } catch (error) {
        if ([401, 403].includes(error.status)) throw error
        scan.failed = true
      }
      scan.checked = Math.floor(Date.now() / 1000)
      if (active === view) view.scan = scan
      return
    }
    if (action === 'board-edit-prep') {
      if (!row?.prep?.canEdit) throw Error('You can only edit your own draft schedule.')
      return editPreparation(row)
    }
    if (action === 'board-prepare') {
      if (!row?.canScan || view.editPrep !== row.id || (row.prep !== null && !row.prep?.canEdit))
        throw Error('Reopen the draft schedule for this board.')
      if (!row.prep && watchLimit()) throw Error('Stop checks on another board first.')
      return refresh({ op: 'prepare', id: row.id, ...draftSchedule(data) }, 'Daily schedule saved.')
    }
    if (action === 'board-unprepare') {
      if (!row?.prep?.canStop) throw Error('You do not have permission to stop this draft schedule.')
      return refresh({ op: 'unprepare', id: row.id }, 'Schedule stopped. Saved jobs stay in Applications.')
    }
    if (action === 'board-save-link') {
      const url = view.preview?.linkOnly && postingLink(view.preview.url)
      if (!url) throw Error('Check the posting again.')
      const id = url.match(/^https:\/\/www\.linkedin\.com\/jobs\/view\/(\d+)$/)?.[1]
      await addJob({ url, title: id ? 'LinkedIn posting ' + id : 'Posting on ' + new URL(url).hostname,
        company: 'Details unavailable', location: '',
        text: (id ? "LinkedIn didn't show the public job details. " : '') + 'Review the original posting and add the details here.' })
      if (active === view) clear()
      return
    }
    if (['board-import', 'board-match', 'board-add'].includes(action)) {
      const job = action === 'board-import' ? view.scan?.jobs?.find((entry) => entry.url === data.key) :
        action === 'board-match' ? view.boards.flatMap((board) => scheduled(board)?.jobs || []).find((entry) => entry.url === data.key) :
        view.preview && { url: view.preview.url, text: view.preview.text,
          title: data.title.trim(), company: data.company.trim(), location: (data.location || '').trim() }
      if (!job) throw Error('Check the posting again.')
      if (!job.title || !job.company) {
        if (action !== 'board-add') return preview(p, job.url, job)
        throw Error('Enter a job title and company.')
      }
      await addJob({ text: '', ...job })
      if (active === view) clear()
      return
    }
    if (action === 'board-new') return modal('Add board', `<form class="stack board-modal" data-action="board-save">
      ${field('Board name', 'name', '', 'required maxlength="100" placeholder="Company name"')}
      ${field('Public careers page or job link', 'url', '', urlAttrs)}
      ${button('find-board', 'Use employer board')}
      <div role="status" data-board-found>For a job link, choose Use employer board to replace it with the careers page before saving. The lookup runs on this device.</div>
      <p>The team can see this link. Supported boards such as Workday and Recruitee offer Check for jobs. Other boards open on their own site.</p>
      ${submit('Save board')}</form>`)
    if (action === 'board-save') {
      if (!data.name.trim()) throw Error('Enter a board name.')
      return refresh({ op: 'save', name: data.name.trim(), url: requireLink(data.url) }, 'Board saved.')
    }
    if (p.role !== 'owner') throw Error('Only the profile owner can change board settings.')
    if (searchMode() && ['board-greenhouse', 'board-greenhouse-enable', 'board-greenhouse-search',
        'board-workday-setup', 'board-workday-enable', 'board-arm', 'board-plan', 'board-preapprove'].includes(action))
      throw Error('Auto-apply is already on for your searches.')
    if (action === 'board-pause-auto' || action === 'board-resume-auto') {
      if (!searchMode() || !row) throw Error('Refresh Job boards to check Auto-apply.')
      const pause = action === 'board-pause-auto'
      return refresh({ op: pause ? 'pause-auto' : 'resume-auto', id: row.id },
        pause ? 'Auto-apply paused for this board.' : 'Auto-apply resumed for this board.')
    }
    if (action.startsWith('board-greenhouse')) {
      if (action === 'board-greenhouse-disable' || action === 'board-greenhouse-stop')
        return refresh({op:'greenhouse-disable', ...(action.endsWith('-stop') ? {board:data.key} : {job:data.key})},
          'Automatic submission stopped. Previously sent information stays with the employer.')
      if (!p.canSubmit || !p.telegram?.enabled) throw Error('Connect the applicant to Telegram first.')
      if (action === 'board-greenhouse-search') return greenSetup(row,null,null,documents,email,fullName)
      if (action === 'board-greenhouse') return greenSetup(null,data.key,applications[data.key],documents,email,fullName)
      const setup = view.greenSetup
      if (action !== 'board-greenhouse-enable' || !setup || data.key !== (setup.scope.job || setup.scope.board) ||
          setup.email !== email || data.approve !== 'on' || !documents.some(d => d.id === data.document))
        throw Error('Reopen Auto-apply to check your job and résumé.')
      if (!exactValue(data.firstName,80) || !exactValue(data.lastName,80)) throw Error('Enter your first and last names.')
      return refresh({op:'greenhouse-enable',...setup.scope,document:data.document,tailor:data.fixedPdf !== 'on',firstName:data.firstName.trim(),
        lastName:data.lastName.trim(),approve:true},setup.scope.job ? 'Auto-apply on for this job.' : 'Auto-apply on for new matches.')
    }
    if (action === 'board-workday-disable') {
      if (p.telegram?.enabled !== true || !row?.workday?.enabled) throw Error('Refresh this board to check the current approval.')
      return refresh({ op: 'workday-disable', id: row.id }, 'Workday Auto-apply is off. Workday may retain details already sent.')
    }
    if (action === 'board-workday-setup' || action === 'board-workday-enable') {
      const hint = workdayHint(row, p)
      if (hint) throw Error(hint)
      if (action === 'board-workday-setup') return workdaySetup(row, p, documents, email.trim(), fullName)
      const setup = view.workdaySetup
      if (!setup || setup.id !== row.id || setup.version !== row.prep.version || setup.email !== email.trim())
        throw Error('Reopen Workday Auto-apply and review the schedule and contact details.')
      const scope = applicationScope(data, row.prep.query, 200)
      if (!exactValue(data.firstName, 80) || !exactValue(data.lastName, 80))
        throw Error('Enter your Workday first and last names, up to 80 characters each.')
      const pdf = setup.pdfs.find(({ id }) => id === data.document)
      if (!pdf || !documents.some(({ id, name }) => id === pdf.id && name === pdf.name))
        throw Error('Choose an unchanged saved résumé PDF.')
      if (data.approve !== 'on') throw Error('Review the Workday permission and check the box to approve.')
      delete view.workdaySetup
      return refresh({ op: 'workday-enable', id: row.id, ...scope,
        document: pdf.id, tailor: data.fixedPdf !== 'on', firstName: data.firstName.trim(), lastName: data.lastName.trim(),
        schedule: setup.version, approve: true }, 'Workday Auto-apply approved. Check this board for status.')
    }
    if (action === 'board-edit' && row?.watch) return editSchedule(row, row.watch.query)
    if (action === 'board-schedule') {
      if (!row?.canScan || row.prep || view.editSchedule !== row.id) throw Error('Reopen the schedule for this board.')
      if (!row.watch && watchLimit()) throw Error('Stop checks on another board first.')
      if (!searchMode() && armed(row) && data.cancelApproval !== 'on') throw Error('Confirm cancellation of the existing preapproval.')
      const query = (data.query || '').trim()
      if (query.length > 160) throw Error('Use a shorter search.')
      const schedule = dailySchedule(data, row.canArm)
      if (row.watch?.schedule?.secondScan && !row.watch.version)
        throw Error('Refresh your boards before editing this two-scan schedule.')
      return refresh({ op: 'watch', id: row.id, query, schedule, expectedVersion: row.watch?.version || null }, 'Daily schedule saved.')
    }
    if (action === 'board-disarm' && row && armed(row))
      return refresh({ op: 'disarm', id: data.key }, 'Recruitee Auto-apply is off.')
    if (['board-preapprove', 'board-plan', 'board-arm'].includes(action)) {
      if (!canPreapprove(row) || p.canSubmit !== true) throw Error('Check Auto-apply and choose 12-hour checks or a daily Auto-apply time first.')
      if (action === 'board-preapprove') return chooseMatch(row, documents)
      if (action === 'board-plan') {
        const scope = { title: '', location: '', tailor: data.fixedPdf !== 'on', ...applicationScope(data, row.watch.query, 240),
          direct: !row.watch.schedule && data.direct === 'on',
          workspaceLinks: !row.watch.schedule && data.direct === 'on',
          ...(row.watch.schedule && { catchUp: data.catchUp === 'on' }) }
        const pdf = documents.find((doc) => doc.id === data.doc)
        if (view.setup !== row.id || !pdf) throw Error('Choose a saved resume PDF first.')
        const plan = await request({ op: 'plan', id: row.id, ...scope, doc: pdf.id })
        if (active !== view || view.setup !== row.id) return
        if (plan.id !== row.id || plan.host !== new URL(row.url).hostname || plan.file !== pdf.name ||
            !sameSchedule(row.watch.schedule, plan.schedule) || plan.query !== row.watch.query ||
            plan.tailor !== scope.tailor ||
            plan.continuous !== true || plan.matchSchedule !== scope.matchSchedule || (plan.direct ?? false) !== scope.direct ||
            (plan.workspaceLinks ?? false) !== scope.workspaceLinks ||
            (plan.catchUp ?? false) !== (scope.catchUp ?? false) ||
            plan.title !== scope.title || plan.location !== scope.location ||
            !plan.proof || !Number.isSafeInteger(plan.expires) || plan.until !== ongoingUntil)
          throw Error('The board or resume changed. Review your selection again.')
        delete view.setup
        view.plan = { id: row.id, ...scope, doc: pdf.id,
          expires: plan.expires, until: plan.until, proof: plan.proof }
        return reviewMatch(plan)
      }
      const plan = view.plan
      if (!plan || plan.id !== row.id || data.approve !== 'on') throw Error('Check the search and confirm permission to apply.')
      if (Date.now() >= plan.expires * 1000) throw Error('This review expired. Close it and start again.')
      delete view.plan
      return refresh({ op: 'arm', ...plan, approve: true }, 'Recruitee Auto-apply is on.')
    }
    if (action === 'board-unwatch' && row?.watch) {
      if (!searchMode() && armed(row) && !window.confirm('Stop these scans and turn off Auto-apply for this board?')) return
      return refresh({ op: 'unwatch', id: row.id, expectedVersion: row.watch.version || null },
        row.watch.schedule ? 'Daily scans stopped.' : '12-hour checks stopped.')
    }
    if (action === 'board-mode' && data.key === 'draft') return refresh({ op: 'mode', mode: 'draft' }, 'Automatic submissions are off.')
    if (action === 'board-mode' && data.key === 'auto')
      return refresh({ op: 'mode', mode: 'auto', autoSearches: true }, 'Auto-apply is on for your supported searches.')
    if (!row) throw Error('Check the selected board and try again.')
    if (action === 'board-manage') return manage(row)
    if (view.manage !== row.id) throw Error('Open the private settings for this board.')
    if (action === 'board-credentials') {
      dialog()?.querySelector('form[data-action="board-credentials"]')?.reset()
      const { username, password } = data
      delete data.username
      delete data.password
      if (!username?.trim() || !password) throw Error('Enter a username and password.')
      try {
        await refresh({ op: 'credentials', id: row.id, username, password }, 'Private login saved.')
      } catch {
        throw Error('Couldn’t save the login. Check access and re-enter both fields.')
      }
      return
    }
    if (action === 'board-forget' && row.connected) {
      if (window.confirm('Clear the private login for ' + new URL(row.url).origin + '?'))
        return refresh({ op: 'forget', id: row.id }, 'Private login cleared.')
      return
    }
    if (action === 'board-remove') {
      if (window.confirm('Remove ' + row.name + ' and its saved login? Jobs already in Applications will stay there.'))
        return refresh({ op: 'remove', id: row.id }, 'Board removed.')
      return
    }
    throw Error('Check the board settings and try again.')
  }
  const catalog = p => matches(p) && view.boards ? view : null
  return { show, run, clear, prefill, nextStep, catalog, jobApproval }
}
