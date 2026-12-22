import assert from 'node:assert/strict'
import test from 'node:test'
import { Control, dropdown, page, questions } from './application-fixture.js'

// Required questions now go to the applicant through reviewField. A second
// model pass cannot supply missing facts or decide eligibility on their behalf.
const required = field => Object.assign(field, { required: true })
const ashby = 'https://jobs.ashbyhq.com/example/application'
const rippling = 'https://ats.rippling.com/company/jobs/test/apply'

test('Only missing ordinary questions go to the catalog, then the applicant can supply their answer', async () => {
  const name = required(new Control('Full name'))
  const code = required(new Control('Share a code example with a link', '', 'textarea'))
  const visa = required(new Control('Will you require visa sponsorship?', '', 'checkbox'))
  const resume = required(new Control('Resume/CV', '', 'file'))
  const { apply, review, calls, messages, storage } = page([name, code, visa, resume], {
    url: ashby, answers: [{ id: 'field_1', value: 'Test Applicant' }, { id: 'field_3', value: 'No' }],
  })
  storage.postData.resume64 = 'data:application/pdf;base64,' + btoa('Sample PDF')
  const result = await apply()
  assert.equal(result.stage, 'review')
  assert.equal(result.filled, 2)
  assert.equal(name.value, 'Test Applicant')
  assert.equal(await resume.files[0].text(), 'Sample PDF')
  assert.equal(calls.length, 1)
  const asked = questions(calls[0])
  assert.deepEqual(asked.map(q => q.label), [name.name, code.name])
  const catalog = messages.filter(m => m.toAppAction === 'catalogApplicantInfo')
  assert.equal(catalog.length, 1)
  assert.equal(catalog[0].data.profileId, 'sample')
  assert.equal(catalog[0].data.profileSession, 10)
  assert.deepEqual(JSON.parse(JSON.stringify(catalog[0].data.context.formFields)), [asked[1]])
  const [ordinary, protectedField] = result.review.fields
  assert.equal(ordinary.required, true)
  assert.equal(protectedField.editable, false)
  const ownAnswer = 'I wrote a tool to check a migration. https://example.invalid/code'
  assert.equal((await review(result.review, { fieldId: ordinary.id, value: ownAnswer })).ok, true)
  assert.equal(code.value, ownAnswer)
  assert.equal((await review(result.review, { fieldId: protectedField.id, value: 'No' })).ok, false)
  assert.deepEqual(visa.events, [])
  assert.equal(calls.length, 1)
})

test('A required select with a placeholder remains open for an exact, user-supplied option', async () => {
  const department = required(dropdown('Department', { none: 'Select Department', eng: 'Engineering' }, 'none'))
  const office = required(dropdown('Office', { none: 'Please choose an office', home: 'Remote' }, 'none'))
  const { apply, review, calls } = page([department, office], {
    answers: [{ id: 'field_1', value: 'Engineering' }, { id: 'field_2', value: 'Remote', source: 'inferred' }],
  })
  const result = await apply()
  assert.equal(calls.length, 1)
  assert.deepEqual(questions(calls[0]).map(q => q.id), ['field_1', 'field_2'])
  assert.equal(department.value, 'eng')
  assert.equal(office.value, 'none')
  assert.deepEqual(office.events, [])
  assert.equal(result.review.fields.length, 1)
  const field = result.review.fields[0]
  assert.equal(field.label, 'Office')
  assert.equal((await review(result.review, { fieldId: field.id, value: 'Remote' })).ok, true)
  assert.equal(office.value, 'home')
})

for (const [site, url, prompt] of [
  ['Ashby', ashby, 'Tell us about a code project'],
  ['Rippling', rippling, 'Why are you interested in this role?'],
]) {
  test(site + ' reports a required field without leaking other answers, job data or profile secrets', async () => {
    const name = required(new Control('Full name'))
    const interest = required(new Control(prompt, '', 'textarea'))
    const { apply, calls, storage, context } = page([name, interest], {
      url, answers: [{ id: 'field_1', value: 'PRIVATE ANSWER' }, { id: 'field_2', value: '   ' }],
    })
    const logs = []
    context.console = { log: (...args) => logs.push(args), error: (...args) => logs.push(args), warn: (...args) => logs.push(args) }
    storage.userData.bio = [{ text: 'PRIVATE BIO' }]
    storage.userData.editorData = { resume: { text: 'PRIVATE RESUME' } }
    storage.postData.text = 'PRIVATE JOB'
    const result = await apply()
    assert.equal(calls.length, 1)
    assert.equal(name.value, 'PRIVATE ANSWER')
    assert.equal(interest.value, '')
    assert.deepEqual(interest.events, [])
    assert.equal(result.stage, 'review')
    assert.equal(result.review.site, site)
    assert.equal(result.review.fields.length, 1)
    assert.equal(result.review.fields[0].label, prompt)
    assert.equal(result.review.fields[0].required, true)
    assert.doesNotMatch(JSON.stringify([result, logs]), /PRIVATE|fixture-cloud-key|fixture-custom-key/)
  })
}

test('Rippling attaches only the supplied cover letter and leaves SMS, veteran and gender choices manual', async () => {
  const letter = required(new Control('Cover Letter', '', 'file'))
  const group = { innerText: 'coverletter.pdf', getAttribute: () => null, querySelector: () => null }
  letter.closest = selector => selector.includes('.field-wrapper') ? group : null
  const manual = [
    new Control('Consent to SMS updates', '', 'checkbox'),
    dropdown('Veteran status', { '': 'Select', yes: 'Yes', no: 'No' }),
    dropdown('Gender', { '': 'Select', skip: 'Prefer not to say' }),
  ].map(required)
  const { apply, review, calls, storage } = page([letter, ...manual], { url: rippling })
  storage.userData.bio = [{ text: 'SMS text updates: No' }]
  storage.postData.coverletter64 = 'data:application/pdf;base64,' + btoa('Private letter')
  const result = await apply()
  assert.equal(calls.length, 0)
  assert.equal(result.filled, 1)
  assert.equal(letter.files[0].name, 'coverletter.pdf')
  assert.equal(await letter.files[0].text(), 'Private letter')
  assert.equal(result.review.fields.length, 3)
  for (const [i, field] of result.review.fields.entries()) {
    assert.equal(field.editable, false)
    assert.equal((await review(result.review, { fieldId: field.id, value: 'No' })).ok, false)
    assert.deepEqual(manual[i].events, [])
  }
})
