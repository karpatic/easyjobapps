import React, { useEffect, useRef, useState } from 'react'
import { Brand, Icon, Hills } from './art.jsx'
import { createPractice, months, takeLaunch } from './practice-client.js'

const idle = { phase: 'idle' }
const reopen = 'Open this Mini App again in Telegram or get a new practice link.'
const labels = {
  connect: 'Checking access…', start: 'Opening your private browser…',
  draft: 'Opening a private practice copy in Chrome…',
  state: 'Checking your session…', stop: 'Closing practice…',
  fill: 'Filling the form and attaching a sample PDF…',
  resume: 'Opening the attached PDF…', form: 'Returning to the application…',
  action: 'Updating the form…', finish: 'Checking the practice receipt…',
}

function FormImage({ state }) {
  const dialog = useRef()
  const pdf = state.view === 'resume'
  const name = pdf ? 'PDF' : 'form'
  const company = state.draft?.companyName || 'Cedar Studio'
  const image = <img data-practice="image" src={state.image}
    alt={pdf ? 'Attached sample resume PDF, page 1 of 1' : company + ' sample form in the private browser' +
      (state.phase === 'ready' ? ', ready to fill' : ', filled with fictional details and a sample resume')}/>
  return <div className="practice-preview" data-view={state.view}>
    <button data-practice="zoom" aria-label={'Enlarge ' + name} onClick={() => dialog.current.showModal()}>
      {image}<span><Icon name="scan" size={16}/>Enlarge</span>
    </button>
    <dialog aria-label={'Full size ' + name} ref={dialog}>
      <div><strong>{pdf ? 'Sample resume · PDF' : company}</strong>
        <button className="circle" aria-label={'Close full size ' + name}
        onClick={() => dialog.current.close()}><Icon name="x"/></button></div>
      <div className="practice-pan"><img src={state.image} alt={pdf ? 'Full size resume PDF' : 'Full size sample application'}/></div>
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

function PostingReader({ disabled, read, error, reading }) {
  const input = useRef()
  return <section className="posting-reader card">
    <span className="eyebrow"><Icon name="jobs" size={14}/> Public job · Read only</span>
    <h2>Review a real posting</h2>
    <p>See the job description and application questions. This won’t start Chrome or apply for the job.</p>
    <form autoComplete="off" onSubmit={event => {
      event.preventDefault()
      if (!disabled) read(input.current.value)
    }}>
      <label htmlFor="posting-url">Greenhouse or Storyblok job link</label>
      <input id="posting-url" type="text" ref={input} inputMode="url" placeholder="Paste the public link"
        autoComplete="off" autoCapitalize="none" spellCheck={false} required disabled={disabled}
        aria-describedby="posting-help"/>
      <p className="hint" id="posting-help">We’ll send just the company code and job number from the link.</p>
      {error && <p role="alert" className="alert">{error}</p>}
      <button className="secondary wide" data-posting="read" disabled={disabled}>
        {reading ? 'Reading the posting…' : 'Review posting'}</button>
    </form>
  </section>
}

function Questions({ job }) {
  const required = job.questions.filter(q => q.required).length
  return <>
    {job.disclosures.length > 0 && <article className="note">
      <h2>Disclosures</h2>
      {job.disclosures.map((text, i) => <p key={i}>{text}</p>)}
    </article>}
    <details className="card" open>
      <summary>Application questions <span className="status">{required} required</span></summary>
      {job.questions.length ? <ol>
        {job.questions.map(({ kind, required, label }, i) => <li key={i}>
          <b>{label}</b>
          <small>{kind} · {required ? 'Required' : 'Optional'}</small>
        </li>)}
      </ol> : <p>No questions were listed for this job.</p>}
    </details>
  </>
}

function Posting({ job, close, prepare, busy, notice }) {
  return <section className="posting-preview" data-posting="preview">
    <div className="practice-title">
      <span className="eyebrow">Public job · Read only</span>
      <button className="link" disabled={busy} onClick={close} data-posting="close">Close posting<Icon name="x" size={16}/></button>
    </div>
    <h1>{job.jobTitle}</h1>
    <p>{job.companyName}{job.location && ' · ' + job.location}</p>
    {job.canDraft && <article className="card posting-draft">
      <h2>Try a private practice copy</h2>
      <p>Chrome can fill a local copy with a fictional applicant’s details and resume. It won’t connect to the employer or submit anything.</p>
      {notice}
      <button className="primary wide" data-posting="draft" disabled={busy}
        onClick={prepare}>Prepare sample draft<Icon name="next" size={17}/></button>
    </article>}
    <Questions job={job}/>
    <details className="card" open>
      <summary>Job description</summary>
      <p>{job.text}</p>
    </details>
    <button className="secondary wide" disabled={busy} onClick={close}>Back to start</button>
  </section>
}

const lookupErrors = {
  400: 'Paste a public HTTPS job link from Greenhouse or Storyblok. Include the job number.',
  404: 'This posting wasn’t found. The job may have closed.',
  429: 'Too many requests. Wait a moment before checking again.',
}

function Frame({ children }) {
  return <>
    <header><div className="frame bar practice-bar"><span className="brand"><Brand/>Free Job Apps</span></div></header>
    <main className="frame practice-main">{children}</main>
  </>
}

export default function Practice({ useTelegram }) {
  const [client] = useState(createPractice)
  const [state, setState] = useState(idle)
  const [busy, setBusy] = useState('connect')
  const [error, setError] = useState('')
  const [locked, setLocked] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [pending, setPending] = useState('')
  const [job, setJob] = useState(null)
  const [lookupError, setLookupError] = useState('')
  const working = useRef(false)
  function closePosting() {
    if (working.current || uncertain) return
    client.discardPosting()
    setJob(null)
    setError('')
  }
  useTelegram(job && !busy && !uncertain ? closePosting : null)
  useEffect(() => { window.scrollTo(0, 0) }, [job, state.phase, state.view])
  useEffect(() => {
    let disposed = false
    async function begin() {
      try {
        const view = await client.connect(takeLaunch(window))
        if (!disposed) setState(view)
      } catch (err) {
        if (!disposed) {
          setError([503, 409, 429].includes(err.status)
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

  function requireSignIn() {
    client.discardPosting()
    setJob(null)
    setState(idle)
    setLocked(true)
    setError(reopen)
  }

  async function read(url) {
    if (busy || locked || uncertain || working.current) return
    working.current = true
    setBusy('posting')
    setLookupError('')
    setError('')
    try {
      setJob(await client.readPosting(url))
    } catch (err) {
      if (err.status === 401 || err.status === 403) requireSignIn()
      else setLookupError(lookupErrors[err.status] || 'Couldn’t read this job. Check the link or try again later.')
    } finally {
      working.current = false
      setBusy('')
    }
  }

  async function send(op, action) {
    if (busy || locked || working.current || (uncertain && op !== 'state')) return
    working.current = true
    setLookupError('')
    setBusy(labels[action] ? action : op)
    setPending(action)
    setError('')
    try {
      let full = false
      const view = await client.run(op, action).catch(err => {
        full = (op === 'start' || op === 'draft') && err.status === 429
        if (op === 'state' || (!full && err.status !== 409)) throw err
        setBusy('state')
        if (!full) setError('The session changed. Review the latest form before continuing.')
        return client.run('state')
      })
      setState(view)
      setUncertain(false)
      if (view.phase !== 'idle') setJob(null)
      if (op === 'draft' && view.phase === 'idle' && !full) {
        setJob(null)
        setLookupError('Paste the job link again to prepare a fresh sample draft.')
        setError('')
      } else if (view.phase === 'idle' && op !== 'stop') setError(full
        ? 'All practice browsers are busy. Try starting again in a minute.'
        : 'Practice has ended. Start a new session when you’re ready.')
    } catch (err) {
      if (err.expiredDraft) {
        setJob(null)
        setLookupError('This preview expired. Paste the job link again to prepare a fresh sample draft.')
      } else if (err.status === 401 || err.status === 403) {
        requireSignIn()
      } else {
        setUncertain(true)
        setError(err.status === 409 ? 'The session changed. Check its current state before continuing.'
          : err.status === 429 ? 'Practice is busy. Wait a moment, then check your session.'
          : err.status === 503 ? 'The private browser is unavailable. Try checking again in a moment.'
          : 'Connection interrupted. Check the session to see what happened.')
      }
    } finally {
      working.current = false
      setPending('')
      setBusy('')
    }
  }

  const { phase, month, agreed, draft } = state
  const chosenMonth = pending === 'no-month' ? '' : months.includes(pending) ? pending : month
  const checked = pending === 'agree' || (pending !== 'clear' && agreed)
  const notice = <>
    <div role="status">{labels[busy] && <div className="practice-progress"><i/>{labels[busy]}</div>}</div>
    {error && <p className="alert" role="alert">{error}</p>}
    {uncertain && <button className="secondary wide" disabled={!!busy} onClick={() => send('state')}>Check session</button>}
  </>
  if (job) return <Frame><Posting job={job} close={closePosting} prepare={() => send('draft')}
    busy={!!busy || uncertain} notice={notice}/></Frame>
  if (phase === 'idle') return <Frame>
    <section className="practice-launch card">
      <div className="practice-landscape"><Hills/>
        <span className="eyebrow"><Icon name="lock" size={14}/> Private browser · Practice</span>
        <h1>Product Designer</h1>
        <p>Cedar Studio · Remote</p>
      </div>
      <div className="practice-intro">
        <p>Watch Chrome fill a fictional application. Review the sample form and finish it yourself. Nothing goes to an employer.</p>
        {notice}
        {!locked && !uncertain && <button className="primary wide" data-practice="start" disabled={!!busy}
          onClick={() => send('start')}>Start practice<Icon name="next" size={17}/></button>}
      </div>
    </section>
    {!locked && <PostingReader disabled={!!busy || uncertain} read={read}
      error={lookupError} reading={busy === 'posting'}/>}
  </Frame>

  return <Frame><section className="practice-room" data-draft={draft ? 'sample' : undefined}>
    <div className="practice-title"><span>
      <span className="eyebrow">{draft ? 'Private sample draft' : 'Cedar Studio · Practice'}</span>
      <h1>{draft ? draft.jobTitle : 'Product Designer'}</h1>
      {draft && <p>{draft.companyName}{draft.location && ' · ' + draft.location}</p>}
    </span>
      <button className="link" data-practice="stop" disabled={!!busy || uncertain} onClick={() => send('stop')}>
        {draft ? 'End draft' : phase === 'done' ? 'Close' : 'End practice'}</button>
    </div>
    {draft ? <p className="note">Chrome uses a local practice copy and a fictional applicant. It won’t contact the employer or submit anything.</p>
      : <Progress phase={phase}/>}
    <div className="practice-body">
      <FormImage state={state}/>
      <div className="practice-controls card">
        {phase === 'ready' && <>
          <h2>Ready to fill</h2>
          <p>{draft ? 'Fill the practice copy, then review the sample resume and the employer’s questions.'
            : 'Chrome will fill the sample details and attach a resume. You’ll choose a start month and confirm the details.'}</p>
          <button className="primary wide" data-practice="fill" disabled={!!busy || uncertain}
            onClick={() => send('action', 'fill')}>{draft ? 'Fill sample draft' : 'Fill sample application'}</button>
        </>}
        {state.view === 'resume' && <>
          <h2>Attached resume</h2>
          <p>Sample PDF · 1 page. Tap the image to read it at full size.</p>
          <button className="primary wide" data-practice="form" disabled={!!busy || uncertain}
            onClick={() => send('action', 'form')}>{draft ? 'Back to draft' : 'Back to application'}</button>
        </>}
        {phase === 'review' && state.view === 'form' && <>
          <h2>{draft ? 'Review the sample draft' : 'Review the application'}</h2>
          <fieldset disabled={!!busy || uncertain}>
            <button className="secondary wide" data-practice="resume"
              onClick={() => send('action', 'resume')}><Icon name="docs" size={17}/> Review attached PDF</button>
            {!draft && <>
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
            </>}
          </fieldset>
        </>}
        {phase === 'done' && <div data-practice="receipt">
          <h2><Icon name="check"/> Practice complete</h2>
          <p>Sample receipt <b>CEDAR-024</b></p>
          <p>No application was sent to an employer.</p>
          <button className="secondary wide" disabled={!!busy || uncertain} onClick={() => send('stop')}>Back to start</button>
        </div>}
        {notice}
        {phase !== 'done' && <p className="hint">{draft ? 'End draft to discard this private copy.'
          : 'This private session is temporary. End practice to discard it.'}</p>}
      </div>
    </div>
    {draft && state.view === 'form' && <div className="posting-preview draft-questions"><Questions job={draft}/></div>}
  </section></Frame>
}
