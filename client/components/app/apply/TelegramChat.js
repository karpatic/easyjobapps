import React, { useEffect, useRef, useState } from 'react'
import { telegramCommand, telegramStateKey } from '../../../telegram_bridge.js'

const extension = globalThis.location?.protocol === 'chrome-extension:' && globalThis.chrome?.storage?.session
const disconnected = { phase: 'off' }

// The worker owns this state. The browser conversation uses a separate store.
export function useTelegramProfile(profileId) {
  const [state, setState] = useState(null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const running = useRef(false)

  useEffect(() => {
    if (!extension) return
    setError('')
    const key = telegramStateKey(profileId)
    let ignoreRead = false
    const onChange = (changes, area) => {
      if (area !== 'session' || !changes[key]) return
      ignoreRead = true
      setState(changes[key].newValue || disconnected)
      setError('')
    }
    chrome.storage.onChanged.addListener(onChange)
    telegramCommand(profileId, 'status').then(() => chrome.storage.session.get(key)).then((values) => {
      if (!ignoreRead) setState(values[key] || disconnected)
    }).catch(failure => {
      if (!ignoreRead) setError(failure.message || 'Could not read Telegram settings.')
    })
    return () => {
      ignoreRead = true
      chrome.storage.onChanged.removeListener(onChange)
    }
  }, [profileId, attempt])

  async function run(action, data) {
    if (running.current) return false
    running.current = true
    setPending(true)
    setError('')
    try {
      await telegramCommand(profileId, action, data)
      return true
    } catch (failure) {
      setError(failure.message || 'Telegram could not complete the request.')
      return false
    } finally {
      running.current = false
      setPending(false)
    }
  }

  if (!extension) return null
  return { ...state, pending, run, retry: () => setAttempt(n => n + 1), error: error || state?.error }
}

function PairingLink({ link }) {
  const [copy, setCopy] = useState('')
  if (!/^https:\/\/t\.me\/[a-zA-Z0-9_]+\?start=[0-9a-f]{32}$/.test(link)) {
    return <p role="alert">No pairing link available. Cancel and reconnect to get a new one.</p>
  }

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link)
      setCopy('copied')
    } catch {
      setCopy('manual')
    }
  }

  return (
    <>
      <p>Open this private link in your Telegram account and tap <strong>Start</strong> within 10 minutes.</p>
      <div className="chatBot__actions">
        <a href={link} target="_blank" rel="noopener noreferrer">Open Telegram</a>
        <button type="button" onClick={copyLink}>Copy link</button>
        {copy === 'copied' && <span role="status">Copied</span>}
        {copy === 'manual' && (
          <input aria-label="Private pairing link" value={link} readOnly onFocus={(event) => event.target.select()} />
        )}
      </div>
    </>
  )
}

export default function TelegramChat({ telegram, aiReady, saving }) {
  const { phase, username, link, pending, error, reserved, run } = telegram
  const tokenInput = useRef(null)
  const disabled = pending || saving || !phase
  const pairing = phase === 'pairing'
  const canResume = phase === 'paused' || phase === 'error'
  const labels = { pairing: 'Waiting for Start', connected: 'Connected', paused: 'Paused', error: 'Needs attention' }

  const connect = () => {
    if (disabled || !tokenInput.current.reportValidity()) return
    const token = tokenInput.current.value.trim()
    tokenInput.current.value = ''
    run('connect', { token })
  }
  const disconnect = () => {
    if (pairing || window.confirm('Disconnect this bot and clear its token, queue, chat and proposals on this computer? Messages in Telegram will remain.')) {
      run('disconnect')
    }
  }

  return (
    <section className="chatBot" aria-label="Personal Telegram bot">
      {!phase && !error && <p role="status">Loading Telegram settings…</p>}
      {!phase && error && (
        <>
          <p className="chatBanner chatBanner--error" role="alert">{error}</p>
          <div className="chatBot__actions">
            <button type="button" className="chatBot__connect" disabled={saving} onClick={() => chrome.runtime.reload()}>Reload extension</button>
            <button type="button" disabled={saving} onClick={telegram.retry}>Try again</button>
          </div>
        </>
      )}
      {(!phase || phase === 'off') && (
        <>
          <strong>Connect Telegram</strong>
          <p>
            Send <code>/newbot</code> to <a href="https://t.me/BotFather" target="_blank" rel="noopener noreferrer">@BotFather</a>.
            {' '}Create a dedicated bot for this profile. Paste its private token below and choose Connect.
          </p>
          <label htmlFor="telegramBotToken">Bot token</label>
          <div className="chatBot__actions">
            <input
              id="telegramBotToken"
              type="password"
              autoComplete="off"
              placeholder="Paste your bot token"
              ref={tokenInput}
              required
              spellCheck={false}
              disabled={disabled}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  connect()
                }
              }}
            />
            <button type="button" className="chatBot__connect" onClick={connect} disabled={disabled}>
              {pending ? 'Connecting…' : 'Connect'}
            </button>
          </div>
        </>
      )}
      {phase && phase !== 'off' && (
        <>
          <div className="chatBot__actions">
            <strong>{username ? '@' + username : 'Telegram bot'}</strong>
            <span role="status">{labels[phase]}</span>
            {!pairing && !reserved && (
              <button type="button" onClick={() => run(canResume ? 'resume' : 'pause')} disabled={disabled}>
                {phase === 'error' ? 'Retry' : canResume ? 'Resume' : 'Pause'}
              </button>
            )}
            <button type="button" className="chatBot__disconnect" onClick={disconnect} disabled={disabled}>
              {pairing ? 'Cancel pairing' : 'Disconnect'}
            </button>
          </div>
          {pairing && <PairingLink link={link} />}
        </>
      )}
      {!aiReady && !reserved && <p className="chatBanner chatBanner--error">Choose a local AI endpoint or add your OpenAI API key in Settings for replies.</p>}
      {phase && error && <p className="chatBanner chatBanner--error" role="alert">{error}</p>}
      {telegram.busy && <p role="status">Preparing a Telegram reply…</p>}
      {reserved ? <p>Personal chat is stopped. Your saved conversation stays here until you reset or disconnect it.</p> : <p>
        Send questions in Telegram. Keep Chrome running and your computer awake. You can close this panel.
        {' '}Replies use this profile’s AI settings and context. Review suggested edits here. Chat cannot submit applications.
      </p>}
    </section>
  )
}
