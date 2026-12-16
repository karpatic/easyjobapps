import assert from 'node:assert/strict'
import test from 'node:test'

import {
  canRenderGeneratedResumePdf,
  updateGeneratedResumePdfStateForDocumentEvent,
} from '../client/components/app/generated-document-state.js'

const generatedPostData = () => ({
  id: 42,
  companyName: 'Acme',
  jobTitle: 'Engineer',
  text: 'Job description',
  resume64: 'data:application/pdf;base64,JVBERi0xLjQgcmVzdW1l',
  coverletter64: 'data:application/pdf;base64,JVBERi0xLjQgY292ZXI=',
})

test('clears stale generated resume PDF when selected saved resume was deleted', () => {
  const postData = generatedPostData()
  const userData = {
    editorData: { resume: { id: 7, title: 'Deleted Resume' } },
    resumes: [],
  }

  const nextPostData = updateGeneratedResumePdfStateForDocumentEvent(postData, {
    action: 'remove',
    type: 'resume',
    id: 7,
    wasSelected: true,
  })

  assert.notEqual(nextPostData, postData)
  assert.equal(canRenderGeneratedResumePdf(userData), false)
  assert.equal('resume64' in nextPostData, false)
  assert.equal(nextPostData.coverletter64, postData.coverletter64)
  assert.equal(nextPostData.companyName, postData.companyName)
  assert.equal(nextPostData.jobTitle, postData.jobTitle)
  assert.equal(nextPostData.text, postData.text)
})

test('temporarily hides generated resume PDF while creating a new resume and restores it for the saved resume', () => {
  const postData = generatedPostData()
  const createNewUserData = {
    editorData: { resume: { id: 'new', title: '' } },
    resumes: [{ id: 7, title: 'Saved Resume', text: '{}' }],
  }
  const savedResumeUserData = {
    editorData: { resume: { id: 7, title: 'Saved Resume' } },
    resumes: [{ id: 7, title: 'Saved Resume', text: '{}' }],
  }

  const hiddenPostData = updateGeneratedResumePdfStateForDocumentEvent(postData, {
    action: 'select',
    type: 'resume',
    id: 'new',
  })

  assert.equal(canRenderGeneratedResumePdf(createNewUserData), false)
  assert.equal(hiddenPostData, postData)
  assert.equal(hiddenPostData.resume64, postData.resume64)
  assert.equal(hiddenPostData.coverletter64, postData.coverletter64)
  assert.equal(canRenderGeneratedResumePdf(savedResumeUserData), true)
  assert.equal(updateGeneratedResumePdfStateForDocumentEvent(hiddenPostData, {
    action: 'select',
    type: 'resume',
    id: 7,
  }), hiddenPostData)
})

test('keeps generated resume PDF when a saved resume is still selected', () => {
  const postData = generatedPostData()
  const userData = {
    editorData: { resume: { id: 7, title: 'Saved Resume' } },
    resumes: [{ id: 7, title: 'Saved Resume', text: '{}' }],
  }

  assert.equal(canRenderGeneratedResumePdf(userData), true)
  assert.equal(updateGeneratedResumePdfStateForDocumentEvent(postData, {
    action: 'select',
    type: 'resume',
    id: 7,
  }), postData)
})

test('keeps generated resume PDF while saved resumes are still loading', () => {
  const postData = generatedPostData()
  const userData = {
    editorData: { resume: { id: 7, title: 'Saved Resume' } },
  }

  assert.equal(canRenderGeneratedResumePdf(userData), true)
})

test('keeps generated PDFs when a cover letter document is deleted', () => {
  const postData = generatedPostData()

  assert.equal(updateGeneratedResumePdfStateForDocumentEvent(postData, {
    action: 'remove',
    type: 'coverletter',
    id: 12,
    wasSelected: true,
  }), postData)
})
