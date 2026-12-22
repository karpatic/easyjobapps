import assert from 'node:assert/strict'
import test from 'node:test'
import { Control, dropdown, page, questions } from './application-fixture.js'

const url = 'https://sample.bamboohr.com/careers/66'
const authorization = 'Are you legally authorized to work in the United States?'
const description = 'We are hiring a Video Editor. Responsibilities include editing footage, adding captions and preparing the finished video for distribution.'

function bamboo(start = 'application', answers = []) {
  const weekend = {
    getAttribute: () => null,
    querySelector: selector => selector.includes('legend') ? { textContent: 'Can you work weekends?' } : null,
  }
  const weekendChoice = answer => {
    const radio = new Control('weekends.value', answer.toLowerCase(), 'radio')
    radio.id = 'weekends' + answer
    radio.checked = false
    radio.closest = selector => selector.includes('fieldset') ? weekend : null
    radio.getAttribute = name => name === 'aria-label' ? answer : null
    return radio
  }
  const controls = {
    firstName: new Control('First Name'),
    emailAddress: new Control('Email Address', '', 'email'),
    workAuthorization: new Control(authorization),
    streetAddress: new Control('Address'),
    city: new Control('City'),
    state: dropdown('State', { '': 'Select', NC: 'North Carolina', CA: 'California' }),
    zip: new Control('ZIP'),
    countryId: dropdown('Country', { '': 'Select', '1': 'United States', '2': 'Canada' }, '1'),
    resumeFile: new Control('Resume', '', 'file'),
    weekendsYes: weekendChoice('Yes'),
    weekendsNo: weekendChoice('No'),
    veteran: new Control('Veteran status'),
    submit: new Control('Submit', '', 'submit'),
  }
  for (const [id, field] of Object.entries(controls)) {
    field.id = id
    field.required = ['firstName', 'streetAddress', 'city', 'state', 'zip', 'countryId'].includes(id)
  }
  const fixture = page(Object.values(controls), { url, answers })
  fixture.storage.userData.bio = [{ text: 'First name Jana. Email jana@example.invalid.' }]
  const { document, form } = fixture
  form.id = 'applicationForm'
  const state = { view: start, clicks: [] }
  const buttons = {
    application: { textContent: 'Apply for This Job', click() { state.clicks.push('apply'); state.view = 'application' } },
    description: { textContent: 'View Job Description', click() { state.clicks.push('description'); state.view = 'description' } },
  }
  const section = {
    cloneNode: () => ({ textContent: state.view === 'description' ? description : '', querySelectorAll: () => [] }),
  }
  document.body = { ...section, ...form, id: 'body', querySelectorAll: () => [] }
  document.querySelector = selector => {
    if (selector === 'h1') return { textContent: 'Video Editor' }
    if (selector === 'form#applicationForm' && state.view === 'application') return form
    return null
  }
  document.querySelectorAll = selector => {
    if (selector === 'main#micro-container2') return [section]
    if (selector.split(',').includes('form')) return state.view === 'application' ? [form] : []
    if (selector.includes('button')) return [state.view === 'description' ? buttons.application : buttons.description]
    return []
  }
  return { ...fixture, controls, state, buttons }
}

test('BambooHR detects tenant subdomains and treats the corporate site and lookalikes as generic', () => {
  for (const [host, expected] of [
    ['bamboohr.com', undefined], ['dhjj.bamboohr.com', 'BambooHR'], ['jobs.dhjj.bamboohr.com', 'BambooHR'],
    ['fakebamboohr.com', undefined], ['bamboohr.example.com', undefined],
  ]) {
    assert.equal(page([], { url: 'https://' + host + '/careers/66' }).context.jobPage.site, expected, host)
  }
})

test('BambooHR reads the description without navigating away from the applicant’s chosen view', async () => {
  const listing = bamboo('description')
  const post = await listing.send('getPost', { profileId: 'sample' })
  assert.match(post.text, /Video Editor/)
  assert.ok(post.text.includes(description))
  assert.equal(post.needsCleaning, false)
  assert.deepEqual(listing.state, { view: 'description', clicks: [] })

  const open = bamboo()
  const result = await open.send('getPost', { profileId: 'sample' })
  assert.equal(result.error, 'missing')
  assert.match(result.message, /Open the job description/)
  assert.deepEqual(open.state, { view: 'application', clicks: [] })
  open.buttons.description.click()
  assert.ok((await open.send('getPost', { profileId: 'sample' })).text.includes(description))
  assert.deepEqual(open.state.clicks, ['description'])
})

test('BambooHR asks the applicant to open the form and preserves required labels and native select state', async () => {
  const { state, buttons, apply, controls, calls } = bamboo('description')
  const missing = await apply()
  assert.match(missing.message, /Open the application form/)
  assert.deepEqual(state.clicks, [])
  assert.equal(calls.length, 0)

  buttons.application.click()
  const { review } = await apply()
  assert.deepEqual(state, { view: 'application', clicks: ['apply'] })
  assert.equal(review.site, 'BambooHR')
  const fields = new Map(review.fields.map(field => [field.label, field]))
  assert.equal(fields.size, review.fields.length)
  assert.equal(fields.has('Submit'), false)
  for (const label of ['First Name', 'Address', 'City', 'State', 'ZIP']) assert.equal(fields.get(label).required, true)
  assert.deepEqual([...fields.get('State').options], ['North Carolina', 'California'])
  assert.equal(controls.countryId.value, '1')
  assert.equal(fields.has('Country'), false)
  assert.equal(fields.get('Resume').kind, 'file')
  for (const choice of ['Yes', 'No']) {
    const field = fields.get('Can you work weekends? / ' + choice)
    assert.equal(field.kind, 'radio')
    assert.equal(field.editable, false)
  }
  assert.deepEqual(controls.submit.events, [])
})

test('BambooHR keeps existing values, inferred addresses, eligibility and protected traits out of automatic edits', async () => {
  const answers = [
    ['Jana', 'explicit'], ['jana@example.invalid', 'explicit'], ['Yes', 'explicit'],
    ['123 Sample Street', 'inferred'], ['Los Angeles', 'inferred'], ['California', 'inferred'],
    ['90210', 'inferred'], ['Canada', 'inferred'], ['Yes', 'explicit'], ['No', 'explicit'], ['Veteran', 'explicit'],
  ].map(([value, source], i) => ({ id: 'field_' + (i + 1), value, source }))
  const { apply, review, controls, calls } = bamboo('application', answers)
  const result = await apply()
  assert.equal(result.filled, 2)
  assert.equal(calls.length, 1)
  assert.deepEqual(questions(calls[0]).map(field => field.label), ['First Name', 'Email Address', 'City', 'State', 'ZIP'])
  assert.equal(controls.firstName.value, 'Jana')
  assert.equal(controls.emailAddress.value, 'jana@example.invalid')
  assert.equal(controls.countryId.value, '1')
  for (const label of [authorization, 'Address', 'Veteran status']) {
    const field = result.review.fields.find(item => item.label === label)
    assert.equal(field.editable, false)
    assert.equal((await review(result.review, { fieldId: field.id, value: 'Yes' })).ok, false)
  }
  for (const id of ['workAuthorization', 'streetAddress', 'city', 'state', 'zip', 'veteran']) {
    assert.equal(controls[id].value, '', id)
  }
  for (const [id, el] of Object.entries(controls)) {
    assert.deepEqual(el.events, ['firstName', 'emailAddress'].includes(id) ? ['input', 'change'] : [], id)
  }
})

test('BambooHR Fabric menu stays manual and a replacement select rejects the old review', async () => {
  const native = dropdown('Department', { '': 'Select Department', engineering: 'Engineering' })
  native.checkVisibility = () => false
  const toggle = new Control('Department')
  toggle.tagName = 'DIV'
  toggle.type = ''
  toggle.required = true
  toggle.dataset.menuId = 'department-menu'
  toggle.matches = selector => selector.includes('[role="combobox"]')
  toggle.querySelector = () => null
  const menu = { id: 'department-menu', mounted: false, clicks: 0 }
  const other = { id: 'other-menu', clicks: 0 }
  for (const owner of [menu, other]) {
    owner.querySelectorAll = () => [{
      textContent: 'Engineering',
      click() { owner.clicks++ },
    }]
  }
  toggle.getAttribute = name => ({
    role: 'combobox', 'aria-label': 'Department', 'data-menu-id': menu.id,
    'aria-expanded': String(menu.mounted), 'aria-haspopup': 'true',
  })[name] ?? null
  toggle.click = () => { toggle.events.push('click'); menu.mounted = !menu.mounted }
  const fields = [native, toggle]
  const { apply, review, document, form, calls } = page(fields, { url, answers: [{ id: 'field_1', value: 'Engineering' }] })
  document.querySelector = selector => selector === 'form#applicationForm' ? form : null
  document.querySelectorAll = selector => selector.includes('listbox') || selector.includes('menu')
    ? [other, ...(menu.mounted ? [menu] : [])] : [form]
  document.getElementById = id => id === menu.id && menu.mounted ? menu : id === other.id ? other : null
  const result = await apply()
  assert.equal(result.review.fields.length, 1)
  const [field] = result.review.fields
  assert.equal(field.kind, 'combobox')
  assert.equal(field.editable, false)
  const command = { fieldId: field.id, value: 'Engineering' }
  assert.equal((await review(result.review, { ...command, action: 'show' })).ok, true)
  assert.equal(toggle.located, true)
  assert.equal((await review(result.review, command)).ok, false)
  assert.equal(calls.length, 0)
  assert.deepEqual(toggle.events, [])
  assert.equal(native.value, '')
  assert.equal(menu.mounted, false)
  assert.equal(menu.clicks, 0)
  assert.equal(other.clicks, 0)

  // BambooHR remounts the control after the applicant chooses from the owned menu.
  toggle.click()
  menu.querySelectorAll()[0].click()
  toggle.click()
  native.isConnected = toggle.isConnected = false
  const replacement = dropdown('Department', { engineering: 'Engineering' }, 'engineering')
  replacement.form = form
  fields.splice(0, fields.length, replacement)
  assert.equal((await review(result.review, command)).ok, false)
  assert.equal((await review(result.review, { ...command, action: 'show' })).ok, false)
  assert.equal((await apply()).stage, 'complete')
  assert.equal(replacement.value, 'engineering')
  assert.deepEqual(replacement.events, [])
  assert.equal(menu.mounted, false)
  assert.equal(menu.clicks, 1)
  assert.equal(other.clicks, 0)
})
