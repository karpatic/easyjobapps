import React, { useRef, useState, useEffect } from 'react';
import ApplicationAssistant from './ApplicationAssistant.js';
import { route } from '../../../router.js';
import { readGreenhouseJob } from '../../../greenhouse.js';
import { mergeUploadedResume } from '../generated-document-state.js';
import { ACTIVE_PROFILE_KEY } from '../../../profile_storage.js';
import { JOB_FILE_BYTES, parseJobFile } from '../../../../shared/job_transfer.js';
import { saveImportedJob } from '../../../../shared/queryDb.js';
import { MISSING_COMPANY_ERROR_MESSAGE, isMissingCompanyError } from '../../../../shared/job_metadata.js';

const Popover = ({ id, title, onClose, children }) => (
  <div style={{
    position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh',
    backgroundColor: 'rgba(0, 0, 0, 0.7)', zIndex: 9999, display: 'flex',
    justifyContent: 'center', alignItems: 'center'
  }} onClick={onClose}>
    <div id={id} style={{
      position: 'relative', backgroundColor: 'white', border: '1px solid #ccc',
      padding: '20px', zIndex: 1000, maxWidth: '90%', maxHeight: '76%', overflowY: 'auto'
    }} onClick={(e) => e.stopPropagation()}>
      <h2>
        {title}
        <button type="button" style={{ float: 'right', background: 'gray', color: 'white' }} onClick={onClose}>X</button>
      </h2>
      {children}
    </div>
  </div>
);

// These public details live only in the review window. Save only the separate job object.
function ApplicationPreview({ details }) {
  if (!details) return null
  const { questions, notices, incomplete } = details
  const required = questions.filter(q => q.required).length
  return (
    <>
      {questions.length > 0 ? (
        <details className="jobQuestions">
          <summary>Application questions ({questions.length}) · {required} marked required</summary>
          <ol>
            {questions.map(({ label, required, kind }, index) => (
              <li key={index}>
                <span>{kind}{required && <strong> · Required</strong>}</span>
                {label}
              </li>
            ))}
          </ol>
          <p>{incomplete ? 'Some questions could not be displayed. ' : ''}Check the form for conditional questions and consent.</p>
        </details>
      ) : <p>Check the employer’s form for application questions.</p>}
      {notices.length > 0 && (
        <ul className="jobNotices">{notices.map(note => <li key={note}>{note}</li>)}</ul>
      )}
    </>
  )
}

const ManualPostPopover = React.memo(({
  companies,
  postText,
  setpostText,
  companyName,
  loadPostMessage,
  onClose,
  handleSearchCompany,
  handleLoadPostById,
  handleManualUploadPost,
  profileId,
  currentSession,
  isCurrentSession,
  onImported,
  initialPreview,
}) => {
  const [preview, setPreview] = useState(initialPreview || null)
  const [fileError, setFileError] = useState('')
  const [saving, setSaving] = useState(false)

  const pending = useRef(null)
  useEffect(() => () => pending.current?.abort(), [])

  const readListing = async event => {
    event.preventDefault()
    if (pending.current) return
    const link = event.currentTarget.elements.listing.value.trim()
    const session = currentSession()
    const controller = new AbortController()
    pending.current = controller
    setFileError('')
    setPreview({ session, loading: 'Reading public listing…' })
    try {
      const listing = await readGreenhouseJob(link, controller.signal)
      if (controller.signal.aborted) return
      if (!isCurrentSession(session)) throw new Error('The active profile changed. Review the link again.')
      setPreview({ session, ...listing })
    } catch (error) {
      if (controller.signal.aborted) return
      setPreview(null)
      setFileError(error.message)
    } finally {
      pending.current = null
    }
  }

  const readJobFile = async (event) => {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file) return
    const session = currentSession()
    setFileError('')
    if (file.size > JOB_FILE_BYTES) return setFileError('Choose a job file no larger than 256 KiB.')
    setPreview({ session })
    let raw
    try {
      raw = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
    } catch {
      setPreview(null)
      return setFileError('Choose a readable UTF-8 job file.')
    }
    try {
      if (!isCurrentSession(session)) throw new Error('The active profile changed. Choose the file again.')
      setPreview({ session, job: parseJobFile(raw) })
    } catch (error) {
      setPreview(null)
      setFileError(error.message)
    }
  }

  const useJob = async () => {
    if (saving || !preview?.job) return
    const current = () => isCurrentSession(preview.session)
    const active = async () => {
      const storage = globalThis.chrome?.storage?.local
      return (!storage || (await storage.get(ACTIVE_PROFILE_KEY))[ACTIVE_PROFILE_KEY] === profileId) && current()
    }
    setSaving(true)
    setFileError('')
    let post
    try {
      if (!await active()) throw new Error()
      post = await saveImportedJob(preview.job, profileId, current)
      if (!await active()) throw new Error()
    } catch {
      setPreview(null)
      setSaving(false)
      return setFileError(post ? 'Job saved to the previous profile. Reopen the panel to continue.'
        : 'Unable to save this job. Check your active profile and browser storage.')
    }
    onImported(post)
  }

  if (preview) {
    const { job } = preview
    return (
      <Popover id="loadpostcontainer" title="Review job" onClose={saving ? undefined : onClose}>
        {job ? (
          <div className="applicationReview jobFileReview">
            <p className="jobFileReview__employer">{job.companyName}</p>
            <h3>{job.jobTitle}</h3>
            {preview.details?.location && <p className="jobFileReview__location">{preview.details.location}</p>}
            <p className="jobFileReview__url">{job.link}</p>
            <details><summary>Job description</summary><p>{job.text}</p></details>
            <ApplicationPreview details={preview.details} />
            <p>This replaces the current job across profiles and clears its active drafts. Saved jobs stay in place.</p>
            <p>Only this profile gets the new saved job. Nothing is submitted.</p>
            {fileError && <p role="alert">{fileError}</p>}
            <button type="button" className="applicationAdvice__primary" disabled={saving} onClick={useJob}>Use job</button>
            <button type="button" disabled={saving} onClick={onClose}>Cancel</button>
          </div>
        ) : (
          <div className="applicationReview">
            <p role="status">{preview.loading || 'Reading job file…'}</p>
            <button type="button" onClick={onClose}>Cancel</button>
          </div>
        )}
      </Popover>
    )
  }

  const handleManualLoadTextChange = (e) => {
    const newPostText = e.target.value;
    setpostText(newPostText);
    localStorage.setItem('postText', newPostText);
  };

  return (
    <Popover id="loadpostcontainer" title="Load job" onClose={onClose}>
      <form className="applicationReview jobLinkPicker" onSubmit={readListing}>
        <label htmlFor="job-link">Public Greenhouse link</label>
        <input name="listing" id="job-link" type="url" required maxLength={8192} autoComplete="off"
          placeholder="https://job-boards.greenhouse.io/…" />
        <p>Greenhouse and Storyblok job links work here. Only the board and job number go to Greenhouse.</p>
        <button type="submit" className="applicationAdvice__primary">Preview job</button>
      </form>
      {fileError && <p role="alert">{fileError}</p>}
      <div className="applicationReview jobFilePicker">
        <label htmlFor="job-file">Job file (.json)</label>
        <input id="job-file" type="file" accept=".json,application/json" onChange={readJobFile} />
      </div>
      <p>Or search saved jobs by company or paste a description below.</p>
      <label style={{ display: 'block', marginBottom: '.5rem' }}>Company Name:</label>
      <div style={{ marginBottom: '1rem' }}>
        <input
          placeholder="Search or enter company name"
          id="companyname"
          value={companyName}
          onChange={handleSearchCompany}
        />
      </div>
      {loadPostMessage && (
        <div role="alert" style={{ marginBottom: '1rem', color: '#8a3b00' }}>
          {loadPostMessage}
        </div>
      )}
      {companies?.length > 0 &&
        companies.map((company, i) => (
          <div key={i} style={{ marginBottom: '1rem' }}>
            <details>
              <summary>{company.companyName}</summary>
              {company.posts?.map((post, j) => (
                <div key={j}>
                  <button type="button" onClick={() => handleLoadPostById(post?.id)}>Load</button> - {post.jobTitle}
                </div>
              ))}
            </details>
          </div>
        ))}
      <label style={{ display: 'block', marginBottom: '.5rem' }}>Job Post Text:</label>
      <textarea
        id="postText"
        style={{ height: '100px' }}
        placeholder="Enter the post"
        value={postText}
        onChange={handleManualLoadTextChange}
      />
      <button className="styldbtn" onClick={handleManualUploadPost}>
        Upload
      </button>
    </Popover>
  );
});


const EditPostPopover = React.memo(({ initialJobDescription, onClose, onUpdate }) => {
  const [editedJobDescription, setEditedJobDescription] = useState(initialJobDescription);

  const handleJobDescriptionChange = (e) => {
    setEditedJobDescription(e.target.value);
  };

  const handleEditUpdatePost = async () => {
    try {
      await onUpdate(editedJobDescription);
      onClose();
    } catch (error) {
      console.error("Error updating post:", error);
    }
  };

  return (
    <Popover id="editpostcontainer" title="Edit Post" onClose={onClose}>
      <div style={{ margin: '15px', background: '#eee' }}>
        <small>
          <b> Make changes to the job post. </b>
        </small>
      </div>
      <label style={{ display: 'block', marginBottom: '.5rem' }}>
        Job Post:
      </label>
      <textarea
        id="postupdate"
        style={{ height: '100px' }}
        placeholder="Update the post"
        value={editedJobDescription}
        onChange={handleJobDescriptionChange}
      />
      <button id="updatepost" onClick={handleEditUpdatePost}>Update</button>
    </Popover>
  );
});

// Sets postData state and localStorage (postdata, postText)

function UploadPostComponent({
    showToast, userData, postData, setPostData, handleClearPost, getProfileSession
  }) {
  const [jobTitle, setJobTitle] = useState(postData?.jobTitle || '');
  const [companyName, setCompanyName] = useState(postData?.companyName || '');
  const [manualCompanyName, setManualCompanyName] = useState('');
  const [loadPostMessage, setLoadPostMessage] = useState('');
  const [jobDescription, setJobDescription] = useState(postData?.text || '');                 // View/Edit
  const [postText, setpostText] = useState(localStorage.postText || ''); // MANUAL UPLOAD, VIEW/EDIT
  const [companies, setCompanies] = useState([]);
  const [activePopover, setActivePopover] = useState(null);
  const pendingLoadSessionRef = useRef(null)
  const pendingApplySessionRef = useRef(null)
  const running = useRef(false)
  const [busy, setBusy] = useState('')
  const [outcome, setOutcome] = useState(null)
  const profileId = userData?.profileId || window.activeProfileId || userData?.username || 'local'

  const currentSession = () => getProfileSession?.() ?? window.profileSession ?? 0
  const isCurrentSession = (session) => (!window.activeProfileId || window.activeProfileId === profileId) &&
    (session === null || session === undefined || session === currentSession())

  useEffect(() => {
    window.handleApplyResult = showResult
    window.handleAutoApplyResponse = handleAutoApplyResponse;
    window.handleAutoLoadJobResponse = handleAutoLoadJobResponse;
    return () => {
      if (window.handleApplyResult === showResult) delete window.handleApplyResult
      if (window.handleAutoApplyResponse === handleAutoApplyResponse) delete window.handleAutoApplyResponse
      if (window.handleAutoLoadJobResponse === handleAutoLoadJobResponse) delete window.handleAutoLoadJobResponse
    }
  }, [userData, postData]);

  useEffect(() => {
    if (postData) {
      setJobTitle(postData?.jobTitle || '');
      setCompanyName(postData?.companyName || '');
      setJobDescription(postData?.text || '');
    } else {
      console.log('UPLOAD POST: NO DATA FOUND');
    }
  }, [postData]);

  const stale = (payload, session) => !isCurrentSession(session) ||
    (payload?.profileId && payload.profileId !== profileId) || !isCurrentSession(payload?.profileSession)

  const manualFallback = (message) => {
    setLoadPostMessage(message || 'Unable to read this job. Enter the company and paste the posting below.')
    setActivePopover('load')
  }

  async function runOnPage(action) {
    const session = currentSession()
    if (running.current || !isCurrentSession(session)) return
    running.current = true
    setBusy(action)
    setOutcome(null)
    const apply = action === 'apply'
    if (apply) pendingApplySessionRef.current = session
    else {
      pendingLoadSessionRef.current = session
      handleClearPostLocal()
    }
    let response
    try {
      const hasKey = globalThis.FreeJobModels.connection(userData).ready
      response = await window.passToContent(action, {
        profileId, profileSession: session,
        ...(apply && { postData, hasKey, userData: globalThis.FreeJobModels.pageProfile(userData) }),
      })
      if (!apply && response?.text && !stale(response, session)) await handleAutoLoadJobResponse(response)
    } catch {
      // The page may have closed or no content script is available.
    } finally {
      running.current = false
      setBusy('')
    }
    if (stale(response, session) || response?.type === 'staleProfile') return
    if (!apply) {
      if (!response || response.error) manualFallback(response?.error === 'missing' ? response.message : '')
      return
    }
    showResult(response, session)
  }

  function showResult(response, sourceSession = response?.profileSession) {
    const session = sourceSession ?? currentSession()
    if (stale(response, session)) return
    const message = response?.message || (response?.success
      ? 'Check the application page.'
      : 'Could not confirm the result. Check the original page before trying again.')
    const review = response?.review || ((!response || response.error) ? { fields: [] } : null)
    setOutcome({ message, session, review, sourceSession })
  }

  // requests from content or background script.
  async function handleAutoApplyResponse (fromContent) {
    if (stale(fromContent, pendingApplySessionRef.current)) return { type: 'staleProfile' }
    if (mergeUploadedResume(postData, fromContent) === postData) return
    setPostData(previous => mergeUploadedResume(previous, fromContent))
    setActivePopover(null)
    showToast()
  };

  const setManualPostText = (value) => {
    const nextPostText = typeof value === 'string' ? value : value ? JSON.stringify(value, null, 2) : '';
    setpostText(nextPostText);
    localStorage.setItem('postText', nextPostText);
    return nextPostText;
  };

  const showMissingCompanyMessage = (response, fallbackText = '') => {
    const nextPostText = response?.postText || fallbackText;
    if (nextPostText) setManualPostText(nextPostText);
    setLoadPostMessage(response?.error || MISSING_COMPANY_ERROR_MESSAGE);
    setActivePopover('load');
    return response;
  };

  // Used when the side panel receives a scraped job post from the content script.
  const handleAutoLoadJobResponse = async (body) => {
    const session = pendingLoadSessionRef.current ?? currentSession()
    if (stale(body, session)) return { type: 'staleProfile' }
    const newPostData = await route(body, "/extension_post_create", false, false, { quiet: true }).catch(() => null)
    if (!isCurrentSession(session) || newPostData?.type === 'staleProfile') {
      return { type: 'staleProfile' };
    }
    if (isMissingCompanyError(newPostData)) {
      return showMissingCompanyMessage(newPostData, body?.text)
    }
    if (newPostData && !newPostData.error) {
      handleClearPostLocal();
      setPostData(newPostData);
      window.catalogApplicantInfoForActiveProfile?.({ source: 'loadJob', profileId, profileSession: session, context: { postData: newPostData } })
      showToast();
      return newPostData;
    }
    manualFallback()
    return newPostData
  }

  const handleClearPostLocal = () => {
    setOutcome(null)
    setJobTitle('');
    setCompanyName('');
    setManualCompanyName('');
    setLoadPostMessage('');
    setJobDescription('');
    setPostData(false);
    setActivePopover(null);
    handleClearPost();
  };

  const handleManualUploadPost = async () => {
    const session = currentSession()
    setLoadPostMessage('');
    const newPostData = await route({ postText, companyName: manualCompanyName }, "/post_create");
    if (!isCurrentSession(session) || newPostData?.type === 'staleProfile') return
    if (newPostData && !newPostData.error) {
      setPostData(newPostData);
      window.catalogApplicantInfoForActiveProfile?.({ source: 'loadJob:manual', profileId, profileSession: session, context: { postData: newPostData } })
      setActivePopover(null);
      showToast();
    }
    else if (isMissingCompanyError(newPostData)) {
      showMissingCompanyMessage(newPostData, postText);
    }
    else{
      setLoadPostMessage(newPostData?.error || 'Unable to load job. Check the job description and try again.');
    }
  }

  const handleUpdatePost = async (updatedJobDescription) => {
    const session = currentSession()
    const updatedPostData = await route( { postId: postData.id, postText: updatedJobDescription }, "/post_update" );
    if (!isCurrentSession(session) || updatedPostData?.type === 'staleProfile') return
    setOutcome(null)
    setPostData(updatedPostData);
    showToast();
  };

  const handleSearchCompany = async (e) => {
    const session = currentSession()
    const nextCompanyName = e.target.value;
    setManualCompanyName(nextCompanyName);
    if (nextCompanyName.trim()) setLoadPostMessage('');
    if (!nextCompanyName) {
      setCompanies([]);
      return;
    }
    if (nextCompanyName.length < 3) return;
    const resp = await route({ companyName: nextCompanyName }, "/search_company");
    if (!isCurrentSession(session) || resp?.type === 'staleProfile') return
    if (!resp) return;
    if(resp.error) return alert(resp.error);
    const companies = resp;
    console.log('handleSearchCompany:', {companyName: nextCompanyName, companies});
    setCompanies(companies);
  }

  const handleLoadPostById = async (postId) => {
    const session = currentSession()
    const post = await route({ postId }, "/post_view/"+postId);
    if (!isCurrentSession(session) || post?.type === 'staleProfile') return
    if (post) {
      setPostData(post);
      window.catalogApplicantInfoForActiveProfile?.({ source: 'loadJob:saved', profileId, profileSession: session, context: { postData: post } })
      setLoadPostMessage('');
      setActivePopover(null);
    }
    else{
      alert('Unable to load job. Please check your account settings.')
      setActivePopover(null);
    }
  }


  return (
    <div id="tabpostcontainer">
      <div style={{background:'#eee', color:'#333', padding:'10px 8px 30px 8px'}}>
        <h2>Auto</h2>

        <div id="loadAndApplyContainer">
          <div>
            <button id="autoload" disabled={!!busy} onClick={() => runOnPage('getPost')}>Load Job</button>
            <br/>
            <button className="linkbtn" type="button" disabled={!!busy} onClick={() => { setOutcome(null); setLoadPostMessage(''); setActivePopover('load') }}>
              <small>Manually Load</small>
            </button>
          </div>
          <div>
            <button id="freejobapps" disabled={!!busy} onClick={() => runOnPage('apply')}>Apply</button>
          </div>
        </div>
        {busy && <p role="status">{busy === 'apply' ? 'Checking application fields…' : 'Reading the job…'}</p>}
        {outcome && isCurrentSession(outcome.session) && (
          <div className="applicationReview">
            <p role="status">{outcome.message}</p>
            {outcome.review && <ApplicationAssistant key={outcome.review.id} review={outcome.review} profileId={profileId}
              onPreview={listing => setActivePopover({ kind: 'listing', preview: { ...listing, session: outcome.session } })}
              session={outcome.session} sourceSession={outcome.sourceSession} userData={userData} postData={postData} isCurrent={isCurrentSession} />}
            <button type="button" onClick={() => setOutcome(null)}>Dismiss</button>
          </div>
        )}
      </div>

      {!companyName ? (
        <div id="uploadmessagetouser">
          <h2 style={{paddingLeft:'8px'}}>Fill forms and upload resumes fine-tuned by AI.</h2>
        </div>
      ) : (
        <div id="jobpostcontainer" style={{ paddingLeft: '8px' }}>
          <p>
            <b>Company</b>: <span className="companyname">{companyName}</span>
            <br />
            <b>Job Title:</b> <span id="jobtitle">{jobTitle}</span>
            <br />
            <b>Description:</b> <button type="button" onClick={() => setActivePopover('edit')}>View/Edit</button>
            <br />
            <button id="clearpost" disabled={!!busy} onClick={handleClearPostLocal}>Clear</button>
          </p>
        </div>
      )}

      {(activePopover === 'load' || activePopover?.kind === 'listing') && (
          <ManualPostPopover
            key={profileId} initialPreview={activePopover?.preview}
            companies={companies}
            postText={postText}
            setpostText={setpostText}
            companyName={manualCompanyName}
            loadPostMessage={loadPostMessage}
            onClose={() => setActivePopover(null)}
            handleSearchCompany={handleSearchCompany}
            handleLoadPostById={handleLoadPostById}
            handleManualUploadPost={handleManualUploadPost}
            profileId={profileId}
            currentSession={currentSession}
            isCurrentSession={isCurrentSession}
            onImported={(post) => {
              if (activePopover?.kind !== 'listing') setOutcome(null)
              setManualCompanyName('')
              setCompanies([])
              setLoadPostMessage('')
              setpostText(post.text)
              setPostData(post)
              setActivePopover(null)
              showToast('Job saved.')
            }}
          />
      )}

      {activePopover === 'edit' && (
        <EditPostPopover
          initialJobDescription={jobDescription}
          onClose={() => setActivePopover(null)}
          onUpdate={handleUpdatePost}
        />
      )}
    </div>
  );
}

export default UploadPostComponent;
