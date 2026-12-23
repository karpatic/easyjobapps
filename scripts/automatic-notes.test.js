import assert from 'node:assert/strict'
import test from 'node:test'
import { updateAutomaticNotes } from '../client/components/app/apply/automaticNotes.js'

function fixture(t, localAI, duringReply = () => {}) {
  const saved = { localAI, aiNotes: 'Manual note' }
  const rows = () => [{ text: JSON.stringify(saved) }]
  const userData = {
    profileId: 'example', applySettings: rows(), openaikey: [{ text: 'hosted' }],
    bio: [{ text: 'Example bio' }], editorData: { resume: { title: 'Example' } },
  }
  globalThis.window = { userData }
  t.after(() => { delete globalThis.window })
  const state = { current: true, saved, userData, sent: [], writes: [] }
  const route = async (body, path) => {
    if (path === '/userinfo_view/applysettings') return rows()
    if (path === '/extension_chat') {
      state.sent.push(body)
      duringReply(state)
      return { aiNotes: 'Updated note' }
    }
    assert.equal(path, '/userinfo_update_single')
    state.writes.push(body.applysettings)
    return true
  }
  state.run = source => updateAutomaticNotes({
    profileId: 'example', profileSession: 1, source, context: { fields: ['Location'] },
  }, () => state.current, route)
  return state
}

const custom = { base: 'https://example.org/v1', key: 'example', models: { order: ['sample'] } }

test('a saved custom server needs an explicit opt-in before automatic job or form notes', async t => {
  for (const autoNotes of [undefined, false, 'true']) {
    const state = fixture(t, { ...custom, autoNotes })
    for (const source of ['loadJob', 'loadJob:saved', 'loadJob:manual', 'form']) await state.run(source)
    assert.deepEqual(state.sent, [])
    assert.deepEqual(state.writes, [])
    assert.equal(state.saved.aiNotes, 'Manual note')
  }
})

test('enabled custom notes and existing OpenAI profiles keep the original applicant context', async t => {
  for (const localAI of [null, { ...custom, autoNotes: true }]) {
    const state = fixture(t, localAI)
    await state.run('loadJob')
    assert.equal(state.sent.length, 1)
    assert.equal(state.sent[0].aiNotes, 'Manual note')
    assert.equal(state.sent[0].context.applicantBio, 'Example bio')
    assert.equal(state.sent[0].__aiProfile, state.userData)
    assert.deepEqual(state.writes, [{ aiNotes: 'Updated note', localAI }])
    assert.equal(window.userData.applySettings[0].text.aiNotes, 'Updated note')
  }
})

test('a stale active panel cannot send applicant data to a previously enabled server', async t => {
  const state = fixture(t, { ...custom, autoNotes: true })
  state.saved.localAI.autoNotes = false
  await state.run('loadJob')
  state.saved.localAI = { ...custom, autoNotes: true, base: 'https://other.example.org/v1' }
  await state.run('loadJob')
  assert.deepEqual(state.sent, [])
})

test('ignore results after a settings change, manual note edit or profile switch', async t => {
  for (const edit of [
    state => { state.current = false },
    state => { state.saved.localAI.autoNotes = false },
    state => { state.saved.localAI.key = 'changed' },
    state => { state.saved.aiNotes = 'Typed while waiting' },
    state => { state.userData.applySettings = [{ text: { localAI: custom } }] },
  ]) {
    const state = fixture(t, { ...custom, autoNotes: true }, edit)
    await state.run('form')
    assert.equal(state.sent.length, 1)
    assert.deepEqual(state.writes, [])
  }
})
