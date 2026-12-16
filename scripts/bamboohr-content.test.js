import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const read = (file) => readFileSync(file, 'utf8')

class FakeEvent {
  constructor(type, options = {}) {
    this.type = type
    this.bubbles = options.bubbles || false
    this.composed = options.composed || false
  }
}

class FakeMouseEvent extends FakeEvent {}

function textElement(text) {
  return {
    innerText: text,
    textContent: text,
    getAttribute() { return null },
    hasAttribute() { return false },
  }
}

function option(value, text, selected = false) {
  return { value, text, label: text, innerText: text, textContent: text, selected }
}

function control({ id, name, label, type = 'text', tagName = 'INPUT', required = false, value = '', options = [], checked = false, container = null }) {
  return {
    id,
    name,
    label,
    type,
    tagName,
    isConnected: true,
    required,
    value,
    options,
    checked,
    getAttribute(attribute) {
      if (attribute === 'name') return name
      if (attribute === 'type') return type
      if (attribute === 'required') return required ? '' : null
      return null
    },
    hasAttribute(attribute) {
      return attribute === 'required' && required
    },
    closest(selector) {
      if (selector === 'label') return null
      return container && selector.includes('fieldset') ? container : null
    },
  }
}

function bambooDocument(startingView = 'description') {
  const state = {
    view: startingView,
    clicks: [],
  }
  const weekendGroup = {
    querySelector(selector) {
      return selector === 'legend, label' ? textElement('Can you work weekends?') : null
    },
  }
  const fields = [
    control({ id: 'firstName', name: 'firstName.value', label: 'First Name', required: true }),
    control({ id: 'emailAddress', name: 'email.value', label: 'Email Address' }),
    control({ id: 'workAuthorization', name: 'workAuthorization.value', label: 'Are you legally authorized to work in the United States?' }),
    control({ id: 'streetAddress', name: 'streetAddress.value', label: 'Address', required: true }),
    control({ id: 'city', name: 'city.value', label: 'City', required: true }),
    control({
      id: 'state',
      name: 'state.value',
      label: 'State',
      tagName: 'SELECT',
      type: 'select-one',
      required: true,
      options: [option('', 'Select', true), option('NC', 'North Carolina'), option('CA', 'California')],
    }),
    control({ id: 'zip', name: 'zip.value', label: 'ZIP', required: true }),
    control({
      id: 'countryId',
      name: 'countryId.value',
      label: 'Country',
      tagName: 'SELECT',
      type: 'select-one',
      required: true,
      value: '1',
      options: [option('', 'Select'), option('1', 'United States', true), option('2', 'Canada')],
    }),
    control({ id: 'resumeFile', name: 'resume.value', label: 'Resume', type: 'file' }),
    control({ id: 'weekendsYes', name: 'weekends.value', label: 'Yes', type: 'radio', value: 'yes', container: weekendGroup }),
    control({ id: 'weekendsNo', name: 'weekends.value', label: 'No', type: 'radio', value: 'no', container: weekendGroup }),
    control({ id: 'submit', name: 'submit', label: 'Submit', type: 'submit' }),
  ]
  const labels = new Map(fields.map((field) => [field.id, textElement(field.label)]))
  const form = {
    outerHTML: '<form><script>remove me</script><input id="firstName"></form>',
    querySelector(selector) {
      return selector === 'input, textarea, select' && state.view === 'application' ? fields[0] : null
    },
    querySelectorAll(selector) {
      if (state.view !== 'application') return []
      if (selector === 'input, textarea, select') return fields
      if (selector === 'input[type="radio"], input[type="checkbox"]') return fields.filter((field) => field.type === 'radio')
      if (selector === 'script,style,link,meta,comment,noscript,svg,image,video,audio,canvas') return []
      return []
    },
    cloneNode() {
      return {
        outerHTML: '<form><input id="firstName"></form>',
        querySelectorAll() { return [] },
      }
    },
  }
  const buttons = {
    apply: {
      innerText: 'Apply for This Job',
      textContent: 'Apply for This Job',
      click() {
        state.clicks.push('apply')
        setTimeout(() => { state.view = 'application' }, 1)
      },
    },
    description: {
      innerText: 'View Job Description',
      textContent: 'View Job Description',
      click() {
        state.clicks.push('description')
        setTimeout(() => { state.view = 'description' }, 1)
      },
    },
  }

  const document = {
    querySelector(selector) {
      const label = selector.match(/^label\[for="(.+)"\]$/)
      if (label) return labels.get(label[1]) || null
      if (selector === '[data-testid="job-title"]' || selector === 'h1') return textElement('Video Editor')
      if (['[data-testid="job-description"]', 'main', 'body'].includes(selector)) {
        return state.view === 'description'
          ? textElement('Dhar Mann Studios is hiring a Video Editor.')
          : null
      }
      return null
    },
    querySelectorAll(selector) {
      if (selector === 'button, a, [role="button"]') {
        return state.view === 'description' ? [buttons.apply] : [buttons.description]
      }
      if (selector === 'form') return state.view === 'application' ? [form] : []
      return []
    },
    getElementById(id) {
      return labels.get(id) || null
    },
  }

  return { document, state }
}

function loadGetForms(document) {
  const sandbox = {
    chrome: { runtime: { sendMessage() {} } },
    console: { log() {}, table() {}, groupCollapsed() {}, groupEnd() {} },
    document,
    location: { hostname: 'dhjj.bamboohr.com', href: 'https://dhjj.bamboohr.com/careers/66' },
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
  vm.runInNewContext(read('client/components/content/content_getForms.js'), sandbox)
  return sandbox
}

function loadFillForms(responseData) {
  const calls = []
  const sandbox = {
    Blob,
    chrome: { runtime: { sendMessage() {} } },
    console: { log() {}, table() {}, group() {}, groupCollapsed() {}, groupEnd() {}, error() {} },
    document: { getElementById() { return null }, querySelector() { return null } },
    localStorage: { getItem() { return '' }, setItem() {} },
    callChatGPT: async (prompt) => {
      calls.push(prompt)
      return JSON.stringify(responseData)
    },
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
  vm.runInNewContext(read('client/components/content/content_fillForms.js'), sandbox)
  sandbox.window.userData = {
    bio: [{ text: 'First Name: Baji\nEmail: baji@example.com\nNo address listed.' }],
    resumes: [{ text: JSON.stringify({ text: 'Baji Example resume' }) }],
  }
  sandbox.window.jobPost = { text: 'Video Editor job post' }
  return { sandbox, calls }
}

function loadBambooFillForms(document) {
  const sandbox = {
    Event: FakeEvent,
    MouseEvent: FakeMouseEvent,
    chrome: { runtime: { sendMessage() {} } },
    console: { log() {}, table() {}, group() {}, groupCollapsed() {}, groupEnd() {}, error() {} },
    document,
    localStorage: { getItem() { return '' }, setItem() {} },
    setTimeout,
    clearTimeout,
  }
  sandbox.window = sandbox
  sandbox.globalThis = sandbox
  for (const file of [
    'client/components/content/form_core.js',
    'client/components/content/form_sites.js',
    'client/components/content/form_answers.js',
    'client/components/content/content_fillForms.js',
  ]) {
    vm.runInNewContext(read(file), sandbox, { filename: file })
  }
  return sandbox
}

function bambooFabricSelectDocument() {
  const state = { openClicks: 0, optionClicks: 0, unrelatedClicks: 0 }
  const fields = []
  const menu = {
    id: 'department-menu',
    mounted: false,
    querySelectorAll() {
      return [{
        id: 'department-engineering',
        innerText: 'Engineering',
        textContent: 'Engineering',
        click() {
          state.optionClicks += 1
          fields[0].isConnected = false
          fields[0] = replacement
          toggle.innerText = 'Engineering'
          toggle.textContent = 'Engineering'
        },
        dispatchEvent() { return true },
        getAttribute(attribute) {
          return attribute === 'data-value' ? 'engineering' : attribute === 'role' ? 'option' : null
        },
      }]
    },
  }
  const unrelatedMenu = {
    id: 'unrelated-menu',
    mounted: true,
    querySelectorAll() {
      return [{
        id: 'unrelated-engineering',
        innerText: 'Engineering',
        textContent: 'Engineering',
        click() { state.unrelatedClicks += 1 },
        dispatchEvent() { return true },
        getAttribute(attribute) {
          return attribute === 'data-value' ? 'engineering' : attribute === 'role' ? 'option' : null
        },
      }]
    },
  }
  const toggle = {
    innerText: 'Select Department',
    textContent: 'Select Department',
    dataset: { menuId: menu.id },
    click() {
      state.openClicks += 1
      menu.mounted = !menu.mounted
    },
    dispatchEvent() { return true },
    getAttribute(attribute) {
      if (attribute === 'data-menu-id') return menu.id
      if (attribute === 'aria-haspopup') return 'true'
      if (attribute === 'aria-expanded') return menu.mounted ? 'true' : 'false'
      return null
    },
  }
  const root = {
    querySelector(selector) {
      return selector.includes('data-menu-id') ? toggle : null
    },
  }
  function fabricSelect(value = '') {
    return {
      id: 'department-select',
      name: 'department.value',
      value,
      tagName: 'SELECT',
      type: 'select-one',
      isConnected: true,
      options: [option('', 'Select Department', !value), option('engineering', 'Engineering', value === 'engineering')],
      focus() {},
      blur() {},
      dispatchEvent() { return true },
      getAttribute(attribute) {
        return attribute === 'name' ? 'department.value' : null
      },
      hasAttribute() { return false },
      closest(selector) {
        return selector.includes('.fab-Select') || selector.includes('data-fabric-component') ? root : null
      },
    }
  }
  const replacement = fabricSelect('engineering')
  fields.push(fabricSelect())
  const document = {
    getElementById(id) {
      if (id === 'department-select') return fields[0]
      if (id === menu.id) return menu.mounted ? menu : null
      if (id === unrelatedMenu.id) return unrelatedMenu
      return null
    },
    querySelector(selector) {
      return selector === '#department-select' ? fields[0] : null
    },
    querySelectorAll(selector) {
      if (selector.includes('[role="listbox"]') || selector.includes('[role="menu"]')) return [unrelatedMenu, ...(menu.mounted ? [menu] : [])]
      return []
    },
  }
  return { document, fields, menu, state }
}

test('BambooHR hostname detection is tenant-only', () => {
  const bamboo = loadGetForms(bambooDocument().document)

  assert.equal(bamboo.isBambooHrTenantHostname('bamboohr.com'), true)
  assert.equal(bamboo.isBambooHrTenantHostname('dhjj.bamboohr.com'), true)
  assert.equal(bamboo.isBambooHrTenantHostname('jobs.dhjj.bamboohr.com'), true)
  assert.equal(bamboo.isBambooHrTenantHostname('fakebamboohr.com'), false)
  assert.equal(bamboo.isBambooHrTenantHostname('bamboohr.example.com'), false)
})

test('BambooHR description scraping restores the starting application view', async () => {
  const fromDescription = bambooDocument('description')
  const bambooDescription = loadGetForms(fromDescription.document)
  const descriptionText = await bambooDescription.getBambooHrJobDescription({ bambooHrWaitOptions: { timeoutMs: 50, intervalMs: 1 } })

  assert.deepEqual(fromDescription.state.clicks, [])
  assert.equal(fromDescription.state.view, 'description')
  assert.match(descriptionText, /Job Title: Video Editor/)

  const fromApplication = bambooDocument('application')
  const bambooApplication = loadGetForms(fromApplication.document)
  const applicationText = await bambooApplication.getBambooHrJobDescription({ bambooHrWaitOptions: { timeoutMs: 50, intervalMs: 1 } })

  assert.deepEqual(fromApplication.state.clicks, ['description', 'apply'])
  assert.equal(fromApplication.state.view, 'application')
  assert.match(applicationText, /Dhar Mann Studios is hiring/)
})

test('BambooHR form extraction opens the form and keeps native select state', async () => {
  const { document, state } = bambooDocument('description')
  const bamboo = loadGetForms(document)
  const formData = await bamboo.getBambooHrForm({ bambooHrWaitOptions: { timeoutMs: 50, intervalMs: 1 } })
  const bySelector = new Map(formData.map((field) => [field.selector, field]))

  assert.deepEqual(state.clicks, ['apply'])
  assert.equal(formData.every((field) => field.site === 'bamboohr'), true)
  assert.equal(formData.some((field) => field.selector === '#submit'), false)
  assert.equal(bySelector.get('#firstName').required, true)
  assert.deepEqual(JSON.parse(JSON.stringify(bySelector.get('#state').options.map((item) => item.label))), ['Select', 'North Carolina', 'California'])
  assert.equal(bySelector.get('#countryId').currentValue, '1')
})

test('BambooHR Fabric SELECT fills through its owned menu and closes after replacement', async () => {
  const { document, fields, menu, state } = bambooFabricSelectDocument()
  const bamboo = loadBambooFillForms(document)

  const results = await bamboo.fillForms({ fillFormsOptions: JSON.stringify([{
    id: 'field_1',
    selector: '#department-select',
    kind: 'select',
    label: 'Department',
    required: true,
    currentValue: 'Select Department',
    options: [{ value: 'engineering', label: 'Engineering' }],
    uploadRole: null,
    site: 'bamboohr',
    answer: { value: 'Engineering' },
  }]) })

  assert.deepEqual(JSON.parse(JSON.stringify(results)), [true])
  assert.equal(state.openClicks, 2)
  assert.equal(state.optionClicks, 1)
  assert.equal(state.unrelatedClicks, 0)
  assert.equal(menu.mounted, false)
  assert.equal(fields[0].value, 'engineering')
})

test('BambooHR processing leaves current values and address-like fields untouched', async () => {
  const bamboo = loadGetForms(bambooDocument('application').document)
  const formData = await bamboo.getBambooHrForm({ bambooHrWaitOptions: { timeoutMs: 50, intervalMs: 1 } })
  const fieldBySelector = new Map(formData.map((field) => [field.selector, field]))
  const { sandbox: answerSandbox, calls: answerCalls } = loadFillForms({
    answers: {
      [fieldBySelector.get('#firstName').id]: { value: 'Baji', source: 'explicit' },
      [fieldBySelector.get('#emailAddress').id]: { value: 'baji@example.com', source: 'explicit' },
      [fieldBySelector.get('#workAuthorization').id]: { value: 'Yes', source: 'explicit' },
      [fieldBySelector.get('#streetAddress').id]: { value: '123 Fake Street', source: 'inferred' },
      [fieldBySelector.get('#city').id]: { value: 'Los Angeles', source: 'inferred' },
      [fieldBySelector.get('#state').id]: { value: 'California', source: 'inferred' },
      [fieldBySelector.get('#zip').id]: { value: '90210', source: 'inferred' },
      [fieldBySelector.get('#countryId').id]: { value: 'Canada', source: 'inferred' },
    },
  })
  const processed = await answerSandbox.processForm(formData.filter((field) => field.kind !== 'file'))
  const selectors = processed.map((field) => field.selector)

  assert.equal(answerCalls.length, 1)
  assert.deepEqual(JSON.parse(JSON.stringify(selectors)), ['#firstName', '#emailAddress', '#workAuthorization'])
})
