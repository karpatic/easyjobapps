// A private practice session never reads the browser's profile or saved job.
import { postingRef, postingSummary, postingText } from './posting.js'

export const months = 'January February March April May June July August September October November December'.split(' ')
const reviewActions = ['resume', 'no-month', ...months, 'agree', 'clear', 'finish']
const ticket = /^[A-Za-z0-9_-]{43}$/
const draftHandle = /^[A-Za-z0-9_-]{24}$/
const personHandle = /^[A-Za-z0-9_-]{22}$/

function applicant(value) {
  const { id, label, pages } = value || {}
  if (typeof id !== 'string' || !personHandle.test(id) || typeof label !== 'string' ||
      !label.trim() || label.length > 80 || /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(label) ||
      !Number.isInteger(pages) || pages < 1 || pages > 6) throw Error('Invalid profile')
  return Object.freeze({ id, label, pages })
}

function people(list = []) {
  if (!Array.isArray(list)) throw Error('Invalid profile list')
  const choices = list.map(applicant)
  const labels = new Set(['sample applicant', ...choices.map(p => p.label.trim().toLowerCase())])
  if (labels.size !== choices.length + 1 || new Set(choices.map(p => p.id)).size !== choices.length) {
    throw Error('Ambiguous profiles')
  }
  return Object.freeze(choices)
}

export function takeLaunch({ location, history, Telegram }) {
  if (location.hash.startsWith('#practice=')) {
    const value = location.hash.slice('#practice='.length)
    history.replaceState(null, '', location.pathname + location.search)
    if (!Telegram?.WebApp && ticket.test(value)) return { ticket: value }
    return null
  }
  const initData = Telegram?.WebApp?.initData
  return typeof initData === 'string' && initData ? { initData } : null
}

function snapshot(state, profiles, expected) {
  if (state?.phase === 'idle') return { phase: 'idle' }
  const draft = state?.draft == null ? null : postingSummary(state.draft)
  const person = state?.draft?.profile
  if (person != null) {
    const known = profiles.find(p => p.id === person.id)
    if (!known || known.label !== person.label || known.pages !== person.pages ||
        state.pdfPages !== known.pages || !Number.isInteger(state.pdfPage) ||
        (state.view === 'resume' ? state.pdfPage < 1 || state.pdfPage > known.pages : state.pdfPage !== 0)) {
      throw Error('Invalid private draft')
    }
    draft.profile = known
  }
  if (expected && (expected.profile !== draft?.profile || (expected.run && expected.run !== state.run))) {
    throw Error('Unexpected applicant or session')
  }
  if (!['ready', 'review', 'done'].includes(state?.phase) ||
      (expected?.draft && !draft) || (draft && state.phase === 'done') ||
      (state.view !== undefined && state.view !== 'form' && !(state.phase === 'review' && state.view === 'resume')) ||
      typeof state.run !== 'string' || !state.run || !Number.isSafeInteger(state.revision) ||
      state.revision < 0 || typeof state.image !== 'string' || state.image.length > 1024 * 1024 ||
      !state.image.startsWith('iVBORw0KGgo') || !/^[A-Za-z0-9+/]+=*$/.test(state.image)) {
    throw Error('Invalid practice view')
  }
  return {
    phase: state.phase, run: state.run, revision: state.revision, view: state.view || 'form',
    ...(draft ? { draft } : { month: months.includes(state.month) ? state.month : '', agreed: state.agreed === true }),
    ...(draft?.profile ? { pdfPage: state.pdfPage, pdfPages: state.pdfPages } : {}),
    image: 'data:image/png;base64,' + state.image,
  }
}

async function post(route, body, token) {
  const headers = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = 'Bearer ' + token
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 70000)
  try {
    const response = await fetch('/bridge/' + route, {
      method: 'POST', body: JSON.stringify(body), headers, credentials: 'omit',
      signal: controller.signal, mode: 'same-origin', cache: 'no-store',
      redirect: 'error', referrerPolicy: 'no-referrer',
    })
    if (!response.ok) throw Object.assign(Error('Practice unavailable'), { status: response.status })
    return await response.json()
  } finally {
    clearTimeout(timer)
  }
}

// Only the closure sees the bearer. Send just the run and revision for each
// change. A lost response must be reconciled with state, never by replaying it.
export function createPractice() {
  let token, current, draftId, expected, profiles = [], pending = false
  function discardPosting() { draftId = null }
  function forget() {
    profiles = []
    token = current = draftId = expected = null
  }
  function accept(state) {
    try {
      current = snapshot(state, profiles, expected)
      expected = current.run ? { run: current.run, draft: !!current.draft, profile: current.draft?.profile } : null
      return current
    } catch {
      forget()
      throw Object.assign(Error('Invalid practice view'), { status: 403 })
    }
  }
  async function connect(launch) {
    if (token || pending || !launch) throw Error('Invalid launch')
    const { initData, ticket: value } = launch
    const body = typeof initData === 'string' && initData ? { initData }
      : typeof value === 'string' && ticket.test(value) ? { ticket: value } : null
    if (!body) throw Error('Invalid launch')
    pending = true
    try {
      const session = await post('session', body)
      if (typeof session?.token !== 'string' || !session.token) throw Error('Missing session')
      profiles = people(session.profiles)
      accept(session.state)
      token = session.token
      return current
    } finally {
      pending = false
    }
  }
  async function run(op, value) {
    if (!token || pending) throw Error('No available session')
    const body = { op }
    if (op === 'draft') {
      if (current?.phase !== 'idle' || !draftId) throw Error('No available draft')
      body.draftId = draftId
      const person = profiles.find(p => p.id === value)
      if (value !== undefined && !person) throw Error('Unknown profile')
      if (person) body.profileId = person.id
      expected = { draft: true, profile: person }
    } else if (op === 'action' || op === 'stop') {
      if (!current?.run) throw Error('No active practice')
      body.run = current.run
      body.revision = current.revision
      if (op === 'action') {
        const action = value
        const allowed = current.view === 'resume' ? action === 'form' ||
            (action === 'next' && current.pdfPage < current.pdfPages) ||
            (action === 'prev' && current.pdfPage > 1)
          : current.phase === 'ready' ? action === 'fill'
          : current.draft ? action === 'resume'
          : current.phase === 'review' && reviewActions.includes(action)
        if (!allowed) throw Error('Invalid practice action')
        body.action = action
      }
    } else if (op !== 'state' && (op !== 'start' || current?.phase !== 'idle')) {
      throw Error('Invalid operation')
    } else if (op === 'start') {
      expected = { draft: false }
    }
    pending = true
    try {
      accept(await post('run', body, token))
      if (current.phase !== 'idle' || op !== 'state') discardPosting()
      return current
    } catch (err) {
      if (err.status === 401 || err.status === 403) forget()
      if (op === 'draft' && [400, 404, 410].includes(err.status)) {
        discardPosting()
        expected = null
        err.expiredDraft = true
      } else {
        current = null
      }
      throw err
    } finally {
      pending = false
    }
  }
  async function readPosting(url) {
    if (!token || pending || current?.phase !== 'idle') throw Error('No available session')
    discardPosting()
    const ref = postingRef(url)
    if (!ref) throw Object.assign(Error('Invalid link'), { status: 400 })
    pending = true
    try {
      const result = await post('posting', ref, token)
      const job = postingText(result?.job, ref)
      if (typeof result.draftId === 'string' && draftHandle.test(result.draftId)) {
        draftId = result.draftId
        job.canDraft = true
      }
      return job
    } catch (err) {
      if (err.status === 401 || err.status === 403) forget()
      throw err
    } finally {
      pending = false
    }
  }
  return { connect, run, readPosting, discardPosting, profiles: () => profiles }
}
