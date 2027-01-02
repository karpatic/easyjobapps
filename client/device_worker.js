// Local Workspace jobs run in Chrome, independent of the panel, Telegram,
// worker lifetime and the current applicant. No generic fetch/message bridge.
import { load, save } from '../workspace/store.js'
import { materialize } from '../workspace/merge.js'
import { pending, reserve, finish, prior } from '../workspace/device-apply.js'
import { prepare } from '../workspace/device-recruitee.js'
import { careerFacts } from '../shared/career.js'
import { careerPdf } from './career_pdf.js'

const alarm = 'free-job-apps-local-applications'
const scope = 'workspace'
const lock = fn => navigator.locks.request('free-job-apps-workspace', fn)
const allowed = origin => chrome.permissions.contains({ origins: [origin + '/*'] })

async function commit(state) {
  state.revision++
  await save(scope,state)
  const channel = new BroadcastChannel('fja-workspace')
  channel.postMessage({ revision: state.revision, account: state.auth?.account.id })
  channel.close()
}

function next(state) {
  let retry = false
  for (const p of state?.profiles || []) {
    if (!p.canSubmit || !p.devices || !Object.values(p.devices).some(Boolean)) continue
    const s = materialize(p.log)
    for (const key of Object.keys(s.applications)) {
      const item = pending(state,p,s,key)
      if (!item?.grant.enabled || item.reason) continue
      if (item.hold) {
        // Retain the request. A rolling window can open without a sync.
        if (item.hold.due) retry = true
        continue
      }
      if (item.wait && item.wait.status !== 'retry') continue
      if (item.wait?.due > Date.now()) {
        retry = true
        continue
      }
      const { name,email,phone } = s.fields
      const facts = item.grant.tailor === true ? careerFacts(s.fields) : []
      return { item, contact:{name,email,phone}, pdf:s.documents[item.grant.pdf], facts }
    }
  }
  return { retry }
}

async function runOne() {
  const { item, contact, pdf, facts } = await lock(async () => {
    const candidate = next(await load(scope))
    if (!candidate.item && !candidate.retry) await chrome.alarms.clear(alarm)
    return candidate
  })
  // Leave offline work due for the next online event or alarm.
  if (!item || navigator.onLine === false) return false
  const started = Date.now()
  const result = await allowed(item.grant.origin)
    ? await prepare(item.job,contact,pdf, facts.length ? posting => careerPdf(contact, facts, posting) : null)
    : {status:'blocked',reason:'Allow this employer in Chrome to resume.'}

  // Re-read the checkpoint *after* network I/O. The owner may have revoked
  // access, replaced the PDF, answered a question or received another receipt.
  let sending, attempt
  const offer = item.grant.origin + '/' + result.offerId
  await lock(async () => {
    const state = await load(scope)
    const p = state.profiles.find(profile => profile.id === item.profile)
    if (!p) return
    const s = materialize(p.log)
    const current = pending(state,p,s,item.key)
    if (!current?.grant.enabled || current.hold || current.stamp !== item.stamp || current.career !== item.career || current.reason) return
    if (s.documents[current.grant.pdf]?.data !== pdf?.data ||
        ['name','email','phone'].some(field => s.fields[field] !== contact[field])) return
    const waits = p.deviceWaits ??= {}
    const duplicate = result.status === 'ready' && prior(p,s,item.key,item.job.url,offer)
    if (result.status !== 'ready' || duplicate) {
      const tries = Math.min(7,(item.wait?.tries || 0) + 1)
      const delay = Math.max(result.retryAfter || 0, navigator.onLine === false ? 0 : 30 * 2 ** (tries-1))
      waits[item.id] = { stamp:item.stamp, status:duplicate ? 'blocked' : result.status,
        reason:duplicate || result.reason, tries, due:Date.now() + delay * 1000 }
      await commit(state)
      return
    }
    if (Date.now() - started > 30000 || !await allowed(current.grant.origin)) return
    attempt = reserve(state,p,item,offer)
    if (!attempt) return
    delete waits[item.id]
    await commit(state)
    // Persist unknown first. Start the request before releasing the write
    // lock, but don't hold it while waiting for the employer's response.
    sending = result.send()
  })
  if (sending) {
    const outcome = await sending
    if (outcome !== 'unknown') await lock(async () => {
      const state = await load(scope)
      const p = state.profiles.find(profile => profile.id === item.profile)
      if (p && finish(state,p,item,offer,attempt,outcome)) await commit(state)
    })
  }
  return true
}

async function pump() {
  // A periodic alarm survives worker eviction during a public read. Each
  // batch is bounded, and only jobs without a send attempt are recoverable.
  if (!await chrome.alarms.get(alarm)) await chrome.alarms.create(alarm,{periodInMinutes:1})
  await navigator.locks.request(alarm,{ifAvailable:true},async lease => {
    if (!lease) return
    for (let n=0; n<8; n++) if (!await runOne()) break
  })
}
const wake = () => pump().catch(() => { /* Preserve pending work. Never log private state. */ })
self.addEventListener('online',wake)
chrome.runtime.onStartup.addListener(wake)
chrome.runtime.onInstalled.addListener(wake)
chrome.alarms.onAlarm.addListener(event => { if (event.name === alarm) wake() })
chrome.runtime.onMessage.addListener((message,sender) => {
  if (message?.deviceApply === 'wake' && sender.id === chrome.runtime.id &&
      sender.url?.split(/[?#]/)[0] === chrome.runtime.getURL('workspace/index.html')) wake()
})
