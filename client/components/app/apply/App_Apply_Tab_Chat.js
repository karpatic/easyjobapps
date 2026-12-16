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
  targetLabel,
} from './chat_helpers.js'
import {
  RELAY_POLL_INTERVAL_MS,
  clearTelegramQueuedReplyBoundaryState,
  createRelayMessage,
  createRelaySynchronizationCoordinator,
  createTelegramQueuedReplyOutbox,
  createTelegramRelayClient,
  getChatRelayId,
  getOrCreateChatRelayRecord,
  guardRelayStatusUpdate,
  loadChatRelayEnabled,
  mergeRelayMessages,
  persistChatRelayEnabled,
  reconcileTelegramQueuedReplyOutbox,
} from './chat_relay.js'

const createId = (prefix) => globalThis.crypto?.randomUUID?.() || `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`

const documentLabel = (type) => type === 'coverletter' ? 'Cover Letter' : 'Resume'
const documentTargetToType = (target) => target === 'coverletterText' ? 'coverletter' : 'resume'

function ChatTab({ userData, setUserData, postData, setPostData, activeProfile, storage, onRegenerateDocument, showToast }) {
  const profileId = activeProfile?.id || userData?.profileId || userData?.username || 'local'
  const savedRelayId = getChatRelayId(userData)
  const [relayEnabled, setRelayEnabled] = useState(false)
  const [relayPreferenceReady, setRelayPreferenceReady] = useState(false)
  const [relayId, setRelayId] = useState(savedRelayId)
  const [pendingTelegramRelayId, setPendingTelegramRelayId] = useState('')
  const [telegramReady, setTelegramReady] = useState(false)
  const [telegramLinked, setTelegramLinked] = useState(false)
  const [telegramLink, setTelegramLink] = useState('')
  const [messages, setMessages] = useState([])
  const [messageInput, setMessageInput] = useState('')
  const [suggestedResponse, setSuggestedResponse] = useState('')
  const [assumptionReview, setAssumptionReview] = useState(null)
  const [assumptionAnswer, setAssumptionAnswer] = useState('')
  const [pendingUpdates, setPendingUpdates] = useState([])
  const [status, setStatus] = useState({ type: 'idle', message: '' })
  const [telegramCopyStatus, setTelegramCopyStatus] = useState('idle')
  const [telegramQueueVersion, setTelegramQueueVersion] = useState(0)
  const [chatStateReady, setChatStateReady] = useState(!storage)
  const relayClient = useMemo(() => createTelegramRelayClient(), [])
  const profileIdRef = useRef(profileId)
  const relayEnabledRef = useRef(false)
  const relayOffInFlightRef = useRef(false)
  const chatRequestInFlightRef = useRef(false)
  const processingTelegramReplyRef = useRef('')
  const missingKeyTelegramMessageRef = useRef('')
  const relaySyncCoordinatorRef = useRef(null)
  const relayTransitionCompletionRef = useRef(Promise.resolve())
  const relayTransitionInFlightRef = useRef(false)
  const telegramQueuedReplyOutboxRef = useRef(null)
  const reviewedAssumptionIdRef = useRef('')
  if (!relaySyncCoordinatorRef.current) {
    relaySyncCoordinatorRef.current = createRelaySynchronizationCoordinator()
  }
  if (!telegramQueuedReplyOutboxRef.current) {
    telegramQueuedReplyOutboxRef.current = createTelegramQueuedReplyOutbox()
  }
  profileIdRef.current = profileId

  const context = useMemo(() => createChatContext({ userData, postData }), [userData, postData])
  const hasLoadedJob = Boolean(context.currentJob.text || context.currentJob.jobTitle || context.currentJob.companyName)
  const hasOpenAiKey = Boolean(userData?.openaikey?.[0]?.text?.trim())
  const relayActive = relayEnabled && Boolean(relayId) && telegramReady && telegramLinked
  const telegramMode = relayActive
  const pendingTelegramLink = relayEnabled && Boolean(pendingTelegramRelayId) && !telegramLinked
  const busy = ['loading', 'applying', 'regenerating', 'resetting', 'unlinking'].includes(status.type) || (status.type === 'linking' && !pendingTelegramLink)
  const canShareTelegramLink = Boolean(telegramLink) && !telegramLinked

  const isRelayTransactionBusy = useCallback(() => relaySyncCoordinatorRef.current?.isTransactionBusy() === true, [])

  const routeForProfile = useCallback((body = {}, endpoint, fetchType = false, cb = false) => {
    const requestBody = body && typeof body === 'object' && !Array.isArray(body) ? { ...body } : {}
    requestBody.__profileId = profileId
    requestBody.__profileSession = Number.isInteger(window?.profileSession) ? window.profileSession : null
    const key = userData?.openaikey?.[0]?.text?.trim()
    if (key && !requestBody.oaikey) requestBody.oaikey = key
    return route(requestBody, endpoint, fetchType, cb)
  }, [profileId, userData])

  const applyPersistedChatState = useCallback((state = {}) => {
    setMessages(Array.isArray(state.messages) ? state.messages : [])
    setPendingUpdates(Array.isArray(state.pendingUpdates) ? state.pendingUpdates : [])
    setStatus(state.status && typeof state.status === 'object' ? state.status : { type: 'idle', message: '' })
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

  const beginRelayTransition = useCallback(() => {
    const transition = relaySyncCoordinatorRef.current?.beginTransition()
    if (!transition) return null

    let resolveCompletion
    let completionSettled = false
    relayTransitionCompletionRef.current = new Promise((resolve) => { resolveCompletion = resolve })
    relayTransitionInFlightRef.current = true
    const finish = () => {
      const generation = transition.finish()
      relayTransitionInFlightRef.current = relaySyncCoordinatorRef.current?.isTransitioning() === true
      if (!completionSettled) {
        completionSettled = true
        resolveCompletion()
      }
      return generation
    }

    return {
      generation: transition.generation,
      ready: transition.ready,
      finish,
      fail: finish,
      complete: finish,
    }
  }, [])

  const isRelayTransitionCurrent = useCallback((transition, expectedProfileId = profileId) => (
    profileIdRef.current === expectedProfileId
    && relaySyncCoordinatorRef.current?.getGeneration?.() === transition?.generation
  ), [profileId])

  const clearTelegramQueuedReplyRetryState = useCallback(() => {
    const result = clearTelegramQueuedReplyBoundaryState({
      outbox: telegramQueuedReplyOutboxRef.current,
      processingReplyRef: processingTelegramReplyRef,
      missingKeyMessageRef: missingKeyTelegramMessageRef,
    })
    if (
      result.clearedPendingReplyCount
      || result.clearedProcessingReply
      || result.clearedMissingKeyMessage
    ) {
      setTelegramQueueVersion((version) => version + 1)
    }
    return result
  }, [])

  const applyLocalRelayPreference = useCallback((enabled) => {
    const nextEnabled = enabled === true
    relayEnabledRef.current = nextEnabled
    setRelayEnabled(nextEnabled)
    window.profileChatRuntime?.setProfileRelayEnabled?.(profileId, nextEnabled)
    if (nextEnabled) return

    relaySyncCoordinatorRef.current?.invalidate?.()
    setPendingTelegramRelayId('')
    setTelegramReady(false)
    setTelegramLinked(false)
    setTelegramLink('')
    setTelegramCopyStatus('idle')
    setStatus((current) => ['linking', 'unlinking', 'resetting'].includes(current.type)
      ? { type: 'idle', message: '' }
      : current)
    clearTelegramQueuedReplyRetryState()
  }, [clearTelegramQueuedReplyRetryState, profileId])

  const persistRelayOff = useCallback(async () => {
    applyLocalRelayPreference(false)
    await persistChatRelayEnabled(storage, profileId, false)
  }, [applyLocalRelayPreference, profileId, storage])

  useEffect(() => {
    let cancelled = false
    setRelayPreferenceReady(false)
    relayEnabledRef.current = false
    relaySyncCoordinatorRef.current?.invalidate?.()

    loadChatRelayEnabled(storage, profileId)
      .then((enabled) => {
        if (cancelled) return
        applyLocalRelayPreference(enabled)
        setRelayPreferenceReady(true)
      })
      .catch((error) => {
        if (cancelled) return
        applyLocalRelayPreference(false)
        setRelayPreferenceReady(true)
        setStatus({ type: 'error', message: error.message || 'Unable to load the Telegram relay setting. Browser-only chat is ready.' })
      })

    return () => { cancelled = true }
  }, [applyLocalRelayPreference, profileId, storage])

  useEffect(() => {
    if (!chatStateReady || !relayPreferenceReady || relayEnabled) return
    setStatus((current) => ['linking', 'unlinking', 'resetting'].includes(current.type)
      ? { type: 'idle', message: '' }
      : current)
  }, [chatStateReady, relayEnabled, relayPreferenceReady])

  const suggestedResponses = [
    `Please walk me through ${context.currentJob.jobTitle ? `the ${context.currentJob.jobTitle} job description` : 'the job description'}, asking me one question at a time to gather the information needed to create an optimal resume and cover letter.`,
    'Please identify the most important job requirements and ask me for missing examples or evidence from my experience.',
    'Please help me turn my relevant experience into specific, measurable accomplishments for this application.',
  ]

  const markTelegramLinked = useCallback((nextRelayId, { quiet = false, preserveTransactional = false } = {}) => {
    if (!relayEnabledRef.current) return false
    setRelayId(nextRelayId)
    setPendingTelegramRelayId('')
    setTelegramReady(true)
    setTelegramLinked(true)
    setTelegramLink('')
    setTelegramCopyStatus('idle')
    if (!quiet) {
      guardRelayStatusUpdate(
        setStatus,
        { type: 'success', message: 'Telegram linked. Keep Chat open when you want queued messages processed.' },
        { preserveTransactional },
      )
      setTelegramQueueVersion((version) => version + 1)
    }
    return true
  }, [])

  const applyRelayStatus = useCallback(async (result = {}, nextRelayId = '', { waiting = false, quiet = false } = {}) => {
    if (!relayEnabledRef.current) return false
    setTelegramReady(result.telegramReady === true)
    if (result.telegramLinked === true) {
      return markTelegramLinked(nextRelayId, { quiet, preserveTransactional: waiting })
    }
    if (result.telegramLinked !== false) return false

    setTelegramLinked(false)
    if (waiting) {
      setPendingTelegramRelayId(nextRelayId)
      if (result.link) setTelegramLink(result.link)
      if (!quiet) {
        guardRelayStatusUpdate(
          setStatus,
          { type: 'linking', message: 'Open Telegram and tap Start. Waiting for Telegram /start.' },
          { preserveTransactional: waiting },
        )
      }
      return false
    }

    await persistRelayOff()
    if (!quiet) setStatus({ type: 'success', message: 'Telegram is unlinked. Browser-only chat is ready.' })
    return false
  }, [markTelegramLinked, persistRelayOff])

  useEffect(() => {
    if (!relayPreferenceReady) return undefined
    if (!relayEnabled || !savedRelayId) {
      setRelayId(savedRelayId)
      setTelegramReady(false)
      setTelegramLinked(false)
      setTelegramLink('')
      setTelegramCopyStatus('idle')
      clearTelegramQueuedReplyRetryState()
      return undefined
    }

    let cancelled = false

    const verifySavedRelayLink = async () => {
      setRelayId(savedRelayId)
      await relaySyncCoordinatorRef.current.runSync({
        relayClient,
        relayId: savedRelayId,
        messages: [],
        onResult: async (history) => {
          if (cancelled || !relayEnabledRef.current) return
          setMessages((current) => mergeRelayMessages(current, history.messages))
          if (history.telegramLinked) {
            markTelegramLinked(savedRelayId, { quiet: true })
            return
          }
          await applyRelayStatus(history, savedRelayId, { quiet: true })
        },
        onError: () => {
          if (cancelled || !relayEnabledRef.current) return
          setTelegramReady(false)
          setTelegramLinked(false)
          setTelegramLink('')
          setTelegramCopyStatus('idle')
        },
      })
    }

    verifySavedRelayLink()
    return () => { cancelled = true }
  }, [applyRelayStatus, clearTelegramQueuedReplyRetryState, markTelegramLinked, relayClient, relayEnabled, relayPreferenceReady, savedRelayId])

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

  const createAssistantReply = useCallback(async ({ userMessage, conversation, replyTo = '', loadingMessage }) => {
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
      let applySettings = (window.userData || userData)?.applySettings?.[0]?.text || {}; try { if (typeof applySettings === 'string') applySettings = JSON.parse(applySettings) } catch { applySettings = {} } if (!telegramMode) payload.context.unverifiedAiInternalNotes = applySettings.aiNotes || ''
      const response = await routeForProfile(payload, '/extension_chat')
      if (!response) throw new Error('Chat did not return a response. Try again in a moment.')
      if (response?.type === 'staleProfile') throw new Error('Chat result was superseded by a profile switch.')
      const normalized = normalizeChatResponse(response)

      if (normalized.type === 'noGptKey' || normalized.error) {
        throw new Error(normalized.error || 'Add an OpenAI API key in Settings to chat.')
      }

      const assistantEvent = createRelayMessage({
        id: createId('assistant'),
        role: 'assistant',
        content: normalized.reply || 'I found a few application improvements to review.',
        source: 'browser',
        replyTo,
      })
      if (!assistantEvent) throw new Error('Chat did not return a usable reply. Try again in a moment.')

      return {
        assistantMessage: telegramMode
          ? assistantEvent
          : {
              ...assistantEvent,
              followUpQuestions: normalized.followUpQuestions,
              quickActions: normalized.quickActions,
            },
        relayAssistantMessage: assistantEvent,
        proposedUpdates: normalized.proposedUpdates,
      }
    } finally {
      chatRequestInFlightRef.current = false
    }
  }, [postData, routeForProfile, telegramMode, userData])

  const finishAssistantTurn = ({ proposedUpdates }) => {
    addProposedUpdates(proposedUpdates)
    setStatus({
      type: proposedUpdates.length ? 'success' : 'idle',
      message: proposedUpdates.length ? 'Review the proposed update before applying it.' : '',
    })
  }

  const syncRelayEvents = useCallback(async (relayMessages = []) => {
    if (!relayEnabledRef.current || !relayActive || !relayMessages.length) return
    return relaySyncCoordinatorRef.current.runSync({
      relayClient,
      relayId,
      messages: relayMessages,
      transactional: true,
      onResult: async (result) => {
        if (!relayEnabledRef.current) return
        setMessages((current) => mergeRelayMessages(current, result.messages))
        await applyRelayStatus(result, relayId, { quiet: true })
      },
      onError: () => {},
    })
  }, [applyRelayStatus, relayActive, relayClient, relayId])

  const syncRelayHistory = useCallback(async ({ relayId: syncRelayId = '', waiting = false, quiet = false, epoch, poll = false } = {}) => {
    if (!relayEnabledRef.current || (poll && relayTransitionInFlightRef.current)) return null
    const nextRelayId = syncRelayId || (relayActive ? relayId : '')
    if (!nextRelayId) return null
    const operation = await relaySyncCoordinatorRef.current.runSync({
      relayClient,
      relayId: nextRelayId,
      messages: [],
      epoch,
      poll,
      onResult: async (result) => {
        if (!relayEnabledRef.current) return
        setMessages((current) => mergeRelayMessages(current, result.messages))
        const shouldStayQuiet = result.telegramLinked === true && waiting
          ? false
          : quiet || (!waiting && relayActive)
        await applyRelayStatus(result, nextRelayId, { waiting, quiet: shouldStayQuiet })
      },
      onError: (error) => {
        if (!relayEnabledRef.current) return
        if (error?.code === 'telegram_unavailable') {
          setTelegramReady(false)
          setTelegramLinked(false)
          setPendingTelegramRelayId('')
          setTelegramLink('')
          setTelegramCopyStatus('idle')
          if (waiting) {
            guardRelayStatusUpdate(
              setStatus,
              { type: 'error', message: 'Telegram setup is not active yet.' },
              { preserveTransactional: waiting },
            )
          }
          return
        }
        if (waiting) {
          guardRelayStatusUpdate(
            setStatus,
            { type: 'error', message: error.message || 'Telegram relay is unavailable. Browser-only chat still works.' },
            { preserveTransactional: waiting },
          )
        } else {
          setStatus((current) => (
            ['loading', 'applying', 'regenerating', 'linking', 'resetting', 'unlinking'].includes(current.type)
              ? current
              : { type: 'error', message: error.message || 'Telegram relay is unavailable. Browser-only chat still works.' }
          ))
        }
      },
    })
    if (operation.stale || operation.skipped) return null
    return operation.result || null
  }, [applyRelayStatus, relayActive, relayClient, relayId])

  useEffect(() => {
    if (!relayEnabled || !relayActive) return undefined
    const pollRelayHistory = () => {
      if (!relayTransitionInFlightRef.current) syncRelayHistory({ poll: true })
    }
    pollRelayHistory()
    const intervalId = window.setInterval(pollRelayHistory, RELAY_POLL_INTERVAL_MS)
    return () => window.clearInterval(intervalId)
  }, [relayActive, relayEnabled, syncRelayHistory])

  useEffect(() => {
    if (!relayEnabled || !pendingTelegramRelayId) return undefined
    const pollPendingTelegramLink = () => {
      if (!relayTransitionInFlightRef.current) {
        syncRelayHistory({ relayId: pendingTelegramRelayId, waiting: true, poll: true })
      }
    }
    pollPendingTelegramLink()
    const intervalId = window.setInterval(pollPendingTelegramLink, RELAY_POLL_INTERVAL_MS)
    return () => window.clearInterval(intervalId)
  }, [pendingTelegramRelayId, relayEnabled, syncRelayHistory])

  const submitMessage = async (givenMessage = messageInput) => {
    const text = givenMessage.trim()
    if (!text || busy || isRelayTransactionBusy()) return

    if (!hasOpenAiKey) {
      setStatus({ type: 'error', message: 'Add an OpenAI API key in Settings to chat.' })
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
        replyTo: relayActive ? userMessage.id : '',
        loadingMessage: 'Chat is reading your profile and job context.',
      })
      setMessages((current) => [...current, reply.assistantMessage])
      const relayOperation = relayActive
        ? await syncRelayEvents([userMessage, reply.relayAssistantMessage])
        : null
      finishAssistantTurn({ proposedUpdates: reply.proposedUpdates })
      if (relayOperation?.error && !relayOperation.stale) {
        setStatus({ type: 'error', message: relayOperation.error.message || 'Telegram relay is unavailable. Browser-only chat still works.' })
      }
    } catch (error) {
      setStatus({ type: 'error', message: error.message || 'Chat failed. Try again in a moment.' })
    }
  }

  useEffect(() => {
    if (
      !relayActive
      || chatRequestInFlightRef.current
      || processingTelegramReplyRef.current
      || relayTransitionInFlightRef.current
      || isRelayTransactionBusy()
    ) return
    const reconciliation = reconcileTelegramQueuedReplyOutbox({
      messages,
      pendingReplies: telegramQueuedReplyOutboxRef.current.entries(),
    })
    if (reconciliation.action === 'idle') return

    if (reconciliation.action === 'finalize') {
      const { pendingReply, replyTo } = reconciliation
      if (telegramQueuedReplyOutboxRef.current.clear(replyTo)) {
        setMessages((current) => mergeRelayMessages(current, [pendingReply.assistantMessage]))
        finishAssistantTurn({ proposedUpdates: pendingReply.proposedUpdates })
        setTelegramQueueVersion((version) => version + 1)
      }
      return
    }

    const nextTelegramMessage = reconciliation.telegramMessage
    if (reconciliation.action === 'generate' && !hasOpenAiKey) {
      if (missingKeyTelegramMessageRef.current !== nextTelegramMessage.id) {
        missingKeyTelegramMessageRef.current = nextTelegramMessage.id
        setStatus({ type: 'error', message: 'Add an OpenAI API key in Settings to process queued Telegram messages.' })
      }
      return
    }

    const replyTo = reconciliation.replyTo
    processingTelegramReplyRef.current = replyTo

    const processTelegramMessage = async () => {
      let acknowledgedTelegramReply = false
      try {
        let pendingReply = reconciliation.action === 'retry'
          ? reconciliation.pendingReply
          : telegramQueuedReplyOutboxRef.current.get(replyTo)
        if (!pendingReply) {
          const reply = await createAssistantReply({
            userMessage: nextTelegramMessage,
            conversation: messages,
            replyTo,
            loadingMessage: 'Replying to queued Telegram message.',
          })
          if (processingTelegramReplyRef.current !== replyTo) return
          pendingReply = telegramQueuedReplyOutboxRef.current.remember({
            replyTo,
            assistantMessage: reply.assistantMessage,
            relayAssistantMessage: reply.relayAssistantMessage,
            proposedUpdates: reply.proposedUpdates,
          })
        }

        if (telegramQueuedReplyOutboxRef.current.get(replyTo) !== pendingReply) return
        const relayOperation = await syncRelayEvents([pendingReply.relayAssistantMessage])
        if (relayOperation?.error && !relayOperation.stale) {
          setStatus({ type: 'error', message: relayOperation.error.message || 'Unable to answer the queued Telegram message.' })
          return
        }
        if (!relayOperation || relayOperation.stale || relayOperation.skipped) return

        if (telegramQueuedReplyOutboxRef.current.get(replyTo) !== pendingReply) return
        if (processingTelegramReplyRef.current !== replyTo) return
        if (!telegramQueuedReplyOutboxRef.current.clear(replyTo)) return
        setMessages((current) => mergeRelayMessages(current, [pendingReply.assistantMessage]))
        finishAssistantTurn({ proposedUpdates: pendingReply.proposedUpdates })
        acknowledgedTelegramReply = true
      } catch (error) {
        setStatus({ type: 'error', message: error.message || 'Unable to answer the queued Telegram message.' })
      } finally {
        if (processingTelegramReplyRef.current === replyTo) {
          processingTelegramReplyRef.current = ''
        }
        if (acknowledgedTelegramReply) setTelegramQueueVersion((version) => version + 1)
      }
    }

    processTelegramMessage()
  }, [createAssistantReply, hasOpenAiKey, isRelayTransactionBusy, messages, relayActive, syncRelayEvents, telegramQueueVersion])

  const enableTelegramRelay = async () => {
    if (relayOffInFlightRef.current || !relayPreferenceReady || busy || isRelayTransactionBusy()) return
    if (pendingTelegramLink) {
      setStatus({ type: 'linking', message: 'Open Telegram and tap Start. Waiting for Telegram /start.' })
      return
    }
    const linkTransition = beginRelayTransition()
    if (!linkTransition) return
    setStatus({ type: 'linking', message: 'Opening Telegram link.' })
    setTelegramCopyStatus('idle')

    try {
      await persistChatRelayEnabled(storage, profileId, true)
      applyLocalRelayPreference(true)
      const relayRecord = await getOrCreateChatRelayRecord({
        userData,
        route: routeForProfile,
        cryptoImpl: globalThis.crypto,
      })
      const nextRelayId = relayRecord.relayId
      const nextUserData = relayRecord.nextUserData
      setRelayId(nextRelayId)
      setUserData?.(nextUserData)

      const linkRelayId = nextRelayId
      await linkTransition.ready
      if (!relayEnabledRef.current || !isRelayTransitionCurrent(linkTransition)) {
        linkTransition.finish()
        return
      }
      const linkResult = await relayClient.link({ relayId: linkRelayId })
      if (!relayEnabledRef.current || !isRelayTransitionCurrent(linkTransition)) {
        linkTransition.finish()
        return
      }
      setTelegramLink(linkResult.link)
      window.open(linkResult.link, '_blank', 'noopener')
      linkTransition.finish()

      if (linkResult.telegramLinked) {
        markTelegramLinked(linkRelayId)
        await syncRelayHistory({ relayId: linkRelayId, quiet: true })
        return
      }

      setStatus({ type: 'linking', message: 'Open Telegram and tap Start. Waiting for Telegram /start.' })
      await applyRelayStatus(linkResult, linkRelayId, { waiting: true })
      await syncRelayHistory({ relayId: linkRelayId, waiting: true })
    } catch (error) {
      const shouldApplyError = profileIdRef.current === profileId && relayEnabledRef.current
      linkTransition.fail()
      if (!shouldApplyError) return
      setTelegramReady(false)
      setTelegramLinked(false)
      setPendingTelegramRelayId('')
      setTelegramLink('')
      setTelegramCopyStatus('idle')
      if (error?.code === 'telegram_unavailable') {
        setStatus({ type: 'error', message: 'Telegram setup is not active yet.' })
        return
      }
      setStatus({ type: 'error', message: error.message || 'Unable to connect Telegram chat.' })
    }
  }

  const copyTelegramLink = async () => {
    if (!telegramLink || telegramLinked) return
    try {
      if (typeof globalThis.navigator?.clipboard?.writeText !== 'function') {
        throw new Error('Clipboard is unavailable.')
      }
      await globalThis.navigator?.clipboard?.writeText(telegramLink)
      setTelegramCopyStatus('success')
    } catch (_error) {
      setTelegramCopyStatus('error')
    }
  }

  const turnTelegramRelayOff = async ({ relayIdToUnlink = '', progressMessage, successMessage }) => {
    if (!relayEnabledRef.current || relayOffInFlightRef.current || status.type === 'unlinking') return
    const expectedProfileId = profileId
    const activeTransition = relayTransitionCompletionRef.current
    relayOffInFlightRef.current = true

    setTelegramCopyStatus('idle')
    try {
      await persistRelayOff()
      if (profileIdRef.current === expectedProfileId) {
        setStatus({ type: 'unlinking', message: progressMessage })
      }
      await activeTransition
      await relaySyncCoordinatorRef.current?.whenSettled?.()
      const unlinkResult = relayIdToUnlink
        ? await relayClient.unlink({ relayId: relayIdToUnlink })
        : null
      if (profileIdRef.current !== expectedProfileId) return
      setRelayId(unlinkResult?.relayId || relayIdToUnlink || relayId)
      setStatus({ type: 'success', message: successMessage })
    } catch (error) {
      if (profileIdRef.current !== expectedProfileId) return
      setStatus({
        type: 'error',
        message: `${error.message || 'Unable to notify the Telegram relay.'} Browser-only chat remains on and no relay requests will be retried.`,
      })
    } finally {
      relayOffInFlightRef.current = false
    }
  }

  const disableTelegramRelay = async () => {
    if (!relayPreferenceReady || !relayEnabled) return
    await turnTelegramRelayOff({
      relayIdToUnlink: relayId || savedRelayId,
      progressMessage: 'Turning off Telegram relay.',
      successMessage: 'Telegram relay is off. Browser-only chat is ready.',
    })
  }

  const cancelPendingTelegramLink = async () => {
    if (!pendingTelegramRelayId || telegramLinked || status.type === 'unlinking' || isRelayTransactionBusy()) return
    await turnTelegramRelayOff({
      relayIdToUnlink: pendingTelegramRelayId,
      progressMessage: 'Cancelling Telegram link.',
      successMessage: 'Telegram link cancelled. Browser-only chat is ready.',
    })
  }

  const unlinkTelegramRelay = async () => {
    if (busy || isRelayTransactionBusy() || !telegramLinked || !relayId) return
    const confirmed = window.confirm('Unlink Telegram? Conversation history stays in this browser and on the relay. The current Telegram account will stop receiving messages.')
    if (!confirmed) return
    await turnTelegramRelayOff({
      relayIdToUnlink: relayId,
      progressMessage: 'Unlinking Telegram.',
      successMessage: 'Telegram unlinked. Browser-only chat is ready.',
    })
  }

  const updateProposalText = (id, replacement) => {
    setPendingUpdates((current) => current.map((update) => (
      update.id === id ? { ...update, replacement } : update
    )))
  }

  const dismissProposal = (id) => {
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
    if (busy) return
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

      dismissProposal(update.id)
      const label = targetLabel(update.target)
      setStatus({ type: 'success', message: `${label} saved.` })
      showToast?.(`${label} updated`)
      appendAssistantMessage(`${label} saved. Regenerate the matching document when you want the saved source text reflected in generated application content.`)
    } catch (error) {
      setStatus({ type: 'error', message: error.message || 'Unable to save this update.' })
    }
  }

  const regenerateDocument = async (type) => {
    if (busy) return
    if (!hasOpenAiKey) {
      setStatus({ type: 'error', message: 'Add an OpenAI API key in Settings before regenerating documents.' })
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
    clearTelegramQueuedReplyRetryState()
    setMessages([])
    setMessageInput('')
    setSuggestedResponse('')
    setPendingUpdates([])
    setStatus({ type: 'idle', message: '' })
  }

  const resetConversation = async () => {
    if (busy || isRelayTransactionBusy()) return
    if (relayActive) {
      const resetTransition = beginRelayTransition()
      if (!resetTransition) return
      setStatus({ type: 'resetting', message: 'Resetting Telegram conversation.' })
      try {
        await resetTransition.ready
        if (!relayEnabledRef.current || !isRelayTransitionCurrent(resetTransition)) {
          resetTransition.finish()
          return
        }
        await relayClient.reset({ relayId })
        if (!relayEnabledRef.current || !isRelayTransitionCurrent(resetTransition)) {
          resetTransition.finish()
          return
        }
        clearLocalConversation()
        resetTransition.finish()
      } catch (error) {
        const shouldApplyError = profileIdRef.current === profileId && relayEnabledRef.current
        resetTransition.fail()
        if (!shouldApplyError) return
        setStatus({ type: 'error', message: error.message || 'Unable to reset Telegram chat.' })
      }
      return
    }
    clearLocalConversation()
  }

  const hasLocalConversation = Boolean(messages.length || pendingUpdates.length || messageInput || status.type !== 'idle')

  return (
    <section className="chatPanel" aria-label="Application chat">
      <div className="chatHeader">
        <div>
          <h2>Chat</h2>
          <div className="chatMode" role="group" aria-label="Telegram relay">
            <button
              type="button"
              className={`chatMode__button ${!relayEnabled ? 'chatMode__button--active' : ''}`}
              aria-pressed={!relayEnabled}
              onClick={disableTelegramRelay}
              disabled={!relayPreferenceReady || !relayEnabled || status.type === 'unlinking'}
            >
              Browser-only (Off)
            </button>
            <button
              type="button"
              className={`chatMode__button ${relayEnabled ? 'chatMode__button--active' : ''}`}
              aria-pressed={relayEnabled}
              onClick={enableTelegramRelay}
              disabled={busy || !relayPreferenceReady}
            >
              Telegram relay (On)
            </button>
          </div>
        </div>
        <div className="chatHeader__side">
          <button
            type="button"
            className="chatHeader__reset"
            aria-label="Reset conversation"
            onClick={resetConversation}
            disabled={busy || (!hasLocalConversation && !relayActive)}
          >
            Reset
          </button>
          {(telegramLinked || canShareTelegramLink || pendingTelegramLink) && (
            <div className="chatRelayControls" aria-label="Telegram relay controls">
              {telegramLinked && (
                <button
                  type="button"
                  className="chatRelayControls__button chatRelayControls__button--danger"
                  aria-label="Unlink Telegram"
                  onClick={unlinkTelegramRelay}
                  disabled={busy}
                >
                  Unlink Telegram
                </button>
              )}
              {canShareTelegramLink && (
                <button
                  type="button"
                  className="chatRelayControls__button"
                  aria-label="Copy Telegram link"
                  onClick={copyTelegramLink}
                  disabled={!telegramLink || telegramLinked}
                >
                  Copy link
                </button>
              )}
              {pendingTelegramLink && (
                <button
                  type="button"
                  className="chatRelayControls__button"
                  aria-label="Cancel Telegram link"
                  onClick={cancelPendingTelegramLink}
                  disabled={status.type === 'unlinking'}
                >
                  Cancel link
                </button>
              )}
              {canShareTelegramLink && telegramCopyStatus !== 'idle' && (
                <span
                  className={`chatRelayControls__copyStatus chatRelayControls__copyStatus--${telegramCopyStatus}`}
                  role="status"
                  aria-live="polite"
                >
                  {telegramCopyStatus === 'success' ? 'Copied' : 'Copy failed'}
                </span>
              )}
              {canShareTelegramLink && telegramCopyStatus === 'error' && (
                <input
                  className="chatRelayControls__fallback"
                  aria-label="Telegram link"
                  type="text"
                  value={telegramLink}
                  readOnly
                  onFocus={(event) => event.currentTarget.select()}
                />
              )}
            </div>
          )}
        </div>
      </div>

      {status.type === 'loading' && <div className="chatBanner chatBanner--loading" role="status">{status.message}</div>}
      {status.type === 'linking' && <div className="chatBanner chatBanner--loading" role="status">{status.message}</div>}
      {status.type === 'unlinking' && <div className="chatBanner chatBanner--loading" role="status">{status.message}</div>}
      {status.type === 'resetting' && <div className="chatBanner chatBanner--loading" role="status">{status.message}</div>}
      {status.type === 'regenerating' && <div className="chatBanner chatBanner--loading" role="status">{status.message}</div>}
      {status.type === 'applying' && <div className="chatBanner chatBanner--loading" role="status">{status.message}</div>}
      {status.type === 'error' && <div className="chatBanner chatBanner--error" role="alert">{status.message}</div>}
      {status.type === 'success' && <div className="chatBanner chatBanner--success" role="status">{status.message}</div>}

      <div className="chatConversation">
        <div className="chatMessages" aria-live="polite">
          {messages.length === 0 && (
            <article className="chatMessage chatMessage--assistant">
              <div className="chatMessage__label">Chat</div>
              <p>
                {hasLoadedJob
                  ? 'I’m ready to help with this application. Ask about your fit, missing details, or stronger wording.'
                  : 'Load a job posting and I can compare it with your profile, resume, and cover letter.'}
              </p>
            </article>
          )}
          {messages.map((message) => (
            <article key={message.id} className={`chatMessage chatMessage--${message.role}`}>
              <div className="chatMessage__label">{message.role === 'user' ? (message.source === 'telegram' ? 'Telegram' : 'You') : 'Chat'}</div>
              <p>{message.content}</p>
              {!!message.quickActions?.length && (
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

        {(assumptionReview || !!pendingUpdates.length) && (
          <div className="chatProposals" aria-label="Proposed updates">
            <h3>{assumptionReview ? 'Review Assumption' : 'Review Updates'}</h3>
            {assumptionReview && (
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
            {pendingUpdates.map((update) => (
              <article className="chatProposal" key={update.id}>
              <div className="chatProposal__header">
                <div>
                  <strong>{update.title || targetLabel(update.target)}</strong>
                  <span>{targetLabel(update.target)}</span>
                </div>
                <button type="button" className="chatProposal__dismiss" onClick={() => dismissProposal(update.id)} disabled={busy}>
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
                  <textarea value={update.replacement} onChange={(event) => updateProposalText(update.id, event.target.value)} />
                </label>
              </details>
              <button type="button" className="chatProposal__apply" onClick={() => applyProposal(update)} disabled={busy || !update.replacement.trim()}>
                Apply Update
              </button>
              </article>
            ))}
          </div>
        )}
      </div>

      <div className="chatPromptBar">
        <select
          aria-label="Suggested responses"
          value={suggestedResponse}
          onChange={(event) => {
            setSuggestedResponse(event.target.value)
            setMessageInput(event.target.value)
          }}
          disabled={busy || !hasOpenAiKey}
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
    </section>
  )
}

export default ChatTab
