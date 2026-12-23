import test from 'node:test'
import assert from 'node:assert/strict'

import {
  deletedChange,
  makeChange,
  materialize,
  mergeChanges,
  restoreChange,
  skillKey,
} from '../workspace/merge.js'

const owner = { actor: 'account-1', device: 'device-A' }
const manager = { actor: 'account-2', device: 'device-B' }
const baseTime = 1_730_000_000_000

function edit(log, collection, key, value, by = owner, tick = 0) {
  return makeChange(
    log,
    {
      ...by,
      profile: 'applicant_1',
      collection,
      key,
      value,
      kind: value === undefined ? 'remove' : 'set',
    },
    baseTime + tick,
  )
}

function pdf(contents) {
  return {
    name: 'CV - résumé.pdf',
    mime: 'application/pdf',
    data: Buffer.from('%PDF-1.7\n' + contents).toString('base64'),
  }
}

test('offline edits combine fields and normalized skills, newest values win even on late delivery', () => {
  const common = [edit([], 'fields', 'Desired salary', '$65k')]
  const a = [
    ...common,
    edit(common, 'fields', 'Phone', '555-0421', owner, 3),
    edit(common, 'fields', 'Desired salary', '$75k', owner, 5),
    edit(common, 'skills', undefined, 'JavaScript', owner, 6),
    edit(common, 'skills', undefined, 'TypeScript', owner, 7),
  ]
  const b = [
    ...common,
    edit(common, 'fields', 'Address', 'Test Street', manager, 2),
    edit(common, 'fields', 'Desired salary', '$85k', manager, 8),
    edit(common, 'skills', undefined, 'Python', manager, 4),
    edit(common, 'skills', undefined, '  Javascript ', manager, 9),
  ]
  const merged = mergeChanges(b, a)
  assert.deepEqual(materialize(merged).fields, {
    Phone: '555-0421',
    Address: 'Test Street',
    'Desired salary': '$85k',
  })
  assert.deepEqual(materialize(merged).skills, {
    javascript: '  Javascript ',
    typescript: 'TypeScript',
    python: 'Python',
  })
  assert.equal(skillKey('   ＰＹＴＨＯＮ   3  '), 'python 3')
  assert.deepEqual(mergeChanges(a, b), merged)
  assert.deepEqual(mergeChanges(merged, structuredClone(merged)), merged)
  assert.deepEqual(mergeChanges(mergeChanges(a, b.slice(1)), common), merged)
  assert.deepEqual(materialize([...b, ...a].reverse()), materialize(merged))
})

test('tie-breaking and causal order survive clock regressions and independent writers', () => {
  const first = edit([], 'fields', 'City', 'First', owner, 5)
  const second = edit([], 'fields', 'City', 'Second', manager, 5)
  assert.equal(materialize([second, first]).fields.City, 'Second')
  const sameActor = edit([second], 'fields', 'City', 'Third', manager, 5)
  const final = edit([sameActor], 'fields', 'City', 'Last', owner, 1)
  assert.deepEqual(final.clock, [baseTime + 5, 2])
  assert.equal(materialize([final, first, second, sameActor]).fields.City, 'Last')
  assert.throws(() => mergeChanges([], [first], baseTime - 300_000), /five minutes/)
  assert.doesNotThrow(() => mergeChanges([], [first], baseTime - 299_995))
})

test('independent edits to a single job merge at the field level, restoring applies a new patch', () => {
  const row = { title: 'Support', company: 'Sample', status: 'New', notes: 'Draft' }
  const start = edit([], 'applications', 'job:123', row)
  const interview = edit([start], 'applications', start.key, { ...row, status: 'Interview' }, owner, 4)
  const notes = edit([start], 'applications', start.key, { ...row, notes: 'Tuesday' }, manager, 6)
  assert.deepEqual(interview.value, { status: 'Interview' })
  assert.deepEqual(notes.value, { notes: 'Tuesday' })
  const log = [start, notes, interview]
  assert.deepEqual(materialize(log).applications[start.key], { ...row, status: 'Interview', notes: 'Tuesday' })
  const addUrl = edit(log, 'applications', start.key, { url: 'https://example.invalid' }, manager, 7)
  const restored = restoreChange([...log, addUrl], interview.id, owner, baseTime + 10)
  assert.deepEqual(materialize([...log, addUrl, restored]).applications[start.key], {
    ...row,
    status: 'Interview',
    url: '',
  })
  assert.equal(restored.actor, owner.actor)
  assert.throws(() => edit([start], 'applications', start.key, row), /up to date/)
})

test('a deletion dominates even a later offline edit, including out-of-order partial delivery', () => {
  const first = edit([], 'fields', 'Notes', 'First')
  const deleted = edit([first], 'fields', first.key, undefined, owner, 1)
  const stale = edit([first], 'fields', first.key, 'Offline', manager, 999)
  const log = [first, deleted, stale]
  assert.deepEqual(materialize(log).fields, {})
  assert.equal(deletedChange(log, 'fields', first.key).id, deleted.id)
  const restore = restoreChange([first, deleted], first.id, manager, baseTime + 3)
  assert.equal(restore.after, deleted.id)
  assert.deepEqual(materialize([restore]).fields, {})
  const synced = mergeChanges([restore], log)
  assert.deepEqual(materialize(synced).fields, { Notes: 'First' })
  assert.equal(deletedChange(synced, 'fields', first.key), undefined)
  const deletedAgain = edit(synced, 'fields', first.key, undefined, owner, 1001)
  const delayedEdit = edit([first, deleted, restore], 'fields', first.key, 'Late', manager, 1002)
  assert.deepEqual(materialize([...synced, delayedEdit, deletedAgain]).fields, {})
  const readd = edit([...synced, deletedAgain], 'fields', first.key, 'New', owner, 1003)
  assert.equal(readd.after, deletedAgain.id)
  assert.equal(materialize([...synced, delayedEdit, deletedAgain, readd]).fields.Notes, 'New')
})

test('job deletion cannot leak stale fields into a new application with the same key', () => {
  const initial = edit([], 'applications', '1', { title: 'Old job', notes: 'Old note' })
  const remove = edit([initial], 'applications', '1', undefined)
  const log = [initial, remove]
  const replacement = edit(log, 'applications', '1', { title: 'New job' })
  const stale = edit([initial], 'applications', '1', { notes: 'Old edit' }, manager, 600)
  assert.deepEqual(materialize([...log, stale, replacement]).applications['1'], { title: 'New job' })
})

test('separate submission events flag a possible duplicate, retries do not', () => {
  const receipt = { job: 'job-A', at: '2026-01-01T08:00:00Z' }
  const a = edit([], 'submissions', undefined, receipt)
  const b = edit([], 'submissions', undefined, receipt, manager, 10)
  const c = edit([], 'submissions', undefined, { ...receipt, job: 'job-B' })
  assert.deepEqual(materialize([a, c, a]).duplicates, [])
  const state = materialize([b, c, a, b])
  assert.equal(Object.keys(state.submissions).length, 3)
  assert.deepEqual(state.duplicates, ['job-A'])
  assert.throws(() => edit([a], 'submissions', a.key, undefined))
  assert.throws(() => edit([a], 'submissions', a.key, receipt), /cannot be overwritten/)
  assert.throws(() => mergeChanges([a], [{ ...b, key: a.key }]), /cannot be overwritten/)
  assert.throws(() => restoreChange([a], a.id, manager), /Submission records/)
})

test('document history retains prior versions, restoration and immutable authorship', () => {
  const cv = pdf('original')
  const a = edit([], 'documents', 'Résumé', cv)
  const b = edit([a], 'documents', a.key, pdf('edited'), manager, 4)
  const log = mergeChanges([a], [b])
  assert.deepEqual(materialize(log).documents[a.key], b.value)
  const restored = restoreChange(log, a.id, manager, baseTime + 7)
  assert.notEqual(restored.id, a.id)
  assert.deepEqual(materialize([...log, restored]).documents[a.key], cv)
  assert.equal(restored.actor, manager.actor)
  assert.equal(a.actor, owner.actor)
  assert.throws(() => restoreChange(log, 'nonexistent', owner))
  assert.throws(() => {
    restored.clock[0] = 0
  })
  assert.throws(() => {
    a.value.name = 'changed.pdf'
  })
  assert.throws(() => {
    log.pop()
  })
  cv.name = 'original input changed.pdf'
  assert.equal(a.value.name, 'CV - résumé.pdf')
})

test('replayed changes require identical payloads without relying on JSON property order', () => {
  const first = edit([], 'applications', 'jobA', { company: 'Sample', title: 'Dev' })
  const raw = structuredClone(first)
  raw.value = { title: 'Dev', company: 'Sample' }
  const log = mergeChanges([first], [raw])
  assert.equal(log.length, 1)
  raw.value.title = 'Other'
  assert.throws(() => mergeChanges(log, [raw]), /Conflicting copies/)
  assert.throws(() => mergeChanges(log, [{ ...first, device: 'other' }]), /Conflicting copies/)
  assert.throws(() => mergeChanges(log, [{ ...first, profile: 'other' }]), /different profiles/)
  assert.throws(() => makeChange(log, { ...first, profile: 'other' }), /different profiles/)
})

test('malformed batch fails atomically, including untrusted key names and secret metadata', () => {
  const first = edit([], 'fields', 'Display name', 'First Last')
  const prior = mergeChanges([], [first])
  const candidate = edit(prior, 'fields', 'City', 'Anytown')
  for (const patch of [
    { key: 'constructor' },
    { key: 'prototype' },
    { key: '__proto__' },
    { key: 'bad\nfield' },
    { key: '\ud800' },
    { value: '\ud800' },
    { key: 'OpenAI_KEY' },
    { key: 'apiKey' },
    { collection: 'settings', key: 'telegramToken' },
    { clock: [1, 0.1] },
    { clock: [NaN, 0] },
    { clock: [-1, 1] },
    { clock: [0, 2 ** 31] },
    { after: '' },
    { after: 'bad' },
    { id: 'invalid id' },
    { actor: '' },
    { device: 12 },
    { key: 'x'.repeat(513) },
    { value: 'x'.repeat(131073) },
    { value: null },
    { value: {} },
    { extra: true },
    { kind: 'remove' },
    { collection: 'permissions' },
    { collection: 'skills' },
    { collection: 'applications', value: { admin: 'true' } },
    { collection: 'submissions', value: { job: 'A', at: 'now', token: 'not allowed' } },
  ]) {
    assert.throws(() => mergeChanges(prior, [candidate, { ...candidate, id: 'bad', ...patch }]))
  }
  assert.deepEqual(materialize(prior).fields, { 'Display name': 'First Last' })
})

test('PDFs require a valid header and base64 encoding within a 6 MiB limit', () => {
  const sample = pdf('x')
  const limit = Buffer.alloc(6 * 1024 * 1024)
  limit.write('%PDF-')
  assert.doesNotThrow(() => edit([], 'documents', 'cv', { ...sample, data: limit.toString('base64') }))
  for (const patch of [
    { mime: 'text/html' },
    { name: '../bad\n' },
    { data: 'QUJDREVGRw==' },
    { data: 'JVBERi1=' },
    { data: 'JVBERi0=\n' },
    { data: 'JVBERi0=====' },
    { data: limit.toString('base64') + 'AAAA' },
    { token: 'disallowed' },
  ]) {
    assert.throws(() => edit([], 'documents', 'cv', { ...sample, ...patch }), /PDF/)
  }
})
