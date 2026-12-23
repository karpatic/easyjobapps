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
  const run = (name, data = {}, call = host, docs) => ui.run('board-' + name, data, profile, call, (item) => added.push(item), docs)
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

const employer = { ...board, url: 'https://example.recruitee.com/', canArm: true,
  watch: { query: '', checked: 0, failed: false, jobs: [] } }
const pdf = { id: 'resume', name: 'Sample <Resume>.pdf' }
const choice = { key: employer.id, title: job.title, location: job.location, doc: pdf.id }
const now = Math.floor(Date.now() / 1000)
const plan = { id: employer.id, title: job.title, location: job.location, host: 'example.recruitee.com',
  name: owner.name, email: 'person@example.org', phone: '555-0100', file: pdf.name,
  digest: 'sample-digest', proof: 'sample-proof', expires: now + 300, until: now + 604800 }
const rule = { id: employer.id, title: job.title, location: job.location, file: pdf.name, expires: plan.until, state: 'armed' }
const auto = { mode: 'auto', boards: [employer, { ...employer, id: 'other' }] }

test('Preapproval binds a single exact match and PDF to a separate, explicit confirmation', async () => {
  const { run, show, added } = await fixture()
  await run('load', {}, async () => auto)
  assert.match(show(), /Preapprove one match/)
  assert.match(await run('preapprove', choice), /Add a resume first/)
  const setup = await run('preapprove', choice, undefined, [pdf])
  assert.match(setup, /Exact job title/)
  assert.match(setup, /Exact location/)
  assert.match(setup, /Sample &lt;Resume>/)
  for (const invalid of [{ title: '*' }, { location: '?' }, { title: ' ' }, { doc: 'missing' }])
    await assert.rejects(run('plan', { ...choice, ...invalid }, undefined, [pdf]))
  const review = await run('plan', choice, async (body) => {
    assert.deepEqual(body, { op: 'plan', id: board.id, title: job.title, location: job.location, doc: pdf.id })
    return plan
  }, [pdf])
  assert.match(review, /type="checkbox" name="approve" required/)
  assert.match(review, /Existing postings count/)
  assert.match(review, /555-0100 if required/)
  assert.doesNotMatch(review, /sample-proof|sample-digest|<Applicant>/)
  await assert.rejects(run('arm', choice), /confirm/)
  await assert.rejects(run('arm', { key: 'other', approve: 'on' }), /confirm/)
  await run('arm', { ...choice, approve: 'on', doc: 'tampered', title: '*', proof: 'tampered' }, async (body) => {
    assert.deepEqual(body, { op: 'arm', id: employer.id, title: job.title, location: job.location, doc: pdf.id,
      expires: plan.expires, until: plan.until, proof: plan.proof, approve: true })
    return { ...auto, rule }
  })
  assert.match(show(), /Waiting for one exact match/)
  assert.match(show(), /Cancel preapproval/)
  assert.doesNotMatch(show(), /Preapprove one match/)
  await assert.rejects(run('preapprove', choice), /hourly/)
  await run('disarm', choice, async (body) => {
    assert.deepEqual(body, { op: 'disarm', id: employer.id })
    return { ...auto, rule: { ...rule, state: 'stopped' } }
  })
  assert.match(show(), /Preapproval stopped/)
  assert.equal(added.length, 0)
})

test('Preapproval requires an eligible watched board, owner, current profile and unexpired review', async () => {
  const limited = await fixture(manager)
  await limited.run('load', {}, async () => ({ ...auto, rule }))
  assert.doesNotMatch(limited.show(), /Sample &lt;Resume>|board-preapprove|board-disarm/)
  for (const action of ['preapprove', 'plan', 'arm', 'disarm']) await assert.rejects(limited.run(action, choice), /owner/)
  const { ui, run, show } = await fixture()
  for (const blocked of [{ mode: 'draft' }, { boards: [{ ...employer, watch: null }] },
    { boards: [{ ...employer, canArm: false }] }, { rule: { ...rule, state: 'pending' } }]) {
    await run('load', {}, async () => ({ ...auto, ...blocked }))
    assert.doesNotMatch(show(), /board-preapprove/)
    await assert.rejects(run('preapprove', choice), /hourly/)
  }
  await run('load', {}, async () => auto)
  await run('preapprove', choice, undefined, [pdf])
  await assert.rejects(run('plan', choice, async () => ({ ...plan, host: 'wrong.example.org' }), [pdf]), /changed/)
  await run('plan', choice, async () => ({ ...plan, expires: now - 1 }), [pdf])
  await assert.rejects(run('arm', { ...choice, approve: 'on' }), /expired/)
  await run('preapprove', choice, undefined, [pdf])
  await run('plan', choice, async () => plan, [pdf])
  ui.clear()
  await run('load', {}, async () => auto)
  await assert.rejects(run('arm', { ...choice, approve: 'on' }), /confirm/)
})
