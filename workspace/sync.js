import { makeChange, restoreChange, mergeChanges } from './merge.js'
import { batches, rpc, mailbox, canReport } from './peer.js'
// Questions, approval replies and reusable answers never enter the offline log.
// A server revision selects this tab's current view, scoped to a single grant.
const teams = new Map()
export function teamFor(p) {
  const view = teams.get(p?.id)
  if (view && p.teamVersion === view.version && p.role === view.role) return view.data
}
export function setTeam(p, team) {
  if (!team || !hosted(p) || p.role === 'viewer') {
    teams.delete(p.id)
    delete p.teamVersion
    return
  }
  const prior = teams.get(p.id)
  if (
    prior &&
    prior.role === p.role &&
    prior.version === p.teamVersion &&
    JSON.stringify(prior.data) === JSON.stringify(team)
  )
    return
  const version = team.version || crypto.randomUUID()
  p.teamVersion = version
  teams.set(p.id, { data: team, version, role: p.role })
}
export const hosted = (p) => p.mode === 'hosted'
export function profileById(state, id = state.active) {
  return state.profiles.find((p) => p.id === id)
}
export function localProfile(name) {
  if (!name?.trim() || name.trim().length > 100) throw Error('Choose a profile name up to 100 characters.')
  return {
    id: crypto.randomUUID(),
    mode: 'local',
    name: name.trim(),
    log: [],
    links: [],
    role: 'owner',
    canSubmit: true,
  }
}
export function select(state, id) {
  if (!profileById(state, id)) throw Error('Profile unavailable.')
  state.active = id
}
export function edit(state, p, collection, key, value, restoreId) {
  if (
    !p ||
    !['owner', 'manager'].includes(p.role) ||
    (collection === 'settings' && p.role !== 'owner' && (restoreId ||
      (!/^work:(device|request):/.test(key) && !(p.mode === 'peer' && p.canSubmit &&
        value !== undefined && canReport(p.links[0],key))))) ||
    (collection === 'submissions' && !p.canSubmit)
  )
    throw Error('You do not have permission to change this record.')
  const actor = hosted(p) ? state.auth.account.id : p.mode === 'peer' ? p.links[0].id : state.device
  const by = { actor, device: state.device }
  let op
  if (restoreId) {
    const old = p.log.find((c) => c.id === restoreId)
    if (!old || old.collection !== collection) throw Error('Invalid history item.')
    op = restoreChange(p.log, restoreId, by)
  } else
    op = makeChange(p.log, {
      ...by,
      profile: p.id,
      kind: value === undefined ? 'remove' : 'set',
      collection,
      key,
      value,
    })
  p.log = mergeChanges(p.log, [op])
  if (hosted(p)) p.pending.push(op.id)
}
export function applySnapshot(state, p, snapshot) {
  for (const collection of ['fields', 'skills', 'documents', 'applications', 'submissions']) {
    for (const [key, value] of Object.entries(snapshot[collection] || {})) edit(state, p, collection, key, value)
  }
}
export const api = (state, action, data = {}) => rpc(state.auth.origin, '/api/' + action, state.auth.token, data)
export function forgetSession(state) {
  teams.clear()
  state.profiles = state.profiles.filter((p) => !hosted(p))
  if (!profileById(state)) state.active = state.profiles[0]?.id || null
  state.auth = null
  state.people = {}
}
export async function refresh(state) {
  const me = await api(state, 'me')
  if (me.account.id !== state.auth.account.id) throw Error('Account changed. Sign in again.')
  state.auth.canCreate = me.canCreate !== false
  state.auth.inviteOnly = !!me.inviteOnly
  state.auth.approvalPending = !!me.approvalPending
  state.auth.teamEnabled = !!me.teamEnabled
  state.auth.deliveryEnabled = !!me.deliveryEnabled
  state.auth.postingsEnabled = !!me.postingsEnabled
  state.auth.boardsEnabled = !!me.boardsEnabled
  state.auth.account = me.account
  state.auth.telegramEnabled = me.telegramEnabled
  state.auth.browserEnabled = me.browserEnabled
  const local = state.profiles.filter((p) => !hosted(p))
  const profiles = me.profiles.map((row) => {
    if (
      !['owner', 'manager', 'viewer'].includes(row.role) ||
      typeof row.name !== 'string' ||
      typeof row.id !== 'string' ||
      typeof row.canSubmit !== 'boolean'
    )
      throw Error('Invalid hosted membership.')
    let p = profileById(state, row.id)
    if (p && !hosted(p)) throw Error('Conflicting profile identity.')
    if (!p || p.role !== row.role || p.canSubmit !== row.canSubmit)
      p = { mode: 'hosted', id: row.id, log: [], cursor: 0, pending: [], links: [] }
    if (p.role !== row.role || !me.teamEnabled || row.role === 'viewer') setTeam(p, null)
    return Object.assign(p, {
      name: row.name,
      role: row.role,
      owner: row.owner,
      canSubmit: row.canSubmit,
      telegram: row.telegram,
    })
  })
  const removed = state.profiles.filter((p) => hosted(p) && !profiles.some((r) => r.id === p.id))
  for (const row of removed) teams.delete(row.id)
  state.profiles = [...local, ...profiles]
  if (!profileById(state)) state.active = profiles[0]?.id || local[0]?.id || null
  return removed.length
}
export async function syncHosted(state, p, call = api) {
  const waiting = new Set(p.pending)
  const parts = batches(p.log.filter((op) => waiting.has(op.id)))
  let more = false
  do {
    const push = parts.shift() || []
    const withTeam = !!state.auth?.teamEnabled && p.role !== 'viewer' && !parts.length
    const result = await call(state, 'sync', {
      profile: p.id,
      cursor: p.cursor,
      changes: push,
      ...(withTeam ? { withTeam } : {}),
    })
    if (
      result.changes.some((op) => op.profile !== p.id) ||
      !Number.isSafeInteger(result.cursor) ||
      result.cursor < p.cursor ||
      (result.more && result.cursor === p.cursor)
    )
      throw Error('Invalid sync response.')
    p.log = mergeChanges(p.log, result.changes)
    state.people = { ...state.people, ...result.authors }
    p.cursor = result.cursor
    more = result.more
    if (withTeam && !more) setTeam(p, result.team)
    for (const op of push) waiting.delete(op.id)
    p.pending = [...waiting]
  } while (more || parts.length)
  p.updated = Date.now()
}
export async function syncAll(state) {
  const issues = []
  if (state.auth) {
    try {
      const removed = await refresh(state)
      if (removed) issues.push('Access changed. Removed unavailable profiles from this device.')
      for (const p of state.profiles.filter(hosted)) {
        try {
          await syncHosted(state, p)
          delete p.error
        } catch (e) {
          if (e.status === 401 || e.status === 403) throw e
          setTeam(p, null)
          p.error = e.message
          issues.push(p.name + ': ' + e.message)
        }
      }
    } catch (e) {
      teams.clear()
      if ([401, 403].includes(e.status)) {
        if (state.profiles.some((p) => hosted(p) && p.pending.length)) state.auth.locked = true
        else forgetSession(state)
        issues.push('Access changed. Sign in again to refresh your profiles.')
      } else issues.push('Host unavailable. Changes remain on this device. ' + e.message)
    }
  }
  for (const p of state.profiles.filter((p) => !hosted(p))) {
    for (const link of p.links) {
      if (!link.mail) continue
      try {
        if (link.disabled) {
          await rpc(link.mail.origin, '/mail/revoke', link.mail.token, {})
          p.links = p.links.filter((l) => l !== link)
        } else {
          await mailbox(p, link)
          p.updated = Date.now()
          delete link.error
        }
      } catch (e) {
        link.error = e.message
        issues.push(p.name + ' · ' + link.label + ': ' + e.message)
      }
    }
  }
  return issues
}
