import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { route } from '../../../router.js'
import {
  loadProfileChatState,
  saveProfileChatState,
} from '../../../profile_chat_runtime.js'
import {
  buildBioWithAssumptionCorrection,
  buildDocumentTextUpdate,
  createChatContext,
  createChatRequestPayload,
  currentTextForTarget,
  normalizeChatResponse,
  selectedDocument,
  targetLabel,
} from './chat_helpers.js'
import { createRelayMessage } from './chat_relay.js'
import TelegramChat, { useTelegramProfile } from './TelegramChat.js'

const createId = (prefix) => globalThis.crypto?.randomUUID?.() || `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`

const documentLabel = (type) => type === 'coverletter' ? 'Cover Letter' : 'Resume'
const documentTargetToType = (target) => target === 'coverletterText' ? 'coverletter' : 'resume'

function ChatTab(props) {
  const { activeProfile, userData } = props
  const profileId = activeProfile?.id || userData?.profileId || userData?.username || 'local'
  return <ProfileChat key={profileId} {...props} profileId={profileId} />
}

function ProfileChat({ profileId, userData, setUserData, postData, setPostData, storage, onRegenerateDocument, showToast }) {
  const telegram = useTelegramProfile(profileId)
  const [telegramView, setTelegramView] = useState(false)
  const [messages, setMessages] = useState([])
  const [messageInput, setMessageInput] = useState('')
  const [suggestedResponse, setSuggestedResponse] = useState('')
  const [assumptionReview, setAssumptionReview] = useState(null)
  const [assumptionAnswer, setAssumptionAnswer] = useState('')
  const [pendingUpdates, setPendingUpdates] = useState([])
  const [status, setStatus] = useState({ type: 'idle', message: '' })
  const [chatStateReady, setChatStateReady] = useState(!storage)
  const chatRequestInFlightRef = useRef(false)
  const reviewedAssumptionIdRef = useRef('')

  const context = useMemo(() => createChatContext({ userData, postData }), [userData, postData])
  const hasLoadedJob = Boolean(context.currentJob.text || context.currentJob.jobTitle || context.currentJob.companyName)
  const aiReady = globalThis.FreeJobModels.connection(userData).ready
  const busy = ['loading', 'applying', 'regenerating'].includes(status.type)
  const visibleMessages = telegramView ? telegram.messages || [] : messages
  const visibleUpdates = telegramView ? telegram.pendingUpdates || [] : pendingUpdates
  const reviewBusy = busy || (telegramView && telegram.pending)
  const session = window.profileSession

  const routeForProfile = useCallback(async (body = {}, endpoint, fetchType = false, cb = false) => {
    if (session !== window.profileSession) throw new Error('Profile changed. Try again.')
    const requestBody = body && typeof body === 'object' && !Array.isArray(body) ? { ...body } : {}
    requestBody.__profileId = profileId
    requestBody.__profileSession = Number.isInteger(window?.profileSession) ? window.profileSession : null
    const result = await route(requestBody, endpoint, fetchType, cb)
    if (session !== window.profileSession || result?.type === 'staleProfile') {
      throw new Error('Profile changed. Try again.')
    }
    return result
  }, [profileId, session, userData])

  const applyPersistedChatState = useCallback((state = {}) => {
    setMessages(Array.isArray(state.messages) ? state.messages : [])
    setPendingUpdates(Array.isArray(state.pendingUpdates) ? state.pendingUpdates : [])
    // A pending browser request cannot continue after the panel is closed.
    setStatus(['success', 'error'].includes(state.status?.type) ? state.status : { type: 'idle', message: '' })
  }, [])

  useEffect(() => {
    let cancelled = false
    window.visibleChatProfileId = profileId
    window.handleProfileChatStateUpdate = (updatedProfileId, state) => {
      if (updatedProfileId !== profileId || cancelled) return
      applyPersistedChatState(state)
    }

    const loadSavedChatState = async () => {
      if (!storage) {
        setChatStateReady(true)
        return
      }
      setChatStateReady(false)
      const saved = await loadProfileChatState(storage, profileId)
      if (!cancelled) {
        applyPersistedChatState(saved)
        setChatStateReady(true)
      }
    }

    loadSavedChatState().catch((error) => {
      console.error('Unable to load profile chat state:', error)
      if (!cancelled) setChatStateReady(true)
    })

    return () => {
      cancelled = true
      if (window.visibleChatProfileId === profileId) delete window.visibleChatProfileId
      if (window.handleProfileChatStateUpdate) delete window.handleProfileChatStateUpdate
    }
  }, [applyPersistedChatState, profileId, storage])

  useEffect(() => {
    if (!storage || !chatStateReady) return
    saveProfileChatState(storage, profileId, { messages, pendingUpdates, status })
      .catch((error) => console.error('Unable to save profile chat state:', error))
  }, [chatStateReady, messages, pendingUpdates, profileId, status, storage])

  const suggestedResponses = [
    `Please walk me through ${context.currentJob.jobTitle ? `the ${context.currentJob.jobTitle} job description` : 'the job description'}, asking me one question at a time to gather the information needed to create an optimal resume and cover letter.`,
    'Please identify the most important job requirements and ask me for missing examples or evidence from my experience.',
    'Please help me turn my relevant experience into specific, measurable accomplishments for this application.',
  ]

  const appendAssistantMessage = (message) => {
    const assistantMessage = createRelayMessage({
      id: createId('assistant'),
      role: 'assistant',
      content: message,
      source: 'browser',
    })
    if (!assistantMessage) return
    setMessages((current) => [...current, assistantMessage])
  }

  const normalizeAssumptionReview = (payload = {}) => {
    const question = String(payload.question || '').trim()
    const answer = String(payload.answer || '').trim()
    if (!question || !answer) return null
    return {
      assumptionId: String(payload.assumptionId || createId('assumption')).trim(),
      question,
      answer,
      rationale: String(payload.rationale || 'Inferred from the saved application context.').trim(),
      field: payload.field && typeof payload.field === 'object' ? payload.field : {},
      url: String(payload.url || '').trim(),
    }
  }

  const focusChatComposer = () => {
    window.setTimeout(() => document.getElementById('chatinput')?.focus?.(), 30)
  }

  const receiveAssumptionReview = useCallback((payload = {}) => {
    const review = normalizeAssumptionReview(payload)
    if (!review) return

    window.pendingAssumptionReview = null
    setTelegramView(false)
    setAssumptionReview(review)
    setAssumptionAnswer(review.answer)
    setStatus({ type: 'idle', message: '' })
    focusChatComposer()

    if (reviewedAssumptionIdRef.current === review.assumptionId) return
    reviewedAssumptionIdRef.current = review.assumptionId
    const assistantMessage = createRelayMessage({
      id: `assumption-${review.assumptionId}`,
      role: 'assistant',
      content: `I filled "${review.question}" with "${review.answer}" as an assumption. ${review.rationale} Keep it, or change the answer below and I will save it to your bio for future applications.`,
      source: 'browser',
    })
    if (assistantMessage) {
      setMessages((current) => current.some((message) => message.id === assistantMessage.id)
        ? current
        : [...current, assistantMessage])
    }
  }, [])

  useEffect(() => {
    window.handleAssumptionReview = receiveAssumptionReview
    if (window.pendingAssumptionReview) receiveAssumptionReview(window.pendingAssumptionReview)
    return () => {
      if (window.handleAssumptionReview === receiveAssumptionReview) delete window.handleAssumptionReview
    }
  }, [receiveAssumptionReview])

  const addProposedUpdates = (updates) => {
    if (!updates.length) return
    setPendingUpdates((current) => [
      ...updates.map((update) => ({
        ...update,
        id: createId(update.target),
        currentText: currentTextForTarget({ userData, target: update.target }),
      })),
      ...current,
    ])
  }

  const createAssistantReply = useCallback(async ({ userMessage, conversation, loadingMessage }) => {
    if (chatRequestInFlightRef.current) {
      throw new Error('Chat is already working on a reply.')
    }
    chatRequestInFlightRef.current = true
    setStatus({ type: 'loading', message: loadingMessage })

    try {
      const payload = createChatRequestPayload({
        message: userMessage.content,
        messages: conversation,
        userData,
        postData,
      })
      let settings = userData?.applySettings?.[0]?.text || {}
      if (typeof settings === 'string') {
        try { settings = JSON.parse(settings) } catch { settings = {} }
      }
      payload.context.unverifiedAiInternalNotes = settings?.aiNotes || ''
      const response = await routeForProfile(payload, '/extension_chat')
      if (!response) throw new Error('Chat did not return a response. Try again in a moment.')
      const normalized = normalizeChatResponse(response)

      if (normalized.type === 'noGptKey' || normalized.error) {
        throw new Error(normalized.error || 'Choose a server model or add an OpenAI API key in Settings to chat.')
      }

      const assistantEvent = createRelayMessage({
        id: createId('assistant'),
        role: 'assistant',
        content: normalized.reply || 'I found a few application improvements to review.',
        source: 'browser',
      })
      if (!assistantEvent) throw new Error('Chat did not return a usable reply. Try again in a moment.')

      return {
        assistantMessage: {
          ...assistantEvent,
          followUpQuestions: normalized.followUpQuestions,
          quickActions: normalized.quickActions,
        },
        proposedUpdates: normalized.proposedUpdates,
      }
    } finally {
      chatRequestInFlightRef.current = false
    }
  }, [postData, routeForProfile, userData])

  const finishAssistantTurn = ({ proposedUpdates }) => {
    addProposedUpdates(proposedUpdates)
    setStatus({
      type: proposedUpdates.length ? 'success' : 'idle',
      message: proposedUpdates.length ? 'Review the proposed update before applying it.' : '',
    })
  }

  const submitMessage = async (givenMessage = messageInput) => {
    const text = givenMessage.trim()
    if (!text || busy || !chatStateReady) return

    if (!aiReady) {
      setStatus({ type: 'error', message: 'Choose a server model or add an OpenAI API key in Settings to chat.' })
      return
    }

    const userMessage = createRelayMessage({
      id: createId('user'),
      role: 'user',
      content: text,
      source: 'browser',
    })
    if (!userMessage) return

    const nextMessages = [...messages, userMessage]
    setMessages(nextMessages)
    setMessageInput('')
    setSuggestedResponse('')

    try {
      const reply = await createAssistantReply({
        userMessage,
        conversation: nextMessages,
        loadingMessage: 'Chat is reading your profile and job context.',
      })
      setMessages((current) => [...current, reply.assistantMessage])
      finishAssistantTurn({ proposedUpdates: reply.proposedUpdates })
    } catch (error) {
      setStatus({ type: 'error', message: error.message || 'Chat failed. Try again in a moment.' })
    }
  }

  const updateProposalText = (id, replacement) => {
    setPendingUpdates((current) => current.map((update) => (
      update.id === id ? { ...update, replacement } : update
    )))
  }

  const dismissProposal = (id) => {
    if (telegramView) return telegram.run('dismiss', { id })
    setPendingUpdates((current) => current.filter((update) => update.id !== id))
  }

  const saveAssumptionCorrection = async () => {
    if (busy || !assumptionReview || !assumptionAnswer.trim()) return
    const answer = assumptionAnswer.trim()
    setStatus({ type: 'applying', message: 'Saving this answer to your bio.' })

    try {
      const nextBioText = buildBioWithAssumptionCorrection({
        currentBio: userData?.bio?.[0]?.text || '',
        question: assumptionReview.question,
        answer,
      })
      const saved = await routeForProfile({ bio: nextBioText }, '/userinfo_update_single')
      if (!saved) throw new Error('Unable to save this answer to your bio.')

      const refreshedBio = await routeForProfile({}, '/userinfo_view/bio')
      const bio = Array.isArray(refreshedBio) && refreshedBio.length
        ? refreshedBio
        : [{ ...(userData?.bio?.[0] || {}), label: 'bio', title: 'bio', text: nextBioText }]
      setUserData?.({ ...userData, bio })

      let liveUpdated = false
      try {
        const result = await window.passToContent?.('applyAssumptionCorrection', {
          assumptionId: assumptionReview.assumptionId,
          field: assumptionReview.field,
          answer,
        })
        liveUpdated = result?.ok === true
      } catch (_error) {
        liveUpdated = false
      }

      setAssumptionReview(null)
      setAssumptionAnswer('')
      setStatus({
        type: 'success',
        message: liveUpdated ? 'Answer saved and updated on the page.' : 'Answer saved to your bio.',
      })
      showToast?.('Application answer saved')
      appendAssistantMessage(`Saved "${answer}" as your explicit answer for "${assumptionReview.question}".`)
    } catch (error) {
      setStatus({ type: 'error', message: error.message || 'Unable to save this answer.' })
    }
  }

  const applyProposal = async (update) => {
    if (reviewBusy) return
    if (telegramView && (currentTextForTarget({ userData, target: update.target }) !== update.currentText ||
        (update.target !== 'bio' && String(selectedDocument(userData, documentTargetToType(update.target)).id) !== update.documentId))) {
      setStatus({ type: 'error', message: 'The selection or text has changed. Dismiss this proposal and ask for a fresh one.' })
      return
    }
    setStatus({ type: 'applying', message: `Saving ${targetLabel(update.target).toLowerCase()} update.` })

    try {
      if (update.target === 'bio') {
        const saved = await routeForProfile({ bio: update.replacement }, '/userinfo_update_single')
        if (!saved) throw new Error('Unable to save the bio update.')

        const refreshedBio = await routeForProfile({}, '/userinfo_view/bio')
        const bio = Array.isArray(refreshedBio) && refreshedBio.length
          ? refreshedBio
          : [{ ...(userData?.bio?.[0] || {}), label: 'bio', title: 'bio', text: update.replacement }]
        setUserData({ ...userData, bio })
      } else {
        const type = documentTargetToType(update.target)
        const documentUpdate = buildDocumentTextUpdate({ userData, type, nextText: update.replacement })
        if (!documentUpdate.canApply) throw new Error(documentUpdate.reason)

        const saved = await routeForProfile({
          userinfoid: documentUpdate.nextRecord.id,
          text: documentUpdate.nextRecord.text,
        }, '/userinfo_update')
        if (!saved) throw new Error(`Unable to save the ${documentLabel(type).toLowerCase()} update.`)
        setUserData(documentUpdate.nextUserData)
      }

      await dismissProposal(update.id)
      const label = targetLabel(update.target)
      setStatus({ type: 'success', message: `${label} saved.` })
      showToast?.(`${label} updated`)
      if (!telegramView) {
        appendAssistantMessage(`${label} saved. Regenerate the matching document when you want the saved source text reflected in generated application content.`)
      }
    } catch (error) {
      setStatus({ type: 'error', message: error.message || 'Unable to save this update.' })
    }
  }

  const regenerateDocument = async (type) => {
    if (busy) return
    if (!aiReady) {
      setStatus({ type: 'error', message: 'Choose a server model or add an OpenAI API key in Settings before regenerating documents.' })
      return
    }
    if (!hasLoadedJob) {
      setStatus({ type: 'error', message: 'Load a job posting before regenerating application documents.' })
      return
    }

    setStatus({ type: 'regenerating', message: `Regenerating ${documentLabel(type).toLowerCase()} content.` })
    try {
      const result = await onRegenerateDocument?.(type)
      if (!result?.ok) throw new Error(result?.error || `Unable to regenerate the ${documentLabel(type).toLowerCase()}.`)
      setPostData?.(result.postData)
      setStatus({ type: 'success', message: `${documentLabel(type)} regenerated.` })
      showToast?.(`${documentLabel(type)} regenerated`)
      appendAssistantMessage(`${documentLabel(type)} regenerated for ${context.currentJob.jobTitle || 'the loaded role'}. Review it in the ${documentLabel(type)} tab before using it.`)
    } catch (error) {
      setStatus({ type: 'error', message: error.message || `Unable to regenerate the ${documentLabel(type).toLowerCase()}.` })
    }
  }

  const handleQuickAction = (action) => {
    const type = action.type === 'regenerateCoverletter' ? 'coverletter' : 'resume'
    regenerateDocument(type)
  }

  const clearLocalConversation = () => {
    setMessages([])
    setMessageInput('')
    setSuggestedResponse('')
    setPendingUpdates([])
    setStatus({ type: 'idle', message: '' })
  }

  const resetConversation = async () => {
    if (reviewBusy) return
    if (telegramView) {
      if (window.confirm('Clear local Telegram history, proposals and queued replies for this profile? Messages in Telegram will remain.')) {
        await telegram.run('reset')
      }
      return
    }
    clearLocalConversation()
  }

  const canReset = Boolean(visibleMessages.length || visibleUpdates.length ||
    (telegramView ? telegram.hasQueuedWork : messageInput || status.type !== 'idle'))

  return (
    <section className="chatPanel" aria-label="Application chat">
      <div className="chatHeader">
        <h2>Chat</h2>
        {telegram && (
          <div className="chatMode" role="group" aria-label="Chat history">
            <button
              type="button"
              className={`chatMode__button ${!telegramView ? 'chatMode__button--active' : ''}`}
              aria-pressed={!telegramView}
              onClick={() => setTelegramView(false)}
            >
              Browser
            </button>
            <button
              type="button"
              className={`chatMode__button ${telegramView ? 'chatMode__button--active' : ''}`}
              aria-pressed={telegramView}
              onClick={() => setTelegramView(true)}
            >
              Telegram{telegram.pendingUpdates?.length ? ` (${telegram.pendingUpdates.length})` : ''}
            </button>
          </div>
        )}
        <button
          type="button"
          className="chatHeader__reset"
          aria-label="Reset conversation"
          onClick={resetConversation}
          disabled={reviewBusy || !canReset}
        >
          Reset
        </button>
      </div>

      {telegramView && <TelegramChat telegram={telegram} aiReady={aiReady} saving={status.type === 'applying'} />}
      {status.type === 'loading' && <div className="chatBanner chatBanner--loading" role="status">{status.message}</div>}
      {status.type === 'regenerating' && <div className="chatBanner chatBanner--loading" role="status">{status.message}</div>}
      {status.type === 'applying' && <div className="chatBanner chatBanner--loading" role="status">{status.message}</div>}
      {status.type === 'error' && <div className="chatBanner chatBanner--error" role="alert">{status.message}</div>}
      {status.type === 'success' && <div className="chatBanner chatBanner--success" role="status">{status.message}</div>}

      <div className="chatConversation">
        <div className="chatMessages" aria-live="polite">
          {!telegramView && messages.length === 0 && (
            <article className="chatMessage chatMessage--assistant">
              <div className="chatMessage__label">Chat</div>
              <p>
                {hasLoadedJob
                  ? 'I’m ready to help with this application. Ask about your fit, missing details, or stronger wording.'
                  : 'Load a job posting and I can compare it with your profile, resume, and cover letter.'}
              </p>
            </article>
          )}
          {visibleMessages.map((message) => (
            <article key={message.id} className={`chatMessage chatMessage--${message.role}`}>
              <div className="chatMessage__label">{message.role === 'user' ? (message.source === 'telegram' ? 'Telegram' : 'You') : 'Chat'}</div>
              <p>{message.content}</p>
              {!telegramView && !!message.quickActions?.length && (
                <div className="chatMessage__actions">
                  {message.quickActions.map((action) => (
                    <button key={`${message.id}-${action.type}`} type="button" onClick={() => handleQuickAction(action)} disabled={busy}>
                      {action.label}
                    </button>
                  ))}
                </div>
              )}
            </article>
          ))}
        </div>

        {((!telegramView && assumptionReview) || !!visibleUpdates.length) && (
          <div className="chatProposals" aria-label="Proposed updates">
            <h3>{!telegramView && assumptionReview ? 'Review Assumption' : 'Review Updates'}</h3>
            {!telegramView && assumptionReview && (
              <article className="chatProposal">
                <div className="chatProposal__header">
                  <div>
                    <strong>{assumptionReview.question}</strong>
                    <span>Bio</span>
                  </div>
                  <button type="button" className="chatProposal__dismiss" onClick={() => setAssumptionReview(null)} disabled={busy}>
                    Dismiss
                  </button>
                </div>
                {assumptionReview.rationale && <p className="chatProposal__rationale">{assumptionReview.rationale}</p>}
                <label>
                  Answer
                  <textarea value={assumptionAnswer} onChange={(event) => setAssumptionAnswer(event.target.value)} />
                </label>
                <button type="button" className="chatProposal__apply" onClick={saveAssumptionCorrection} disabled={busy || !assumptionAnswer.trim()}>
                  {assumptionAnswer.trim() === assumptionReview.answer ? 'Keep Answer' : 'Save Change'}
                </button>
              </article>
            )}
            {visibleUpdates.map((update) => (
              <Proposal
                key={update.id}
                update={update}
                busy={reviewBusy}
                dismiss={dismissProposal}
                edit={telegramView ? null : updateProposalText}
                apply={applyProposal}
              />
            ))}
          </div>
        )}
      </div>

      {!telegramView && (
        <div className="chatPromptBar">
          <select
            aria-label="Suggested responses"
            value={suggestedResponse}
            onChange={(event) => {
              setSuggestedResponse(event.target.value)
              setMessageInput(event.target.value)
            }}
            disabled={busy || !aiReady}
          >
            <option value="">Suggested responses…</option>
            {suggestedResponses.map((response) => (
              <option key={response} value={response}>{response}</option>
            ))}
          </select>
          <div className="chatPromptBar__composer">
            <label className="chatPromptBar__label" htmlFor="chatinput">Message</label>
            <textarea
              id="chatinput"
              value={messageInput}
              onChange={(event) => {
                setMessageInput(event.target.value)
                setSuggestedResponse('')
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault()
                  submitMessage()
                }
              }}
              placeholder="Message Chat…"
              disabled={busy}
            />
            <button type="button" className="chatPromptBar__send" onClick={() => submitMessage()} disabled={busy || !messageInput.trim()}>
              Send
            </button>
          </div>
        </div>
      )}
    </section>
  )
}

function Proposal({ update, busy, dismiss, edit, apply }) {
  // Telegram drafts stay in this view until the user explicitly applies an edit.
  const [draft, setDraft] = useState(update.replacement)
  const replacement = edit ? update.replacement : draft

  return (
    <article className="chatProposal">
      <div className="chatProposal__header">
        <div>
          <strong>{update.title || targetLabel(update.target)}</strong>
          <span>{targetLabel(update.target)}</span>
        </div>
        <button type="button" className="chatProposal__dismiss" onClick={() => dismiss(update.id)} disabled={busy}>
          Dismiss
        </button>
      </div>
      {update.rationale && <p className="chatProposal__rationale">{update.rationale}</p>}
      <details className="chatProposal__details" open>
        <summary>Review current and proposed text</summary>
        <label>
          Current
          <textarea value={update.currentText} readOnly />
        </label>
        <label>
          Proposed
          <textarea
            value={replacement}
            onChange={(event) => edit ? edit(update.id, event.target.value) : setDraft(event.target.value)}
          />
        </label>
      </details>
      <button type="button" className="chatProposal__apply" onClick={() => apply({ ...update, replacement })} disabled={busy || !replacement.trim()}>
        Apply Update
      </button>
    </article>
  )
}

export default ChatTab
