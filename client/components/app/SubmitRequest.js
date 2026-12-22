import React, { useEffect, useRef, useState } from 'react'
import { draftRequest, issueLink, privacyWarning, requestEnvironment } from '../../support_request.js'
import './submit_request.css'

export default function SubmitRequest({ profile }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="requestTrigger" onClick={() => setOpen(true)}>Submit Request</button>
      {open && <RequestDialog profile={profile} onClose={() => setOpen(false)} />}
    </>
  )
}

function RequestDialog({ profile, onClose }) {
  const ai = globalThis.FreeJobModels.connection(profile)
  const keys = [ai.key, profile?.openaikey?.[0]?.text?.trim()]
  const dialog = useRef(null)
  const inflight = useRef(null)
  const [kind, setKind] = useState('Bug report')
  const [area, setArea] = useState('General')
  const [description, setDescription] = useState('')
  const [draft, setDraft] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [environment] = useState(() => requestEnvironment(chrome.runtime.getManifest(), navigator))
  const link = draft && issueLink(draft, keys)
  const warning = draft ? link.error : privacyWarning(description, keys)

  useEffect(() => {
    const modal = dialog.current
    modal.showModal()
    return () => {
      inflight.current?.abort()
      modal.close()
    }
  }, [])

  useEffect(() => {
    dialog.current.querySelector(draft ? '#requestTitle' : '#requestDescription').focus()
  }, [!!draft])

  async function review(useAI) {
    if (inflight.current || warning || !description.trim()) return
    const controller = new AbortController()
    inflight.current = controller
    setBusy(true)
    setError('')
    try {
      const result = await draftRequest({ kind, area, description, environment }, {
        profile, useAI, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]),
      })
      if (!controller.signal.aborted) setDraft(result)
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.message)
    } finally {
      inflight.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  const disabled = busy || !!warning || !description.trim()
  return (
    <dialog ref={dialog} className="requestDialog" aria-labelledby="requestHeading" onCancel={onClose}>
      <header>
        <h2 id="requestHeading">Submit Request</h2>
        <button type="button" aria-label="Close request" onClick={onClose}>Close</button>
      </header>
      {!draft ? (
        <>
          <div className="requestFields">
            <label>Request type
              <select value={kind} disabled={busy} onChange={e => setKind(e.target.value)}>
                <option>Bug report</option><option>Feature request</option>
              </select>
            </label>
            <label>Area
              <select value={area} disabled={busy} onChange={e => setArea(e.target.value)}>
                {['General', 'Setup', 'Profiles', 'Load Job', 'Apply', 'Resume', 'Cover Letter', 'PDF', 'Chat', 'Telegram', 'Settings'].map(item => <option key={item}>{item}</option>)}
              </select>
            </label>
          </div>
          <label htmlFor="requestDescription">{kind === 'Bug report' ? 'What went wrong?' : 'What would you like to change?'}</label>
          <textarea id="requestDescription" value={description} disabled={busy} maxLength={2400}
            placeholder={kind === 'Bug report' ? 'What did you try? What happened, and what did you expect?' : 'Describe the goal and how you would know it works.'}
            onChange={e => { setDescription(e.target.value); setError('') }} />
          <p className="requestEnvironment">{environment}</p>
          <p>GitHub issues are public. Leave out names, keys, resumes and application details.</p>
          <p>{ai.ready
            ? 'Draft with AI sends this form and version details to ' + (ai.local ? 'your selected AI server. API charges may apply.' : 'OpenAI using your key. API charges apply.')
            : 'You can report an issue without AI. To use AI, choose a provider in Settings.'}</p>
          <div className="requestActions">
            {ai.ready && <button type="button" className="requestPrimary" disabled={disabled} onClick={() => review(true)}>
              {busy ? 'Drafting…' : 'Draft with AI'}
            </button>}
            <button type="button" disabled={disabled} onClick={() => review(false)}>Review without AI</button>
          </div>
        </>
      ) : (
        <>
          <label htmlFor="requestTitle">Issue title</label>
          <input id="requestTitle" value={draft.title} maxLength={160} onChange={e => setDraft({ ...draft, title: e.target.value })} />
          <label htmlFor="requestBody">Issue description</label>
          <textarea id="requestBody" value={draft.body} onChange={e => setDraft({ ...draft, body: e.target.value })} />
          <p>Check the facts and remove private details. Opening GitHub puts this text in the URL and browser history. The issue becomes public when you submit it on GitHub.</p>
          <div className="requestActions">
            <button type="button" onClick={() => setDraft(null)}>Back</button>
            {link.href && <a className="requestPrimary" href={link.href} target="_blank" rel="noopener noreferrer">Review on GitHub</a>}
          </div>
        </>
      )}
      {(warning || error) && <p role="alert">{warning || error}</p>}
    </dialog>
  )
}
