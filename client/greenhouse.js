import { parseJobFile } from '../shared/job_transfer.js'

// Construct only the public form. Never navigate to an address returned by a page.
export function greenhouseForm(target) {
  if (!target || typeof target.board !== 'string' || typeof target.id !== 'string' ||
      typeof target.eu !== 'boolean' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(target.board) ||
      !/^[1-9]\d{0,12}$/.test(target.id)) return null
  const host = target.eu ? 'job-boards.eu.greenhouse.io' : 'job-boards.greenhouse.io'
  return 'https://' + host + '/embed/job_app?for=' + target.board + '&token=' + target.id
}

const boardURL = /^https:\/\/(?:job-boards|boards)(\.eu)?\.greenhouse\.io(\/[^?#]*)(?:\?([^#]*))?(?:#.*)?$/i
const API_LIMIT = 2 * 1024 * 1024
const closed = 'This job could not be found. It may have closed.'
const unavailable = 'Could not read the public listing. Check the link or try a job file.'
const invalid = 'Paste a public Greenhouse job link with a company name and job number.'

// Match the original authority and path before URL normalization. Send no query or fragment.
export function greenhouseReference(raw) {
  if (typeof raw !== 'string' || raw.length > 8192 || /[\s\u0000-\u001f\u007f\\]/.test(raw)) return null
  const parts = boardURL.exec(raw)
  if (!parts) return null
  const [, region, path, query] = parts
  const params = new URLSearchParams(query || '')
  if (params.size > 64 || [...params.keys()].some(k => /validity|invite|auth|signature|secret|private|internal/i.test(k))) return null
  const single = key => params.getAll(key).length === 1 ? params.get(key) : null
  const direct = /^\/([^/]+)\/jobs\/([^/]+)\/?$/.exec(path)
  let board, id
  if (direct && !params.has('for') && !params.has('token')) {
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
    const response = await fetch('https://boards-api.greenhouse.io/v1/boards/' + board + '/jobs/' + id, {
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
    return parseJobFile(JSON.stringify({ format: 'free-job-apps-job', version: 1, job }))
  } catch (error) {
    if (signal?.aborted) throw signal.reason
    throw new Error(error?.message === closed ? closed : unavailable)
  } finally {
    clearTimeout(timer)
    request.abort()
  }
}
