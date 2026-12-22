import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const read = (file) => readFileSync(file, 'utf8')

const codePrompt = "Please share an example of code that you've written that you're particularly proud of. Do not paste the code here, but feel free to post a link to a repo. Write the word 'rubber duck' at the end of your answer. Discuss what you built, what it did, and why you think it's worth sharing."
const sponsorshipQuestion = 'Will you require visa sponsorship now or in the future?'
const sponsorshipSelector = '.ashby-application-form-field-entry[data-field-path="sponsorship"]'

function requiredSourceFormData() {
  return [
    {
      id: 'field_1',
      selector: '[name="fullName"]',
      kind: 'text',
      label: 'Full name',
      required: true,
      currentValue: '',
      options: [],
      uploadRole: null,
      site: 'ashby',
    },
    {
      id: 'field_2',
      selector: '[name="codeExample"]',
      kind: 'textarea',
      label: codePrompt,
      required: true,
      currentValue: '',
      options: [],
      uploadRole: null,
      site: 'ashby',
    },
    {
      id: 'field_3',
      selector: sponsorshipSelector,
      kind: 'checkbox',
      label: sponsorshipQuestion,
      required: true,
      currentValue: '',
      options: [
        {
          value: 'Yes',
          label: 'Yes',
          selector: `${sponsorshipSelector} button:nth-of-type(1)`,
        },
        {
          value: 'No',
          label: 'No',
          selector: `${sponsorshipSelector} button:nth-of-type(2)`,
        },
      ],
      uploadRole: null,
      site: 'ashby',
    },
    {
      id: 'field_4',
      selector: '#resume',
      kind: 'file',
      label: 'Resume/CV',
      required: true,
      currentValue: '',
      options: [],
      uploadRole: 'resume',
      site: 'ashby',
    },
  ]
}

function loadProcessFormContent({ responses }) {
  const calls = []
  const logs = []
  const generatedTypes = []
  const pendingResponses = [...responses]
  const sandbox = {
    Blob,
    chrome: { runtime: { sendMessage() {} } },
    console: {
      log(...args) {
        logs.push(args)
      },
      table(...args) {
        logs.push(args)
      },
      group() {},
      groupCollapsed() {},
      groupEnd() {},
      error(...args) {
        logs.push(args)
      },
    },
    document: {
      getElementById() {
        return null
      },
      querySelector() {
        return null
      },
    },
    localStorage: {
      getItem() { return '' },
      setItem() {},
    },
    callChatGPT: async (prompt) => {
      calls.push(prompt)
      const response = pendingResponses.shift()
      if (response === undefined) {
        throw new Error('Unexpected model call')
      }
      return typeof response === 'string' ? response : JSON.stringify(response)
    },
    generatedTypes,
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

  sandbox.window.userData = {
    resumes: [{ text: JSON.stringify({ text: 'PRIVATE RESUME TEXT' }) }],
    bio: [{ text: 'PRIVATE BIO TEXT' }],
    openaikey: [{ text: 'sk-private-test-key' }],
  }
  sandbox.window.jobPost = { text: 'PRIVATE JOB POST TEXT' }

  return { sandbox, calls, logs, generatedTypes }
}

test('processForm repairs omitted required text fields once with only targeted source fields', async () => {
  const repairedCodeAnswer = 'I built a migration verifier that caught stale writes and made the release safer. rubber duck'
  const { sandbox, calls, logs, generatedTypes } = loadProcessFormContent({
    responses: [
      {
        answers: {
          field_1: { value: 'Test Applicant', source: 'explicit' },
          field_3: { value: '', source: 'inferred' },
        },
      },
      {
        answers: {
          field_2: { value: repairedCodeAnswer, source: 'inferred', reason: 'Answered the prompt from saved context.' },
          field_3: { value: 'No', source: 'explicit' },
        },
      },
    ],
  })

  const normalizedFields = await sandbox.processForm(requiredSourceFormData())

  assert.equal(calls.length, 2)
  const repairPrompt = calls[1]
  const repairSystemText = repairPrompt.map((message) => message.content).join('\n')
  assert.match(repairSystemText, /Repair omitted required answers/i)
  assert.match(repairSystemText, /Answer only the required IDs/i)
  assert.match(repairSystemText, /PRIVATE BIO TEXT/)
  assert.match(repairSystemText, /PRIVATE RESUME TEXT/)
  assert.match(repairSystemText, /PRIVATE JOB POST TEXT/)

  const repairPayload = JSON.parse(repairPrompt.at(-1).content)
  assert.deepEqual(repairPayload.requiredIds, ['field_2', 'field_3'])
  assert.equal(JSON.stringify(repairPayload).includes('Full name'), false)
  assert.equal(JSON.stringify(repairPayload).includes('Resume/CV'), false)

  const codeFields = normalizedFields.filter((field) => field.selector === '[name="codeExample"]')
  const sponsorshipFields = normalizedFields.filter((field) => field.selector === sponsorshipSelector)
  const resumeFields = normalizedFields.filter((field) => field.selector === '#resume')

  assert.equal(codeFields.length, 1)
  assert.equal(codeFields[0].answer.value, repairedCodeAnswer)
  assert.equal(codeFields[0].answer.value.endsWith('rubber duck'), true)
  assert.equal(sponsorshipFields.length, 1)
  assert.equal(sponsorshipFields[0].answer.value, 'No')
  assert.equal(resumeFields.length, 1)
  assert.equal(resumeFields[0].uploadRole, 'resume')
  assert.deepEqual(generatedTypes, ['resume'])

  const combinedLogs = JSON.stringify(logs)
  assert.equal(combinedLogs.includes('PRIVATE BIO TEXT'), false)
  assert.equal(combinedLogs.includes('PRIVATE RESUME TEXT'), false)
  assert.equal(combinedLogs.includes('PRIVATE JOB POST TEXT'), false)
  assert.equal(combinedLogs.includes(repairedCodeAnswer), false)
})

test('processForm treats placeholder current values as unresolved for answer merge and repair', async () => {
  const { sandbox, calls } = loadProcessFormContent({
    responses: [
      { answers: { field_1: { value: 'Engineering', source: 'explicit' } } },
      { answers: { field_2: { value: 'Remote', source: 'inferred', reason: 'Matched the role context.' } } },
    ],
  })
  const fields = [
    {
      id: 'field_1',
      selector: '#department',
      kind: 'select',
      label: 'Department',
      required: true,
      currentValue: 'Select Department',
      options: [{ value: 'engineering', label: 'Engineering' }],
      uploadRole: null,
      site: 'generic',
    },
    {
      id: 'field_2',
      selector: '#office',
      kind: 'select',
      label: 'Office',
      required: true,
      currentValue: 'Please choose an office',
      options: [{ value: 'remote', label: 'Remote' }],
      uploadRole: null,
      site: 'generic',
    },
  ]

  const processed = await sandbox.processForm(fields)

  assert.equal(calls.length, 2)
  assert.deepEqual(JSON.parse(calls[1].at(-1).content).requiredIds, ['field_2'])
  assert.deepEqual(JSON.parse(JSON.stringify(processed.map((field) => [field.id, field.answer.value]))), [
    ['field_1', 'Engineering'],
    ['field_2', 'Remote'],
  ])
})

test('processForm rejects after one failed repair with a sanitized required-field error', async () => {
  const { sandbox, calls } = loadProcessFormContent({
    responses: [
      {
        answers: {
          field_1: { value: 'TOP SECRET EXISTING ANSWER', source: 'explicit' },
        },
      },
      {
        answers: {
          field_2: { value: '   ', source: 'inferred' },
        },
      },
    ],
  })

  await assert.rejects(
    () => sandbox.processForm(requiredSourceFormData()),
    (error) => {
      assert.match(error.message, /required fields/i)
      assert.match(error.message, new RegExp(codePrompt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
      assert.match(error.message, new RegExp(sponsorshipQuestion.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
      assert.equal(error.message.includes('PRIVATE BIO TEXT'), false)
      assert.equal(error.message.includes('PRIVATE RESUME TEXT'), false)
      assert.equal(error.message.includes('PRIVATE JOB POST TEXT'), false)
      assert.equal(error.message.includes('sk-private-test-key'), false)
      assert.equal(error.message.includes('TOP SECRET EXISTING ANSWER'), false)
      return true
    },
  )

  assert.equal(calls.length, 2)
})

test('processForm rejects unresolved required Rippling fields after one failed repair', async () => {
  const ripplingPrompt = 'Why are you interested in this role?'
  const fields = [
    {
      id: 'field_1',
      selector: 'input[name="fullName"]',
      kind: 'text',
      label: 'Full name',
      required: true,
      currentValue: '',
      options: [],
      uploadRole: null,
      site: 'rippling',
    },
    {
      id: 'field_2',
      selector: 'textarea[name="interest"]',
      kind: 'textarea',
      label: ripplingPrompt,
      required: true,
      currentValue: '',
      options: [],
      uploadRole: null,
      site: 'rippling',
    },
  ]
  const { sandbox, calls } = loadProcessFormContent({
    responses: [
      {
        answers: {
          field_1: { value: 'TOP SECRET RIPPLING ANSWER', source: 'explicit' },
        },
      },
      {
        answers: {
          field_2: { value: '   ', source: 'inferred' },
        },
      },
    ],
  })

  await assert.rejects(
    () => sandbox.processForm(fields),
    (error) => {
      assert.match(error.message, /required fields/i)
      assert.match(error.message, new RegExp(ripplingPrompt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
      assert.equal(error.message.includes('PRIVATE BIO TEXT'), false)
      assert.equal(error.message.includes('PRIVATE RESUME TEXT'), false)
      assert.equal(error.message.includes('PRIVATE JOB POST TEXT'), false)
      assert.equal(error.message.includes('sk-private-test-key'), false)
      assert.equal(error.message.includes('TOP SECRET RIPPLING ANSWER'), false)
      return true
    },
  )

  assert.equal(calls.length, 2)
  const repairPayload = JSON.parse(calls[1].at(-1).content)
  assert.deepEqual(repairPayload.requiredIds, ['field_2'])
  assert.equal(JSON.stringify(repairPayload).includes('Full name'), false)
  assert.equal(JSON.stringify(repairPayload).includes(ripplingPrompt), false)
})

function ripplingRegressionFormData() {
  const smsSelector = 'input[name="sms_opt_in"]'
  return [
    {
      id: 'field_1',
      selector: 'input[data-testid="input-cover_letter"]',
      kind: 'file',
      label: 'Cover Letter',
      required: false,
      currentValue: '',
      options: [],
      uploadRole: 'coverLetter',
      site: 'rippling',
    },
    {
      id: 'field_2',
      selector: smsSelector,
      kind: 'radio',
      label: 'Consent to receive text message updates about this job application',
      required: false,
      currentValue: '',
      options: [
        { value: 'true', label: 'Yes - I consent to receiving text messages', selector: `${smsSelector}[value="true"]` },
        { value: 'false', label: 'No - I do not consent to receiving text messages', selector: `${smsSelector}[value="false"]` },
      ],
      uploadRole: null,
      site: 'rippling',
    },
    {
      id: 'field_3',
      selector: '[data-testid="eeoc.veteranStatus"] [role="combobox"]',
      kind: 'select',
      label: 'Veteran Status',
      required: false,
      currentValue: '',
      options: [
        { value: 'not_veteran', label: 'I am not a protected veteran' },
        { value: 'decline', label: "I don't wish to answer" },
      ],
      uploadRole: null,
      site: 'rippling',
    },
    {
      id: 'field_4',
      selector: '[data-testid="eeoc.gender"] [role="combobox"]',
      kind: 'select',
      label: 'Gender',
      required: false,
      currentValue: '',
      options: [
        { value: 'woman', label: 'Woman' },
        { value: 'decline', label: "I don't wish to answer" },
      ],
      uploadRole: null,
      site: 'rippling',
    },
  ]
}

test('Rippling processing preserves cover letter upload, honors SMS preference, and does not blanket-decline protected fields', async () => {
  const { sandbox, calls, generatedTypes } = loadProcessFormContent({
    responses: [
      {
        answers: {
          field_2: { value: 'Yes - I consent to receiving text messages', source: 'inferred' },
          field_3: { value: 'I am not a protected veteran', source: 'inferred', reason: 'Selected the available veteran-status option.' },
        },
      },
    ],
  })
  sandbox.window.userData.bio = [{ text: 'SMS/text message updates: No - I do not consent to receiving text messages.' }]

  const normalizedFields = await sandbox.processForm(ripplingRegressionFormData())
  const bySelector = new Map(normalizedFields.map((field) => [field.selector, field]))

  assert.equal(calls.length, 1)
  assert.equal(bySelector.get('input[data-testid="input-cover_letter"]').uploadRole, 'coverLetter')
  assert.equal(bySelector.get('input[name="sms_opt_in"]').answer.value, 'No - I do not consent to receiving text messages')
  assert.equal(bySelector.get('input[name="sms_opt_in"]').answerSource, 'explicit')
  assert.equal(bySelector.get('[data-testid="eeoc.veteranStatus"] [role="combobox"]').answer.value, 'I am not a protected veteran')
  assert.equal(bySelector.get('[data-testid="eeoc.veteranStatus"] [role="combobox"]').answerSource, 'assumption')
  assert.equal(bySelector.has('[data-testid="eeoc.gender"] [role="combobox"]'), false)
  assert.equal(normalizedFields.some((field) => field.answer?.value === "I don't wish to answer"), false)
  assert.deepEqual(generatedTypes, ['coverletter'])
  assert.equal(sandbox.window.freeJobAppsAssumptions.some((field) => field.selector === '[data-testid="eeoc.veteranStatus"] [role="combobox"]'), true)
})
