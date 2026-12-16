import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import * as endpoints from '../shared/endpoints.js'

const readSource = (file) => readFileSync(file, 'utf8')

test('static resources use the dev-server or extension root without a PDF service', (t) => {
  for (const key of ['window', 'chrome']) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key)
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original)
      else delete globalThis[key]
    })
  }
  globalThis.window = { location: new URL('http://localhost:3011/popup.html') }
  globalThis.chrome = undefined
  assert.equal(endpoints.r_endpoint(), '')
  assert.equal(endpoints.static_resource_endpoint(), 'http://localhost:3011/rsc')
  assert.equal('p_endpoint' in endpoints, false)

  globalThis.chrome = { runtime: { getURL: (path) => `chrome-extension://test/${path}` } }
  assert.equal(endpoints.static_resource_endpoint(), 'chrome-extension://test/rsc')
})

test('static template paths are wired to the separate selector', () => {
  const applySource = readSource('client/components/app/App_Apply.js')
  const createSource = readSource('client/components/app/apply/App_Apply_Create.js')
  const gptSource = readSource('shared/gpt.js')
  const refineSource = readSource('shared/gpt_refine_yaml.js')
  const fillFormsSource = readSource('client/components/content/content_fillForms.js')
  const manifest = JSON.parse(readSource('manifest.json'))
  const contentScripts = manifest.content_scripts[0].js

  assert.match(applySource, /static_resource_endpoint/)
  assert.match(applySource, /const domain = static_resource_endpoint\(\)/)
  assert.doesNotMatch(applySource, /const domain = r_endpoint\(\)/)

  assert.match(createSource, /static_resource_endpoint/)
  assert.match(createSource, /\$\{static_resource_endpoint\(\)\}\/template_/)

  assert.match(gptSource, /static_resource_endpoint/)
  assert.match(gptSource, /let domain = static_resource_endpoint\(\)/)
  assert.match(refineSource, /static_resource_endpoint/)
  assert.match(refineSource, /const domain = static_resource_endpoint\(\)/)

  assert.match(fillFormsSource, /static_resource_endpoint\(\)/)
  assert.doesNotMatch(fillFormsSource, /^(?!\s*\/\/).*devSettings\.localServer/m)

  assert.ok(contentScripts.includes('shared/static_resources.js'))
  assert.ok(
    contentScripts.indexOf('shared/static_resources.js')
      < contentScripts.indexOf('client/components/content/content_fillForms.js'),
  )
  assert.equal(contentScripts.includes('client/components/content/content_molmo.js'), false)
  assert.equal(contentScripts.includes('rsc/html2canvas.min.js'), false)
})

test('forms and side panel route PDF requests to the packaged browser compiler', () => {
  const forms = readSource('client/components/content/content_fillForms.js')
  const bridge = readSource('client/components/app/content_popup.js')
  const apply = readSource('client/components/app/App_Apply.js')
  const compiler = readSource('client/local_pdf.js')
  assert.match(forms, /await compilePdfInSidePanel\(yamlHeader, template\)/)
  assert.match(forms, /toAppAction: 'compileLocalPdf'/)
  assert.match(bridge, /await window\.compileLocalPdf\(/)
  assert.match(apply, /await compileLocalPdf\(/)
  assert.match(compiler, /chrome\.runtime\.getURL\('dist\/pdf\/'\)/)
  assert.match(compiler, /new URL\('\.\/pdf\/', document\.baseURI\)/)
  for (const worker of ['pandoc-worker.js', 'vendor/swiftlatex/local-worker.js']) {
    assert.ok(compiler.includes(`run('${worker}'`))
    assert.ok(readSource(`client/pdf/${worker}`).length > 0)
  }
  for (const source of [forms, bridge, apply, compiler, readSource('client/components/content.js')]) {
    assert.doesNotMatch(source, /^(?!\s*\/\/).*(?:pandoc_endpoint|localPandoc|getfrom\.net|127\.0\.0\.1:4422)/m)
  }
})

test('advanced LaTeX editor links only valid built-in example templates', () => {
  const createSource = readSource('client/components/app/apply/App_Apply_Create.js')

  assert.match(createSource, /const advancedTemplateExamples =/)
  assert.match(createSource, /static_resource_endpoint\(\)\}\/\$\{example\.file\}/)
  assert.match(createSource, /expanded\.txt/)
  assert.match(createSource, /compressed\.txt/)
  assert.match(createSource, /double\.txt/)
  assert.match(createSource, /expanded_cl\.txt/)
  assert.match(createSource, /compressed_cl\.txt/)
  assert.doesNotMatch(createSource, /double_cl\.txt/)
  assert.match(createSource, /target="_blank"/)
  assert.match(createSource, /rel="noopener noreferrer"/)
})
