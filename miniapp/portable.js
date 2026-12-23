// This is a narrower v1 format for transfer. Rebuild from allowed fields at
// both boundaries, never spread a Chrome export or a live editor object.
const format = 'free-job-apps-profile'
const byteLimit = 2 * 1024 * 1024
const encoder = new TextEncoder()
const applicationFields = [
  'companyName', 'company_name', 'jobTitle', 'job_title', 'link', 'text',
  'resume', 'resumeText', 'coverletter', 'coverletterText',
]

function check(ok) {
  if (!ok) throw new Error('Invalid Free Job Apps v1 profile. Check the file and its fields.')
}

function checkSize(raw) {
  if (raw.length > byteLimit || encoder.encode(raw).length > byteLimit) {
    throw new Error('This profile exceeds the 2 MiB transfer limit.')
  }
}

function record(value) {
  check(value && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value)))
  check(!Object.hasOwn(value, '__proto__') && !Object.hasOwn(value, 'constructor') && !Object.hasOwn(value, 'prototype'))
  return value
}

// Catch copy/pasted credentials inside free text as well as in links. Never
// include the offending value or a JSON parser's input excerpt in errors.
const sensitive = [
  /(?:sk-(?:proj-|svcacct-)?|gh[pousr]_|github_pat_|xox[baprs]-|AIza|AKIA)[\w-]{12,}/i,
  /\d{5,16}:[\w-]{25,}|\beyJ[\w-]{8,}\.[\w-]+\.[\w-]+/,
  /\bBearer\s+[\w+./~=-]{8,}|-----BEGIN [\w ]*PRIVATE KEY-----/i,
  /(?:(?:api|openai|private)[ _-]?key|passw(?:or)?d|secret|token|signature|authorization)["']?\s*[:=]\s*["']?[^\s"',}]+/i,
  /https?:\/\/[^\s/?#@]+@|[?&](?:key|sig|auth)=\S|t\.me\/[\w]+\?start=|data:application\/pdf|JVBERi0/i,
]

function text(value, max = 500000) {
  check(typeof value === 'string' && value.length <= max && !value.includes('\0'))
  if (sensitive.some(pattern => pattern.test(value))) {
    throw new Error('Remove possible credentials, private pairing links or embedded PDFs before transferring.')
  }
  return value
}

export { text as validateTransferText }

function fields(source, names) {
  const result = {}
  for (const name of names) if (Object.hasOwn(source, name)) result[name] = text(source[name])
  return result
}

function settings(input) {
  const result = fields(record(input), [
    'ignoreCompanyList', 'ignoreTitleList', 'messageToRecruiter', 'formFillingInstructions', 'aiNotes',
  ])
  for (const name of ['messageRecruiter', 'continuousMode']) {
    if (!Object.hasOwn(input, name)) continue
    check(typeof input[name] === 'boolean')
    result[name] = input[name]
  }
  if (input.models !== undefined) {
    // Only hosted model IDs are portable. Local endpoints and keys stay on the device.
    const { order, primary = {} } = record(input.models)
    check(Array.isArray(order) && order.length > 0 && order.length <= 5)
    const ids = order.map(id => text(id, 128).trim())
    check(new Set(ids).size === ids.length && ids.every(id =>
      /^(?:ft:)?(?:gpt-[a-z0-9]|o\d)[a-z0-9._:-]{0,120}$/i.test(id) && !/(?:^|[:-])(?:sk-|ghp_|github_pat_)/i.test(id)))
    const priorities = fields(record(primary), ['jobs', 'forms', 'docs', 'chat', 'assist'])
    check(Object.values(priorities).every(id => ids.includes(id)))
    result.models = { order: ids, primary: priorities }
  }
  return result
}

function templates(list) {
  check(Array.isArray(list) && list.length <= 100)
  const titles = new Set()
  return list.map(item => {
    const title = text(record(item).title, 256)
    check(title.trim() && !titles.has(title))
    titles.add(title)
    const data = typeof item.text === 'string' ? { text: item.text } : record(item.text)
    // Keep the desktop importer's serialized template field order.
    const doc = { title, text: '', ...fields(data, ['text']) }
    if (data.tailor !== undefined) doc.tailor = typeof data.tailor === 'boolean' ? data.tailor : text(data.tailor)
    Object.assign(doc, fields(data, ['tailorText', 'template', 'latexText']))
    return { title, text: doc }
  })
}

function application(input) {
  const result = fields(record(input), applicationFields)
  if (result.link) {
    let url, decoded
    try {
      url = new URL(result.link)
      decoded = decodeURIComponent(result.link)
    } catch {
      throw new Error('Check the current job link before transferring.')
    }
    check(['https:', 'http:'].includes(url.protocol) && !url.username && !url.password)
    text(decoded, 8192)
  }
  return result
}

export function readPortable(raw) {
  if (typeof raw !== 'string') {
    record(raw)
    try { raw = JSON.stringify(raw) } catch { throw new Error('Expected a JSON profile.') }
  }
  check(typeof raw === 'string')
  checkSize(raw)
  let data
  try { data = JSON.parse(raw) } catch { throw new Error('The profile is not valid JSON.') }
  const { schemaVersion, revision, createdAt, updatedAt, updatedBy, profile, currentApplication } = record(data)
  check(data.format === format && schemaVersion === 1)
  check(Number.isSafeInteger(revision) && revision > 0 && revision < Number.MAX_SAFE_INTEGER)
  check(typeof updatedBy === 'string' && updatedBy.trim())
  for (const date of [createdAt, updatedAt]) check(typeof date === 'string' && Number.isFinite(Date.parse(date)))
  const username = text(record(profile).username, 256)
  check(username.trim())
  return {
    format, schemaVersion, revision,
    createdAt: new Date(createdAt).toISOString(), updatedAt: new Date(updatedAt).toISOString(), updatedBy: 'free-job-apps',
    profile: {
      username, bio: text(profile.bio), applySettings: settings(profile.applySettings),
      resumes: templates(profile.resumes), coverletters: templates(profile.coverletters),
    },
    currentApplication: application(currentApplication),
  }
}

export function writePortable(portable) {
  const data = readPortable(portable)
  data.revision++
  data.updatedAt = new Date().toISOString()
  const result = JSON.stringify(data)
  checkSize(result)
  return result
}

export function emptyPortable(name = 'My profile') {
  const now = new Date().toISOString()
  return readPortable({
    format, schemaVersion: 1, revision: 1, createdAt: now, updatedAt: now, updatedBy: 'free-job-apps',
    profile: { username: name, bio: '', applySettings: {}, resumes: [], coverletters: [] },
    currentApplication: {},
  })
}
