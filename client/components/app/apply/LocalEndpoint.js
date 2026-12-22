import React, { useEffect, useRef, useState } from 'react'
import '../../../../shared/model_choices.js'

const { localBase, remoteOrigin, serverAccess, headers, normalize } = globalThis.FreeJobModels
const field = { display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 3, padding: 6, fontSize: 14 }

export default function LocalEndpoint({ base, apiKey, onChange, draft, setDraft }) {
  const [status, setStatus] = useState('')
  const [ids, setIds] = useState([])
  const test = useRef(0)
  const url = localBase(base)
  const remote = url && remoteOrigin(url)
  const first = draft.text.split('\n')[0]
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
      setStatus('Connected. Check model priority below, then save.')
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
        Test or Save requests Chrome access to <b>{remote}</b>. AI requests can send profile, job and form content to this server. Use a server you trust.
      </span>}
      <label style={{ fontSize: 14 }}>Server API key (optional)
        <input style={field} type="password" autoComplete="off" value={apiKey}
          onChange={e => edit({ base, key: e.target.value })} />
      </label>
      <button type="button" className="linkbtn" disabled={!url || status === 'Checking…'} onClick={discover}>Test and list models</button>
      <div role="status" style={{ fontSize: 14 }}>{status || 'Uses only this server for AI. Your OpenAI key stays separate.'}</div>
      {!!ids.length && <select style={field} aria-label="Available models" value={ids.includes(first) ? first : ''} onChange={e => {
        const id = e.target.value
        if (id) setDraft({ ...draft, text: normalize([id, ...draft.text.split(/[\s,]+/)], true).join('\n') })
      }}>
        <option value="">Choose a model to use first</option>
        {ids.map(id => <option key={id}>{id}</option>)}
      </select>}
    </div>
  )
}
