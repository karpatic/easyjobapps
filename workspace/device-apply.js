// Only the extension runs these jobs. Durable decisions and attempts use
// the applicant's existing peer log. A device's own opt-in and waits do not.
import { materialize } from './merge.js'
import { edit } from './sync.js'
import { destination } from './device-recruitee.js'

const grantKey = origin => 'apply:grant:' + origin
export const recruiteeSites = 'https://*.recruitee.com'
const requestKey = job => 'apply:request:' + job
const attemptPrefix = 'apply:attempt:'
const policyKey = 'apply:companies'
const clean = text => (text || '').trim().replace(/\s+/g, ' ').toLowerCase()
const parse = text => {
  try { return JSON.parse(text) } catch { return null }
}
const latest = (p, collection, key) => p.log.findLast(c => c.collection === collection && c.key === key)
const writing = p => p.mode === 'local' && p.role === 'owner' && p.canSubmit
const manager = l => l && !l.disabled && !l.mail && l.role === 'manager' && l.canSubmit
const error = text => { throw Error(text) }

// Rules belong to the applicant. The existing settings log only permits
// peers to report requests and outcomes, never to change these rules.
export function companyKey(site) {
  if (typeof site !== 'string') return ''
  const value = clean(site)
  const tenant = /^[a-z0-9-]+$/.test(value) ? value :
    /^(?:https?:\/\/)?([a-z0-9-]+)\.recruitee\.com(?:[/?#].*)?$/.exec(value)?.[1]
  if (!tenant || !destination('https://' + tenant + '.recruitee.com/o/example')) return ''
  return tenant.replace(/-/g,'')
}

export function companyRules(s) {
  return new Map(Object.entries(parse(s.settings[policyKey]) || {}))
}

export function setCompanyRule(state,p,s,company,data) {
  if (!writing(p)) error('Only the applicant can change company settings.')
  if (typeof company !== 'string' || !/^[a-z0-9]*$/.test(company)) error('Choose a Recruitee company.')
  const limit = data.limit == null || data.limit === '' ? null : Number(data.limit)
  const days = data.days == null || data.days === '' ? null : Number(data.days)
  if ((limit != null || days != null) && ![limit,days].every(n => Number.isSafeInteger(n) && n > 0))
    error('Enter a positive whole number for both applications and days, or clear both.')
  const paused = !!company && !!data.paused
  const rules = companyRules(s)
  if (paused || limit) rules.set(company,{paused,limit,days})
  else rules.delete(company)
  const value = rules.size ? JSON.stringify(Object.fromEntries(rules)) : undefined
  if (s.settings[policyKey] !== value) edit(state,p,'settings',policyKey,value)
}

export function delegates(p, s) {
  if (!writing(p)) return []
  const options = []
  for (const key of Object.keys(s.settings).filter(k => k.startsWith('work:device:'))) {
    const registration = latest(p, 'settings', key)
    const link = p.links.find(l => l.host && l.id === registration?.actor && manager(l))
    if (link && registration.kind === 'set')
      options.push({ link: link.id, device: registration.device, key, label: link.label + ' / ' + s.settings[key] })
  }
  return options
}

function authority(state, p, g) {
  if (writing(p)) return g.owner === state.device
  if (p.mode !== 'peer' || p.role !== 'manager' || !p.canSubmit) return false
  const link = p.links[0]
  const registration = latest(p, 'settings', g.registration)
  return manager(link) && link.id === g.link && !link.host && g.device === state.device &&
    registration?.kind === 'set' && registration.actor === link.id && registration.device === state.device
}
function pinned(p, s, g) {
  return !!s.documents[g.pdf] && latest(p,'documents',g.pdf)?.id === g.document &&
    ['name','email'].every(k => s.fields[k]?.trim() && latest(p,'fields',k)?.id === g[k])
}

// Only the owner may issue grants. A fresh grant never reactivates old requests.
export function grants(state, p, s) {
  const result = []
  for (const [k, value] of Object.entries(s.settings)) {
    if (!k.startsWith('apply:grant:')) continue
    const g = parse(value), op = latest(p,'settings',k)
    const shared = g?.origin === recruiteeSites && g.scope === 'recruitee' && g.company === ''
    if (!g || typeof g.title !== 'string' ||
        (!shared && (!g.title || typeof g.company !== 'string' || !g.company ||
         destination(g.origin + '/o/example')?.origin !== g.origin)) || k !== grantKey(g.origin) ||
        op.kind !== 'set' || op.value !== value || g.owner !== op.actor || op.actor !== op.device ||
        !authority(state,p,g)) continue
    result.push({ ...g, id: op.id, valid: pinned(p,s,g), enabled: p.devices?.[op.id] === true })
  }
  return result
}

export function approve(state, p, s, data) {
  if (!writing(p)) error('Only the applicant can authorize Auto-apply.')
  const a = s.applications[data.job], target = destination(a?.url)
  const pdf = data.pdf, title = clean(data.title)
  const shared = data.scope === 'recruitee'
  const delegate = delegates(p,s).find(d => d.key === data.delegate)
  if (!target || (!shared && !title) || !clean(a.company) || !clean(a.title) || !clean(a.title).includes(title) ||
      !Object.hasOwn(s.documents,pdf) || !s.fields.name?.trim() || !s.fields.email?.trim() ||
      (data.delegate && !delegate)) error('Check the posting, applicant details, résumé and paired device.')
  const grant = {
    origin: shared ? recruiteeSites : target.origin, owner: state.device, title,
    company: shared ? '' : clean(a.company), scope: shared ? 'recruitee' : 'employer',
    pdf, document: latest(p,'documents',pdf).id, name: latest(p,'fields','name').id,
    email: latest(p,'fields','email').id, link: delegate?.link, device: delegate?.device,
    registration: delegate?.key, tailor: data.resumeMode !== 'file',
  }
  if (s.settings[grantKey(target.origin)] || s.settings[grantKey(grant.origin)])
    error('This Auto-apply setting already exists. Check Applications.')
  edit(state,p,'settings',grantKey(grant.origin),JSON.stringify(grant))
  const op = latest(p,'settings',grantKey(grant.origin))
  p.devices ??= {}
  p.devices[op.id] = true
  queue(state,p,data.job,op.id)
}

export function stop(state,p,g) {
  if (!writing(p) || latest(p,'settings',grantKey(g.origin))?.id !== g.id) error('Permission changed.')
  edit(state,p,'settings',grantKey(g.origin),undefined)
  if (p.devices) delete p.devices[g.id]
}

// Index one materialized revision once, even when every visible job needs a
// duplicate check. A write replaces the log and invalidates the snapshot.
const indexed = new WeakMap()
function deliveryHistory(p,s) {
  const hit = indexed.get(s)
  if (hit?.log === p.log) return hit
  const sent = new Set(), starts = new Map(), jobs = new Set(), career = []
  for (const r of Object.values(s.submissions)) {
    jobs.add(r.job)
    sent.add('job:' + r.job)
    if (r.url) sent.add('url:' + r.url)
    if (r.offer) sent.add('offer:' + r.offer)
  }
  for (const c of p.log) {
    // An offline removal can invalidate a later edit from a different
    // device. Include the complete set of career operation IDs.
    if (c.collection === 'fields' && c.key.startsWith('careerItem:')) career.push(c.id)
    if (c.collection === 'applications' && jobs.has(c.key) && c.value?.url)
      sent.add('url:' + c.value.url)
    if (c.collection !== 'settings' || !c.key.startsWith(attemptPrefix)) continue
    const a = parse(c.value)
    if (!a) continue
    for (const field of ['job','url','offer']) {
      if (a[field]) starts.set(field + ':' + a[field],c.id)
    }
  }
  const value = {log:p.log,sent,starts,career:JSON.stringify(career),rules:companyRules(s)}
  indexed.set(s,value)
  return value
}

function companyHistory(p,s) {
  // Manual receipts may only contain a job ID. Resolve its posting as of
  // the receipt so editing or deleting a job later cannot reset the count.
  const urls = new Map(), companies = new Map()
  for (const c of p.log) {
    if (c.collection === 'applications') {
      if (c.kind === 'remove') urls.delete(c.key)
      else if (Object.hasOwn(c.value,'url')) urls.set(c.key,c.value.url)
      continue
    }
    const receipt = c.collection === 'submissions'
    if (!receipt && (c.collection !== 'settings' || !c.key.startsWith(attemptPrefix) ||
        s.settings['apply:declined:' + c.id])) continue
    const event = receipt ? c.value : parse(c.value)
    if (typeof event?.job !== 'string') continue
    const url = event.url || urls.get(event.job)
    const company = companyKey(url)
    if (!company || !url.includes('.')) continue
    if (!companies.has(company)) companies.set(company,new Map())
    const aliases = companies.get(company)
    // A reservation, a later receipt and a paired report can describe one
    // posting. Use its latest timestamp once, including unconfirmed sends.
    const keys = ['job:' + event.job,'url:' + url.split(/[?#]/)[0].replace(/\/+$/,'')]
    if (typeof event.offer === 'string' && event.offer) keys.push('offer:' + event.offer)
    const entry = keys.map(k => aliases.get(k)).find(Boolean) || {at:0}
    const time = typeof event.at === 'string' ? Date.parse(event.at) : NaN
    entry.at = Math.max(entry.at,Number.isFinite(time) ? time : c.clock[0])
    for (const k of keys) aliases.set(k,entry)
  }
  for (const [company,aliases] of companies)
    companies.set(company,[...new Set(aliases.values())].map(entry => entry.at).sort((a,b) => a-b))
  return companies
}

export function companyHold(p,s,url) {
  if (!s.settings[policyKey]) return
  const history = deliveryHistory(p,s)
  const company = companyKey(url)
  if (!company) return
  const rule = history.rules.get(company)
  if (rule?.paused) return {reason:'Auto-apply is paused for this company.'}
  const cap = rule?.limit ? rule : history.rules.get('')
  if (!cap?.limit) return
  history.companies ??= companyHistory(p,s)
  const events = history.companies.get(company)
  if (!events || events.length < cap.limit) return
  const due = events[events.length - cap.limit] + cap.days * 86400000
  if (due > Date.now()) {
    const when = new Date(due)
    return {due,reason:'Company limit reached.' + (Number.isFinite(+when)
      ? ' Next slot opens ' + when.toLocaleString() + '.' : '')}
  }
}

export function prior(p,s,key,url,offer) {
  const {sent,starts} = deliveryHistory(p,s)
  const ids = ['job:' + key, 'url:' + url]
  if (offer) ids.push('offer:' + offer)
  if (ids.some(id => sent.has(id))) return 'Submission already recorded.'
  const attempt = ids.map(id => starts.get(id)).find(Boolean)
  if (attempt) return s.settings['apply:declined:' + attempt] ? 'Employer rejected the application. No automatic retry.'
    : 'Send started. Check the employer receipt before retrying. No automatic retry.'
}

export function matching(state,p,s,job) {
  const target = destination(job?.url)
  if (!target || !clean(job.company) || !clean(job.title)) return
  // A narrower rule wins even when paused, invalid or unavailable to this peer.
  const specific = Object.hasOwn(s.settings,grantKey(target.origin))
  const g = grants(state,p,s).find(r => r.origin === (specific ? target.origin : recruiteeSites))
  if (!g?.valid || !clean(job.title).includes(g.title) || (specific && clean(job.company) !== g.company)) return
  if (!specific) {
    const stopped = latest(p,'settings',grantKey(target.origin))
    if (stopped?.kind === 'remove' && p.log.indexOf(stopped) > p.log.indexOf(latest(p,'settings',grantKey(recruiteeSites)))) return
  }
  // The worker checks the exact site and records receipts by actual employer.
  return specific ? g : { ...g, origin: target.origin }
}
const jobVersion = (p,key) => p.log.findLast(c => c.collection === 'applications' && c.key === key &&
  (c.kind === 'remove' || ['url','company','title','status'].some(k => Object.hasOwn(c.value,k))))?.id

export function queue(state,p,key,grantId) {
  const s = materialize(p.log), job = s.applications[key]
  const grant = matching(state,p,s,job)
  if (!grant || grant.id !== grantId || !grant.enabled || prior(p,s,key,job.url))
    error('Check the employer permission, active computer and application history.')
  if (job.status !== 'Ready') edit(state,p,'applications',key,{status:'Ready'})
  edit(state,p,'settings',requestKey(key),JSON.stringify({
    grant:grant.id, job:jobVersion(p,key), url:job.url, title:job.title, company:job.company,
  }))
}

export function pending(state,p,s,key) {
  const job = s.applications[key]
  if (job?.status !== 'Ready') return
  const op = latest(p,'settings',requestKey(key)), request = parse(s.settings[requestKey(key)])
  if (!request || op.kind !== 'set' || request.job !== jobVersion(p,key) || op.value !== s.settings[op.key] ||
      request.url !== job.url || request.company !== job.company || request.title !== job.title) return
  const grant = matching(state,p,s,job)
  if (!grant || grant.id !== request.grant ||
      !(op.actor === grant.owner && op.device === grant.owner ||
        grant.link && op.actor === grant.link && op.device === grant.device)) return
  if (writing(p) && op.actor !== grant.owner && !delegates(p,s).some(d =>
    d.link === grant.link && d.device === grant.device && d.key === grant.registration)) return
  const reason = prior(p,s,key,job.url)
  const stamp = JSON.stringify([op.id, latest(p,'fields','phone')?.id])
  const saved = p.deviceWaits?.[op.id]
  const wait = saved?.stamp === stamp ? saved : null
  // A new owner approval can follow career edits. Older permissions are
  // always file-only. Keep the revision out of persistent wait records.
  const career = grant.tailor === true ? deliveryHistory(p,s).career : null
  return { profile: p.id, key, grant, job, id: op.id, stamp, career, wait, reason,
    hold:companyHold(p,s,job.url) }
}

export function reserve(state,p,item,offer) {
  const s = materialize(p.log)
  const current = pending(state,p,s,item.key)
  if (!current?.grant.enabled || current.hold || current.stamp !== item.stamp || current.career !== item.career ||
      prior(p,s,item.key,item.job.url,offer)) return
  const key = attemptPrefix + crypto.randomUUID()
  edit(state,p,'settings',key,JSON.stringify({
    job:item.key, request:item.id, url:item.job.url, offer, at:new Date().toISOString(),
  }))
  return latest(p,'settings',key).id
}

export function finish(state,p,item,offer,attempt,result) {
  if (!p?.log.some(c => c.id === attempt && c.key.startsWith(attemptPrefix))) return
  if (result === 'rejected') edit(state,p,'settings','apply:declined:' + attempt,'yes')
  if (result === 'sent') edit(state,p,'submissions',undefined,{
    job:item.key, at:new Date().toISOString(), title:item.job.title, url:item.job.url,
    offer, attempt, device:state.device,
  })
  return true
}
