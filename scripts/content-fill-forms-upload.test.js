import assert from 'node:assert/strict'
import test from 'node:test'
import { Control, page } from './application-fixture.js'

const pdf = text => 'data:application/pdf;base64,' + btoa(text)

test('Apply uses the active copied career without an editable template, and skips an empty profile', async () => {
  for (const hasFacts of [true,false]) {
    const field = new Control('Resume/CV', '', 'file')
    const { apply, storage, context } = page([field])
    storage.postData.jobTitle = 'Tutor'
    const facts = [{ type:'work', title:'Tutor', achievements:['Taught math'] }]
    const requests = []
    context.chrome.runtime.sendMessage = async message => {
      requests.push(message)
      if (message.toAppAction === 'resumeCareer') return { career:hasFacts ? { facts, instruction:'Keep facts together.' } : null }
      if (message.url?.endsWith('/expanded.txt')) return { ok:true, content:'Default layout' }
      if (message.toAppAction === 'compileLocalPdf') return { ok:true, dataUrl:pdf('from career') }
      if (message.toSwAction === 'fetchData') return { ok:true, content:{ choices:[{ message:{ content:'---\nname: Jana\n---' } }] } }
    }
    context.FileReader = class {
      readAsDataURL() { this.result = pdf('from career'); this.onload() }
    }
    const result = await apply()
    assert.equal(requests[0].data.profileId, 'sample')
    assert.equal(requests[0].data.profileSession, 10)
    assert.equal(requests[0].data.posting.title, 'Tutor')
    if (hasFacts) {
      assert.equal(result.stage, 'complete')
      assert.match(requests[1].url, /expanded\.txt$/)
      const input = JSON.parse(JSON.parse(requests[2].options.body).messages[1].content)
      assert.deepEqual(input.careerHistory, facts)
      assert.equal(input.template, 'Default layout')
      assert.equal(await field.files[0].text(), 'from career')
    } else {
      assert.equal(requests.length, 1)
      assert.equal(result.stage, 'review')
      assert.equal(field.files, undefined)
    }
  }
})

test('Apply attaches a newly compiled resume and a saved cover letter with lowercase names and bubbling change events', async () => {
  const resume = new Control('Resume/CV', '', 'file')
  const letter = new Control('Cover letter', '', 'file')
  const { apply, storage, context } = page([resume, letter])
  storage.userData.editorData = { resume: { text: 'Sample skills', template: 'Advanced', latexText: 'Resume template' } }
  storage.postData.coverletter64 = pdf('provided letter')
  const yaml = '---\nname: Jana\n---'
  const sent = []
  context.chrome.runtime.sendMessage = async message => {
    sent.push(message)
    if (message.toSwAction === 'fetchData') return { ok: true, content: { choices: [{ message: { content: yaml } }] } }
    if (message.toAppAction === 'compileLocalPdf') return { ok: true, dataUrl: pdf('compiled resume') }
  }
  context.FileReader = class {
    async readAsDataURL(blob) {
      this.result = pdf(await blob.text())
      this.onload()
    }
  }
  const changes = []
  for (const field of [resume, letter]) {
    field.dispatchEvent = event => changes.push([field.name, event.type, event.bubbles, field.files.length])
  }

  const result = await apply()
  assert.equal(result.stage, 'complete')
  assert.equal(result.filled, 2)
  assert.deepEqual(changes, [['Resume/CV', 'change', true, 1], ['Cover letter', 'change', true, 1]])
  for (const [field, name, text] of [[resume, 'resume.pdf', 'compiled resume'], [letter, 'coverletter.pdf', 'provided letter']]) {
    const [file] = field.files
    assert.ok(file instanceof File)
    assert.equal(file.name, name)
    assert.equal(file.type, 'application/pdf')
    assert.equal(await file.text(), text)
  }
  assert.deepEqual(sent.map(m => m.toSwAction || m.toAppAction), ['resumeCareer', 'fetchData', 'compileLocalPdf', 'handleAutoApply'])
  assert.equal(sent[2].data.text, yaml)
  assert.equal(sent[3].data.type, 'resume')
  assert.equal(sent[3].data.base64EncodedData, pdf('compiled resume'))
  assert.equal(storage.postData.coverletter64, pdf('provided letter'))
})

// Advance the widget's clock at the page's actual timer boundaries. The file
// stays selected even if the site never acknowledges it or rejects it later.
function rippling(acceptance) {
  const resume = new Control('Resume', '', 'file')
  resume.required = true
  let elapsed = 0
  const observed = new Set()
  const wrapper = {
    get innerText() {
      const text = acceptance(elapsed)
      if (text && resume.files?.length) observed.add(elapsed)
      return text
    },
    get textContent() { return this.innerText },
    querySelector: () => null,
    getAttribute: () => null,
    checkVisibility: () => true,
  }
  resume.closest = selector => selector.includes('.field-wrapper') ? wrapper : null
  resume.parentElement = wrapper
  const { apply, storage, context, document, form } = page([resume], { url: 'https://ats.rippling.com/sample/apply' })
  document.querySelector = selector => selector === 'form#application-form' ? form : null
  storage.postData.resume64 = pdf('resume')
  context.setTimeout = (fn, ms) => {
    elapsed += ms
    queueMicrotask(fn)
  }
  return { apply, resume, observed, elapsed: () => elapsed }
}

test('Rippling waits for a delayed filename to remain visible after file selection', async () => {
  const { apply, resume, observed } = rippling(ms => ms >= 450 ? 'Attached resume.pdf' : '')
  const result = await apply()
  assert.equal(result.stage, 'complete')
  assert.equal(result.filled, 1)
  assert.deepEqual(resume.events, ['change'])
  assert.equal(resume.files[0].name, 'resume.pdf')
  assert.ok(observed.size >= 3, 'acceptance must survive repeated checks after the delay')
})

test('Rippling accepts a stable visible file count only after separate observations', async () => {
  const { apply, observed } = rippling(() => '1 file selected')
  const result = await apply()
  assert.equal(result.stage, 'complete')
  assert.equal(result.filled, 1)
  assert.ok(observed.size >= 3)
  assert.ok(Math.max(...observed) - Math.min(...observed) >= 300)
})

test('Rippling hands an unconfirmed or unstable selection back for review even with a live FileList', async () => {
  for (const [scenario, acceptance] of [
    ['empty', () => ''],
    ['transient', ms => ms <= 300 ? 'resume.pdf' : ''],
    ['intermittent', ms => ms % 450 ? 'resume.pdf' : ''],
    ['rejected', () => 'resume.pdf upload failed'],
    ['unrelated filename', () => 'portfolio.pdf'],
  ]) {
    const { apply, resume, elapsed } = rippling(acceptance)
    const result = await apply()
    assert.equal(resume.files.length, 1, scenario)
    assert.deepEqual(resume.events, ['change'], scenario)
    assert.equal(result.stage, 'review', scenario)
    assert.equal(result.filled, 0, scenario)
    assert.equal(result.review.site, 'Rippling')
    assert.equal(result.review.fields.length, 1)
    assert.equal(result.review.fields[0].label, 'Resume')
    assert.equal(result.review.fields[0].editable, false)
    assert.ok(elapsed() <= 4000, 'verification should time out')
    const selected = resume.files[0]
    assert.equal((await apply()).stage, 'review', 'retry must not claim the same unconfirmed file')
    assert.equal(resume.files[0], selected)
    assert.deepEqual(resume.events, ['change'], 'retry must leave the file alone')
  }
})

test('A React-controlled required email receives the native setter and bubbling input before change', async () => {
  const email = 'candidate@example.invalid'
  const field = new Control('Email', '', 'email')
  field.required = true
  field.validity = { get valid() { return field.value.includes('@') } }
  let tracked = ''
  let registered = ''
  // A framework-installed property updates its tracker on direct assignment.
  // The input event only registers a value when it differs from that tracker.
  Object.defineProperty(field, 'value', {
    get() { return this.current },
    set(value) { this.current = tracked = value },
  })
  const events = []
  field.dispatchEvent = event => {
    events.push([event.type, event.bubbles])
    if (event.type === 'input' && field.value !== tracked) registered = tracked = field.value
  }
  field.value = email
  field.dispatchEvent(new Event('input', { bubbles: true }))
  assert.equal(registered, '')
  field.value = ''
  assert.equal(field.validity.valid, false)
  events.length = 0
  const { apply } = page([field], { answers: [{ id: 'field_1', value: email }] })
  const result = await apply()
  assert.equal(result.stage, 'complete')
  assert.equal(result.filled, 1)
  assert.equal(registered, email)
  assert.equal(field.validity.valid, true)
  assert.equal(field.value, email)
  assert.deepEqual(events, [['input', true], ['change', true]])
})

test('Ashby sponsorship choices stay manual even when a model supplies a Yes/No button selector', async () => {
  const question = new Control('Will you require visa sponsorship?', '', 'checkbox')
  question.required = true
  question.checked = false
  const first = new Control('First name')
  const { apply, review, calls, document, form } = page([question, first], {
    url: 'https://jobs.ashbyhq.com/example/role/application',
    answers: [{ id: 'field_1', value: 'No', selector: '#no' }, { id: 'field_2', value: 'Jana' }],
  })
  let clicks = 0
  const button = { click() { clicks++ } }
  question.click = button.click
  document.querySelector = selector => selector === '#no' ? button : selector.includes('#form') ? form : null
  const result = await apply()
  assert.equal(result.stage, 'review')
  assert.equal(result.review.site, 'Ashby')
  assert.equal(first.value, 'Jana')
  assert.equal(calls.length, 1)
  assert.doesNotMatch(JSON.stringify(calls), /sponsorship/)
  const [field] = result.review.fields
  assert.equal(field.label, question.name)
  assert.equal(field.editable, false)
  assert.equal((await review(result.review, { fieldId: field.id, value: 'No' })).ok, false)
  assert.equal(clicks, 0)
  assert.equal(question.checked, false)
  assert.deepEqual(question.events, [])
})

test('An inferred office preference stays blank until the applicant approves an answer in review', async () => {
  const office = new Control('Preferred office location')
  const { apply, review } = page([office], { answers: [{ id: 'field_1', value: 'Remote', source: 'inferred' }] })
  const result = await apply()
  assert.equal(result.stage, 'review')
  assert.equal(result.filled, 0)
  const [field] = result.review.fields
  assert.equal(field.editable, true)
  assert.equal((await review(result.review, { fieldId: field.id, action: 'show' })).ok, true)
  assert.equal(office.located, true)
  assert.equal(office.value, '')
  assert.deepEqual(office.events, [])
  assert.equal((await review(result.review, { fieldId: field.id, value: 'Hybrid' })).ok, true)
  assert.equal((await review(result.review, { fieldId: field.id, value: 'Remote' })).ok, false)
  assert.equal(office.value, 'Hybrid')
  assert.deepEqual(office.events, ['input', 'change'])
})
