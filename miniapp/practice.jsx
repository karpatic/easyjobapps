import React, { useEffect, useRef, useState } from 'react'
import { Icon, Hills } from './art.jsx'
import { createPractice, months, takeLaunch } from './practice-client.js'

const idle = { phase: 'idle' }
const reopen = 'Open this Mini App again in Telegram or get a new practice link.'
const labels = {
  connect: 'Checking access…', start: 'Opening your private browser…',
  state: 'Checking your session…', stop: 'Closing practice…',
  fill: 'Filling the form and attaching a sample PDF…',
  action: 'Updating the form…', finish: 'Checking the practice receipt…',
}

function FormImage({ state }) {
  const dialog = useRef()
  const image = <img data-practice="image" src={state.image}
    alt={'Cedar Studio sample form in the private browser' +
      (state.phase === 'ready' ? ', ready to fill' : ', filled with fictional details and a sample resume')}/>
  return <div className="practice-preview">
    <button data-practice="zoom" aria-label="Enlarge form" onClick={() => dialog.current.showModal()}>
      {image}<span><Icon name="scan" size={16}/>Enlarge</span>
    </button>
    <dialog aria-label="Full size form" ref={dialog}>
      <div><strong>Cedar Studio</strong><button className="circle" aria-label="Close full size form"
        onClick={() => dialog.current.close()}><Icon name="x"/></button></div>
      <div className="practice-pan"><img src={state.image} alt="Full size sample application"/></div>
    </dialog>
  </div>
}

function Progress({ phase }) {
  const steps = ['Fill', 'Review', 'Receipt']
  const current = ['ready', 'review', 'done'].indexOf(phase)
  return <ol className="practice-steps" aria-label="Practice progress">
    {steps.map((label, index) => <li key={label} aria-current={index === current ? 'step' : undefined}
      className={index <= current ? 'reached' : ''}>
      <span>{index < current || phase === 'done' ? <Icon name="check" size={15}/> : index + 1}</span>{label}
    </li>)}
  </ol>
}

export default function Practice({ visible, children }) {
  const [client] = useState(createPractice)
  const [state, setState] = useState(idle)
  const [busy, setBusy] = useState('connect')
  const [error, setError] = useState('')
  const [locked, setLocked] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [pending, setPending] = useState('')
  const working = useRef(false)
  useEffect(() => {
    let disposed = false
    async function begin() {
      try {
        const view = await client.connect(takeLaunch(window))
        if (!disposed) setState(view)
      } catch (err) {
        if (!disposed) {
          setError(err.status === 503 || err.status === 409
            ? 'Practice is unavailable right now. Try opening it again in a moment.'
            : reopen)
          setLocked(true)
        }
      } finally {
        if (!disposed) setBusy('')
      }
    }
    begin()
    return () => { disposed = true }
  }, [client])

  async function send(op, action) {
    if (busy || locked || working.current || (uncertain && op !== 'state')) return
    working.current = true
    setBusy(action === 'fill' || action === 'finish' ? action : op)
    setPending(action)
    setError('')
    try {
      const view = await client.run(op, action).catch(err => {
        if (op === 'state' || err.status !== 409) throw err
        setBusy('state')
        setError('The session changed. Review the latest form before continuing.')
        return client.run('state')
      })
      setState(view)
      setUncertain(false)
      if (view.phase === 'idle' && op !== 'stop') setError('Practice has ended. Start a new session when you’re ready.')
    } catch (err) {
      if (err.status === 401 || err.status === 403) {
        setState(idle)
        setLocked(true)
        setError(reopen)
      } else {
        setUncertain(true)
        setError(err.status === 409 ? 'The session changed. Check its current state before continuing.'
          : err.status === 503 ? 'The private browser is unavailable. Try checking again in a moment.'
          : 'Connection interrupted. Check the session to see what happened.')
      }
    } finally {
      working.current = false
      setPending('')
      setBusy('')
    }
  }

  if (!visible) return children
  const { phase, month, agreed } = state
  const chosenMonth = pending === 'no-month' ? '' : months.includes(pending) ? pending : month
  const checked = pending === 'agree' || (pending !== 'clear' && agreed)
  const notice = <>
    <div role="status">{busy && <div className="practice-progress"><i/>{labels[busy]}</div>}</div>
    {error && <p className="alert" role="alert">{error}</p>}
    {uncertain && <button className="secondary wide" disabled={!!busy} onClick={() => send('state')}>Check session</button>}
  </>
  if (phase === 'idle') return <>
    <section className="practice-launch card">
      <div className="practice-landscape"><Hills/>
        <span className="eyebrow"><Icon name="lock" size={14}/> Private browser · Practice</span>
        <h2>Product Designer</h2>
        <p>Cedar Studio · Remote</p>
      </div>
      <div className="practice-intro">
        <p>Watch Chrome fill a fictional application. Review the sample form and finish it yourself. Nothing goes to an employer.</p>
        {notice}
        {!locked && !uncertain && <button className="primary wide" data-practice="start" disabled={!!busy}
          onClick={() => send('start')}>Start practice<Icon name="next" size={17}/></button>}
      </div>
    </section>
    {children}
  </>

  return <section className="practice-room">
    <div className="practice-title"><span><span className="eyebrow">Cedar Studio · Practice</span><h1>Product Designer</h1></span>
      <button className="link" data-practice="stop" disabled={!!busy || uncertain} onClick={() => send('stop')}>
        {phase === 'done' ? 'Close' : 'End practice'}</button>
    </div>
    <Progress phase={phase}/>
    <div className="practice-body">
      <FormImage state={state}/>
      <div className="practice-controls card">
        {phase === 'ready' && <>
          <h2>Ready to fill</h2>
          <p>Chrome will fill the sample details and attach a resume. You’ll choose a start month and confirm the details.</p>
          <button className="primary wide" data-practice="fill" disabled={!!busy || uncertain}
            onClick={() => send('action', 'fill')}>Fill sample application</button>
        </>}
        {phase === 'review' && <>
          <h2>Review the application</h2>
          <fieldset disabled={!!busy || uncertain}>
            <label>Preferred start month
              <select id="practice-month" value={chosenMonth} onChange={event => send('action', event.target.value || 'no-month')}>
                <option value="">Choose a month</option>
                {months.map(name => <option key={name}>{name}</option>)}
              </select>
            </label>
            <label className="practice-consent">
              <input type="checkbox" id="practice-agree" checked={checked}
                onChange={event => send('action', event.target.checked ? 'agree' : 'clear')}/>
              I confirm these fictional details for this test.
            </label>
            <button className="primary wide" data-practice="finish" disabled={!month || !agreed}
              onClick={() => send('action', 'finish')}>Finish practice</button>
          </fieldset>
        </>}
        {phase === 'done' && <div data-practice="receipt">
          <h2><Icon name="check"/> Practice complete</h2>
          <p>Sample receipt <b>CEDAR-024</b></p>
          <p>No application was sent to an employer.</p>
          <button className="secondary wide" disabled={!!busy || uncertain} onClick={() => send('stop')}>Back to start</button>
        </div>}
        {notice}
        {phase !== 'done' && <p className="hint">This private session is temporary. End practice to discard it.</p>}
      </div>
    </div>
  </section>
}
