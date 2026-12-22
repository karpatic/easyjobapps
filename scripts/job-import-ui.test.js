import assert from 'node:assert/strict'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformFileSync } from '@babel/core'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server.js'
import * as transfer from '../shared/job_transfer.js'
import { ACTIVE_PROFILE_KEY } from '../client/profile_storage.js'

const component = transformFileSync('client/components/app/apply/App_Apply_Upload_Post.js').code
const job = { companyName: 'A & B', jobTitle: 'Tester', text: '<b>Review</b>', link: 'https://jobs.example/1' }
const file = new Blob([JSON.stringify({ format: 'free-job-apps-job', version: 1, job })])

// Keep the real click/change handlers and rendered React markup between steps.
function panel(readGreenhouseJob) {
  const values = [], effects = [], ui = {}, controls = {}
  const state = { session: 1, active: 'sample' }
  let cursor = 0
  runInNewContext(component, {
    exports: ui, TextDecoder, AbortController, localStorage: {},
    window: { activeProfileId: 'sample', catalogApplicantInfoForActiveProfile: () => effects.push('AI') },
    chrome: { storage: { local: { get: async key => ({ [key]: state.active }) } } },
    require(path) {
      if (path === 'react') return {
        ...React,
        useState(initial) {
          const index = cursor++
          if (!(index in values)) values[index] = initial
          return [values[index], next => { values[index] = next }]
        },
        createElement(type, props, ...children) {
          if (type === 'button') controls[children[0]?.props?.children || children[0]] = props.onClick
          if (type === 'form' && props?.onSubmit) controls.lookup = props.onSubmit
          if (props?.id === 'job-file') controls.pick = props.onChange
          return React.createElement(type, props, ...children)
        },
      }
      if (path.endsWith('/greenhouse.js')) return { readGreenhouseJob }
      if (path.endsWith('/job_transfer.js')) return transfer
      if (path.endsWith('/profile_storage.js')) return { ACTIVE_PROFILE_KEY }
      if (path.endsWith('/queryDb.js')) return {
        async saveImportedJob(candidate, id) {
          effects.push(['save', candidate, id])
          return { ...candidate, id: 13 }
        },
      }
      if (path.endsWith('/router.js')) return { route: () => effects.push('route') }
      return {}
    },
  })
  const render = () => {
    cursor = 0
    return renderToStaticMarkup(React.createElement(ui.default, {
      userData: { profileId: 'sample' }, postData: { companyName: 'Original' },
      getProfileSession: () => state.session, showToast() {}, setPostData: post => effects.push(post),
    }))
  }
  render()
  controls['Manually Load']()
  assert.match(render(), /Job file \(\.json\).*Upload/)
  const pick = async (selected = file) => {
    await controls.pick({ currentTarget: { files: [selected] } })
    return render()
  }
  return { controls, effects, state, pick, render }
}

test('reading and cancelling the preview never save, call AI or upload', async () => {
  const { controls, effects, pick, render } = panel()
  assert.match(await pick({ size: transfer.JOB_FILE_BYTES + 1 }), /256 KiB/)
  assert.match(await pick(new Blob([Uint8Array.of(255)])), /readable UTF-8/)
  assert.match(await pick(new Blob(['{}'])), /Profile backups/)
  const preview = await pick()
  assert.match(preview, /Review job.*A &amp; B.*Tester.*https:\/\/jobs\.example\/1.*&lt;b&gt;Review.*replaces the current job.*Use job/)
  assert.doesNotMatch(preview, />Upload</)
  controls.Cancel()
  assert.doesNotMatch(render(), /Review job/)
  assert.deepEqual(effects, [])
})

test('Use job commits only the reviewed job to the same active profile and session', async () => {
  for (const change of [{ session: 3 }, { active: 'other' }, {}]) {
    const { controls, effects, state, pick, render } = panel()
    await pick()
    assert.deepEqual(effects, [])
    Object.assign(state, change)
    await controls['Use job']()
    if (Object.keys(change).length) {
      assert.match(render(), /Check your active profile/)
      assert.deepEqual(effects, [])
    } else {
      assert.deepEqual(effects, [['save', job, 'sample'], { ...job, id: 13 }])
      assert.doesNotMatch(render(), /Review job/)
    }
  }
})

test('public lookup previews without saving and rejects a session change during the request', async () => {
  const link = 'https://job-boards.greenhouse.io/example/jobs/123'
  for (const change of [true, false]) {
    let finish
    const { controls, effects, state, render } = panel((url, signal) => {
      assert.equal(url, link)
      assert.equal(signal.aborted, false)
      return new Promise(resolve => { finish = resolve })
    })
    const lookup = controls.lookup({ preventDefault() {}, currentTarget: { elements: { listing: { value: link } } } })
    assert.match(render(), /Reading public listing/)
    if (change) state.session++
    finish({
      job: { ...job, link },
      details: {
        location: 'Remote', notices: ['Review the AI disclosure.'], incomplete: true,
        questions: [{ label: 'Sample <private> question', required: true, kind: 'Document' },
          { label: 'Choice of location', required: false, kind: 'Choice' }],
      },
    })
    await lookup
    assert.deepEqual(effects, [])
    if (change) {
      assert.match(render(), /active profile changed/)
      assert.doesNotMatch(render(), /Use job/)
    } else {
      const html = render()
      assert.match(html, /Review job.*A &amp; B.*Remote.*Use job/)
      assert.match(html, /Application questions \(2\) · 1 marked required/)
      assert.match(html, /Document.*Sample &lt;private&gt; question.*Choice of location/)
      assert.match(html, /Some questions could not be displayed.*Review the AI disclosure/)
      await controls['Use job']()
      assert.deepEqual(effects, [['save', { ...job, link }, 'sample'], { ...job, link, id: 13 }])
    }
  }
})
