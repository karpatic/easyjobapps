import { stablePostIdentity } from '../../profile_storage.js'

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

// A result belongs only to the job, applicant, provider and source it was started for.
export function sameDocumentContext(before, after, type) {
  if (!after || before.post !== after.post || before.profile !== after.profile ||
      before.session !== after.session) return false
  const a = before.user
  const b = after.user
  return a?.editorData?.[type] === b?.editorData?.[type] &&
    (type !== 'coverletter' || a?.editorData?.resume === b?.editorData?.resume) &&
    a?.applySettings?.[0]?.text === b?.applySettings?.[0]?.text &&
    a?.openaikey?.[0]?.text === b?.openaikey?.[0]?.text
}

export async function buildDocument({ type, post, text, latex, compile, current }) {
  const stale = { ok: false, stale: true, error: 'The job or profile changed. Create the PDF again.' }
  if (!current()) return stale
  if (typeof text !== 'string' || !text.trim()) return { ok: false, error: 'There is no document text to save.' }
  let pdf
  try { pdf = await compile(text, type, latex) } catch { /* Keep local compiler details private. */ }
  if (!current()) return stale
  if (typeof pdf !== 'string' || !pdf.startsWith('data:application/pdf;base64,JVBERi0')) {
    return { ok: false, error: 'Could not build the PDF. Check the text and layout. The previous PDF is unchanged.' }
  }
  const postData = { ...post, [type + 'Text']: text, [type + '64']: pdf }
  if (latex) postData[type] = latex
  else delete postData[type]
  return { ok: true, type, postData }
}

// FileReader may finish after the user changes jobs or edits a document in the panel.
export function mergeUploadedResume(current, result) {
  const original = result?.postData
  if (!current || !original || result.type !== 'resume' ||
      typeof result.text !== 'string' || !result.text.trim() ||
      typeof result.base64EncodedData !== 'string' || !result.base64EncodedData.startsWith('data:application/pdf;base64,JVBERi0') ||
      stablePostIdentity(current) !== stablePostIdentity(original) ||
      ['resume', 'resumeText', 'resume64'].some(key => current[key] !== original[key])) return current
  return { ...current, resumeText: result.text, resume64: result.base64EncodedData }
}
