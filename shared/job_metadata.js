const MISSING_COMPANY_ERROR_TYPE = 'nocompany'
const MISSING_COMPANY_ERROR_MESSAGE = 'Enter Company Name, then click Upload again.'

function normalizeMetadataText(value) {
  if (Array.isArray(value)) {
    for (const item of value) {
      const normalized = normalizeMetadataText(item)
      if (normalized) return normalized
    }
    return ''
  }
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number') return String(value).trim()
  return ''
}

function parseMetadataRecord(value) {
  if (!value) return { record: {}, parseError: false }
  if (typeof value === 'object' && !Array.isArray(value)) return { record: value, parseError: false }
  if (typeof value !== 'string') return { record: {}, parseError: true }

  try {
    const record = JSON.parse(value)
    return record && typeof record === 'object' && !Array.isArray(record)
      ? { record, parseError: false }
      : { record: {}, parseError: true }
  } catch {
    return { record: {}, parseError: true }
  }
}

function normalizeJobRecord(job) {
  if (!job || typeof job !== 'object' || Array.isArray(job)) return false

  const jobTitle = normalizeMetadataText(job.jobTitle) || normalizeMetadataText(job.title)
  const link = normalizeMetadataText(job.link) || normalizeMetadataText(job.url) || normalizeMetadataText(job.applicationUrl)
  if (!jobTitle && !link) return false

  return {
    ...job,
    jobTitle,
    link,
  }
}

function normalizeJobs(value) {
  const jobs = Array.isArray(value)
    ? value
    : value && typeof value === 'object'
      ? [value]
      : []

  return jobs.map(normalizeJobRecord).filter(Boolean)
}

function normalizeJobMetadataExtraction(value, options = {}) {
  const { jobPost = '', explicitCompanyName = '' } = options
  const { record, parseError } = parseMetadataRecord(value)
  const extractedCompanyName = normalizeMetadataText(record.companyName)
  const companyNameHint = normalizeMetadataText(explicitCompanyName)
  const companyName = extractedCompanyName || companyNameHint

  return {
    ...record,
    companyName,
    companyNameSource: extractedCompanyName ? 'gpt' : companyNameHint ? 'explicit' : '',
    websiteUrl: normalizeMetadataText(record.websiteUrl),
    jobs: normalizeJobs(record.jobs),
    text: jobPost,
    parseError,
  }
}

function createMissingCompanyError(postText = '') {
  return {
    error: MISSING_COMPANY_ERROR_MESSAGE,
    type: MISSING_COMPANY_ERROR_TYPE,
    missing: 'companyName',
    postText,
  }
}

function isMissingCompanyError(value) {
  return value?.type === MISSING_COMPANY_ERROR_TYPE
}

export {
  MISSING_COMPANY_ERROR_MESSAGE,
  MISSING_COMPANY_ERROR_TYPE,
  createMissingCompanyError,
  isMissingCompanyError,
  normalizeJobMetadataExtraction,
  normalizeJobs,
  normalizeMetadataText,
}
