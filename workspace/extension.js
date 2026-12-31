// Opt-in, local copies between the standalone extension and Workspace. The adapter
// never transfers provider settings, folder access, bot credentials or active drafts.
import { makeChange } from './merge.js'

export function isExtension() {
  return (
    globalThis.location?.protocol === 'chrome-extension:' &&
    !!globalThis.chrome?.runtime?.id &&
    !!globalThis.chrome?.storage?.local
  )
}

async function extension() {
  if (!isExtension()) throw new Error('Open Workspace from the Free Job Apps extension first.')
  const load = (path) => import(chrome.runtime.getURL(path))
  const [profile, tables, { validateTransferText }, { jobLink }] = await Promise.all([
    load('client/profile_storage.js'),
    load('client/table.js'),
    load('miniapp/portable.js'),
    load('shared/job_transfer.js'),
  ])
  return { ...profile, ...tables, validateTransferText, jobLink, storage: chrome.storage.local }
}

async function registry({ storage, PROFILES_KEY }) {
  const profiles = (await storage.get(PROFILES_KEY))[PROFILES_KEY] ?? []
  if (!Array.isArray(profiles) || profiles.some((p) => typeof p?.id !== 'string' || !p.id || typeof p.name !== 'string')) {
    throw new Error('Check the profile list in the side panel first.')
  }
  return profiles
}

export async function readProfiles({ forLink = false } = {}) {
  const ext = await extension()
  return (await registry(ext)).map(({ id, name, createdAt }, index) => {
    const target = forLink ? { id, createdAt: createdAt || '' } : { id }
    try {
      return { ...target, label: ext.validateTransferText(name, forLink ? 256 : 100) }
    } catch {
      if (forLink) return null
      return { id, label: 'Local profile ' + (index + 1) }
    }
  }).filter(Boolean)
}

// Keep the existing SQL schema and one transaction for the three related tables.
// A linked job only needs the employer and posting tables.
async function tables(ext, id, write, operation, jobOnly = false) {
  const connection = await ext.openDatabase()
  try {
    return await new Promise((resolve, reject) => {
      const tx = connection.transaction('store', write ? 'readwrite' : 'readonly')
      const store = tx.objectStore('store')
      const keys = jobOnly ? ['companies', 'posts'] : ['userinfo', 'companies', 'posts']
      const files = ext.workspaceDocumentsKey(id)
      const documents = jobOnly ? null : store.get(files)
      const requests = keys.map((key) => store.get(key))
      let result, failure
      tx.onabort = () => reject(failure || new Error('Cannot access the extension database. Check storage space.'))
      tx.oncomplete = () => resolve(result)
      requests.at(-1).onsuccess = () => {
        try {
          const data = { documents: documents?.result || {} }
          for (const [i, key] of keys.entries()) {
            let table
            try {
              table = JSON.parse(requests[i].result)
            } catch {}
            if (!Array.isArray(table?.records) || !table.schema?.user_id || !table.schema.id?.primaryKey) {
              throw new Error('Open the extension side panel to initialize its local database.')
            }
            data[key] = table
          }
          result = operation(data)
          if (write && !result?.duplicate) {
            for (const key of keys) store.put(JSON.stringify(data[key]), key)
            if (documents && Object.keys(data.documents).length) store.put(data.documents, files)
            else if (documents?.result) store.delete(files)
          }
        } catch (error) {
          failure = error
          tx.abort()
        }
      }
    })
  } finally {
    connection.close()
  }
}

const prefixes = { resumetemplates: 'Resume · ', coverlettertemplates: 'Cover letter · ' }
const collections = ['fields', 'skills', 'applications', 'documents']

// Existing profiles use plain text with one labeled value per line. Keep
// everything else verbatim, including unfamiliar headings and repeated fields.
function splitBio(bio) {
  const values = new Map(),
    remaining = []
  for (const line of bio.split(/\r?\n/)) {
    const match =
      /^(first name|middle name|last name|full name|name|email(?: address)?|phone|city|state|country|location|salary preference):[ \t]*(.+)$/i.exec(
        line,
      )
    const key = match?.[1].toLowerCase()
    if (key && !values.has(key) && match[2].trim()) values.set(key, match[2].trim())
    else remaining.push(line)
  }
  const result = {}
  const collect = (key, labels, separator) => {
    const text = labels
      .map((label) => values.get(label))
      .filter(Boolean)
      .join(separator)
    if (text) result[key] = text
  }
  collect('name', ['full name', 'name', 'first name', 'middle name', 'last name'], ' ')
  collect('email', ['email address', 'email'], ', ')
  collect('phone', ['phone'], '')
  collect('location', ['location', 'city', 'state', 'country'], ', ')
  collect('salary', ['salary preference'], '')
  if (remaining.length) result.bio = remaining.join('\n')
  return result
}

function contactBlock({ fields, skills }) {
  const lines = Object.entries(fields).map(([key, text]) => key + ': ' + text)
  if (Object.keys(skills).length) lines.push('Skills: ' + Object.values(skills).join(', '))
  return lines.length ? lines.join('\n') + '\n\n' : ''
}

function jobUrl(ext, raw) {
  if (!raw) return ''
  try {
    const url = new URL(raw)
    url.hash = ''
    if (!/^\?gh_jid=\d+$/.test(url.search)) url.search = ''
    return ext.validateTransferText(ext.jobLink(url.href))
  } catch {
    return '' // A private link is never needed to retain the job title and notes.
  }
}

// Treat both the old database and incoming peer data as untrusted. Reconstruct
// the four portable collections and never copy raw SQL rows or provider settings.
function sanitized(ext, input) {
  const result = {}
  for (const collection of collections) {
    result[collection] = Object.fromEntries(
      Object.entries(input[collection] || {}).map(([key, source]) => {
        ext.validateTransferText(key, 512)
        let value = source
        if (collection === 'documents') {
          ext.validateTransferText(source.name, 255)
          value = { name: source.name, mime: source.mime, data: source.data }
        } else if (collection === 'applications') {
          value = { url: jobUrl(ext, source.url) }
          for (const name of ['company', 'title', 'status', 'notes']) {
            value[name] = ext.validateTransferText(source[name] ?? '')
          }
        } else {
          ext.validateTransferText(source)
        }
        const change = makeChange([], {
          profile: 'copy',
          actor: 'copy',
          device: 'copy',
          kind: 'set',
          collection,
          key,
          value,
        })
        return [change.key, change.value]
      }),
    )
  }
  return result
}

function snapshot(ext, data, id) {
  const rows = data.userinfo.records.filter((row) => row.user_id === id)
  const result = { fields: {}, skills: {}, applications: {}, documents: data.documents }
  const bio = rows.find((row) => row.label === 'bio')?.text || ''
  const contact = rows.find((row) => row.label === 'workspaceContact')?.text
  // Do not resurrect contact fields subsequently edited or removed in the panel.
  const prefix = contact && contactBlock(contact)
  if (prefix && bio.startsWith(prefix)) {
    result.fields = { ...contact.fields }
    result.skills = contact.skills
    result.fields.bio = bio.slice(prefix.length)
  } else if (bio) result.fields = splitBio(bio)

  // Editing the panel bio must never remove any independent career entries.
  const career = rows.find((row) => row.label === 'workspaceCareer')?.text
  for (const [key, text] of Object.entries(career || {})) {
    if (key.startsWith('careerItem:')) result.fields[key] = text
  }

  for (const row of rows) {
    if (!Object.hasOwn(prefixes, row.label)) continue
    let content = row.text
    if (typeof content === 'string') {
      try {
        content = JSON.parse(content)
      } catch {}
    }
    const text = typeof content === 'object' ? content?.text : row.text
    if (typeof text === 'string') result.fields[prefixes[row.label] + row.title] = text
  }
  const companies = new Map(
    data.companies.records.filter((row) => row.user_id === id).map((row) => [row.id, row.companyName]),
  )
  for (const row of data.posts.records.filter((row) => row.user_id === id)) {
    result.applications['post-' + row.id] = {
      company: companies.get(row.company_id) || '',
      title: row.jobTitle || '',
      url: row.link,
      notes: row.text || '',
      status: row.meta?.workspaceStatus || String(row.status ?? ''),
    }
  }
  return sanitized(ext, result)
}

export async function readProfile(id) {
  const ext = await extension()
  return ext.withProfileRegistry(async () => {
    if (!(await registry(ext)).some((profile) => profile.id === id)) throw new Error('Choose an existing profile.')
    return ext.withTableLock(() => tables(ext, id, false, (data) => snapshot(ext, data, id)))
  })
}

// A link lives in the local checkpoint, outside the shared log. Names are
// only for confirmation. Never resolve a missing applicant by name or focus.
async function checkTarget(ext, profiles, p, target) {
  if (p?.mode !== 'local' || p.role !== 'owner' || !target?.id ||
      profiles.some(other => other.id !== p.id && other.preferences?.extension?.id === target.id))
    throw Error('Choose a local applicant and a side panel profile that is not linked elsewhere.')
  const matches = (await registry(ext)).filter(row => row.id === target.id)
  const row = matches[0]
  if (matches.length !== 1 || !row.createdAt || row.createdAt !== target.createdAt || row.name !== target.label)
    throw Error('The side panel profile changed. Check its name and link it again.')
}

export async function linkProfile(profiles, p, target) {
  const ext = await extension()
  if (p.preferences?.extension) throw Error('Unlink the existing side panel profile first.')
  return ext.withProfileRegistry(async () => {
    await checkTarget(ext, profiles, p, target)
    const { id, label, createdAt } = target
    return { id, label, createdAt, workspaceId: p.id, linkId: crypto.randomUUID() }
  })
}

export async function transferJob(profiles, p, linkId, jobId, job) {
  const ext = await extension()
  const target = p.preferences?.extension
  if (!linkId || target?.linkId !== linkId || target.workspaceId !== p.id)
    throw Error('The linked applicant changed. Check the profile and try again.')
  const url = ext.validateTransferText(ext.jobLink(job.url))
  const { company, title, notes } = sanitized(ext, { applications: { [jobId]: job } }).applications[jobId]
  if (!company.trim() || !title.trim()) throw Error('Save the employer and job title first.')
  const id = target.id
  return ext.withProfileRegistry(async () => {
    await checkTarget(ext, profiles, p, target)
    return ext.withTableLock(() => tables(ext, id, true, data => {
      if (!data.posts.schema.meta) throw Error('Update the side panel before transferring jobs.')
      for (const row of data.posts.records) {
        const prior = globalThis.workspaceJobRequest(row)
        if (prior?.workspaceId === p.id && prior.jobId === jobId) {
          if (row.user_id !== id || prior.profileId !== id || row.link !== url)
            throw Error('This job already has a different applicant or link. Check the original job in the side panel.')
          return { duplicate: true, requestId: prior.requestId }
        }
        if (row.user_id === id && jobUrl(ext, row.link) === url) return { duplicate: true }
      }
      const db = new ext.SQLDatabase()
      const employer = data.companies.records.find(row => row.user_id === id && row.companyName === company)
        || db.appendRecord(data.companies, ['user_id', 'companyName'], [id, company])
      const request = { workspaceId: p.id, profileId: id, jobId, requestId: crypto.randomUUID() }
      db.appendRecord(data.posts, ['user_id', 'company_id', 'jobTitle', 'link', 'text', 'meta'],
        [id, employer.id, title, url, notes, JSON.stringify({ workspaceRequest: request })])
      return { requestId: request.requestId }
    }, true))
  })
}

function appendCopy(ext, data, id, source) {
  if (
    Object.keys(data.documents).length ||
    [data.userinfo, data.companies, data.posts].some((table) => table.records.some((row) => row.user_id === id))
  )
    throw new Error('Profile ID already exists.')
  const db = new ext.SQLDatabase()
  const insert = (table, row) =>
    db.appendRecord(data[table], [...Object.keys(row), 'user_id'], [...Object.values(row), id])
  const info = (label, title, text) => insert('userinfo', { label, title, text })
  const contact = { fields: {}, skills: source.skills }
  const career = {}
  const editorData = {}
  for (const [key, text] of Object.entries(source.fields)) {
    if (key === 'bio') continue
    if (key.startsWith('careerItem:')) {
      career[key] = text
      continue
    }
    const type = Object.keys(prefixes).find((type) => key.startsWith(prefixes[type]))
    if (!type) {
      contact.fields[key] = text
      continue
    }
    const title = key.slice(prefixes[type].length).trim()
    if (!title) throw new Error('Give each editable template a title first.')
    const row = info(type, title, '')
    const template = { id: row.id, title, text, file: '', template: 'Expanded', tailorText: '', latexText: '' }
    data.userinfo.records.at(-1).text = JSON.stringify(template)
    editorData[type === 'resumetemplates' ? 'resume' : 'coverletter'] ??= template
  }
  const prefix = contactBlock(contact)
  if (prefix) info('workspaceContact', 'Contact', contact)
  if (Object.keys(career).length) info('workspaceCareer', 'Career history', career)
  info('bio', 'bio', prefix + (source.fields.bio || ''))
  // PDFs stay separate from templates. Copying a profile never attaches a file to a form.
  data.documents = source.documents
  const companies = new Map()
  for (const job of Object.values(source.applications)) {
    if (!companies.has(job.company))
      companies.set(job.company, insert('companies', { companyName: job.company }).id)
    insert('posts', {
      company_id: companies.get(job.company),
      jobTitle: job.title,
      link: job.url,
      text: job.notes,
      meta: { workspaceStatus: job.status },
    })
  }
  return editorData
}

export async function writeProfile(label, source) {
  const ext = await extension()
  const name = ext.validateTransferText(label, 256).trim()
  if (!name) throw new Error('Give the new profile a name.')
  const clean = sanitized(ext, source)
  return ext.withProfileRegistry(async () => {
    const profiles = await registry(ext)
    if (!profiles.length) throw new Error('Open the side panel first to initialize your default profile.')
    const names = new Set(profiles.map((p) => p.name))
    let copy = name
    for (let n = 2; names.has(copy); n++) copy = name.slice(0, 240) + ' (' + n + ')'
    const id = 'profile-' + crypto.randomUUID()
    if (profiles.some((profile) => profile.id === id)) throw new Error('Profile ID already exists.')
    const now = new Date().toISOString()
    const profile = { id, name: copy, createdAt: now, updatedAt: now, legacyProfile: false }
    return ext.withTableLock(async () => {
      const editorData = await tables(ext, id, true, (data) => appendCopy(ext, data, id, clean))
      try {
        await ext.storage.set({
          [ext.PROFILES_KEY]: [...profiles, profile],
          [ext.scopedProfileStorageKey(id, 'userData')]: ext.profileUserData(profile, { editorData }),
          [ext.scopedProfileStorageKey(id, 'postData')]: {},
        })
      } catch {
        // A Chrome storage quota error must not leave an applicant hidden in SQL.
        await tables(ext, id, true, (data) => {
          data.documents = {}
          for (const table of [data.userinfo, data.companies, data.posts]) {
            table.records = table.records.filter((row) => row.user_id !== id)
          }
        })
        throw new Error('The copy could not be saved. Check Chrome storage space.')
      }
      return { id, label: copy }
    })
  })
}
