import React, { useCallback, useEffect, useRef, useState } from 'react';
import { throttle } from 'lodash'
import { route } from '../../../router.js';
import { Popover } from '../App_Popover.js'
import AccountBio from '../account/App_Account_Bio.js'
import { saveProfileUserData } from '../../../profile_storage.js'
import LocalEndpoint from './LocalEndpoint.js'
import ModelChoices, { modelDraft, modelSettings } from './ModelChoices.js'
import {
  OPENAI_KEY_TEST_STATUSES,
  OPENAI_KEY_TEST_TIMEOUT_MS,
  classifyOpenAiKeyTestStatus,
  createOpenAiKeyTestMessage,
  getOpenAiKeyTestStatusMessage,
  hasOpenAiKeyForTest,
} from './openaiKeyTest.js'

let defaultS = {
  ignoreCompanyList: '',
  ignoreTitleList: '',
  messageToRecruiter: `Generate a short message to a recruiter on LinkedIn's chat feature (30 words max, 10-20 is ideal).
Simply tell the recruiter that you have submitted a resume and would like to speak with them.
`,
  formFillingInstructions: `Use the facts in my profile and resume. Leave unknown answers for me to review.
`,
  messageRecruiter: false,
  continuousMode: false,
}

const localDefault = { base: 'http://127.0.0.1:8081/v1', key: '' }

function SettingsTab({ storage, userData, setUserData, getProfileSession }) {

  let settings = (window.userData || userData).applySettings?.[0]?.text || {}; try { if (typeof settings === 'string') settings = JSON.parse(settings) } catch { settings = {} } settings = { ...defaultS, ...(settings && typeof settings === 'object' && !Array.isArray(settings) ? settings : {}) }

  const [draft, setDraft] = useState(() => modelDraft(settings.models))
  const [local, setLocal] = useState(!!settings.localAI)
  const [endpoint, setEndpoint] = useState(settings.localAI || localDefault)
  const [localDraft, setLocalDraft] = useState(() => modelDraft(settings.localAI?.models, true))
  const [saved, setSaved] = useState('')
  const base = globalThis.FreeJobModels.localBase(endpoint.base)
  const models = modelSettings(draft)
  const localModels = modelSettings(localDraft, true)
  const valid = local ? base && localModels : models
  const [ignoreCompanyList, setIgnoreCompanyList] = useState(settings?.ignoreCompanyList)
  const [ignoreTitleList, setIgnoreTitleList] = useState(settings?.ignoreTitleList)
  const [messageToRecruiter, setMessageToRecruiter] = useState(settings?.messageToRecruiter )
  const [formFillingInstructions, setFormFillingInstructions] = useState(settings?.formFillingInstructions )
  const [messageRecruiter, setMessageRecruiter] = useState(!!settings?.messageRecruiter)
  const [continuousMode, setContinuousMode] = useState(!!settings?.continuousMode)
  const [aiNotes, setAiNotes] = useState(settings?.aiNotes || '')
  const [localOpenAiKey, setLocalOpenAiKey] = useState(userData.openaikey?.[0]?.text || '')
  const [openAiKeyTestStatus, setOpenAiKeyTestStatus] = useState('')
  const [openAiKeyTestRunning, setOpenAiKeyTestRunning] = useState(false)
  const latestOpenAiKeyRef = useRef(localOpenAiKey)
  const openAiKeyTestIdRef = useRef(0)
  const currentSession = () => getProfileSession?.() ?? window.profileSession ?? 0

  useEffect(() => {
    setDraft(modelDraft(settings.models))
    setLocal(!!settings.localAI)
    setEndpoint(settings.localAI || localDefault)
    setLocalDraft(modelDraft(settings.localAI?.models, true))
    setIgnoreCompanyList(settings?.ignoreCompanyList)
    setIgnoreTitleList(settings?.ignoreTitleList)
    setMessageToRecruiter(settings?.messageToRecruiter)
    setFormFillingInstructions(settings?.formFillingInstructions)
    setMessageRecruiter(!!settings?.messageRecruiter)
    setContinuousMode(!!settings?.continuousMode)
    setAiNotes(settings?.aiNotes || '')
  }, [userData.applySettings])

  useEffect(() => {
    const storedOpenAiKey = userData.openaikey?.[0]?.text || ''
    latestOpenAiKeyRef.current = storedOpenAiKey
    setLocalOpenAiKey(storedOpenAiKey)
  }, [userData.openaikey])

  const updateOpenAiKey = useCallback(
    throttle(async (value) => {
      const session = currentSession()
      let records = [...(userData.openaikey || [])]
      records[0] = { ...(records[0] || {}), text: value }
      await route({
        openaikey: value,
        profileId: userData.username,
        profileSession: session,
      }, '/userinfo_update_single')
      if (session !== currentSession()) return
      setUserData(current => ({ ...current, openaikey: records }))
    }, 500),
    [userData],
  )

  useEffect(() => () => updateOpenAiKey.cancel(), [updateOpenAiKey])

  const handleOpenAiKeyChange = (event) => {
    const { value } = event.target
    latestOpenAiKeyRef.current = value
    setLocalOpenAiKey(value)
    if (!openAiKeyTestRunning) setOpenAiKeyTestStatus('')
    updateOpenAiKey(value)
  }

  const testOpenAiKeyViaServiceWorker = async (candidateKey) => {
    const chromeApi = globalThis.chrome
    if (!chromeApi?.runtime?.sendMessage) return { errorType: 'network' }
    return chromeApi.runtime.sendMessage(createOpenAiKeyTestMessage(candidateKey, OPENAI_KEY_TEST_TIMEOUT_MS))
  }

  const handleTestOpenAiKey = async () => {
    const candidateKey = latestOpenAiKeyRef.current
    if (!hasOpenAiKeyForTest(candidateKey)) {
      setOpenAiKeyTestStatus(OPENAI_KEY_TEST_STATUSES.EMPTY)
      return
    }

    const testId = openAiKeyTestIdRef.current + 1
    openAiKeyTestIdRef.current = testId
    setOpenAiKeyTestRunning(true)
    setOpenAiKeyTestStatus(OPENAI_KEY_TEST_STATUSES.TESTING)

    let response
    try {
      response = await testOpenAiKeyViaServiceWorker(candidateKey)
    } catch {
      response = { errorType: 'network' }
    }

    if (openAiKeyTestIdRef.current !== testId) return
    setOpenAiKeyTestStatus(classifyOpenAiKeyTestStatus({
      attemptedKey: candidateKey,
      currentKey: latestOpenAiKeyRef.current,
      response,
    }))
    setOpenAiKeyTestRunning(false)
  }

  const [formInstructionsPopoverOpen, setFormInstructionsPopoverOpen] = useState(false)
  const [skipCompanyPopoverOpen, setSkipCompanyPopoverOpen] = useState(false)
  const [skipTitlePopoverOpen, setSkipTitlePopoverOpen] = useState(false)
  const [messageRecruiterPopoverOpen, setMessageRecruiterPopoverOpen] = useState(false);
  const [openAiKeyPopoverOpen, setOpenAiKeyPopoverOpen] = useState(false)

  const handleSave = async () => {
    if (!valid) return
    const session = currentSession()
    if (local) {
      const allowed = await globalThis.FreeJobModels.serverAccess(base, true)
      if (session !== currentSession()) return
      if (!allowed) return setSaved('Allow access to this server in Chrome to save settings.')
    }
    const applySettings = {
      ...settings,
      models,
      localAI: local ? { base, key: endpoint.key.trim(), models: localModels, autoNotes: endpoint.autoNotes === true } : null,
      ignoreCompanyList,
      ignoreTitleList,
      messageRecruiter,
      messageToRecruiter,
      formFillingInstructions,
      continuousMode,
      aiNotes,
    }
    const result = await route({
      __quiet: true,
      applysettings: applySettings,
      profileId: userData.username,
      profileSession: session,
    }, "/userinfo_update_single");
    if (session !== currentSession()) return
    if (!result) return setSaved('Could not save settings.')
    const resp = await route({ __quiet: true }, '/userinfo_view/applysettings')
    if (session !== currentSession() || resp?.type === 'staleProfile') return
    const updatedFormData = { ...userData, applySettings: Array.isArray(resp) ? resp : [{ text: applySettings }] };  // id, label, text
    const synced = await saveProfileUserData(storage, userData.profileId, updatedFormData).catch(() => null)
    if (session !== currentSession()) return
    if (!synced) return setSaved('Reopen the panel to sync settings with the background worker.')
    window.userData = updatedFormData
    setUserData(updatedFormData);
    setSaved('Settings saved.')
  }

  const viewOpenAiKey = (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '1em' }}>
        <div>
          <b>OpenAI API Key</b>:
        </div>
        <button className={'linkbtn'} onClick={() => setOpenAiKeyPopoverOpen(true)}>
          Set/Edit
        </button>
      </div>

      {openAiKeyPopoverOpen && (
        <Popover id="openAiKeyPopover" title="OpenAI API Key" onClose={() => setOpenAiKeyPopoverOpen(false)}>
          <p>
            Saved locally in this browser.
          </p>
          <p>
            <b>
              <a href="https://platform.openai.com/account/api-keys" target="_blank" rel="noreferrer">
                OpenAI API keys
              </a>
            </b>
          </p>
          <input
            type="password"
            id="openaikey"
            name="openaikey"
            placeholder="sk-..."
            value={localOpenAiKey}
            onChange={handleOpenAiKeyChange}
          />
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '.75em', marginTop: '.5em' }}>
            <div
              id="openAiKeyTestStatus"
              role="status"
              aria-live="polite"
              style={{
                color: openAiKeyTestStatus === OPENAI_KEY_TEST_STATUSES.SUCCESS ? '#137333' : '#5f6368',
                fontSize: '.85em',
                minHeight: '1.25em',
              }}
            >
              {getOpenAiKeyTestStatusMessage(openAiKeyTestStatus)}
            </div>
            <button
              className={'linkbtn'}
              type="button"
              onClick={handleTestOpenAiKey}
              disabled={openAiKeyTestRunning}
              aria-busy={openAiKeyTestRunning}
              aria-describedby="openAiKeyTestStatus"
              style={{
                cursor: openAiKeyTestRunning ? 'wait' : 'pointer',
                opacity: openAiKeyTestRunning ? 0.65 : 1,
              }}
            >
              {openAiKeyTestRunning ? 'Testing' : 'Test'}
            </button>
          </div>
        </Popover>
      )}
    </>
  )

  const viewFormInstructions = (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
        <div style={{ marginBottom: '1em' }}>
          <b>Form Filling Instructions</b>:
        </div>
        <button className={'linkbtn'} onClick={() => setFormInstructionsPopoverOpen(true)}>
          Edit
        </button>
      </div>

      {formInstructionsPopoverOpen && (
        <Popover id="formInstructionsPopover" title="Edit Form Filling Instructions" onClose={() => setFormInstructionsPopoverOpen(false)}>
          <textarea
            value={formFillingInstructions}
            onChange={(e) => setFormFillingInstructions(e.target.value)}
            style={{ width: '100%', height: '100px' }}
          />
        </Popover>
      )}
    </>
  );

  const viewSkipCompany = (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
        <div>
          <b>Skip Companies</b>:
        </div>
        <button className={'linkbtn'} onClick={() => setSkipCompanyPopoverOpen(true)}>
          Edit
        </button>
      </div>

      {skipCompanyPopoverOpen && (
        <Popover id="skipCompanyPopover" title="Ignored Companies" onClose={() => setSkipCompanyPopoverOpen(false)}>
          Please enter a list of companies to ignore separated by commas.
          <textarea
            value={ignoreCompanyList}
            onChange={(e) => setIgnoreCompanyList(e.target.value)}
            style={{ width: '100%', height: '100px' }}
          />
        </Popover>
      )}
    </>
  );

  const viewSkipTitle = (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
        <div>
          <b>Skip Job Titles</b>:
        </div>
        <button className={'linkbtn'} onClick={() => setSkipTitlePopoverOpen(true)}>
          Edit
        </button>
      </div>

      {skipTitlePopoverOpen && (
        <Popover id="skipTitlePopover" title="Ignore Job Titles" onClose={() => setSkipTitlePopoverOpen(false)}>
          List of job titles to ignore separated by commas.
          <textarea
            value={ignoreTitleList}
            onChange={(e) => setIgnoreTitleList(e.target.value)}
            style={{ width: '100%', height: '100px' }}
          />
        </Popover>
      )}
    </>
  );

  const viewMessageRecruiter = (
    <>
      <div style={{
        display: 'flex',
        justifyContent: 'space-between',
        cursor: messageRecruiter ? '' : 'not-allowed',
      }}>
        <div style={{ textDecoration: messageRecruiter ? '' : 'line-through', color: messageRecruiter ? '' : 'red' }}>
          <b>Message to Recruiter:</b>
        </div>
        <button className={'linkbtn'}
                disabled={!messageRecruiter}
                onClick={() => messageRecruiter && setMessageRecruiterPopoverOpen(true)}
                style={{
                  cursor: messageRecruiter ? 'pointer' : 'not-allowed',
                  textDecoration: messageRecruiter ? '' : 'line-through',
                  color: messageRecruiter ? '' : 'red'
                }}
        >
          Edit
        </button>
      </div>

      {messageRecruiterPopoverOpen && (
        <Popover id="messageRecruiterPopover" title="Message to Recruiter" onClose={() => setMessageRecruiterPopoverOpen(false)}>
          Give the AI instructions on what to say to a recruiter on LinkedIn.
          <textarea
            value={messageToRecruiter}
            onChange={(e) => setMessageToRecruiter(e.target.value)}
            style={{ width: '100%', height: '100px' }}
          />
        </Popover>
      )}
    </>
  );

  return (
    <div id='settings' onChange={() => setSaved('')} style={{ padding: '1em' }}>
      <div style={{ marginBottom: '1em' }}>
      <label style={{ display: 'block', marginBottom: 12 }}><b>AI provider</b>
        <select style={{ display: 'block', width: '100%', padding: 6, marginTop: 4, fontSize: 14 }}
          value={local ? 'local' : 'openai'} onChange={e => setLocal(e.target.value === 'local')}>
          <option value="openai">OpenAI</option>
          <option value="local">Custom server (local or HTTPS)</option>
        </select>
      </label>
      {local ? <LocalEndpoint base={endpoint.base} apiKey={endpoint.key} onChange={setEndpoint}
        draft={localDraft} setDraft={setLocalDraft} choices={localModels} /> : viewOpenAiKey}
      <ModelChoices key={local} local={local} draft={local ? localDraft : draft} choices={local ? localModels : models}
        onChange={local ? setLocalDraft : setDraft} />
      {viewFormInstructions}
      <AccountBio userData={userData} setUserData={setUserData} getProfileSession={getProfileSession} />
      <label htmlFor="aiNotes" style={{ display: 'block', marginBottom: '.5em' }}><b>AI Internal Notes</b>:</label>
      {local && <label style={{ display: 'block', marginBottom: 8 }}>
        <input type="checkbox" checked={endpoint.autoNotes === true}
          onChange={e => setEndpoint({ ...endpoint, autoNotes: e.target.checked })} />
        {' '}Update AI notes automatically
        <small style={{ display: 'block' }}>Extra requests send your bio, selected résumé and job or unanswered field details to this server. Leave off to save requests.</small>
      </label>}
      <textarea id="aiNotes" value={aiNotes} onChange={(e) => setAiNotes(e.target.value)} style={{ width: '100%', height: '100px', marginBottom: '1em' }} />
      </div>
      <details open>
        <summary style={{ marginBottom: '.5em', cursor: 'pointer' }}><b>LinkedIn</b></summary>
        <div  style={{ border: '1px solid #e1e4e8', padding: '.5em .25em .5em .25em', borderRadius: '.25em', marginBottom: '1em' }}>
        <div style={{ marginBottom: '1em',  }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <div><b>Continuous Mode</b>:</div>
              <div>
                <label style={{ cursor: 'pointer' }}>
                {continuousMode ? "On" : "Off"}
                <input
                type="checkbox"
                checked={continuousMode}
                onChange={(e) => setContinuousMode(e.target.checked)}
                style={{ marginTop: '5px' }}
                />
                </label>
              </div>
            </div>
          </div>
          <div style={{ marginBottom: '1em' }}>
            {viewSkipCompany}
          </div>
          <div style={{ marginBottom: '1em' }}>
            {viewSkipTitle}
          </div>
          <div style={{ marginBottom: '1em' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <div>
                <b>Message Recruiter:</b>
              </div>
              <div>
                <label style={{ cursor: 'pointer' }}> {messageRecruiter ? "Yes" : "No"}
              <input
                type="checkbox"
                checked={messageRecruiter}
                onChange={(e) => setMessageRecruiter(e.target.checked)}
                style={{ marginTop: '5px' }}
              />
            </label>
              </div>
            </div>

          </div>
          <div style={{ marginBottom: '0px' }}>
            {viewMessageRecruiter}
          </div>
        </div>
      </details>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', position: 'sticky', bottom: 0, background: 'white', padding: '6px 0' }}>
        <span role="status" style={{ fontSize: 14 }}>{saved}</span>
        <button
          disabled={!valid}
          onClick={handleSave}
          style={{
            padding: '.5em 1em',
            backgroundColor: '#007bff',
            color: 'white',
            border: 'none',
            borderRadius: '.25em',
            cursor: valid ? 'pointer' : 'not-allowed',
            opacity: valid ? 1 : .55,
          }}
        >
          Save
        </button>
      </div>
      <hr />
    </div>
  )
}

export default SettingsTab
