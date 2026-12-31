// The same public form subset as board_reader.py and board_submit.py. No
// general URL fetcher, account cookies, provider token or application server.
const cutoff = Date.UTC(2027, 1, 10)
const posting = /^https:\/\/((?!(?:api|app|auth|docs|support|www)\.)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.recruitee\.com)\/o\/([a-zA-Z0-9][a-zA-Z0-9_-]{0,199})$/
const flags = ['captcha_enabled', 'captcha_required', 'login_required', 'confirmation_required',
  'consent_required', 'requires_authentication', 'location_question_visible']
const fields = new Set([...flags, ...`id slug status title company_name careers_url careers_apply_url description
  requirements locations_question locations open_questions dynamic_fields location country city remote
  position highlight sharing_image cover_image sharing_title education_code state_code hybrid state_name
  postal_code experience_code updated_at on_site guid created_at min_hours department employment_type_code
  min_hours_per_week category_code mailbox_email sharing_description salary country_code translations tags
  max_hours max_hours_per_week options_phone options_cv options_title options_salutation options_photo
  options_cover_letter locations_question_type locations_question_required published_at close_at`.split(/\s+/)])
const options = {
  credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store',
  headers: { Accept: 'application/json' },
}
const blocked = reason => ({ status: 'blocked', reason })
const waiting = (field, reason) => ({ status: 'waiting', field, reason })
const retry = (retryAfter = 0) => ({ status: 'retry', retryAfter, reason: 'Couldn’t refresh the opening. Will retry before applying.' })

export function destination(url) {
  const match = typeof url === 'string' && posting.exec(url)
  return match ? { origin: 'https://' + match[1], url, slug: match[2] } : null
}

async function readOffer(endpoint) {
  const response = await fetch(endpoint, { ...options, signal: AbortSignal.timeout(15000) })
  if ([408, 429, 500, 502, 503, 504].includes(response.status)) {
    const value = response.headers.get('Retry-After') || ''
    const seconds = /^\d+$/.test(value) ? Number(value) : Math.ceil((Date.parse(value) - Date.now()) / 1000)
    return retry(Number.isSafeInteger(seconds) && seconds > 0 ? seconds : 0)
  }
  if ([404, 410].includes(response.status)) return blocked('This opening is no longer available.')
  const type = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()
  if (response.status !== 200 || response.redirected || type !== 'application/json' || !response.body)
    return blocked('Couldn’t verify the public application form.')
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let size = 0, text = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > 2 * 1024 * 1024) {
      await reader.cancel()
      return blocked('This opening is too large to verify.')
    }
    text += decoder.decode(value, { stream: true })
  }
  try {
    return { offer: JSON.parse(text + decoder.decode())?.offer }
  } catch {
    return blocked('Couldn’t verify the employer’s response.')
  }
}

function label(value) {
  if (typeof value !== 'string') return ''
  const text = value.replace(/<\/?(?:b|i|em|strong|span)>/gi, '').replace(/&amp;/gi, '&').trim().replace(/\s+/g, ' ')
  return text.length <= 300 && !/[<>\p{C}]/u.test(text) ? text.toLowerCase() : ''
}

function timestamp(value, fallback) {
  if (value == null) return fallback
  if (typeof value !== 'string' || value.length > 64 ||
      !/^\d{4}-\d\d-\d\d[ T](?:[01]\d|2[0-3]):\d\d:\d\d(?:\.\d+)?(?:Z| UTC|[+-]\d\d:\d\d)$/.test(value))
    return NaN
  const day = value.slice(0, 10)
  const date = new Date(day)
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) return NaN
  return Date.parse(value.replace(' UTC', 'Z').replace(' ', 'T'))
}

const empty = value => Array.isArray(value) && value.length === 0
const positive = id => Number.isSafeInteger(id) && id > 0
function verify(offer, target, title, company) {
  const tenant = new URL(target.origin).hostname.split('.')[0]
  if (!offer || !positive(offer.id) || offer.status !== 'published' || offer.slug !== target.slug ||
      offer.careers_url !== target.url || offer.careers_apply_url !== target.url + '/c/new' ||
      !title || title !== label(offer.title) || !company || company !== label(offer.company_name || tenant))
    return blocked('The employer, job or application link no longer matches.')
  if (Object.keys(offer).some(key => !fields.has(key)) ||
      flags.some(key => Object.hasOwn(offer, key) && offer[key] !== false) ||
      !(offer.dynamic_fields == null || empty(offer.dynamic_fields)) || !empty(offer.open_questions) ||
      !['optional', 'required'].includes(offer.options_cv) ||
      !['off', 'optional', 'required'].includes(offer.options_phone) ||
      !['off', 'optional'].includes(offer.options_photo) || !['off', 'optional'].includes(offer.options_cover_letter) ||
      ['options_title', 'options_salutation'].some(key => Object.hasOwn(offer, key) && !['off', 'optional'].includes(offer[key])))
    return blocked('This form has additional fields or verification that background applications can’t handle.')
  if (!Array.isArray(offer.locations) || offer.locations.length > 1 || offer.locations.some(row => !positive(row?.id)) ||
      ((offer.locations.length || offer.locations_question || offer.locations_question_type || Object.hasOwn(offer, 'locations_question_required')) &&
        (offer.location_question_visible !== false || typeof offer.locations_question_required !== 'boolean')))
    return blocked('Couldn’t verify the location requirements.')
  const description = [offer.description, offer.requirements].filter(v => v != null)
  if (description.some(v => typeof v !== 'string') || !description.join('').trim() || description.join('\n').length > 60000)
    return blocked('Couldn’t verify the job description.')
}

function resume(pdf) {
  const data = pdf?.data
  if (pdf?.mime !== 'application/pdf' || typeof data !== 'string' || data.length > 8 * 1024 * 1024 ||
      !data.startsWith('JVBERi') || data.length % 4 || !/^[a-zA-Z0-9+/]+={0,2}$/.test(data)) return
  const bytes = atob(data)
  if (!bytes.startsWith('%PDF-') || bytes.length <= 5) return
  const buffer = new Uint8Array(bytes.length)
  for (let i = 0; i < bytes.length; i++) buffer[i] = bytes.charCodeAt(i)
  return new Blob([buffer], { type: pdf.mime })
}

// Only the owner of a durable, applicant-specific send reservation may call
// send(). The closure captures the validated values, never the active profile.
export async function prepare(job, contact, pdf, tailor) {
  const target = destination(job?.url)
  if (!target || Date.now() >= cutoff) return blocked('Background applications are unavailable for this link.')
  const title = label(job.title), company = label(job.company)
  const { name, email, phone } = contact || {}
  if (typeof name !== 'string' || !name.trim() || name.length > 150 || /\p{C}/u.test(name))
    return waiting('name', 'Check the applicant’s full name.')
  if (typeof email !== 'string' || email.length > 254 || /\p{C}/u.test(email) || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
    return waiting('email', 'Check the applicant’s email address.')
  const cv = resume(pdf)
  if (!cv) return waiting('pdf', 'Choose a valid résumé PDF up to 6 MiB.')
  const endpoint = target.origin + '/api/offers/' + target.slug
  const result = await readOffer(endpoint).catch(() => retry())
  if (result.status) return result
  const { offer } = result
  const problem = verify(offer, target, title, company)
  if (problem) return problem
  const until = Math.min(cutoff, timestamp(offer.close_at, cutoff))
  if (!(timestamp(offer.published_at, 0) <= Date.now() && Date.now() < until))
    return blocked('Couldn’t verify the application dates.')
  const body = new FormData()
  body.append('candidate%5Bname%5D', name.trim())
  body.append('candidate%5Bemail%5D', email)
  if (offer.options_phone === 'required') {
    if (typeof phone !== 'string' || !/^[0-9 +().-]{7,32}$/.test(phone) || !/\d/.test(phone))
      return waiting('phone', 'The employer requires a phone number.')
    body.append('candidate%5Bphone%5D', phone.trim())
  }
  // Only the verified public posting affects selection. The original
  // approved PDF remains available if tailoring cannot produce a match.
  let tailored
  if (tailor) {
    try {
      tailored = tailor({ title, text: [offer.description, offer.requirements].join(' ') })
    } catch { /* Use the approved file. */ }
  }
  body.append('candidate%5Bcv%5D', tailored || cv, 'resume.pdf')
  let used = false
  async function send() {
    if (used || Date.now() >= until) return 'unknown'
    used = true
    try {
      const response = await fetch(endpoint + '/candidates?async=true', {
        ...options, method: 'POST', body, signal: AbortSignal.timeout(20000),
      })
      // Never parse or log the response. It may contain private document URLs.
      response.body?.cancel().catch(() => {})
      return response.status === 201 ? 'sent' : [404, 422].includes(response.status) ? 'rejected' : 'unknown'
    } catch {
      return 'unknown'
    }
  }
  return { status: 'ready', offerId: String(offer.id), send }
}
