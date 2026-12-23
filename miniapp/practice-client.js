// A private practice session never reads the browser's profile or saved job.
import { postingRef, postingText } from './posting.js'

export const months = 'January February March April May June July August September October November December'.split(' ')
const reviewActions = ['resume', 'no-month', ...months, 'agree', 'clear', 'finish']
const ticket = /^[A-Za-z0-9_-]{43}$/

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

function snapshot(state) {
  if (state?.phase === 'idle') return { phase: 'idle' }
  if (!['ready', 'review', 'done'].includes(state?.phase) ||
      (state.view !== undefined && state.view !== 'form' && !(state.phase === 'review' && state.view === 'resume')) ||
      typeof state.run !== 'string' || !state.run || !Number.isSafeInteger(state.revision) ||
      state.revision < 0 || typeof state.image !== 'string' || state.image.length > 1024 * 1024 ||
      !state.image.startsWith('iVBORw0KGgo') || !/^[A-Za-z0-9+/]+=*$/.test(state.image)) {
    throw Error('Invalid practice view')
  }
  return {
    phase: state.phase, run: state.run, revision: state.revision, view: state.view || 'form',
    month: months.includes(state.month) ? state.month : '', agreed: state.agreed === true,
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
  let token, current, pending = false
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
      current = snapshot(session.state)
      token = session.token
      return current
    } finally {
      pending = false
    }
  }
  async function run(op, action) {
    if (!token || pending) throw Error('No available session')
    const body = { op }
    if (op === 'action' || op === 'stop') {
      if (!current?.run) throw Error('No active practice')
      body.run = current.run
      body.revision = current.revision
      if (op === 'action') {
        const allowed = current.view === 'resume' ? action === 'form'
          : current.phase === 'ready' ? action === 'fill'
          : current.phase === 'review' && reviewActions.includes(action)
        if (!allowed) throw Error('Invalid practice action')
        body.action = action
      }
    } else if (op !== 'state' && (op !== 'start' || current?.phase !== 'idle')) {
      throw Error('Invalid operation')
    }
    pending = true
    try {
      current = snapshot(await post('run', body, token))
      return current
    } catch (err) {
      if (err.status === 401 || err.status === 403) token = null
      current = null
      throw err
    } finally {
      pending = false
    }
  }
  async function readPosting(url) {
    if (!token || pending || current?.phase !== 'idle') throw Error('No available session')
    const ref = postingRef(url)
    if (!ref) throw Object.assign(Error('Invalid link'), { status: 400 })
    pending = true
    try {
      const result = await post('posting', ref, token)
      return postingText(result?.job, ref)
    } catch (err) {
      if (err.status === 401 || err.status === 403) token = null
      throw err
    } finally {
      pending = false
    }
  }
  return { connect, run, readPosting }
}
