// Loaded both as a raw content script and by the panel and Telegram bundles.
;(() => {
  const defaultModel = 'gpt-5.6-terra'
  const valid = id => /^(?:ft:)?(?:gpt-[a-z0-9]|o\d)[a-z0-9._:-]{0,120}$/i.test(id) && !/(?:^|[:-])(?:sk-|ghp_|github_pat_)/i.test(id)
  const localId = id => /^[a-z0-9][\w./:+@-]{0,179}$/i.test(id) && !/\/\/|(?:^|[:/-])(?:sk-|ghp_|github_pat_)/i.test(id)
  function normalize(ids, local = false) {
    if (!Array.isArray(ids)) return []
    return [...new Set(ids.map(id => typeof id === 'string' ? id.trim() : '').filter(local ? localId : valid))].slice(0, 5)
  }

  function settings(models, local = false) {
    const order = normalize(models?.order, local)
    if (!order.length || order.length !== models.order.length) return null
    const primary = {}
    for (const task of ['jobs', 'forms', 'docs', 'chat', 'assist']) {
      const id = models.primary?.[task]
      if (order.includes(id)) primary[task] = id
    }
    return { order, primary }
  }

  // Additional models may not accept reasoning or sampling controls.
  const options = model => model === defaultModel
    ? { reasoning_effort: 'none', temperature: 0, top_p: 0.1, frequency_penalty: 0, presence_penalty: 0 }
    : {}
  const retryable = (status, error) => [404, 408, 429].includes(status) || status >= 500 ||
    (status === 400 && (error?.param === 'model' ||
      ['model_not_found', 'unsupported_model', 'unsupported_parameter', 'unsupported_value'].includes(error?.code)))

  // Keep the existing localAI profile field for both loopback and user-selected HTTPS servers.
  const loopback = host => host === 'localhost' || host === '127.0.0.1'
  function localBase(value) {
    const raw = String(value || '').trim().replace(/\/+$/, '').replace(/\/v1\/(?:chat\/completions|models)$/, '/v1')
    // Only simple server paths. Exclude URL credentials, query strings, fragments and wildcards.
    const match = /^https?:\/\/([a-z0-9.-]+)(?::\d{1,5})?(?:\/[\w-]+)*$/i.exec(raw)
    if (!match || !URL.canParse(raw)) return ''
    const url = new URL(raw)
    if (url.hostname !== match[1].toLowerCase() || url.hostname.split('.').some(part => !part || /^-|-$/.test(part))) return ''
    if (url.protocol !== 'https:' && !loopback(url.hostname)) return ''
    return url.pathname.endsWith('/v1') ? url.href : url.href.replace(/\/$/, '') + '/v1'
  }

  function remoteOrigin(base) {
    const url = new URL(base)
    return loopback(url.hostname) ? '' : url.origin
  }

  // Only Settings clicks may request access. Inference, including background work, only checks it.
  async function serverAccess(base, request = false) {
    const url = localBase(base)
    if (!url) return false
    const origin = remoteOrigin(url)
    if (!origin) return true
    const permission = { origins: [origin + (new URL(url).port ? '/*' : ':443/*')] }
    try {
      const { permissions } = globalThis.chrome
      return request ? await permissions.request(permission) : await permissions.contains(permission)
    } catch {
      return false
    }
  }

  function config(user) {
    const value = user?.applySettings?.[0]?.text
    if (typeof value !== 'string') return value || {}
    try { return JSON.parse(value || '{}') || {} } catch { return { localAI: {} } }
  }

  function connection(user, cloudKey) {
    const { localAI, models } = config(user)
    if (localAI != null) {
      const base = localBase(localAI.base)
      const choices = settings(localAI.models, true)
      const key = typeof localAI.key === 'string' ? localAI.key.trim() : ''
      return { local: true, base, key, models: choices, ready: !!(base && choices) }
    }
    const key = cloudKey || user?.openaikey?.[0]?.text
    const token = typeof key === 'string' ? key.trim() : ''
    return { local: false, base: 'https://api.openai.com/v1', key: token, models, ready: !!token }
  }

  function pageProfile(user) {
    const { localAI, ...settings } = config(user)
    if (localAI != null) settings.localAI = { base: localAI.base, models: localAI.models }
    const { profileId, editorData, bio, latexText } = user
    return { profileId, editorData, bio, latexText, applySettings: [{ text: settings }] }
  }

  const headers = key => ({ 'Content-Type': 'application/json', ...(key && { Authorization: 'Bearer ' + key }) })
  function payload(model, post, maxTokens, tools, chat, local) {
    let messages = Array.isArray(post) ? post : [{ role: 'user', content: post }]
    // Some local chat templates allow just one leading system message.
    if (local && messages[0]?.role === 'system' && messages[1]?.role === 'system') {
      const first = messages.findIndex(m => m.role !== 'system')
      const count = first < 0 ? messages.length : first
      messages = [{ role: 'system', content: messages.slice(0, count).map(m => m.content).join('\n\n') }, ...messages.slice(count)]
    }
    return {
      model, messages,
      ...(local ? { max_tokens: maxTokens } : { max_completion_tokens: maxTokens, ...options(model) }),
      ...(chat ? {} : tools ? { tool_choice: 'auto', tools } : { response_format: { type: 'json_object' } }),
    }
  }

  async function run(userData, task, fallback, attempt, signal) {
    const { local, models, ready } = connection(userData)
    if (local && !ready) return false
    const order = normalize(models?.order, local)
    const primary = models?.primary?.[task]
    if (!order.length) order.push(fallback || defaultModel)
    const index = order.indexOf(primary)
    if (index > 0) order.unshift(order.splice(index, 1)[0])
    for (const model of order) {
      if (signal?.aborted) return false
      const result = await attempt(model, model !== order.at(-1))
      if (signal?.aborted) return false
      if (result != null) return result // false is a permanent failure, including a refusal.
    }
    return false
  }

  globalThis.FreeJobModels = { defaultModel, normalize, settings, options, retryable, run, connection, localBase, remoteOrigin, serverAccess, headers, pageProfile, payload }
})()
