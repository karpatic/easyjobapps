import { parseJobFile } from '../shared/job_transfer.js'

// Construct only the public form. Never navigate to an address returned by a page.
export function greenhouseForm(target) {
  if (!target || typeof target.board !== 'string' || typeof target.id !== 'string' ||
      typeof target.eu !== 'boolean' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(target.board) ||
      !/^[1-9]\d{0,12}$/.test(target.id)) return null
  const host = target.eu ? 'job-boards.eu.greenhouse.io' : 'job-boards.greenhouse.io'
  return 'https://' + host + '/embed/job_app?for=' + target.board + '&token=' + target.id
}

const boardURL = /^https:\/\/(?:(?:job-boards|boards)(\.eu)?\.greenhouse\.io|((?:www\.)?storyblok\.com))(\/[^?#]*)(?:\?([^#]*))?(?:#.*)?$/i
const API_LIMIT = 2 * 1024 * 1024
const closed = 'This job could not be found. It may have closed.'
const unavailable = 'Could not read the public listing. Check the link or try a job file.'
const invalid = 'Paste a public Greenhouse or Storyblok link that includes the job number.'

// Match the original authority and path before URL normalization. Send no query or fragment.
export function greenhouseReference(raw) {
  if (typeof raw !== 'string' || raw.length > 8192 || /[\s\u0000-\u001f\u007f\\]/.test(raw)) return null
  const parts = boardURL.exec(raw)
  if (!parts) return null
  const [, region, storyblok, path, query] = parts
  const params = new URLSearchParams(query || '')
  if (params.size > 64 || [...params.keys()].some(k => /validity|invite|auth|signature|secret|private|internal/i.test(k))) return null
  const single = key => params.getAll(key).length === 1 ? params.get(key) : null
  const direct = /^\/([^/]+)\/jobs\/([^/]+)\/?$/.exec(path)
  let board, id
  if (storyblok) {
    if (!['/job', '/job/'].includes(path) ||
        [...params.keys()].some(k => /^(?:for|token)$/i.test(k) || (k.toLowerCase() === 'gh_jid' && k !== 'gh_jid'))) return null
    board = 'storyblok'
    id = single('gh_jid')
  } else if (direct && !params.has('for') && !params.has('token')) {
    [, board, id] = direct
  } else if (path === '/embed/job_app') {
    board = single('for')
    id = single('token')
  } else return null
  if (params.has('gh_jid') && single('gh_jid') !== id) return null
  const ref = { board, id, eu: Boolean(region) }
  return greenhouseForm(ref) ? ref : null
}

// Template contents stay inert. Never attach employer markup to a document.
function postingText(raw, description = false) {
  if (typeof raw !== 'string') throw new Error(unavailable)
  const template = document.createElement('template')
  template.innerHTML = raw
  if (description && !template.content.childElementCount && /&lt;[a-z]/i.test(raw)) {
    template.innerHTML = template.content.textContent
  }
  const content = template.content
  content.querySelectorAll('script,style,template,iframe,object,noscript,svg,form,[hidden],[aria-hidden="true"]').forEach(el => el.remove())
  if (description) {
    content.querySelectorAll('p,br,div,li,section,h1,h2,h3,h4,h5,h6,tr,ul,ol').forEach(el => el.append('\n'))
  }
  return content.textContent.split(/\r?\n/).map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean).join(description ? '\n' : ' ')
}

// Never retain field names, options, default answers or tracking data from a listing.
export function applicationPreview(data) {
  const label = value => {
    if (typeof value !== 'string' || value.length > 4096) return ''
    const text = /[<&]/.test(value) ? postingText(value) : value
    return text.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim()
  }
  const notices = []
  const present = v => v === true || (v && typeof v === 'object' && Object.keys(v).length > 0)
  if (present(data.data_compliance) || present(data.compliance)) notices.push('Check the employer’s data and consent terms.')
  if (present(data.demographic_questions)) notices.push('The form also lists demographic questions.')
  if (data.include_ai_disclaimer === true) notices.push('Read the employer’s AI disclosure on the form.')

  const questions = []
  let incomplete = false
  for (const section of [data.questions, data.location_questions]) {
    if (section == null) continue
    if (!Array.isArray(section)) { incomplete = true; continue }
    if (section.length > 150) incomplete = true
    for (const item of section.slice(0, 150)) {
      if (!Array.isArray(item?.fields) || !item.fields.length || item.fields.length > 24) {
        incomplete = true
        continue
      }
      const types = item.fields.map(field => field?.type).filter(type => typeof type === 'string' && type !== 'input_hidden')
      if (!types.length) continue
      const text = label(item.label)
      if (!text || text.length > 1000) { incomplete = true; continue }
      const kind = types.includes('input_file') ? 'Document' :
        types.some(t => t === 'multi_value_single_select' || t === 'multi_value_multi_select') ? 'Choice' : 'Text'
      questions.push({ label: text, required: item.required === true, kind })
    }
  }
  const location = label(data.location?.name)
  return { location: location.length <= 300 ? location : '', questions, notices, incomplete }
}

async function readBody(response) {
  if (!response.body || Number(response.headers.get('content-length')) > API_LIMIT ||
      !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) throw new Error(unavailable)
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let size = 0, text = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) return JSON.parse(text + decoder.decode())
    size += value.byteLength
    if (size > API_LIMIT) throw new Error(unavailable)
    text += decoder.decode(value, { stream: true })
  }
}

export async function readGreenhouseJob(raw, signal) {
  const ref = greenhouseReference(raw)
  if (!ref) throw new Error(invalid)
  const { board, id, eu } = ref
  const request = new AbortController()
  const active = signal ? AbortSignal.any([request.signal, signal]) : request.signal
  const timer = setTimeout(() => request.abort(), 12000)
  try {
    active.throwIfAborted()
    const response = await fetch('https://boards-api.greenhouse.io/v1/boards/' + board + '/jobs/' + id + '?questions=true', {
      method: 'GET', headers: { Accept: 'application/json' }, credentials: 'omit', cache: 'no-store',
      redirect: 'error', referrerPolicy: 'no-referrer', signal: active,
    })
    if (response.status === 404 || response.status === 410) throw new Error(closed)
    if (response.status !== 200) throw new Error(unavailable)
    const data = await readBody(response)
    active.throwIfAborted()
    if (!Number.isSafeInteger(data?.id) || String(data.id) !== id) throw new Error(unavailable)
    const host = eu ? 'job-boards.eu.greenhouse.io' : 'job-boards.greenhouse.io'
    const job = {
      companyName: postingText(data.company_name), jobTitle: postingText(data.title),
      text: postingText(data.content, true), link: 'https://' + host + '/' + board + '/jobs/' + id,
    }
    return {
      job: parseJobFile(JSON.stringify({ format: 'free-job-apps-job', version: 1, job })),
      details: applicationPreview(data),
    }
  } catch (error) {
    if (signal?.aborted) throw signal.reason
    throw new Error(error?.message === closed ? closed : unavailable)
  } finally {
    clearTimeout(timer)
    request.abort()
  }
}
