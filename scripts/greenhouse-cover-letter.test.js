import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const read = (file) => readFileSync(file, 'utf8')

function textElement(innerText) {
  return {
    innerText,
    textContent: innerText,
  }
}

function greenhouseFileInput({ id, name, uploadLabel }) {
  const uploadContainer = {
    querySelector(selector) {
      if (selector === '.upload-label, .label' || selector === '.upload-label' || selector === '.label') {
        return textElement(uploadLabel)
      }
      return null
    },
  }

  return {
    id,
    name,
    type: 'file',
    tagName: 'INPUT',
    value: '',
    files: [],
    events: [],
    closest(selector) {
      if (selector === '.file-upload') return uploadContainer
      return null
    },
    dispatchEvent(event) {
      this.events.push(event.type)
      return true
    },
  }
}

function createGreenhouseDocument() {
  const resumeInput = greenhouseFileInput({
    id: 'resume',
    name: 'resume',
    uploadLabel: 'Resume/CV',
  })
  const coverLetterInput = greenhouseFileInput({
    id: 'cover_letter',
    name: 'cover_letter',
    uploadLabel: 'Cover Letter',
  })

  return {
    querySelector(selector) {
      if (selector === '#resume') return resumeInput
      if (selector === '#cover_letter') return coverLetterInput
      if (selector === '.application--container') return textElement('Application form')
      if (selector === 'label[for="resume"]') return textElement('Attach')
      if (selector === 'label[for="cover_letter"]') return textElement('Attach')
      return null
    },
    querySelectorAll(selector) {
      if (selector === 'form input, form textarea, form select, form button[type="submit"], form fieldset') {
        return [resumeInput, coverLetterInput]
      }
      return []
    },
    getElementById(id) {
      if (id === 'resume') return resumeInput
      if (id === 'cover_letter') return coverLetterInput
      return null
    },
    createElement(tagName) {
      return {
        tagName: String(tagName).toUpperCase(),
        href: '',
        download: '',
        clicks: 0,
        click() {
          this.clicks += 1
        },
      }
    },
  }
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

function loadGetFormsContent(document) {
  const sandbox = {
    chrome: { runtime: { sendMessage() {} } },
    console: {
      log() {},
      table() {},
      groupCollapsed() {},
      groupEnd() {},
    },
    document,
    location: {
      hostname: 'job-boards.greenhouse.io',
      href: 'https://job-boards.greenhouse.io/banyansoftware/jobs/5198644007',
    },
  }
  sandbox.window = sandbox
  sandbox.globalThis = sandbox

  for (const file of [
    'client/components/content/form_core.js',
    'client/components/content/form_sites.js',
  ]) {
    vm.runInNewContext(read(file), sandbox, { filename: file })
  }
  vm.runInNewContext(read('client/components/content/content_getForms.js'), sandbox, {
    filename: 'client/components/content/content_getForms.js',
  })
  return sandbox
}

function loadFillFormsContent({
  modelData,
  document = {
    getElementById() {
      return null
    },
    querySelector() {
      return null
    },
    createElement() {
      return { click() {} }
    },
  },
  fetchResource = async () => ({ ok: true }),
  initialLocalStorage = {},
  stubGenerators = true,
} = {}) {
  const generatedTypes = []
  const chatCalls = []
  const sentMessages = []
  const sandbox = {
    Blob: FakeBlob,
    DataTransfer: FakeDataTransfer,
    Event: FakeEvent,
    File: FakeFile,
    FileReader: FakeFileReader,
    MouseEvent: FakeMouseEvent,
    Uint8Array,
    atob: (value) => Buffer.from(value, 'base64').toString('binary'),
    chrome: {
      runtime: {
        async sendMessage(message) {
          sentMessages.push(message)
          return { ok: true }
        },
      },
    },
    console: {
      log() {},
      table() {},
      group() {},
      groupCollapsed() {},
      groupEnd() {},
      error() {},
    },
    document,
    location: {
      hostname: 'job-boards.greenhouse.io',
      href: 'https://job-boards.greenhouse.io/banyansoftware/jobs/5198644007',
    },
    localStorage: {
      values: new Map(Object.entries(initialLocalStorage)),
      getItem(key) {
        return this.values.get(key) || ''
      },
      setItem(key, value) {
        this.values.set(key, value)
      },
    },
    callChatGPT: async (prompt, model, maxTokens, tools, chat) => {
      chatCalls.push({ prompt, model, maxTokens, tools, chat })
      return JSON.stringify(modelData)
    },
    fetchResource,
    generatedTypes,
    sentMessages,
    chatCalls,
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
  ]) {
    vm.runInNewContext(read(file), sandbox, { filename: file })
  }
  vm.runInNewContext(read('client/components/content/content_fillForms.js'), sandbox, {
    filename: 'client/components/content/content_fillForms.js',
  })
  if (stubGenerators) {
    vm.runInContext(`
      generateResume = async () => {
        generatedTypes.push('resume')
        return new Blob(['resume-pdf'], { type: 'application/pdf' })
      }
      generateCoverLetter = async () => {
        generatedTypes.push('coverletter')
        return new Blob(['coverletter-pdf'], { type: 'application/pdf' })
      }
    `, sandbox)
  }

  sandbox.window.userData = {
    resumes: [{ text: JSON.stringify({ text: 'Resume text' }) }],
    coverletters: [{ text: JSON.stringify({ text: 'Cover letter text' }) }],
    bio: [{ text: 'Candidate bio' }],
  }
  sandbox.window.jobPost = { text: 'Job description' }

  return { sandbox, generatedTypes, chatCalls, sentMessages }
}

test('Greenhouse file inputs use semantic upload labels instead of Attach controls', async () => {
  const greenhouse = loadGetFormsContent(createGreenhouseDocument())

  const formFields = await greenhouse.getGreenhouseForm()

  assert.equal(formFields.find((field) => field.selector === '#resume')?.label, 'Resume/CV')
  assert.equal(formFields.find((field) => field.selector === '#resume')?.uploadRole, 'resume')
  assert.equal(formFields.find((field) => field.selector === '#cover_letter')?.label, 'Cover Letter')
  assert.equal(formFields.find((field) => field.selector === '#cover_letter')?.uploadRole, 'coverLetter')
})

test('processForm preserves semantic Greenhouse document uploads omitted by model output', async () => {
  const sourceFormData = [
    {
      id: 'field_1',
      selector: '#resume',
      kind: 'file',
      label: 'Resume/CV',
      required: false,
      currentValue: '',
      options: [],
      uploadRole: 'resume',
      site: 'greenhouse',
    },
    {
      id: 'field_2',
      selector: '#cover_letter',
      kind: 'file',
      label: 'Cover Letter',
      required: false,
      currentValue: '',
      options: [],
      uploadRole: 'coverLetter',
      site: 'greenhouse',
    },
    {
      id: 'field_3',
      selector: '#portfolio',
      kind: 'file',
      label: 'Portfolio',
      required: false,
      currentValue: '',
      options: [],
      uploadRole: null,
      site: 'greenhouse',
    },
  ]
  const { sandbox, generatedTypes } = loadFillFormsContent({
    modelData: { answers: {} },
  })

  const normalizedFields = await sandbox.processForm(sourceFormData)

  const resumeFields = normalizedFields.filter((field) => field.selector === '#resume')
  const coverLetterField = normalizedFields.find((field) => field.selector === '#cover_letter')

  assert.equal(resumeFields.length, 1)
  assert.equal(coverLetterField?.label, 'Cover Letter')
  assert.equal(coverLetterField?.uploadRole, 'coverLetter')
  assert.equal(normalizedFields.some((field) => field.selector === '#portfolio'), false)
  assert.deepEqual(generatedTypes.sort(), ['coverletter', 'resume'])
})

test('Greenhouse cover-letter upload uses the real generator path and updates generated state', async () => {
  const document = createGreenhouseDocument()
  const sourceFormData = [
    {
      id: 'field_1',
      selector: '#cover_letter',
      kind: 'file',
      label: 'Cover Letter',
      required: false,
      currentValue: '',
      options: [],
      uploadRole: 'coverLetter',
      site: 'greenhouse',
    },
  ]
  const generatedYaml = '---\nletter: Tailored MrBeast cover letter\n---'
  const fetchCalls = []
  const chatResponses = [JSON.stringify({ answers: {} }), generatedYaml]
  const { sandbox, sentMessages } = loadFillFormsContent({
    document,
    modelData: { answers: {} },
    stubGenerators: false,
    initialLocalStorage: {
      compressedRes: 'RESUME LATEX TEMPLATE',
      expandedRes: 'RESUME EXPANDED LATEX TEMPLATE',
    },
    fetchResource: async (url, options = {}) => {
      fetchCalls.push({ url, options })
      if (url === 'chrome-extension://extension-id/rsc/compressed_cl.txt') {
        return { text: async () => 'COVER LETTER LATEX TEMPLATE' }
      }
      if (url === 'https://getfrom.net/pandoc') {
        return {
          ok: true,
          blob: async () => new FakeBlob(['coverletter-pdf'], { type: 'application/pdf' }),
        }
      }
      throw new Error(`Unexpected fetchResource URL: ${url}`)
    },
  })
  sandbox.callChatGPT = async (prompt, model, maxTokens, tools, chat) => {
    sandbox.chatCalls.push({ prompt, model, maxTokens, tools, chat })
    return chatResponses.shift()
  }
  sandbox.window.userData = {
    resumes: [{ text: JSON.stringify({ text: 'Resume text' }) }],
    coverletters: [{ text: JSON.stringify({ text: 'Cover letter text' }) }],
    editorData: {
      resume: { id: 1, template: 'Compressed', text: 'Resume text' },
      coverletter: { id: 2, template: 'Compressed', text: 'Cover letter text', tailorText: 'Mention creator operations.' },
    },
    bio: [{ text: 'Candidate bio' }],
  }
  sandbox.window.editorData = sandbox.window.userData.editorData
  sandbox.window.jobPost = { text: 'MrBeast job description' }
  sandbox.window.postData = { id: 5198644007, companyName: 'MrBeast', jobTitle: 'Producer', text: 'MrBeast job description' }

  const normalizedFields = await sandbox.processForm(sourceFormData)

  assert.equal(normalizedFields.length, 1)
  assert.equal(normalizedFields[0].selector, '#cover_letter')
  assert.equal(normalizedFields[0].uploadRole, 'coverLetter')

  const fillResult = await sandbox.window.fillForms({
    fillFormsOptions: JSON.stringify(normalizedFields),
  })
  await new Promise((resolve) => setTimeout(resolve, 10))

  const coverLetterInput = document.getElementById('cover_letter')
  assert.deepEqual(Array.from(fillResult), [true])
  assert.equal(coverLetterInput.files.length, 1)
  assert.equal(coverLetterInput.files[0].name, 'coverletter.pdf')
  assert.deepEqual(coverLetterInput.events, ['mousedown', 'mouseup', 'input', 'change'])

  assert.deepEqual(fetchCalls.map(({ url }) => url), [
    'chrome-extension://extension-id/rsc/compressed_cl.txt',
    'https://getfrom.net/pandoc',
  ])
  const pandocBody = JSON.parse(fetchCalls[1].options.body)
  assert.equal(pandocBody.text, generatedYaml)
  assert.equal(pandocBody.latex, 'COVER LETTER LATEX TEMPLATE')

  const generatedMessage = sentMessages.find((message) => message.toAppAction === 'handleAutoApply')
  assert.equal(generatedMessage?.data.type, 'coverletter')
  assert.equal(generatedMessage?.data.text, generatedYaml)
  assert.match(generatedMessage?.data.base64EncodedData, /^data:application\/pdf;base64,/)
  assert.equal(sandbox.window.postData.coverletter, generatedYaml)
  assert.match(sandbox.window.postData.coverletter64, /^data:application\/pdf;base64,/)
})
