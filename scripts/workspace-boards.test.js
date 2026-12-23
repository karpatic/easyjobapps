import assert from 'node:assert/strict'
import test from 'node:test'
import { boardView } from '../workspace/boards.js'

// Synthetic data only. The view receives a stub for every host operation.
const owner = { id: 'person', role: 'owner', name: 'Sample <Applicant>' }
const manager = { ...owner, role: 'manager' }
const viewer = { ...owner, role: 'viewer' }
const board = { id: 'one', name: 'Example <Company>', url: 'https://jobs.example.org/', connected: true, canScan: true }
const job = { title: 'Editor', company: 'Example', location: 'Remote', url: board.url + 'job/42' }
const h = (value) => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')

async function fixture(profile = owner) {
  const calls = [], added = []
  const ui = boardView({
    h, submit: h, notice: () => {},
    button: (action, text) => action + ' ' + h(text),
    field: (label, name, value, attrs) => h(label) + ' ' + h(value) + ' ' + attrs,
    modal: (title, body) => title + body,
  })
  const host = async (body) => {
    calls.push(body)
    if (body.op === 'scan') return { jobs: [job, { ...job, url: 'javascript:alert(1)' }] }
    if (body.op === 'preview') return { ...job, text: '<script>untrusted posting</script>' }
    const manual = { id: 'two', name: 'Manual', url: 'https://manual.example.org/', canScan: false }
    return { boards: [board, manual], mode: body.mode || 'draft' }
  }
  const run = (name, data = {}, call = host) => ui.run('board-' + name, data, profile, call, (item) => added.push(item))
  await run('load')
  return { ui, run, calls, added, show: () => ui.show(profile) }
}

test('Managers can save public boards and import a result. Viewers only see public links.', async () => {
  const { run, calls, added, show } = await fixture(manager)
  assert.match(show(), /Example &lt;Company>/)
  assert.match(show(), /rel="noopener noreferrer"/)
  assert.doesNotMatch(show(), /Login saved|board-manage|board-mode/)
  const guide = await run('help')
  assert.equal(guide.match(/<li>/g).length, 3)
  for (const board of ['Greenhouse', 'Workday', 'Ashby', 'Lever', 'Recruitee']) assert.ok(guide.includes(board))
  await run('save', { name: ' Example ', url: board.url })
  assert.deepEqual(calls.at(-1), { op: 'save', name: 'Example', url: board.url })
  await assert.rejects(run('scan', { key: 'two' }), /Open the board/)
  await run('scan', { key: board.id, query: ' Editor ' })
  assert.deepEqual(calls.at(-1), { op: 'scan', id: board.id, query: 'Editor' })
  assert.doesNotMatch(show(), /javascript:/)
  await run('import', { key: job.url })
  assert.deepEqual(added, [{ ...job, text: '' }])
  const limited = await fixture(viewer)
  assert.doesNotMatch(limited.show(), /board-(?:new|manage|scan|preview)|Login saved/)
  for (const name of ['save', 'manage', 'scan', 'preview', 'import', 'mode'])
    await assert.rejects(limited.run(name), /read only/)
  assert.deepEqual(limited.calls, [{ op: 'list' }])
})

test('Bot links wait for review on the selected profile. A blocked preview allows manual details.', async () => {
  const { ui, run, show, calls, added } = await fixture(manager)
  for (const url of ['http://example.org/', 'https://user@example.org/', 'https://127.0.0.1/',
    'https://example.org/login', job.url + '?access_token=private', 'javascript:alert(1)']) {
    assert.equal(ui.prefill(url), false)
    await assert.rejects(run('preview', { url }), /public HTTPS/)
  }
  assert.ok(ui.prefill(job.url + '?utm_source=sample'))
  assert.match(show(), /Sample &lt;Applicant>/)
  assert.ok(show().includes(job.url))
  assert.doesNotMatch(show(), /utm_source/)
  assert.deepEqual(calls, [{ op: 'list' }])
  const preview = await run('preview', { url: job.url })
  assert.match(preview, /&lt;script>/)
  assert.equal(added.length, 0)
  const fallback = await run('preview', { url: job.url }, async () => { throw Error('Posting unavailable') })
  assert.match(fallback, /Enter job details/)
  await run('add', { ...job, url: 'https://wrong.example.org/' })
  assert.deepEqual(added, [{ ...job, text: '' }])
})

test('Only the owner can manage a private login or explicitly opt into Auto-send', async () => {
  const limited = await fixture(manager)
  for (const name of ['manage', 'forget', 'credentials', 'remove', 'mode', 'consent'])
    await assert.rejects(limited.run(name, { key: board.id }), /owner/)
  const { run, calls, show } = await fixture()
  assert.match(show(), /Application mode[\s\S]*Saved boards/)
  const form = await run('manage', { key: board.id })
  assert.match(form, /Private board settings/)
  assert.ok(form.includes(new URL(board.url).origin))
  assert.equal(form.match(/type="password"/g).length, 2)
  const data = { key: board.id, username: 'synthetic', password: ' sample value ' }
  await assert.rejects(run('credentials', { ...data }, async () => { throw Error(data.password) }), /re-enter both fields/)
  await run('credentials', data)
  assert.deepEqual(data, { key: board.id })
  assert.equal(calls.at(-1).password, ' sample value ')
  assert.doesNotMatch(show(), /synthetic|sample value/)
  await assert.rejects(run('consent', { agree: 'on' }))
  const prompt = await run('mode', { key: 'auto' })
  assert.match(prompt, /Recruitee/)
  assert.match(prompt, /type="checkbox" name="agree" required/)
  await assert.rejects(run('consent'))
  assert.equal(calls.some((body) => body.op === 'mode'), false)
  await run('consent', { agree: 'on' })
  assert.deepEqual(calls.at(-1), { op: 'mode', mode: 'auto' })
  await run('mode', { key: 'draft' })
  assert.deepEqual(calls.at(-1), { op: 'mode', mode: 'draft' })
})

test('Late scans, profile switches and rejected access cannot repopulate the previous board view', async () => {
  const { run, ui, show } = await fixture()
  let finish
  const scan = run('scan', { key: board.id }, () => new Promise((resolve) => { finish = resolve }))
  ui.clear()
  await run('load')
  finish({ jobs: [job] })
  await scan
  assert.doesNotMatch(show(), /Editor/)
  assert.doesNotMatch(ui.show({ ...owner, id: 'other' }), /Example/)
  assert.doesNotMatch(show(), /Example/)
  await run('load')
  await assert.rejects(run('preview', { url: job.url }, async () => { throw Object.assign(Error('Expired'), { status: 401 }) }))
  assert.doesNotMatch(show(), /Example/)
})

test('Hourly checks use the current filter, require an owner and stop at five supported boards', async () => {
  const { run, show, added } = await fixture()
  const start = { key: board.id, query: ' Editor ', watch: 'on' }
  const watch = { query: 'Editor', checked: 0, failed: false, jobs: [] }
  assert.equal(show().match(/Start hourly checks/g).length, 1)
  await assert.rejects(run('scan', { ...start, key: 'two' }), /Open the board/)
  await run('scan', start, async (body) => {
    assert.deepEqual(body, { op: 'watch', id: board.id, query: 'Editor' })
    return { boards: [{ ...board, watch }] }
  })
  assert.match(show(), /First check within an hour/)
  assert.match(show(), /Stop hourly checks/)
  await run('scan', { key: board.id, query: 'Writer' })
  assert.match(show(), /Filter · Writer/)
  assert.match(show(), /First check within an hour/)
  await run('unwatch', { key: board.id }, async (body) => {
    assert.deepEqual(body, { op: 'unwatch', id: board.id })
    return { boards: [board] }
  })
  assert.doesNotMatch(show(), /Stop hourly checks/)
  const watched = Array.from({ length: 5 }, (_, i) => ({ ...board, id: String(i), watch }))
  await run('load', {}, async () => ({ boards: [...watched, board] }))
  assert.doesNotMatch(show(), /Start hourly checks/)
  await assert.rejects(run('scan', start), /another board/)
  assert.equal(added.length, 0)
})

test('Managers can review and import hourly matches without changing the schedule', async () => {
  const { run, show, added } = await fixture(manager)
  await assert.rejects(run('scan', { key: board.id, watch: 'on' }), /owner/)
  const watch = { query: '<Editor>', checked: 1780000000, failed: false, jobs: [job, { ...job, url: 'javascript:bad' }] }
  const list = async () => ({ boards: [{ ...board, watch }] })
  await run('load', {}, list)
  assert.match(show(), /<details class="board-watch"><summary>Hourly · 1 match\s+<span>Last checked /)
  assert.match(show(), /Filter · &lt;Editor>/)
  assert.doesNotMatch(show(), /Stop hourly checks|Start hourly checks|javascript:|<Editor>/)
  await assert.rejects(run('unwatch', { key: board.id }), /owner/)
  watch.failed = true
  await run('load', {}, list)
  assert.match(show(), /previous check/)
  assert.equal(added.length, 0)
  await run('match', { key: job.url })
  assert.deepEqual(added, [{ ...job, text: '' }])
  const limited = await fixture(viewer)
  await limited.run('load', {}, list)
  assert.doesNotMatch(limited.show(), /Editor|Hourly|board-match/)
})
