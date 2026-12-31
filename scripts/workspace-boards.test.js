import assert from 'node:assert/strict'
import test from 'node:test'
import { dashboard } from '../workspace/home.js'
import { boardView, postingLink, preparationRequest, savedPosting } from '../workspace/boards.js'

// Synthetic data only. The view receives a stub for every host operation.
const owner = { id: 'person', role: 'owner', canSubmit: true, name: 'Sample <Applicant>' }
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
    return { boards: [board, manual], mode: body.mode || 'draft', autoSearches: body.autoSearches === true }
  }
  const run = (name, data = {}, call = host, docs, email) => ui.run('board-' + name, data, profile, call, (item) => added.push(item), docs, email)
  await run('load')
  return { ui, run, calls, added, show: () => ui.show(profile) }
}

test('Managers can save public boards and import a result. Viewers only see public links.', async () => {
  const { run, calls, added, show } = await fixture(manager)
  assert.match(show(), /Example &lt;Company>/)
  assert.match(show(), /rel="noopener noreferrer"/)
  assert.doesNotMatch(show(), /Login saved|board-manage|board-mode/)
  const guide = await run('help')
  assert.ok(guide.includes('href="https://app.easyjobapps.com/workspace/board-readers.zip"'))
  assert.ok(guide.includes('referrerpolicy="no-referrer"'))
  assert.match(guide, /\/drafts/)
  assert.match(guide, /Save link for review/)
  assert.match(guide, /Schedule scans/)
  assert.match(guide, /Turn on bot alerts/)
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

test('Selected profile can still enter details after a blocked preview', async () => {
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

test('A failed LinkedIn preview saves just the public posting without typing or retrying', async () => {
  const { run, added } = await fixture()
  const url = 'https://www.linkedin.com/jobs/view/123456'
  const calls = []
  const fail = async (body) => { calls.push(body); throw Error('Unavailable') }
  const fallback = await run('preview', {
    url: url.replace('123456', 'job-title-at-organization-123456/') + '?trackingId=private&refId=source&trk=example#private',
  }, fail)
  assert.deepEqual(calls, [{ op: 'preview', url }])
  assert.match(fallback, /Save link for review/)
  assert.match(fallback, /Enter job details \(optional\)/)
  assert.doesNotMatch(fallback, /private|trackingId|refId|trk=|job-title/)
  assert.equal(added.length, 0)
  await run('save-link', { url: 'https://wrong.example.org/' }, fail)
  assert.equal(added.length, 1)
  assert.equal(added[0].title, 'LinkedIn posting 123456')
  assert.equal(added[0].company, 'Details unavailable')
  assert.equal(added[0].url, url)
  assert.equal(calls.length, 1)
  await assert.rejects(run('save-link'), /Reopen Job boards/)
  const viewerView = await fixture(viewer)
  await assert.rejects(viewerView.run('save-link'), /read only/)
})

test('Posting identity matches only the selected profile and provider, including older tracked URLs', () => {
  const linked = 'https://www.linkedin.com/jobs/view/123456'
  const selected = 'https://www.linkedin.com/jobs/search/?keywords=test&currentJobId=123456&refId=other'
  const original = 'https://example.wd108.myworkdayjobs.com/External/job/Global/Role_JR345-1'
  const other = 'https://example.wd108.myworkdayjobs.com/en-US/External/job/Remote/Renamed_JR345-1/apply?source=test'
  const apps = { linkedin: { url: selected }, workday: { url: original }, noLink: {} }
  assert.equal(postingLink(selected), linked)
  assert.equal(postingLink(other), original.replace('Global/Role', 'Remote/Renamed'))
  assert.equal(savedPosting(apps, linked), 'linkedin')
  assert.equal(savedPosting(apps, other), 'workday')
  assert.equal(savedPosting({}, linked), undefined)
  for (const url of [other.replace('example.', 'other.'), other.replace('External', 'Internal'), other.replace('345', '346')])
    assert.equal(savedPosting(apps, url), undefined)
  for (const url of [linked + '?token=private', linked + '?currentJobId=12', selected + '&currentJobId=123456',
    'https://www.linkedin.com/jobs/search/', 'https://www.linkedin.com/in/user', 'https://www.linkedin.com/jobs/view/abc'])
    assert.equal(postingLink(url), '')
})

test('Preparation requests are tied to one owner, job and manager and stop for open or answered requests', async () => {
  const { ui } = await fixture()
  const handler = { id: 'helper', role: 'manager', name: '<Helper>' }
  const team = { members: [owner, handler], jobs: {}, questions: [] }
  const request = preparationRequest(team, 'one', owner.id)
  assert.equal(request.kind, 'review')
  assert.equal(request.job, 'one')
  assert.equal(request.recipient, handler.id)
  assert.equal(request.expectedManager, handler.id)
  assert.match(ui.nextStep(team, 'one', owner.id), /Ask &lt;Helper> to prepare this application/)
  assert.equal(preparationRequest(team, 'one', handler.id), undefined)
  team.members.push({ ...handler, id: 'another' })
  assert.equal(preparationRequest(team, 'one', owner.id), undefined)
  assert.match(ui.nextStep(team, 'one', owner.id), /Assign manager/)
  team.jobs.one = { manager: handler.id, status: 'review' }
  assert.deepEqual(preparationRequest(team, 'one', owner.id), request)
  team.questions.push({ ...request, assignee: handler.id, answer: null })
  assert.equal(preparationRequest(team, 'one', owner.id), undefined)
  assert.match(ui.nextStep(team, 'one', handler.id), /Answer in Questions/)
  team.questions[0].answer = 'Ready'
  assert.match(ui.nextStep(team, 'one', owner.id), /View reply in Questions/)
  assert.equal(preparationRequest(team, 'one', owner.id), undefined)
  team.questions.length = 0
  for (const status of ['skipped', 'waiting']) {
    team.jobs.one.status = status
    assert.equal(preparationRequest(team, 'one', owner.id), undefined)
  }
  team.jobs.one = { manager: owner.id, status: 'active' }
  assert.equal(preparationRequest(team, 'one', owner.id), undefined)
})

test('Only the owner can manage a private login or enable Auto-apply for all searches in one action', async () => {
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
  assert.match(show(), /aria-current="true">Save drafts only/)
  assert.equal(calls.some((body) => body.op === 'mode'), false)
  await run('mode', { key: 'auto' })
  assert.match(show(), /aria-current="true">Auto-apply/)
  assert.match(show(), /eligible existing and future matches/)
  assert.equal(calls.some((body) => ['arm', 'workday-enable', 'submit'].includes(body.op)), false)
  assert.deepEqual(calls.at(-1), { op: 'mode', mode: 'auto', autoSearches: true })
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

test('12-hour checks use the current filter, require an owner and continue past ten boards', async () => {
  const { run, show, added } = await fixture()
  const start = { key: board.id, query: ' Editor ', watch: 'on' }
  const watch = { query: 'Editor', checked: 0, failed: false, jobs: [] }
  assert.equal(show().match(/Check every 12 hours/g).length, 1)
  await assert.rejects(run('scan', { ...start, key: 'two' }), /Open the board/)
  await run('scan', start, async (body) => {
    assert.deepEqual(body, { op: 'watch', id: board.id, query: 'Editor', expectedVersion: null })
    return { boards: [{ ...board, watch }] }
  })
  assert.match(show(), /Waiting for first scan/)
  assert.match(show(), /Stop 12-hour checks/)
  await run('scan', { key: board.id, query: 'Writer' })
  assert.match(show(), /Filter · Writer/)
  assert.match(show(), /Waiting for first scan/)
  await run('unwatch', { key: board.id }, async (body) => {
    assert.deepEqual(body, { op: 'unwatch', id: board.id, expectedVersion: null })
    return { boards: [board] }
  })
  assert.doesNotMatch(show(), /Stop 12-hour checks/)
  const watched = Array.from({ length: 10 }, (_, i) => ({ ...board, id: String(i), watch }))
  await run('load', {}, async () => ({ boards: [...watched, board] }))
  assert.match(show(), /Check every 12 hours/)
  await run('scan', start, async body => {
    assert.equal(body.id, board.id)
    return {boards:[...watched, {...board,watch}]}
  })
  assert.match(show(), /Scheduled boards · 11/)
  assert.equal(added.length, 0)
})

test('Managers can review and import 12-hour matches without changing the schedule', async () => {
  const { run, show, added } = await fixture(manager)
  await assert.rejects(run('scan', { key: board.id, watch: 'on' }), /owner/)
  const watch = { query: '<Editor>', checked: 1780000000, failed: false, jobs: [job, { ...job, url: 'javascript:bad' }] }
  const list = async () => ({ boards: [{ ...board, watch }] })
  await run('load', {}, list)
  assert.match(show(), /<details class="board-watch"><summary>Every 12 hours · 1 match\s+<span>Last checked /)
  assert.match(show(), /Filter · &lt;Editor>/)
  assert.doesNotMatch(show(), /Stop 12-hour checks|Check every 12 hours|javascript:|<Editor>/)
  await assert.rejects(run('unwatch', { key: board.id }), /owner/)
  watch.failed = true
  await run('load', {}, list)
  assert.match(show(), /previous check/)
  assert.equal(added.length, 0)
  await run('match', { key: job.url })
  assert.deepEqual(added, [{ ...job, text: '' }])
  const limited = await fixture(viewer)
  await limited.run('load', {}, list)
  assert.doesNotMatch(limited.show(), /Editor|Every 12 hours|board-match/)
})

const employer = { ...board, url: 'https://example.recruitee.com/', canArm: true,
  watch: { query: '', checked: 0, failed: false, jobs: [] } }
const pdf = { id: 'resume', name: 'Sample <Resume>.pdf' }
const now = Math.floor(Date.now() / 1000)
const rule = { id: employer.id, title: job.title, location: job.location, file: pdf.name, expires: 253402300799, state: 'armed', continuous: true, matchSchedule: false, query: '' }
const auto = { mode: 'auto', boards: [employer, { ...employer, id: 'other' }] }
const daily = { zone: 'America/New_York', scan: '08:30', apply: '09:00' }
const scheduled = { ...employer, watch: { ...employer.watch, schedule: daily, nextScan: now, nextApply: now + 1800 } }

const prepBoard = { ...employer, watch: null, prep: null }
const setupPrep = { key: board.id, query: ' Technical writer ', prep: 'setup' }
const draftTimes = { query: 'Technical writer', location: 'Remote, Boston', scan: '09:00', draft: '09:05', zone: 'UTC' }
const prepared = { ...prepBoard, prep: { ...draftTimes, checked: null, failed: false, jobs: [],
  nextScan: now, nextDraft: now + 300, created: 0, canEdit: true, canStop: true } }

test('Owners and managers can schedule drafts, edit and stop without enabling automatic submissions', async () => {
  for (const profile of [owner, manager]) {
    const { run, show, calls, added } = await fixture(profile)
    const key = board.id
    const save = { key, ...draftTimes, query: setupPrep.query, location: ' Remote, Boston ', slot: 'on', apply: '10:00', approve: 'on' }
    await run('load', {}, async () => ({ mode: 'draft', boards: [prepBoard, { ...prepBoard, id: 'manual', canScan: false }] }))
    assert.equal(show().match(/>Schedule drafts</g).length, 1)
    assert.match(await run('help'), /Schedule drafts/)
    await assert.rejects(run('scan', { ...setupPrep, key: 'manual' }), /Open the board/)
    await assert.rejects(run('prepare', save), /Reopen/)
    const form = await run('scan', setupPrep)
    assert.equal(form.match(/<form/g).length, 1)
    assert.match(form, /data-action="board-prepare"/)
    assert.match(form, /Job keywords Technical writer .*required maxlength="100"/)
    assert.match(form, /Every word must match/)
    assert.match(form, /Locations \(optional\).*maxlength="160"/)
    assert.match(form, /Scan every day at 09:00/)
    assert.match(form, /Save drafts later \(optional\)/)
    assert.ok(form.includes('option value="' + Intl.DateTimeFormat().resolvedOptions().timeZone + '"'))
    assert.match(form, /Matching jobs are saved to Applications as drafts/)
    assert.match(form, /Second daily scan \(optional\) 17:00/)
    assert.doesNotMatch(form, /Auto-apply|name="slot"|name="approve"/)
    for (const invalid of [{ query: '  ' }, { query: 'q'.repeat(101) }, { location: 'r'.repeat(161) },
      { location: 'Remote, ,Boston' }, { zone: 'Unknown/Zone' }, { scan: '23:60' }, { draft: '25:00' },
      { secondScan: '09:04' }, { scan: '00:10', secondScan: '22:11' }])
      await assert.rejects(run('prepare', { ...save, ...invalid }))
    assert.deepEqual(calls, [{ op: 'list' }])
    await run('prepare', save, async (body) => {
      assert.deepEqual(body, { op: 'prepare', id: key, ...draftTimes })
      return { mode: 'draft', boards: [prepared] }
    })
    assert.match(show(), /Scheduled drafts/)
    assert.match(show(), /Technical writer · Remote, Boston/)
    assert.match(show(), /Waiting for first scan/)
    assert.equal(show().match(/Next /g).length, 2)
    assert.match(show(), /Refresh results/)
    assert.match(show(), /Edit draft schedule/)
    assert.match(show(), /Stop scheduled drafts/)
    assert.doesNotMatch(show(), /Set daily schedule|Check every 12 hours|Set up Recruitee Auto-apply|>Schedule drafts</)
    for (const watch of ['daily', 'on']) await assert.rejects(run('scan', { key, watch }), /already has/)
    await assert.rejects(run('prepare', save), /Reopen/)
    const edit = await run('edit-prep', { key })
    assert.match(edit, /Save drafts later \(optional\) 09:05/)
    assert.match(edit, /Locations \(optional\) Remote, Boston/)
    await run('prepare', { key, ...draftTimes, location: '', draft: '10:00' }, async (body) => {
      assert.deepEqual(body, { op: 'prepare', id: key, ...draftTimes, location: '', draft: '10:00' })
      return { boards: [{ ...prepared, prep: { ...prepared.prep, location: '', draft: '10:00' } }] }
    })
    assert.match(show(), /All locations/)
    await run('unprepare', { key }, async (body) => {
      assert.deepEqual(body, { op: 'unprepare', id: key })
      return { boards: [prepBoard] }
    })
    assert.match(show(), />Schedule drafts</)
    assert.equal(added.length, 0)
  }
})

test('Draft results are filtered for public links and editing and stopping have separate permissions', async () => {
  const { run, show, added } = await fixture(manager)
  const key = board.id
  const prep = { ...prepared.prep, query: '<Editor>', location: '<Remote>', created: 3, checked: now, failed: true,
    jobs: [job, { ...job, url: 'javascript:unsafe' }], canEdit: false, canStop: false }
  const list = async () => ({ boards: [{ ...prepared, prep }] })
  await run('load', {}, list)
  assert.match(show(), /&lt;Editor> · &lt;Remote>/)
  assert.match(show(), /3 drafts saved in total/)
  assert.match(show(), /Check failed · 1 match/)
  assert.match(show(), /previous check/)
  assert.doesNotMatch(show(), /javascript:|<Editor>|<Remote>|Edit draft schedule|Stop scheduled drafts/)
  for (const name of ['edit-prep', 'prepare', 'unprepare']) await assert.rejects(run(name, { key, ...draftTimes }))
  await run('match', { key: job.url })
  assert.deepEqual(added, [{ ...job, text: '' }])
  const own = await fixture(owner)
  prep.canStop = true
  await own.run('load', {}, list)
  assert.match(own.show(), /Stop scheduled drafts/)
  assert.doesNotMatch(own.show(), /Edit draft schedule/)
  await assert.rejects(own.run('edit-prep', { key }), /only edit/)
  const limited = await fixture(viewer)
  await limited.run('load', {}, list)
  assert.doesNotMatch(limited.show(), /Editor|Scheduled drafts|board-match|Stop scheduled drafts/)
  for (const name of ['edit-prep', 'prepare', 'unprepare']) await assert.rejects(limited.run(name, { key }), /read only/)
})

test('Legacy hosts, existing watches and refreshed boards guard against stale draft changes', async () => {
  const { run, show } = await fixture()
  assert.doesNotMatch(show(), />Schedule drafts</)
  await assert.rejects(run('scan', setupPrep), /unavailable/)
  await run('load', {}, async () => ({ boards: [{ ...scheduled, prep: null }] }))
  assert.doesNotMatch(show(), />Schedule drafts</)
  await assert.rejects(run('scan', setupPrep), /already has/)
  await run('load', {}, async () => ({ boards: [prepBoard] }))
  await run('scan', setupPrep)
  const mixed = Array.from({ length: 10 }, (_, i) => ({ ...(i % 2 ? scheduled : prepared), id: String(i) }))
  await run('load', {}, async () => ({ boards: [...mixed, prepBoard] }))
  await assert.rejects(run('prepare', { key: board.id, ...draftTimes }), /Reopen/)
  assert.match(show(), /Scheduled boards · 10/)
  assert.match(show(), />Schedule drafts</)
  assert.match(await run('scan', setupPrep), /Save draft schedule/)
  assert.match(await run('scan', { key: board.id, watch: 'daily' }), /Save daily schedule/)
  assert.match(await run('edit-prep', { key: '0' }), /Save draft schedule/)
  await run('prepare', { key: '0', ...draftTimes }, async (body) => {
    assert.equal(body.id, '0')
    return { boards: mixed }
  })
})

test('Owners and managers can schedule additional boards past the old ten-board cap', async () => {
  const nine = Array.from({ length: 9 }, (_, i) => ({
    ...[scheduled, prepared, employer][i % 3], id: String(i),
  }))
  for (const person of [owner, manager]) {
    const { run, show } = await fixture(person)
    const next = { ...prepBoard, id: 'eleven' }
    await run('load', {}, async () => ({ boards: [...nine, prepBoard, next] }))
    assert.match(show(), /Scheduled boards · 9/)
    assert.doesNotMatch(await run('help'), /schedule up to 10 boards/)
    assert.match(show(), />Schedule drafts</)
    await run('scan', setupPrep)
    await run('prepare', { key: prepBoard.id, ...draftTimes }, async (body) => {
      assert.deepEqual(body, { op: 'prepare', id: prepBoard.id, ...draftTimes })
      return { boards: [...nine, prepared, next] }
    })
    assert.match(show(), /Scheduled boards · 10/)
    assert.match(show(), />Schedule drafts</)
    assert.match(await run('scan', { ...setupPrep, key: next.id }), /Save draft schedule/)
  }
})

test('The daily scan and later Auto-apply time take effect only when the owner saves the schedule', async () => {
  const { run, calls, show } = await fixture()
  const key = board.id
  const setup = { key, watch: 'daily', query: ' Editor ' }
  const times = { ...daily, key, slot: 'on', query: ' Editor ' }
  await run('load', {}, async () => ({ boards: [{ ...employer, watch: null }], mode: 'draft' }))
  await assert.rejects(run('schedule', times), /Reopen/)
  const form = await run('scan', setup)
  assert.match(form, /Daily schedule/)
  assert.match(form, /Filter jobs \(optional\) Editor/)
  assert.match(form, /Scan every day at/)
  assert.match(form, /Auto-apply later \(optional\)/)
  assert.match(form, /next occurrence, even overnight/)
  for (const scan of ['24:00', '09:60', '18', '']) await assert.rejects(run('schedule', { ...times, scan }), /scan time/)
  await assert.rejects(run('schedule', { ...times, apply:'09:60' }), /valid time/)
  await assert.rejects(run('schedule', { ...times, secondScan:'10:29' }), /2 hours/)
  await assert.rejects(run('schedule', { ...times, zone: 'America/Narnia' }), /time zone/)
  assert.deepEqual(calls, [{ op: 'list' }])
  await run('schedule', times, async (body) => {
    assert.deepEqual(body, { op: 'watch', id: key, query: 'Editor', schedule: daily, expectedVersion: null })
    return { mode: 'draft', boards: [scheduled] }
  })
  assert.match(show(), /Daily · America\/New York/)
  assert.match(show(), /Next /)
  assert.match(show(), /Edit schedule/)
  assert.match(show(), /Stop daily scans/)
  assert.doesNotMatch(show(), /Set up Recruitee Auto-apply|within an hour/)
  const edit = await run('edit', { key })
  assert.doesNotMatch(edit, /name="slot"|Second daily scan \(optional\) 17:00/)
  assert.match(edit, /Auto-apply later \(optional\) 09:00/)
  await run('schedule', { ...times, apply:'' }, async (body) => {
    assert.deepEqual(body.schedule, { ...daily, apply: '' })
    return { mode: 'auto', boards: [{ ...scheduled, watch: { ...scheduled.watch, schedule: body.schedule } }] }
  })
  assert.match(show(), /Scanning only/)
  assert.doesNotMatch(show(), /Set up Recruitee Auto-apply/)
  await assert.rejects(run('preapprove', { key }))
  await run('unwatch', { key }, async (body) => {
    assert.deepEqual(body, { op: 'unwatch', id: key, expectedVersion: null })
    return { boards: [board] }
  })
  assert.doesNotMatch(show(), /Stop daily scans/)
})

test('Scheduled searches respect board eligibility and private roles', async () => {
  const { run, show, ui } = await fixture()
  const key = board.id
  const setup = { key, watch: 'daily' }
  const form = await run('scan', setup)
  assert.doesNotMatch(form, /Auto-apply later/)
  await assert.rejects(run('schedule', { ...daily, key, slot: 'on' }), /only supports scheduled scans/)
  const full = Array.from({ length: 10 }, (_, i) => ({ ...scheduled, id: String(i) }))
  await run('load', {}, async () => ({ boards: [...full, board] }))
  assert.match(show(), /Set daily schedule/)
  assert.match(await run('scan', setup), /Save daily schedule/)
  await run('edit', { key: '1' })
  ui.clear()
  await run('load')
  await assert.rejects(run('schedule', { ...daily, key: '1' }), /Reopen/)
  const limited = await fixture(manager)
  await assert.rejects(limited.run('scan', setup), /owner/)
  await limited.run('load', {}, async () => ({ boards: [scheduled] }))
  assert.match(limited.show(), /Daily · America\/New York/)
  assert.doesNotMatch(limited.show(), /Edit schedule|Stop daily scans|Set daily schedule/)
  for (const op of ['edit', 'schedule', 'unwatch']) await assert.rejects(limited.run(op, { key }), /owner/)
})

test('Optional delivery times support short delays and overnight delivery without changing scan spacing', async () => {
  for (const time of ['', '08:31', '00:05']) {
    const {run} = await fixture()
    await run('load', {}, async () => ({mode:'auto', autoSearches:true, boards:[prepBoard]}))
    await run('scan', {key:prepBoard.id, watch:'daily'})
    await run('schedule', {...daily, key:prepBoard.id, query:'Writer', apply:time}, async body => {
      assert.deepEqual(body.schedule, {...daily, apply:time})
      return {mode:'auto', autoSearches:true, boards:[{...scheduled,
        watch:{...scheduled.watch, query:body.query, schedule:body.schedule}}]}
    })
  }
})

test('Telegram alerts can be enabled by the active recipient when available', async () => {
  for (const profile of [owner, manager, viewer]) {
    const { ui } = await fixture(profile)
    const recipient = { ...profile, telegram: { enabled: true, alerts: false } }
    assert.doesNotMatch(ui.show(recipient, false), /tg-notify/)
    if (profile.role === 'viewer') assert.doesNotMatch(ui.show(recipient, true), /tg-notify/)
    else {
      assert.match(ui.show(recipient, true), /tg-notify Turn on bot alerts/)
      recipient.telegram.alerts = true
      assert.match(ui.show(recipient, true), /Reply to a question alert/)
      assert.doesNotMatch(ui.show(recipient, true), /tg-notify/)
    }
  }
})

test('Retired employer forms cannot create new rules or replace an existing scope', async () => {
  for (const profile of [owner, manager, viewer]) {
    const {run, show, calls} = await fixture(profile)
    await run('load', {}, async () => ({...auto, autoSearches:false, rule}))
    assert.doesNotMatch(show(), /board-preapprove|board-plan|board-arm/)
    for (const action of ['preapprove','plan','arm','workday-setup','workday-enable','greenhouse-search'])
      await assert.rejects(run(action, {key:employer.id, approve:'on'}))
    assert.deepEqual(calls, [{op:'list'}])
    if (profile.role !== 'owner') assert.doesNotMatch(show(), /Editor · Remote|board-disarm/)
    else await run('disarm', {key:employer.id}, async body => {
      assert.deepEqual(body, {op:'disarm', id:employer.id})
      return auto
    })
  }
})

const applicant = { ...owner, canSubmit: true, telegram: { enabled: true } }
const workday = { ...board, url: 'https://example.wd123.myworkdayjobs.com/en-US/Careers',
  workday: { available: true, enabled: false, status: 'idle' },
  prep: { ...prepared.prep, canEdit: false, version: 'manager-schedule-1', jobs: [
    { ...job, url: 'https://example.wd123.myworkdayjobs.com/Careers/job/Remote/Writer_R1', title: '<Editor>' },
    { ...job, url: 'https://example.wd123.myworkdayjobs.com/en-US/Other/job/Remote/Writer_R2', title: 'Another job' },
  ] } }
const workdayList = (row = workday, mode = 'auto') => async () => ({ mode, boards: [row] })

test('Legacy Workday preferences show one profile option without exposing per-employer setup', async () => {
  const {run,show} = await fixture(applicant)
  await run('load',{},workdayList())
  assert.match(show(), /Enable Auto-apply for my searches/)
  assert.doesNotMatch(show(), /board-workday-setup|manager-schedule-1|name="approve"/)
  await run('load',{},workdayList({...workday,prep:null}))
  assert.match(show(), /Set daily schedule/)
  assert.doesNotMatch(show(), /Set up Workday Auto-apply|>Schedule drafts</)
})

test('Workday status is limited to safe labels and the owner can stop an active rule when the worker is offline', async () => {
  const { run, show } = await fixture(applicant)
  const active = { ...workday, workday: { enabled: true, available: false, status: 'unknown', title: '<Private>', location: 'Remote' } }
  const other = await fixture({ ...applicant, role: 'manager' })
  await other.run('load', {}, workdayList(active))
  assert.doesNotMatch(other.show(), /Private|board-workday-|Submission unconfirmed/)
  await assert.rejects(other.run('workday-disable', { key: board.id }), /owner/)
  await run('load', {}, workdayList(active))
  assert.match(show(), /Submission unconfirmed/)
  assert.match(show(), /&lt;Private>/)
  assert.match(show(), /Turn off Workday Auto-apply/)
  await run('workday-disable', {key:board.id}, async (body) => {
    assert.deepEqual(body, { op: 'workday-disable', id: board.id })
    return workdayList()()
  })
  assert.doesNotMatch(show(), /Workday Auto-apply · On/)
  assert.doesNotMatch(show(), /Turn off Workday Auto-apply/)
})

test('Existing Recruitee rules show the right board, fixed PDF and real end date only', async () => {
  const {run,show} = await fixture()
  await run('load',{},async () => ({...auto, rule:{...rule, continuous:false, expires:now+86400}}))
  assert.match(show(), /One matching application until /)
  assert.match(show(), /Cancel individual rule/)
  const roles = [rule, {...rule,id:'other',title:'<Other>',location:'Boston',tailor:true,file:'second.pdf'}]
  await run('load',{},async () => ({...auto,autoSearches:true,rules:roles,
    boards:auto.boards.map(row => ({...row,deliveryState:'limited'}))}))
  assert.match(show(), /Editor · Remote · Fixed PDF · Sample &lt;Resume>.pdf/)
  assert.match(show(), /&lt;Other> · Boston · Tailored résumé · second.pdf/)
  assert.match(show(), /2 active searches/)
  assert.doesNotMatch(show(), /9999|253402300799|Until |expired|<Other>/)
})

test('Workday and Greenhouse support one or two scans and optional overnight delivery', async () => {
  for (const row of [workday,{...board,greenhouse:{available:true}}]) {
    for (const draft of ['', '09:00', '09:01', '00:05']) {
      const {run,show} = await fixture(applicant)
      const list = {mode:'auto',autoSearches:true,boards:[{...row,prep:null}]}
      await run('load',{},async () => list)
      const form = await run('scan',setupPrep)
      assert.match(form, /Second daily scan \(optional\) 17:00/)
      assert.doesNotMatch(form, /5 minutes|one eligible match a day/)
      const times = {...draftTimes, secondScan:'17:00', draft}
      await run('prepare',{...times, key:row.id},async body => {
        assert.deepEqual(body,{op:'prepare',id:row.id,...times})
        return {...list,boards:[{...row,deliveryState:'active',prep:{...prepared.prep,...body}}]}
      })
      assert.match(show(), /Twice daily/)
      if (!draft) assert.match(show(), /After each scan/)
      else assert.doesNotMatch(show(), /After each scan/)
      const edit = await run('edit-prep',{key:row.id})
      assert.match(edit, /Second daily scan \(optional\) 17:00/)
      if (draft) assert.ok(edit.includes('Auto-apply later (optional) ' + draft))
    }
  }
})

test('Job boards directs missing facts to Questions and separates verification or blocked delivery', async () => {
  const {run,show} = await fixture(applicant)
  for (const [state, label] of [['question','Answer in Questions'], ['blocked','Submission blocked'],
      ['profile','Open Profile'], ['verification','Verification required']]) {
    await run('load',{},async () => ({mode:'auto',autoSearches:true,boards:[{...workday,deliveryState:state}]}))
    assert.ok(show().includes(label))
    if (state !== 'question') assert.doesNotMatch(show(), /Answer in Questions/)
  }
})

test('Global Auto-apply covers supported searches without board or job approvals and respects pauses', async () => {
  const { run, show, ui } = await fixture(applicant)
  const gh = { ...prepared, canArm: false, id: 'gh', url: 'https://job-boards.greenhouse.io/example',
    greenhouse: { available: true, enabled: false }, deliveryState: 'active' }
  const listing = state => ({ mode: 'auto', autoSearches: true, greenhouse: { available: true },
    boards: [gh, { ...workday, id: 'wd', deliveryState: 'login', deliveryDetail: 'Manage <test> login' },
      { ...scheduled, deliveryState: state }, { ...board, id: 'other', deliveryState: 'unsupported' }] })
  await run('load', {}, async () => listing('active'))
  assert.match(show(), /Auto-apply is on · 2 active searches/)
  assert.match(show(), /Career history or your latest general PDF/)
  assert.match(show(), /Login needed[\s\S]*Manage &lt;test> login/)
  assert.match(show(), /Search only/)
  assert.doesNotMatch(show(), /board-(preapprove|greenhouse-search|workday-setup)|Enable Auto-apply for my searches|requires owner approval|<test>/)
  const posting = { ...job, status: 'Draft', url: gh.url + '/jobs/123' }
  assert.equal(ui.jobApproval(applicant, 'job', posting, {jobs:{}, questions:[]}), '')
  for (const action of ['preapprove', 'greenhouse', 'workday-setup'])
    await assert.rejects(run(action, {key:board.id}), /already on/)
  for (const [op, state] of [['pause-auto','paused'], ['resume-auto','active']]) {
    await run(op, {key:board.id}, async body => {
      assert.deepEqual(body, {op, id:board.id})
      return listing(state)
    })
    assert.match(show(), state === 'paused' ? /Resume Auto-apply/ : /2 active searches/)
  }
  for (const user of [manager, viewer]) {
    const limited = await fixture(user)
    await limited.run('load', {}, async () => listing('paused'))
    assert.doesNotMatch(limited.show(), /Manage &lt;test>|board-(pause-auto|resume-auto|mode)/)
    await assert.rejects(limited.run('resume-auto', {key:board.id}), /owner|read only/)
  }
})

test('Global mode presents the supported schedule directly and sends no separate approval', async () => {
  for (const row of [{ ...workday, prep: null }, { ...board, prep: null, greenhouse:{available:true} }]) {
    const {run, show} = await fixture(applicant)
    const listing = { mode:'auto', autoSearches:true, boards:[row] }
    await run('load', {}, async () => listing)
    assert.match(show(), /Set daily schedule/)
    assert.doesNotMatch(show(), /Schedule drafts|Set up|Check every 12 hours/)
    const form = await run('scan', setupPrep)
    assert.match(form, /Auto-apply sends eligible matches/)
    assert.doesNotMatch(form, /approve|enable Auto-apply/)
    await run('prepare', {key:row.id, ...draftTimes}, async body => {
      assert.deepEqual(body, {op:'prepare', id:row.id, ...draftTimes})
      return {...listing, boards:[{ ...row, prep: prepared.prep, deliveryState:'active' }]}
    })
    assert.match(show(), /Pause Auto-apply/)
  }
  const {run, show} = await fixture(applicant)
  await run('load', {}, async () => ({mode:'auto', autoSearches:true, boards:[prepBoard]}))
  assert.match(show(), /Check every 12 hours/)
  assert.doesNotMatch(show(), /Schedule drafts/)
  const form = await run('scan', {key:prepBoard.id, watch:'daily', query:'Writer'})
  assert.match(form, /Auto-apply later \(optional\)/)
  assert.match(form, /Apply after each scan by default/)
  assert.doesNotMatch(form, /name="slot" checked/)
  await run('schedule', {...daily, apply:'', key:prepBoard.id, query:'Writer'}, async body => {
    assert.equal(body.schedule.apply, '')
    return {mode:'auto', autoSearches:true, boards:[{ ...employer, deliveryState:'active',
      watch:{...employer.watch, schedule:body.schedule, query:body.query} }]}
  })
  assert.match(show(), /Auto-apply runs after each scan/)
  assert.doesNotMatch(show(), /Scanning only|board-preapprove|board-arm/)
})

test('A legacy preference retains explicit scope until the owner switches on all searches', async () => {
  const {run, show} = await fixture()
  await run('load', {}, async () => ({...auto, autoSearches:false, rule}))
  assert.match(show(), /Enable Auto-apply for my searches/)
  assert.match(show(), /Editor · Remote/)
  assert.match(show(), /Turn off Recruitee Auto-apply/)
  assert.doesNotMatch(show(), /Auto-apply is on ·|board-pause-auto/)
  await run('mode', {key:'auto'}, async body => {
    assert.deepEqual(body, {op:'mode',mode:'auto',autoSearches:true})
    return {...auto, autoSearches:true, rule, boards:[{...employer, deliveryState:'limited',
      deliveryDetail:'Keeping the existing search settings.'}]}
  })
  assert.doesNotMatch(show(), /Enable Auto-apply for my searches|board-preapprove|board-disarm/)
  assert.match(show(), /Editor · Remote · Fixed PDF/)
  assert.match(show(), /1 active search/)
})

test('Home uses the global setting and recognizes a profile with career history alone', () => {
  const {home} = dashboard({h, button: (action,label) => h(label)})
  const html = home({p:{...owner, log:[]}, s:{applications:{}, documents:{}, fields:{
    name:'Applicant', email:'sample@example.org', 'careerItem:1':'{"type":"work","title":"Editor"}'}},
    receipts:new Map(), feed:{mode:'auto', autoSearches:true, boards:[], linkImport:true, linkApply:true}})
  assert.match(html, /Auto-apply on/)
  assert.match(html, /Save only skips this job/)
  assert.doesNotMatch(html, /approve matching links|Approve a Greenhouse|Finish profile/)
})
