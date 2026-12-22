import assert from 'node:assert/strict'
import test from 'node:test'
import { Control, dropdown, page, questions } from './application-fixture.js'

// Exercise the manifest message boundary. Element references never leave the tab.
const contract = ['editable', 'id', 'kind', 'label', 'options', 'required']
const rippling = 'https://ats.rippling.com/example/jobs/sample/apply'

test('Copied descriptors, obsolete answer maps, duplicate IDs and arbitrary destinations cannot write', async () => {
  for (const answers of [
    { field_1: { value: 'Old format' } },
    [{ id: 'field_1', userSelection: 'Copied answer', querySelector: '#other' }],
    [{ id: 'field_1', value: 'One' }, { id: 'field_1', value: 'Two' }],
    [{ id: 'field_99', value: 'Unknown', selector: '#other' }],
  ]) {
    const controls = [new Control('First name'), new Control('Last name')]
    const { apply } = page(controls, { answers })
    const result = await apply()
    assert.equal(result.stage, 'review')
    assert.equal(result.filled, 0)
    assert.deepEqual(controls.map(c => c.events), [[], []])
    assert.deepEqual(controls.map(c => c.value), ['', ''])
  }
})

test('Generic extraction provides distinct IDs, semantic upload roles and only public review metadata', async () => {
  const controls = [
    Object.assign(new Control('Full name'), { required: true }),
    dropdown('State', { '': 'Select', NC: 'North Carolina' }),
    new Control('Resume/CV', '', 'file'),
    new Control('Secret', '', 'password'), new Control('Submit', '', 'submit'),
  ]
  const { context, apply, calls } = page(controls)
  const { fields, stage } = await context.getForms()
  assert.equal(stage, 'generic')
  assert.equal(fields.length, 3)
  assert.equal(fields[2].upload, 'resume')
  const pending = (await apply()).review.fields
  assert.equal(pending.length, 3)
  assert.equal(new Set(pending.map(f => f.id)).size, 3)
  for (const field of [...pending, ...questions(calls[0])]) assert.deepEqual(Object.keys(field).sort(), contract)
  assert.deepEqual(questions(calls[0]).map(q => q.label), ['Full name', 'State'])
  assert.equal(pending[0].required, true)
  assert.deepEqual([...pending[1].options], ['North Carolina'])
  assert.equal(pending[2].editable, false)
})

test('Native selects replace only a placeholder and leave configured values untouched', async () => {
  const state = dropdown('State', { none: 'Select...', NC: 'North Carolina' }, 'none')
  const country = dropdown('Country', { '1': 'USA', '2': 'Canada' }, '1')
  const { apply, calls } = page([state, country], { answers: [
    { id: 'field_1', value: 'North Carolina' }, { id: 'field_2', value: 'Canada' },
  ] })
  assert.equal((await apply()).filled, 1)
  assert.deepEqual(questions(calls[0]).map(q => q.label), ['State'])
  assert.equal(state.value, 'NC')
  assert.equal(country.value, '1')
  assert.deepEqual(country.events, [])
})

test('Only generic Load Job text requests further cleaning and page form data is excluded', async () => {
  for (const isAts of [false, true]) {
    const host = isAts ? 'jobs.lever.co' : 'jobs.example.invalid'
    const { send, document, messages } = page([], { url: 'https://' + host + '/example?token=hidden' })
    const description = 'Position overview and qualifications for the role. '.repeat(4)
    const original = {
      textContent: description + 'PRIVATE RESPONSE',
      cloneNode() {
        const copy = {
          textContent: this.textContent,
          querySelectorAll: selector => selector.includes('form') ? [{ remove() { copy.textContent = description } }] : [],
        }
        return copy
      },
    }
    document.querySelectorAll = selector => selector.includes('.section-wrapper') ? [original] : []
    document.body = original
    const result = await send('getPost')
    const message = messages.find(m => m.toAppAction === 'handleAutoLoad')
    assert.equal(message.data.needsCleaning, !isAts)
    assert.equal(message.data.newPostData.text, result.text)
    assert.ok(result.text.includes(description.trim()))
    assert.doesNotMatch(result.text, /PRIVATE RESPONSE|token=hidden/)
    assert.ok(original.textContent.endsWith('PRIVATE RESPONSE'))
  }
})

function radioGroup() {
  const group = new Control('Work authorization', '', 'custom')
  const legend = { textContent: 'Are you legally authorized to work?' }
  const fieldset = { querySelector: () => legend, getAttribute: () => null }
  const radios = ['Yes', 'No'].map(label => {
    const field = new Control('choice', label, 'radio')
    field.getAttribute = attr => attr === 'aria-label' ? label : null
    field.closest = selector => selector.includes('fieldset') ? fieldset : null
    return field
  })
  group.matches = selector => selector.includes('radiogroup')
  group.querySelector = () => radios[0]
  return { group, radios }
}

test('A radio option retains its fieldset question and cannot answer legal status automatically', async () => {
  const { radios } = radioGroup()
  const { apply, calls, review } = page(radios)
  const result = await apply()
  assert.equal(calls.length, 0)
  assert.equal(result.review.fields.length, 2)
  for (const [i, field] of result.review.fields.entries()) {
    assert.equal(field.label, 'Are you legally authorized to work? / ' + radios[i].value)
    assert.equal(field.editable, false)
    assert.equal((await review(result.review, { fieldId: field.id, value: 'Yes' })).ok, false)
    assert.deepEqual(radios[i].events, [])
  }
})

test('A choice wrapper never duplicates child controls or reopens a completed radio group', async () => {
  const { group, radios } = radioGroup()
  const { apply, calls, context } = page([group, ...radios])
  const { fields } = await context.getForms()
  assert.deepEqual(Array.from(fields, field => field.el), radios)
  radios[1].checked = true
  assert.equal((await apply()).stage, 'complete')
  assert.equal(calls.length, 0)
  assert.equal(radios[1].checked, true)
  assert.deepEqual(group.events, [])
})

test('A copied selector cannot redirect a fill, change existing answers, consent to SMS or submit', async () => {
  const name = new Control('Name', 'Already filled')
  const city = new Control('City')
  const sms = new Control('Consent to SMS updates', '', 'checkbox')
  const resume = new Control('Resume', '', 'file')
  const submit = new Control('Submit', '', 'submit')
  const { apply, storage, calls } = page([name, city, sms, resume, submit], { answers: [
    { id: 'field_1', selector: '#Submit', value: 'Annapolis' },
    { id: 'field_2', value: 'Yes', action: 'click' },
  ] })
  storage.postData.resume64 = 'data:application/pdf;base64,' + btoa('Sample')
  const result = await apply()
  assert.equal(result.filled, 2)
  assert.equal(city.value, 'Annapolis')
  assert.equal(name.value, 'Already filled')
  assert.equal(resume.files[0].name, 'resume.pdf')
  assert.deepEqual(questions(calls[0]).map(q => q.label), ['City'])
  assert.deepEqual([name.events, sms.events, submit.events], [[], [], []])
})

test('Required omissions appear once in the catalog with no invented or repeated answer', async () => {
  const office = Object.assign(new Control('Office'), { required: true })
  const { apply, messages, calls } = page([new Control('First name'), office], { answers: [{ id: 'field_1', value: 'Jana' }] })
  const result = await apply()
  assert.equal(calls.length, 1)
  const catalog = messages.filter(m => m.toAppAction === 'catalogApplicantInfo')
  assert.equal(catalog.length, 1)
  assert.deepEqual(Array.from(catalog[0].data.context.formFields, field => field.id), ['field_2'])
  assert.deepEqual(Array.from(result.review.fields, field => field.label), ['Office'])
  assert.equal(office.value, '')
})

function combo(name) {
  const control = new Control(name)
  control.getAttribute = attr => attr === 'role' ? 'combobox' : attr === 'aria-label' ? name : null
  control.matches = selector => selector.includes('combobox')
  control.querySelector = () => null
  return control
}

test('A replaced custom choice invalidates the old review before any click or update', async () => {
  const original = combo('Department')
  const fields = [original]
  const { apply, review } = page(fields)
  const state = (await apply()).review
  const replacement = combo('Department')
  fields[0] = replacement
  original.isConnected = false
  assert.equal((await review(state, { action: 'show', fieldId: state.fields[0].id })).ok, false)
  assert.deepEqual([original.events, replacement.events], [[], []])
})

for (const [site, url, question] of [
  ['Generic', undefined, 'Department'],
  ['Rippling', rippling, 'Veteran status'],
]) {
  test(site + ' custom choices remain manual even with an unrelated menu and delayed options', async () => {
    const choice = combo(question)
    const owned = new Control('Engineering')
    const unrelated = new Control('Other menu')
    const { apply, review, context, calls, document } = page([choice], { url })
    let optionsMounted = false
    context.delay = async () => { optionsMounted = true }
    const query = document.querySelectorAll
    document.querySelectorAll = selector => selector.includes('option') ? [unrelated, ...(optionsMounted ? [owned] : [])] : query(selector)
    const state = (await apply()).review
    assert.equal(optionsMounted, true)
    assert.equal(calls.length, 0)
    const target = { fieldId: state.fields[0].id, value: 'Engineering' }
    assert.equal((await review(state, target)).ok, false)
    assert.equal((await review(state, { ...target, action: 'show' })).ok, true)
    assert.equal(choice.located, true)
    assert.deepEqual([choice.events, owned.events, unrelated.events], [[], [], []])
  })
}

test('A controlled select that reverts the change stays unresolved', async () => {
  const control = dropdown('Department', { '': 'Choose', eng: 'Engineering' })
  control.dispatchEvent = event => { control.events.push(event.type); control.value = '' }
  const { apply } = page([control], { answers: [{ id: 'field_1', value: 'Engineering' }] })
  const result = await apply()
  assert.equal(result.stage, 'review')
  assert.equal(result.filled, 0)
  assert.equal(result.review.fields[0].label, 'Department')
  assert.deepEqual(control.events, ['input', 'change'])
})

test('Review locates an unchecked toggle without clicking or double-toggling it', async () => {
  const toggle = new Control('Employment preference', '', 'checkbox')
  toggle.checked = false
  toggle.click = () => { toggle.checked = !toggle.checked; toggle.events.push('click') }
  const { apply, review } = page([toggle])
  const state = (await apply()).review
  const fieldId = state.fields[0].id
  assert.equal((await review(state, { action: 'show', fieldId })).ok, true)
  assert.equal((await review(state, { fieldId, value: 'true' })).ok, false)
  assert.equal(toggle.checked, false)
  assert.deepEqual(toggle.events, [])
})
