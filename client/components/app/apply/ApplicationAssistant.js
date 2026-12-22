import React, { useEffect, useRef, useState } from 'react'
import { canSuggest, getApplicationAdvice } from '../../../application_advice.js'
import { greenhouseForm, readGreenhouseJob } from '../../../greenhouse.js'
import './application_assistant.css'

export default function ApplicationAssistant({ review, onPreview, profileId, session, sourceSession, userData, postData, isCurrent }) {
  const pending = useRef(null)
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState('')
  const [guidance, setGuidance] = useState('')
  const [error, setError] = useState('')
  const [values, setValues] = useState(new Map())
  const [suggestions, setSuggestions] = useState(new Map())
  const [filled, setFilled] = useState(new Set())
  const [feedback, setFeedback] = useState(null)
  const fields = review.fields.filter(field => !filled.has(field.id))
  const ai = globalThis.FreeJobModels.connection(userData)
  const active = () => isCurrent(session) && (!userData?.profileId || userData.profileId === profileId)

  useEffect(() => () => pending.current?.abort(), [])

  const run = async (action, field, value = '') => {
    if (pending.current) return
    if (!active()) {
      setError('Profile changed. Close this review and start again.')
      return
    }
    const controller = new AbortController()
    pending.current = controller
    setBusy(action)
    setError('')
    setFeedback(null)
    try {
      if (action === 'greenhouse' || action === 'listing') {
        const url = greenhouseForm(review.greenhouse)
        const confirmed = await window.passToContent('reviewField', {
          reviewId: review.id, profileId, profileSession: sourceSession, action: 'checkGreenhouse',
        })
        if (controller.signal.aborted || !active()) return
        if (!url || !confirmed?.ok || url !== greenhouseForm(confirmed.greenhouse)) {
          return setError('The page or application changed. Choose Apply again on the original posting.')
        }
        if (action === 'listing') {
          const listing = await readGreenhouseJob(url, controller.signal)
          if (!controller.signal.aborted && active()) onPreview(listing)
        } else {
          await globalThis.chrome.tabs.create({ url })
        }
      } else if (action === 'ask') {
        const result = await getApplicationAdvice({
          fields, note, userData, postData, site: review.site, status: review.status,
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]),
        })
        if (controller.signal.aborted || !active()) return
        setSuggestions(new Map(result.answers.map(item => [item.id, item.value])))
        setGuidance(result.guidance || 'Check each suggestion before filling a field.')
      } else {
        const response = await window.passToContent('reviewField', {
          reviewId: review.id, fieldId: field.id, profileId, profileSession: sourceSession, action, value,
        })
        if (controller.signal.aborted || !active()) return
        if (response?.ok && action === 'fill') setFilled(current => new Set(current).add(field.id))
        setFeedback({
          id: field.id,
          message: response?.message || (response?.ok ? 'Check the application page.' : 'Return to the original tab and check the field.'),
        })
      }
    } catch {
      if (!controller.signal.aborted && active()) {
        if (action === 'listing') return setError('Unable to preview this posting. Check the job on the original page.')
        if (action === 'greenhouse') return setError('Could not check the form. Return to the job page and choose Apply again.')
        setError(action === 'ask'
          ? 'Could not get advice. Check your key and connection, or continue manually.'
          : 'Could not reach the field. Return to the original tab and check the form.')
      }
    } finally {
      pending.current = null
      if (!controller.signal.aborted) setBusy('')
    }
  }

  if (!active()) return null
  if (!fields.length && greenhouseForm(review.greenhouse)) {
    return (
      <section aria-label="Greenhouse application">
        <p><b>Board</b> {review.greenhouse.board} · <b>Job</b> {review.greenhouse.id}</p>
        <p>Preview the public listing from Greenhouse, or open the form in a new tab. Check the employer and title before choosing Apply again.</p>
        <button type="button" disabled={!!busy} onClick={() => run('listing')}>
          {busy === 'listing' ? 'Reading…' : 'Preview job'}
        </button>
        <button type="button" className="applicationAdvice__primary" disabled={!!busy} onClick={() => run('greenhouse')}>
          {busy ? 'Checking form…' : 'Open Greenhouse form'}
        </button>
        {error && <p role="alert">{error}</p>}
      </section>
    )
  }
  if (review.fields.length && !fields.length) return <p role="status">Check the completed fields on the application page.</p>

  return (
    <section className="applicationAdvice" aria-label="Application assistant">
      <h3>{fields.length ? 'Review remaining fields' : 'Get help with the next step'}</h3>
      {ai.ready ? (
        <>
          <label>Optional note
            <textarea value={note} maxLength={800} disabled={!!busy}
              placeholder="Describe what you see. Leave out sensitive details."
              onChange={event => setNote(event.target.value)} />
          </label>
          <p>Asking sends the site name, form status, your note and job text{fields.some(canSuggest) ? ', eligible questions, bio and selected resume' : ''} to {ai.local ? 'your selected AI server. API charges may apply.' : 'OpenAI using your key. API charges apply.'}</p>
          <button type="button" className="applicationAdvice__primary" disabled={!!busy} onClick={() => run('ask')}>
            {busy === 'ask' ? 'Asking…' : guidance ? 'Ask again' : 'Ask assistant'}
          </button>
          {guidance && <p role="status">{guidance}</p>}
        </>
      ) : <p>Complete the form manually or set up an AI provider in Settings to ask for help.</p>}
      {error && <p role="alert">{error}</p>}
      {filled.size > 0 && <p role="status">You filled {filled.size} {filled.size === 1 ? 'field' : 'fields'}. Verify the result on the page.</p>}
      {fields.map(field => {
        const editable = canSuggest(field)
        const value = values.get(field.id) ?? suggestions.get(field.id) ?? ''
        const edit = event => setValues(current => new Map(current).set(field.id, event.target.value))
        return (
          <article key={field.id}>
            <label>
              {field.label || 'Unlabeled field'}{field.required ? ' (required)' : ''}
              {editable && (field.options?.length ? (
                <select disabled={!!busy} value={value} onChange={edit}>
                  <option value="">Choose an answer</option>
                  {field.options.map((option, index) => <option key={index} value={option}>{option}</option>)}
                </select>
              ) : (
                <textarea disabled={!!busy} value={value} onChange={edit} placeholder="Enter your answer" />
              ))}
            </label>
            {!editable && <p>Complete this field yourself on the page.</p>}
            {editable && suggestions.has(field.id) && !values.has(field.id) && <p>AI suggestion. Verify before filling.</p>}
            <div>
              <button type="button" disabled={!!busy} onClick={() => run('show', field)}>Show on page</button>
              {editable && <button type="button" className="applicationAdvice__primary" disabled={!!busy || !value.trim()}
                onClick={() => run('fill', field, value)}>Fill</button>}
            </div>
            {feedback?.id === field.id && <p role="status">{feedback.message}</p>}
          </article>
        )
      })}
    </section>
  )
}
