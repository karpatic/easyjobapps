import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const scripts = JSON.parse(readFileSync('manifest.json', 'utf8')).content_scripts[0].js
export const base = 'https://models.example.invalid/example/v1'

// Use prototype setters like real form controls. The scripts dispatch events
// through these controls rather than returning a list of proposed DOM actions.
export class Control {
  constructor(name, value = '', type = 'text') {
    Object.assign(this, {
      name, id: name, type, tagName: ['select', 'textarea'].includes(type) ? type.toUpperCase() : 'INPUT',
      dataset: {}, isConnected: true, validity: { valid: true }, events: [], value,
    })
  }
  get value() { return this.current }
  set value(value) { this.current = value }
  get selectedOptions() { return this.options.filter(option => option.value === this.value) }
  getAttribute(name) { return name === 'aria-label' ? this.name : null }
  matches() { return false }
  closest() { return null }
  checkVisibility() { return true }
  click() { this.events.push('click') }
  dispatchEvent(event) { this.events.push(event.type) }
  scrollIntoView() { this.located = true }
}

export function dropdown(name, choices, value = '') {
  const field = new Control(name, value, 'select')
  field.options = Object.entries(choices).map(([value, label]) => ({ value, label, text: label }))
  return field
}

export const questions = request => JSON.parse(JSON.parse(request.options.body).messages[1].content).questions

class Transfer {
  files = []
  items = { add: file => this.files.push(file) }
}

export function page(fields, { answers = [], status = 200, url = 'https://jobs.example.invalid/application' } = {}) {
  const form = {
    id: 'application', querySelector: () => null,
    querySelectorAll: selector => selector === 'input[type="radio"]:checked'
      ? fields.filter(field => field.type === 'radio' && field.checked) : fields,
    matches: () => false, getAttribute: () => null,
  }
  for (const field of fields) field.form = form
  const document = {
    title: 'Job application', body: { appendChild() {} },
    querySelector: () => null, querySelectorAll: () => [form], getElementById: () => null,
    createElement: () => ({ style: {}, setAttribute() {}, remove() {} }),
  }
  const localAI = {
    base, key: 'fixture-custom-key',
    models: { order: ['documents', 'writer'], primary: { forms: 'writer', docs: 'documents' } },
  }
  const storage = {
    freeJobAppsActiveProfileId: 'sample',
    userData: {
      profileId: 'sample', bio: [{ text: 'First name Jana' }],
      openaikey: [{ text: 'fixture-cloud-key' }],
      applySettings: [{ text: JSON.stringify({ localAI }) }],
    },
    postData: { text: 'Job posting fixture' },
  }
  const calls = []
  const messages = []
  let listener
  const chrome = {
    storage: { local: { get: async key => Object.fromEntries([].concat(key).map(k => [k, storage[k]])) } },
    runtime: {
      id: 'fixture',
      onMessage: { addListener(fn) { listener = fn } },
      async sendMessage(message) {
        messages.push(message)
        if (message.toSwAction !== 'fetchData') return
        calls.push(message)
        if (status !== 200) return { ok: false, status }
        return { ok: true, content: { choices: [{ message: { content: JSON.stringify({ answers }) } }] } }
      },
    },
  }
  const location = new URL(url)
  const context = vm.createContext({
    chrome, document, location, URL, URLSearchParams, crypto, Event, Blob, File, atob,
    DataTransfer: Transfer, setTimeout: fn => queueMicrotask(fn),
  })
  context.window = context
  for (const filename of scripts) vm.runInContext(readFileSync(filename, 'utf8'), context, { filename })

  const send = (toContentAction, data) => new Promise(resolve => {
    assert.equal(listener({ toContentAction, data }, { id: chrome.runtime.id }, resolve), true)
  })
  const apply = () => send('apply', { profileSession: 10 })
  const review = (state, data) => send('reviewField', {
    reviewId: state.id, profileId: 'sample', profileSession: 10, action: 'fill', ...data,
  })
  return { apply, review, send, storage, calls, messages, location, document, context, form }
}
