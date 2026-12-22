const DOCUMENT_TYPES = ['resume', 'coverletter']
const UPDATE_TARGETS = ['bio', 'resumeText', 'coverletterText']

const asText = (value) => typeof value === 'string' ? value : ''
const idsMatch = (left, right) => String(left ?? '') === String(right ?? '')
const normalizeLine = (value) => asText(value).replace(/\s+/g, ' ').trim()

function safeParseJson(value, fallback = {}) {
  if (!value) return fallback
  if (typeof value === 'object') return value
  try {
    return JSON.parse(value)
  } catch (_error) {
    return fallback
  }
}

function selectedDocument(userData = {}, type) {
  const selected = userData?.editorData?.[type] || {}
  const records = Array.isArray(userData?.[`${type}s`]) ? userData[`${type}s`] : []
  const record = records.find((item) => idsMatch(item.id, selected.id))
    || records.find((item) => selected.title && item.title === selected.title)
  const parsed = safeParseJson(record?.text, {})

  return {
    ...parsed,
    ...selected,
    id: selected.id ?? parsed.id ?? record?.id ?? '',
    title: selected.title || parsed.title || record?.title || '',
    text: asText(selected.text || parsed.text),
    tailorText: asText(selected.tailorText || parsed.tailorText),
    template: selected.template || parsed.template || '',
  }
}

function currentJobContext(postData = {}) {
  return {
    id: postData?.id || '',
    companyId: postData?.company_id || postData?.companyId || '',
    companyName: postData?.companyName || postData?.company_name || '',
    jobTitle: postData?.jobTitle || postData?.job_title || '',
    link: postData?.link || '',
    text: asText(postData?.text),
  }
}

function createChatContext({ userData = {}, postData = {} } = {}) {
  return {
    applicantBio: asText(userData?.bio?.[0]?.text),
    selectedResume: selectedDocument(userData, 'resume'),
    selectedCoverletter: selectedDocument(userData, 'coverletter'),
    generatedResumeText: asText(postData?.resumeText),
    generatedCoverletterText: asText(postData?.coverletterText),
    currentJob: currentJobContext(postData),
  }
}

function normalizeMessages(messages = []) {
  return messages
    .filter((message) => ['assistant', 'user'].includes(message?.role) && asText(message?.content).trim())
    .map((message) => ({
      role: message.role,
      content: asText(message.content).trim(),
    }))
    .slice(-10)
}

function createChatRequestPayload({ message = '', messages = [], userData = {}, postData = {} } = {}) {
  return {
    message: asText(message).trim(),
    messages: normalizeMessages(messages),
    context: createChatContext({ userData, postData }),
  }
}

function buildDocumentTextUpdate({ userData = {}, type, nextText = '' } = {}) {
  if (!DOCUMENT_TYPES.includes(type)) {
    return { canApply: false, reason: 'Choose a resume or cover letter update.' }
  }

  const recordsKey = `${type}s`
  const records = Array.isArray(userData?.[recordsKey]) ? userData[recordsKey] : []
  const selected = selectedDocument(userData, type)
  const label = type === 'coverletter' ? 'cover letter' : 'resume'

  if (!selected.id || selected.id === 'new') {
    return { canApply: false, reason: `Select and save a ${label} before applying this update.` }
  }

  const record = records.find((item) => idsMatch(item.id, selected.id))
  if (!record) {
    return { canApply: false, reason: `The selected ${label} could not be found in your saved profile.` }
  }

  if (!asText(nextText).trim()) {
    return { canApply: false, reason: `The proposed ${label} text is empty.` }
  }

  const nextDocument = {
    ...selected,
    id: record.id,
    title: selected.title || record.title || label,
    text: nextText,
  }
  const nextRecord = {
    ...record,
    title: nextDocument.title,
    text: JSON.stringify(nextDocument),
  }
  const nextEditorData = {
    ...(userData.editorData || {}),
    [type]: nextDocument,
  }
  const nextUserData = {
    ...userData,
    editorData: nextEditorData,
    [recordsKey]: records.map((item) => idsMatch(item.id, record.id) ? nextRecord : item),
  }

  return {
    canApply: true,
    record,
    nextDocument,
    nextRecord,
    nextEditorData,
    nextUserData,
  }
}

function currentTextForTarget({ userData = {}, target } = {}) {
  if (target === 'bio') return asText(userData?.bio?.[0]?.text)
  if (target === 'resumeText') return selectedDocument(userData, 'resume').text
  if (target === 'coverletterText') return selectedDocument(userData, 'coverletter').text
  return ''
}

function normalizeProposedUpdate(update) {
  const target = update?.target
  const replacement = asText(update?.replacement || update?.text || update?.proposedText)
  if (!UPDATE_TARGETS.includes(target) || !replacement.trim()) return null

  return {
    target,
    title: asText(update?.title).trim() || targetLabel(target),
    rationale: asText(update?.rationale || update?.reason).trim(),
    replacement,
  }
}

function normalizeChatResponse(response) {
  const fallback = {
    reply: '',
    followUpQuestions: [],
    proposedUpdates: [],
    quickActions: [],
  }

  if (!response) return fallback
  const source = typeof response === 'string' ? safeParseJson(response, { reply: response }) : response
  const chat = source?.chat || source

  return {
    reply: asText(chat?.reply || chat?.answer || chat?.questionoutput).trim(),
    followUpQuestions: Array.isArray(chat?.followUpQuestions)
      ? chat.followUpQuestions.map(asText).filter((item) => item.trim()).slice(0, 4)
      : [],
    proposedUpdates: Array.isArray(chat?.proposedUpdates)
      ? chat.proposedUpdates.map(normalizeProposedUpdate).filter(Boolean)
      : [],
    quickActions: Array.isArray(chat?.quickActions)
      ? chat.quickActions
          .filter((action) => ['regenerateResume', 'regenerateCoverletter'].includes(action?.type))
          .map((action) => ({
            type: action.type,
            label: asText(action.label).trim() || (action.type === 'regenerateResume' ? 'Regenerate Resume' : 'Regenerate Cover Letter'),
            reason: asText(action.reason).trim(),
          }))
          .slice(0, 2)
      : [],
    error: chat?.error || source?.error || '',
    type: chat?.type || source?.type || '',
  }
}

function targetLabel(target) {
  if (target === 'bio') return 'Bio'
  if (target === 'resumeText') return 'Selected Resume Text'
  if (target === 'coverletterText') return 'Selected Cover Letter Text'
  return 'Update'
}

function truncateForBioLine(value, limit = 180) {
  const text = normalizeLine(value)
  return text.length <= limit ? text : `${text.slice(0, limit - 3).trim()}...`
}

function buildBioWithAssumptionCorrection({ currentBio = '', question = '', answer = '' } = {}) {
  const cleanQuestion = truncateForBioLine(question)
  const cleanAnswer = truncateForBioLine(answer, 500)
  if (!cleanQuestion || !cleanAnswer) return asText(currentBio)

  const label = `Application answer - ${cleanQuestion}`
  const nextLine = `${label}: ${cleanAnswer}`
  const normalizedLabel = label.toLowerCase()
  const lines = asText(currentBio).split(/\r?\n/)
  let replaced = false
  const nextLines = lines.map((line) => {
    if (normalizeLine(line).toLowerCase().startsWith(`${normalizedLabel}:`)) {
      replaced = true
      return nextLine
    }
    return line
  })

  if (!replaced) {
    if (nextLines.length && normalizeLine(nextLines[nextLines.length - 1])) nextLines.push('')
    nextLines.push(nextLine)
  }

  return nextLines.join('\n').trim()
}

export {
  buildDocumentTextUpdate,
  buildBioWithAssumptionCorrection,
  createChatContext,
  createChatRequestPayload,
  currentTextForTarget,
  normalizeChatResponse,
  selectedDocument,
  targetLabel,
}
