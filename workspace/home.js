// Render only the selected applicant's snapshot. Never infer a submission from
// a stage name, an application preference, or a pending request.
const paths = {
  Home: 'M3 10 12 3l9 7v10h-6v-7H9v7H3Z',
  Applications: 'M4 6h16a1 1 0 0 1 1 1v12H3V7a1 1 0 0 1 1-1ZM9 6V3h6v3M3 11q9 4 18 0M12 12v3',
  Profile: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21a8 7 0 0 1 16 0',
  arrow: 'M4 12h15m-6-7 7 7-7 7',
  down: 'm6 9 6 6 6-6',
  right: 'm9 6 6 6-6 6',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
  link: 'm9 15 6-6M6 12l-2 2a4 4 0 0 0 6 6l3-3m-2-10 3-3a4 4 0 0 1 6 6l-2 2',
  check: 'm4 12 5 5 11-11',
  help: 'M9 9a3 3 0 1 1 4 3c-1 .5-1 1-1 2m0 3v.1M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z',
}
export function icon(name) {
  return `<svg class="fja-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`
}
export const mark = '<svg class="fja-mark" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="10" fill="#08654f"/><path d="M5 14 27 5l-7 22-6-9 9-9-12 8Z" fill="white"/><path d="M11 17v7l3-6 9-9Z" fill="#9be4c4"/></svg>'

export function navigation(tab) {
  const primary = ['Home','Applications','Profile']
  const selected = primary.includes(tab) ? tab : ['Job boards','Questions'].includes(tab) ? 'Home' : 'Profile'
  return `<nav class="main-nav" aria-label="Profile pages">${primary.map(t =>
    `<button type="button" data-action="page" data-key="${t}"${t === selected ? ' aria-current="page"' : ''}>${icon(t)}${t}</button>`
  ).join('')}</nav>`
}

const sameDay = (ms, now) => new Date(ms).toDateString() === now.toDateString()
const shortTime = ms => new Date(ms).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'})
const when = (ms, now) => !Number.isFinite(ms) ? '' : sameDay(ms,now) ? shortTime(ms) :
  new Date(ms).toLocaleDateString(undefined,{month:'short',day:'numeric'})
export function timeline(p,s,receipts) {
  const changed = new Map()
  for (const op of p.log) if (op.collection === 'applications') changed.set(op.key, op.clock[0])
  return Object.entries(s.applications).map(([id,a]) => {
    const receipt = receipts.get(id)
    const time = Number.isFinite(receipt?.time) ? receipt.time : changed.get(id) || 0
    return {id,a,time,receipt}
  }).sort((a,b) => b.time-a.time)
}

export function jobLabel(a,receipt,route,blocked,uid,link) {
  if (receipt) return 'Submitted'
  if (route?.status === 'skipped') return 'Paused'
  if (link?.state === 'unknown') return 'Check receipt'
  if (blocked) return blocked.assignee === uid ? 'Needs you' : 'Waiting'
  const state = {checking:'Checking',queued:'Queued',rejected:'Declined',waiting:'Waiting',
    failed:'Check job',paused:'Paused',saved:'Saved',sent:'Submitted'}
  return state[link?.state] || a.status || 'Saved'
}

export function dashboard({ h, button }) {
  const page = (key,label) => button('page',label,key,'home-text')
  function status(p,feed,device) {
    if (device) return device
    if (!feed) return p.mode === 'hosted' ? 'Your activity' : 'On this computer'
    if (feed.error) return 'Search status unavailable'
    if (!feed.boards) return 'Checking searches…'
    if (feed.mode === 'draft') return 'Save drafts only'
    if (feed.rule?.state === 'armed' || feed.boards.some(b => b.workday?.enabled)) return 'Auto-apply on'
    if (feed.rule?.state === 'pending') return 'Application in progress'
    if (p.role !== 'owner') return 'Shared applications'
    if (feed.boards.some(b => b.watch || b.prep)) return 'Scheduled search'
    return 'Set up your search'
  }

  function answerOptions(q) {
    // Only show choices supplied by the employer question schema.
    const choices = Array.isArray(q.choices) && q.choices.length >= 2 && q.choices.length <= 4 &&
      q.choices.every(x => typeof x === 'string' && x.trim() && x.length <= 60) ? q.choices : null
    return choices?.map(c => `<button type="submit" name="answer" value="${h(c)}">${h(c)}</button>`).join('')
  }

  function question(q, job, total, owner) {
    return `<section class="decision">
      <div class="between row"><strong class="eyebrow">Needs you · ${total}</strong>${page('Questions','All questions')}</div>
      <p class="job-sub">${h([job?.company,job?.title].filter(Boolean).join(' · ') || 'Application')}</p>
      <h2>${h(q.prompt)}</h2>
      <form data-action="team-answer" class="inline-answer">
        <input type="hidden" name="id" value="${h(q.id)}">
        <p>Shared with the applicant and assigned manager. An approved application can resume after your reply.</p>
        ${owner && ['history','eligibility','salary','personal'].includes(q.kind) ?
          '<label class="check"><input type="checkbox" name="remember">Reuse for matching questions on this profile</label>' : ''}
        <div class="answer-entry">${answerOptions(q) ||
          '<input name="answer" aria-label="Your answer" placeholder="Your answer" required autocomplete="off" maxlength="4096"><button type="submit" class="primary">Answer</button>'}</div>
      </form>
    </section>`
  }

  function linkBox(p,feed,value,request) {
    if (p.role === 'viewer' || !feed) return ''
    const enabled = feed.linkImport && feed.linkApply && feed.mode === 'auto' && p.canSubmit
    const needsSetup = enabled && p.role === 'owner' && !(feed.rule?.state === 'armed' && feed.rule.workspaceLinks)
    const ready = !!feed.boards && !feed.error
    const notice = request?.message ? `<div class="link-result" role="status">
        <strong>${h(request.label || p.name)}</strong> ${h(request.message)}
        ${request.state === 'waiting' ? page('Questions','Answer now') : request.job ? button('open-job','View job',request.job,'home-text') : ''}
      </div>` : '<div role="status" class="link-feedback"></div>'
    return `<section class="home-box link-box">
      <h2>${icon('link')} Paste a job link</h2>
      <form data-action="quick-link">
        <input name="url" value="${h(value)}" type="url" inputmode="url" placeholder="https://…" required aria-label="Public job posting for ${h(p.name)}" maxlength="2048" autocomplete="off" autocapitalize="none" spellcheck="false">
        <div class="link-actions">
        ${enabled ? `<button type="submit" class="primary" name="intent" value="apply">${needsSetup ? 'Check &amp; apply' : 'Apply'} for ${h(p.name)} ${icon('arrow')}</button>` : ''}
        ${feed.linkImport ? `<button type="submit" name="intent" value="draft" class="${enabled ? '' : 'primary'}">Save only</button>` : ''}
        <button type="submit" name="intent" value="preview" class="${feed.linkImport ? 'home-text' : 'primary'}"${!ready ? ' disabled' : ''}>Preview</button></div>
      </form>
      ${notice}
      <p>${!ready ? (feed.error ? 'Can’t reach your boards. Your link stays here.' : 'Fetching permissions…') :
        needsSetup ? 'For immediate delivery, approve matching links in a Recruitee search. Otherwise we’ll save the job and show the next step.' :
        enabled ? 'Approved Recruitee matches can go out now. Workday uses scheduled searches.' :
        feed.mode === 'draft' ? 'Draft mode is on. No application will be sent.' :
        !p.canSubmit ? 'You can save jobs for this applicant.' :
        'Preview a posting or set up Auto-apply in Job boards.'}</p>
      ${feed.error ? button('retry-boards','Retry') : ''}
    </section>`
  }

  function home({p,s,team,uid,receipts,feed,value,request,device,approvals}) {
    const now = new Date()
    const first = [...receipts.values()]
    const today = first.filter(r => sameDay(r.time,now)).length
    const questions = team?.questions.filter(q => q.assignee === uid && q.answer == null && team.jobs[q.job]?.status !== 'skipped') || []
    const q = questions[0]
    const list = timeline(p,s,receipts)
    const open = list.filter(row => !row.receipt).length
    const searches = feed?.boards?.map(b => b.watch || b.prep).filter(Boolean) || []
    const next = searches.map(w => w.nextScan * 1000).filter(t => Number.isFinite(t) && t > now).sort((a,b) => a-b)[0]
    const scan = next && (sameDay(next,now) ? shortTime(next) : when(next,now) + ' · ' + shortTime(next))
    const heading = today ? today + ' submitted today' : open ? open + (open === 1 ? ' open job' : ' open jobs') :
      first.length ? first.length + ' submitted so far' : 'Let’s get started'
    const gaps = !s.fields.name?.trim() || !s.fields.email?.trim() || !Object.keys(s.documents).some(k => !k.startsWith('draft-'))
    const editable = p.role !== 'viewer'
    const setup = editable && gaps && !first.length && !q
    const recent = new Map((feed?.links || []).filter(x => x.job).reverse().map(x => [x.job,x]))
    if (request?.job) recent.set(request.job,request)
    const updates = list.slice(0,5).map(({id,a,time,receipt}) => {
      const route = team?.jobs[id]
      const blocked = questions.find(x => x.job === id) || team?.questions.find(x => x.job === id && x.answer == null && route?.status !== 'skipped')
      const link = recent.get(id)
      const label = jobLabel(a,receipt,route,blocked,uid,link)
      const title = a.title || 'Saved posting'
      return `<button type="button" class="activity" data-action="open-job" data-key="${h(id)}">
        <span class="company-mark" aria-hidden="true">${h((a.company || title).slice(0,1).toUpperCase())}</span>
        <span class="activity-main"><strong>${h(title)}</strong><span>${h([a.company,when(time,now)].filter(Boolean).join(' · '))}</span></span>
        <span class="activity-state ${receipt ? 'success' : blocked || link?.state === 'unknown' ? 'attention' : ''}">${h(label)}</span>${icon('right')}
      </button>`
    }).join('')
    const info = scan ? 'Next search · ' + scan : searches.length ? searches.length + ' scheduled' :
      first.length ? 'Last submission · ' + when(first.at(-1).time,now) : 'Your first submission will appear here.'
    const mode = status(p,feed,device)
    return `<div class="dashboard">
      <section class="flight"><div class="status-line${mode.startsWith('Auto-apply on') ? ' active' : ''}">${h(mode)}</div>
        <h1>${h(heading)}</h1><p>${h(info)}</p>
        <div class="hero-tools">
        ${feed ? button('page','Job boards','Job boards') :
          button('page',editable && !gaps ? 'Applications' : 'View profile',editable && !gaps ? 'Applications' : 'Profile')}
        ${!feed && editable ? button('job','Add job') : ''}
        </div>
      </section>
      <div class="metrics">
        <button data-action="filter-jobs" data-key="sent"><b>${receipts.size}</b>Submitted</button>
        <button data-action="filter-jobs" data-key="open"><b>${open}</b>Open jobs</button>
        ${team ? `<button data-action="page" data-key="Questions"><b>${questions.length}</b>Needs you</button>` :
          `<button data-action="page" data-key="Profile"><b>${Object.keys(s.documents).length}</b>Documents</button>`}
      </div>
      <div class="home-main">
        ${q ? question(q,s.applications[q.job],questions.length,p.role==='owner') : ''}
        ${approvals ? button('page','Review Telegram requests · ' + approvals,'Sharing') : ''}
        ${setup ? `<section class="home-box"><h2>Get ready to apply</h2>
          <p>Save your full name, email and a résumé PDF for ${h(p.name)}.</p>${page('Profile','Finish profile →')}</section>` : ''}
        ${linkBox(p,feed,value,request)}
        ${!feed && editable && !setup ? `<section class="home-box"><h2>Background applications</h2>
          <p>${h(device || 'Open Applications to manage jobs and check delivery history.')}</p>
          ${page('Applications','Manage applications →')}</section>` : ''}
      </div>
      <section class="home-box updates"><div class="between row"><h2>Latest activity</h2>${page('Applications','View all')}</div>
        ${updates || '<p>New jobs, questions and confirmed applications will appear here.</p>'}
        ${!updates && editable ? button('job','Add application') : ''}
      </section>
    </div>`
  }
  return {home,linkBox,answerOptions}
}
