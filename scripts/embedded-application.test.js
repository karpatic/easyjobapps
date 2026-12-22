import assert from 'node:assert/strict'
import test from 'node:test'
import { Control, page } from './application-fixture.js'

const embed = 'https://job-boards.greenhouse.io/embed/job_app?for=acme&token=1234&gh_src=ref'
const europe = embed.replace('job-boards.', 'job-boards.eu.')

async function employer(sources, { search = '', blocked = false, visible = true } = {}) {
  const field = new Control('First name')
  const { apply, calls, document } = page([field], {
    url: 'https://employer.example.invalid/careers' + search,
    answers: [{ id: 'field_1', value: 'Jana' }],
  })
  // The employer page also has a form named "application". The frame's own DOM is unavailable.
  const frames = sources.map(src => ({
    tagName: 'IFRAME', src, isConnected: true, closest: () => null,
    getAttribute: key => key === 'src' ? src : null,
    checkVisibility: () => visible,
  }))
  const forms = document.querySelectorAll
  document.querySelectorAll = selector => selector === 'iframe[src]' ? frames : forms(selector)
  document.querySelector = selector => {
    if (!selector.includes('iframe')) return null
    const fragments = [...selector.matchAll(/src\*="([^"]+)"/g)].map(match => match[1])
    return frames.find(({ src }) => !fragments.length || fragments.some(part => src.includes(part))) || null
  }
  if (blocked) document.title = 'Verify you are human'
  const result = await apply()
  assert.doesNotMatch(JSON.stringify(result), /\/embed\/job_app|gh_src|token=|private-marker|fixture-\w+-key/)
  return { result, calls, field }
}

function untouched({ calls, field }) {
  assert.equal(calls.length, 0)
  assert.equal(field.value, '')
  assert.deepEqual(field.events, [])
}

test('Apply offers only the visible Greenhouse job and leaves the employer form untouched', async () => {
  for (const [src, search, eu] of [
    [embed, '', false],
    [europe + '&source=private-marker', '?gh_jid=1234&utm_source=private-marker', true],
  ]) {
    const sample = await employer([src], { search })
    assert.equal(sample.result.stage, 'review')
    assert.deepEqual({ ...sample.result.review?.greenhouse }, { board: 'acme', id: '1234', eu })
    untouched(sample)
  }
})

test('Apply never suggests a different or ambiguous Greenhouse job', async () => {
  for (const [sources, search] of [
    [[embed], '?gh_jid=9876'],
    [[embed], '?gh_jid=1234&gh_jid=9876'],
    [[embed, embed.replace('1234', '5678')]],
    [[embed, embed.replace('acme', 'other')]],
    [[embed, europe]],
    [[embed + '&token=5678']],
    [[embed + '&for=other']],
  ]) {
    const sample = await employer(sources, { search })
    assert.equal(sample.result.review?.greenhouse, undefined)
    untouched(sample)
  }
})

test('Untrusted, malformed and hidden frames never supply a Greenhouse target', async () => {
  for (const src of [
    embed.replace('https:', 'http:'),
    embed.replace('://', '://user:private-marker@'),
    embed.replace('.io/', '.io.example.invalid/'),
    embed.replace('job-boards', 'not-job-boards'),
    embed.replace('job_app', 'other'),
    embed.replace('acme', 'a%2Fb'),
    ...['', '-1', '1234abc', '1e3'].map(id => embed.replace('1234', id)),
  ]) {
    const { result } = await employer([src])
    assert.equal(result.review?.greenhouse, undefined, src)
  }
  assert.equal((await employer([embed], { visible: false })).result.review?.greenhouse, undefined)
})

test('Site verification takes priority over a visible application frame', async () => {
  const sample = await employer([embed], { blocked: true })
  assert.equal(sample.result.stage, 'blocked')
  assert.equal(sample.result.review?.greenhouse, undefined)
  untouched(sample)
})

test('An unrelated iframe does not disable ordinary application filling', async () => {
  const { field, calls } = await employer(['https://video.example.invalid/player'])
  assert.equal(calls.length, 1)
  assert.equal(field.value, 'Jana')
})

test('Only a current review on the same page, session and embedded job can open the form', async () => {
  const { document, apply, review, storage, calls } = page([], { url: 'https://jobs.example.invalid/careers' })
  const frame = { src: embed, isConnected: true, closest: () => null, checkVisibility: () => true }
  document.querySelectorAll = selector => selector === 'iframe[src]' ? [frame] : []
  const first = (await apply()).review
  const confirm = (item, overrides) => review(item, { action: 'checkGreenhouse', ...overrides })
  const ok = await confirm(first)
  assert.equal(ok.ok, true)
  assert.equal(ok.greenhouse.board, 'acme')
  // Saving the exact public listing from the preview should keep the Open Form action usable.
  storage.postData = { link: 'https://job-boards.greenhouse.io/acme/jobs/1234', text: 'Preview' }
  assert.equal((await confirm(first)).ok, true)
  storage.postData = { link: 'https://job-boards.greenhouse.io/acme/jobs/12345', text: 'Different listing' }
  assert.equal((await confirm(first)).ok, false)
  assert.equal((await confirm(first, {profileSession: 11})).ok, false)
  const second = (await apply()).review
  assert.equal((await confirm(first)).ok, false)
  frame.src = europe
  assert.equal((await confirm(second)).ok, false)
  frame.src = embed.replace('1234', '5432')
  assert.equal((await confirm(second)).ok, false)
  frame.src = embed
  document.hidden = true
  assert.equal((await confirm(second)).ok, false)
  document.hidden = false
  storage.freeJobAppsActiveProfileId = 'second'
  assert.equal((await confirm(second)).ok, false)
  assert.equal(calls.length, 0)
})

test('The side panel only builds the public Greenhouse URL from a plain job reference', async () => {
  const { greenhouseForm } = await import('../client/greenhouse.js')
  const ref = { board: 'acme', id: '1234', eu: false }
  assert.equal(greenhouseForm({ ...ref, url: 'https://invalid.example/' }), embed.split('&gh_src=')[0])
  assert.equal(greenhouseForm({ ...ref, eu: true }), europe.split('&gh_src=')[0])
  for (const bad of [{ board: '../test' }, { board: ['acme'] }, { id: '1234&tracking=yes' }, { id: 4 }, { eu: 'true' }])
    assert.equal(greenhouseForm({ ...ref, ...bad }), null)
})

test('Late form changes stop writes even after an answer has been requested', async () => {
  for (const change of ['frame', 'newsletter', 'changed job', 'cleared job']) {
    const email = new Control('Email', '', 'email')
    const fixture = page([email], { answers: [{id: 'field_1', value: 'fictional@example.invalid'}] })
    const runtime = fixture.context.chrome.runtime
    const send = runtime.sendMessage
    runtime.sendMessage = async message => {
      if (message.toSwAction === 'fetchData') {
        if (change === 'changed job') fixture.storage.postData = { text: 'Another job' }
        else if (change === 'cleared job') fixture.storage.postData = {}
        else if (change === 'newsletter') fixture.form.id = 'newsletter'
        else fixture.document.querySelectorAll = key => key === 'iframe[src]'
          ? [{ src: embed, isConnected: true, closest: () => null, checkVisibility: () => true }] : [fixture.form]
      }
      return send(message)
    }
    await fixture.apply()
    assert.equal(fixture.calls.length, 1)
    assert.equal(email.value, '')
    assert.deepEqual(email.events, [])
  }
})

test('Old review actions cannot fill the previous job after switching applications', async () => {
  const email = new Control('Email', '', 'email')
  const fixture = page([email])
  const { review } = await fixture.apply()
  fixture.storage.postData = { ...fixture.storage.postData, id: 52 }
  const result = await fixture.review(review, { fieldId: review.fields[0].id, value: 'fictional@example.invalid' })
  assert.equal(result.ok, false)
  assert.equal(email.value, '')
  assert.deepEqual(email.events, [])
})
