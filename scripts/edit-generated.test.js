import assert from 'node:assert/strict'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformFileSync } from '@babel/core'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server.js'

const editor = transformFileSync('client/components/app/apply/App_Apply_Edit.js').code
const original = '---\nname: Test Applicant\n---'
const amended = original.replace('Test Applicant', 'Test Writer')
const layout = 'A template with $name$'

// Exercise the actual React handlers without opening a browser or contacting a provider.
function setup(type = 'resume', changes = {}) {
  const slots = [], calls = [], module = {}
  let cursor = 0, controls
  const props = {
    activeTab: type, postData: { [type + 'Text']: original, [type + '64']: 'previous' },
    onClose: () => calls.push('close'),
    defaultLatex: async () => { calls.push('load'); return layout },
    suggestDocument: async data => { calls.push({ suggest: { ...data } }); return data.style ? 'New ' + layout : amended },
    saveEditedDocument: async data => { calls.push({ save: { ...data } }); return { ok: true } },
    ...changes,
  }
  runInNewContext(editor, {
    exports: module,
    require(path) {
      if (path.endsWith('App_Popover.js')) return { Popover: ({ children }) => children }
      assert.equal(path, 'react')
      return {
        ...React,
        useState(initial) {
          const index = cursor++
          if (!(index in slots)) slots[index] = initial
          return [slots[index], value => { slots[index] = value }]
        },
        useRef(initial) {
          const index = cursor++
          return slots[index] ||= { current: initial }
        },
        useEffect() {},
        createElement(tag, attrs, ...children) {
          if (tag === 'button') controls[children[0]] = attrs
          if (attrs?.id) controls[attrs.id] = attrs
          return React.createElement(tag, attrs, ...children)
        },
      }
    },
  })
  function render() {
    cursor = 0
    controls = {}
    return renderToStaticMarkup(React.createElement(module.default, props))
  }
  render()
  return {
    calls, props, render,
    click: name => controls[name].onClick(),
    input: (id, value) => controls[id].onChange({ target: { value } }),
    mode: value => controls['document-edit-mode'].onChange({ target: { value } }),
    value: id => controls[id].value,
  }
}

test('direct saves keep text in the generated document and make no AI or layout requests', async () => {
  for (const type of ['resume', 'coverletter']) {
    const panel = setup(type)
    assert.equal(panel.value(type + 'Text'), original)
    panel.input(type + 'Text', amended)
    panel.render()
    await panel.click('Save Changes')
    assert.deepEqual(panel.calls, [{ save: { type, text: amended, latex: '' } }, 'close'])
  }
})

test('failed build preserves draft and PDF and hides private compiler messages', async () => {
  let attempts = 0
  const panel = setup('resume', { saveEditedDocument: async () => {
    attempts++
    if (attempts === 1) throw Error('private')
    return { ok: false, error: 'private' }
  } })
  panel.input('resumeText', '  ')
  panel.render()
  await panel.click('Save Changes')
  assert.match(panel.render(), /Enter document text/)
  assert.equal(attempts, 0)
  panel.input('resumeText', amended)
  panel.render()
  for (const count of [1, 2]) {
    await panel.click('Save Changes')
    const html = panel.render()
    assert.match(html, /previous PDF is unchanged/)
    assert.doesNotMatch(html, /private/)
    assert.deepEqual(panel.calls, [])
    assert.equal(panel.value('resumeText'), amended)
    assert.equal(panel.props.postData.resume64, 'previous')
    assert.equal(attempts, count)
  }
})

test('AI edits are reviewable, rejected suggestions stay out and layout edits preserve text', async () => {
  const panel = setup('coverletter')
  panel.mode('ai_retext')
  panel.render()
  panel.input('coverletterAiMessage', 'Edit this text')
  panel.render()
  await panel.click('Suggest changes')
  assert.match(panel.render(), /Before edits/)
  panel.click('Discard')
  panel.render()
  panel.mode('text')
  panel.render()
  assert.equal(panel.value('coverletterText'), original)
  assert.equal(panel.calls.length, 1)
  panel.input('coverletterText', amended)
  panel.render()
  await panel.mode('ai_restyle')
  panel.render()
  panel.input('coverletterAiStyleMessage', 'Adjust margins')
  panel.render()
  await panel.click('Suggest changes')
  panel.render()
  assert.equal(panel.value('document-suggestion'), 'New ' + layout)
  panel.click('Use suggestion')
  panel.render()
  assert.equal(panel.value('coverletterUpdate'), 'New ' + layout)
  assert.deepEqual(panel.calls, [
    { suggest: { type: 'coverletter', text: original, latex: '', message: 'Edit this text', style: false } },
    'load',
    { suggest: { type: 'coverletter', text: amended, latex: layout, message: 'Adjust margins', style: true } },
  ])
  await panel.click('Save Changes')
  assert.deepEqual(panel.calls.slice(-2), [{ save: { type: 'coverletter', text: amended, latex: 'New ' + layout } }, 'close'])
})

test('reopened custom layout stays local and a changed job prevents saving', async () => {
  const panel = setup('resume', { postData: { resume: layout, resumeText: original } })
  panel.mode('manual')
  panel.render()
  assert.equal(panel.value('resumeUpdate'), layout)
  panel.input('resumeUpdate', 'New ' + layout)
  panel.render()
  panel.mode('text')
  panel.render()
  panel.props.postData = { resumeText: 'Different job' }
  const html = panel.render()
  assert.match(html, /job or draft changed/)
  assert.doesNotMatch(html, /Save Changes|Test Applicant/)
  panel.click('Cancel')
  assert.deepEqual(panel.calls, ['close'])
})
