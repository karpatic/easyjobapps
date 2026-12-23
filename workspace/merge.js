// A log belongs to one applicant. Transport code authenticates the author and
// enforces profile permissions before passing operations to the merge engine.
const collections = ['fields', 'skills', 'applications', 'documents', 'submissions', 'settings']
const applicationFields = ['title', 'company', 'url', 'status', 'notes']
const required = ['id', 'profile', 'actor', 'device', 'clock', 'kind', 'collection', 'key']
const allowed = [...required, 'value', 'after']
const maxCounter = 0x7fffffff
const maxSkew = 5 * 60 * 1000
const validated = new WeakSet()

function check(condition, message = 'Invalid profile change.') {
  if (!condition) throw new TypeError(message)
}

function record(value) {
  return !!value && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value))
}

function text(value, limit = 131072) {
  return typeof value === 'string' && value.length <= limit && !/[\u0000\ud800-\udfff]/u.test(value)
}

function id(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9_@.:-]{1,128}$/.test(value)
}

function validKey(key) {
  return (
    text(key, 512) &&
    !!key.trim() &&
    !/[\u0000-\u001f\u007f]/.test(key) &&
    !['__proto__', 'constructor', 'prototype'].includes(key)
  )
}

// The extension adapter also uses an explicit allowlist. Never serialize the
// complete local profile, which may include provider and Telegram credentials.
function shareableKey(key) {
  const normalized = key
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z]/g, '')
  return !/(?:password|passwd|secret|credential|apikey|openaikey|token|cookie|privatekey|authorization)/.test(
    normalized,
  )
}

export function skillKey(label) {
  check(text(label, 512), 'Invalid skill.')
  return label.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
}

function pdf(value) {
  if (
    !record(value) ||
    Object.keys(value).length !== 3 ||
    !validKey(value.name) ||
    value.name.length > 255 ||
    value.mime !== 'application/pdf'
  )
    return false
  // At most 6 MiB of PDF bytes, without a data-URL prefix. Check the %PDF-
  // header and canonical base64 padding without allocating a second large buffer.
  const data = value.data
  return (
    typeof data === 'string' &&
    data.length <= 8 * 1024 * 1024 &&
    data.length % 4 === 0 &&
    /^JVBERi[0-3]/.test(data) &&
    /^[a-zA-Z0-9+/]+={0,2}$/.test(data) &&
    (!data.endsWith('=') || (data.endsWith('==') ? /[AQgw]==$/ : /[AEIMQUYcgkosw048]=$/).test(data))
  )
}

function validateValue({ collection, key, value }) {
  switch (collection) {
    case 'fields':
    case 'settings':
      check(shareableKey(key), 'Credentials must stay on this device.')
      check(text(value), 'Invalid or oversized text field.')
      break
    case 'skills':
      check(key === skillKey(value), 'Use the normalized skill as its key.')
      break
    case 'applications':
      check(
        record(value) &&
          Object.keys(value).length > 0 &&
          Object.entries(value).every(([k, v]) => applicationFields.includes(k) && text(v)),
        'Invalid application update.',
      )
      break
    case 'documents':
      check(pdf(value), 'Choose a PDF up to 6 MiB.')
      break
    case 'submissions':
      check(
        record(value) &&
          Object.keys(value).length <= 16 &&
          validKey(value.job) &&
          text(value.at, 4096) &&
          value.at.trim() &&
          Object.entries(value).every(([k, v]) => validKey(k) && shareableKey(k) && text(v, 4096)),
        'Invalid submission record.',
      )
      break
  }
}

function immutableChange(change, now) {
  // Enforce the clock limit on every receipt, even for a previously frozen event.
  if (!validated.has(change)) {
    check(
      record(change) &&
        required.every((k) => Object.hasOwn(change, k)) &&
        Object.keys(change).every((k) => allowed.includes(k)),
    )
    check([change.id, change.profile, change.actor, change.device].every(id))
    check(collections.includes(change.collection) && validKey(change.key))
    const clock = change.clock
    check(
      Array.isArray(clock) &&
        clock.length === 2 &&
        Number.isSafeInteger(clock[0]) &&
        clock[0] >= 0 &&
        Number.isInteger(clock[1]) &&
        clock[1] >= 0 &&
        clock[1] <= maxCounter,
      'Invalid change clock.',
    )
    if (change.kind === 'set') {
      check(Object.hasOwn(change, 'value'))
      if (Object.hasOwn(change, 'after')) {
        check(id(change.after) && change.after !== change.id && change.collection !== 'submissions')
      }
      validateValue(change)
    } else {
      check(
        change.kind === 'remove' &&
          change.collection !== 'submissions' &&
          !Object.hasOwn(change, 'value') &&
          !Object.hasOwn(change, 'after'),
      )
    }
    const copy = { ...change, clock: Object.freeze([...clock]) }
    if (record(copy.value)) copy.value = Object.freeze({ ...copy.value })
    change = Object.freeze(copy)
    validated.add(change)
  }
  check(change.clock[0] <= now + maxSkew, 'Change is more than five minutes ahead. Check device clocks.')
  return change
}

// Compare strings by code units. localeCompare would make ties depend on device locale.
function compare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0
}

function order(a, b) {
  return (
    a.clock[0] - b.clock[0] ||
    a.clock[1] - b.clock[1] ||
    compare(a.device, b.device) ||
    compare(a.actor, b.actor) ||
    compare(a.id, b.id)
  )
}

function sameChange(a, b) {
  if (a === b) return true
  if (
    order(a, b) ||
    a.profile !== b.profile ||
    a.kind !== b.kind ||
    a.collection !== b.collection ||
    a.key !== b.key ||
    a.after !== b.after
  )
    return false
  if (!record(a.value)) return a.value === b.value
  return (
    Object.keys(a.value).length === Object.keys(b.value).length &&
    Object.entries(a.value).every(([key, value]) => b.value[key] === value)
  )
}

// This operation is a set union. A repeated id with different contents is
// corruption, never an instruction to rewrite a recorded event.
export function mergeChanges(log, incoming, now = Date.now()) {
  check(Array.isArray(log) && Array.isArray(incoming), 'Expected two change lists.')
  check(Number.isSafeInteger(now) && now >= 0, 'Invalid local clock.')
  const byId = new Map()
  const submissions = new Set()
  let profile
  for (const batch of [log, incoming]) {
    for (const raw of batch) {
      const change = immutableChange(raw, now)
      profile ??= change.profile
      check(change.profile === profile, 'Changes belong to different profiles.')
      const known = byId.get(change.id)
      if (known) {
        check(sameChange(change, known), 'Conflicting copies of the same change.')
        continue
      }
      if (change.collection === 'submissions') {
        check(!submissions.has(change.key), 'Submission records cannot be overwritten.')
        submissions.add(change.key)
      }
      byId.set(change.id, change)
    }
  }
  return Object.freeze([...byId.values()].sort(order))
}

function target(change) {
  return change.collection + ':' + change.key
}

// Each delete starts a new generation. A device that hasn't seen the delete
// cannot put the old value back, even with a later offline timestamp.
function latestRemovals(log) {
  const removed = new Map()
  for (const change of log) {
    if (change.kind === 'remove') removed.set(target(change), change)
  }
  return removed
}

function active(change, removal) {
  return change.kind === 'set' && change.after === removal?.id && (!removal || order(removal, change) < 0)
}

export function deletedChange(log, collection, key) {
  const sorted = mergeChanges([], log)
  const removal = sorted.findLast((c) => c.collection === collection && c.key === key && c.kind === 'remove')
  if (removal && !sorted.some((c) => c.collection === collection && c.key === key && active(c, removal))) {
    return removal
  }
  return undefined
}

function replay(sorted) {
  const state = Object.fromEntries(collections.map((name) => [name, {}]))
  const jobs = new Set()
  const duplicates = new Set()
  const removed = latestRemovals(sorted)
  for (const change of sorted) {
    if (!active(change, removed.get(target(change)))) continue
    const { collection, key, value } = change
    const bucket = state[collection]
    if (collection === 'applications') {
      // Each operation contains only the fields that changed on its originating device.
      if (!Object.hasOwn(bucket, key)) bucket[key] = {}
      Object.assign(bucket[key], value)
    } else {
      bucket[key] = value
      if (collection === 'submissions') {
        if (jobs.has(value.job)) duplicates.add(value.job)
        jobs.add(value.job)
      }
    }
  }
  state.duplicates = [...duplicates]
  return state
}

export function materialize(log) {
  return replay(mergeChanges([], log))
}

// Hybrid clock: keep causal order if our wall clock has moved back, or if
// another device is slightly ahead. Wall time still orders disconnected edits.
function nextClock(log, now) {
  const prior = log.at(-1)?.clock
  if (!prior || now > prior[0]) return [now, 0]
  return prior[1] < maxCounter ? [prior[0], prior[1] + 1] : [prior[0] + 1, 0]
}

export function makeChange(log, input, now = Date.now()) {
  const sorted = mergeChanges([], log, now)
  const { profile, actor, device, collection, kind = 'set' } = input
  check(!sorted.length || sorted[0].profile === profile, 'Changes belong to different profiles.')
  let { key, value } = input
  if (collection === 'skills') key = skillKey(kind === 'set' ? value : key)
  const change = {
    id: globalThis.crypto.randomUUID(),
    profile,
    actor,
    device,
    clock: nextClock(sorted, now),
    kind,
    collection,
    key,
  }
  if (kind === 'set') {
    if (collection === 'submissions') {
      if (key === undefined) change.key = change.id
      check(
        !sorted.some((c) => c.collection === collection && c.key === change.key),
        'Submission records cannot be overwritten.',
      )
    }
    const removal = sorted.findLast((c) => c.collection === collection && c.key === key && c.kind === 'remove')
    if (removal) change.after = removal.id
    if (collection === 'applications') {
      validateValue({ collection, key, value })
      const rows = replay(sorted).applications
      if (Object.hasOwn(rows, key)) {
        value = Object.fromEntries(Object.entries(value).filter(([k, v]) => v !== rows[key][k]))
        check(Object.keys(value).length, 'This application is already up to date.')
      }
    }
    change.value = value
  }
  return immutableChange(change, now)
}

// Restoration creates a new attributed edit. It never rewrites the selected
// change or the history following it. A job patch restores the whole job as
// it looked at that point, clearing fields first added afterwards.
export function restoreChange(log, id, { actor, device }, now = Date.now()) {
  const sorted = mergeChanges([], log, now)
  const index = sorted.findIndex((change) => change.id === id)
  check(index >= 0, 'Unknown change.')
  const { collection, key, profile, kind, value, after } = sorted[index]
  check(collection !== 'submissions', 'Submission records cannot be restored or removed.')
  const input = { actor, device, collection, key, profile, kind, value }
  if (collection === 'applications' && kind === 'set') {
    const snapshot = {}
    for (const change of sorted.slice(0, index + 1)) {
      if (
        change.collection === collection &&
        change.key === key &&
        change.kind === 'set' &&
        change.after === after
      )
        Object.assign(snapshot, change.value)
    }
    const rows = replay(sorted).applications
    if (Object.hasOwn(rows, key)) {
      for (const field of Object.keys(rows[key])) snapshot[field] ??= ''
    }
    input.value = snapshot
  }
  return makeChange(sorted, input, now)
}
