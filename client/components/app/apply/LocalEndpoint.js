import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import '../../../../shared/model_choices.js'

const { localBase, remoteOrigin, serverAccess, headers, normalize, payload } = globalThis.FreeJobModels
const field = { display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 3, padding: 6, fontSize: 14 }

// One explicit request using only draft connection details. Never read the saved profile or retry.
export async function testModel(base, key, model, signal) {
  const url = localBase(base)
  if (!url || !model || normalize([model], true)[0] !== model) return 'Check the URL and model ID.'
  if (signal.aborted) return
  const allowed = await serverAccess(url, true)
  if (signal.aborted) return
  if (!allowed) return 'Allow access to this server in Chrome to test the model.'
  const prompt = 'What is 2 plus 3? Return only a JSON object with the number in a field named total.'
  const timeout = AbortSignal.timeout(60000)
  let response
  try {
    response = await fetch(url + '/chat/completions', {
      method: 'POST', headers: headers(key.trim()), redirect: 'error', credentials: 'omit',
      referrerPolicy: 'no-referrer', signal: AbortSignal.any([signal, timeout]),
      body: JSON.stringify(payload(model, prompt, 256, false, false, true)),
    })
    if ([401, 403].includes(response.status)) return 'Check this key and its access to the model.'
    if (response.status === 429) return 'Request limit reached. Try again later.'
    if ([400, 404, 422].includes(response.status)) return 'Check the model ID, Chat Completions URL and JSON support.'
    if (!response.ok) return 'Server error. Try the test again later.'
    const result = await response.json()
    const message = result?.choices?.[0]?.message
    if (result?.error || !message || message.refusal) return 'The server declined the test.'
    if (JSON.parse(message.content)?.total === 5) return 'Test passed. The model returned the correct JSON answer.'
  } catch {
    if (signal.aborted) return
    if (timeout.aborted) return 'The test timed out. Check that the model is ready.'
    if (!response) return 'Could not reach the server. Check its address and your connection.'
  }
  return 'The answer did not match the expected JSON. Check the model’s structured output support.'
}

function ModelTest({ url, apiKey, model }) {
  const pending = useRef(null)
  const [result, setResult] = useState('')
  useLayoutEffect(() => {
    setResult('')
    return () => {
      pending.current?.abort()
      pending.current = null
    }
  }, [url, apiKey, model])

  async function runTest() {
    if (pending.current) return
    const request = new AbortController()
    pending.current = request
    setResult('Testing…')
    const answer = await testModel(url, apiKey, model, request.signal)
    if (pending.current !== request) return
    pending.current = null
    setResult(answer)
  }

  return (
    <>
      <span style={{ overflowWrap: 'anywhere' }}>Test <b>{model}</b> with one sample question. Your provider may charge for it. No profile or job data is sent.</span>
      <button type="button" className="linkbtn" disabled={result === 'Testing…'} onClick={runTest}>Test first model</button>
      <span role="status" hidden={!result}>{result}</span>
    </>
  )
}

export default function LocalEndpoint({ base, apiKey, onChange, draft, setDraft, choices }) {
  const [status, setStatus] = useState('')
  const [ids, setIds] = useState([])
  const test = useRef(0)
  const url = localBase(base)
  const remote = url && remoteOrigin(url)
  const first = choices?.order[0]
  useEffect(() => () => { test.current++ }, [])
  function edit(value) {
    test.current++
    setIds([])
    setStatus('')
    // A different server or tenant has its own model names and per-task choices.
    if (localBase(value.base) !== url) setDraft({ text: '', primary: {} })
    onChange(value)
  }

  async function discover() {
    const id = ++test.current
    setStatus('Checking…')
    setIds([])
    try {
      const allowed = await serverAccess(url, true)
      if (id !== test.current) return
      if (!allowed) return setStatus('Allow access to this server in Chrome to list models.')
      const response = await fetch(url + '/models', {
        headers: headers(apiKey.trim()), redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(8000),
      })
      if (id !== test.current) return
      if ([401, 403].includes(response.status)) return setStatus('Check the key for this server.')
      if (!response.ok) throw new Error()
      const { data } = await response.json()
      const list = [...new Set(data.map(m => normalize([m.id], true)[0]).filter(Boolean))]
      if (id !== test.current) return
      if (!list.length) return setStatus('No models listed. Enter a model ID below.')
      setIds(list)
      if (list.length === 1) setDraft(current => current.text.trim() ? current : { ...current, text: list[0] })
      setStatus('Model list received. Choose a model or enter an ID below.')
    } catch {
      if (id === test.current) setStatus('Could not list models. Check the server and URL or enter an ID manually.')
    }
  }

  return (
    <div style={{ display: 'grid', gap: 9, marginBottom: 12, fontSize: 14 }}>
      <label style={{ fontSize: 14 }}>Base URL
        <input style={field} type="url" spellCheck={false} value={base}
          onChange={e => edit({ base: e.target.value, key: '' })} />
      </label>
      {!url && <span role="alert">Use an HTTPS base URL. HTTP is allowed only for localhost or 127.0.0.1. Leave out login details, queries and fragments.</span>}
      {remote && <span style={{ overflowWrap: 'anywhere' }}>
        Chrome may request access to <b>{remote}</b>. AI requests can send profile, job and form content to this server. Use a server you trust.
      </span>}
      <label style={{ fontSize: 14 }}>Server API key (optional)
        <input style={field} type="password" autoComplete="off" value={apiKey}
          onChange={e => edit({ base, key: e.target.value })} />
      </label>
      <button type="button" className="linkbtn" disabled={!url || status === 'Checking…'} onClick={discover}>List models</button>
      <div role="status" style={{ fontSize: 14 }}>{status || 'Uses only this server for AI. Your OpenAI key stays separate.'}</div>
      {!!ids.length && <select style={field} aria-label="Available models" value={ids.includes(first) ? first : ''} onChange={e => {
        const id = e.target.value
        if (id) setDraft({ ...draft, text: normalize([id, ...draft.text.split(/[\s,]+/)], true).join('\n') })
      }}>
        <option value="">Choose a model to use first</option>
        {ids.map(id => <option key={id}>{id}</option>)}
      </select>}
      {url && first && <ModelTest url={url} apiKey={apiKey} model={first} />}
    </div>
  )
}
