// Normalize previously saved messages as well as new browser chat entries.
const VALID_ROLES = new Set(['user', 'assistant'])
const VALID_SOURCES = new Set(['browser', 'telegram'])
const asText = (value) => typeof value === 'string' ? value : ''

function normalizeCreatedAt(value, now = () => new Date()) {
  const parsed = Date.parse(asText(value))
  if (!Number.isNaN(parsed)) return new Date(parsed).toISOString()
  return now().toISOString()
}

function createFallbackId(now = () => new Date()) {
  return `relay-${now().getTime()}-${Math.random().toString(16).slice(2)}`
}

function createRelayMessage({
  id = '',
  role = '',
  content = '',
  text = '',
  source = 'browser',
  origin = '',
  type = 'text',
  createdAt = '',
  replyTo = '',
  cryptoImpl = globalThis.crypto,
  now = () => new Date(),
} = {}) {
  const nextRole = asText(role).trim()
  const nextContent = asText(content).trim() || asText(text).trim()
  const nextType = asText(type).trim() || 'text'
  if (nextType !== 'text') return null
  if (!VALID_ROLES.has(nextRole) || !nextContent) return null

  const nextOrigin = asText(origin).trim()
  const mappedSource = nextOrigin === 'telegram'
    ? 'telegram'
    : nextOrigin === 'extension'
      ? 'browser'
      : asText(source).trim()
  const nextSource = VALID_SOURCES.has(mappedSource) ? mappedSource : 'browser'
  const nextId = asText(id).trim() || cryptoImpl?.randomUUID?.() || createFallbackId(now)
  const event = {
    id: nextId,
    role: nextRole,
    content: nextContent,
    source: nextSource,
    createdAt: normalizeCreatedAt(createdAt, now),
  }
  const nextReplyTo = asText(replyTo).trim()
  if (nextReplyTo) event.replyTo = nextReplyTo
  return event
}

function sanitizeRelayMessages(messages = []) {
  return messages
    .map((message) => createRelayMessage(message || {}))
    .filter(Boolean)
}

function mergeRelayMessages(current = [], incoming = []) {
  const merged = []
  const seen = new Set()

  for (const message of [...sanitizeRelayMessages(current), ...sanitizeRelayMessages(incoming)]) {
    if (seen.has(message.id)) continue
    seen.add(message.id)
    merged.push(message)
  }

  return merged.sort((left, right) => {
    const leftTime = Date.parse(left.createdAt)
    const rightTime = Date.parse(right.createdAt)
    if (leftTime !== rightTime) return leftTime - rightTime
    return left.id.localeCompare(right.id)
  })
}

export { createRelayMessage, mergeRelayMessages }
