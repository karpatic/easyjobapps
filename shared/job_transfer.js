// A job file cannot supply a profile, saved record ID, credentials or drafts.
export const JOB_FILE_BYTES = 256 * 1024

function exactFields(record, fields) {
  return record && typeof record === 'object' && !Array.isArray(record) &&
    Object.keys(record).length === fields.length && fields.every(key => Object.hasOwn(record, key))
}

function field(value, limit, multiline = false) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value) ||
      (!multiline && /[\r\n\t]/.test(value))) {
    throw new Error('Check the employer, job title, description and link in the job file.')
  }
  return value.trim()
}

export function jobLink(value) {
  const link = field(value, 8192)
  try {
    const url = new URL(link)
    // The page reader keeps Greenhouse's numeric job identifier only.
    if (/^https:\/\/[^/?#@]+(?:\/[^?#]*)?(?:\?gh_jid=\d+)?$/i.test(link) &&
        !/[\\\s]/.test(link) && !url.username && !url.password &&
        (!url.search || /^\?gh_jid=\d+$/.test(url.search)) &&
        !/[?#\\\u0000-\u001f]/.test(decodeURIComponent(url.pathname))) return url.href
  } catch {
    // Never display a parser error that might quote the supplied URL.
  }
  throw new Error('Use an HTTPS job link without login details, tracking parameters or a fragment.')
}

export function parseJobFile(rawText) {
  if (typeof rawText !== 'string' || rawText.length > JOB_FILE_BYTES ||
      new TextEncoder().encode(rawText).length > JOB_FILE_BYTES) {
    throw new Error('Choose a job file no larger than 256 KiB.')
  }
  let data
  try { data = JSON.parse(rawText) } catch { throw new Error('Choose a valid JSON job file.') }
  if (!exactFields(data, ['format', 'version', 'job']) || data.format !== 'free-job-apps-job' ||
      data.version !== 1 || !exactFields(data.job, ['companyName', 'jobTitle', 'text', 'link'])) {
    throw new Error('Choose a Free Job Apps job file. Profile backups cannot be loaded here.')
  }
  const { companyName, jobTitle, text, link } = data.job
  return {
    companyName: field(companyName, 300),
    jobTitle: field(jobTitle, 300),
    text: field(text, 60000, true),
    link: jobLink(link),
  }
}
