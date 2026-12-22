import assert from 'node:assert/strict'
import test from 'node:test'
import { Control, page } from './application-fixture.js'

// Opaque input names prevent the scanner from inferring roles from IDs.
// Both hidden upload controls have the same visible "Attach" button.
function upload(id, caption) {
  const input = new Control(id, '', 'file')
  input.files = []
  input.getAttribute = name => name === 'aria-label' ? 'Attach' : null
  input.checkVisibility = () => false
  input.labels = [{ textContent: 'Attach', checkVisibility: () => true, querySelector: () => null }]
  const group = {
    querySelector: selector => selector === '.upload-label' ? { textContent: caption } : null,
    getAttribute: () => null,
  }
  input.closest = selector => selector.includes('.field-wrapper') ? group : null
  return input
}

function greenhouse(fields) {
  const fixture = page(fields, { url: 'https://job-boards.greenhouse.io/example/jobs/123' })
  fixture.document.querySelector = selector => selector.includes('.application--container') ? fixture.form : null
  return fixture
}

test('Greenhouse uses the upload captions even when both inputs say Attach', async () => {
  const resume = upload('document_1', 'Resume/CV')
  const letter = upload('document_2', 'Cover Letter')
  const { context } = greenhouse([resume, letter])
  const { stage, fields } = await context.getForms()
  assert.equal(context.jobPage.site, 'Greenhouse')
  assert.equal(stage, 'site')
  assert.deepEqual(Array.from(fields, f => [f.label, f.upload, f.kind, f.editable]), [
    ['Resume/CV', 'resume', 'file', false],
    ['Cover Letter', 'coverletter', 'file', false],
  ])
})

test('Greenhouse attaches supplied PDFs independently of model answers and leaves the portfolio manual', async () => {
  const firstName = new Control('First name')
  const resume = upload('document_1', 'Resume/CV')
  const letter = upload('document_2', 'Cover Letter')
  const portfolio = upload('document_3', 'Portfolio')
  const { apply, calls, storage, messages } = greenhouse([firstName, resume, letter, portfolio])
  storage.postData.resume64 = 'data:application/pdf;base64,' + btoa('resume contents')
  storage.postData.coverletter64 = 'data:application/pdf;base64,' + btoa('letter contents')
  const result = await apply()
  assert.equal(result.stage, 'review')
  assert.equal(result.filled, 2)
  assert.equal(calls.length, 1)
  const { questions } = JSON.parse(JSON.parse(calls[0].options.body).messages[1].content)
  assert.deepEqual(questions.map(q => q.label), ['First name'])
  assert.deepEqual(Array.from(result.review.fields, f => [f.label, f.editable]), [
    ['First name', true], ['Portfolio', false],
  ])
  for (const [input, name, contents] of [[resume, 'resume.pdf', 'resume contents'], [letter, 'coverletter.pdf', 'letter contents']]) {
    assert.equal(input.files.length, 1)
    assert.equal(input.files[0].name, name)
    assert.equal(input.files[0].type, 'application/pdf')
    assert.equal(await input.files[0].text(), contents)
    assert.deepEqual(input.events, ['change'])
  }
  assert.deepEqual(portfolio.files, [])
  assert.deepEqual(portfolio.events, [])
  assert.equal(messages.some(m => ['compileLocalPdf', 'handleAutoApply'].includes(m.toAppAction)), false)
})

test('Greenhouse leaves a cover letter for manual attachment when only text is available', async () => {
  const letter = upload('document_2', 'Cover Letter')
  letter.required = true
  const { apply, review, storage, messages } = greenhouse([letter])
  storage.userData.editorData = { coverletter: { text: 'Draft only', template: 'Compressed' } }
  storage.postData.coverletter = 'Draft only'
  const result = await apply()
  assert.equal(result.stage, 'review')
  assert.equal(result.filled, 0)
  assert.equal(result.review.site, 'Greenhouse')
  assert.equal(result.review.fields.length, 1)
  const [field] = result.review.fields
  assert.equal(field.label, 'Cover Letter')
  assert.equal(field.kind, 'file')
  assert.equal(field.required, true)
  assert.equal(field.editable, false)
  assert.equal((await review(result.review, { action: 'show', fieldId: field.id })).ok, true)
  assert.equal(letter.located, true)
  assert.equal((await review(result.review, { fieldId: field.id, value: 'Draft only' })).ok, false)
  assert.deepEqual(letter.files, [])
  assert.deepEqual(letter.events, [])
  assert.equal(storage.postData.coverletter64, undefined)
  assert.deepEqual(messages, [])
})

test('EU Greenhouse detects the application and keeps employee names and disclosures out of model requests', async () => {
  const questions = [
    'Do you have personal or professional connections to current employees?',
    'If yes, please provide the name(s) of the employee(s) below, otherwise write "N/A"',
    'What is the nature of your relationship with this individual?',
    'Are you willing to undergo background checks?',
    'Are reference checks OK?',
    'What is your notice period/availability to join?',
    'What interview accommodations do you need?',
  ]
  const fields = ['First name', ...questions].map(label => new Control(label))
  const { apply, calls, document, form } = page(fields, {
    url: 'https://job-boards.eu.greenhouse.io/embed/job_app?for=demo&validityToken=private',
    answers: fields.map((_, i) => ({ id: 'field_' + (i + 1), value: i === 0 ? 'Jana' : 'Guess' })),
  })
  document.querySelector = selector => selector.includes('#application-form') ? form : null
  const result = await apply()
  assert.equal(result.review?.site, 'Greenhouse')
  assert.equal(calls.length, 1)
  const payload = JSON.parse(JSON.parse(calls[0].options.body).messages[1].content)
  assert.deepEqual(payload.questions.map(f => f.label), ['First name'])
  assert.doesNotMatch(JSON.stringify(calls), /validityToken|private/)
  assert.equal(result.filled, 1)
  assert.equal(fields[0].value, 'Jana')
  assert.ok(fields.slice(1).every(field => !field.value && !field.events.length))
  assert.deepEqual(Array.from(result.review.fields, f => [f.label, f.editable]), questions.map(q => [q, false]))
  for (const hostname of ['job-boards.eu.greenhouse.io.invalid', 'job-boards-eu.greenhouse.io', 'other.greenhouse.io']) {
    assert.equal(page([], { url: 'https://' + hostname }).context.jobPage.site, undefined)
  }
})
