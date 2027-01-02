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

function scanSettings({ scan, zone, secondScan = '' }) {
  if (!Number.isFinite(minutes(scan))) throw Error('Choose a daily scan time.')
  try {
    if (!zone) throw Error()
    new Intl.DateTimeFormat(undefined, { timeZone: zone })
  } catch {
    throw Error('Choose a time zone for the scan.')
  }
  if (secondScan !== '') {
    const gap = Math.abs(minutes(secondScan) - minutes(scan))
    if (!Number.isFinite(gap) || gap < 120 || gap > 1320)
      throw Error('Leave at least two hours between scans, including overnight.')
  }
  return { zone, scan, ...(secondScan && { secondScan }) }
}

function deliveryTime(value) {
  // An explicit time still means one delivery time when it matches a scan.
  if (!value) return ''
  if (!Number.isFinite(minutes(value))) throw Error('Choose a valid time or leave it blank to run after each scan.')
  return value
}

function dailySchedule(data, canArm) {
  const schedule = scanSettings(data)
  const apply = deliveryTime(data.apply)
  if (apply && !canArm) throw Error('This board only supports scheduled scans.')
  return { ...schedule, apply }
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
  ['changed', 'Check your current search and contact details in Profile.'],
  ['sent', 'Workday confirmed submission.'],
  ['unknown', 'Submission unconfirmed. Check Workday and your email before applying again.'],
  ['unavailable', 'Workday Auto-apply is unavailable.'],
])
const exactValue = (value, max = 200) => typeof value === 'string' && value.trim().length > 0 &&
  value.trim().length <= max && !/[\x00-\x1f\x7f-\x9f]/.test(value)
const ongoingUntil = 253402300799
const endDate = rule => !rule.continuous && Number.isSafeInteger(rule.expires) &&
  rule.expires > 0 && rule.expires < ongoingUntil ? checkedAt(rule.expires) : ''

function draftSchedule(data) {
  const query = (data.query || '').trim()
  const location = (data.location || '').trim()
  if (!query || query.length > 100) throw Error('Enter job keywords in 100 characters or fewer.')
  if (location.length > 160 || (location && location.split(',').some((item) => !item.trim())))
    throw Error('Separate locations with commas and use 160 characters or fewer.')
  const schedule = scanSettings(data)
  return { query, location, ...schedule, draft: deliveryTime(data.draft) }
}

export function boardView({ h, button, submit, field, modal, notice }) {
  let view
  const btn = (action, label, key, type) => button('board-' + action, label, key, type)
  const keyField = (key) => `<input type="hidden" name="key" value="${h(key)}">`
  const link = (url, label) => `<a class="board-link" target="_blank" rel="noopener noreferrer" href="${h(url)}">${h(label)} ↗</a>`
  const urlAttrs = 'type="url" inputmode="url" placeholder="https://…" required maxlength="2048" autocomplete="off" spellcheck="false" autocapitalize="none"'
  const matches = (p) => view && p?.id === view.id && p.role === view.role
  const dialog = () => globalThis.document?.querySelector('#dialog')
  dialog()?.addEventListener('close', () => {
    if (!view || dialog().open) return
    delete view.preview
    delete view.manage
    delete view.greenSetup
    delete view.editSchedule
    delete view.editPrep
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

  function results({ jobs, query, checked, failed, coverage, scanIssue, retryAt }, scheduled = false) {
    const status = failed ? 'Couldn’t check this board.' : jobs.length ?
      jobs.length + (jobs.length === 1 ? ' job found' : ' jobs found') :
      coverage?.complete === false ? 'No matches in the results available.' : 'No jobs found. Try a different search.'
    return `<div class="board-results">${scheduled ? '' : `<strong role="status">${status}</strong>
      <p>${query ? 'Filter · ' + h(query) : 'All jobs'} · ${h(checkedAt(checked))}</p>`}
      ${coverageNote(coverage)}
      ${failed ? `<p>${h(scanIssue || 'The latest check did not finish.')}
        ${jobs.length ? 'Showing earlier matches.' : ''}${retryAt ? ' Automatic retry ' + h(checkedAt(retryAt)) + '.' : ''}</p>` : ''}
      ${jobs.map((job) => `<article class="row between">
        <div><h3>${link(job.url, job.title || 'View posting')}</h3>
        <p>${h([job.company, job.location].filter(Boolean).join(' · '))}</p></div>
        ${btn(scheduled ? 'match' : 'import', 'Add to Applications', job.url)}
      </article>`).join('')}</div>`
  }

  const scheduled = (board) => board.watch || board.prep
  const searchMode = () => view.mode === 'auto' && view.autoSearches === true
  const autoPrep = row => view.canSubmit && (row.workday || row.greenhouse || workdayBoard(row.url) ||
    /^https:\/\/(?:(?:job-)?boards\.greenhouse\.io|jobs\.ashbyhq\.com)\//i.test(row.url))
  const armed = (row) => view.rules.find(rule => rule.id === row.id && rule.state === 'armed')

  function timeZoneSelect(schedule) {
    const zone = schedule?.zone || Intl.DateTimeFormat().resolvedOptions().timeZone || ''
    const zones = new Set([zone, 'UTC', ...(Intl.supportedValuesOf?.('timeZone') || [])])
    return `<label>Time zone<select name="zone" required>
        ${[...zones].map((item) => `<option value="${h(item)}">${h(item?.replaceAll('_', ' ') || 'Choose a time zone')}</option>`).join('')}
      </select></label>`
  }

  function scanFields(schedule) {
    // Only prefill two times for new schedules. A saved single scan stays single.
    return `${timeZoneSelect(schedule)}
      ${field('Scan every day at', 'scan', schedule?.scan || '09:00', 'type="time" required')}
      <div>${field('Second daily scan (optional)', 'secondScan', schedule ? schedule.secondScan || '' : '17:00', 'type="time"')}
        <p>Leave at least 2 hours between scans, including overnight. Clear the second time to scan once a day.</p></div>`
  }

  function deliveryField(schedule, name, auto) {
    const value = schedule?.[name] || ''
    return `<div>${field(auto ? 'Auto-apply later (optional)' : 'Save drafts later (optional)',
      name, value, 'type="time"')}
      <p>${auto ? 'Apply' : 'Save drafts'} after each scan by default. If you choose a time, we’ll use its next occurrence, even overnight.</p></div>`
  }

  function editPreparation(row, query) {
    view.editPrep = row.id
    const prep = row.prep
    const auto = view.mode === 'auto' && autoPrep(row)
    const hint = row.deliveryState === 'paused' ? 'This board stays paused. You can still search and save jobs.' :
      view.role === 'manager' && !view.canSubmit && row.deliveryState === 'active' ?
        'Changing this schedule puts it in draft mode. The applicant can include the new schedule in Auto-apply.' :
      searchMode() && auto ? 'Auto-apply sends eligible matches using these keywords and locations.' :
      auto ? 'Your current settings apply. Enable Auto-apply for your searches in Job boards to include this schedule.' :
      'Matching jobs are saved to Applications as drafts.'
    return modal(auto ? 'Daily schedule' : 'Scheduled drafts', `<form class="board-modal board-schedule stack" data-action="board-prepare">
      ${keyField(row.id)}
      <div><strong>${h(row.name)}</strong><p>${h(hint)}</p></div>
      <div>${field('Job keywords', 'query', prep?.query ?? query, 'type="search" required maxlength="100" placeholder="Technical writer" autocomplete="off"')}
        <p>Every word must match. Use job keywords only.</p></div>
      <div>${field('Locations (optional)', 'location', prep?.location, 'maxlength="160" placeholder="Remote, Boston" autocomplete="off"')}
        <p>Separate places with commas. Any one can match. Leave blank for all locations.</p></div>
      ${scanFields(prep)}
      ${deliveryField(prep, 'draft', auto)}
      ${submit(auto ? 'Save daily schedule' : 'Save draft schedule')}
    </form>`)
  }

  function editSchedule(row, query) {
    view.editSchedule = row.id
    const schedule = row.watch?.schedule
    return modal('Daily schedule', `<form class="board-modal board-schedule stack" data-action="board-schedule">
      ${keyField(row.id)}
      <strong>${h(row.name)}</strong>
      ${field('Filter jobs (optional)', 'query', query, 'type="search" maxlength="160" placeholder="Job title or keyword" autocomplete="off"')}
      ${scanFields(schedule)}
      ${row.canArm ? `${deliveryField(schedule, 'apply', true)}
        <p>${searchMode() ? 'Use keywords to apply to eligible matches. Leave keywords blank to scan only. Paused boards stay paused.' :
          'Auto-apply follows your profile settings in Job boards.'}</p>` : '<p>We’ll scan for matches. Finish applications on the employer’s site.</p>'}
      ${!searchMode() && armed(row) ? '<p>Changing this schedule turns off its existing individual rule.</p>' : ''}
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
      ${Object.hasOwn(schedule, 'draft') ? `<div><small>${auto ? 'Auto-apply' : 'Save draft'}</small>
        <strong>${draft ? h(clock(draft)) : 'After each scan'}</strong>${next(watch.nextDraft, !!secondScan)}</div>` : ''}
      <span>Daily · ${h(zone.replaceAll('_', ' '))}</span></div>`
  }

  function scheduleHint(row) {
    if (row.companyBlock) return ''
    if (searchMode()) return row.deliveryState === 'active' && !row.watch.schedule.apply ?
      'Auto-apply runs after each scan.' : ''
    const rule = armed(row)
    if (rule) return rule.continuous ? 'Auto-apply is on for this board.' : 'One exact match selected.'
    return 'Scanning only.'
  }

  function scheduleChoices(row, owner) {
    if (scheduled(row) || (!owner && row.prep === undefined)) return ''
    const daily = row.prep === null && view.mode === 'auto' && autoPrep(row)
    const recruitee = owner && view.mode === 'auto' && row.canArm
    const prep = row.prep === null ? `<button class="board-watch" type="submit" name="prep" value="setup">${daily ? 'Set daily schedule' : 'Schedule drafts'}</button>` : ''
    if (daily) return prep
    const scans = owner ? `<details class="board-watch" ${recruitee ? 'open' : ''}>
      <summary>${recruitee ? 'Schedule a search' : 'Schedule one or two scans a day'}</summary>
      <p>${recruitee ? (searchMode() ? 'Use the filter above to apply automatically to eligible matches. Leave it blank to scan only.' :
        'Use the filter above to find matching jobs. Your current profile settings apply.') : 'Your team sees the results. These checks only search for jobs.'}</p>
      <div class="row board-actions"><button type="submit" name="watch" value="daily">Set daily schedule</button>
      <button type="submit" name="watch" value="on">Check every 12 hours</button></div>
    </details>` : ''
    return recruitee ? scans : prep + scans
  }

  function matchSummary({ checked, failed, jobs }, daily) {
    return `<summary>${daily ? (daily.secondScan ? 'Twice daily' : 'Daily') : 'Every 12 hours'} · ${checked ?
      `${failed ? 'Check failed · ' : ''}${failed && !jobs.length ? 'Results unavailable' :
        jobs.length + (jobs.length === 1 ? ' match' : ' matches') + (failed ? ' saved' : '')}
        <span>Last checked ${h(checkedAt(checked))}</span>` :
      'Waiting for first scan'}</summary>`
  }

  function scheduledDrafts(row) {
    const { id, prep, workday, greenhouse } = row
    const { query, location, created, canEdit, canStop } = prep
    const auto = view.mode === 'auto' && autoPrep(row)
    const sending = !row.companyBlock && (searchMode() ? activeSearch(row) : workday?.enabled || greenhouse?.enabled)
    return `<div class="board-alerts">
        <strong>${auto || sending ? 'Daily schedule' : 'Scheduled drafts'}</strong>
        <p>${h(query)} · ${h(location || 'All locations')}</p>
        ${dailyTimes(prep, prep, sending)}
        <p>${h(created)} ${created === 1 ? 'application' : 'applications'} prepared in total.</p>
        ${canEdit || canStop ? `<div class="row board-actions">
          ${canEdit ? btn('edit-prep', auto || sending ? 'Edit schedule' : 'Edit draft schedule', id) : ''}
          ${canStop ? btn('unprepare', auto || sending ? 'Stop daily schedule' : 'Stop scheduled drafts', id) : ''}
        </div>` : ''}
      </div>
      <details class="board-watch">${matchSummary(prep, prep)}
        ${prep.jobs.length || prep.failed || prep.coverage ? results(prep, true) : '<p>New matches will appear here.</p>'}
      </details>`
  }

  function checks(row, owner) {
    if (row.prep) return scheduledDrafts(row)
    const watch = row.watch
    if (!watch) return ''
    const daily = watch.schedule
    const hint = daily && scheduleHint(row)
    return `${daily ? dailyTimes(row.companyBlock ? { ...daily, apply: '' } : daily, watch) : ''}${hint ? '<p>' + hint + '</p>' : ''}
      ${daily && owner ? `<div class="row board-actions">${btn('edit', 'Edit schedule', row.id)}${btn('unwatch', 'Stop daily scans', row.id)}</div>` : ''}
      <details class="board-watch">${matchSummary(watch, daily)}
      <p>${watch.query ? 'Filter · ' + h(watch.query) : 'All jobs'}<br>${searchMode() && !row.companyBlock ?
        'Adding a match saves it in Applications. Eligible matches may still apply automatically.' : 'Adding a match saves a draft.'}</p>
      ${!daily && owner ? `<div class="row board-actions">${btn('edit', 'Choose scan times', row.id)}${btn('unwatch', 'Stop 12-hour checks', row.id)}</div>` : ''}
      ${watch.jobs.length || watch.failed || watch.coverage ? results(watch, true) : ''}
    </details>`
  }

  function workdayPanel(row) {
    if (!row.workday) return ''
    const { enabled, status, title, location, matchSchedule } = row.workday
    const progress = workdayStatus.get(status)
    if (!enabled && !progress) return ''
    return `<div class="board-alerts">
      <strong>Workday Auto-apply · ${enabled ? row.companyBlock ? 'On hold' : 'On' : 'Off'}</strong>
      ${matchSchedule ? '<p>Eligible matches from this daily search.</p>' : title && location ? `<p>${h(title)} · ${h(location)}</p>` : ''}
      ${enabled && endDate(row.workday) ? '<p>Until ' + h(endDate(row.workday)) + '</p>' : ''}
      ${progress ? '<p>' + h(progress) + '</p>' : ''}
      ${enabled ? btn('workday-disable', 'Turn off Workday Auto-apply', row.id, 'danger') : ''}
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

  const closedDelivery = status => ['unknown','sent','running','existing','verification','form','blocked'].includes(status)
  const queuedDelivery = status => ['queued','question','missing'].includes(status)
  const greenhouseHosts = ['job-boards.greenhouse.io','boards.greenhouse.io']

  function ghLink(raw, delivery) {
    const clean = publicLink(raw)
    if (!clean) return
    const { hostname, pathname } = new URL(clean)
    const ashby = hostname === 'jobs.ashbyhq.com'
    if (!ashby && !greenhouseHosts.includes(hostname)) return
    const path = pathname.replace(/\/$/, '')
    const match = ashby ? path.match(/^\/([\w-]+)\/([\da-fA-F-]+)(?:\/application)?$/) :
      path.match(/^\/([\w-]+)\/jobs\/(\d+)$/)
    if (!match || !boardSegments.get(':board').test(match[1]) ||
        !boardSegments.get(ashby ? ':uuid' : ':number').test(match[2])) return
    const [, board, job] = match
    const url = ashby ? 'https://jobs.ashbyhq.com/' + board + '/' + job :
      'https://job-boards.greenhouse.io/' + board + '/jobs/' + job
    const posting = { url, provider: ashby ? 'Ashby' : 'Greenhouse', block: delivery?.companyBlock }
    // An active one-job approval stays independent of pauses on searches.
    if (posting.block || queuedDelivery(delivery?.status) || closedDelivery(delivery?.status)) return posting
    // An imported draft might have neither a search grant nor a queue entry.
    const key = board.toLowerCase().replace(/[^a-z0-9]/g, '')
    posting.block = view.companyRules?.companies?.find(company => company.key === key)?.block
    if (!posting.block && view.boards?.some(row => {
      if (row.deliveryState !== 'paused') return false
      const boardURL = new URL(row.url)
      if (ashby ? boardURL.hostname !== hostname : !greenhouseHosts.includes(boardURL.hostname)) return false
      const slug = boardURL.pathname === '/embed/job_board' ? boardURL.searchParams.get('for') : boardURL.pathname.split('/')[1]
      return slug?.toLowerCase() === board.toLowerCase()
    })) posting.block = 'paused'
    return posting
  }
  function jobApproval(p, id, application, team) {
    if (!matches(p) || p.role !== 'owner' || !p.canSubmit ||
        application?.status !== 'Draft' || team.jobs?.[id]?.status === 'skipped') return ''
    const gh = view.greenhouse
    const delivery = gh?.jobs?.[id]
    const posting = ghLink(application.url, delivery)
    if (!posting && !delivery) return ''
    const provider = posting?.provider || (delivery.provider === 'ashby' ? 'Ashby' : 'Greenhouse')
    const status = delivery?.status
    const open = team.questions.some(q => q.job === id && q.answer == null)
    const messages = {
      unknown: 'Submission unconfirmed. Check the employer’s records before trying again.',
      sent: provider + ' confirmed submission.',
      running: 'Completing the employer’s form…',
      verification: 'Verification required. Continue on the employer’s website.',
      existing: 'An application already exists. Check with the employer.',
      changed: 'The job or your profile changed. Check the current details.',
      form: 'This form needs a step the browser cannot complete. Open the original posting.',
      unavailable: 'The job could not be reached. Check that it is still open.',
      blocked: 'Submission blocked. Check the posting for the next step.',
      interrupted: 'The browser stopped before submission. You can start again.',
      paused: 'Automatic submission is off for this job.'
    }
    if (closedDelivery(status))
      return '<p role="status">' + h(messages[status]) + '</p>'
    const stop = queuedDelivery(status) ? btn('greenhouse-disable','Stop Auto-apply for this job',id,'subtle') : ''
    if (posting?.block && view.mode === 'auto') return `<div class="board-alerts">
      <strong>${posting.block === 'limited' ? 'Company limit reached' : posting.block === 'board' ? 'Board paused' : 'Auto-apply paused'}</strong>
      ${open ? '<p>This job still needs answers in Questions.</p>' : ''}
      ${gh?.available ? '<p>Applying once keeps the hold or limit in place.</p>' + btn('greenhouse','Review and apply once',id,'subtle') :
        '<p>The private browser is offline. You can still view the original posting and apply manually.</p>'}
      ${stop}</div>`
    if (stop) return `<div class="board-alerts"><strong>${delivery.scheduled === false ? 'Approved for this job only' : 'Auto-apply on'}</strong>
      <p>${open ? 'Waiting for answers in Questions. Auto-apply can resume when the missing details are saved.' :
        gh.available === false ? 'Queued. Waiting for the private browser to come online.' : 'Queued for automatic submission.'}</p>
      ${stop}</div>`
    if (!posting) return ''
    if (!gh?.available) return '<p>' + provider + ' submission is unavailable. You can still save answers.</p>'
    if (view.mode !== 'auto') return '<p>Save drafts only is on. Change it in Job boards to enable Auto-apply.</p>'
    if (provider === 'Ashby') return '<p role="status">' + h(messages[status] ||
      'Ashby Auto-apply covers matches saved by scheduled searches. Check Job boards for delivery status.') + '</p>'
    if (searchMode()) return status && messages[status] ? '<p role="status">' + h(messages[status]) + '</p>' : ''
    return `<div class="board-alerts">${status && messages[status] ? '<p>'+h(messages[status])+'</p>' : ''}
      ${btn('greenhouse','Apply to this job only',id,'subtle')}</div>`
  }

  function greenPanel(row, owner) {
    if (!owner || !row.greenhouse?.enabled) return ''
    return `<div class="board-alerts"><strong>${row.greenhouse.provider === 'ashby' ? 'Ashby' : 'Greenhouse'} Auto-apply · ${row.companyBlock ? 'On hold' : 'On'}</strong>
      <p>Missing answers go to Questions.</p>
      ${btn('greenhouse-stop','Stop automatic submissions',row.id,'danger')}</div>`
  }

  // A one-off application uses the owner's selected file and exact posting.
  function greenSetup(job, application, documents, email, fullName, { url, provider, block }) {
    if (!documents.length || !email) throw Error('Save a contact email and either work history or a résumé PDF in Profile.')
    view.greenSetup = { scope: { job, url, title:application.title.trim() }, email }
    const names = (fullName || '').trim().split(/\s+/)
    return modal('Apply to this job only', `<form class="board-modal stack" autocomplete="off" data-action="board-greenhouse-enable">
      ${keyField(job)}
      <strong>${h(application.title)}</strong>${link(url, application.company || url)}
      <p>Only this posting. ${block ? 'Your pause or limit stays in place. ' : ''}I’ll continue automatically when the required answers are ready.</p>
      ${resumeChoice(documents, 'document', job)}
      ${field('First name','firstName',names[0] || '', 'required maxlength="80"')}
      ${field('Last name','lastName',names.slice(1).join(' '), 'required maxlength="80"')}
      <p>${h(email)} · ${provider} receives your contact details, PDF and relevant answers while filling the form. Verification or unsupported fields can require your help.</p>
      <label class="check"><input type="checkbox" name="approve" required> Allow automatic submission for this job only.</label>
      ${submit('Apply to this job')}</form>`)
  }

  const deliveryRule = row => armed(row) || (row.workday?.enabled && row.workday) ||
    (row.greenhouse?.enabled && row.greenhouse)

  const activeSearch = row => !row.companyBlock &&
    (row.deliveryState === 'active' || (row.deliveryState === 'limited' && deliveryRule(row)))
  const holdLabel = block => block === 'paused' ? 'Company on hold' : 'Company limit reached'
  const limitLabel = ({ limit, days }) => limit + (limit === 1 ? ' application' : ' applications') +
    ' in ' + days + (days === 1 ? ' day' : ' days')

  function applicationControls(p) {
    if (!matches(p) || p.role !== 'owner' || !view.companyRules) return ''
    const rules = view.companyRules
    const paused = rules.companies.filter(c => c.paused)
    const limits = rules.companies.filter(c => c.limit).length
    const summary = [paused.length === 1 ? paused[0].name + ' on hold' : paused.length ? paused.length + ' on hold' : '',
      rules.default.limit ? limitLabel(rules.default) + ' per company' : '',
      limits ? limits + (limits === 1 ? ' custom limit' : ' custom limits') : ''].filter(Boolean)
    return `<details class="card boards company-controls" data-profile="${h(p.id)}">
      <summary>Company holds &amp; limits<small>${h(summary.join(' · ') || 'Choose who to skip or how often to apply')}</small></summary>
      ${companyPanel(true)}</details>`
  }

  // Use the posting's tenant first. A portal such as Ashby hosts many employers.
  function employer(rules, application) {
    if (!rules || !application) return
    const url = postingLink(application.url)
    let identifier = ''
    if (url) {
      const { hostname, pathname } = new URL(url)
      const host = handlerHost(hostname)
      if (host.startsWith(':tenant.')) identifier = hostname.split('.')[0]
      else if (['ashby','greenhouse','lever'].some(provider => boardDomains.get(provider).includes(host))) {
        const slug = pathname.split('/')[1]
        if (boardSegments.get(':board').test(slug) && slug !== 'embed') identifier = slug
      }
    }
    const normalize = value => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')
    const name = application.company?.trim() || ''
    const key = normalize(identifier || name)
    if (!key) return
    let rule = rules.companies.find(c => c.key === key)
    if (!rule && !identifier) {
      const matches = rules.companies.filter(c => normalize(c.name) === key)
      if (matches.length === 1) rule = matches[0]
    }
    return { rule, name:rule?.name || (normalize(name) === key ? name : identifier || name) }
  }

  function jobCompany(p, id, application, approval) {
    if (!matches(p) || p.role !== 'owner') return approval
    const target = employer(view.companyRules,application)
    if (!target) return approval
    const {rule, name} = target
    const cap = rule?.limit ? rule : view.companyRules.default
    const state = rule?.paused ? `<strong>Auto-apply is off for all ${h(name)} jobs</strong>
      <p>Searches continue. You can still apply individually.</p>` : ''
    const limit = cap.limit ? `<p>${h(name)} · ${h(limitLabel(cap))}${rule ? ' · ' + h(rule.used) + ' used' : ''}
      ${rule?.block === 'limited' ? ' · Next opening ' + h(checkedAt(rule.retryAt)) : ''}</p>` : ''
    const controls = `<div class="row">
      ${rule?.paused ? '' : btn('company-hold','Don’t auto-apply to ' + name,id)}
      ${btn('company-job',rule?.paused ? 'Edit hold & limits' : cap.limit ? 'Edit company limit' : 'Set company limit',id,'subtle')}
    </div>`
    return `<div class="job-company">${state}${limit}${controls}${approval}</div>`
  }

  function companyPanel(compact = false) {
    const rules = view.companyRules
    if (!rules) return ''
    const exceptions = rules.companies.filter(c => c.paused || c.limit || c.block)
    const content = `<div class="row between">${compact ? '' : '<h2>Company controls</h2>'}${btn('company', 'Add company')}</div>
      <p>Skip automatic applications to specific employers. Their jobs stay available for review.</p>
      <div class="row between"><strong>${rules.default.limit ? h(limitLabel(rules.default)) + ' per company' :
        'No default limit'}</strong>${btn('company-default', rules.default.limit ? 'Edit default limit' : 'Set default limit')}</div>
      ${exceptions.map(c => {
        const cap = c.limit ? c : rules.default
        return `<div class="board-results">
          <div class="row between"><strong>${h(c.name)}</strong>${btn('company', 'Edit', c.key)}</div>
          ${c.block ? '<p><strong>' + holdLabel(c.block) + '</strong></p>' : ''}
          ${cap.limit ? '<p>' + h(limitLabel(cap)) + ' · ' + h(c.used) + ' used' +
            (c.block === 'limited' ? ' · Next opening ' + h(checkedAt(c.retryAt)) : '') + '</p>' : ''}
        </div>`
      }).join('')}`
    return compact ? content : `<section class="card boards">${content}</section>`
  }

  function companySetup(key, general, preset = '', hold = false) {
    const rules = view.companyRules
    const item = general ? rules?.default : rules?.companies.find(c => c.key === key)
    if (!rules || (key && !item)) throw Error('Refresh Job boards and choose a company.')
    const numeric = 'type="number" min="1" step="1" inputmode="numeric" placeholder="Optional"'
    return modal(general ? 'Default limit per company' : 'Company settings',
      `<form class="board-modal stack" data-action="board-company-save" autocomplete="off">
        ${keyField(key || '')}<input type="hidden" name="scope" value="${general ? 'default' : 'company'}">
        ${general ? '<p>This limit applies separately to each employer unless you set a different limit for that company.</p>' : `
          ${item ? `<strong>${h(item.name)}</strong><p>Board identifier · ${h(key)}</p>` :
            field('Company name or board identifier', 'name', preset, 'required maxlength="100" placeholder="Company name"')}
          <label class="check"><input type="checkbox" name="paused"${item?.paused || hold ? ' checked' : ''}> Don’t auto-apply to ${h(item?.name || 'this company')}</label>
          <p>${item?.paused ? 'Clear the checkbox and save to lift the company hold. Eligible queued jobs can resume.' :
            'Searches continue while the company is on hold. You can still choose individual jobs.'}</p>
          <p>Applies across sites using the same board identifier. Add separate entries for different identifiers.</p>`}
        <strong>${general ? 'Limit for each company' : 'Limit for this company'}</strong>
        <div class="row">${field('Applications', 'limit', item?.limit, numeric)}${field('Days', 'days', item?.days, numeric)}</div>
        <p>Each recorded application counts for the number of days you choose. This includes manual applications and unconfirmed sends.</p>
        <p>${general ? 'Clear both fields for no default limit.' :
          'Leave both fields blank to use ' + (rules.default.limit ? 'the default of ' + h(limitLabel(rules.default)) : 'no limit') + '. The hold is separate.'}</p>
        ${submit(general ? 'Save default limit' : 'Save company settings')}
      </form>`)
  }
  const deliveryLabels = new Map([
    ['active', 'Auto-apply on'], ['paused', 'Auto-apply paused'], ['unsupported', 'Search only'],
    ['keywords', 'Add keywords'], ['login', 'Login needed'], ['profile', 'Complete your profile'],
    ['inactive', 'No active search'], ['scheduled', 'Scheduled'], ['unavailable', 'Auto-apply unavailable'],
    ['limited', 'Individual settings'], ['draft', 'Drafts only'], ['attention', 'Needs attention'],
    ['manager', 'Manager schedule · drafts only'],
    ['question', 'Waiting for answers'], ['questions', 'Waiting for answers'], ['missing', 'Missing details'],
    ['blocked', 'Submission blocked'], ['verification', 'Verification required'], ['unknown', 'Check receipt'],
  ])
  function deliveryPanel(row) {
    if (row.companyBlock) return `<div class="board-alerts board-delivery">
      <div><strong>${holdLabel(row.companyBlock)}</strong>
        <p>${row.deliveryState === 'paused' ? 'This board is also paused. Resuming the board keeps the company setting.' :
          'New matches stay available for review.'}</p></div>
      ${row.deliveryState === 'paused' ? btn('resume-auto', 'Resume board only', row.id) :
        scheduled(row) ? btn('pause-auto', 'Pause board too', row.id) : ''}
    </div>`
    const workday = row.workday?.status
    const lastResult = armed(row)?.lastResult
    const missing = ['question','questions','missing'].includes(row.deliveryState) ||
      (['active','attention'].includes(row.deliveryState) && (workday === 'question' || lastResult === 'question'))
    const blocked = ['attention', 'active'].includes(row.deliveryState) &&
      (workday === 'form' || lastResult === 'manual')
    const label = missing ? 'Waiting for answers' : blocked ? 'Submission blocked' : deliveryLabels.get(row.deliveryState)
    if (!label && !row.deliveryDetail) return ''
    const paused = row.deliveryState === 'paused'
    const rule = row.deliveryState === 'limited' && deliveryRule(row)
    const scope = rule && [rule.matchSchedule ? rule.query : rule.title, rule.location,
      rule.tailor ? 'Tailored résumé' : 'Fixed PDF', rule.file,
      endDate(rule) ? 'Until ' + endDate(rule) : ''].filter(Boolean).join(' · ')
    const progress = workday && !['idle','ready','expired'].includes(workday) && workdayStatus.get(workday)
    const canPause = scheduled(row) && label && !['unsupported', 'draft', 'inactive'].includes(row.deliveryState)
    return `<div class="board-alerts board-delivery">
      <div>${label ? '<strong>' + h(label) + '</strong>' : ''}
        ${row.deliveryDetail ? '<p>' + h(row.deliveryDetail) + '</p>' : ''}
        ${scope ? '<p>' + h(scope) + '</p>' : ''}
        ${progress ? '<p>' + h(progress) + '</p>' : ''}
        ${missing ? button('page', 'Answer in Questions', 'Questions') :
          row.deliveryState === 'profile' ? button('page', 'Open Profile', 'Profile') :
          row.deliveryState === 'login' ? btn('manage', 'Save login', row.id) : ''}</div>
      ${paused ? btn('resume-auto', 'Resume Auto-apply', row.id) :
        canPause ? btn('pause-auto', 'Pause Auto-apply', row.id) : ''}
    </div>`
  }

  function board(row, owner, editor) {
    const scan = view.scan?.id === row.id ? view.scan : null
    const host = new URL(row.url).hostname
    const delivery = deliveryRule(row)
    return `<article class="board-item">
      <div class="board-meta"><h3>${link(row.url, row.name)}</h3>
        ${owner ? btn('manage', 'Manage', row.id) : ''}
        <p>${h(host)}${owner && row.connected ? ' · Login saved' : ''}</p>
        ${!row.companyBlock && !searchMode() && owner && scheduled(row) ? `<strong>${delivery ? 'Auto-apply · ' + (delivery.tailor ? 'Tailored résumé' : 'Fixed PDF') :
          'Search only' + (row.canArm || row.workday || row.greenhouse ? '' : ' · Auto-apply unavailable on this site')}</strong>` : ''}</div>
      ${owner && searchMode() ? deliveryPanel(row) : row.companyBlock ? '<strong>' + holdLabel(row.companyBlock) + '</strong>' : ''}
      ${owner && row.companyKey && view.companyRules ? `<div class="row board-actions">
        ${btn('company', 'Company settings', row.companyKey, 'subtle')}</div>` : ''}
      ${!editor ? '' : !row.canScan ? '<p>Open this site to browse jobs. You can paste a posting link above.</p>' : `
        <form class="board-form" data-action="board-scan">${keyField(row.id)}
          ${field('Filter jobs (optional)', 'query', scan?.query ?? scheduled(row)?.query, 'type="search" maxlength="160" placeholder="Job title or keyword" autocomplete="off"')}
          ${submit('Check for jobs')}
          ${scheduleChoices(row, owner)}
        </form>
        ${host.endsWith('.myworkdayjobs.com') ? '<p>Workday receives your search terms. Use job keywords only.</p>' : ''}
        ${checks(row, owner)}
        ${scan ? results(scan) : ''}`}
      ${searchMode() ? '' : workdayPanel(row) + greenPanel(row, owner)}
    </article>`
  }

  function ruleStatus(rule) {
    const row = view.boards.find((entry) => entry.id === rule.id)
    const status = {
      armed: rule.continuous ? 'Recruitee Auto-apply · On' : 'Waiting for one exact match', pending: 'Submission in progress', sent: 'Application sent',
      unknown: 'Delivery unconfirmed. Check with the employer before applying again.',
      rejected: 'The employer’s form rejected the application.', stopped: 'Recruitee Auto-apply · Off', expired: 'Individual rule ended',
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
      <strong role="status">${rule.state === 'armed' && row?.companyBlock ? holdLabel(row.companyBlock) : h(status)}</strong>
      <p>${row ? h(new URL(row.url).hostname) + '<br>' : ''}${rule.matchSchedule ? 'Search · ' + h(rule.query) : h(rule.title) + ' · ' + h(rule.location)}<br>${h(rule.file)}</p>
      ${rule.state === 'armed' ? `${row?.watch?.schedule ? dailyTimes(row.watch.schedule) : ''}
        <p>${rule.continuous ? 'Applies to eligible matches from this search.' :
          'One matching application' + (endDate(rule) ? ' until ' + h(endDate(rule)) : '') + '.'}</p>
        ${rule.direct && !row?.companyBlock ? (rule.workspaceLinks ? '<p>Matching links from you or an authorized manager can apply immediately in this app and Telegram.</p>' : '<p>Immediate links are enabled for Telegram only.</p>') : ''}
        ${btn('disarm', rule.continuous ? 'Turn off Recruitee Auto-apply' : 'Cancel individual rule', rule.id, 'danger')}` : ''}
      ${rule.reason || (rule.state === 'armed' && progress) ? `<p>${h(rule.reason || progress)}</p>` : ''}
      ${url ? link(url, 'View posting') : ''}
    </div>`
  }

  function modePanel(owner) {
    const auto = view.mode === 'auto'
    const global = searchMode()
    const active = view.boards.filter(activeSearch).length
    const total = view.boards.filter(scheduled).length
    const count = active + ' of ' + total + (total === 1 ? ' search' : ' searches') + ' set to apply'
    const include = global && view.boards.some(row => row.deliveryState === 'manager')
    const legacy = auto && !global
    return `<section class="card boards">
      <div class="row between"><h2>Application mode</h2>
      ${owner && !legacy ? `<div role="group" aria-label="Application mode" class="board-mode">
        ${global ? '<span aria-current="true">Auto-apply</span>' : btn('mode', 'Auto-apply', 'auto')}
        ${global ? btn('mode', 'Save drafts only', 'draft') : '<span aria-current="true">Save drafts only</span>'}
      </div>` : `<span class="tag">${legacy ? 'Individual settings' : global ? 'Auto-apply' : 'Save drafts only'}</span>`}</div>
      ${!auto ? '<p>Automatic submissions are off. Saved jobs stay in Applications.</p>' :
        legacy ? '<p>Only previously approved jobs and searches can apply automatically.</p>' :
        total && view.role !== 'viewer' ? '<p><strong>' + count + '</strong></p>' : ''}
      ${owner ? `<p>Auto-apply covers eligible existing and future matches from supported scheduled searches. Employers receive your contact details, saved answers and a résumé tailored from your current Career history or your latest general PDF. Existing rules keep their settings.</p>
        ${!global || include ? '<p>This includes current schedules set up by a manager. Your manager’s permissions stay the same.</p>' : ''}
        ${include ? btn('mode', 'Include current manager searches', 'auto', 'primary') : ''}
        ${(!global || include) && view.alertsEnabled === false ?
          btn('mode', 'Enable Auto-apply and Telegram alerts', 'auto-alerts', 'primary') : ''}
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
    return `${modePanel(owner)}${owner ? companyPanel() : ''}${composer || (editor ? `<section class="card boards board-paste">
      <div class="row between"><h2>Paste a job link</h2>${btn('help', 'Help', '', 'subtle')}</div>
      <form class="board-form" data-action="board-preview">
        ${field('Public posting URL for ' + p.name, 'url', view.url, urlAttrs)}${submit('Preview job')}
      </form>
      <p>Use a public link, including Workday or LinkedIn. If the preview fails, save just the link for review.</p>
    </section>` : '')}
    <section class="card boards">
      <div class="row between"><h2>Saved boards</h2>${editor ? btn('new', '+ Add board') : ''}</div>
      ${editor && p.telegram?.enabled && deliveryEnabled ? `<div class="board-alerts">
        ${(view.alertsEnabled ?? p.telegram.alerts) ? '<strong>Telegram alerts on</strong><p>Watch for new matches and questions. Reply to a question alert in Telegram or open Questions to answer privately.</p>' :
          `<p>Get new matches and questions for ${h(p.name)} in Telegram.</p>${button('tg-notify', 'Turn on bot alerts')}`}
      </div>` : ''}
      ${editor ? `<p>Scheduled boards · ${view.boards.filter(scheduled).length}</p>
        <p>Manual and scheduled checks reuse public results for at least 2 hours across profiles. On filtered boards, similar searches share results.</p>` : ''}
      ${view.boards.some(scheduled) ? btn('load', 'Refresh results', '', 'subtle') : ''}
      ${view.boards.map((row) => board(row, owner, editor)).join('') || `<p>${editor ?
        'Save a company’s careers page here to find jobs again.' : 'No boards saved yet.'}</p>`}
    </section>`
  }

  function help() {
    return modal('How to add a job', `<ol class="board-modal board-steps">
      <li><strong>Auto-apply.</strong> One profile setting covers existing and future matches from supported scheduled searches. Pause a single board to keep finding jobs without sending. Choose Save drafts only to stop automatic submissions.</li>
      <li><strong>Ashby, Greenhouse and Workday.</strong> Auto-apply can send eligible matches after each scan or at a later time you choose. Matching drafts from earlier Ashby and Greenhouse schedules can continue. For Workday, save your private login under Manage. The employer may save details while filling in the form.</li>
      <li><strong>Recruitee.</strong> Enter keywords and check every 12 hours or schedule daily scans. Auto-apply runs after a scan unless you set a later time.</li>
      <li><strong>Fill in missing details.</strong> Open Questions or choose Turn on bot alerts and reply in Telegram. Finish unsupported forms on the employer’s site.</li>
      <li><strong>Send a link to the bot.</strong> Send a public posting and name the applicant if you manage several profiles. Eligible matches can apply automatically. Check /drafts and /questions for missing details.</li>
      <li><strong>Find a posting.</strong> Paste a public link and tap Preview job. Check for jobs also works on saved Greenhouse, Workday, Ashby, Lever and Recruitee boards.</li>
      <li><strong>Save the job.</strong> Tap Add to Applications or Save link for review if the preview is unavailable. You can add details later.</li>
      <li><strong>Get help.</strong> Open Applications to see who handles each job. You can ask your manager for help. If you have several managers, choose Assign manager first. Check Questions for replies and missing details.</li>
      ${view.boards.some((row) => row.prep !== undefined) ? '<li><strong>Schedule drafts.</strong> Choose Save drafts only to keep scheduled matches in Applications without sending them.</li>' : ''}
      <li><strong>Schedule scans.</strong> New schedules start with two daily scans. Clear the second time to scan once. Choose a later delivery time only if you want to wait.</li>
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
    const automatic = view?.mode === 'auto' && view.autoSearches
    const request = preparationRequest(team, job, uid)
    if (request) {
      const person = team.members.find((m) => m.id === request.recipient)
      return `<div class="routing">
        ${button('team-prepare', automatic ? 'Ask ' + person.name + ' for help (optional)' : 'Ask ' + person.name + ' to prepare this application',
          JSON.stringify([job, person.id]), automatic ? 'subtle' : 'primary')}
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
    if (automatic) return ''
    if ((!route || route.manager === uid) && team.members.length > 1 &&
        team.members.some((m) => m.id === uid && m.role === 'owner'))
      return '<p>Choose Assign manager to pick who prepares this application.</p>'
    if (route?.manager === uid && team.members.some((m) => m.id === uid && m.role === 'manager'))
      return '<p>You handle this draft. Use Ask a question for missing applicant details.</p>'
    return ''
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
      for (const { id, name, url, connected, canScan, canArm, watch, prep, workday, greenhouse, deliveryState, deliveryDetail, companyKey, companyBlock } of result.boards) {
        const safe = publicLink(url)
        if (!safe) continue
        const row = { id, name, url: safe, connected: p.role === 'owner' && connected, canScan, canArm: canArm === true && p.canSubmit === true }
        row.companyKey = companyKey
        row.companyBlock = companyBlock
        if (p.role === 'owner' || (p.role === 'manager' && deliveryState === 'active')) {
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
        if (p.role === 'owner' && greenhouse) row.greenhouse = {
          provider:greenhouse.provider === 'ashby' ? 'ashby' : 'greenhouse',
          available:greenhouse.available === true, enabled:greenhouse.enabled === true, tailor:greenhouse.tailor === true
        }
        if (canScan && !watch && prep !== undefined && p.role !== 'viewer') {
          if (prep === null) row.prep = null
          else {
            const { query, location, scan, secondScan, draft, zone, checked, failed, jobs, nextScan, nextDraft, created, canEdit, canStop } = prep
            row.prep = { query, location, scan, secondScan, draft, zone, checked, failed, jobs: listings(jobs), nextScan, nextDraft,
              scanIssue: prep.scanIssue, retryAt: prep.retryAt,
              created, coverage: prep.coverage, canEdit: canEdit === true, canStop: canStop === true }
          }
        }
        boards.push(row)
      }
      view = { id: p.id, role: p.role, boards, mode: result.mode, canSubmit: p.canSubmit === true,
        companyRules: p.role === 'owner' ? result.companyRules : null,
        alertsEnabled: typeof result.alertsEnabled === 'boolean' ? result.alertsEnabled : undefined,
        autoSearches: result.autoSearches === true, greenhouse:result.greenhouse,
        links: Array.isArray(result.links) ? result.links : [],
        linkImport: result.linkImport === true, linkApply: result.linkApply === true }
      // Older hosts returned only the first Recruitee rule.
      view.rules = p.role !== 'owner' ? [] : Array.isArray(result.rules) ? result.rules : result.rule ? [result.rule] : []
      if (p.role !== 'viewer') view.activeSearches = boards.filter(activeSearch).length
      if (body.op === 'mode' && body.mode === 'auto' && !searchMode())
        message = 'The host did not confirm Auto-apply for your searches. Check Application mode.'
      else if (body.op === 'mode' && body.mode === 'auto') {
        const total = boards.filter(scheduled).length
        message = total ? boards.filter(activeSearch).length + ' of ' + total + ' set to apply. See Job boards for details.' :
          'Auto-apply is on. Add a scheduled search in Job boards.'
        if (body.enableAlerts) message += view.alertsEnabled ? ' Telegram alerts are on.' : ' Check your alerts in Sharing.'
      }
      if (searchMode() && ['watch', 'prepare'].includes(body.op)) {
        const saved = boards.find(board => board.id === body.id)
        const status = saved?.companyBlock ? holdLabel(saved.companyBlock) : deliveryLabels.get(saved?.deliveryState)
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
      if (!row?.prep?.canEdit) throw Error('You can only edit your own schedule.')
      return editPreparation(row)
    }
    if (action === 'board-prepare') {
      if (!row?.canScan || view.editPrep !== row.id || (row.prep !== null && !row.prep?.canEdit))
        throw Error('Reopen the schedule for this board.')
      return refresh({ op: 'prepare', id: row.id, ...draftSchedule(data) }, 'Daily schedule saved.')
    }
    if (action === 'board-unprepare') {
      if (!row?.prep?.canStop) throw Error('You do not have permission to stop this schedule.')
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
    if (action === 'board-company-hold' || action === 'board-company-job') {
      const target = employer(view.companyRules,applications[data.key])
      if (!target) throw Error('Refresh Applications to check this employer.')
      const hold = action === 'board-company-hold'
      if (hold && target.rule) {
        return refresh({op:'company-rule',scope:'company',key:target.rule.key,paused:true,holdOnly:true,
          limit:target.rule.limit,days:target.rule.days},target.name + ' is on hold. Searches continue.')
      }
      return companySetup(target.rule?.key || '',false,target.name,hold)
    }
    if (action === 'board-company' || action === 'board-company-default')
      return companySetup(data.key, action === 'board-company-default')
    if (action === 'board-company-save') {
      const paused = data.paused === 'on'
      const limit = data.limit ? Number(data.limit) : null
      const days = data.days ? Number(data.days) : null
      if ((limit !== null || days !== null) && ![limit, days].every(n => Number.isSafeInteger(n) && n > 0))
        throw Error('Enter whole numbers for both applications and days, or clear both.')
      if (!paused && !limit && !data.key && data.scope === 'company')
        throw Error('Choose a hold or a limit for this company.')
      return refresh({ op: 'company-rule', scope: data.scope, key: data.key, name: data.name, paused, limit, days },
        paused ? 'Company on hold. Searches continue.' : data.scope === 'default' ?
          (limit ? 'Default company limit saved.' : 'Default company limit removed.') : 'Company settings saved.')
    }
    if (searchMode() && ['board-greenhouse-search',
        'board-workday-setup', 'board-workday-enable', 'board-arm', 'board-plan', 'board-preapprove'].includes(action))
      throw Error('Auto-apply is already on for your searches.')
    if (action === 'board-pause-auto' || action === 'board-resume-auto') {
      if (!searchMode() || !row) throw Error('Refresh Job boards to check Auto-apply.')
      const pause = action === 'board-pause-auto'
      return refresh({ op: pause ? 'pause-auto' : 'resume-auto', id: row.id },
        pause ? 'Auto-apply paused for this board.' : row.companyBlock ?
          'Board resumed. Company settings still apply.' : 'Auto-apply resumed for this board.')
    }
    if (action.startsWith('board-greenhouse')) {
      if (action === 'board-greenhouse-disable' || action === 'board-greenhouse-stop')
        return refresh({op:'greenhouse-disable', ...(action.endsWith('-stop') ? {board:data.key} : {job:data.key})},
          'Automatic submission stopped. Previously sent information stays with the employer.')
      if (!p.canSubmit || !p.telegram?.enabled) throw Error('Connect the applicant to Telegram first.')
      const application = applications[data.key]
      const delivery = view.greenhouse?.jobs?.[data.key]
      const posting = ghLink(application?.url, delivery)
      if (view.mode !== 'auto' || !view.greenhouse?.available || !posting || !application.title?.trim() ||
          application.status !== 'Draft' || team?.jobs?.[data.key]?.status === 'skipped' || closedDelivery(delivery?.status) ||
          (!posting.block && (queuedDelivery(delivery?.status) || searchMode() || posting.provider === 'Ashby')))
        throw Error('Refresh this application first.')
      if (action === 'board-greenhouse') return greenSetup(data.key,application,documents,email,fullName,posting)
      const setup = view.greenSetup
      if (action !== 'board-greenhouse-enable' || !setup || data.key !== setup.scope.job ||
          posting.url !== setup.scope.url || application.title.trim() !== setup.scope.title ||
          setup.email !== email || data.approve !== 'on' || !documents.some(d => d.id === data.document))
        throw Error('Reopen Auto-apply to check your job and résumé.')
      if (!exactValue(data.firstName,80) || !exactValue(data.lastName,80)) throw Error('Enter your first and last names.')
      return refresh({op:'greenhouse-enable',...setup.scope,document:data.document,tailor:data.fixedPdf !== 'on',firstName:data.firstName.trim(),
        lastName:data.lastName.trim(),approve:true},'Approved for this job only.')
    }
    if (action === 'board-workday-disable') {
      if (p.telegram?.enabled !== true || !row?.workday?.enabled) throw Error('Refresh this board to check the current approval.')
      return refresh({ op: 'workday-disable', id: row.id }, 'Workday Auto-apply is off. Workday may retain details already sent.')
    }
    if (action === 'board-edit' && row?.watch) return editSchedule(row, row.watch.query)
    if (action === 'board-schedule') {
      if (!row?.canScan || row.prep || view.editSchedule !== row.id) throw Error('Reopen the schedule for this board.')
      const query = (data.query || '').trim()
      if (query.length > 160) throw Error('Use a shorter search.')
      const schedule = dailySchedule(data, row.canArm)
      return refresh({ op: 'watch', id: row.id, query, schedule, expectedVersion: row.watch?.version || null }, 'Daily schedule saved.')
    }
    if (action === 'board-disarm' && row && armed(row))
      return refresh({ op: 'disarm', id: data.key }, 'Recruitee Auto-apply is off.')
    if (action === 'board-unwatch' && row?.watch) {
      return refresh({ op: 'unwatch', id: row.id, expectedVersion: row.watch.version || null },
        row.watch.schedule ? 'Daily scans stopped.' : '12-hour checks stopped.')
    }
    if (action === 'board-mode' && data.key === 'draft') return refresh({ op: 'mode', mode: 'draft' }, 'Automatic submissions are off.')
    if (action === 'board-mode' && ['auto','auto-alerts'].includes(data.key))
      return refresh({ op: 'mode', mode: 'auto', autoSearches: true, ...(data.key === 'auto-alerts' && { enableAlerts: true }) })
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
  return { show, run, clear, prefill, nextStep, catalog, jobApproval, applicationControls, jobCompany }
}
