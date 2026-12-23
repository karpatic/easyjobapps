// Only public board references can cross the bridge. Parse the original
// authority and path exactly, without allowing URL normalization of either.
const greenhouse = ['job-boards.greenhouse.io', 'boards.greenhouse.io',
  'job-boards.eu.greenhouse.io', 'boards.eu.greenhouse.io']

export function postingRef(url) {
  if (typeof url !== 'string' || url.length > 8192 || /[\x00-\x20\x7f\\]/.test(url)) return null
  const parts = /^https:\/\/([^/?#]+)(\/[^?#]*)(?:\?([^#]*))?(?:#[\s\S]*)?$/i.exec(url)
  if (!parts) return null
  const [, host, path, query = ''] = parts
  if (query.split('&').length > 64) return null
  const params = new URLSearchParams(query)
  function single(key) {
    const all = params.getAll(key)
    return all.length === 1 ? all[0] : ''
  }
  let board, id
  if (greenhouse.includes(host.toLowerCase())) {
    const match = /^\/([^/]+)\/jobs\/([^/]+)\/?$/.exec(path)
    if (match) {
      board = match[1]
      id = match[2]
    } else if (path === '/embed/job_app') {
      board = single('for')
      id = single('token')
    }
  } else if (['storyblok.com', 'www.storyblok.com'].includes(host.toLowerCase()) && /^\/job\/?$/.test(path)) {
    board = 'storyblok'
    id = single('gh_jid')
  }
  if (!board || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(board) || !/^[1-9][0-9]{0,12}$/.test(id)) return null
  return { board, id }
}

const string = (value, max) => typeof value === 'string' && value.length <= max && value.trim()

// Keep just the review text. No rendered link or application fields.
export function postingText(job, ref) {
  const returned = postingRef(job?.link)
  if (!returned || returned.board !== ref.board || returned.id !== ref.id) throw Error('Posting mismatch')
  if (!string(job.text, 60000)) throw Error('Invalid description')
  return { ...postingSummary(job), text: job.text }
}

export function postingSummary(job) {
  const { companyName, jobTitle, location, questions, disclosures } = job
  if (!string(companyName, 300) || !string(jobTitle, 300) ||
      typeof location !== 'string' || location.length > 300 ||
      !Array.isArray(questions) || questions.length > 300 ||
      questions.some(q => !string(q?.label, 1000) || typeof q.required !== 'boolean' ||
        !['Text', 'Choice', 'Document'].includes(q.kind)) ||
      !Array.isArray(disclosures) || disclosures.length > 4 || disclosures.some(d => !string(d, 1000))) {
    throw Error('Invalid posting')
  }
  return { companyName, jobTitle, location, disclosures,
    questions: questions.map(({ label, required, kind }) => ({ label, required, kind })) }
}
