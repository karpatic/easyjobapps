import assert from 'node:assert/strict'
import test from 'node:test'
import { Control, page } from './application-fixture.js'

const url = 'https://jobs.ashbyhq.com/sample/opening'
const authorization = 'Are you legally authorized to work in the United States?'
const sponsorship = 'Will you require visa sponsorship now or in the future?'

function ashby(fields, { legacy = false, render = true } = {}) {
  const fixture = page(fields, { url })
  const { context, document, form, location } = fixture
  const clicks = []
  let ticks = 0
  const tab = {
    tagName: 'A', href: url + '/application',
    click() { clicks.push('application'); location.href = this.href },
  }
  const overview = { click() { clicks.push('overview') } }
  const selector = legacy ? '.application--container' : '.ashby-application-form-container'
  const mounted = () => ticks >= 1 && location.href === tab.href
  document.querySelector = query => {
    if (query === '#overview' || query === '#job-overview') return overview
    if (query === '#job-application-form') return tab
    return mounted() && query.split(',').includes(selector) ? form : null
  }
  document.querySelectorAll = query => !legacy && mounted() && query.split(',').includes('form') ? [form] : []
  document.body = { ...form, id: 'body', querySelectorAll: () => [] }
  form.className = selector.slice(1)
  if (legacy) {
    form.tagName = 'DIV'
    form.id = ''
    for (const field of fields) field.form = null
  }
  form.querySelectorAll = query => {
    if (!render || ticks < 2) return []
    if (query === 'input[type="radio"]:checked') return fields.filter(el => el.type === 'radio' && el.checked)
    return query.split(',').includes('input') ? fields : []
  }
  // The wrapper mounts before the actual controls. No timeouts or external tabs.
  context.delay = async () => { ticks++ }
  return { ...fixture, clicks, tab }
}

for (const [name, legacy] of [['current', false], ['legacy', true]]) {
  test('Ashby waits for the ' + name + ' form and delayed fields, leaving both authorization choices manual', async () => {
    const text = Array.from({ length: 9 }, (_, i) => new Control(i ? 'Question ' + (i + 1) : 'Full Name *'))
    const legend = { textContent: authorization + ' *' }
    const group = {
      getAttribute: () => null,
      querySelector: selector => selector.split(',').includes('legend') ? legend : null,
    }
    const radios = ['Yes', 'No'].map(answer => {
      const el = new Control('authorized', answer.toLowerCase(), 'radio')
      el.id = 'authorized-' + el.value
      el.checked = false
      el.getAttribute = attr => attr === 'aria-label' ? answer : null
      el.closest = selector => selector.split(',').includes('fieldset') ? group : null
      return el
    })
    const { apply, clicks, calls, location } = ashby([...text, ...radios], { legacy })
    const result = await apply()
    assert.deepEqual(clicks, ['application'])
    assert.equal(location.href, url + '/application')
    assert.equal(result.stage, 'review')
    assert.equal(result.review.site, 'Ashby')
    const fields = result.review.fields
    assert.equal(fields.length, 11)
    assert.deepEqual({ ...fields[0], options: [...fields[0].options] }, {
      id: 'review_1', label: 'Full Name *', kind: 'text', required: true, editable: true, options: [],
    })
    assert.deepEqual(Array.from(fields.slice(0, 9), field => field.label), text.map(el => el.name))
    assert.deepEqual(Array.from(fields.slice(-2), field => field.label), ['Yes', 'No'].map(s => authorization + ' * / ' + s))
    assert.ok(fields.slice(-2).every(field => field.kind === 'radio' && !field.editable && field.required))
    assert.equal(calls.length, 1)
    assert.doesNotMatch(calls[0].options.body, /authorized/i)
    assert.ok(radios.every(el => !el.checked && !el.events.length))
  })
}

function binary(question, signal = null, overlap = false) {
  const checkbox = new Control('1d1f1ab4-c0fb-4a31-bd1d-choice', 'on', 'checkbox')
  checkbox.checkVisibility = () => false
  checkbox.checked = false
  const buttons = ['Yes', 'No'].map(textContent => ({
    textContent, tagName: 'BUTTON', type: 'button', checkVisibility: () => true,
    getAttribute: attr => attr === 'aria-pressed' ? 'false' : null,
    click() { assert.fail('The applicant must choose on Ashby') },
  }))
  const title = { textContent: question, ...signal }
  const entry = new Control('', '', '')
  entry.tagName = 'DIV'
  entry.dataset.fieldPath = checkbox.name
  entry.getAttribute = attr => attr === 'data-field-path' ? checkbox.name : null
  entry.closest = checkbox.closest = query => query.includes('.ashby-application-form-field-entry') ? entry : null
  entry.querySelector = query => {
    if (query.split(',').includes('label')) return title
    if (query.includes('label[class*="required" i]') && title.className?.includes('required')) return title
    if (query.includes('label[aria-required="true"]') && title['aria-required'] === 'true') return title
    if (query.includes('label[required]') && 'required' in title) return title
    return null
  }
  entry.querySelectorAll = query => {
    if (query === 'button') return buttons
    if (query === 'input[type="checkbox"]') return [checkbox]
    return []
  }
  const fields = overlap ? [checkbox, checkbox] : [checkbox]
  return { ...ashby(fields), checkbox, entry, buttons }
}

for (const [scenario, question, signal, overlap] of [
  ['starred title', sponsorship + ' *'],
  ['overlapping selectors for the same hidden checkbox', authorization + ' *', null, true],
  ['required class substring', sponsorship, { className: 'ashby-application-form-question-title _required_2Nw88' }],
  ['aria-required on the title', sponsorship, { 'aria-required': 'true' }],
  ['required attribute on the title', sponsorship, { required: '' }],
  ['optional title', 'Can you work weekends?'],
]) {
  test('Ashby exposes one manual Yes/No group for ' + scenario, async () => {
    const { apply, review, calls, checkbox, entry } = binary(question, signal, overlap)
    const result = await apply()
    assert.equal(result.stage, 'review')
    assert.equal(result.review.fields.length, 1)
    const [field] = result.review.fields
    assert.equal(field.label, question)
    assert.equal(field.required, scenario !== 'optional title')
    assert.equal(field.kind, 'checkbox')
    assert.equal(field.editable, false)
    assert.deepEqual([...field.options], ['Yes', 'No'])
    assert.equal((await review(result.review, { action: 'show', fieldId: field.id })).ok, true)
    assert.ok(entry.located)
    assert.equal((await review(result.review, { fieldId: field.id, value: 'Yes' })).ok, false)
    assert.equal(checkbox.checked, false)
    assert.deepEqual(checkbox.events, [])
    assert.equal(calls.length, 0)
  })
}

test('Ashby respects a required native checkbox and preserves a previous choice of Yes or No', async () => {
  for (const checked of [true, false]) {
    const { apply, buttons, calls, checkbox } = binary(sponsorship)
    checkbox.required = true
    assert.equal((await apply()).review.fields[0].required, true)
    checkbox.checked = checked
    buttons[checked ? 0 : 1].getAttribute = attr => attr === 'aria-pressed' ? 'true' : null
    const result = await apply()
    assert.equal(result.filled, 0)
    assert.equal(result.review.fields.length, 0)
    assert.equal(calls.length, 0)
    assert.equal(checkbox.checked, checked)
    assert.deepEqual(checkbox.events, [])
  }
})

test('Ashby textarea requiredness comes from the control when the label omits a star', async () => {
  const prompt = "Please share an example of code that you've written that you're particularly proud of. Do not paste the code here, but feel free to post a link to a repo. Write the word 'rubber duck' at the end of your answer. Discuss what you built, what it did, and why you think it's worth sharing."
  const input = new Control(prompt, '', 'textarea')
  input.tagName = 'TEXTAREA'
  input.required = true
  const { apply } = ashby([input])
  const result = await apply()
  assert.equal(result.review.fields.length, 1)
  const [field] = result.review.fields
  assert.equal(field.kind, 'textarea')
  assert.equal(field.required, true)
  assert.equal(field.label, prompt.slice(0, 280))
})

test('Ashby reports missing fields when the application opens but never finishes rendering', async () => {
  const { apply, clicks, calls } = ashby([new Control('First name')], { render: false })
  const result = await apply()
  assert.deepEqual(clicks, ['application'])
  assert.equal(result.stage, 'review')
  assert.match(result.message, /No application fields found/)
  assert.equal(result.review.fields.length, 0)
  assert.equal(calls.length, 0)
})
