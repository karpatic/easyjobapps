export function shouldClearGeneratedResumePdfForDocumentEvent(event) {
  return event?.action === 'remove' && event?.type === 'resume' && event?.wasSelected === true
}

export function updateGeneratedResumePdfStateForDocumentEvent(currentPostData, event) {
  if (!shouldClearGeneratedResumePdfForDocumentEvent(event)) return currentPostData
  if (!currentPostData || typeof currentPostData !== 'object' || Array.isArray(currentPostData) || !currentPostData.resume64) return currentPostData
  const { resume64, ...nextPostData } = currentPostData
  return nextPostData
}

export function canRenderGeneratedResumePdf(currentUserData) {
  const selectedResumeId = currentUserData?.editorData?.resume?.id
  if (!selectedResumeId || selectedResumeId === 'new') return false
  const resumes = currentUserData?.resumes
  if (!Array.isArray(resumes)) return true
  return resumes.some((resume) => String(resume.id) === String(selectedResumeId))
}
