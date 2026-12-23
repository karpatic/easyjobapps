import { BotError, botRequest, isWorkspaceBot, verifyBot, workspaceBotNotice } from './telegram_api.js'

// Older installations may have saved the Workspace bot. Leave its history and
// queued work intact, but keep it out of startup, retries and the polling alarm.
const active = (state) => (state?.phase === 'pairing' || state?.phase === 'connected') && !isWorkspaceBot(state)
const pairing = (now) => ({
  phase: 'pairing',
  nonce: crypto.randomUUID().replaceAll('-', ''),
  expires: now + 10 * 60 * 1000,
})
const expired = (state, now) => state.phase === 'pairing' && now >= state.expires
const conversation = () => ({ messages: [], pendingUpdates: [], queue: [] })

// The only state exposed to a trusted extension page. Tokens and queued work stay in IndexedDB.
export function publicState(state) {
  if (!state) return { phase: 'off', messages: [], pendingUpdates: [] }
  const { username, messages, pendingUpdates } = state
  const reserved = isWorkspaceBot(state)
  const phase = reserved ? 'error' : state.phase
  return {
    phase, username, messages, pendingUpdates, reserved,
    error: reserved ? workspaceBotNotice : state.error,
    link: phase === 'pairing' ? `https://t.me/${username}?start=${state.nonce}` : '',
    busy: phase === 'connected' && state.queue.length > 0,
    hasQueuedWork: state.queue.length > 0,
  }
}

function ingest(state, updates, offset, now) {
  const next = { ...state, offset, queue: [...state.queue], error: '', retryAt: 0 }
  for (const update of updates) {
    if (!Number.isSafeInteger(update.update_id) || update.update_id < next.offset) continue
    next.offset = update.update_id + 1
    next.lastUpdateAt = now
    const msg = update.message
    if (msg?.chat?.type !== 'private' || !Number.isSafeInteger(msg.chat.id) || msg.chat.id <= 0 ||
        msg.from?.id !== msg.chat.id || msg.from.is_bot || msg.forward_origin || msg.via_bot) continue
    const text = typeof msg.text === 'string' ? msg.text.trim() : ''
    if (!text) continue
    const id = `tg-${state.botId}-${update.update_id}`
    if (next.phase === 'pairing') {
      if (expired(next, now) || text !== '/start ' + next.nonce) continue
      next.chatId = msg.chat.id
      next.phase = 'connected'
      delete next.nonce
      delete next.expires
      next.queue.push({ id, parts: ['Connected to Free Job Apps. Send a question here. Review edits in Chrome.'] })
    } else if (msg.chat.id === next.chatId && !text.startsWith('/')) {
      next.queue.push({ id, text, createdAt: new Date(now).toISOString() })
    }
  }
  return next
}

function prepare(state, result, now) {
  const [job, ...rest] = state.queue
  const user = { id: job.id, role: 'user', source: 'telegram', content: job.text, createdAt: job.createdAt }
  const assistant = {
    id: job.id + '-reply', role: 'assistant', source: 'telegram', content: result.reply,
    createdAt: new Date(now).toISOString(), replyTo: job.id,
  }
  const proposals = result.proposedUpdates.map((item, i) => ({ ...item, id: job.id + '-' + i }))
  // Split on Unicode code point boundaries. Persist the result before attempting delivery.
  const parts = result.reply.match(/[\s\S]{1,4000}/gu)
  return {
    ...state, error: '', retryAt: 0,
    messages: [...state.messages, user, assistant].slice(-200),
    pendingUpdates: [...proposals, ...state.pendingUpdates],
    queue: [{ id: job.id, parts }, ...rest],
  }
}

export function createTelegramRuntime({ records, profileIds, publish, watchdog, reply, request = botRequest, now = Date.now }) {
  const bots = new Map()
  const running = new Map()
  let writes = Promise.resolve()

  // Only short state changes share this queue. Polls and generation run independently per profile.
  function serialize(task) {
    const result = writes.then(task)
    writes = result.catch(() => {})
    return result
  }

  async function save(id, next) {
    const previous = bots.get(id)
    const view = publicState(next)
    if (next) {
      await records.put(next)
      bots.set(id, next)
    } else {
      await records.remove(id)
      bots.delete(id)
    }
    if (active(previous) !== active(next)) await watchdog([...bots.values()].some(active))
    await publish(id, view)
  }

  function cancel(id) {
    running.get(id)?.abort()
    running.delete(id)
  }

  async function step(state, signal) {
    const { token, profileId, queue } = state
    if (expired(state, now())) throw new BotError('Pairing link expired. Retry to get a new link.')
    if (!queue.length) {
      // Telegram may randomize the next ID after a quiet week. Updates expire after
      // 24 hours, so dropping the cursor after two quiet days cannot replay old work.
      const offset = now() - state.lastUpdateAt > 48 * 60 * 60 * 1000 ? 0 : state.offset
      const updates = await request(token, 'getUpdates', {
        offset, limit: 10, timeout: 20, allowed_updates: ['message'],
      }, signal)
      if (!Array.isArray(updates)) throw new BotError('Invalid response from Telegram.', 10)
      if (!updates.length && !state.error) return null
      return (current) => ingest(current, updates, offset, now())
    }
    const [job, ...rest] = queue
    if (job.parts) {
      await request(token, 'sendMessage', {
        chat_id: state.chatId, text: job.parts[0], link_preview_options: { is_disabled: true },
      }, signal)
      if (job.parts.length > 1) rest.unshift({ ...job, parts: job.parts.slice(1) })
      return (current) => ({ ...current, queue: rest, error: '', retryAt: 0 })
    }
    let result
    try {
      result = await reply({ profileId, message: job.text, messages: state.messages, signal })
      if (!result?.reply?.trim()) throw new Error()
    } catch {
      throw new BotError('Could not generate a reply. Check this profile’s AI settings and connection, then retry.')
    }
    return (current) => prepare(current, result, now())
  }

  async function loop(id, signal) {
    while (!signal.aborted) {
      const state = bots.get(id)
      if (!active(state) || state.retryAt > now()) return
      // Recheck membership between requests, including after a profile is removed by another window.
      if (!(await profileIds()).includes(id) || signal.aborted) return
      let update
      try {
        update = await step(state, signal)
      } catch (error) {
        if (signal.aborted) return
        const wait = error instanceof BotError && error.retrySeconds > 0 ? error.retrySeconds : 0
        const message = error instanceof BotError ? error.message : 'Unable to process Telegram messages.'
        update = (current) => ({
          ...current, phase: wait ? current.phase : 'error',
          error: wait ? message + ' Retrying automatically.' : message,
          retryAt: wait ? now() + wait * 1000 : 0,
        })
      }
      if (update) await serialize(async () => {
        if (!signal.aborted) await save(id, update(bots.get(id)))
      })
    }
  }

  function launch(id) {
    if (running.has(id) || !active(bots.get(id))) return
    const controller = new AbortController()
    running.set(id, controller)
    loop(id, controller.signal).catch(() => {
      // A failed durable write must never acknowledge the update. The alarm will resume the last commit.
      console.warn('Telegram background task interrupted. Check available extension storage.')
    }).finally(() => {
      if (running.get(id) === controller) running.delete(id)
    })
  }

  let loaded = false
  const reconcile = () => serialize(async () => {
    if (!loaded) {
      for (const state of await records.list()) bots.set(state.profileId, state)
      loaded = true
    }
    const ids = await profileIds()
    for (const [id, state] of bots) {
      if (!ids.includes(id)) {
        cancel(id)
        await save(id, null)
        continue
      }
      if (!running.has(id)) {
        await publish(id, publicState(state))
        launch(id)
      }
    }
    await watchdog([...bots.values()].some(active))
  })

  async function command(id, action, data = {}) {
    if (!loaded) await reconcile()
    if (typeof id !== 'string' || !(await profileIds()).includes(id)) throw new BotError('Select a saved profile first.')
    const token = typeof data.token === 'string' ? data.token.trim() : ''
    const bot = action === 'connect' ? await verifyBot(token, request) : null
    return serialize(async () => {
      const state = bots.get(id)
      if (action === 'status') return publish(id, publicState(state))
      if (action === 'disconnect') {
        cancel(id)
        return save(id, null)
      }
      if (action === 'connect') {
        if (state) throw new BotError('Disconnect the current bot first.')
        if (!(await profileIds()).includes(id)) throw new BotError('This profile was removed.')
        if ([...bots.values()].some(other => other.botId === bot.botId)) {
          throw new BotError('This bot is already assigned to another profile.')
        }
        await save(id, { profileId: id, token, ...bot, ...pairing(now()), offset: 0, ...conversation() })
      } else {
        if (!state) throw new BotError('Connect a Telegram bot first.')
        if (isWorkspaceBot(state) && (action === 'resume' || action === 'pause')) throw new BotError(workspaceBotNotice)
        if (action === 'dismiss') {
          return save(id, { ...state, pendingUpdates: state.pendingUpdates.filter(item => item.id !== data.id) })
        }
        const changes = {
          pause: { phase: 'paused', error: '', retryAt: 0 },
          resume: { ...(state.chatId ? { phase: 'connected' } : pairing(now())), error: '', retryAt: 0 },
          reset: conversation(),
        }
        if (!Object.hasOwn(changes, action)) throw new BotError('Unknown Telegram action.')
        cancel(id)
        await save(id, { ...state, ...changes[action] })
      }
      launch(id)
    })
  }
  return { command, reconcile }
}
