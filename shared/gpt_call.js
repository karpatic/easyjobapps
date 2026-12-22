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
  const chunks = [];
  let startIndex = 0;
  while (startIndex < text.length) {
    const chunk = text.slice(startIndex, startIndex + chunkSize);
    chunks.push(chunk);
    if (chunkSize >= text.length) {
      break;
    }
    startIndex += chunkSize * overlapFraction; // Overlap by 1/n of the chunkSize
  }
  return chunks;
}

const mergeRecords = async (records, user_id, oaikey) => {
  if (records.length === 1) return records;
  let merged = records.reduce((acc, cur) => {
    Object.keys(cur).forEach(key => {
      let curVal = cur[key];
      curVal = curVal === undefined || curVal === "" ? [] : curVal;
      curVal = Array.isArray(curVal) ? curVal : [curVal];
      acc[key] = [...new Set((acc[key] || []).concat(curVal))];
    });
    return acc;
  }, {});
  console.log('~~~~~~~~~~~~~~~~ CALLING mergeRecords::~~~~~~~~~~')
  merged = await callChatGPT([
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
  return JSON.parse(merged);
};

export { callChatGPT, splitTextIntoChunks, mergeRecords };
