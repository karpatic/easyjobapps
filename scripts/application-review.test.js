import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const scripts = JSON.parse(readFileSync('manifest.json', 'utf8')).content_scripts[0].js
const base = 'https://models.example.invalid/example/v1'

// Use prototype setters like real form controls. The scripts dispatch events
// through these controls rather than returning a list of proposed DOM actions.
class Control {
  constructor(name, value = '', type = 'text') {
    Object.assign(this, {
      name, id: name, type, tagName: type === 'select' ? 'SELECT' : 'INPUT',
      dataset: {}, isConnected: true, validity: { valid: true }, events: [], value,
    })
  }
  get value() { return this.current }
  set value(value) { this.current = value }
  get selectedOptions() { return this.options.filter(option => option.value === this.value) }
  getAttribute(name) { return name === 'aria-label' ? this.name : null }
  matches() { return false }
  closest() { return null }
  checkVisibility() { return true }
  dispatchEvent(event) { this.events.push(event.type) }
  scrollIntoView() { this.located = true }
}

class Transfer {
  files = []
  items = { add: file => this.files.push(file) }
}

function page(fields, { answers = [], status = 200, url = 'https://jobs.example.invalid/application' } = {}) {
  const form = {
    id: 'application', querySelector: () => null, querySelectorAll: () => fields,
    matches: () => false, getAttribute: () => null,
  }
  for (const field of fields) field.form = form
  const document = {
    title: 'Job application', body: { appendChild() {} },
    querySelector: () => null, querySelectorAll: () => [form], getElementById: () => null,
    createElement: () => ({ style: {}, setAttribute() {}, remove() {} }),
  }
  const localAI = {
    base, key: 'fixture-custom-key',
    models: { order: ['documents', 'writer'], primary: { forms: 'writer', docs: 'documents' } },
  }
  const storage = {
    freeJobAppsActiveProfileId: 'sample',
    userData: {
      profileId: 'sample', bio: [{ text: 'First name Jana' }],
      openaikey: [{ text: 'fixture-cloud-key' }],
      applySettings: [{ text: JSON.stringify({ localAI }) }],
    },
    postData: { text: 'Job posting fixture' },
  }
  const calls = []
  let listener
  const chrome = {
    storage: { local: { get: async key => ({ [key]: storage[key] }) } },
    runtime: {
      id: 'fixture',
      onMessage: { addListener(fn) { listener = fn } },
      async sendMessage(message) {
        if (message.toSwAction !== 'fetchData') return
        calls.push(message)
        if (status !== 200) return { ok: false, status }
        return { ok: true, content: { choices: [{ message: { content: JSON.stringify({ answers }) } }] } }
      },
    },
  }
  const location = new URL(url)
  const context = vm.createContext({
    chrome, document, location, URL, URLSearchParams, crypto, Event, Blob, File, atob,
    DataTransfer: Transfer, setTimeout: fn => queueMicrotask(fn),
  })
  context.window = context
  for (const filename of scripts) vm.runInContext(readFileSync(filename, 'utf8'), context, { filename })

  const send = (toContentAction, data) => new Promise(resolve => {
    assert.equal(listener({ toContentAction, data }, { id: chrome.runtime.id }, resolve), true)
  })
  const apply = () => send('apply', { profileSession: 10 })
  const review = (state, data) => send('reviewField', {
    reviewId: state.id, profileId: 'sample', profileSession: 10, action: 'fill', ...data,
  })
  return { apply, review, send, storage, calls, location, document, context, form }
}

test('Load Job uses a tenant description or a generic fallback and strips private query parameters', async () => {
  for (const [host, site] of [['team.bamboohr.com', 'BambooHR'], ['fakebamboohr.com', undefined]]) {
    const { send, context, document } = page([], { url: 'https://' + host + '/job?jk=123&token=private' })
    const description = 'Role responsibilities and qualifications for a sample engineer position. '.repeat(2)
    const section = { cloneNode: () => ({ textContent: description, querySelectorAll: () => [] }) }
    document.querySelectorAll = selector => selector === 'main#micro-container2' ? [section] : []
    document.body = section
    const result = await send('getPost', { profileId: 'sample' })
    assert.equal(context.jobPage.site, site)
    assert.equal(result.needsCleaning, !site)
    assert.ok(result.text.startsWith('https://' + host + '/job?jk=123\n'))
    assert.ok(result.text.includes(description.trim()))
    assert.doesNotMatch(result.text, /token|private/)
  }
})

test('Apply uses the selected HTTPS form model and only sends unanswered editable questions', async () => {
  const fields = ['First name', 'Veteran status', 'Favorite project'].map(name => new Control(name))
  fields.push(new Control('City', 'Baltimore'))
  const { apply, calls } = page(fields, { answers: [
    { id: 'field_1', value: 'Jana', selector: '#City' },
    { id: 'field_2', value: 'inferred sensitive choice' },
    { id: 'unknown', value: 'ignore', selector: '#submit' },
  ] })
  const result = await apply()
  assert.equal(result.stage, 'review')
  assert.equal(result.filled, 1)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, base + '/chat/completions')
  assert.equal(calls[0].profileId, 'sample')
  assert.doesNotMatch(JSON.stringify(calls), /fixture-custom-key|fixture-cloud-key|Baltimore|Veteran status/)
  const body = JSON.parse(calls[0].options.body)
  assert.equal(body.model, 'writer')
  const { questions } = JSON.parse(body.messages[1].content)
  assert.deepEqual(questions.map(field => field.label), ['First name', 'Favorite project'])
  for (const field of questions) assert.deepEqual(Object.keys(field).sort(), ['editable', 'id', 'kind', 'label', 'options', 'required'])
  assert.deepEqual(fields.map(field => field.value), ['Jana', '', '', 'Baltimore'])
  assert.deepEqual(fields[0].events, ['input', 'change'])
})

test('Sensitive questions can be located but must be answered on the original page', async () => {
  const fields = ['Veteran status', 'Work authorization', 'Consent to text messages', 'Salary'].map(name => new Control(name))
  const { apply, review, calls } = page(fields)
  const result = await apply()
  assert.equal(result.stage, 'review')
  assert.equal(result.review.fields.length, fields.length)
  for (const [i, field] of result.review.fields.entries()) {
    assert.equal(field.editable, false)
    const target = { fieldId: field.id, value: 'Yes' }
    assert.equal((await review(result.review, { ...target, action: 'show' })).ok, true)
    assert.equal(fields[i].located, true)
    assert.equal((await review(result.review, target)).ok, false)
    assert.equal(fields[i].value, '')
    assert.deepEqual(fields[i].events, [])
  }
  assert.equal(calls.length, 0)
})

test('Review only fills a still-empty field in the originating page, profile and session', async () => {
  const field = new Control('Favorite project')
  const { apply, review, location, storage } = page([field])
  const state = (await apply()).review
  const fill = overrides => review(state, { fieldId: state.fields[0].id, value: 'Demo', ...overrides })
  for (const change of [{ reviewId: 'other' }, { profileId: 'other' }, { profileSession: 11 }, { fieldId: 'other' }]) {
    assert.equal((await fill(change)).ok, false)
  }
  for (const [target, key, changed] of [
    [storage, 'freeJobAppsActiveProfileId', 'other'], [location, 'pathname', '/other'],
    [field, 'name', 'Updated question'], [field, 'isConnected', false], [field, 'value', 'User answer'],
  ]) {
    const original = target[key]
    target[key] = changed
    assert.equal((await fill()).ok, false)
    assert.equal(target[key], changed)
    target[key] = original
  }
  assert.deepEqual(field.events, [])
  assert.equal((await fill()).ok, true)
  assert.equal(field.value, 'Demo')
  assert.deepEqual(field.events, ['input', 'change'])
  field.value = ''
  assert.equal((await fill()).ok, false)
})

test('Provider failures retry only that provider and return unanswered fields for review', async () => {
  for (const [status, expected] of [[401, ['writer']], [503, ['writer', 'documents']]]) {
    const field = new Control('First name')
    const { apply, calls } = page([field], { status })
    const result = await apply()
    assert.equal(result.stage, 'review')
    assert.equal(result.review.fields[0].editable, true)
    assert.equal(field.value, '')
    assert.deepEqual(calls.map(call => JSON.parse(call.options.body).model), expected)
    assert.ok(calls.every(call => call.url === base + '/chat/completions'))
  }
})

test('A verification page stops Apply before model calls or edits', async () => {
  const field = new Control('First name')
  const { apply, calls, document } = page([field])
  document.title = 'Verify you are human'
  assert.equal((await apply()).stage, 'blocked')
  assert.equal(calls.length, 0)
  assert.deepEqual(field.events, [])
})

test('An embedded application with no accessible form asks the user to open the original site', async () => {
  const { apply, calls, document } = page([])
  document.querySelector = selector => selector.includes('iframe') ? {} : null
  const result = await apply()
  assert.equal(result.stage, 'review')
  assert.match(result.message, /embedded application.*original site/i)
  assert.equal(calls.length, 0)
})

test('Apply handles a delayed Ashby form and selects only exact enabled option labels', async () => {
  const field = new Control('Preferred city', '0', 'select')
  field.options = [
    { value: '0', label: 'Select...', text: 'Select...' },
    { value: '1', label: 'Annapolis', text: 'Annapolis' },
    { value: '2', label: 'Boston', text: 'Boston', disabled: true },
  ]
  const { apply, review, document, form, context } = page([field], {
    url: 'https://jobs.ashbyhq.com/sample/application',
    answers: [{ id: 'field_1', value: 'Boston' }],
  })
  let mounted = false
  document.querySelector = selector => mounted && selector.includes('#form') ? form : null
  document.querySelectorAll = () => []
  document.body = form
  const controls = form.querySelectorAll
  form.querySelectorAll = selector => mounted ? controls(selector) : []
  context.delay = async () => { mounted = true }
  const result = await apply()
  assert.equal(result.stage, 'review')
  assert.equal(result.review.site, 'Ashby')
  assert.equal(field.value, '0')
  const choose = value => review(result.review, { fieldId: result.review.fields[0].id, value })
  assert.equal((await choose('1')).ok, false)
  assert.equal((await choose('Annapolis')).ok, true)
  assert.equal(field.value, '1')
  assert.deepEqual(field.events, ['input', 'change'])
})

test('Apply attaches cached documents by semantic label without sending them to the model', async () => {
  const resume = new Control('Resume/CV', '', 'file')
  const letter = new Control('Cover letter', '', 'file')
  const { storage, apply, calls } = page([resume, letter])
  storage.postData.resume64 = 'data:application/pdf;base64,' + btoa('fixture resume')
  storage.postData.coverletter64 = 'data:application/pdf;base64,' + btoa('fixture letter')
  const result = await apply()
  assert.equal(result.stage, 'complete')
  assert.equal(result.filled, 2)
  for (const [field, name, contents] of [
    [resume, 'resume.pdf', 'fixture resume'], [letter, 'coverletter.pdf', 'fixture letter'],
  ]) {
    assert.equal(field.files[0].name, name)
    assert.equal(field.files[0].type, 'application/pdf')
    assert.equal(await field.files[0].text(), contents)
    assert.deepEqual(field.events, ['change'])
  }
  assert.equal(calls.length, 0)
})

test('A missing résumé uses the chosen document model and the local panel compiler', async () => {
  const field = new Control('Resume/CV', '', 'file')
  const { storage, apply, context } = page([field])
  storage.userData.editorData = { resume: { text: 'Sample skills', template: 'Advanced', latexText: 'Template' } }
  const yaml = '---\nname: Jana\n---'
  const pdf = 'data:application/pdf;base64,' + btoa('generated sample')
  const messages = []
  context.chrome.runtime.sendMessage = async message => {
    messages.push(message)
    if (message.toSwAction === 'fetchData') return { ok: true, content: { choices: [{ message: { content: yaml } }] } }
    if (message.toAppAction === 'compileLocalPdf') return { ok: true, dataUrl: pdf }
  }
  context.FileReader = class {
    async readAsDataURL(blob) {
      this.result = 'data:' + blob.type + ';base64,' + btoa(await blob.text())
      this.onload()
    }
  }
  const result = await apply()
  assert.equal(result.stage, 'complete')
  assert.equal(await field.files[0].text(), 'generated sample')
  const [inference, compile, update] = messages
  assert.equal(inference.url, base + '/chat/completions')
  assert.equal(JSON.parse(inference.options.body).model, 'documents')
  assert.equal(compile.toAppAction, 'compileLocalPdf')
  assert.equal(compile.data.text, yaml)
  assert.equal(compile.data.latex, 'Template')
  assert.equal(update.toAppAction, 'handleAutoApply')
  assert.equal(update.data.profileId, 'sample')
  assert.equal(update.data.profileSession, 10)
  assert.equal(update.data.base64EncodedData, pdf)
})

test('Conflicting answer IDs stay unanswered while an unrelated unique answer fills normally', async () => {
  const fields = ['First name', 'Favorite project', 'Last name'].map(name => new Control(name))
  const { apply, review } = page(fields, { answers: [
    { id: 'field_1', value: 'Jana' }, { id: 'field_2', value: 'Demo' },
    { id: 'field_3', value: 'Lee' }, { id: 'field_1', value: 'Jane' },
    { id: 'field_3', value: 'Li' }, { id: 'field_3', value: 'Lee' },
  ] })
  const result = await apply()
  assert.equal(result.stage, 'review')
  assert.equal(result.filled, 1)
  assert.deepEqual(fields.map(field => field.value), ['', 'Demo', ''])
  assert.deepEqual(fields.map(field => field.events), [[], ['input', 'change'], []])
  const pending = result.review.fields.find(field => field.label === 'First name')
  assert.equal((await review(result.review, { fieldId: pending.id, value: 'Jan' })).ok, true)
  assert.equal(fields[0].value, 'Jan')
})

test('Street addresses stay on the page for manual entry, while an email address can still be filled', async () => {
  const addressFields = [
    new Control('Street address'),
    new Control('Address *'),
    Object.assign(new Control('Address'), { id: 'streetAddress', name: 'streetAddress.value' }),
    new Control('Address line 2'),
    Object.assign(new Control('Residence'), { autocomplete: 'section-applicant street-address' }),
    Object.assign(new Control('Unit'), { autocomplete: 'address-line2' }),
    Object.assign(new Control('Contact details'), { id: 'candidate_mailing_address' }),
  ]
  const email = new Control('Email address', '', 'email')
  const answers = addressFields.map((_, i) => ({ id: 'field_' + (i + 1), value: '123 Guessed Road' }))
  answers.push({ id: 'field_' + (addressFields.length + 1), value: 'jana@example.invalid' })
  const { apply, calls, review } = page([...addressFields, email], { answers })
  const result = await apply()
  assert.equal(calls.length, 1)
  const { questions } = JSON.parse(JSON.parse(calls[0].options.body).messages[1].content)
  assert.deepEqual(questions.map(field => field.label), ['Email address'])
  assert.equal(email.value, 'jana@example.invalid')
  assert.equal(result.stage, 'review')
  assert.equal(result.review.fields.length, addressFields.length)
  for (const [index, field] of result.review.fields.entries()) {
    assert.equal(field.editable, false)
    assert.equal((await review(result.review, { fieldId: field.id, value: '123 Guessed Road' })).ok, false)
    assert.equal(addressFields[index].value, '')
    assert.deepEqual(addressFields[index].events, [])
  }
})
