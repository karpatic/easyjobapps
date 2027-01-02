// Render only the selected applicant's snapshot. Never infer a submission from
// a stage name, an application preference, or a pending request.
import { answerFields } from './team.js'

const paths = {
  Home: 'M3 10 12 3l9 7v10h-6v-7H9v7H3Z',
  'Job boards': 'M10 17a7 7 0 1 1 0-14 7 7 0 0 1 0 14ZM15 15l6 6',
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

export function navigation(tab, hasBoards = false, waiting = 0) {
  const primary = ['Home', ...(hasBoards ? ['Job boards'] : []), 'Applications', 'Profile']
  const selected = tab === 'Questions' ? 'Applications' : primary.includes(tab) ? tab : 'Profile'
  const badge = waiting ? `<span class="nav-count" aria-label="${waiting} questions for you">${waiting}</span>` : ''
  return `<nav class="main-nav" aria-label="Profile pages">${primary.map(t =>
    `<button type="button" data-action="page" data-key="${t}"${t === selected ? ' aria-current="page"' : ''}>${icon(t)}${t}${t === 'Applications' ? badge : ''}</button>`
  ).join('')}</nav>`
}

export function applicationTabs(tab, waiting) {
  return `<nav class="application-tabs" aria-label="Applications">
    <button type="button" data-action="page" data-key="Applications"${tab === 'Applications' ? ' aria-current="page"' : ''}>Jobs</button>
    <button type="button" data-action="page" data-key="Questions"${tab === 'Questions' ? ' aria-current="page"' : ''}>Questions${waiting ? ` <span class="queue-count">${waiting}</span>` : ''}</button>
  </nav>`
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

export function jobLabel(a,receipt,route,blocked,uid,link,delivery,companyBlock) {
  if (receipt) return 'Submitted'
  if (route?.status === 'skipped') return 'Paused'
  if (link?.state === 'unknown' || delivery === 'unknown') return 'Check receipt'
  if (companyBlock === 'limited') return 'At limit'
  if (companyBlock === 'board') return 'Board paused'
  if (companyBlock === 'paused') return 'Company hold'
  if (blocked) return blocked.assignee === uid ? 'Needs you' : 'Waiting'
  if (delivery === 'question' || delivery === 'missing') return 'Needs answers'
  if (delivery === 'verification') return 'Verification needed'
  if (delivery === 'form' || delivery === 'blocked') return 'Blocked'
  if (delivery === 'queued') return 'Queued'
  if (delivery === 'running') return 'Applying'
  if (delivery === 'sent') return 'Submitted'
  if (delivery === 'paused') return 'Paused'
  if (delivery) return 'Check job'
  const state = {checking:'Checking',queued:'Queued',rejected:'Declined',waiting:'Waiting',
    failed:'Check job',blocked:'Blocked',question:'Needs answers',missing:'Needs answers',paused:'Paused',saved:'Saved',sent:'Submitted'}
  return state[link?.state] || a.status || 'Saved'
}

export function dashboard({ h, button }) {
  const page = (key,label) => button('page',label,key,'home-text')
  const rulesFor = feed => feed.rules ?? (feed.rule ? [feed.rule] : [])
  function status(p,feed,device) {
    if (device) return device
    if (!feed) return p.mode === 'hosted' ? 'Your activity' : 'On this computer'
    if (feed.error) return 'Search status unavailable'
    if (!feed.boards) return 'Checking searches…'
    if (feed.mode === 'draft') return 'Save drafts only'
    if (feed.mode === 'auto' && feed.autoSearches) {
      const total = feed.boards.filter(b => b.watch || b.prep).length
      if (total && Number.isInteger(feed.activeSearches)) {
        if (!feed.activeSearches) return 'No searches set to apply'
        return 'Auto-apply on · ' + feed.activeSearches + ' of ' + total + ' searches'
      }
      return 'Auto-apply on'
    }
    if (rulesFor(feed).some(rule => rule.state === 'armed' && !feed.boards.find(b => b.id === rule.id)?.companyBlock) ||
        feed.boards.some(b => !b.companyBlock && (b.workday?.enabled || b.greenhouse?.enabled)) ||
        Object.values(feed.greenhouse?.jobs || {}).some(j => !j.companyBlock && ['queued','running','question'].includes(j.status)))
      return 'Auto-apply on · Individual settings'
    if (rulesFor(feed).some(rule => rule.state === 'pending')) return 'Application in progress'
    if (p.role === 'owner' && feed.boards.some(b => b.watch || b.prep)) return 'Searches scheduled · no active delivery'
    if (p.role !== 'owner') return 'Shared applications'
    return 'Set up your search'
  }

  function question(q, job, total, owner) {
    return `<section class="decision">
      <div class="between row"><strong class="eyebrow">Needs you · ${total}</strong>${page('Questions', total > 1 ? 'Answer together' : 'All questions')}</div>
      <p class="job-sub">${h([job?.company,job?.title].filter(Boolean).join(' · ') || 'Application')}</p>
      <h2>${h(q.label || q.prompt)}</h2>
      ${q.label && q.label !== q.prompt ? `<p class="lines">${h(q.prompt)}</p>` : ''}
      <form data-action="team-answer" class="inline-answer">
        <input type="hidden" name="id" value="${h(q.id)}">
        ${answerFields(q,owner,h)}
        <p>The applicant and assigned manager can see your answer. Auto-apply can resume after your reply.</p>
        <div class="answer-entry"><button type="submit" class="primary">Save answer</button></div>
      </form>
    </section>`
  }

  function linkBox(p,feed,value,request) {
    if (p.role === 'viewer' || !feed) return ''
    const enabled = feed.linkImport && feed.linkApply && feed.mode === 'auto' && p.canSubmit
    const needsSetup = enabled && !feed.autoSearches && p.role === 'owner' && !rulesFor(feed).some(rule => rule.state === 'armed' && rule.workspaceLinks)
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
        enabled && feed.autoSearches ? 'Apply checks this job against your searches. Eligible matches can go to the employer automatically. Save only skips this job.' :
        needsSetup ? 'Enable Auto-apply for your searches in Job boards. Existing individual settings still apply.' :
        enabled ? 'Eligible Recruitee matches can go out now. Existing individual settings still apply.' :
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
    const history = feed && Object.keys(s.fields).some(k => k.startsWith('careerItem:') && s.fields[k]?.trim())
    const resume = Object.keys(s.documents).some(k => !k.startsWith('draft-') && (!feed || !k.startsWith('tailored:')))
    const gaps = !s.fields.name?.trim() || !s.fields.email?.trim() || (!history && !resume)
    const editable = p.role !== 'viewer'
    const setup = editable && gaps && !first.length && !q
    const recent = new Map((feed?.links || []).filter(x => x.job).reverse().map(x => [x.job,x]))
    if (request?.job) recent.set(request.job,request)
    const updates = list.slice(0,5).map(({id,a,time,receipt}) => {
      const route = team?.jobs[id]
      const blocked = questions.find(x => x.job === id) || team?.questions.find(x => x.job === id && x.answer == null && route?.status !== 'skipped')
      const link = recent.get(id)
      const delivery = feed?.greenhouse?.jobs?.[id]
      const label = jobLabel(a,receipt,route,blocked,uid,link,delivery?.status,delivery?.companyBlock)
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
    const include = feed?.boards?.some(b => b.deliveryState === 'manager')
    const individual = feed?.mode === 'auto' && !feed.autoSearches
    const offer = p.role === 'owner' && p.canSubmit && searches.length && (include || individual)
    const muted = feed?.alertsEnabled === false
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
        ${team ? `<button data-action="page" data-key="Questions"><b>${questions.length}</b>Questions for you</button>` :
          `<button data-action="page" data-key="Profile"><b>${Object.keys(s.documents).length}</b>Documents</button>`}
      </div>
      <div class="home-main">
        ${offer ? `<section class="home-box"><h2>Apply from your saved searches</h2>
          <p>Apply for ${h(p.name)} using supported searches, including current manager schedules. Employers receive your contact details, answers and résumé for eligible matches. Pauses and individual rules stay in place.</p>
          ${muted ? button('board-mode','Enable Auto-apply and Telegram alerts','auto-alerts','primary') : ''}
          ${button('board-mode',muted ? 'Enable Auto-apply only' : 'Include current searches','auto',muted ? 'home-text' : 'primary')}
        </section>` : muted && feed.autoSearches ? `<section class="home-box">
          <p>Telegram alerts are off. Get your open questions and new matches in private chat.</p>
          ${button('tg-notify','Turn on bot alerts')}</section>` : ''}
        ${q ? question(q,s.applications[q.job],questions.length,p.role==='owner') : ''}
        ${approvals ? button('page','Review Telegram requests · ' + approvals,'Sharing') : ''}
        ${setup ? `<section class="home-box"><h2>Get ready to apply</h2>
          <p>Save your full name, email and ${feed ? 'career history or a general résumé PDF' : 'a résumé PDF'} for ${h(p.name)}.</p>${page('Profile','Finish profile →')}</section>` : ''}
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
  return {home,linkBox}
}
