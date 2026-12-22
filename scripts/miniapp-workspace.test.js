import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyPortable, readPortable } from '../miniapp/portable.js'
import {
  compare, letter, sampleWorkspace, services, template, titles, transfer, workspace,
} from '../miniapp/workspace.js'

test('only the selected job travels, without a tracking stage or additional jobs', () => {
  const source = sampleWorkspace()
  const first = source.jobs.shift()
  source.jobs.push(first)
  const json = transfer(source)
  const copy = workspace(json)
  assert.equal(copy.jobs.length, 1)
  assert.equal(copy.jobs[0].stage, 'Saved')
  assert.deepEqual(copy.jobs[0].details, source.jobs[0].details)
  assert.deepEqual(copy.data.profile, source.data.profile)
  assert.equal(copy.sample, false)
  assert.doesNotMatch(json, /Orbit Labs|Interview|Design Systems Lead/)
  copy.data.profile.bio = 'Updated locally'
  assert.notEqual(source.data.profile.bio, copy.data.profile.bio)
})

test('new workspaces can transfer text documents and settings without a job', () => {
  const copy = workspace(emptyPortable('Applicant'))
  copy.data.profile.resumes.push(template('Draft', 'Experience'))
  copy.data.profile.applySettings.aiNotes = 'Remote roles'
  const result = readPortable(transfer(copy))
  assert.deepEqual(result.currentApplication, {})
  assert.equal(result.profile.applySettings.aiNotes, 'Remote roles')
  assert.equal(titles(result.profile)[0].text.text, 'Experience')
  assert.equal(titles(result.profile)[0].type, 'resumes')
  copy.data.profile.resumes[0].text.text = 'password=example-value'
  assert.throws(() => transfer(copy), /credentials/)
})

test('one price per preview, local keyword comparison, draft prompts and no silent changes', () => {
  const source = sampleWorkspace()
  const before = structuredClone(source)
  assert.deepEqual(Object.values(services).map(s => s.price), [5, 10])
  assert.deepEqual(compare('Figma Figma teaching design', 'Design with FIGMA'), {
    found: ['figma', 'design'], review: ['teaching'],
  })
  const text = letter(source.jobs[0].details, source.data.profile, source.data.profile.resumes[0].text.text)
  assert.match(text, /Orbit Labs/)
  assert.match(text, /Product Designer/)
  assert.match(text, /Give an example/)
  assert.match(text, /Maya Chen/)
  assert.deepEqual(source, before)
  const blank = emptyPortable('Candidate')
  assert.match(letter({ company_name: 'Desk', job_title: 'Writer' }, blank.profile, ''), /Introduce yourself/)
})
