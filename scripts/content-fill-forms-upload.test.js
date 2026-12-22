import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const read = (file) => readFileSync(file, 'utf8')

function createFileInput(id) {
  return {
    id,
    type: 'file',
    files: [],
    events: [],
    dispatchEvent(event) {
      this.events.push(event.type)
    },
  }
}

function setUploadAcceptance(rootNode, text) {
  rootNode.innerText = text
  rootNode.textContent = text
}

function createRipplingUploadHarness({ initialAcceptance = '' } = {}) {
  const input = createFileInput('resumeUpload')
  const uploadRoot = { innerText: initialAcceptance, textContent: initialAcceptance }
  input.closest = () => uploadRoot
  const document = {
    getElementById(id) {
      return id === 'resumeUpload' ? input : null
    },
    querySelector() {
      return null
    },
  }
  const { window } = loadFillFormsContent(document)
  const field = {
    id: 'field_1',
    selector: '#resumeUpload',
    kind: 'file',
    label: 'Resume',
    required: true,
    currentValue: '',
    options: [],
    uploadRole: 'resume',
    site: 'rippling',
  }
  return {
    input,
    uploadRoot,
    fill: () => window.fillForms({ fillFormsOptions: JSON.stringify([field]) }),
  }
}

function createControlledTextInput({ id, type = 'email', required = false, initialValue = '' }) {
  const state = {
    value: initialValue,
    valid: !required || Boolean(initialValue),
    ignoredEvents: [],
    registeredEvents: [],
  }
  let domValue = initialValue
  let trackedValue = initialValue
  const input = {
    id,
    type,
    get value() {
      return domValue
    },
    set value(value) {
      domValue = String(value)
      trackedValue = domValue
    },
    _valueTracker: {
      getValue() {
        return trackedValue
      },
      setValue(value) {
        trackedValue = String(value)
      },
    },
    blur() {},
    click() {},
    focus() {},
    getAttribute() {
      return null
    },
    dispatchEvent(event) {
      if (event.type === 'input' || event.type === 'change') {
        const nextValue = this.value
        if (this._valueTracker.getValue() === nextValue) {
          state.ignoredEvents.push(event.type)
          return true
        }

        this._valueTracker.setValue(nextValue)
        state.value = nextValue
        state.valid = !required || Boolean(nextValue)
        state.registeredEvents.push(event.type)
      }
      return true
    },
  }

  return { input, state }
}

function blobText(blob) {
  return (blob?.parts || [])
    .map((part) => {
      if (typeof part === 'string') return part
      if (part instanceof Uint8Array) return Buffer.from(part).toString('utf8')
      return String(part)
    })
    .join('')
}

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

class FakeFileReader {
  readAsDataURL(blob) {
    setTimeout(() => {
      this.result = `data:${blob?.type || 'application/pdf'};base64,${Buffer.from(blobText(blob)).toString('base64')}`
      this.onloadend?.()
    }, 0)
  }
}

class FakeDataTransfer {
  constructor() {
    this.files = []
    this.items = {
      add: (file) => {
        this.files.push(file)
      },
    }
  }
}

class FakeEvent {
  constructor(type, options = {}) {
    this.type = type
    this.bubbles = options.bubbles || false
  }
}

class FakeMouseEvent extends FakeEvent {}

function createClickableElement({ id = '', tagName = 'BUTTON', type = 'button' } = {}) {
  return {
    id,
    tagName,
    type,
    clicks: 0,
    events: [],
    blur() {},
    click() {
      this.clicks += 1
    },
    focus() {},
    getAttribute() {
      return null
    },
    dispatchEvent(event) {
      this.events.push(event.type)
      return true
    },
  }
}

function loadFillFormsContent(document, chromeRuntime = { sendMessage() {} }) {
  const sandbox = {
    Blob: FakeBlob,
    DataTransfer: FakeDataTransfer,
    Event: FakeEvent,
    File: FakeFile,
    FileReader: FakeFileReader,
    MouseEvent: FakeMouseEvent,
    Uint8Array,
    atob: (value) => Buffer.from(value, 'base64').toString('binary'),
    chrome: { runtime: chromeRuntime },
    console: {
      log() {},
      table() {},
      group() {},
      groupCollapsed() {},
      groupEnd() {},
      error() {},
    },
    document,
    location: { hostname: 'example.com', href: 'https://example.com/apply' },
    localStorage: {
      getItem() { return '' },
      setItem() {},
    },
    setTimeout,
    clearTimeout,
    toggleStatusNotification() {},
  }
  sandbox.window = sandbox
  sandbox.globalThis = sandbox

  const context = vm.createContext(sandbox)
  for (const file of [
    'client/components/content/form_core.js',
    'client/components/content/form_sites.js',
    'client/components/content/form_answers.js',
  ]) {
    vm.runInContext(read(file), context, { filename: file })
  }
  vm.runInContext(read('client/components/content/content_fillForms.js'), context, {
    filename: 'client/components/content/content_fillForms.js',
  })
  vm.runInContext(`
    generatedResume = Promise.resolve(new Blob(['resume-pdf'], { type: 'application/pdf' }))
    generatedCoverLetter = Promise.resolve(new Blob(['coverletter-pdf'], { type: 'application/pdf' }))
  `, context)

  return { context, window: sandbox.window }
}

test('generated resume and cover-letter uploads are selected with lowercase file names', async () => {
  const inputs = {
    resumeUpload: createFileInput('resumeUpload'),
    coverletterUpload: createFileInput('coverletterUpload'),
  }
  const document = {
    getElementById(id) {
      return inputs[id] || null
    },
    querySelector() {
      return null
    },
  }
  const { window } = loadFillFormsContent(document)

  const result = await window.fillForms({
    fillFormsOptions: JSON.stringify([
      {
        id: 'field_1',
        selector: '#resumeUpload',
        kind: 'file',
        label: 'Resume',
        required: false,
        currentValue: '',
        options: [],
        uploadRole: 'resume',
        site: 'generic',
      },
      {
        id: 'field_2',
        selector: '#coverletterUpload',
        kind: 'file',
        label: 'Cover Letter',
        required: false,
        currentValue: '',
        options: [],
        uploadRole: 'coverLetter',
        site: 'generic',
      },
    ]),
  })

  assert.deepEqual(Array.from(result), [true, true])
  assert.equal(inputs.resumeUpload.files.length, 1)
  assert.equal(inputs.resumeUpload.files[0].name, 'resume.pdf')
  assert.deepEqual(inputs.resumeUpload.events, ['mousedown', 'mouseup', 'input', 'change'])
  assert.equal(inputs.coverletterUpload.files.length, 1)
  assert.equal(inputs.coverletterUpload.files[0].name, 'coverletter.pdf')
  assert.deepEqual(inputs.coverletterUpload.events, ['mousedown', 'mouseup', 'input', 'change'])
})

test('Rippling upload verification waits for delayed visible acceptance', async () => {
  const { input, uploadRoot, fill } = createRipplingUploadHarness()
  const timer = setTimeout(() => setUploadAcceptance(uploadRoot, 'resume.pdf'), 40)

  const result = await fill()

  clearTimeout(timer)
  assert.deepEqual(Array.from(result), [true])
  assert.equal(input.files.length, 1)
  assert.match(uploadRoot.innerText, /resume\.pdf/)
})

test('Rippling upload verification requires stable visible acceptance before success', async () => {
  const { fill } = createRipplingUploadHarness({ initialAcceptance: '1 file selected' })
  const startedAt = Date.now()

  const result = await fill()

  assert.deepEqual(Array.from(result), [true])
  assert.equal(Date.now() - startedAt >= 35, true)
})

test('Rippling upload verification fails for empty or unstable visible acceptance', async () => {
  const empty = createRipplingUploadHarness()

  assert.deepEqual(Array.from(await empty.fill()), [false])
  assert.equal(empty.input.files.length, 1)
  assert.equal(empty.uploadRoot.innerText, '')

  const unstable = createRipplingUploadHarness({ initialAcceptance: 'resume.pdf' })
  const timer = setTimeout(() => setUploadAcceptance(unstable.uploadRoot, ''), 20)

  assert.deepEqual(Array.from(await unstable.fill()), [false])
  assert.equal(unstable.input.files.length, 1)
  assert.equal(unstable.uploadRoot.innerText, '')
  clearTimeout(timer)
})

test('React-controlled email input registers filled state and required validity', async () => {
  const email = 'candidate@example.com'
  const directAssignment = createControlledTextInput({ id: 'directEmail', required: true })

  directAssignment.input.value = email
  directAssignment.input.dispatchEvent(new FakeEvent('input', { bubbles: true }))

  assert.equal(directAssignment.input.value, email)
  assert.equal(directAssignment.state.value, '')
  assert.equal(directAssignment.state.valid, false)
  assert.deepEqual(directAssignment.state.ignoredEvents, ['input'])

  const controlledEmail = createControlledTextInput({ id: 'ashbyEmail', required: true })
  const document = {
    getElementById(id) {
      return id === 'ashbyEmail' ? controlledEmail.input : null
    },
    querySelector() {
      return null
    },
  }
  const { window } = loadFillFormsContent(document)

  const result = await window.fillForms({
    fillFormsOptions: JSON.stringify([
      {
        id: 'field_1',
        selector: '#ashbyEmail',
        kind: 'text',
        label: 'Email',
        required: true,
        currentValue: '',
        options: [],
        uploadRole: null,
        site: 'generic',
        answer: { value: email, source: 'explicit' },
      },
    ]),
  })

  assert.deepEqual(Array.from(result), [true])
  assert.equal(controlledEmail.input.value, email)
  assert.equal(controlledEmail.state.value, email)
  assert.equal(controlledEmail.state.valid, true)
  assert.deepEqual(controlledEmail.state.registeredEvents, ['input'])
})

test('Ashby Yes/No normalized options click the selected button', async () => {
  const fieldPath = '1d1f1ab4-c0fb-4a31-bd1d-sponsorship'
  const fieldSelector = `.ashby-application-form-field-entry[data-field-path="${fieldPath}"]`
  const noButtonSelector = `${fieldSelector} button:nth-of-type(2)`
  const fieldEntry = createClickableElement({ tagName: 'DIV', type: undefined })
  const hiddenCheckbox = createClickableElement({ tagName: 'INPUT', type: 'checkbox' })
  const noButton = createClickableElement({ tagName: 'BUTTON', type: 'button' })
  const document = {
    getElementById() {
      return null
    },
    querySelector(selector) {
      if (selector === fieldSelector) return fieldEntry
      if (selector === noButtonSelector) return noButton
      if (selector === `input[name='${fieldPath}']`) return hiddenCheckbox
      return null
    },
  }
  const { window } = loadFillFormsContent(document)

  const result = await window.fillForms({
    fillFormsOptions: JSON.stringify([
      {
        id: 'field_1',
        selector: fieldSelector,
        kind: 'checkbox',
        label: 'Will you require visa sponsorship now or in the future? *',
        required: true,
        currentValue: '',
        options: [{ value: 'No', label: 'No', selector: noButtonSelector }],
        uploadRole: null,
        site: 'ashby',
        answer: { value: 'No', source: 'explicit' },
      },
    ]),
  })

  assert.deepEqual(Array.from(result), [true])
  assert.equal(noButton.clicks, 1)
  assert.equal(hiddenCheckbox.clicks, 0)
})

test('assumed answers get a tiny review badge and can be corrected on the live field', async () => {
  const controlledAnswer = createControlledTextInput({ id: 'assumedAnswer', required: true })
  let insertedBadge = null
  const label = {
    parentNode: {
      insertBefore(element) {
        insertedBadge = element
      },
    },
    nextSibling: null,
    insertAdjacentElement(_position, element) {
      insertedBadge = element
    },
  }
  controlledAnswer.input.closest = () => label
  const document = {
    createElement(tagName) {
      return {
        tagName,
        attributes: {},
        style: {},
        events: {},
        setAttribute(name, value) {
          this.attributes[name] = value
        },
        addEventListener(type, handler) {
          this.events[type] = handler
        },
      }
    },
    getElementById(id) {
      return id === 'assumedAnswer' ? controlledAnswer.input : null
    },
    querySelector() {
      return null
    },
  }
  const { window } = loadFillFormsContent(document)
  const field = {
    id: 'field_1',
    selector: '#assumedAnswer',
    kind: 'text',
    label: 'Preferred office location',
    required: true,
    currentValue: '',
    options: [],
    uploadRole: null,
    site: 'generic',
    answer: { value: 'Remote', source: 'inferred' },
    answerSource: 'assumption',
    assumptionId: 'assumption-office-location',
    assumptionQuestion: 'Preferred office location',
    assumptionAnswer: 'Remote',
    assumptionRationale: 'The job posting describes the role as remote.',
  }

  const result = await window.fillForms({ fillFormsOptions: JSON.stringify([field]) })

  assert.deepEqual(Array.from(result), [true])
  assert.equal(controlledAnswer.state.value, 'Remote')
  assert.equal(insertedBadge.textContent, '?')
  assert.equal(insertedBadge.attributes['data-freejobapps-assumption-id'], 'assumption-office-location')
  assert.equal(typeof insertedBadge.events.click, 'function')

  const correction = await window.applyAssumptionCorrection({
    data: {
      assumptionId: 'assumption-office-location',
      field,
      answer: 'Hybrid',
    },
  })

  assert.equal(correction.ok, true)
  assert.equal(controlledAnswer.state.value, 'Hybrid')
})
