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
  first.zone === second.zone && first.scan === second.scan && first.apply === second.apply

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
  const apply = data.slot === 'on' ? data.apply : ''
  if (data.slot === 'on') {
    if (!canArm) throw Error('This board only supports scheduled scans.')
    if (!Number.isFinite(minutes(apply)) || minutes(apply) < minutes(scan) + 5)
      throw Error('Choose an Auto-send time at least 5 minutes after the scan on the same day.')
  }
  return { zone, scan, apply }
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
    throw Error('Choose a draft time at least 5 minutes after the scan on the same day.')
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
    if (!target.matches('.board-schedule [name="slot"]')) return
    const section = target.form.querySelector('.board-slot-time')
    section.hidden = !target.checked
    section.querySelector('input').disabled = !target.checked
  })
  dialog()?.addEventListener('close', () => {
    if (!view || dialog().open) return
    delete view.preview
    delete view.manage
    delete view.confirmAuto
    delete view.setup
    delete view.plan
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

  function results({ jobs, query, checked, failed }, scheduled = false) {
    const status = failed ? 'Couldn’t check this board.' : jobs.length ?
      jobs.length + (jobs.length === 1 ? ' job found' : ' jobs found') : 'No jobs found. Try a different search.'
    return `<div class="board-results">${scheduled ? '' : `<strong role="status">${status}</strong>
      <p>${query ? 'Filter · ' + h(query) : 'All jobs'} · ${h(checkedAt(checked))}</p>`}
      ${failed ? `<p>${jobs.length ? 'These matches are from a previous check.' : 'Open the board to browse jobs or try again later.'}</p>` : ''}
      ${jobs.map((job) => `<article class="row between">
        <div><h3>${link(job.url, job.title || 'View posting')}</h3>
        <p>${h([job.company, job.location].filter(Boolean).join(' · '))}</p></div>
        ${btn(scheduled ? 'match' : 'import', 'Add to Applications', job.url)}
      </article>`).join('')}</div>`
  }

  const scheduled = (board) => board.watch || board.prep
  const watchLimit = () => view.boards.filter(scheduled).length >= 5
  const armed = (row) => view.rule?.id === row.id && view.rule.state === 'armed'
  const canPreapprove = (row) => view.role === 'owner' && view.mode === 'auto' && row?.watch &&
    row.canArm === true && (!row.watch.schedule || row.watch.schedule.apply) && !['armed', 'pending'].includes(view.rule?.state)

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
    return modal('Scheduled drafts', `<form class="board-modal board-schedule stack" data-action="board-prepare">
      ${keyField(row.id)}
      <div><strong>${h(row.name)}</strong>
        <p>Each day, save up to one new matching job to Applications for review. This schedule never submits an application.</p></div>
      <div>${field('Job keywords', 'query', prep?.query ?? query, 'type="search" required maxlength="100" placeholder="Technical writer" autocomplete="off"')}
        <p>Every word must match. Use job keywords only.</p></div>
      <div>${field('Locations (optional)', 'location', prep?.location, 'maxlength="160" placeholder="Remote, Boston" autocomplete="off"')}
        <p>Separate places with commas. Any one can match. Leave blank for all locations.</p></div>
      ${timeZoneSelect(prep)}
      ${field('Scan every day at', 'scan', prep?.scan || '09:00', 'type="time" required')}
      <div>${field('Save draft at', 'draft', prep?.draft || '09:15', 'type="time" required')}
        <p>Choose a time at least 5 minutes after the scan on the same day.</p></div>
      ${submit('Save draft schedule')}
    </form>`)
  }

  function editSchedule(row, query) {
    view.editSchedule = row.id
    const schedule = row.watch?.schedule
    return modal('Daily schedule', `<form class="board-modal board-schedule stack" data-action="board-schedule">
      ${keyField(row.id)}
      <strong>${h(row.name)}</strong>
      ${field('Filter jobs (optional)', 'query', query, 'type="search" maxlength="160" placeholder="Job title or keyword" autocomplete="off"')}
      ${timeZoneSelect(schedule)}
      <div>${field('Scan every day at', 'scan', schedule?.scan || '09:00', 'type="time" required')}
        <p>Scans start within 10 minutes of this time.</p></div>
      ${row.canArm ? `<div class="board-slot">
        <label class="check"><input type="checkbox" name="slot" ${schedule?.apply ? 'checked' : ''}> Set an Auto-send time</label>
        <div class="board-slot-time" ${schedule?.apply ? '' : 'hidden'}>
          ${field('Auto-send at', 'apply', schedule?.apply, 'type="time" required' + (schedule?.apply ? '' : ' disabled'))}
          <p>Pick a time at least 5 minutes later on the same day. Keep Telegram handy for 10 minutes after that time.</p>
        </div>
        <p>Sending requires Auto-send mode and a separate approval for one exact match.</p>
      </div>` : '<p>We’ll scan for matches. Finish applications on the employer’s site.</p>'}
      ${armed(row) ? '<label class="check"><input type="checkbox" name="cancelApproval" required> Cancel my existing preapproval when I save these changes.</label>' : ''}
      ${submit('Save daily schedule')}
    </form>`)
  }

  function dailyTimes(schedule, watch = schedule) {
    const { scan, apply, draft, zone } = schedule
    const next = (seconds) => {
      if (!Number.isSafeInteger(seconds)) return ''
      try {
        return '<span>Next ' + h(new Date(seconds * 1000).toLocaleDateString(undefined,
          { timeZone: zone, month: 'short', day: 'numeric' })) + '</span>'
      } catch {
        // Older WebViews may not recognize a newer IANA zone. Keep its local clock times.
        return ''
      }
    }
    return `<div class="board-times"><div><small>Scan</small><strong>${h(clock(scan))}</strong>${next(watch.nextScan)}</div>
      ${apply ? `<div><small>Auto-send</small><strong>${h(clock(apply))}</strong>${next(watch.nextApply)}</div>` : ''}
      ${draft ? `<div><small>Save draft</small><strong>${h(clock(draft))}</strong>${next(watch.nextDraft)}</div>` : ''}
      <span>Daily · ${h(zone.replaceAll('_', ' '))}</span></div>`
  }

  function scheduleHint(row, owner) {
    if (!row.watch.schedule.apply) return owner && row.canArm && view.mode === 'auto' ?
      'Scanning only. Set an Auto-send time to preapprove a match.' : 'Scanning only.'
    if (!owner) return 'Only the owner can approve a submission for this time.'
    if (armed(row)) return 'One match preapproved. Keep Telegram handy at the Auto-send time.'
    if (view.rule?.state === 'pending') return 'Wait for the current submission to finish before changing the schedule.'
    if (view.rule?.state === 'armed') return 'Another board has the active preapproval.'
    return view.mode === 'auto' ? 'Time reserved. Preapprove one match to allow a submission.' :
      'Time reserved. To allow a submission, enable Auto-send and preapprove one match.'
  }

  function scheduleChoices(row, owner) {
    if (scheduled(row) || (!owner && row.prep === undefined)) return ''
    if (watchLimit()) return '<p class="board-watch">Five boards are already scheduled. Stop one to add another.</p>'
    return `${row.prep === null ? '<button class="board-watch" type="submit" name="prep" value="setup">Schedule drafts</button>' : ''}
      ${owner ? `<details class="board-watch"><summary>Hourly checks or daily schedule</summary>
        <p>Choose when to search using the filter above. Your team sees the results. Scheduling a scan never authorizes an application.</p>
        <div class="row board-actions"><button type="submit" name="watch" value="daily">Set daily schedule</button>
        <button type="submit" name="watch" value="on">Start hourly checks</button></div>
      </details>` : ''}`
  }

  function matchSummary({ checked, failed, jobs }, daily) {
    return `<summary>${daily ? 'Daily' : 'Hourly'} · ${checked ?
      `${failed ? 'Check failed · ' : ''}${jobs.length}${jobs.length === 1 ? ' match' : ' matches'}
        <span>Last checked ${h(checkedAt(checked))}</span>` :
      daily ? 'Waiting for first scan' : 'First check within an hour'}</summary>`
  }

  function scheduledDrafts({ id, prep }) {
    const { query, location, created, canEdit, canStop } = prep
    return `<div class="board-alerts">
        <strong>Scheduled drafts</strong>
        <p>${h(query)} · ${h(location || 'All locations')}</p>
        ${dailyTimes(prep)}
        <p>${h(created)} ${created === 1 ? 'draft' : 'drafts'} saved in total. Up to one new draft a day. No automatic submission.</p>
        ${canEdit || canStop ? `<div class="row board-actions">
          ${canEdit ? btn('edit-prep', 'Edit draft schedule', id) : ''}
          ${canStop ? btn('unprepare', 'Stop scheduled drafts', id) : ''}
        </div>` : ''}
      </div>
      <details class="board-watch">${matchSummary(prep, true)}
        ${prep.jobs.length || prep.failed ? results(prep, true) : '<p>New matches will appear here.</p>'}
      </details>`
  }

  function checks(row, owner) {
    if (row.prep) return scheduledDrafts(row)
    const watch = row.watch
    if (!watch) return ''
    const daily = watch.schedule
    return `${daily ? dailyTimes(daily, watch) + '<p>' + scheduleHint(row, owner) + '</p>' : ''}
      ${daily && owner ? `<div class="row board-actions">${btn('edit', 'Edit schedule', row.id)}${btn('unwatch', 'Stop daily scans', row.id)}</div>` : ''}
      <details class="board-watch">${matchSummary(watch, daily)}
      <p>${watch.query ? 'Filter · ' + h(watch.query) : 'All jobs'}<br>${daily ? '' : 'Next check within an hour. '}Adding a match saves a draft.</p>
      ${!daily && owner ? `<div class="row board-actions">${btn('edit', 'Switch to daily', row.id)}${btn('unwatch', 'Stop hourly checks', row.id)}</div>` : ''}
      ${watch.jobs.length || watch.failed ? results(watch, true) : ''}
    </details>`
  }

  function board(row, owner, editor) {
    const scan = view.scan?.id === row.id ? view.scan : null
    const host = new URL(row.url).hostname
    return `<article class="board-item">
      <div class="board-meta"><h3>${link(row.url, row.name)}</h3>
        ${owner ? btn('manage', 'Manage', row.id) : ''}
        <p>${h(host)}${owner && row.connected ? ' · Login saved' : ''}</p></div>
      ${!editor ? '' : !row.canScan ? '<p>Open this site to browse jobs. You can paste a posting link above.</p>' : `
        <form class="board-form" data-action="board-scan">${keyField(row.id)}
          ${field('Filter jobs (optional)', 'query', scan?.query ?? scheduled(row)?.query, 'type="search" maxlength="160" placeholder="Job title or keyword" autocomplete="off"')}
          ${submit('Check for jobs')}
          ${scheduleChoices(row, owner)}
        </form>
        ${host.endsWith('.myworkdayjobs.com') ? '<p>Workday receives your search terms. Use job keywords only.</p>' : ''}
        ${checks(row, owner)}
        ${canPreapprove(row) ? btn('preapprove', 'Preapprove one match', row.id) : ''}
        ${scan ? results(scan) : ''}`}
    </article>`
  }

  function ruleStatus(rule) {
    const row = view.boards.find((entry) => entry.id === rule.id)
    const status = {
      armed: 'Waiting for one exact match', pending: 'Submission in progress', sent: 'Application sent',
      unknown: 'Delivery unconfirmed. Check with the employer before applying again.',
      rejected: 'The employer’s form rejected the application.', stopped: 'Preapproval stopped', expired: 'Preapproval expired',
    }[rule.state]
    const url = publicLink(rule.url)
    return `<div class="board-results">
      <strong role="status">${h(status)}</strong>
      <p>${row ? h(new URL(row.url).hostname) + '<br>' : ''}${h(rule.title)} · ${h(rule.location)}<br>${h(rule.file)}</p>
      ${rule.state === 'armed' ? `${row?.watch?.schedule ? dailyTimes(row.watch.schedule) : ''}
        <p>Automatic submission authorized until ${h(checkedAt(rule.expires))}. Switching to Draft, stopping scans or changing this schedule cancels unused approval.</p>
        ${btn('disarm', 'Cancel preapproval', rule.id, 'danger')}` : ''}
      ${rule.state === 'stopped' && rule.reason ? `<p>${h(rule.reason)}</p>` : ''}
      ${url ? link(url, 'View posting') : ''}
    </div>`
  }

  function modePanel(owner) {
    const auto = view.mode === 'auto'
    return `<section class="card boards">
      <div class="row between"><h2>Application mode</h2>
      ${owner ? `<div role="group" aria-label="Application mode" class="board-mode">
        ${auto ? btn('mode', 'Draft', 'draft') : '<span aria-current="true">Draft</span>'}
        ${auto ? '<span aria-current="true">Auto-send</span>' : btn('mode', 'Auto-send', 'auto')}
      </div>` : `<span class="tag">${auto ? 'Auto-send' : 'Draft'}</span>`}</div>
      <p>${auto ? 'For eligible Recruitee jobs, the owner can confirm a posting in Applications or preapprove one exact match on a scheduled board.' :
        'Draft keeps jobs in Applications for you and your manager to prepare. Only eligible Recruitee jobs support Auto-send.'}</p>
      <p>Adding a board or saving a job never sends an application.</p>
      ${owner && view.rule ? ruleStatus(view.rule) : ''}
    </section>`
  }

  function show(p, deliveryEnabled) {
    if (!matches(p) || !view.boards) {
      clear()
      return `<section class="card boards"><h2>Job boards</h2>${btn('load', 'Load job boards')}</section>`
    }
    const owner = p.role === 'owner'
    const editor = owner || p.role === 'manager'
    return `${editor ? `<section class="card boards board-paste">
      <div class="row between"><h2>Paste a job link</h2>${btn('help', 'Help', '', 'subtle')}</div>
      <form class="board-form" data-action="board-preview">
        ${field('Public posting URL for ' + p.name, 'url', view.url, urlAttrs)}${submit('Preview job')}
      </form>
      <p>Use a public link, including Workday or LinkedIn. If the preview fails, save just the link for review.</p>
    </section>` : ''}${modePanel(owner)}
    <section class="card boards">
      <div class="row between"><h2>Saved boards</h2>${editor ? btn('new', '+ Add board') : ''}</div>
      ${editor && p.telegram?.enabled && deliveryEnabled ? `<div class="board-alerts">
        ${p.telegram.alerts ? '<strong>Telegram alerts on</strong><p>Watch for new matches and questions. Reply to a question alert in Telegram or open Questions to answer privately.</p>' :
          `<p>Get new matches and questions for ${h(p.name)} in Telegram.</p>${button('tg-notify', 'Turn on bot alerts')}`}
      </div>` : ''}
      ${view.boards.some(scheduled) ? btn('load', 'Refresh results', '', 'subtle') : ''}
      ${view.boards.map((row) => board(row, owner, editor)).join('') || `<p>${editor ?
        'Save a company’s careers page here to find jobs again.' : 'No boards saved yet.'}</p>`}
    </section>`
  }

  function help() {
    return modal('How to add a job', `<ol class="board-modal board-steps">
      <li><strong>Send a link to the bot.</strong> With one linked profile you own, sending a supported public job link directly queues a draft. Send /drafts to check progress. For forwarded links or several profiles, tap Review job and choose the applicant.</li>
      <li><strong>Find a posting.</strong> Paste a public link and tap Preview job. Check for jobs also works on saved Greenhouse, Workday, Ashby, Lever and Recruitee boards.</li>
      <li><strong>Save the job.</strong> Tap Add to Applications or Save link for review if the preview is unavailable. You can add details later.</li>
      <li><strong>Get help.</strong> Open Applications to see who handles each job. You can ask your manager to prepare a draft. If you have several managers, choose Assign manager first. Check Questions for replies and missing details.</li>
      <li><strong>Finish on the employer’s site.</strong> Workday and LinkedIn may require sign-in. A saved draft or a manager’s reply does not submit the application.</li>
      ${view.boards.some((row) => row.prep !== undefined) ? '<li><strong>Schedule drafts.</strong> Owners and managers can pick daily scan and draft times. Each board saves up to one new match a day in Applications for review. Nothing gets sent to the employer.</li>' : ''}
      <li><strong>Schedule scans.</strong> The owner can also set hourly checks or a daily scan. Up to five boards can have a schedule. To hear about new matches and questions, choose Turn on bot alerts here or in Sharing.</li>
      <li><strong>Choose how to apply.</strong> Draft keeps submission manual. For eligible Recruitee jobs, Auto-send lets the owner confirm one posting in Applications or preapprove one exact title and location for up to seven days.</li>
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
      <p>Everyone with access to <strong>${h(p.name)}</strong> can read this in Applications. Nothing will be submitted.</p>
      ${submit('Add to Applications')}</form>`
    const source = link(url, new URL(url).hostname)
    if (job) return modal('Review job', source + details)
    view.preview.linkOnly = true
    return modal('Save this job link?', `<div class="board-modal stack">
      <p>The preview is unavailable. Save the link in <strong>${h(p.name)}</strong>’s Applications so you or your manager can review it later.</p>
      ${source}
      ${btn('save-link', 'Save link for review', '', 'primary')}
      <p>Everyone with access to this profile can see the link. Nothing goes to the employer.</p>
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
    if (!documents.length) return modal('Add a resume first', '<p class="board-modal">Save a resume PDF in Profile, then return to this board.</p>')
    view.setup = row.id
    delete view.plan
    return modal('Exact match', `<form class="board-modal stack" data-action="board-plan">
      ${keyField(row.id)}
      <div><strong>${h(new URL(row.url).hostname)}</strong>
        <p>Enter the exact title and location shown on this board. No wildcards. Only one preapproval can be active per profile.</p></div>
      ${field('Exact job title', 'title', '', 'required maxlength="240" autocomplete="off"')}
      ${field('Exact location', 'location', '', 'required maxlength="240" autocomplete="off"')}
      <label>Resume PDF<select name="doc" required><option value="">Choose a PDF</option>
        ${documents.map((doc) => `<option value="${h(doc.id)}">${h(doc.name)}</option>`).join('')}</select></label>
      ${submit('Review preapproval')}</form>`)
  }

  function reviewMatch(plan) {
    return modal('Review approval', `<form class="board-modal stack" data-action="board-arm">
      ${keyField(plan.id)}
      <div><strong>${h(plan.host)}</strong><p>${h(plan.title)} · ${h(plan.location)}</p></div>
      <div><strong>${h(plan.name)}</strong><p>${h(plan.email)}${plan.phone ? '<br>' + h(plan.phone) + ' if required' : ''}<br>${h(plan.file)}</p></div>
      ${button('download', 'Check PDF', view.plan.doc)}
      ${plan.schedule ? dailyTimes(plan.schedule) +
        '<p>After a successful scan, we can send within 10 minutes of the Auto-send time. Keep Telegram handy in case a question needs your help.</p>' : ''}
      <p>For up to seven days, until ${h(checkedAt(plan.until))}, ${plan.schedule ? 'this schedule' : 'hourly checks'} can send these details and PDF. Existing postings count. Multiple matches, extra questions or a blocked or unsupported form stop submission. Finish manually if the employer requires more answers.</p>
      <label class="check"><input type="checkbox" name="approve" required> Send one real application to this employer for this exact title and location without asking me again.</label>
      ${submit('Preapprove one application')}</form>`)
  }

  async function run(action, data, p, call, addJob, documents = []) {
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
      for (const { id, name, url, connected, canScan, canArm, watch, prep } of result.boards) {
        const safe = publicLink(url)
        if (!safe) continue
        const row = { id, name, url: safe, connected: p.role === 'owner' && connected, canScan, canArm }
        if (canScan && watch && p.role !== 'viewer') {
          const { query, checked, failed, jobs, schedule, nextScan, nextApply } = watch
          row.watch = { query, checked, failed, jobs: listings(jobs), schedule, nextScan, nextApply }
        }
        // Older hosts omit prep entirely. Only an explicit null invites creation.
        if (canScan && !watch && prep !== undefined && p.role !== 'viewer') {
          if (prep === null) row.prep = null
          else {
            const { query, location, scan, draft, zone, checked, failed, jobs, nextScan, nextDraft, created, canEdit, canStop } = prep
            row.prep = { query, location, scan, draft, zone, checked, failed, jobs: listings(jobs), nextScan, nextDraft,
              created, canEdit: canEdit === true, canStop: canStop === true }
          }
        }
        boards.push(row)
      }
      view = { id: p.id, role: p.role, boards, mode: result.mode }
      if (p.role === 'owner' && result.rule) view.rule = result.rule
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
      if (!url) throw Error('Paste a public LinkedIn link to one job.')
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
        return refresh({ op: 'watch', id: row.id, query }, 'Hourly checks started. First check within an hour.')
      }
      const scan = { id: row.id, query, jobs: [] }
      try {
        const { jobs } = await request({ op: 'scan', id: row.id, query })
        scan.jobs = listings(jobs)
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
      return refresh({ op: 'prepare', id: row.id, ...draftSchedule(data) }, 'Draft schedule saved. Nothing will be submitted.')
    }
    if (action === 'board-unprepare') {
      if (!row?.prep?.canStop) throw Error('You do not have permission to stop this draft schedule.')
      return refresh({ op: 'unprepare', id: row.id }, 'Scheduled drafts stopped. Saved jobs stay in Applications.')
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
      ${field('Public careers page', 'url', '', urlAttrs)}
      <p>The team can see this link. Supported boards such as Workday and Recruitee offer Check for jobs. Other boards open on their own site.</p>
      ${submit('Save board')}</form>`)
    if (action === 'board-save') {
      if (!data.name.trim()) throw Error('Enter a board name.')
      return refresh({ op: 'save', name: data.name.trim(), url: requireLink(data.url) }, 'Board saved.')
    }
    if (p.role !== 'owner') throw Error('Only the profile owner can change board settings.')
    if (action === 'board-edit' && row?.watch) return editSchedule(row, row.watch.query)
    if (action === 'board-schedule') {
      if (!row?.canScan || row.prep || view.editSchedule !== row.id) throw Error('Reopen the schedule for this board.')
      if (!row.watch && watchLimit()) throw Error('Stop checks on another board first.')
      if (armed(row) && data.cancelApproval !== 'on') throw Error('Confirm cancellation of the existing preapproval.')
      const query = (data.query || '').trim()
      if (query.length > 160) throw Error('Use a shorter search.')
      const schedule = dailySchedule(data, row.canArm)
      return refresh({ op: 'watch', id: row.id, query, schedule }, 'Daily schedule saved.')
    }
    if (action === 'board-disarm' && view.rule?.state === 'armed' && data.key === view.rule.id)
      return refresh({ op: 'disarm', id: data.key }, 'Preapproval canceled.')
    if (['board-preapprove', 'board-plan', 'board-arm'].includes(action)) {
      if (!canPreapprove(row)) throw Error('Check Auto-send and choose hourly checks or a daily Auto-send time first.')
      if (action === 'board-preapprove') return chooseMatch(row, documents)
      if (action === 'board-plan') {
        const title = data.title?.trim(), location = data.location?.trim()
        const pdf = documents.find((doc) => doc.id === data.doc)
        if (view.setup !== row.id || !pdf) throw Error('Choose a saved resume PDF first.')
        if (!title || !location || /[*?]/.test(title + location)) throw Error('Enter an exact title and location without wildcards.')
        const plan = await request({ op: 'plan', id: row.id, title, location, doc: pdf.id })
        if (active !== view || view.setup !== row.id) return
        if (plan.id !== row.id || plan.host !== new URL(row.url).hostname || plan.file !== pdf.name ||
            !sameSchedule(row.watch.schedule, plan.schedule) ||
            !plan.title || !plan.location || !plan.proof || !Number.isSafeInteger(plan.expires) || !Number.isSafeInteger(plan.until))
          throw Error('The board or resume changed. Review your selection again.')
        delete view.setup
        view.plan = { id: row.id, title: plan.title, location: plan.location, doc: pdf.id,
          expires: plan.expires, until: plan.until, proof: plan.proof }
        return reviewMatch(plan)
      }
      const plan = view.plan
      if (!plan || plan.id !== row.id || data.approve !== 'on') throw Error('Review the exact match and confirm preapproval.')
      if (Date.now() >= plan.expires * 1000) throw Error('This review expired. Close it and start again.')
      delete view.plan
      return refresh({ op: 'arm', ...plan, approve: true }, 'One automatic application preapproved.')
    }
    if (action === 'board-unwatch' && row?.watch) {
      if (armed(row) && !window.confirm('Stop these scans and cancel your existing preapproval?')) return
      return refresh({ op: 'unwatch', id: row.id }, row.watch.schedule ? 'Daily scans stopped.' : 'Hourly checks stopped.')
    }
    if (action === 'board-mode' && data.key === 'draft') return refresh({ op: 'mode', mode: 'draft' }, 'Draft mode is on.')
    if (action === 'board-mode' && data.key === 'auto') {
      view.confirmAuto = true
      return modal('Allow Auto-send?', `<form class="board-modal stack" data-action="board-consent">
        <p>For eligible Recruitee jobs, review and confirm a posting in Applications, or separately preapprove one exact match for automatic submission within seven days.</p>
        <p>Turning this on alone never sends an application. For Workday, you and your manager can prepare a draft here and finish on the employer’s site.</p>
        <label class="check"><input type="checkbox" name="agree" required> I want to enable Auto-send for ${h(p.name)}.</label>
        ${submit('Enable Auto-send')}</form>`)
    }
    if (action === 'board-consent' && view.confirmAuto && data.agree === 'on')
      return refresh({ op: 'mode', mode: 'auto' }, 'Auto-send preference saved.')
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
  return { show, run, clear, prefill, nextStep }
}
