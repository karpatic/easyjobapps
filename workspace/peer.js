// One independently revocable secret per owner/recipient pair. Never send the
// pairing ticket or CryptoKey to the mailbox. Authenticated context binds direction.
import { mergeChanges } from './merge.js'
const enc = new TextEncoder(),
  dec = new TextDecoder('utf-8', { fatal: true })
export function encode(bytes) {
  let s = ''
  for (let i = 0; i < bytes.length; i += 16384) s += String.fromCharCode(...bytes.subarray(i, i + 16384))
  return btoa(s)
}
const decode = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
const uuid = () => crypto.randomUUID()
const fail = (message) => {
  throw Error(message)
}
const keyOf = (secret) => crypto.subtle.importKey('raw', decode(secret), 'AES-GCM', false, ['encrypt', 'decrypt'])
const side = (p) => (p.host ? 'owner' : 'peer')
export function endpoint(raw) {
  const url = new URL(raw)
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/' ||
    !(
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    )
  )
    fail('Use an HTTPS origin or a local loopback address.')
  return url.origin
}
export function pair(profile, label, role = 'viewer', canSubmit = false, relay = null) {
  if (profile.mode !== 'local' || profile.role !== 'owner' || !['viewer', 'manager'].includes(role))
    fail('Only a local owner can add a peer.')
  const id = uuid(),
    secret = encode(crypto.getRandomValues(new Uint8Array(32)))
  const base = { id, profile: profile.id, role, canSubmit: role === 'manager' && canSubmit, secret }
  const link = {
    ...base,
    host: true,
    label,
    mail: relay && { origin: endpoint(relay.origin), token: relay.owner },
    cursor: 0,
    sent: [],
  }
  const ticket =
    'FJA1.' +
    encode(
      enc.encode(
        JSON.stringify({
          ...base,
          name: profile.name,
          mail: relay && { origin: link.mail.origin, token: relay.peer },
        }),
      ),
    )
  return { link, ticket }
}
export function readTicket(ticket) {
  if (ticket.length > 4096 || !ticket.startsWith('FJA1.')) fail('Invalid device invitation.')
  const { id, profile, name, role, canSubmit, secret, mail } = JSON.parse(dec.decode(decode(ticket.slice(5))))
  const valid = (value) => typeof value === 'string' && /^[0-9a-f-]{36}$/.test(value)
  if (
    !valid(id) ||
    !valid(profile) ||
    typeof name !== 'string' ||
    !name.trim() ||
    name.length > 120 ||
    !['manager', 'viewer'].includes(role) ||
    typeof canSubmit !== 'boolean' ||
    typeof secret !== 'string' ||
    decode(secret).length !== 32 ||
    (mail && (!/^[a-zA-Z0-9_-]{32,90}$/.test(mail.token) || endpoint(mail.origin) !== mail.origin))
  )
    fail('Invalid device invitation.')
  const link = {
    id,
    profile,
    role,
    canSubmit: role === 'manager' && canSubmit,
    secret,
    label: 'Profile owner',
    host: false,
    mail: mail ? { origin: mail.origin, token: mail.token } : null,
    cursor: 0,
    sent: [],
  }
  return { id: profile, name, role, canSubmit: link.canSubmit, mode: 'peer', log: [], links: [link] }
}
function params(link, iv, outbound, purpose) {
  const sender = outbound ? side(link) : link.host ? 'peer' : 'owner'
  return {
    name: 'AES-GCM',
    iv,
    additionalData: enc.encode(JSON.stringify(['fja1', link.id, link.profile, sender, purpose])),
  }
}
export async function seal(link, payload, purpose = 'ops') {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const cipher = await crypto.subtle.encrypt(
    params(link, iv, true, purpose),
    await keyOf(link.secret),
    enc.encode(JSON.stringify(payload)),
  )
  return encode(iv) + '.' + encode(new Uint8Array(cipher))
}
export async function open(link, packet, purpose = 'ops') {
  if (typeof packet !== 'string' || packet.length > 16 * 1024 * 1024) fail('Invalid packet size.')
  const [nonce, body, ...extra] = packet.split('.')
  if (nonce.length !== 16 || !body || extra.length) fail('Invalid packet.')
  try {
    return JSON.parse(
      dec.decode(
        await crypto.subtle.decrypt(
          params(link, decode(nonce), false, purpose),
          await keyOf(link.secret),
          decode(body),
        ),
      ),
    )
  } catch {
    fail('Cannot verify this update. Check the pairing and direction.')
  }
}
function active(profile, link) {
  if (!link || !profile.links.includes(link) || profile.id !== link.profile || link.disabled)
    fail('Device is no longer paired.')
}
export function outgoing(profile, link, known = []) {
  active(profile, link)
  const ids = new Set(known)
  return profile.log.filter(
    (change) => !ids.has(change.id) && (link.host || (link.role === 'manager' && change.actor === link.id)),
  )
}
// Same allowlist at the local edit and remote merge boundaries. A paired
// manager can request work and report results, never issue an owner grant.
export function canReport(link, key) {
  return link?.role === 'manager' && link.canSubmit && !link.mail && !link.disabled &&
    /^apply:(request|attempt|declined):/.test(key)
}
// A departing manager can return its own delivery history, never new work,
// applicant edits or permission changes. A lost acknowledgement is replayable.
export function deliveryReport(link, c) {
  return link.canSubmit && link.role === 'manager' && !link.mail &&
    c?.profile === link.profile && c.actor === link.id && c.kind === 'set' &&
    (c.collection === 'submissions' ||
      (c.collection === 'settings' && /^apply:(attempt|declined):/.test(c.key)))
}
export function receiveFinal(profile, link, nonce, reports) {
  if (!link?.host || !link.disabled || !nonce || link.revoking !== nonce ||
      profile.id !== link.profile || !profile.links.includes(link) ||
      !Array.isArray(reports) || !reports.every(c => deliveryReport(link,c)))
    fail('Invalid final delivery history.')
  profile.log = mergeChanges(profile.log, reports)
  profile.links = profile.links.filter(l => l !== link)
}
export function receive(profile, link, changes) {
  active(profile, link)
  if (!Array.isArray(changes) || changes.length > 256) fail('Invalid update batch.')
  for (const c of changes) {
    if (c.profile !== profile.id) fail('Unexpected profile.')
    if (
      link.host &&
      (link.role !== 'manager' ||
        c.actor !== link.id ||
        (c.collection === 'settings' && !/^work:(device|request):/.test(c.key) &&
          !(c.kind === 'set' && canReport(link,c.key))) ||
        (c.collection === 'submissions' && !link.canSubmit))
    )
      fail('Update outside the granted permissions.')
  }
  profile.log = mergeChanges(profile.log, changes)
}
export function batches(changes) {
  const result = []
  let size = 0,
    batch = []
  for (const op of changes) {
    const bytes = enc.encode(JSON.stringify(op)).length + 1
    if (batch.length >= 128 || size + bytes > 8700000) {
      if (batch.length) result.push(batch)
      batch = []
      size = 0
    }
    size += bytes
    batch.push(op)
  }
  if (batch.length) result.push(batch)
  return result
}
// Only the active first-party tab observes its host. No extra requests,
// cross-origin checks, persisted state or automatic reload of an open form.
export function watchRelease(changed) {
  let initial
  return (release) => {
    if (!/^[0-9a-f]{16}$/.test(release || '')) return
    initial ??= release
    if (initial !== release) changed()
  }
}
const observeRelease = watchRelease(() => window.dispatchEvent(new Event('fja-release-changed')))

export async function rpc(origin, action, token, data, browserSession = false) {
  // Only the hosted browser's sign-in and sign-out handlers use its HttpOnly cookie.
  // Mini App, sync, standalone clients and optional peer hosts keep omitting credentials.
  if (browserSession && (origin !== 'https://app.easyjobapps.com' || location.origin !== origin ||
    location.pathname !== '/workspace/' || window.top !== window || !['/api/telegram','/api/logout'].includes(action)))
    fail('Open your workspace directly.')
  const res = await fetch(endpoint(origin) + action, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify(data),
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    credentials: browserSession ? 'same-origin' : 'omit',
    cache: 'no-store',
    signal: AbortSignal.timeout(action === '/api/draft' || (action === '/api/boards' && data?.op === 'submit') ? 55000 : 25000),
  })
  if (typeof window !== 'undefined' && origin === window.location.origin && action.startsWith('/api/'))
    observeRelease(res.headers?.get?.('X-Workspace-Release'))
  let response
  try {
    response = await res.json()
  } catch {
    throw Error('Check the host address. Expected a Free Job Apps service.')
  }
  if (!res.ok) throw Object.assign(Error(response.error || 'Request refused.'), { status: res.status })
  return response
}
export async function mailbox(profile, link, request = rpc) {
  active(profile, link)
  const send = (action, data) => request(link.mail.origin, '/mail/' + action, link.mail.token, data)
  {
    const { packets } = await send('take', { cursor: link.cursor })
    for (const { seq, packet } of packets) {
      if (!Number.isSafeInteger(seq) || seq <= link.cursor) fail('Invalid mailbox sequence.')
      receive(profile, link, await open(link, packet))
      link.cursor = seq
    }
    // Cursor acknowledged on the NEXT sync only, after committing to IndexedDB.
  }
  for (const batch of batches(outgoing(profile, link, link.sent))) {
    await send('send', { tag: uuid(), packet: await seal(link, batch) })
    link.sent.push(...batch.map((c) => c.id))
  }
}
