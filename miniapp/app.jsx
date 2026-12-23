import React, { useEffect, useRef, useState } from 'react'
import ReactDOM from 'react-dom'
import { Brand, Hills, Icon, Logo } from './art.jsx'
import { emptyPortable } from './portable.js'
import { openStore } from './storage.js'
import {
  categories, company, compare, jobTitle, letter, sampleWorkspace,
  services, stages, titles, transfer, workspace,
} from './workspace.js'

const telegram = window.Telegram?.WebApp
const tabs = { home: 'Home', jobs: 'Jobs', docs: 'Documents', transfer: 'Transfer' }
const plural = (n, label) => n + ' ' + label + (n === 1 ? '' : 's')
const initials = name => name.trim().split(/\s+/).slice(0, 2).map(n => n[0]).join('').toUpperCase()
const profileFile = 'free-job-apps-profile.json'
const blank = () => ({ spaces: [sampleWorkspace()], current: 0, version: 0 })

function useTelegram(back) {
  const handler = useRef()
  handler.current = back
  useEffect(() => {
    const theme = () => {
      const dark = telegram?.colorScheme === 'dark' || (!telegram && matchMedia('(prefers-color-scheme: dark)').matches)
      document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    }
    theme()
    if (!telegram) return
    const press = () => handler.current?.()
    telegram.onEvent('themeChanged', theme)
    telegram.BackButton?.onClick(press)
    telegram.ready()
    telegram.expand()
    return () => {
      telegram.offEvent('themeChanged', theme)
      telegram.BackButton?.offClick(press)
    }
  }, [])
  useEffect(() => {
    if (back) telegram?.BackButton?.show()
    else telegram?.BackButton?.hide()
  }, [Boolean(back)])
}

function Sheet({ title, close, children, submit, error, busy }) {
  const node = useRef()
  useEffect(() => {
    const el = node.current
    el.showModal()
    return () => el.close()
  }, [])
  return <dialog ref={node} aria-labelledby="sheet-title" onCancel={e => { e.preventDefault(); close() }}>
    <form onSubmit={e => {
      e.preventDefault()
      if (submit && !busy) submit(Object.fromEntries(new FormData(e.currentTarget)))
    }}>
      <div className="sheetHead"><h2 id="sheet-title">{title}</h2>
        <button type="button" className="circle" aria-label="Close" onClick={close}><Icon name="x"/></button>
      </div>
      <fieldset disabled={busy}>{children}</fieldset>
      {error && <p className="alert" role="alert">{error}</p>}
    </form>
  </dialog>
}

function Field({ title, name, value, rows, max = 256, required = false, ...attrs }) {
  const props = { id: 'field-' + name, name, defaultValue: value || '', maxLength: rows ? 500000 : max, required, ...attrs }
  return <div className="field"><label htmlFor={props.id}>{title}</label>{rows ? <textarea rows={rows} {...props}/> : <input {...props}/>}</div>
}

function JobRow({ job, open, badge = true }) {
  const { details, stage } = job
  return <button type="button" className="row" onClick={open}>
    <Logo name={company(details)}/>
    <span className="words"><b>{jobTitle(details)}</b><small>{company(details)}</small></span>
    {badge && <span className={'status ' + stage}>{stage}</span>}<Icon name="next" size={17}/>
  </button>
}

function Docs({ docs, edit }) {
  return <div className="card">
    {docs.map(({ type, title, index }) => <button key={type + index} className="row" onClick={() => edit({ type, index })}>
      <span className={'tile ' + type}><Icon name={type === 'resumes' ? 'docs' : 'mail'}/></span>
      <span className="words"><b>{title}</b><small>{categories[type]}</small></span>
      <Icon name="next" size={17}/>
    </button>)}
    {!docs.length && <button className="row" onClick={() => edit({})}><Icon name="plus"/>Add your first document</button>}
  </div>
}

function Quote({ task, profile, job }) {
  const service = services[task]
  return <>
    <div className="summary"><span className="eyebrow">One-time price · Preview</span>
      <strong><Icon name="star" size={30}/>{service.price} Telegram Stars</strong>
      <p>{jobTitle(job)} · {company(job)}</p>
    </div>
    {profile.resumes.length > 0 && <label>Resume to use
      <select name="resume">{profile.resumes.map((r,i) => <option key={i} value={i}>{r.title}</option>)}
        <option value="">Use bio only</option>
      </select>
    </label>}
    <p>{service.detail} {service.method} It uses your bio, the job and any selected resume. No AI request or payment will be made.</p>
    <button className="primary wide" type="submit">Run preview for free</button>
  </>
}

function Transfer({ space, reviewExport, picker, error }) {
  const job = space.jobs[0]?.details
  return <section>
    <div className="heading"><h1>Transfer</h1></div>
    <p>Move a copy between devices with a private file. Changes stay on this device until you transfer again.</p>
    <div className="columns">
      <article className="card pad">
        <span className="tile resumes"><Icon name="open"/></span>
        <h2>Bring a profile in</h2>
        <p>In the extension, open Settings → Local Folder and choose <b>Download profile for Telegram Mini App</b>. You can also use a file from another Mini App.</p>
        <button className="primary wide" onClick={() => picker.current.click()}>Choose profile file</button>
        <p className="hint">JSON up to 2 MiB. You’ll review it before adding a separate profile.</p>
        {error && <p className="alert" role="alert">{error}</p>}
      </article>
      <article className="card pad">
        <span className="tile coverletters"><Icon name="save"/></span>
        <h2>Take a copy with you</h2>
        <p><b>{space.data.profile.username}</b> · {plural(titles(space.data.profile).length, 'document')}</p>
        <p>{job ? 'Current job only · ' + jobTitle(job) + ' at ' + company(job) : 'No current job'}</p>
        <button className="secondary wide" onClick={() => reviewExport(Boolean(job))}>Review export</button>
        <p className="hint">You can leave out the current job and its drafts. Other jobs, stages, PDFs and saved keys stay behind.</p>
      </article>
    </div>
    <details className="card pad">
      <summary>How do I move back to Chrome?</summary>
      <p>Save the file as <b>{profileFile}</b> in its own empty folder. Choose <b>New</b> in the extension to protect your existing profile. In Settings → Local Folder, click <b>Export Data</b> if the folder controls are hidden. Select the folder and use the down arrow to import.</p>
      <p>Import replaces the active profile’s settings, bio, templates and current job. Keep this folder separate from regular backups, which can contain your API key.</p>
    </details>
  </section>
}

function App({ initial, store }) {
  const [state, setState] = useState(initial)
  const [tab, setTab] = useState('home')
  const [view, setView] = useState({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState('')
  const picker = useRef()
  const space = state.spaces[state.current]
  const { jobs, data: { profile } } = space
  const job = jobs[0]?.details
  const docs = titles(profile)
  const active = view.name
  const open = (name, args) => {
    setError('')
    setToast('')
    setView({ name, ...args })
  }
  const close = () => { if (!busy) open(null) }
  const go = page => {
    open(null)
    setTab(page)
    window.scrollTo(0, 0)
  }
  useTelegram(active ? close : tab !== 'home' ? () => go('home') : null)
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(''), 3200)
    return () => clearTimeout(timer)
  }, [toast])

  async function update(change, message, page = tab) {
    if (busy) return
    setBusy(true)
    try {
      const next = structuredClone(state)
      change(next.spaces[next.current], next)
      next.version++
      await store?.save(next)
      setState(next)
      go(page)
      setToast(message)
    } catch (err) {
      setError(err.name === 'Error' ? err.message : 'Could not save changes on this device.')
    } finally {
      setBusy(false)
    }
  }
  function addProfile(newSpace) {
    return update((_, next) => {
      next.current = next.spaces.push(newSpace) - 1
    }, 'Profile ready', 'home')
  }
  async function chooseFile(e) {
    const file = e.target.files[0]
    e.target.value = ''
    if (!file) return
    if (file.size > 2 * 1024 * 1024) return setError('Choose a profile file up to 2 MiB.')
    try {
      open('import', { pending: workspace(await file.text()) })
    } catch (err) {
      setError(err.name === 'Error' ? err.message : 'Unable to read this file.')
    }
  }
  function reviewExport(includeJob) {
    // Both delivery options use the exact snapshot the applicant reviewed.
    try {
      open('export', { includeJob, fileText: transfer(space, { includeJob }) })
    } catch (err) {
      open('export', { includeJob })
      setError(err.name === 'Error' ? err.message : 'Unable to export this file.')
    }
  }
  function download(share) {
    if (!view.fileText) return
    try {
      const file = new File([view.fileText], profileFile, { type: 'application/json' })
      if (share) {
        if (!navigator.canShare?.({ files: [file] })) return setError('File sharing is unavailable. Use Download instead.')
        navigator.share({ files: [file] }).then(close, err => {
          if (err.name !== 'AbortError') setError('Unable to share this file. Try Download.')
        })
        return
      }
      const link = document.createElement('a')
      link.href = URL.createObjectURL(file)
      link.download = profileFile
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 10000)
      close()
    } catch (err) {
      setError(err.name === 'Error' ? err.message : 'Unable to export this file.')
    }
  }
  const editDoc = args => open('doc', args)
  const editJob = index => open('job', { index })
  const addJob = <button className="primary" onClick={() => editJob()}><Icon name="plus" size={18}/>Add job</button>
  const jobRow = index => <JobRow key={index} job={jobs[index]} open={() => editJob(index)}/>
  const tools = <section>
    <div className="heading"><h2>Pay per use</h2><button className="link" onClick={() => open('pricing')}><Icon name="info" size={15}/>Preview pricing</button></div>
    <div className="card">{Object.entries(services).map(([id, service]) =>
      <button key={id} className="row" onClick={() => open('quote', { task: id })}>
        <span className={'tile ' + id}><Icon name={service.icon} size={22}/></span>
        <span className="words"><b>{service.label}</b><small>{id === 'fit' ? 'Per comparison' : 'Per draft'}</small></span>
        <span className="price" aria-label={service.price + ' Stars'}><Icon name="star" size={16}/>{service.price}</span>
        <Icon name="next" size={17}/>
      </button>)}</div>
  </section>

  function home() {
    const interviews = jobs.filter(j => j.stage === 'Interview').length
    return <>
      <section className="hero">
        <Hills/>
        <div>
          <h1>Hi, {profile.username.trim().split(/\s+/)[0]}!</h1>
          <p>{jobs.length ? plural(jobs.length, 'job') + ' tracked · ' + plural(interviews, 'interview') : 'Start with your first job.'}</p>
          {addJob}
        </div>
      </section>
      <div className="columns">
        <div>
          <section>
            <div className="heading"><h2>Current job</h2>{jobs.length > 1 && <button className="link" onClick={() => go('jobs')}>Switch job<Icon name="down" size={16}/></button>}</div>
            {job ? <div className="card">{jobRow(0)}</div> : <p>Add a role to try a job fit check or draft a cover letter.</p>}
          </section>
          {job && tools}
        </div>
        <div>
          <section>
            <div className="heading"><h2>Documents</h2><button className="link" onClick={() => go('docs')}>View all<Icon name="next" size={15}/></button></div>
            <Docs docs={docs.slice(0,2)} edit={editDoc}/>
          </section>
          <button className="card row personal" onClick={() => open('profile')}>
            <span className="tile"><Icon name="user"/></span><span className="words"><b>Profile & preferences</b><small>Bio and application settings</small></span><Icon name="next" size={17}/>
          </button>
        </div>
      </div>
    </>
  }

  function content() {
    if (__FJA_PRACTICE__) {
      const Practice = require('./practice.jsx').default
      return <Practice visible={tab === 'home'}>{localContent()}</Practice>
    }
    return localContent()
  }

  function localContent() {
    switch (tab) {
      case 'home': return home()
      case 'jobs': return <section>
        <div className="heading"><h1>Jobs</h1>{addJob}</div>
        <p>Choose a job to edit its details or make it your current job.</p>
        {jobs.length ? <div className="card">{jobs.map((item, i) => <div className="jobLine" key={i}>
          {jobRow(i)}
          {i === 0 ? <span className="link"><Icon name="check" size={16}/>Current job</span> :
            <button className="link" disabled={busy} onClick={() => update(s => s.jobs.unshift(...s.jobs.splice(i,1)), 'Current job changed', 'home')}>Make current</button>}
        </div>)}</div> : <p>You haven’t added any jobs yet.</p>}
        {error && !active && <p className="alert" role="alert">{error}</p>}
      </section>
      case 'docs': return <section>
        <div className="heading"><h1>Documents</h1><button className="primary" onClick={() => editDoc({})}><Icon name="plus" size={18}/>New</button></div>
        <p>Edit your resumes and cover letters here. PDF generation stays in the extension.</p>
        <Docs docs={docs} edit={editDoc}/>
      </section>
      case 'transfer': return <Transfer space={space} reviewExport={reviewExport} picker={picker} error={!active && error}/>
    }
  }

  function sheet() {
    const { type, index, task, pending } = view
    const wrap = (title, children, submit) =>
      <Sheet key={active} {...{ title, close, error, submit, busy }}>{children}</Sheet>
    const remove = (label, execute) =>
      <button type="button" className="link danger" onClick={() => open('remove', { label, execute })}><Icon name="trash" size={17}/>Delete {label}</button>
    const save = text => <button type="submit" className="primary wide">{text}</button>
    switch (active) {
      case 'profiles': return wrap('Profiles', <>
        <p>Profiles stay in this browser. Anyone with access to it can open them.</p>
        <div className="card">
          {state.spaces.map((s,i) => <button className="row" key={i} type="button"
            onClick={() => i === state.current ? open('profile') : update((_, next) => { next.current = i }, 'Profile changed', 'home')}>
            <span className="avatar">{initials(s.data.profile.username)}</span>
            <span className="words"><b>{s.data.profile.username}</b>
              <small>{s.sample ? 'Sample · ' : ''}{plural(s.jobs.length, 'job')} · {plural(titles(s.data.profile).length, 'document')}</small>
            </span>
            {i === state.current ? <Icon name="pen" size={17}/> : <Icon name="next" size={17}/>}
          </button>)}
        </div>
        <button type="button" className="primary wide" onClick={() => open('new')}><Icon name="plus"/>New profile</button>
        <button type="button" className="secondary wide" onClick={() => go('transfer')}><Icon name="transfer"/>Transfer a profile</button>
      </>)
      case 'new': return wrap('New profile', <>
        <Field title="Your name" name="name" required/>
        <p>No account or API key needed. You can fill in the rest later.</p>
        {save('Create profile')}
      </>, ({ name }) => {
        if (!name.trim()) return setError('Enter your name.')
        try { addProfile(workspace(emptyPortable(name.trim()))) } catch (err) { setError(err.message) }
      })
      case 'profile': return wrap('Profile & preferences', <>
        <Field title="Your name" name="name" value={profile.username} required/>
        <Field title="Bio" name="bio" rows={4} value={profile.bio} placeholder="Describe your experience and goals"/>
        <details open={!!profile.applySettings.aiNotes}>
          <summary>Extension settings</summary>
          <Field title="AI notes" name="aiNotes" rows={3} value={profile.applySettings.aiNotes}/>
          <Field title="Form filling instructions" name="formFillingInstructions" rows={3} value={profile.applySettings.formFillingInstructions}/>
          <Field title="Recruiter message" name="messageToRecruiter" rows={3} value={profile.applySettings.messageToRecruiter}/>
          <p className="hint">These settings travel with your export. The Mini App doesn’t fill forms or contact employers.</p>
        </details>
        {save('Save profile')}
        {remove('profile', () => update((_, next) => {
          next.spaces.splice(next.current, 1)
          if (!next.spaces.length) next.spaces.push(sampleWorkspace())
          next.current = 0
        }, 'Profile deleted', 'home'))}
      </>, ({ name, bio, ...settings }) => {
        if (!name.trim()) return setError('Enter a name.')
        update(s => {
          s.data.profile.username = name.trim()
          s.data.profile.bio = bio
          Object.assign(s.data.profile.applySettings, settings)
        }, 'Profile saved')
      })
      case 'job': {
        const existing = jobs[index]
        const details = existing?.details || {}
        return wrap(existing ? 'Edit job' : 'Add job', <>
          <Field title="Job title" name="jobTitle" value={details.jobTitle || details.job_title} required/>
          <Field title="Company" name="companyName" value={details.companyName || details.company_name} required/>
          <label>Stage<select name="stage" defaultValue={existing?.stage}>{stages.map(s => <option key={s}>{s}</option>)}</select></label>
          <Field title="Job description" name="text" rows={4} value={details.text} placeholder="Paste the posting to compare it with your resume"/>
          <Field title="Job URL (optional)" name="link" type="url" value={details.link} max={8192} placeholder="https://"/>
          {save(existing ? 'Save job' : 'Add as current job')}
          {existing && remove('job', () => update(s => { s.jobs.splice(index, 1) }, 'Job deleted'))}
        </>, ({ stage, ...fields }) => {
          if (!fields.companyName.trim() || !fields.jobTitle.trim()) return setError('Enter a job title and a company.')
          if (fields.link && !/^https?:\/\//i.test(fields.link)) return setError('Use a web address starting with https:// or http://.')
          update(s => {
            const revised = { details: { ...details, ...fields }, stage }
            delete revised.details.job_title
            delete revised.details.company_name
            if (existing) s.jobs[index] = revised
            else s.jobs.unshift(revised)
          }, 'Job saved')
        })
      }
      case 'doc': {
        const doc = profile[type]?.[index]
        return wrap(doc ? 'Edit document' : view.draft ? 'Cover letter preview' : 'New document', <>
          {view.draft && <p className="note">Local template · No charge. Replace the bracketed prompts and review your draft before using it.</p>}
          {doc || view.draft ? <input type="hidden" name="type" value={type}/> :
            <label>Type<select name="type">{Object.entries(categories).map(([id,name]) => <option value={id} key={id}>{name}</option>)}</select></label>}
          <Field title="Title" name="title" value={doc?.title || view.title} required/>
          <Field title={categories[type] || 'Document text'} name="body" rows={11} value={doc?.text.text || view.draft} placeholder="Paste or write your text"/>
          {save('Save document')}
          {doc && remove('document', () => update(s => { s.data.profile[type].splice(index,1) }, 'Document deleted'))}
        </>, ({ type: kind, title, body }) => {
          title = title.trim()
          if (!title) return setError('Give this document a title.')
          if (profile[kind].some((d,i) => i !== index && d.title === title)) return setError('Choose a unique title for this document.')
          if (!doc && profile[kind].length >= 100) return setError('You can keep up to 100 documents of this type.')
          update(s => {
            const revised = { title, text: { ...doc?.text, title, text: body } }
            if (doc) s.data.profile[kind][index] = revised
            else s.data.profile[kind].unshift(revised)
          }, 'Document saved', view.draft ? 'docs' : tab)
        })
      }
      case 'remove': return wrap('Delete ' + view.label + '?', <>
        <p>This removes the {view.label}{view.label === 'profile' && ' and all its jobs and documents'} from this device. You can’t undo this.</p>
        <button type="button" className="primary wide destructive" onClick={view.execute}>Delete {view.label}</button>
        <button type="button" className="secondary wide" onClick={close}>Cancel</button>
      </>)
      case 'pricing': return wrap('Pay per use', <>
        <p>Only an individual hosted AI task would have a price. You’d review the total each time.</p>
        <div className="card">{Object.values(services).map(s => <div key={s.label} className="row">
          <span className="words"><b>{s.label}</b></span>
          <span className="price"><Icon name="star" size={16}/>{s.price} Stars</span>
        </div>)}</div>
        <p>Tracking jobs, editing documents and moving profiles are free. With your own AI in Chrome, any provider fees are separate.</p>
        <p className="note">No subscription or prepaid balance. These are example prices. All previews run locally with billing off.</p>
      </>)
      case 'quote': return wrap(services[task].label,
        <Quote {...{ task, job, profile }}/>, ({ resume }) => {
          const text = profile.resumes[resume]?.text.text || ''
          if (task === 'fit') {
            if (!job.text?.trim()) return setError('Add a job description first. Tap your current job to edit it.')
            if (!(profile.bio + text).trim()) return setError('Add a bio or resume first.')
            open('fit', compare(job.text, profile.bio + ' ' + text))
          } else {
            const base = ('Letter for ' + company(job)).slice(0, 246)
            let title = base, n = 2
            while (profile.coverletters.some(d => d.title === title)) title = base + ' (' + n++ + ')'
            editDoc({ type: 'coverletters', title, draft: letter(job, profile, text) })
          }
        })
      case 'fit': return wrap('Job fit preview', <>
        <p className="note">Local keyword check · No charge</p>
        <p>These words from the posting also appear in your bio or selected resume.</p>
        <div className="terms">{view.found.length ? view.found.map(w => <span key={w}>{w}</span>) : 'No exact matches found.'}</div>
        <h3>Worth reviewing</h3>
        <div className="terms other">{view.review.length ? view.review.map(w => <span key={w}>{w}</span>) : 'No more keywords to review.'}</div>
        <p>Check whether any of these terms describe work you’ve done. Exact word matches can miss related experience.</p>
        <button type="button" className="primary wide" onClick={() => go('docs')}>Review documents</button>
      </>)
      case 'import': return wrap('Review import', <>
        <div className="summary"><strong>{pending.data.profile.username}</strong>
          <p>{plural(titles(pending.data.profile).length, 'document')} · {pending.jobs[0] ? jobTitle(pending.jobs[0].details) : 'No job'}</p>
        </div>
        <p>Save a separate copy on this device. Existing profiles will stay as they are. Saved credentials are excluded.</p>
        <button type="button" className="primary wide" onClick={() => addProfile(pending)}>Add as new profile</button>
      </>)
      case 'export': return wrap('Review export', <>
        <p><b>{profile.username}</b> · {plural(docs.length, 'document')} plus your bio, notes and portable settings.</p>
        {job && <label>Current job
          <select value={view.includeJob ? 'include' : 'omit'} onChange={e => reviewExport(e.target.value === 'include')}>
            <option value="include">Include job and its drafts</option>
            <option value="omit">Leave out job and its drafts</option>
          </select>
        </label>}
        {view.includeJob && job
          ? <p>{jobTitle(job)} at {company(job)}. Includes the posting, link and any resume or letter drafts saved with this job.</p>
          : <p>This file has no job. Importing it in Chrome clears the destination profile’s current job.</p>}
        <p className="note">This file is plain text. Saved keys and bot tokens are excluded. Check for private details in your text before sharing.</p>
        {view.fileText && <>
          <details>
            <summary>Review all file contents</summary>
            <textarea readOnly spellCheck={false} aria-label="Profile file contents" rows={9}
              value={JSON.stringify(JSON.parse(view.fileText), null, 2)}/>
          </details>
          <button type="button" className="primary wide" onClick={() => download(false)}><Icon name="save"/>Download profile</button>
          {navigator.canShare && <button type="button" className="secondary wide" onClick={() => download(true)}>Share file</button>}
        </>}
      </>)
      default: return null
    }
  }

  return <>
    <header><div className="frame bar">
      <button className="brand" onClick={() => go('home')}><Brand/>Free Job Apps</button>
      <nav>{Object.entries(tabs).map(([id, label]) =>
        <button key={id} aria-current={tab === id ? 'page' : undefined} onClick={() => go(id)}><Icon name={id} size={21}/>{label}</button>
      )}</nav>
      <button className="account" aria-label="Switch profiles" onClick={() => open('profiles')}>
        {space.sample && <span>Sample</span>}<span className="avatar">{initials(profile.username)}</span><Icon name="down" size={15}/>
      </button>
    </div></header>
    <main className="frame">
      {!store && <p className="alert">Storage unavailable. Edits last until you close or reload this page.</p>}
      {content()}
      <p className="foot"><Icon name="lock" size={14}/>{store ? 'Saved in this browser' : 'Temporary session'} · No automatic sync</p>
    </main>
    <input hidden type="file" accept=".json,application/json" ref={picker} onChange={chooseFile}/>
    {toast && <aside role="status">{toast}</aside>}
    {sheet()}
  </>
}

async function start() {
  let store, initial
  try {
    store = await openStore()
    initial = await store.load()
  } catch { store = null }
  ReactDOM.render(<App initial={initial || blank()} store={store}/>, document.getElementById('root'))
}
start()
