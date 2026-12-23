// Never send the bot URL through the generic fetch bridge. The URL itself contains a credential.
export class BotError extends Error {
  constructor(message, retrySeconds = 0) {
    super(message)
    this.retrySeconds = retrySeconds
  }
}

// Polling advances the bot's update offset even for messages this profile ignores.
// Reserve the Workspace identity before a personal bot can poll, pair, or reply.
const workspaceBotId = '8877128331'
export const workspaceBotNotice = 'This bot runs the Free Job Apps Mini App. Use a separate bot for personal chat.'
export function isWorkspaceBot({ botId, username, token }) {
  return String(botId) === workspaceBotId || /^@?EasyJobAppsBot$/i.test(username) ||
    (typeof token === 'string' && token.startsWith(workspaceBotId + ':'))
}

export async function botRequest(token, method, body = {}, signal) {
  if (isWorkspaceBot({ token })) throw new BotError(workspaceBotNotice)
  if (!/^[1-9]\d{4,15}:[\w-]{25,100}$/.test(token)) throw new BotError('Enter a valid token from BotFather.')
  if (!['getMe', 'getWebhookInfo', 'getUpdates', 'sendMessage'].includes(method)) {
    throw new BotError('Unsupported bot operation.')
  }
  let response, data
  try {
    const deadline = AbortSignal.timeout(method === 'getUpdates' ? 26000 : 10000)
    response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    })
    data = await response.json()
  } catch {
    throw new BotError('Could not reach Telegram. Check your connection.', 5)
  }
  if (response.ok && data?.ok === true) return data.result
  const code = data?.error_code || response.status
  if (code === 429) throw new BotError('Telegram rate limit reached.', Number(data?.parameters?.retry_after) || 30)
  if (code >= 500) throw new BotError('Telegram is temporarily unavailable.', 10)
  if (code === 409) throw new BotError('This bot is in use elsewhere. Use a dedicated bot for this profile.')
  if (code === 401 || code === 404) throw new BotError('Telegram rejected the token. Check it in BotFather.')
  if (code === 403) throw new BotError('Telegram blocked delivery. Unblock the bot and retry.')
  throw new BotError('Telegram could not complete this request.')
}

export async function verifyBot(token, request = botRequest) {
  if (isWorkspaceBot({ token })) throw new BotError(workspaceBotNotice)
  const bot = await request(token, 'getMe')
  if (!bot?.is_bot || !Number.isSafeInteger(bot.id) || !/^[A-Za-z0-9_]{5,32}$/.test(bot.username || '')) {
    throw new BotError('Telegram did not return a valid bot.')
  }
  if (isWorkspaceBot({ botId: bot.id, username: bot.username })) throw new BotError(workspaceBotNotice)
  const info = await request(token, 'getWebhookInfo')
  if (info?.url) throw new BotError('This bot has an active webhook. Create a dedicated bot in BotFather.')
  return { botId: bot.id, username: bot.username }
}
