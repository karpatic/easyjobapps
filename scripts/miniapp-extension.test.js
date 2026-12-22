import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformFileSync } from '@babel/core'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server.js'

const component = new URL('../client/components/app/apply/App_Apply_Local_Folder_Sync.js', import.meta.url)
const load = createRequire(component)
const code = transformFileSync(component.pathname).code

test('Mini App profile downloads locally without folder access and never falls back to a raw backup', async () => {
  const ui = {}
  const downloads = []
  const notices = []
  let click, blob, revoked
  runInNewContext(code, {
    exports: ui, window: {}, location: { protocol: 'chrome-extension:' }, Blob,
    document: { createElement: () => ({ click() { downloads.push(this.download) } }) },
    URL: {
      createObjectURL(data) { blob = data; return 'blob:transfer' },
      revokeObjectURL(url) { revoked = url },
    },
    setTimeout: (callback) => callback(),
    require(path) {
      if (path === 'react') return {
        ...React,
        createElement(type, props, ...children) {
          if (type === 'button' && props?.['aria-describedby'] === 'miniAppTransferNotice' && !props.disabled) {
            click = props.onClick
          }
          return React.createElement(type, props, ...children)
        },
      }
      if (path.endsWith('/router.js') || path.endsWith('/table.js')) return {}
      return load(path)
    },
  })
  const userData = {
    profileName: 'Sample', openaikey: [{ text: 'dummy-credential' }],
    applySettings: [{ text: { aiNotes: 'Remote roles' } }],
  }
  const postData = { jobTitle: 'Engineer' }
  const render = () => renderToStaticMarkup(React.createElement(ui.default, {
    visible: true, userData, postData, showToast: (message) => notices.push(message),
  }))
  assert.match(render(), /personal details, notes and current job.*excludes saved API keys and bot tokens.*Download profile for Telegram Mini App/)
  assert.equal(downloads.length, 0)
  click()
  assert.deepEqual(downloads, ['free-job-apps-profile.json'])
  assert.equal(revoked, 'blob:transfer')
  assert.equal(blob.type, 'application/json')
  const exported = JSON.parse(await blob.text())
  assert.equal(exported.profile.applySettings.aiNotes, 'Remote roles')
  assert.equal(exported.currentApplication.jobTitle, 'Engineer')
  assert.equal(Object.hasOwn(exported.profile, 'openaikey'), false)
  assert.equal(userData.openaikey[0].text, 'dummy-credential')

  userData.bio = [{ text: 'password=dummy-credential' }]
  render()
  click()
  assert.equal(downloads.length, 1)
  assert.equal(notices.length, 1)
  assert.doesNotMatch(notices[0], /dummy-credential/)
})
