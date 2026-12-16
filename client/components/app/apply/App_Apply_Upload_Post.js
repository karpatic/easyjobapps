import React, { useRef, useState, useEffect } from 'react';
import { route } from '../../../router.js';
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
}) => {
  const handleManualLoadTextChange = (e) => {
    console.log('react memo')
    const newPostText = e.target.value;
    setpostText(newPostText);
    localStorage.setItem('postText', newPostText);
  };

  return (
    <Popover id="loadpostcontainer" title="Load Post" onClose={onClose}>
      <div style={{ margin: '15px', background: '#eee' }}>
        <small>
          <b>Either:</b>
          <code>'Search'</code> past uploads by company name, or enter the company for this upload.
        </small>
      </div>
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

  const currentSession = () => getProfileSession?.() ?? window.profileSession ?? 0
  const isCurrentSession = (session) => session === null || session === undefined || session === currentSession()

  useEffect(() => {
    window.handleAutoApplyResponse = handleAutoApplyResponse;
    window.handleAutoLoadJobResponse = handleAutoLoadJobResponse;
    return () => {
      if (window.handleAutoApplyResponse === handleAutoApplyResponse) delete window.handleAutoApplyResponse
      if (window.handleAutoLoadJobResponse === handleAutoLoadJobResponse) delete window.handleAutoLoadJobResponse
    }
  }, [userData, postData]);

  let handleError = (response) => {
    if (response.error) {
      if (response.type == 'extension') {
        alert('Please get the chrome extension to enable this feature.')
      }
      if (response.type == 'refresh') {
        alert('Please refresh the page and try again.')
      }
      console.log('handleApplyButton ERROR:', response.error);
    }
  }
  useEffect(() => {
    if (postData) {
      setJobTitle(postData?.jobTitle || '');
      setCompanyName(postData?.companyName || '');
      setJobDescription(postData?.text || '');
    } else {
      console.log('UPLOAD POST: NO DATA FOUND');
    }
  }, [postData]);

  // Content script uses postData to fill forms and generate docs.
  async function handleApplyButton(){
    const session = currentSession()
    const profileId = window.activeProfileId || userData?.profileId || userData?.username || 'local'
    pendingApplySessionRef.current = session
    let response = await window.passToContent?.("apply", {
      postData,
      userData,
      profileId,
      profileSession: session,
    });
    if (!isCurrentSession(session)) return
    console.log('handleApplyButton', response)
    if (response?.error){handleError(response)}
  }

  // requests from content or background script.
  async function handleAutoApplyResponse (fromContent) {
    const session = pendingApplySessionRef.current
    if (!isCurrentSession(session)) return { type: 'staleProfile' }
    console.log('handleAutoLod fromContent?', {fromContent}); // {text, type, postData{ type+64:base64EncodedData} }
    // handleClearPostLocal();
    const type = fromContent.type;
    const text = fromContent.text;
    const base64EncodedData = fromContent.base64EncodedData;
    const newPostData = {
      ...fromContent.postData,
      [type + 'Text']: text,
      [type + '64']: base64EncodedData
    };
    if (text && newPostData) {

          console.log('SETTING POST DATA', {newPostData});
          setPostData(newPostData);
          setActivePopover(null);
          showToast();
    }
    else{
      console.log('handleAutoLod ERROR');
    }
  };

  async function handleAutoLoadButton(){
    pendingLoadSessionRef.current = currentSession()
    handleClearPostLocal();
    let response = await window.passToContent?.("getPost", false);
    if (!isCurrentSession(pendingLoadSessionRef.current)) return
    if (response?.error){
      console.log('handleAutoLoadButton ERROR:', response.error);
    }
  }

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
    if (!isCurrentSession(session)) return { type: 'staleProfile' }
    console.group('Upload EXTENSION Post');
    const newPostData = await route(body, "/extension_post_create"); //  text, user_id, oaikey, needsCleaning
    if (!isCurrentSession(session) || newPostData?.type === 'staleProfile') {
      console.groupEnd();
      return { type: 'staleProfile' };
    }
    console.log('handleAutoLoadJobResponse:', {newPostData});
    if (isMissingCompanyError(newPostData)) {
      const response = showMissingCompanyMessage(newPostData, body?.text);
      console.groupEnd();
      return response;
    }
    if (newPostData) {
      handleClearPostLocal();
      setPostData(newPostData);
      window.catalogApplicantInfoForActiveProfile?.({ source: 'loadJob', profileId: window.activeProfileId || userData?.profileId || userData?.username || 'local', profileSession: session, context: { postData: newPostData } })
      showToast();
      console.groupEnd();
      return newPostData;
    }
    else{
      setLoadPostMessage('Unable to load job. Check the job description and try again.')
      setActivePopover('load');
      console.groupEnd();
    }
    return newPostData
  }



  const handleClearPostLocal = () => {
    setJobTitle('');
    setCompanyName('');
    setManualCompanyName('');
    setLoadPostMessage('');
    setJobDescription('');
    setPostData(false);
    setActivePopover(null);
    handleClearPost();
  };

  const handleManualLoadTextChange = (e) => {
    console.log('handleManualLoadTextChange!!!!', e.target.value);
    // handleClearPostLocal();
    // setpostText(e.target.value);
    // localStorage.setItem('postText', e.target.value);
  };

  const handleManualUploadPost = async () => {
    const session = currentSession()
    setLoadPostMessage('');
    const newPostData = await route({ postText, companyName: manualCompanyName }, "/post_create");
    if (!isCurrentSession(session) || newPostData?.type === 'staleProfile') return
    console.log('handleManualUploadPost:', {postText, newPostData});
    if (newPostData && !newPostData.error) {
      setPostData(newPostData);
      window.catalogApplicantInfoForActiveProfile?.({ source: 'loadJob:manual', profileId: window.activeProfileId || userData?.profileId || userData?.username || 'local', profileSession: session, context: { postData: newPostData } })
      setActivePopover(null);
      showToast();
    }
    else if (isMissingCompanyError(newPostData)) {
      showMissingCompanyMessage(newPostData, postText);
    }
    else{
      console.log('handleManualUploadPost ERROR:', newPostData);
      setLoadPostMessage(newPostData?.error || 'Unable to load job. Check the job description and try again.');
    }
    console.groupEnd();
  }

  const handleUpdatePost = async (updatedJobDescription) => {
    const session = currentSession()
    const updatedPostData = await route( { postId: postData.id, postText: updatedJobDescription }, "/post_update" );
    if (!isCurrentSession(session) || updatedPostData?.type === 'staleProfile') return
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
    console.log('getPostById:', {postId, post});
    if (post) {
      setPostData(post);
      window.catalogApplicantInfoForActiveProfile?.({ source: 'loadJob:saved', profileId: window.activeProfileId || userData?.profileId || userData?.username || 'local', profileSession: session, context: { postData: post } })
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
            <button id="autoload" onClick={ () => handleAutoLoadButton() }>Load Job</button>
            <br/>
            <button className="linkbtn" type="button" onClick={() => { setLoadPostMessage(''); setActivePopover('load') }}>
              <small>Manually Load</small>
            </button>
          </div>
          <div>
            <button id="freejobapps" onClick={ () => handleApplyButton() }>Apply</button>
          </div>
        </div>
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
            <button id="clearpost" onClick={handleClearPostLocal}>Clear</button>
          </p>
        </div>
      )}

      {activePopover === 'load' && (
        // <Popover id="loadpostcontainer" title="Load Post" onClose={() => setActivePopover(null)}>
        //   <div style={{ margin: '15px', background: '#eee' }}>
        //     <small>
        //       <b>Either:</b>
        //       <code>'Search'</code> past uploads by company name or
        //       <code>'Upload'</code> a job description.
        //     </small>
        //   </div>
        //   <label style={{ display: 'block', marginBottom: '.5rem' }}>
        //     Company Name:
        //   </label>
        //   <div style={{ marginBottom: '1rem' }}>
        //     <input
        //       placeholder="Search"
        //       id="companyname"
        //       onChange={handleSearchCompany}
        //     />
        //   </div>
        //   { companies && (
        //     companies.map((company, i) => (
        //       <div key={i} style={{ marginBottom: '1rem' }}>
        //         <details>
        //           <summary>{company.companyName}</summary>
        //           {
        //             company.posts?.map((post, j) => (
        //               <div key={j}>
        //                 <button type="button" onClick={() => handleLoadPostById(post?.id)}>Load</button> - {post.jobTitle}
        //               </div>
        //             ))
        //           }
        //         </details>
        //       </div>
        //     ))
        //   )}
        //   <label style={{ display: 'block', marginBottom: '.5rem' }}>
        //     Job Post Text:
        //   </label>
        //   <textarea
        //     id="postText"
        //     style={{ height: '100px' }}
        //     placeholder="Enter the post"
        //     value={postText}
        //     onChange={handleManualLoadTextChange}
        //   />
        //   <button
        //     className="finishAndUpload"
        //     onClick={handleManualUploadPost}>
        //       Upload
        //   </button>
        // </Popover>
          <ManualPostPopover
            companies={companies}
            postText={postText}
            setpostText={setpostText}
            companyName={manualCompanyName}
            loadPostMessage={loadPostMessage}
            onClose={() => setActivePopover(null)}
            handleSearchCompany={handleSearchCompany}
            handleLoadPostById={handleLoadPostById}
            handleManualUploadPost={handleManualUploadPost}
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
