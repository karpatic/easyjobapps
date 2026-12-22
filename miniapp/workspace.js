import { emptyPortable, readPortable, writePortable } from './portable.js'

export const stages = ['Saved', 'Applied', 'Interview', 'Offer', 'Closed']
export const categories = { resumes: 'Resume', coverletters: 'Cover letter' }
export const services = {
  fit: { label: 'Check job fit', price: 5, icon: 'scan', detail: 'Compare your experience with the posting.', method: 'This preview compares keywords on this device.' },
  letter: { label: 'Draft cover letter', price: 10, icon: 'pen', detail: 'Get an editable first draft for this role.', method: 'This preview fills a template on this device.' },
}
export const jobTitle = job => job.jobTitle || job.job_title || 'Untitled role'
export const company = job => job.companyName || job.company_name || 'Company name missing'
export const template = (title, text) => ({ title, text: { title, text } })
export const titles = profile => Object.keys(categories).flatMap(type =>
  profile[type].map((doc, index) => ({ ...doc, type, index })))

export function workspace(source, sample = false) {
  const { currentApplication, ...data } = readPortable(source)
  const jobs = Object.keys(currentApplication).some(k => currentApplication[k])
    ? [{ details: currentApplication, stage: 'Saved' }] : []
  return { data, jobs, sample }
}

export function transfer(space, { includeJob = true } = {}) {
  const currentApplication = includeJob ? space.jobs[0]?.details : null
  return writePortable({ ...space.data, currentApplication: currentApplication || {} })
}

export function sampleWorkspace() {
  const source = emptyPortable('Maya Chen')
  source.profile.bio = 'I’m a product designer who makes complicated workflows feel simple. I’ve spent four years building accessible tools for small teams.'
  source.profile.resumes = [template('Product design resume',
    'Maya Chen | Product designer\n\nStudio North · 2022 to present\nLed user research for a planning tool. Built accessible prototypes in Figma and partnered with engineering to launch a shared design system.\n\nSkills\nInteraction design, interviews, prototyping, Figma, accessibility and analytics.')]
  source.profile.coverletters = [template('General introduction', 'Dear hiring team,\n\n' + source.profile.bio + '\n\nI’d love to hear more about the problems your team is solving.\n\nBest,\nMaya Chen')]
  const space = workspace(source, true)
  space.jobs = [
    ['Product Designer', 'Orbit Labs', 'Saved', 'Design accessible workflows for growing teams. We value Figma, prototyping, user research, design systems, workshop facilitation and collaboration with engineering.'],
    ['UX Designer', 'Fern Studio', 'Interview', 'Lead interviews and user research. Build mobile prototypes and run usability tests for a new learning platform.'],
    ['Design Systems Lead', 'Forma', 'Applied', 'Lead a design system team. Work closely with engineering to improve accessibility and build a component library in Figma.'],
  ].map(([jobTitle, companyName, stage, text]) => ({ details: { jobTitle, companyName, text }, stage }))
  return space
}

// Demo results have no network side effects. Prices are illustrative only.
export function compare(jobText, evidence) {
  const ignore = new Set('will have this that with from their your about they role what into need work value team teams growing looking able join must using more such should including years'.split(' '))
  const words = s => new Set((s.toLocaleLowerCase().match(/[\p{L}\p{N}+#]{3,}/gu) || []).filter(w => !ignore.has(w)))
  const known = words(evidence)
  const terms = Array.from(words(jobText))
  return {
    found: terms.filter(w => known.has(w)).slice(0, 12),
    review: terms.filter(w => !known.has(w)).slice(0, 12),
  }
}

export function letter(job, profile, resume) {
  const intro = profile.bio.trim() || '[Introduce yourself and describe your relevant experience.]'
  const matched = compare(job.text || '', intro + ' ' + resume).found
  const prompt = matched.length
    ? '[Give an example related to one of these terms from the posting (' + matched.slice(0, 4).join(', ') + '). What changed because of your work?]'
    : '[Describe a project that relates to this role and the result you achieved.]'
  return 'Dear ' + company(job) + ' hiring team,\n\nI’m applying for the ' + jobTitle(job) + ' position. ' + intro +
    '\n\n' + prompt + '\n\nI’d welcome the chance to discuss how I could contribute to your team.\n\nBest,\n' + profile.username
}
