import React, { useEffect, useRef, useState } from 'react'
import { Popover } from '../App_Popover.js'

const editorStyle = { height: 'clamp(150px, 34vh, 360px)', fontFamily: 'monospace', lineHeight: 1.45 }

export default function UpdateDocumentPopover({
  onClose, activeTab: type, postData, defaultLatex, saveEditedDocument, suggestDocument,
}) {
  const [mode, setMode] = useState('text')
  const [text, setText] = useState(postData[type + 'Text'] || '')
  const [latex, setLatex] = useState(postData[type] || null)
  const [message, setMessage] = useState('')
  const [suggestion, setSuggestion] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const pending = useRef(false)
  const source = useRef(postData)
  const style = mode === 'manual' || mode === 'ai_restyle'
  const ai = mode === 'ai_retext' || mode === 'ai_restyle'
  const fieldId = type + (style ? 'Update' : 'Text')
  const messageId = type + (style ? 'AiStyleMessage' : 'AiMessage')

  useEffect(() => () => { pending.current = false }, [])

  const close = () => {
    if (busy === 'save') return
    pending.current = false
    onClose()
  }

  const run = async (action, nextMode) => {
    if (pending.current || source.current !== postData) return
    setError('')
    if (action !== 'load' && !text.trim()) return setError('Enter document text before continuing.')
    if (action !== 'load' && (style || latex !== null) && !latex?.trim()) return setError('Enter a layout template before continuing.')
    if (action === 'suggest' && !message.trim()) return setError('Describe the change you want.')
    pending.current = true
    setBusy(action)
    try {
      if (action === 'load') {
        const template = await defaultLatex()
        if (!pending.current) return
        if (typeof template !== 'string' || !template.trim()) throw new Error()
        setLatex(template)
        setMode(nextMode)
      } else if (action === 'suggest') {
        const draft = await suggestDocument({ type, text, latex: latex || '', message: message.trim(), style })
        if (!pending.current) return
        if (typeof draft !== 'string' || !draft.trim()) throw new Error()
        setSuggestion(draft)
      } else {
        const result = await saveEditedDocument({ type, text, latex: latex || '' })
        if (!pending.current) return
        if (!result?.ok) throw new Error()
        onClose()
      }
    } catch {
      if (pending.current) setError({
        load: 'Could not load the selected layout. Choose a template and try again.',
        suggest: 'No suggestion received. Check your AI provider or edit manually.',
        save: 'Could not save the PDF. Check the text and layout. Your previous PDF is unchanged.',
      }[action])
    } finally {
      if (pending.current) setBusy('')
      pending.current = false
    }
  }

  const switchMode = next => {
    setError('')
    setMessage('')
    setSuggestion('')
    if ((next === 'manual' || next === 'ai_restyle') && !latex) return run('load', next)
    setMode(next)
  }

  const useSuggestion = () => {
    if (style) setLatex(suggestion)
    else setText(suggestion)
    switchMode(style ? 'manual' : 'text')
  }

  const title = type === 'resume' ? 'Edit resume' : 'Edit cover letter'
  return (
    <Popover id={`viewedit${type}container`} title={title} onClose={close}>
      <div className="applicationReview">
        {source.current !== postData ? (
          <p role="alert">The job or draft changed. Close this window and reopen the document.</p>
        ) : (
          <>
            <label htmlFor="document-edit-mode">Editing mode</label>
            <select id="document-edit-mode" value={mode} disabled={!!busy} onChange={e => switchMode(e.target.value)}>
              <option value="text">Edit text</option>
              <option value="manual">Edit layout (LaTeX)</option>
              <option value="ai_retext">AI edit (text)</option>
              <option value="ai_restyle">AI edit (layout)</option>
            </select>
            {ai ? (
              <>
                <p>Your selected AI provider receives this request. You can review the result before saving.</p>
                <label htmlFor={messageId}>What should change?</label>
                <textarea id={messageId} value={message} disabled={!!busy || !!suggestion} onChange={e => setMessage(e.target.value)} />
                {suggestion ? (
                  <>
                    <details>
                      <summary>Before edits</summary>
                      <pre style={{ whiteSpace: 'pre-wrap' }}>{style ? latex : text}</pre>
                    </details>
                    <label htmlFor="document-suggestion">Suggested {style ? 'layout' : 'text'}</label>
                    <textarea id="document-suggestion" value={suggestion} readOnly style={editorStyle} />
                    <button type="button" className="applicationAdvice__primary" onClick={useSuggestion}>Use suggestion</button>
                    <button type="button" onClick={() => setSuggestion('')}>Discard</button>
                  </>
                ) : (
                  <button type="button" className="applicationAdvice__primary" disabled={!!busy}
                    onClick={() => run('suggest')}>Suggest changes</button>
                )}
              </>
            ) : (
              <>
                <p>{style ? 'Keep the template placeholders for the document fields.' : 'Keep the YAML field names and indentation.'} Saving builds the PDF on this device.</p>
                <label htmlFor={fieldId}>{style ? 'LaTeX template' : 'Document text (YAML)'}</label>
                <textarea id={fieldId} style={editorStyle} spellCheck={false} value={style ? latex : text}
                  disabled={!!busy} onChange={e => (style ? setLatex : setText)(e.target.value)} />
                <button type="button" className="applicationAdvice__primary" disabled={!!busy}
                  onClick={() => run('save')}>Save Changes</button>
              </>
            )}
            {busy && <p role="status">{{ load: 'Loading layout…', suggest: 'Requesting a suggestion…', save: 'Building PDF…' }[busy]}</p>}
            {error && <p role="alert">{error}</p>}
          </>
        )}
        <button type="button" disabled={busy === 'save'} onClick={close}>Cancel</button>
      </div>
    </Popover>
  )
}
