import React, { useState, useEffect } from 'react'
import UploadPostComponent from './apply/App_Apply_Upload_Post.js' // Sets postData state and LS (postdata, postText)
import { route } from '../../router.js'
import UpdateDocumentPopover from './apply/App_Apply_Edit.js'
import ChatTab from './apply/App_Apply_Tab_Chat.js'
import SettingsTab from './apply/App_Apply_Tab_Settings.js'
import LocalFolderSync from './apply/App_Apply_Local_Folder_Sync.js'
import { static_resource_endpoint } from '../../../shared/endpoints.js'
import { compileLocalPdf } from '../../local_pdf.js'
import ApplyEditor from './apply/App_Apply_Create.js'

let end = (msg = 'groupend') => {
  console.log(msg)
  console.groupEnd()
}

// ls[ resume PdfBase64, _editLatex, updatePopover, postText

const APPLY_TABS = ['resume', 'coverletter', 'chat', 'settings']

function normalizeApplyTab(tab) {
  if (tab === 'apply') return 'resume'
  return APPLY_TABS.includes(tab) ? tab : 'resume'
}

function Apply({ showToast, postData, setPostData, userData, setUserData, activeProfile, storage, getProfileSession }) {
  const [activeTab, setActiveTab] = useState(() => normalizeApplyTab(window.getLS?.('activeTab') || 'resume'))
  const [activePopover, setActivePopover] = useState(null)
  const [resumePdfUrl, setResumePdfUrl] = useState(null)
  const [coverletterPdfUrl, setCoverletterPdfUrl] = useState(null)

  const handleTabClick = (tab) => {
    setActiveTab((currentTab) => {
      const nextTab = tab === 'apply' ? normalizeApplyTab(currentTab) : normalizeApplyTab(tab)
      localStorage.setItem('activeTab', nextTab)
      return nextTab
    })
  }

  // Create the state:pdfUrl's using ls:PdfContent.
  const processPdfContent = (contentKey, callback) => {
    const savedContent = postData[contentKey]
    // console.log('processPdfContent', contentKey, { savedContent, postData })
    if (!savedContent) {
      return callback((previous) => {
        if (previous) URL.revokeObjectURL(previous)
        return null
      })
    }
    const byteCharacters = atob(savedContent.split(',')[1])
    const byteNumbers = new Array(byteCharacters.length)
    for (let i = 0; i < byteCharacters.length; i++) {
      byteNumbers[i] = byteCharacters.charCodeAt(i)
    }
    const byteArray = new Uint8Array(byteNumbers)

    const blob = new Blob([byteArray], { type: 'application/pdf' })
    const url = URL.createObjectURL(blob)
    callback((previous) => {
      if (previous) URL.revokeObjectURL(previous)
      return url
    })
  }

  useEffect(() => {
    processPdfContent('resume64', setResumePdfUrl)
    processPdfContent('coverletter64', setCoverletterPdfUrl)
    // window.handleExtensionGeneratedDocument = handleExtensionGeneratedDocument // type, blob, postDatass
  }, [postData])

  useEffect(() => {
    window.handleTabClick = handleTabClick
    return () => {
      if (window.handleTabClick === handleTabClick) delete window.handleTabClick
    }
  }, [])

  // Clears all but ls.postText
  const handleClearPost = () => {
    setPostData({})
    setResumePdfUrl('')
    setCoverletterPdfUrl('')
    setActivePopover(null)

    // Reset EDIT popup content
    localStorage.removeItem('resume_editLatex')
    localStorage.removeItem('coverletter_editLatex')
    localStorage.removeItem('updatePopoverresumeMessage')
    localStorage.removeItem('updatePopovercoverletterMessage')
  }

  const shouldClearGeneratedResumePdfForDocumentEvent = (event) => {
    return event?.action === 'remove' && event?.type === 'resume' && event?.wasSelected === true
  }

  const clearGeneratedResumePdfState = (currentPostData) => {
    if (!currentPostData || typeof currentPostData !== 'object' || Array.isArray(currentPostData) || !currentPostData.resume64) return currentPostData
    const { resume64, ...nextPostData } = currentPostData
    return nextPostData
  }

  const revokeResumePdfUrl = (value) => {
    if (value && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(value)
    }
    return null
  }

  const canRenderGeneratedResumePdf = (currentUserData) => {
    const selectedResumeId = currentUserData?.editorData?.resume?.id
    if (!selectedResumeId || selectedResumeId === 'new') return false
    const resumes = currentUserData?.resumes
    if (!Array.isArray(resumes)) return true
    return resumes.some((resume) => String(resume.id) === String(selectedResumeId))
  }

  const handleDocumentRemoved = (event) => {
    if (!shouldClearGeneratedResumePdfForDocumentEvent(event)) return

    setPostData((currentPostData) => clearGeneratedResumePdfState(currentPostData))
    setResumePdfUrl((previous) => revokeResumePdfUrl(previous))
  }

  // onMessage from content.js
  // const handleExtensionGeneratedDocument = async (obj) => {
  //   console.log('handleExtensionGeneratedDc', obj); // postData: resp,  type (res/cl), base64EncodedData
  //   let { type, base64EncodedData, postData: newPostData } = obj;
  //   console.log('TYPEOF newPostData', typeof(newPostData));
  //   setPostData(newPostData);
  // };

  const getEditorIds = () => {
    let resumeId = userData?.editorData?.resume.id
    let coverletterId = userData?.editorData?.coverletter?.id
    return { resumeId, coverletterId }
  }

  const currentProfileId = () => activeProfile?.id || userData?.profileId || userData?.username || 'local'
  const currentSession = () => getProfileSession?.() ?? window.profileSession ?? null
  const isCurrentProfileTurn = (profileId, session) => (
    profileId === currentProfileId()
    && (session === null || session === undefined || session === currentSession())
  )

  // sets postData.resumeText and state.'newResumeText'
  const handleGenerateDocument = async (documentType = activeTab) => {
    console.group('handleGenerateDocument')

    let startTime = new Date().getTime()
    let { resumeId, coverletterId } = getEditorIds()
    const profileId = currentProfileId()
    const session = currentSession()

    const body = {
      __profileId: profileId,
      __profileSession: session,
      oaikey: userData?.openaikey?.[0]?.text || '',
      type: documentType,
      resumeid: resumeId,
      coverletterid: coverletterId,
      companyid: postData.company_id,
      postid: postData.id,
      editorData: userData.editorData,
      postData,
    }
    const resp_text = await route(body, `/refine_yaml`)
    if (!isCurrentProfileTurn(profileId, session) || resp_text?.type === 'staleProfile') {
      console.groupEnd()
      return { ok: false, type: documentType, stale: true }
    }
    const text = resp_text?.['yamlContent']
    if (!text) {
      if(resp_text?.type == "noGptKey") window.alert('Add an OpenAI API key in Settings to use AI actions.')
      const error = resp_text?.error || `No ${documentType} content received`
      console.log(error, { resp_text })
      console.groupEnd()
      return { ok: false, type: documentType, error }
  }

    // Log time
    let endTime = new Date().getTime()
    let lapseInSeconds = ((endTime - startTime) / 1000).toFixed(2)
    console.log(`Operation took ${lapseInSeconds} seconds`, Object.keys(resp_text))

    // Generate PDF using Pandoc-templates
    let base64EncodedData = await generatePdf(text, documentType)
    if (!isCurrentProfileTurn(profileId, session)) {
      console.groupEnd()
      return { ok: false, type: documentType, stale: true }
    }

    // Set postData.resumeText/coverletterText with new generated text.
    const newPostData = {
      ...postData,
      [documentType + 'Text']: text,
      [documentType + '64']: base64EncodedData
    }

    // todo: If a postid is given, then update the id in the db with the new text.
    setPostData(newPostData)
    end('END:handleGenerateDocument')
    return { ok: true, type: documentType, postData: newPostData }
  }

  // Sets resumePdfBase64 or coverletterPdfBase64
  const generatePdf = async (latexContent, documentType = activeTab) => {
    console.group('generatePdf', { latexContent })
    const response = await generate_pdf({ latex: latexContent, type: documentType })
    if (response instanceof Blob) {
      const reader = new FileReader()
      reader.readAsDataURL(response)
      return new Promise((resolve) => {
        reader.onloadend = () => resolve(reader.result)
      })
    } else {
      console.error('Error: Expected Blob, but received:', {response, latexContent})
      return null
    }
  }

  async function generate_pdf(body) {
    let { latex, newresume, newcoverletter, type } = body
    const documentType = type || activeTab
    let text = latex || newresume || newcoverletter
    if (!text) {
      console.log('GeneratePDF Failed - no text newresume newcoverletter given')
      console.groupEnd()
      return false
    }
    const domain = static_resource_endpoint()
    const editor = userData.editorData[documentType]
    if (!editor) {
      showToast(`Select a ${documentType} before generating a PDF.`)
      console.groupEnd()
      return false
    }
    // Template retrieval logic
    const cl = documentType == 'coverletter' ? '_cl' : ''
    const template = editor.template;

    const fetchTemplateText = async (name) => {
      const response = await fetch(`${domain}/${name}${cl}.txt`)
      if (!response.ok) {
        throw new Error(`Template fetch failed (${response.status}) for ${name}${cl}.txt`)
      }
      return response.text()
    }

    try {
      const useCompressed = (template == 'None' || template == 'Compressed') && (await fetchTemplateText('compressed'))
      const useExpanded = template == 'Expanded' && (await fetchTemplateText('expanded'))
      const useDouble = template == 'Double' && (await fetchTemplateText('double'))
      const useAdvanced = template == 'Advanced' && editor.latexText
      const templateContent = useCompressed || useExpanded || useDouble || useAdvanced
      console.log('Generate pd2', { domain, text, templateContent })

      if (!templateContent) {
        throw new Error(`No template content found for template=${template}`)
      }

      const blob = await compileLocalPdf({ text, latex: templateContent })

      console.log('PDF generated locally', { size: blob.size })
      console.groupEnd()

      // Return the Blob directly instead of the URL
      return blob
    } catch (error) {
      console.error('Error generating PDF locally:', error, error.log || '')
      showToast('Failed to generate document locally. Check the document template and try again.')
      console.groupEnd()
      return false
    }
  }

  let isRes = activeTab === 'resume'
  let isCover = activeTab === 'coverletter'
  let canShowResumePdf = canRenderGeneratedResumePdf(userData)

  let postIsValid = postData && (typeof postData === 'object' ? Object.keys(postData) : postData).length > 0
  let isChat = activeTab === 'chat'
  let isSettings = activeTab === 'settings'

  return (
    <div>
      <div>
        <UploadPostComponent
          showToast={showToast}
          userData={userData}
          postData={postData} setPostData={setPostData}
          handleClearPost={handleClearPost}
          getProfileSession={getProfileSession}
        />
      </div>
      <h3 id="alertsetup"></h3>

      {/* {process?.env?.WEBPACK_ENV == 'development' && (
        <button onClick={() => chrome.runtime.reload()}> Reset Apfp (Dev Only) </button>
            )} */}

      <div>
        <input type="radio" name="posttab" id="reviewresume" checked={activeTab === 'resume'} onChange={() => handleTabClick('resume')} />
        <label className="tab-label" htmlFor="reviewresume">
          Resume
        </label>
        <input type="radio" name="posttab" id="reviewcoverletter" checked={activeTab === 'coverletter'} onChange={() => handleTabClick('coverletter')} />
        <label className="tab-label" htmlFor="reviewcoverletter">
          Cover Letter
        </label>
        <input type="radio" name="posttab" id="reviewchat" checked={activeTab === 'chat'} onChange={() => handleTabClick('chat')} />
        <label className="tab-label" htmlFor="reviewchat">
          Chat
        </label>
        <input type="radio" name="posttab" id="reviewsettings" checked={activeTab === 'settings'} onChange={() => handleTabClick('settings')} />
        <label className="tab-label" htmlFor="reviewsettings">
          Settings
        </label>
      </div>

      {!isChat && !isSettings && <ApplyEditor
        userData={userData} setUserData={setUserData}
        activeTab={activeTab} showToast={showToast}
        handleGenerateDocument={handleGenerateDocument}
        onDocumentRemoved={handleDocumentRemoved} />
      }

      {postIsValid && ((isRes && resumePdfUrl && canShowResumePdf) || (isCover && coverletterPdfUrl)) ? (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '10px', margin: '0 10px' }}>
            <button onClick={() => window.open(isRes ? resumePdfUrl : coverletterPdfUrl, '_blank')}> View in New Tab </button>
            <button type="button" onClick={() => setActivePopover(isRes ? 'resume' : 'coverletter')}>
              Edit {isRes ? 'Resume' : 'Cover Letter'}
            </button>
          </div>
          <iframe id="pdfViewer" style={{ width: '100%',  height: '700px', marginTop: '20px' }} src={isRes ? resumePdfUrl : coverletterPdfUrl}></iframe>
        </div>
      ) : null}

      {activeTab === 'chat' && (
        <ChatTab
          postData={postData}
          setPostData={setPostData}
          userData={userData}
          setUserData={setUserData}
          activeProfile={activeProfile}
          storage={storage}
          onRegenerateDocument={handleGenerateDocument}
          showToast={showToast}
        />
      )}

      {activeTab === 'settings' && <SettingsTab userData={userData} setUserData={setUserData} getProfileSession={getProfileSession} />}

      <LocalFolderSync
        visible={activeTab === 'settings'}
        activeProfile={activeProfile}
        userData={userData} postData={postData}
        setUserData={setUserData} setPostData={setPostData}
        showToast={showToast}
      />

      {activePopover && <UpdateDocumentPopover
        userData={userData}
        resumeId={userData?.editorData?.resume?.id}
        coverletterId={userData?.editorData?.coverletter?.id}
        postData={postData} setPostData={setPostData}
        activeTab={activePopover}
        showToast={showToast}
        handleGenerateDocument={handleGenerateDocument}
        generatePdf={generatePdf}
        onClose={() => setActivePopover(null)} />}
    </div>
  )
}

export default Apply

/*
          <h2 style={{paddingLeft:'8px'}}>Usage</h2>
          <ol id="spaceol" >
            <li>Complete the setup</li>
            <li>Click 'Load Job' while viewing a job description.</li>
            <div style={{margin: '4px 0rem 4px -1rem', background: 'lightyellow', maxWidth:'500px' }}>
              <p style={{margin:'0px', padding:'8px'}}>
                💡 Free Job Apps will tailor your resume and coverletter. You can make edits as needed, manually or with AI.
              </p>
            </div>
            <li>Click 'Apply' while viewing the job application form. </li>
          </ol>
*/

    // activeTab == 'resume' ?
    //   setCoverletterFormDataState({...overletterFormDataState, text}) :
    //   setResumeFormDataState({...resumeFormDataState, text})

    // let { resumeId, coverletterId } = getEditorIds()
    // let matchId = activeTab === 'resume' ? resumeId : coverletterId
    // let record = userData[activeTab + 's']?.find((t) => t.id.toString() === matchId)

/*
    // let data = response
    // if (data?.forms) {
    //   data.bio = userData.bio?.[0]?.text || '';
    //   data.post = JSON.stringify(postData);
    //   // data.resume = restext;
    //   data.postId = postData?.id;

    //   let resp = await route(data, `/extension_fill_form`);
    //   console.log("fillFormsOptions:", resp);
    //   let fillFormsOptions = resp.fillFormsOptions;

    //   fillFormsOptions.map(optionData => {
    //     let { type, informationRequested } = optionData;
    //     if (type === "file" || type === "hidden") {
    //       console.log('FILE UPLOAD', { optionData });

    //       if (informationRequested.toLowerCase().includes("resume")) {
    //         const resumeContent = window.getLS('resumePdfBase64');
    //         console.log('- - RESUME UPLOAD', { resumeContent });
    //         if (resumeContent) {
    //           optionData.file = resumeContent;
    //           optionData.fileName = "resume.pdf";
    //         }
    //       }

    //       if (informationRequested.toLowerCase().includes("cover")) {
    //         const coverContent = window.getLS('coverletterPdfBase64');
    //         console.log('- - Coverletter UPLOAD', { coverContent });
    //         if (coverContent) {
    //           optionData.file = coverContent;
    //           optionData.fileName = "coverletter.pdf";
    //         }
    //       }
    //     }
    //   });

    //   console.log('chrome.runtime.onmessage:fillFormsOptions:', { fillFormsOptions });
    //   sendMessage("fillForms", JSON.stringify(fillFormsOptions));
    // }
*/
