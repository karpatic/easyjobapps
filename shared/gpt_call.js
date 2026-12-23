import './model_choices.js'

const models = globalThis.FreeJobModels

async function callChatGPT(
  post, type = models.defaultModel, maxTokens = 4096, tools = false, chat = false,
  user_id = false, oaikey = false, signal, task = 'chat', profile = globalThis.window?.userData
) {
  // The router pins requests to their originating profile across async steps.
  const source = typeof oaikey === 'object' && oaikey ? oaikey : profile
  const user = !user_id || user_id === (source?.profileId || source?.username) ? source : null
  const ai = models.connection(user, typeof oaikey === 'string' && oaikey)
  if (!ai.ready) return false
  return models.run(user, task, type, async (model, hasFallback) => {
    // A previous attempt may have taken long enough for Chrome access to change.
    if (ai.local && !await models.serverAccess(ai.base)) return false
    if (signal?.aborted) return false
    const data = models.payload(model, post, maxTokens, tools, chat, ai.local)
    const timeout = AbortSignal.timeout(hasFallback ? 15000 : 60000)
    let response
    try {
      response = await fetch(ai.base + '/chat/completions', {
        method: 'POST', headers: models.headers(ai.key), credentials: 'omit', body: JSON.stringify(data), redirect: 'error',
        signal: signal && hasFallback ? AbortSignal.any([signal, timeout]) : signal || timeout,
      })
      const result = await response.json()
      if (response.ok === false || result?.error) {
        return models.retryable(response.status, result?.error) ? null : false
      }
      const message = result?.choices?.[0]?.message
      if (message?.refusal) return false
      return (tools ? message?.tool_calls?.[0] : message?.content) || false
    } catch {
      // Never expose provider errors or credentials. Non-JSON 401/403 responses stay terminal.
      return !response || timeout.aborted || models.retryable(response.status) ? null : false
    }
  }, signal)
}

function splitTextIntoChunks(text, chunkSize, overlapFraction = 0.1) {
  if (!Number.isSafeInteger(chunkSize) || chunkSize < 1 ||
      !Number.isFinite(overlapFraction) || overlapFraction < 0 || overlapFraction >= 1) {
    throw new RangeError('Expected a positive chunk size and an overlap from 0 up to (but excluding) 1.')
  }
  const step = chunkSize - Math.floor(chunkSize * overlapFraction)
  const chunks = []
  for (let start = 0; start < text.length; start += step) {
    chunks.push(text.slice(start, start + chunkSize))
    if (start + chunkSize >= text.length) break
  }
  return chunks
}

const isRecord = value => value && typeof value === 'object' && !Array.isArray(value)
const isValue = value => ['string', 'number', 'boolean'].includes(typeof value) && value !== ''

const mergeRecords = async (records, user_id, oaikey, refine = true) => {
  // Both extraction paths read the first record, even when the post spanned multiple chunks.
  const usable = records.filter(record => isRecord(record) && Object.keys(record).length)
  if (!usable.length) return [{}]
  if (usable.length === 1) return usable
  const values = new Map()
  for (const record of usable) {
    for (const [key, field] of Object.entries(record)) {
      if (!values.has(key)) values.set(key, new Set())
      for (const value of Array.isArray(field) ? field : [field]) {
        if (isValue(value)) values.get(key).add(value)
      }
    }
  }
  const merged = Object.fromEntries([...values].map(([key, items]) => [key, [...items]]))
  if (!refine) return [merged]
  const response = await callChatGPT([
    {
      role: "system",
      content: `
Refine the provided JSON object, which consists of multiple attributes, 
each explicitly an array containing similar but distinct data entries. 
Your task is to intelligently analyze and consolidate these entries within 
each attribute's array. Aim to merge similar entries to eliminate redundancies 
and slight variations, such as differences in phrasing or detail, 
ensuring no unique information is lost. The output should maintain the original 
JSON structure, explicitly ensuring that each attribute remains an array, 
now streamlined to include only unique, consolidated entries. The goal is a clean, 
deduplicated JSON object that accurately represents the original data in the most 
concise and structured form possible, with every attribute preserved as an array.
`
    },
    { role: "user", content: JSON.stringify(merged) }
  ], models.defaultModel, 4096, false, false, user_id, oaikey, undefined, 'jobs');
  // Consolidation is optional. Keep the local union if the provider drops a field or fails.
  try {
    const refined = JSON.parse(response)
    if (isRecord(refined) && Object.keys(refined).length === values.size &&
        Object.keys(merged).every(key => Object.hasOwn(refined, key) &&
          Array.isArray(refined[key]) && refined[key].every(isValue) &&
          Boolean(refined[key].length) === Boolean(merged[key].length))) {
      return [refined]
    }
  } catch {
    // A malformed response should not discard extracted details.
  }
  return [merged]
}

export { callChatGPT, splitTextIntoChunks, mergeRecords };
