import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const read = (file) => readFileSync(file, 'utf8')

function textElement(innerText, { className = '', attributes = {} } = {}) {
  return {
    innerText,
    textContent: innerText,
    className,
    getAttribute(attribute) {
      if (attribute === 'class') return className || null
      return Object.prototype.hasOwnProperty.call(attributes, attribute) ? attributes[attribute] : null
    },
    hasAttribute(attribute) {
      if (attribute === 'class') return Boolean(className)
      return Object.prototype.hasOwnProperty.call(attributes, attribute)
    },
  }
}

function ashbyField({ id, name, label, description = null, instructions = null }) {
  const input = { id, name, type: 'text', innerText: '' }

  return {
    querySelector(selector) {
      if (selector === 'input, textarea, select') return input
      if (selector === 'label') return textElement(label)
      if (selector === '._description_hkyf8_49') return description ? textElement(description) : null
      if (selector === '._instructions_6k3nb_34') return instructions ? textElement(instructions) : null
      return null
    },
    querySelectorAll() {
      return []
    },
  }
}

function ashbyTextareaField({ id, name, label, required = false }) {
  const textarea = {
    id,
    name,
    type: 'textarea',
    tagName: 'TEXTAREA',
    innerText: '',
    textContent: '',
    required,
    getAttribute(attribute) {
      if (attribute === 'required') return required ? '' : null
      return null
    },
    hasAttribute(attribute) {
      return attribute === 'required' && required
    },
  }

  return {
    querySelector(selector) {
      if (selector === 'input, textarea, select') return textarea
      if (selector === 'label' || selector === 'label.ashby-application-form-question-title') return textElement(label)
      if (selector === '._description_hkyf8_49') return null
      if (selector === '._instructions_6k3nb_34') return null
      return null
    },
    querySelectorAll() {
      return []
    },
  }
}

function ashbyRadioFieldset() {
  const inputs = [
    { id: 'authorized-yes', type: 'radio', checked: false },
    { id: 'authorized-no', type: 'radio', checked: false },
  ]
  const labels = {
    'authorized-yes': 'Yes',
    'authorized-no': 'No',
  }

  return {
    querySelector(selector) {
      if (selector === 'label') return textElement('Are you authorized to work in the United States? *')
      if (selector === 'input[type="checkbox"]') return null
      if (selector === 'input[type="radio"]') return inputs[0]
      const labelMatch = selector.match(/^label\[for="(.+)"\]$/)
      if (labelMatch) return textElement(labels[labelMatch[1]])
      return null
    },
    querySelectorAll(selector) {
      return selector === 'input' ? inputs : []
    },
  }
}

function ashbyCurrentBinaryField({ fieldPath, label, labelOptions = {}, overlapHiddenSelectors = false }) {
  const yesButton = {
    tagName: 'BUTTON',
    innerText: 'Yes',
    textContent: 'Yes',
  }
  const noButton = {
    tagName: 'BUTTON',
    innerText: 'No',
    textContent: 'No',
  }
  const hiddenCheckbox = {
    id: '',
    name: fieldPath,
    type: 'checkbox',
    innerText: '',
    textContent: '',
    getAttribute(attribute) {
      if (attribute === 'tabindex') return '-1'
      return null
    },
  }

  return {
    getAttribute(attribute) {
      if (attribute === 'data-field-path') return fieldPath
      return null
    },
    querySelector(selector) {
      if (selector === 'input, textarea, select') return hiddenCheckbox
      if (selector === 'label' || selector === 'label.ashby-application-form-question-title') return textElement(label, labelOptions)
      if (selector === '._description_hkyf8_49') return null
      if (selector === '._instructions_6k3nb_34') return null
      return null
    },
    querySelectorAll(selector) {
      if (selector === 'button') return [yesButton, noButton]
      if (overlapHiddenSelectors && selector === 'input[type="checkbox"]') return [hiddenCheckbox]
      if (selector === 'input[type="radio"], input[type="checkbox"]') return [hiddenCheckbox]
      return []
    },
  }
}

function createAshbyDocument({
  applicationContainer = 'current',
  renderOverview = true,
  renderApplication = true,
  renderApplicationFields = renderApplication,
  fields: providedFields = null,
  includeFieldset = true,
} = {}) {
  const state = {
    overviewVisible: false,
    applicationVisible: false,
    applicationFieldsVisible: false,
    clicks: [],
  }
  const fields = providedFields || Array.from({ length: 9 }, (_, index) => ashbyField({
    id: `ashby-field-${index + 1}`,
    name: `ashbyField${index + 1}`,
    label: index === 0 ? 'Full Name *' : `Question ${index + 1}`,
  }))
  const fieldset = ashbyRadioFieldset()

  const overviewButton = {
    click() {
      state.clicks.push('overview')
      if (renderOverview) {
        setTimeout(() => {
          state.overviewVisible = true
        }, 5)
      }
    },
  }
  const applicationButton = {
    click() {
      state.clicks.push('application')
      if (renderApplication) {
        setTimeout(() => {
          state.applicationVisible = true
          state.applicationFieldsVisible = renderApplicationFields
        }, 5)
      }
    },
  }

  const document = {
    getElementById(id) {
      if (id === 'job-overview') return overviewButton
      if (id === 'job-application-form') return applicationButton
      return null
    },
    querySelector(selector) {
      if (selector === '#overview') return state.overviewVisible ? textElement('Axle Energy overview') : null
      if (selector === '.ashby-job-posting-left-pane') return textElement('Finance Function Lead')
      if (selector === '.ashby-application-form-container') {
        return state.applicationVisible && applicationContainer === 'current'
          ? textElement('Current application form')
          : null
      }
      if (selector === '.application--container') {
        return state.applicationVisible && applicationContainer === 'legacy'
          ? textElement('Legacy application form')
          : null
      }
      if (selector === '.ashby-survey-form-container') return state.applicationVisible ? textElement('Survey form') : null
      return null
    },
    querySelectorAll(selector) {
      if (selector === 'div.ashby-application-form-field-entry' || selector === '.ashby-application-form-field-entry') {
        return state.applicationFieldsVisible ? fields : []
      }
      if (selector === 'fieldset') {
        return state.applicationFieldsVisible && includeFieldset ? [fieldset] : []
      }
      return []
    },
  }

  return { document, state }
}

function loadAshbyContent(document) {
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
      hostname: 'jobs.ashbyhq.com',
      href: 'https://jobs.ashbyhq.com/axle-careers/example/application',
    },
    setTimeout,
    clearTimeout,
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

function assertExtractedAshbyFields(formFields) {
  assert.equal(formFields.length, 10)
  assert.deepEqual(Object.keys(formFields[0]), ['id', 'selector', 'kind', 'label', 'required', 'currentValue', 'options', 'uploadRole', 'site'])
  assert.deepEqual(JSON.parse(JSON.stringify(formFields[0])), {
    id: 'field_1',
    selector: '#ashby-field-1',
    kind: 'text',
    label: 'Full Name *',
    required: true,
    currentValue: '',
    options: [],
    uploadRole: null,
    site: 'ashby',
  })
  assert.equal(formFields.at(-1).kind, 'radio')
  assert.equal(formFields.at(-1).label, 'Are you authorized to work in the United States? *')
  assert.deepEqual(JSON.parse(JSON.stringify(formFields.at(-1).options.map((option) => [option.selector, option.label]))), [
    ['#authorized-yes', 'Yes'],
    ['#authorized-no', 'No'],
  ])
}

test('Ashby form extraction waits for current application container and fields', async () => {
  const { document, state } = createAshbyDocument()
  const ashby = loadAshbyContent(document)

  const formFields = await ashby.getAshbyHqForm({
    ashbyWaitOptions: { timeoutMs: 200, intervalMs: 1 },
  })

  assert.deepEqual(state.clicks, ['overview', 'application'])
  assertExtractedAshbyFields(formFields)
})

test('Ashby form extraction still supports the legacy application container', async () => {
  const { document, state } = createAshbyDocument({ applicationContainer: 'legacy' })
  const ashby = loadAshbyContent(document)

  const formFields = await ashby.getAshbyHqForm({
    ashbyWaitOptions: { timeoutMs: 200, intervalMs: 1 },
  })

  assert.deepEqual(state.clicks, ['overview', 'application'])
  assertExtractedAshbyFields(formFields)
})

test('Ashby current Yes/No button controls extract as one semantic binary group', async () => {
  const fieldPath = '1d1f1ab4-c0fb-4a31-bd1d-sponsorship'
  const question = 'Will you require visa sponsorship now or in the future? *'
  const { document } = createAshbyDocument({
    fields: [ashbyCurrentBinaryField({ fieldPath, label: question })],
    includeFieldset: false,
  })
  const ashby = loadAshbyContent(document)

  const formFields = await ashby.getAshbyHqForm({
    ashbyWaitOptions: { timeoutMs: 200, intervalMs: 1 },
  })

  assert.equal(formFields.length, 1)
  assert.deepEqual(JSON.parse(JSON.stringify(formFields[0])), {
    id: 'field_1',
    selector: `.ashby-application-form-field-entry[data-field-path="${fieldPath}"]`,
    kind: 'checkbox',
    label: question,
    required: true,
    currentValue: '',
    options: [
      {
        value: 'Yes',
        label: 'Yes',
        selector: `.ashby-application-form-field-entry[data-field-path="${fieldPath}"] button:nth-of-type(1)`,
      },
      {
        value: 'No',
        label: 'No',
        selector: `.ashby-application-form-field-entry[data-field-path="${fieldPath}"] button:nth-of-type(2)`,
      },
    ],
    uploadRole: null,
    site: 'ashby',
  })
  assert.equal(
    formFields.some((field) => field.options?.some((option) => option.querySelector === `input[name='${fieldPath}']`)),
    false,
  )
  assert.equal(
    formFields.some((field) => field.options?.some((option) => option.displayText === '' || option.value === '')),
    false,
  )
})

test('Ashby current Yes/No hidden checkbox is deduped across overlapping selectors', async () => {
  const fieldPath = '1d1f1ab4-c0fb-4a31-bd1d-overlap'
  const question = 'Are you legally authorized to work in the United States? *'
  const { document } = createAshbyDocument({
    fields: [ashbyCurrentBinaryField({ fieldPath, label: question, overlapHiddenSelectors: true })],
    includeFieldset: false,
  })
  const ashby = loadAshbyContent(document)

  const formFields = await ashby.getAshbyHqForm({
    ashbyWaitOptions: { timeoutMs: 200, intervalMs: 1 },
  })

  assert.equal(formFields.length, 1)
  assert.equal(formFields[0].label, question)
  assert.deepEqual(JSON.parse(JSON.stringify(formFields[0].options.map((option) => option.label))), ['Yes', 'No'])
})

test('Ashby textarea requiredness is detected from the DOM control when the label omits a star', async () => {
  const codePrompt = "Please share an example of code that you've written that you're particularly proud of. Do not paste the code here, but feel free to post a link to a repo. Write the word 'rubber duck' at the end of your answer. Discuss what you built, what it did, and why you think it's worth sharing."
  const { document } = createAshbyDocument({
    fields: [ashbyTextareaField({
      id: 'ashby-code-example',
      name: 'codeExample',
      label: codePrompt,
      required: true,
    })],
    includeFieldset: false,
  })
  const ashby = loadAshbyContent(document)

  const formFields = await ashby.getAshbyHqForm({
    ashbyWaitOptions: { timeoutMs: 200, intervalMs: 1 },
  })

  assert.equal(formFields.length, 1)
  assert.equal(formFields[0].label, codePrompt)
  assert.equal(formFields[0].required, true)
})

for (const [requiredSignal, labelOptions] of [
  ['required class substring', { className: 'ashby-application-form-question-title _required_2Nw88' }],
  ['aria-required attribute', { attributes: { 'aria-required': 'true' } }],
  ['required attribute', { attributes: { required: '' } }],
]) {
  test(`Ashby current Yes/No requiredness is detected from label ${requiredSignal}`, async () => {
    const fieldPath = `1d1f1ab4-c0fb-4a31-bd1d-sponsorship-${requiredSignal.replaceAll(' ', '-')}`
    const question = 'Will you require visa sponsorship now or in the future?'
    const { document } = createAshbyDocument({
      fields: [ashbyCurrentBinaryField({ fieldPath, label: question, labelOptions })],
      includeFieldset: false,
    })
    const ashby = loadAshbyContent(document)

    const formFields = await ashby.getAshbyHqForm({
      ashbyWaitOptions: { timeoutMs: 200, intervalMs: 1 },
    })

    assert.equal(formFields.length, 1)
    assert.equal(formFields[0].label, question)
    assert.equal(formFields[0].required, true)
    assert.deepEqual(JSON.parse(JSON.stringify(formFields[0].options.map((option) => option.label))), ['Yes', 'No'])
  })
}

test('Ashby form extraction fails clearly when application fields never render', async () => {
  const { document } = createAshbyDocument({ renderApplicationFields: false })
  const ashby = loadAshbyContent(document)

  await assert.rejects(
    () => ashby.getAshbyHqForm({
      ashbyWaitOptions: { timeoutMs: 20, intervalMs: 1 },
    }),
    /Ashby Apply failed: application form fields did not appear within 20ms/,
  )
})
