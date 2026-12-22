import React, { useRef, useState } from 'react'
import '../../../../shared/model_choices.js'

const { localBase, headers, normalize } = globalThis.FreeJobModels
const field = { display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 3, padding: 6, fontSize: 14 }

export default function LocalEndpoint({ base, apiKey, onChange, draft, setDraft }) {
  const [status, setStatus] = useState('')
  const [ids, setIds] = useState([])
  const test = useRef(0)
  const url = localBase(base)
  const first = draft.text.split('\n')[0]
  function edit(value) {
    test.current++
    setIds([])
    setStatus('')
    onChange(value)
  }

  async function discover() {
    const id = ++test.current
    setStatus('Checking…')
    setIds([])
    try {
      const response = await fetch(url + '/models', {
        headers: headers(apiKey.trim()), redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(8000),
      })
      if (id !== test.current) return
      if ([401, 403].includes(response.status)) return setStatus('Check the key for this local server.')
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
      {!url && <span role="alert">Use http or https with localhost or 127.0.0.1 and the server port.</span>}
      <label style={{ fontSize: 14 }}>Local API key (optional)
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
