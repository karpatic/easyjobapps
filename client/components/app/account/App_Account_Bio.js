import React, { useState, useEffect, useRef, useCallback } from 'react';
import { throttle } from 'lodash';
import { route } from '../../../router.js';
import { Popover } from '../App_Popover.js';

function AccountBio({ userData, setUserData, getProfileSession }) {
  console.log('AccountBio: userData.bio', userData.bio);
  const defaultBio = `
First Name:
Middle Name:
Last Name:
Email Address:
Phone:
Country:
State:
County:
City:
Postal Code:
Address Line 1:
Tax District:
Preferred Location:
Are you 18+?:
Are you authorized to work in the US?:
Will you need employer-based sponsorship?:
Link 1:
Do you have a disability?:
Diversity Information:
Select the races you identify with:
Gender:
Military Spouse:
Military Status:
Protected Veteran Status:
Anything else we should know?:
`
  const [localBio, setLocalBio] = useState(userData?.bio?.[0]?.text || defaultBio);
  const textareaRef = useRef(null);
  const [cursorPosition, setCursorPosition] = useState(null);
  const [popoverOpen, setPopoverOpen] = useState(false)
  const currentSession = () => getProfileSession?.() ?? window.profileSession ?? 0

  useEffect(() => {
    if (cursorPosition !== null && textareaRef.current) {
      textareaRef.current.setSelectionRange(cursorPosition, cursorPosition);
    }
  }, [cursorPosition, localBio]);

  useEffect(() => {
    setLocalBio(userData.bio?.[0]?.text || defaultBio);
  }, [userData]);

  const handleInputChange = useCallback(
    throttle(async (e) => {
      const { name, value } = e.target;
      const session = currentSession()
      let resp = await route({
        bio: value,
        profileId: userData.username,
        profileSession: session,
      }, "/userinfo_update_single");
      if (session !== currentSession() || resp?.type === 'staleProfile') return
      const updatedFormData = { ...userData, bio: resp };  // id, label, text
      setUserData(updatedFormData);
    }, 500),
    [userData]
  );

  useEffect(() => () => handleInputChange.cancel(), [handleInputChange])

  const handleBioChange = (e) => {
    const { value } = e.target;
    setLocalBio(value);
    setCursorPosition(e.target.selectionStart);
    handleInputChange(e);
  };


  // console.log('userData', userData);
  return (
  <>
    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom:'8px' }}>
      <b>Bio</b>
      <button className={'linkbtn'} onClick={() => setPopoverOpen(true)}>Edit</button>
    </div>

    {popoverOpen &&
    <Popover id={`popover-bio`} title="Edit Bio" onClose={() => setPopoverOpen(false)}>
      <div style={{ paddingLeft: '8px' }}>
        <form>
          <div style={{ display: 'flex', alignItems: 'end' }}>
            <div style={{ width: 'fit-content', width: '-webkit-fill-available' }}>
            This will be used to fill out job application forms.
            </div>
          </div>
          <textarea
          ref={textareaRef}
          id="bio"
          name="bio"
          placeholder=""
          style={{ height: '40vh'}}
          value={localBio}
          onChange={handleBioChange}
        />
        </form>
        <br/>
      </div>
    </Popover>
    }
  </>
  )
}

export default AccountBio;
