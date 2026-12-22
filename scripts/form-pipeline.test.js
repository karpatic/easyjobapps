import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const read = (file) => readFileSync(file, 'utf8')

const contractKeys = ['id', 'selector', 'kind', 'label', 'required', 'currentValue', 'options', 'uploadRole', 'site']

class FakeEvent {
  constructor(type, options = {}) {
    this.type = type
    this.bubbles = options.bubbles || false
    this.composed = options.composed || false
  }
}

class FakeMouseEvent extends FakeEvent {}

class FakeBlob {
  constructor(parts = [], options = {}) {
    this.parts = parts
    this.type = options.type || ''
  }
}

class FakeFile extends FakeBlob {
  constructor(parts, name, options = {}) {
    super(parts, options)
    this.name = name
  }
}

class FakeDataTransfer {
  constructor() {
    this.files = []
    this.items = { add: (file) => this.files.push(file) }
  }
}

function textElement(text) {
  return {
    innerText: text,
    textContent: text,
    getAttribute() { return null },
    hasAttribute() { return false },
  }
}

function option(value, label, selected = false) {
  return { value, label, text: label, textContent: label, selected }
}

function input({ id, name, type = 'text', value = '', required = false, label = '' }) {
  const field = {
    id,
    name,
    type,
    value,
    required,
    checked: false,
    files: [],
    events: [],
    tagName: 'INPUT',
    isConnected: true,
    label,
    focus() {},
    blur() {},
    click() {
      this.clicked = true
      if (type === 'radio' || type === 'checkbox') this.checked = true
    },
    dispatchEvent(event) {
      this.events.push(event.type)
      return true
    },
    getAttribute(attribute) {
      if (attribute === 'name') return name
      if (attribute === 'type') return type
      if (attribute === 'required') return required ? '' : null
      return null
    },
    hasAttribute(attribute) {
      return attribute === 'required' && required
    },
    closest() {
      return null
    },
  }
  return field
}

function select({ id, name, value = '', label = '', options = [], bodyText = '' }) {
  return {
    id,
    name,
    value,
    label,
    options,
    innerText: bodyText,
    textContent: bodyText,
    tagName: 'SELECT',
    type: 'select-one',
    isConnected: true,
    events: [],
    focus() {},
    blur() {},
    dispatchEvent(event) {
      this.events.push(event.type)
      return true
    },
    getAttribute(attribute) {
      if (attribute === 'name') return name
      return null
    },
    hasAttribute() {
      return false
    },
    closest() {
      return null
    },
  }
}

function createDocument(fields, { menus = [] } = {}) {
  const visibleMenus = () => menus.filter((menu) => menu.mounted !== false)
  const labels = new Map(fields.map((field) => [field.id, textElement(field.label || field.name || field.id)]))
  const form = {
    querySelector(selector) {
      return selector.includes('input') || selector.includes('select') ? fields[0] || null : null
    },
    querySelectorAll(selector) {
      if (selector.includes('input') || selector.includes('textarea') || selector.includes('select')) return fields
      return []
    },
  }
  return {
    body: { innerText: 'Example body', textContent: 'Example body' },
    activeElement: null,
    getElementById(id) {
      return fields.find((field) => field.id === id) || visibleMenus().find((menu) => menu.id === id) || labels.get(id) || null
    },
    querySelector(selector) {
      const label = selector.match(/^label\[for="(.+)"\]$/)
      if (label) return labels.get(label[1]) || null
      if (selector.startsWith('#')) return this.getElementById(selector.slice(1))
      const name = selector.match(/^\[name="(.+)"\]$/)
      if (name) return fields.find((field) => field.name === name[1]) || null
      if (selector === 'form') return form
      return null
    },
    querySelectorAll(selector) {
      if (selector === 'form') return [form]
      if (selector.includes('[role="listbox"]') || selector.includes('[role="menu"]') || selector.includes('[data-radix-popper-content-wrapper]')) return visibleMenus()
      if (selector.includes('input') || selector.includes('textarea') || selector.includes('select')) return fields
      return []
    },
    createElement() {
      return { click() {}, setAttribute() {}, addEventListener() {}, style: {} }
    },
  }
}

function controlledOption({ id, value, label, onClick = () => {} }) {
  return {
    id,
    innerText: label,
    textContent: label,
    events: [],
    click() {
      this.clicks = (this.clicks || 0) + 1
      onClick()
    },
    dispatchEvent(event) {
      this.events.push(event.type)
      return true
    },
    getAttribute(attribute) {
      if (attribute === 'data-value') return value
      if (attribute === 'role') return 'option'
      return null
    },
  }
}

function optionMenu(id, items, mounted = true) {
  return {
    id,
    mounted,
    querySelectorAll() {
      return items
    },
  }
}

function controlledSelect({ id, name, menu, value = '', ownedBy = 'aria-controls', openDelayMs = 0 }) {
  return {
    id,
    name,
    value,
    tagName: 'DIV',
    type: '',
    isConnected: true,
    events: [],
    focus() {},
    blur() {},
    click() {
      setTimeout(() => { menu.mounted = true }, openDelayMs)
    },
    dispatchEvent(event) {
      this.events.push(event.type)
      return true
    },
    getAttribute(attribute) {
      if (attribute === ownedBy) return menu.id
      if (attribute === 'name') return name
      if (attribute === 'role') return 'combobox'
      return null
    },
    hasAttribute() {
      return false
    },
    closest() {
      return null
    },
  }
}

function loadRuntime(document, responses = []) {
  const calls = []
  const pending = [...responses]
  const sandbox = {
    Blob: FakeBlob,
    DataTransfer: FakeDataTransfer,
    Event: FakeEvent,
    File: FakeFile,
    MouseEvent: FakeMouseEvent,
    Uint8Array,
    chrome: { runtime: { sendMessage() {} } },
    console: { log() {}, table() {}, group() {}, groupCollapsed() {}, groupEnd() {}, error() {}, warn() {} },
    document,
    location: { hostname: 'example.com', href: 'https://example.com/apply' },
    localStorage: { getItem() { return '' }, setItem() {} },
    callChatGPT: async (prompt) => {
      calls.push(prompt)
      const response = pending.shift()
      return typeof response === 'string' ? response : JSON.stringify(response)
    },
    static_resource_endpoint: () => 'chrome-extension://extension-id/rsc',
    pandoc_endpoint: () => 'https://getfrom.net/pandoc',
    setTimeout,
    clearTimeout,
    toggleStatusNotification() {},
  }
  sandbox.window = sandbox
  sandbox.globalThis = sandbox
  for (const file of [
    'client/components/content/form_core.js',
    'client/components/content/form_sites.js',
    'client/components/content/form_answers.js',
    'client/components/content/content_getForms.js',
    'client/components/content/content_fillForms.js',
  ]) {
    vm.runInNewContext(read(file), sandbox, { filename: file })
  }
  sandbox.window.userData = {
    bio: [{ text: 'Full Name: Existing Person\nSMS/text message updates: No - I do not consent.' }],
    resumes: [{ text: JSON.stringify({ text: 'Resume text' }) }],
    coverletters: [{ text: JSON.stringify({ text: 'Cover letter text' }) }],
  }
  sandbox.window.jobPost = { text: 'Job text' }
  const resumeBlob = Promise.resolve(new FakeBlob(['resume'], { type: 'application/pdf' }))
  const coverLetterBlob = Promise.resolve(new FakeBlob(['cover'], { type: 'application/pdf' }))
  sandbox.generatedResume = resumeBlob
  sandbox.generatedCoverLetter = coverLetterBlob
  sandbox.generateResume = () => resumeBlob
  sandbox.generateCoverLetter = () => coverLetterBlob
  return { sandbox, calls }
}

function descriptor(overrides = {}) {
  return {
    id: 'field_1',
    selector: '#trusted',
    kind: 'text',
    label: 'Trusted field',
    required: false,
    currentValue: '',
    options: [],
    uploadRole: null,
    site: 'generic',
    ...overrides,
  }
}

test('runtime descriptors reject copied-object keys while copied answer arrays are ignored and duplicate IDs reject', async () => {
  const { sandbox } = loadRuntime(createDocument([]), [{ answers: {} }])

  assert.deepEqual(
    JSON.parse(JSON.stringify(sandbox.window.FreeJobAppsFormAnswers.parseAnswers(JSON.stringify({
      data: [{ id: 'field_1', userSelection: 'Copied answer', querySelector: '#evil' }],
    })))),
    {},
  )

  for (const key of ['querySelector', 'informationRequested', 'labelText', 'documentUploadType', 'source']) {
    assert.throws(
      () => sandbox.window.FreeJobAppsFormCore.normalizeRuntimeField(descriptor({ [key]: 'copied legacy value' })),
      new RegExp(`unknown field descriptor key: ${key}`, 'i'),
    )
  }

  await assert.rejects(
    () => sandbox.window.processForm([
      descriptor({ id: 'field_1', selector: '#one' }),
      descriptor({ id: 'field_1', selector: '#two' }),
    ]),
    /duplicate field id/i,
  )
})

test('generic extraction returns only the normalized source-field contract', async () => {
  const fields = [
    input({ id: 'fullName', name: 'fullName', label: 'Full name', required: true }),
    select({ id: 'state', name: 'state', label: 'State', value: 'NC', options: [option('', 'Select'), option('NC', 'North Carolina')] }),
    input({ id: 'resume', name: 'resume', type: 'file', label: 'Resume/CV' }),
  ]
  const { sandbox } = loadRuntime(createDocument(fields))

  const extracted = await sandbox.window.getForms()

  assert.equal(extracted.length, 3)
  for (const field of extracted) assert.deepEqual(Object.keys(field), contractKeys)
  assert.equal(new Set(extracted.map((field) => field.id)).size, extracted.length)
  assert.equal(extracted.find((field) => field.selector === '#resume').uploadRole, 'resume')
  assert.deepEqual(JSON.parse(JSON.stringify(extracted.find((field) => field.selector === '#state').options)), [
    { value: '', label: 'Select' },
    { value: 'NC', label: 'North Carolina' },
  ])
})

test('native selects keep placeholder labels unresolved and protect selected values', async () => {
  const state = select({
    id: 'state',
    name: 'state',
    label: 'State',
    value: '0',
    bodyText: 'Select North Carolina California',
    options: [option('0', 'Select...', true), option('NC', 'North Carolina'), option('CA', 'California')],
  })
  const country = select({
    id: 'country',
    name: 'country',
    label: 'Country',
    value: '1',
    bodyText: 'Select United States Canada',
    options: [option('0', 'Select'), option('1', 'United States', true), option('2', 'Canada')],
  })
  const { sandbox } = loadRuntime(createDocument([state, country]))
  const bySelector = new Map((await sandbox.window.getForms()).map((field) => [field.selector, field]))

  assert.equal(bySelector.get('#state').currentValue, '')
  assert.equal(bySelector.get('#country').currentValue, '1')

  await sandbox.window.fillForms({ fillFormsOptions: JSON.stringify([
    { ...bySelector.get('#state'), answer: { value: 'North Carolina' } },
    { ...bySelector.get('#country'), answer: { value: 'Canada' } },
  ]) })

  assert.equal(state.value, 'NC')
  assert.equal(country.value, '1')
})

test('generic collectPageText fallback is cleaned while ATS description strings are already clean', async () => {
  const genericMessages = []
  const genericDocument = createDocument([])
  genericDocument.body = {
    innerText: 'Live page text',
    textContent: 'Live page text',
    cloneNode() {
      return {
        innerText: 'Generic page text',
        textContent: 'Generic page text',
        querySelectorAll() {
          return [{ remove() {} }]
        },
      }
    },
  }
  const { sandbox: generic } = loadRuntime(genericDocument)
  generic.chrome.runtime.sendMessage = (message) => genericMessages.push(message)

  await generic.window.getPost()

  assert.equal(genericMessages.at(-1).data.needsCleaning, true)
  assert.deepEqual(JSON.parse(JSON.stringify(genericMessages.at(-1).data.newPostData.text)), ['Generic page text'])

  const atsMessages = []
  const { sandbox: ats } = loadRuntime(createDocument([]))
  ats.location.hostname = 'boards.greenhouse.io'
  ats.location.href = 'https://boards.greenhouse.io/example/jobs/1'
  ats.chrome.runtime.sendMessage = (message) => atsMessages.push(message)

  await ats.window.getPost()

  assert.equal(atsMessages.at(-1).data.needsCleaning, false)
  assert.equal(typeof atsMessages.at(-1).data.newPostData.text, 'string')
})

test('choice-group labels prefer the root question over the first option label', async () => {
  const yesLabel = textElement('Yes')
  const noLabel = textElement('No')
  const question = textElement('Are you legally authorized to work in the United States?')
  const yes = input({ id: 'authYes', name: 'authorized', type: 'radio', value: 'yes' })
  const no = input({ id: 'authNo', name: 'authorized', type: 'radio', value: 'no' })
  yes.closest = (selector) => (selector === 'label' ? yesLabel : null)
  no.closest = (selector) => (selector === 'label' ? noLabel : null)
  const fieldset = {
    tagName: 'FIELDSET',
    parentElement: null,
    querySelector(selector) {
      if (selector === 'legend') return question
      if (selector === 'label') return yesLabel
      return null
    },
    querySelectorAll(selector) {
      return selector.includes('input') ? [yes, no] : []
    },
  }
  const form = {
    querySelector: () => fieldset,
    querySelectorAll(selector) {
      if (selector.includes('fieldset')) return [fieldset]
      if (selector.includes('input')) return [yes, no]
      return []
    },
  }
  fieldset.parentElement = form
  const document = {
    body: { innerText: '', textContent: '' },
    getElementById: (id) => ({ authYes: yes, authNo: no }[id] || null),
    querySelector(selector) {
      const label = selector.match(/^label\[for="(.+)"\]$/)
      if (label) return label[1] === 'authYes' ? yesLabel : label[1] === 'authNo' ? noLabel : null
      if (selector === 'form') return form
      return null
    },
    querySelectorAll(selector) {
      if (selector === 'form') return [form]
      if (selector === 'input[name="authorized"]') return [yes, no]
      return []
    },
  }
  const { sandbox } = loadRuntime(document)

  const fields = await sandbox.window.getForms()

  assert.equal(fields.length, 1)
  assert.equal(fields[0].label, 'Are you legally authorized to work in the United States?')
  assert.deepEqual(JSON.parse(JSON.stringify(fields[0].options.map((item) => item.label))), ['Yes', 'No'])
})

test('choice groups dedupe semantic roots and child input roots', async () => {
  const yesLabel = textElement('Yes')
  const noLabel = textElement('No')
  const question = textElement('Are you legally authorized to work in the United States?')
  const yes = input({ id: 'authYes', name: 'authorized', type: 'radio', value: 'yes' })
  const no = input({ id: 'authNo', name: 'authorized', type: 'radio', value: 'no' })
  yes.closest = (selector) => (selector === 'label' ? yesLabel : null)
  no.closest = (selector) => (selector === 'label' ? noLabel : null)
  const fieldset = {
    tagName: 'FIELDSET',
    querySelector(selector) {
      if (selector === 'legend') return question
      if (selector === 'label') return yesLabel
      return null
    },
    querySelectorAll(selector) {
      return selector.includes('input') ? [yes, no] : []
    },
  }
  const document = {
    body: { innerText: '', textContent: '' },
    getElementById: (id) => ({ authYes: yes, authNo: no }[id] || null),
    querySelector(selector) {
      const label = selector.match(/^label\[for="(.+)"\]$/)
      if (label) return label[1] === 'authYes' ? yesLabel : label[1] === 'authNo' ? noLabel : null
      return null
    },
    querySelectorAll(selector) {
      if (selector === 'input[name="authorized"]') return [yes, no]
      return []
    },
  }
  const { sandbox } = loadRuntime(document)

  const fields = sandbox.window.FreeJobAppsFormCore.extractFields(document, {
    site: 'generic',
    fieldRoots: () => [fieldset, yes, no],
  })

  assert.equal(fields.length, 1)
  assert.equal(fields[0].label, 'Are you legally authorized to work in the United States?')
  assert.deepEqual(JSON.parse(JSON.stringify(fields[0].options.map((item) => item.label))), ['Yes', 'No'])
})

test('answer maps are merged onto source fields without copied selectors or submit clicks', async () => {
  const fields = [
    input({ id: 'name', name: 'name', label: 'Full name', value: 'Already Filled' }),
    input({ id: 'smsNo', name: 'sms_opt_in', type: 'radio', label: 'No - I do not consent to receiving text messages' }),
    input({ id: 'resume', name: 'resume', type: 'file', label: 'Resume' }),
  ]
  const submit = input({ id: 'submit', name: 'submit', type: 'submit', label: 'Submit' })
  fields.push(submit)
  const { sandbox, calls } = loadRuntime(createDocument(fields), [{
    answers: {
      field_1: { value: 'Model Overwrite', source: 'inferred', selector: '#evil' },
      field_2: { value: 'Yes - I consent', source: 'inferred' },
      unknown: { value: 'ignored', source: 'inferred' },
    },
  }])

  const sourceFields = await sandbox.window.getForms()
  const processed = await sandbox.window.processForm(sourceFields)

  assert.equal(calls.length, 1)
  assert.equal(JSON.stringify(calls[0]).includes('#evil'), false)
  assert.equal(processed.some((field) => field.selector === '#name'), false)
  assert.equal(processed.find((field) => field.selector === '#smsNo').answer.value, 'No - I do not consent to receiving text messages')
  assert.equal(processed.find((field) => field.selector === '#smsNo').answerSource, 'explicit')
  assert.equal(processed.find((field) => field.selector === '#resume').uploadRole, 'resume')

  await sandbox.window.fillForms({ fillFormsOptions: JSON.stringify(processed) })

  assert.equal(submit.clicked, undefined)
  assert.equal(fields.find((field) => field.id === 'name').value, 'Already Filled')
  assert.equal(fields.find((field) => field.id === 'smsNo').checked, true)
  assert.equal(fields.find((field) => field.id === 'resume').files[0].name, 'resume.pdf')
})

test('required repair sends only unresolved required IDs and assumptions are cataloged afterward', async () => {
  const fields = [
    input({ id: 'name', name: 'name', label: 'Full name', required: true }),
    input({ id: 'office', name: 'office', label: 'Preferred office', required: true }),
  ]
  const { sandbox, calls } = loadRuntime(createDocument(fields), [
    { answers: { field_1: { value: 'Test Applicant', source: 'explicit' } } },
    { answers: { field_2: { value: 'Remote', source: 'inferred', reason: 'The role allows remote work.' } } },
  ])

  const processed = await sandbox.window.processForm(await sandbox.window.getForms())

  assert.equal(calls.length, 2)
  assert.deepEqual(JSON.parse(JSON.stringify(JSON.parse(calls[1].at(-1).content))), { requiredIds: ['field_2'] })
  assert.equal(processed.find((field) => field.selector === '#office').assumptionRationale, 'The role allows remote work.')
  assert.deepEqual(JSON.parse(JSON.stringify(sandbox.window.freeJobAppsAssumptions.map((field) => field.id))), ['field_2'])
})

test('controlled choices can mount options on open and verify a replacement control', async () => {
  const fields = []
  const menu = optionMenu('department-menu', [], false)
  const control = controlledSelect({ id: 'department', name: 'department', menu })
  const replacement = controlledSelect({ id: 'department', name: 'department', menu, value: 'Engineering' })
  menu.querySelectorAll = () => [controlledOption({
    id: 'department-engineering',
    value: 'engineering',
    label: 'Engineering',
    onClick: () => {
      control.isConnected = false
      fields[0] = replacement
    },
  })]
  fields.push(control)
  const { sandbox } = loadRuntime(createDocument(fields, { menus: [menu] }))

  const results = await sandbox.window.fillForms({ fillFormsOptions: JSON.stringify([{
    id: 'department',
    selector: '#department',
    kind: 'select',
    label: 'Department',
    currentValue: '',
    options: [],
    site: 'generic',
    answer: { value: 'Engineering' },
    overwrite: true,
  }]) })

  assert.equal(results.length, 1)
  assert.equal(results[0], true)
  assert.equal(control.isConnected, false)
  assert.equal(fields[0].value, 'Engineering')
})

test('generic controlled choices wait for owned async options, ignore other menus, and close', async () => {
  const fields = []
  const owned = optionMenu('department-menu', [], false)
  const unrelated = optionMenu('other-menu', [controlledOption({
    id: 'other-engineering',
    value: 'engineering',
    label: 'Engineering',
    onClick: () => { unrelated.clicked = true },
  })])
  const control = controlledSelect({ id: 'department', name: 'department', menu: owned, openDelayMs: 10 })
  const replacement = controlledSelect({ id: 'department', name: 'department', menu: owned, value: 'Engineering' })
  owned.querySelectorAll = () => [controlledOption({
    id: 'department-engineering',
    value: 'engineering',
    label: 'Engineering',
    onClick: () => {
      control.isConnected = false
      fields[0] = replacement
    },
  })]
  fields.push(control)
  const { sandbox } = loadRuntime(createDocument(fields, { menus: [unrelated, owned] }))

  const results = await sandbox.window.fillForms({ fillFormsOptions: JSON.stringify([{
    id: 'department',
    selector: '#department',
    kind: 'select',
    label: 'Department',
    currentValue: '',
    options: [],
    site: 'generic',
    answer: { value: 'Engineering' },
    overwrite: true,
  }]) })

  assert.deepEqual(JSON.parse(JSON.stringify(results)), [true])
  assert.equal(unrelated.clicked, undefined)
  assert.equal(fields[0].value, 'Engineering')
  assert.equal(owned.mounted, false)
})

test('Rippling controlled choices use the generic async owned-menu lifecycle and close', async () => {
  const fields = []
  const menu = optionMenu('veteran-menu', [], false)
  const control = controlledSelect({ id: 'veteran', name: 'eeoc.veteranStatus', menu, ownedBy: 'aria-owns', openDelayMs: 10 })
  const replacement = controlledSelect({ id: 'veteran', name: 'eeoc.veteranStatus', menu, value: 'I am not a protected veteran', ownedBy: 'aria-owns' })
  menu.querySelectorAll = () => [controlledOption({
    id: 'not-veteran',
    value: 'not_veteran',
    label: 'I am not a protected veteran',
    onClick: () => {
      control.isConnected = false
      fields[0] = replacement
    },
  })]
  fields.push(control)
  const { sandbox } = loadRuntime(createDocument(fields, { menus: [menu] }))

  const results = await sandbox.window.fillForms({ fillFormsOptions: JSON.stringify([{
    id: 'veteran',
    selector: '#veteran',
    kind: 'select',
    label: 'Veteran Status',
    currentValue: '',
    options: [],
    site: 'rippling',
    answer: { value: 'I am not a protected veteran' },
    overwrite: true,
  }]) })

  assert.deepEqual(JSON.parse(JSON.stringify(results)), [true])
  assert.equal(fields[0].value, 'I am not a protected veteran')
  assert.equal(menu.mounted, false)
})

test('controlled choice commit fails when the committed value never appears', async () => {
  const control = controlledSelect({ id: 'department', name: 'department', menu: { id: 'department-menu', mounted: true } })
  const menu = optionMenu('department-menu', [controlledOption({ id: 'department-sales', value: 'sales', label: 'Sales' })])
  const { sandbox } = loadRuntime(createDocument([control], { menus: [menu] }))

  const results = await sandbox.window.fillForms({ fillFormsOptions: JSON.stringify([{
    id: 'department',
    selector: '#department',
    kind: 'select',
    label: 'Department',
    currentValue: '',
    options: [],
    site: 'generic',
    answer: { value: 'Sales' },
    overwrite: true,
  }]) })

  assert.equal(results.length, 1)
  assert.equal(results[0], false)
  assert.equal(control.value, '')
  assert.equal(menu.mounted, false)
})

test('choice clicks use one click transaction and do not double-toggle', async () => {
  const toggle = input({ id: 'agree', name: 'agree', type: 'checkbox', label: 'Agree' })
  toggle.click = function () {
    this.clickCount = (this.clickCount || 0) + 1
    this.checked = !this.checked
  }
  toggle.dispatchEvent = function (event) {
    this.events.push(event.type)
    if (event.type === 'click') {
      this.dispatchClickCount = (this.dispatchClickCount || 0) + 1
      this.checked = !this.checked
    }
    return true
  }
  const { sandbox } = loadRuntime(createDocument([toggle]))

  const results = await sandbox.window.fillForms({ fillFormsOptions: JSON.stringify([{
    id: 'agree',
    selector: '#agree',
    kind: 'checkbox',
    label: 'Agree',
    currentValue: '',
    options: [{ value: 'agree', label: 'Agree', selector: '#agree' }],
    site: 'generic',
    answer: { value: 'Agree' },
    overwrite: true,
  }]) })

  assert.equal(results.length, 1)
  assert.equal(results[0], true)
  assert.equal(toggle.checked, true)
  assert.equal((toggle.clickCount || 0) + (toggle.dispatchClickCount || 0), 1)
})
