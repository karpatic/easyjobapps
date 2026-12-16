import {
  PROFILE_CHAT_RELAY_ENABLED_KEY,
  scopedProfileStorageKey,
} from '../../../profile_storage.js'

const RELAY_BASE_URL = 'https://chatbot.easyjobapps.com'
const RELAY_TIMEOUT_MS = 8000
const RELAY_POLL_INTERVAL_MS = 7000
const CHAT_RELAY_LABEL = 'chatrelay'
const TELEGRAM_UNAVAILABLE_CODE = 'telegram_unavailable'
const TELEGRAM_UNAVAILABLE_MESSAGE = 'Telegram setup is not active yet.'
const TELEGRAM_START_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/

const VALID_ROLES = new Set(['user', 'assistant'])
const VALID_SOURCES = new Set(['browser', 'telegram'])
const VALID_RELAY_ORIGINS = new Set(['extension', 'telegram'])
const TRANSACTIONAL_RELAY_STATUS_TYPES = new Set(['loading', 'applying', 'regenerating', 'resetting', 'unlinking'])

const asText = (value) => typeof value === 'string' ? value : ''

function chatRelayEnabledStorageKey(profileId) {
  return scopedProfileStorageKey(profileId, PROFILE_CHAT_RELAY_ENABLED_KEY)
}

async function loadChatRelayEnabled(storage, profileId) {
  if (typeof storage?.get !== 'function') return false
  return await storage.get(chatRelayEnabledStorageKey(profileId)) === true
}

async function persistChatRelayEnabled(storage, profileId, enabled) {
  if (typeof storage?.set !== 'function' || typeof storage?.get !== 'function') {
    throw new Error('Unable to save the Telegram relay setting in this browser.')
  }
  const nextEnabled = enabled === true
  const key = chatRelayEnabledStorageKey(profileId)
  await storage.set(key, nextEnabled)
  if (await storage.get(key) !== nextEnabled) {
    throw new Error('Unable to verify the saved Telegram relay setting in this browser.')
  }
  return nextEnabled
}

function isUuidV4(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(asText(value).trim())
}

function normalizeRelayId(value) {
  const relayId = asText(value).trim().toLowerCase()
  return isUuidV4(relayId) ? relayId : ''
}

function isTransactionalRelayStatus(status = {}) {
  return TRANSACTIONAL_RELAY_STATUS_TYPES.has(asText(status?.type).trim())
}

function guardRelayStatusUpdate(setStatus, nextStatus, { preserveTransactional = false } = {}) {
  if (typeof setStatus !== 'function') return
  if (!preserveTransactional) {
    setStatus(nextStatus)
    return
  }
  setStatus((current) => isTransactionalRelayStatus(current) ? current : nextStatus)
}

function createRelaySynchronizationCoordinator() {
  let generation = 0
  let transitionDepth = 0
  let transactionalSyncDepth = 0
  let syncInFlight = false
  let queuedSyncCount = 0
  let syncTail = Promise.resolve()

  const advanceGeneration = () => {
    generation += 1
    return generation
  }

  const invalidate = () => advanceGeneration()

  const isTransitioning = () => transitionDepth > 0
  const isTransactionBusy = () => isTransitioning() || transactionalSyncDepth > 0
  const hasPendingSync = () => syncInFlight || queuedSyncCount > 0

  const beginTransition = () => {
    if (isTransitioning() || transactionalSyncDepth > 0) return null

    const ready = syncTail.then(() => {}, () => {})
    const startedGeneration = advanceGeneration()
    transitionDepth += 1
    let active = true

    const finish = () => {
      if (!active) return generation
      active = false
      transitionDepth = Math.max(0, transitionDepth - 1)
      return generation === startedGeneration ? advanceGeneration() : generation
    }

    return {
      generation: startedGeneration,
      ready,
      finish,
      fail: finish,
      complete: finish,
    }
  }

  const runSync = async ({
    relayClient,
    relayId,
    messages = [],
    poll = false,
    transactional = false,
    internal = false,
    epoch,
    onResult,
    onError,
  } = {}) => {
    if (typeof relayClient?.sync !== 'function') {
      throw new Error('Telegram relay sync is unavailable.')
    }

    if (isTransitioning() && !internal) return { skipped: true, reason: 'transition' }
    if (poll && hasPendingSync()) return { skipped: true, reason: 'sync_in_flight' }

    const givenEpoch = Number(epoch)
    const startedGeneration = Number.isFinite(givenEpoch) ? givenEpoch : generation
    if (transactional) transactionalSyncDepth += 1
    queuedSyncCount += 1

    const execute = async () => {
      queuedSyncCount = Math.max(0, queuedSyncCount - 1)

      if (generation !== startedGeneration) return { stale: true }

      syncInFlight = true
      try {
        const result = await relayClient.sync({ relayId, messages })
        if (generation !== startedGeneration) return { stale: true, result }
        await onResult?.(result)
        if (generation !== startedGeneration) return { stale: true, result }
        return { stale: false, result }
      } catch (error) {
        if (generation !== startedGeneration) return { stale: true, error }
        if (typeof onError === 'function') {
          await onError(error)
          return { stale: false, error }
        }
        throw error
      } finally {
        syncInFlight = false
      }
    }

    const operation = syncTail.then(execute, execute)
    syncTail = operation.catch(() => {})

    try {
      return await operation
    } finally {
      if (transactional) transactionalSyncDepth = Math.max(0, transactionalSyncDepth - 1)
    }
  }

  return {
    beginTransition,
    getGeneration: () => generation,
    hasPendingSync,
    invalidate,
    isTransitioning,
    isTransactionBusy,
    runSync,
    whenSettled: () => syncTail.then(() => {}, () => {}),
  }
}

function createTelegramQueuedReplyOutbox() {
  const pending = new Map()

  const keyFor = (replyTo) => asText(replyTo).trim()

  const get = (replyTo) => pending.get(keyFor(replyTo)) || null

  const remember = ({
    replyTo,
    assistantMessage,
    relayAssistantMessage = assistantMessage,
    proposedUpdates = [],
  } = {}) => {
    const key = keyFor(replyTo)
    if (!key) throw new Error('Queued Telegram reply is missing an inbound message ID.')

    const existing = pending.get(key)
    if (existing) return existing

    const assistantEvent = createRelayMessage({
      ...(assistantMessage || {}),
      replyTo: assistantMessage?.replyTo || key,
    })
    const relayAssistantEvent = createRelayMessage({
      ...(relayAssistantMessage || {}),
      replyTo: relayAssistantMessage?.replyTo || key,
    })
    if (!assistantEvent || !relayAssistantEvent || assistantEvent.role !== 'assistant' || relayAssistantEvent.role !== 'assistant') {
      throw new Error('Queued Telegram reply is missing a usable assistant event.')
    }
    if (assistantEvent.id !== relayAssistantEvent.id || assistantEvent.replyTo !== key || relayAssistantEvent.replyTo !== key) {
      throw new Error('Queued Telegram reply must keep one stable assistant ID and reply target.')
    }

    const entry = {
      replyTo: key,
      assistantMessage: assistantEvent,
      relayAssistantMessage: relayAssistantEvent,
      proposedUpdates: Array.isArray(proposedUpdates) ? proposedUpdates : [],
    }
    pending.set(key, entry)
    return entry
  }

  return {
    clear: (replyTo) => pending.delete(keyFor(replyTo)),
    clearAll: () => pending.clear(),
    entries: () => Array.from(pending.values()),
    get,
    pendingReplyToIds: () => Array.from(pending.keys()),
    remember,
  }
}

function clearTelegramQueuedReplyBoundaryState({
  outbox,
  processingReplyRef,
  missingKeyMessageRef,
} = {}) {
  const pendingReplyToIds = typeof outbox?.pendingReplyToIds === 'function'
    ? outbox.pendingReplyToIds()
    : []
  const processingReplyId = asText(processingReplyRef?.current).trim()
  const missingKeyMessageId = asText(missingKeyMessageRef?.current).trim()

  if (typeof outbox?.clearAll === 'function') outbox.clearAll()
  if (processingReplyRef && typeof processingReplyRef === 'object') processingReplyRef.current = ''
  if (missingKeyMessageRef && typeof missingKeyMessageRef === 'object') missingKeyMessageRef.current = ''

  return {
    clearedPendingReplyCount: pendingReplyToIds.length,
    clearedProcessingReply: Boolean(processingReplyId),
    clearedMissingKeyMessage: Boolean(missingKeyMessageId),
  }
}

function normalizeCreatedAt(value, now = () => new Date()) {
  const parsed = Date.parse(asText(value))
  if (!Number.isNaN(parsed)) return new Date(parsed).toISOString()
  return now().toISOString()
}

function createFallbackId(now = () => new Date()) {
  return `relay-${now().getTime()}-${Math.random().toString(16).slice(2)}`
}

function getChatRelayId(userData = {}) {
  return normalizeRelayId(userData?.[CHAT_RELAY_LABEL]?.[0]?.text)
}

function validatePersistedChatRelayReadback(saved, expectedRelayId) {
  const normalizedRelayId = normalizeRelayId(expectedRelayId)
  const records = Array.isArray(saved) ? saved : []
  const savedRelayId = getChatRelayId({ [CHAT_RELAY_LABEL]: records })

  if (!normalizedRelayId || savedRelayId !== normalizedRelayId) {
    throw new Error('Unable to verify the saved Telegram link ID in this browser.')
  }

  const firstRecord = records[0] || {}
  return [
    {
      ...firstRecord,
      label: CHAT_RELAY_LABEL,
      title: firstRecord.title || CHAT_RELAY_LABEL,
      text: normalizedRelayId,
    },
    ...records.slice(1),
  ]
}

async function persistChatRelayRecord({ relayId, userData = {}, route } = {}) {
  const normalizedRelayId = normalizeRelayId(relayId)
  if (!normalizedRelayId || typeof route !== 'function') {
    throw new Error('Unable to save the Telegram link ID in this browser.')
  }

  await route({ [CHAT_RELAY_LABEL]: normalizedRelayId }, '/userinfo_update_single')
  const saved = await route(false, `/userinfo_view/${CHAT_RELAY_LABEL}`)
  const chatrelay = validatePersistedChatRelayReadback(saved, normalizedRelayId)

  return {
    relayId: normalizedRelayId,
    chatrelay,
    nextUserData: {
      ...userData,
      [CHAT_RELAY_LABEL]: chatrelay,
    },
  }
}

async function getOrCreateChatRelayRecord({ userData = {}, route, cryptoImpl = globalThis.crypto } = {}) {
  const existingRelayId = getChatRelayId(userData)
  if (existingRelayId) {
    return { relayId: existingRelayId, nextUserData: userData, created: false }
  }

  const relayId = normalizeRelayId(cryptoImpl?.randomUUID?.())
  if (!relayId) {
    throw new Error('Unable to create a Telegram link ID. Try again from Chat.')
  }
  if (typeof route !== 'function') {
    throw new Error('Unable to save the Telegram link ID in this browser.')
  }

  const persisted = await persistChatRelayRecord({ relayId, userData, route })
  return {
    ...persisted,
    created: true,
  }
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

function createRelayWireEvent(message = {}) {
  const event = createRelayMessage(message)
  if (!event || event.source !== 'browser') return null

  const wireEvent = {
    id: event.id,
    role: event.role,
    type: 'text',
    text: event.content,
  }
  if (event.replyTo) wireEvent.replyTo = event.replyTo
  return wireEvent
}

function sanitizeRelayWireEvents(messages = []) {
  return messages
    .map((message) => createRelayWireEvent(message || {}))
    .filter(Boolean)
}

function sanitizeRelayResponseEvents(events = []) {
  if (!Array.isArray(events)) return []

  return events
    .map((event) => {
      const origin = asText(event?.origin).trim()
      if (!VALID_RELAY_ORIGINS.has(origin)) return null
      return createRelayMessage({
        id: event.id,
        role: event.role,
        text: event.text,
        origin,
        type: event.type,
        createdAt: event.createdAt,
        replyTo: event.replyTo,
      })
    })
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

function findNextUnpairedTelegramUserMessage(messages = [], inFlightReplyToIds = []) {
  const events = mergeRelayMessages(messages, [])
  const pairedIds = new Set(
    events
      .filter((message) => message.role === 'assistant' && message.replyTo)
      .map((message) => message.replyTo),
  )
  const inFlight = new Set(inFlightReplyToIds)

  return events.find((message) => (
    message.role === 'user'
    && message.source === 'telegram'
    && !pairedIds.has(message.id)
    && !inFlight.has(message.id)
  )) || null
}

function pendingReplyTarget(pendingReply = {}) {
  return asText(pendingReply?.replyTo).trim()
}

function pendingReplyAssistantId(pendingReply = {}) {
  return asText(pendingReply?.relayAssistantMessage?.id || pendingReply?.assistantMessage?.id).trim()
}

function findAcknowledgedPendingReply(messages = [], pendingReply = {}) {
  const replyTo = pendingReplyTarget(pendingReply)
  const assistantId = pendingReplyAssistantId(pendingReply)
  if (!replyTo || !assistantId) return null

  return messages.find((message) => (
    message.role === 'assistant'
    && message.id === assistantId
    && asText(message.replyTo).trim() === replyTo
  )) || null
}

function reconcileTelegramQueuedReplyOutbox({
  messages = [],
  pendingReplies = [],
  inFlightReplyToIds = [],
} = {}) {
  const events = mergeRelayMessages(messages, [])
  const pending = Array.isArray(pendingReplies) ? pendingReplies.filter(Boolean) : []

  for (const pendingReply of pending) {
    const acknowledgedMessage = findAcknowledgedPendingReply(events, pendingReply)
    if (acknowledgedMessage) {
      return {
        action: 'finalize',
        acknowledgedMessage,
        pendingReply,
        replyTo: pendingReplyTarget(pendingReply),
      }
    }
  }

  const pendingReply = pending.find((reply) => pendingReplyTarget(reply) && pendingReplyAssistantId(reply))
  if (pendingReply) {
    return {
      action: 'retry',
      pendingReply,
      replyTo: pendingReplyTarget(pendingReply),
    }
  }

  const telegramMessage = findNextUnpairedTelegramUserMessage(events, inFlightReplyToIds)
  if (telegramMessage) {
    return {
      action: 'generate',
      replyTo: telegramMessage.id,
      telegramMessage,
    }
  }

  return { action: 'idle' }
}

function validateRelayId(relayId) {
  const normalizedRelayId = normalizeRelayId(relayId)
  if (!normalizedRelayId) throw new Error('Telegram is not linked in this browser.')
  return normalizedRelayId
}

function createTelegramUnavailableError() {
  const error = new Error(TELEGRAM_UNAVAILABLE_MESSAGE)
  error.code = TELEGRAM_UNAVAILABLE_CODE
  return error
}

function createRelayUserError(error) {
  if (error?.code === TELEGRAM_UNAVAILABLE_CODE) return TELEGRAM_UNAVAILABLE_MESSAGE
  if (error?.name === 'AbortError') {
    return 'Telegram relay took too long to respond. Try again when the extension is open.'
  }
  return 'Telegram relay is unavailable. Browser-only chat still works.'
}

async function readRelayJson(response) {
  try {
    return await response.json()
  } catch (_error) {
    return {}
  }
}

function relayStatusFrom(data = {}) {
  return {
    telegramReady: data?.telegramReady === true,
    telegramLinked: data?.telegramLinked === true
      ? true
      : data?.telegramLinked === false ? false : undefined,
  }
}

function relayIdFrom(data = {}, requestedRelayId = '') {
  const responseRelayId = normalizeRelayId(data?.uuid)
  const normalizedRequestedRelayId = normalizeRelayId(requestedRelayId)
  if (!responseRelayId || responseRelayId !== normalizedRequestedRelayId) {
    throw new Error('Telegram relay did not return the same Telegram link ID.')
  }
  return responseRelayId
}

function normalizeRelayLink(value) {
  const link = asText(value).trim()
  try {
    const parsed = new URL(link)
    const searchKeys = Array.from(parsed.searchParams.keys())
    const startRelayId = parsed.searchParams.get('start') || ''
    if (
      parsed.origin === 'https://t.me'
      && parsed.pathname === '/EasyJobAppsBot'
      && !parsed.hash
      && !parsed.username
      && !parsed.password
      && searchKeys.length === 1
      && searchKeys[0] === 'start'
      && TELEGRAM_START_TOKEN_PATTERN.test(startRelayId)
    ) {
      return link
    }
  } catch (_error) {
    return ''
  }
  return ''
}

function createTelegramRelayClient({
  baseUrl = RELAY_BASE_URL,
  fetchImpl = globalThis.fetch,
  timeoutMs = RELAY_TIMEOUT_MS,
  AbortControllerImpl = globalThis.AbortController,
  setTimeoutImpl = globalThis.setTimeout,
  clearTimeoutImpl = globalThis.clearTimeout,
} = {}) {
  const normalizedBaseUrl = asText(baseUrl).replace(/\/+$/, '') || RELAY_BASE_URL

  const request = async (path, { method = 'POST', body } = {}) => {
    if (typeof fetchImpl !== 'function') throw new Error(createRelayUserError())

    const controller = AbortControllerImpl ? new AbortControllerImpl() : null
    const timeoutId = setTimeoutImpl && controller
      ? setTimeoutImpl(() => controller.abort(), timeoutMs)
      : null

    try {
      const options = {
        method,
        ...(controller ? { signal: controller.signal } : {}),
      }
      if (body !== undefined) {
        options.headers = { 'Content-Type': 'application/json' }
        options.body = JSON.stringify(body)
      }
      const response = await fetchImpl(`${normalizedBaseUrl}${path}`, {
        ...options,
      })
      const data = await readRelayJson(response)
      if (!response?.ok) {
        if (response?.status === 503 && data?.error?.code === TELEGRAM_UNAVAILABLE_CODE) {
          throw createTelegramUnavailableError()
        }
        throw new Error('relay-status')
      }
      return data
    } catch (error) {
      if (error?.code === TELEGRAM_UNAVAILABLE_CODE) throw error
      throw new Error(createRelayUserError(error))
    } finally {
      if (timeoutId) clearTimeoutImpl?.(timeoutId)
    }
  }

  return {
    async health() {
      const data = await request('/health', { method: 'GET' })
      return {
        telegramReady: relayStatusFrom(data).telegramReady,
      }
    },

    async link({ relayId }) {
      const requestRelayId = validateRelayId(relayId)
      const data = await request('/v1/link', { body: { uuid: requestRelayId } })
      relayIdFrom(data, requestRelayId)
      const link = normalizeRelayLink(data?.telegramLink)
      if (!link) throw new Error('Telegram relay did not return a valid bot link.')
      return {
        link,
        ...relayStatusFrom(data),
      }
    },

    async unlink({ relayId }) {
      const requestRelayId = validateRelayId(relayId)
      const data = await request('/v1/unlink', { body: { uuid: requestRelayId } })
      const unlinkRelayId = relayIdFrom(data, requestRelayId)
      const status = relayStatusFrom(data)
      const rawLink = asText(data?.telegramLink).trim()
      const link = rawLink ? normalizeRelayLink(rawLink) : ''
      if (rawLink && !link) throw new Error('Telegram relay did not return a valid bot link.')
      if (status.telegramReady === true && !link) throw new Error('Telegram relay did not return a valid bot link.')
      if (data?.telegramLinked !== false) throw new Error('Telegram relay did not unlink Telegram.')
      return {
        relayId: unlinkRelayId,
        link,
        telegramReady: status.telegramReady,
        telegramLinked: false,
      }
    },

    async sync({ relayId, messages = [] }) {
      const requestRelayId = validateRelayId(relayId)
      const data = await request('/v1/sync', { body: {
        uuid: requestRelayId,
        after: 0,
        events: sanitizeRelayWireEvents(messages),
      } })
      relayIdFrom(data, requestRelayId)
      const cursor = Number(data?.cursor)
      return {
        cursor: Number.isFinite(cursor) ? cursor : 0,
        ...relayStatusFrom(data),
        messages: sanitizeRelayResponseEvents(data?.events),
      }
    },

    async reset({ relayId }) {
      const requestRelayId = validateRelayId(relayId)
      const data = await request('/v1/reset', { body: { uuid: requestRelayId } })
      relayIdFrom(data, requestRelayId)
      if (data?.ok !== true) throw new Error('Telegram relay did not confirm reset.')
      return { ok: true }
    },
  }
}

export {
  CHAT_RELAY_LABEL,
  RELAY_BASE_URL,
  RELAY_POLL_INTERVAL_MS,
  RELAY_TIMEOUT_MS,
  chatRelayEnabledStorageKey,
  clearTelegramQueuedReplyBoundaryState,
  createRelayMessage,
  createRelaySynchronizationCoordinator,
  createTelegramQueuedReplyOutbox,
  createTelegramRelayClient,
  findNextUnpairedTelegramUserMessage,
  getChatRelayId,
  getOrCreateChatRelayRecord,
  guardRelayStatusUpdate,
  loadChatRelayEnabled,
  mergeRelayMessages,
  normalizeRelayId,
  persistChatRelayRecord,
  persistChatRelayEnabled,
  reconcileTelegramQueuedReplyOutbox,
  sanitizeRelayMessages,
}
