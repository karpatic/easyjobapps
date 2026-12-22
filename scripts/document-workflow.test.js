import test from 'node:test'
import assert from 'node:assert/strict'
import { buildDocument, sameDocumentContext, mergeUploadedResume } from '../client/components/app/generated-document-state.js'
import { documentLayout } from '../shared/document_layout.js'

const pdf = 'data:application/pdf;base64,JVBERi0xLjQK'
const post = { id: 15, text: 'Make examples', resumeText: 'Existing', resume64: 'old', resume: 'template', coverletter64: 'keep' }
const original = { post, profile: 'A', session: 5, user: { editorData: { resume: { id: 3 }, coverletter: { id: 5 } } } }

test('drafts are pinned to the source document, job, profile and AI settings', () => {
  for (const type of ['resume', 'coverletter']) {
    assert.equal(sameDocumentContext(original, { ...original }, type), true)
    for (const change of [
      { post: { ...post, id: 16 } }, { post: { ...post, text: 'Updated' } },
      { profile: 'B' }, { session: 6 }, { user: { ...original.user, applySettings: [{ text: '{}' }] } },
      { user: { editorData: { ...original.user.editorData, resume: { id: 4 } } } },
    ]) assert.equal(sameDocumentContext(original, { ...original, ...change }, type), false)
    assert.equal(sameDocumentContext(original, null, type), false)
  }
})

test('late job changes stop the PDF before compilation or before saving', async () => {
  for (const early of [true, false]) {
    let active = !early, calls = 0
    const result = await buildDocument({
      type: 'resume', post, text: 'new', current: () => active,
      compile: async () => { calls++; active = false; return pdf },
    })
    assert.equal(result.stale, true)
    assert.equal(calls, early ? 0 : 1)
    assert.equal(result.postData, undefined)
  }
})

test('a failed local compile never pairs new text with an old PDF or exposes diagnostics', async () => {
  for (const compile of [async () => null, async () => 'data:text/plain;base64,Zm9v', async () => { throw Error('private diagnostic') }]) {
    const result = await buildDocument({ type: 'resume', post, text: 'new', current: () => true, compile })
    assert.equal(result.ok, false)
    assert.equal(result.postData, undefined)
    assert.doesNotMatch(result.error, /private diagnostic/)
    assert.equal(post.resumeText, 'Existing')
    assert.equal(post.resume64, 'old')
  }
})

test('a successful edit updates just that draft, its template and PDF together', async () => {
  const save = latex => buildDocument({
    type: 'resume', post, text: 'new', latex, current: () => true, compile: async () => pdf,
  })
  assert.deepEqual((await save('adjusted')).postData, { ...post, resumeText: 'new', resume64: pdf, resume: 'adjusted' })
  const next = (await save()).postData
  assert.equal('resume' in next, false)
  assert.equal(next.coverletter64, 'keep')
})

test('the model and compiler can load all layouts, including older two-column letters', async t => {
  const reads = []
  t.mock.method(globalThis, 'fetch', async url => {
    reads.push(url)
    return new Response('layout')
  })
  const domain = 'chrome-extension://test/rsc'
  for (const [type, template, name] of [
    ['resume', 'Double', 'double'], ['resume', 'Expanded', 'expanded'],
    ['coverletter', 'Double', 'expanded_cl'], ['coverletter', 'None', 'compressed_cl'],
  ]) {
    assert.equal(await documentLayout(type, { template }, domain), 'layout')
    assert.equal(reads.at(-1), domain + '/' + name + '.txt')
  }
  assert.equal(await documentLayout('resume', { template: 'Advanced', latexText: 'custom' }, domain), 'custom')
  assert.equal(reads.length, 4)
  await assert.rejects(documentLayout('coverletter', { template: 'Advanced' }, domain))
})

test('Late file reader results preserve new jobs, reviewed resumes and unrelated edits', () => {
  const returned = { type: 'resume', text: 'Generated', postData: { ...post }, base64EncodedData: pdf }
  for (const update of [{ id: 9 }, { text: 'Different role' }, { resume: 'custom' }, { resumeText: 'Edited' }, { resume64: 'new' }]) {
    const current = { ...post, ...update }
    assert.equal(mergeUploadedResume(current, returned), current)
  }
  for (const bad of [{ type: 'other' }, { base64EncodedData: 'broken' }, { text: '' }]) {
    assert.equal(mergeUploadedResume(post, { ...returned, ...bad }), post)
  }
  const current = { ...post, coverletter64: 'edited letter' }
  assert.deepEqual(mergeUploadedResume(current, returned), { ...current, resume64: pdf, resumeText: 'Generated' })
})
