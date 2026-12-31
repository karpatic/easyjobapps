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

test('12-hour checks use the current filter, require an owner and stop at ten supported boards', async () => {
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
  assert.doesNotMatch(show(), /Check every 12 hours/)
  await assert.rejects(run('scan', start), /another board/)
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
const choice = { key: employer.id, scope: 'exact', title: job.title, location: job.location, doc: pdf.id }
const now = Math.floor(Date.now() / 1000)
const plan = { id: employer.id, tailor: true, continuous: true, matchSchedule: false, query: '', title: job.title, location: job.location, host: 'example.recruitee.com',
  name: owner.name, email: 'person@example.org', phone: '555-0100', file: pdf.name,
  digest: 'sample-digest', proof: 'sample-proof', expires: now + 300, until: 253402300799 }
const rule = { id: employer.id, title: job.title, location: job.location, file: pdf.name, expires: plan.until, state: 'armed', continuous: true, matchSchedule: false, query: '' }
const auto = { mode: 'auto', boards: [employer, { ...employer, id: 'other' }] }
const daily = { zone: 'America/New_York', scan: '08:30', apply: '09:00' }
const scheduled = { ...employer, watch: { ...employer.watch, schedule: daily, nextScan: now, nextApply: now + 1800 } }

const prepBoard = { ...employer, watch: null, prep: null }
const setupPrep = { key: board.id, query: ' Technical writer ', prep: 'setup' }
const draftTimes = { query: 'Technical writer', location: 'Remote, Boston', scan: '09:00', draft: '09:05', zone: 'UTC' }
const prepared = { ...prepBoard, prep: { ...draftTimes, checked: null, failed: false, jobs: [],
  nextScan: now, nextDraft: now + 300, created: 0, canEdit: true, canStop: true } }

test('Owners and managers can schedule one daily draft without granting Auto-apply, then edit or stop it', async () => {
  for (const profile of [owner, manager]) {
    const { run, show, calls, added } = await fixture(profile)
    const key = board.id
    const save = { key, ...draftTimes, query: setupPrep.query, location: ' Remote, Boston ', slot: 'on', apply: '10:00', approve: 'on' }
    await run('load', {}, async () => ({ mode: 'auto', boards: [prepBoard, { ...prepBoard, id: 'manual', canScan: false }] }))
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
    assert.match(form, /Save draft at 09:15/)
    assert.ok(form.includes('option value="' + Intl.DateTimeFormat().resolvedOptions().timeZone + '"'))
    assert.match(form, /up to one new matching job/)
    assert.match(form, /never submits/)
    assert.doesNotMatch(form, /Auto-apply|name="slot"|name="approve"/)
    for (const invalid of [{ query: '  ' }, { query: 'q'.repeat(101) }, { location: 'r'.repeat(161) },
      { location: 'Remote, ,Boston' }, { zone: 'Unknown/Zone' }, { scan: '23:60' }, { draft: '25:00' },
      { draft: '09:04' }, { scan: '23:56', draft: '00:05' }])
      await assert.rejects(run('prepare', { ...save, ...invalid }))
    assert.deepEqual(calls, [{ op: 'list' }])
    await run('prepare', save, async (body) => {
      assert.deepEqual(body, { op: 'prepare', id: key, ...draftTimes })
      return { mode: 'auto', boards: [prepared] }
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
    assert.match(edit, /Save draft at 09:05/)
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

test('Legacy hosts, existing watches, mixed schedule capacity and refreshed boards block new draft schedules', async () => {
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
  assert.match(show(), /All 10 schedule slots are in use/)
  assert.doesNotMatch(show(), />Schedule drafts<|Set daily schedule|Check every 12 hours/)
  await assert.rejects(run('scan', setupPrep), /another board/)
  await assert.rejects(run('scan', { key: board.id, watch: 'daily' }), /another board/)
  assert.match(await run('edit-prep', { key: '0' }), /Save draft schedule/)
  await run('prepare', { key: '0', ...draftTimes }, async (body) => {
    assert.equal(body.id, '0')
    return { boards: mixed }
  })
})

test('Owners and managers can schedule the tenth board, with one shared limit for all schedule types', async () => {
  const nine = Array.from({ length: 9 }, (_, i) => ({
    ...[scheduled, prepared, employer][i % 3], id: String(i),
  }))
  for (const person of [owner, manager]) {
    const { run, show } = await fixture(person)
    const next = { ...prepBoard, id: 'eleven' }
    await run('load', {}, async () => ({ boards: [...nine, prepBoard, next] }))
    assert.match(show(), /9 of 10 boards scheduled/)
    assert.match(await run('help'), /schedule up to 10 boards/)
    assert.match(show(), />Schedule drafts</)
    await run('scan', setupPrep)
    await run('prepare', { key: prepBoard.id, ...draftTimes }, async (body) => {
      assert.deepEqual(body, { op: 'prepare', id: prepBoard.id, ...draftTimes })
      return { boards: [...nine, prepared, next] }
    })
    assert.match(show(), /10 of 10 boards scheduled/)
    assert.doesNotMatch(show(), />Schedule drafts<|Set daily schedule|Check every 12 hours/)
    await assert.rejects(run('scan', { ...setupPrep, key: next.id }), /another board/)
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
  assert.match(form, /Set an Auto-apply time/)
  assert.match(form, /at least 5 minutes after the last scan/)
  for (const scan of ['24:00', '09:60', '18', '']) await assert.rejects(run('schedule', { ...times, scan }), /scan time/)
  for (const apply of ['09:60', '', '08:34', '07:00', '00:01']) await assert.rejects(run('schedule', { ...times, apply }), /5 minutes/)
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
  assert.match(edit, /name="slot" checked/)
  assert.match(edit, /Auto-apply at 09:00/)
  await run('schedule', { ...times, slot: undefined }, async (body) => {
    assert.deepEqual(body.schedule, { ...daily, apply: '' })
    return { mode: 'auto', boards: [{ ...scheduled, watch: { ...scheduled.watch, schedule: body.schedule } }] }
  })
  assert.match(show(), /Scanning only/)
  assert.doesNotMatch(show(), /Set up Recruitee Auto-apply/)
  await assert.rejects(run('preapprove', { key }), /daily Auto-apply time/)
  await run('unwatch', { key }, async (body) => {
    assert.deepEqual(body, { op: 'unwatch', id: key, expectedVersion: null })
    return { boards: [board] }
  })
  assert.doesNotMatch(show(), /Stop daily scans/)
})

test('Scheduled searches respect board eligibility, the ten-board limit and private roles', async () => {
  const { run, show, ui } = await fixture()
  const key = board.id
  const setup = { key, watch: 'daily' }
  const form = await run('scan', setup)
  assert.doesNotMatch(form, /Set an Auto-apply time/)
  await assert.rejects(run('schedule', { ...daily, key, slot: 'on' }), /only supports scheduled scans/)
  const full = Array.from({ length: 10 }, (_, i) => ({ ...scheduled, id: String(i) }))
  await run('load', {}, async () => ({ boards: [...full, board] }))
  assert.doesNotMatch(show(), /Set daily schedule/)
  await assert.rejects(run('scan', setup), /another board/)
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

test('An approval names the selected daily schedule and fails closed if it changed', async () => {
  const { run } = await fixture()
  await run('load', {}, async () => ({ boards: [scheduled], mode: 'auto' }))
  await run('preapprove', choice, undefined, [pdf])
  for (const schedule of [null, { ...daily, zone: 'UTC' }, { ...daily, scan: '07:10' }, { ...daily, apply: '18:00' }])
    await assert.rejects(run('plan', choice, async () => ({ ...plan, schedule }), [pdf]), /changed/)
  const review = await run('plan', choice, async () => ({ ...plan, schedule: daily }), [pdf])
  assert.match(review, /Daily · America\/New York/)
  assert.match(review, /within 10 minutes/)
  assert.match(review, /Finish manually/)
  await run('arm', { ...choice, approve: 'on' }, async (body) => {
    assert.equal(body.op, 'arm')
    assert.equal(body.proof, plan.proof)
    return { mode: 'auto', boards: [scheduled], rule }
  })
  assert.match(await run('edit', choice), /name="cancelApproval" required/)
  await assert.rejects(run('schedule', { ...daily, key: employer.id, slot: 'on' }), /Confirm cancellation/)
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

test('Ongoing Auto-apply binds the exact title and location and PDF to a separate, explicit confirmation', async () => {
  const { run, show, added } = await fixture()
  await run('load', {}, async () => auto)
  assert.match(show(), /Set up Recruitee Auto-apply/)
  assert.match(await run('preapprove', choice), /Add a resume first/)
  const setup = await run('preapprove', choice, undefined, [pdf])
  assert.match(setup, /Exact job title/)
  assert.match(setup, /Exact location/)
  assert.match(setup, /Sample &lt;Resume>/)
  for (const invalid of [{ title: '*' }, { location: '?' }, { title: ' ' }, { doc: 'missing' }])
    await assert.rejects(run('plan', { ...choice, ...invalid }, undefined, [pdf]))
  const review = await run('plan', choice, async (body) => {
    assert.deepEqual(body, { op: 'plan', id: board.id, direct: false, workspaceLinks: false, tailor: true, continuous: true, matchSchedule: false, title: job.title, location: job.location, doc: pdf.id })
    return plan
  }, [pdf])
  assert.match(review, /type="checkbox" name="approve" required/)
  assert.match(review, /Existing postings count/)
  assert.match(review, /555-0100 if required/)
  assert.doesNotMatch(review, /sample-proof|sample-digest|<Applicant>/)
  await assert.rejects(run('arm', choice), /confirm/)
  await assert.rejects(run('arm', { key: 'other', approve: 'on' }), /confirm/)
  await run('arm', { ...choice, approve: 'on', doc: 'tampered', title: '*', proof: 'tampered' }, async (body) => {
    assert.deepEqual(body, { op: 'arm', id: employer.id, direct: false, workspaceLinks: false, tailor: true, continuous: true, matchSchedule: false, title: job.title, location: job.location, doc: pdf.id,
      expires: plan.expires, until: plan.until, proof: plan.proof, approve: true })
    return { ...auto, rule }
  })
  assert.match(show(), /Recruitee Auto-apply · On/)
  assert.match(show(), /Turn off Recruitee Auto-apply/)
  assert.doesNotMatch(show(), /Set up Recruitee Auto-apply/)
  await assert.rejects(run('preapprove', choice), /12-hour/)
  await run('disarm', choice, async (body) => {
    assert.deepEqual(body, { op: 'disarm', id: employer.id })
    return { ...auto, rule: { ...rule, state: 'stopped' } }
  })
  assert.match(show(), /Recruitee Auto-apply · Off/)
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
    await assert.rejects(run('preapprove', choice), /12-hour/)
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

const applicant = { ...owner, canSubmit: true, telegram: { enabled: true } }
const workday = { ...board, url: 'https://example.wd123.myworkdayjobs.com/en-US/Careers',
  workday: { available: true, enabled: false, status: 'idle' },
  prep: { ...prepared.prep, canEdit: false, version: 'manager-schedule-1', jobs: [
    { ...job, url: 'https://example.wd123.myworkdayjobs.com/Careers/job/Remote/Writer_R1', title: '<Editor>' },
    { ...job, url: 'https://example.wd123.myworkdayjobs.com/en-US/Other/job/Remote/Writer_R2', title: 'Another job' },
  ] } }
const workdayFields = { key: board.id, scope: 'exact', firstName: ' Sample ', lastName: ' Person ', title: ' Technical writer ',
  location: ' Remote ', document: pdf.id, approve: 'on' }
const workdayList = (row = workday, mode = 'auto') => async () => ({ mode, boards: [row] })

test('Only an authorized Telegram owner with a current Workday login, schedule and mode can opt in', async () => {
  for (const [user, row, mode] of [
    [{ ...applicant, role: 'manager' }], [{ ...applicant, role: 'viewer' }], [{ ...applicant, telegram: undefined }],
    [{ ...applicant, canSubmit: false }], [{ ...applicant, pending: ['unsynced'] }], [applicant, workday, 'draft'],
    [applicant, { ...workday, url: 'https://example.wd123.myworkdayjobs.com.other.org/Careers' }],
    [applicant, { ...workday, workday: undefined }], [applicant, { ...workday, connected: false }],
    [applicant, { ...workday, prep: null }], [applicant, { ...workday, prep: prepared.prep }],
    [applicant, { ...workday, watch: employer.watch }],
    ...['unknown', 'running', 'unavailable'].map((status) =>
      [applicant, { ...workday, workday: { ...workday.workday, status, available: status !== 'unavailable' } }]),
  ]) {
    const { run, show, calls } = await fixture(user)
    await run('load', {}, workdayList(row, mode))
    assert.doesNotMatch(show(), /board-workday-|manager-schedule-1/)
    for (const action of ['workday-setup', 'workday-enable', 'workday-disable'])
      await assert.rejects(run(action, workdayFields, undefined, [pdf], plan.email))
    assert.deepEqual(calls, [{ op: 'list' }])
  }
})

test('Workday approval binds the exact board, manager schedule, owner names, location, email and saved PDF', async () => {
  const { run, show, calls } = await fixture(applicant)
  const setup = (docs = [pdf], email = plan.email) => run('workday-setup', { key: board.id }, undefined, docs, email)
  const enable = (edits = {}, docs = [pdf], email = plan.email) =>
    run('workday-enable', { ...workdayFields, ...edits }, undefined, docs, email)
  await run('load', {}, workdayList())
  assert.match(show(), /Set up Workday Auto-apply/)
  await assert.rejects(enable(), /Reopen/)
  await assert.rejects(setup([pdf], ''), /email/)
  assert.match(await setup([{ ...pdf, id: 'draft-1' }]), /Add a résumé first/)
  const form = await setup()
  for (const detail of ['Manager’s daily search', 'Technical writer', 'example.wd123.myworkdayjobs.com/Careers',
    'Copy from a board match', '&lt;Editor>', plan.email, 'First name', 'Last name', 'Sample &lt;Resume>.pdf',
    'one application per day', 'until I turn this off', 'submit matching applications automatically', 'save each field', 'personal attestations',
    'name="approve" required', 'Enable Workday Auto-apply']) assert.ok(form.includes(detail), detail)
  assert.doesNotMatch(form, /Another job|<Editor>|<Resume>|password|manager-schedule-1| checked/)
  for (const bad of [{ firstName: '' }, { firstName: 'x'.repeat(81) }, { lastName: 'a\nb' }, { title: 'Test*' },
    { title: 'a'.repeat(201) }, { location: '' }, { location: 'a'.repeat(201) }, { document: 'draft-1' },
    { key: 'other' }, { approve: true }, { approve: undefined }]) await assert.rejects(enable(bad))
  await assert.rejects(enable({}, [{ ...pdf, name: 'Changed.pdf' }]), /PDF/)
  await assert.rejects(enable({}, [pdf], 'updated@example.org'), /Reopen/)
  await run('load', {}, workdayList())
  await assert.rejects(enable(), /Reopen/)
  assert.deepEqual(calls, [{ op: 'list' }])
  await setup()
  await run('workday-enable', { ...workdayFields, schedule: 'untrusted', password: 'ignored' }, async (body) => {
    assert.deepEqual(body, { op: 'workday-enable', id: board.id, tailor: true, continuous: true, matchSchedule: false, firstName: 'Sample', lastName: 'Person',
      title: 'Technical writer', location: 'Remote', document: pdf.id, approve: true, schedule: workday.prep.version })
    return workdayList({ ...workday, workday: { available: true, enabled: true, title: body.title,
      location: body.location, status: 'ready', expires: now + 86400 } })()
  }, [pdf], plan.email)
  assert.match(show(), /Waiting for an eligible match/)
  assert.match(show(), /Expires /)
  assert.doesNotMatch(show(), /No automatic submission|board-workday-setup/)
  await assert.rejects(enable(), /Turn off/)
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
  await run('workday-disable', workdayFields, async (body) => {
    assert.deepEqual(body, { op: 'workday-disable', id: board.id })
    return workdayList()()
  })
  assert.match(show(), /Workday Auto-apply · Off/)
  assert.doesNotMatch(show(), /Turn off Workday Auto-apply/)
})

test('Choosing a Workday match fills the exact fields and editing them clears approval', async () => {
  const listeners = {}
  const previous = globalThis.document
  globalThis.document = { querySelector: () => ({ querySelector: () => null, addEventListener: (name, handler) => { listeners[name] = handler } }) }
  try {
    const { run } = await fixture(applicant)
    await run('load', {}, workdayList())
    await run('workday-setup', workdayFields, undefined, [pdf], plan.email)
    const fields = { approve: { checked: true }, title: { disabled: true }, location: { disabled: true } }
    const section = { hidden: true, querySelectorAll: () => [fields.title, fields.location] }
    const target = { name: 'reference', value: '0', matches: (selector) => selector.includes('workday-enable'),
      form: { querySelector: () => section, elements: { namedItem: (key) => fields[key] } } }
    listeners.change({ target: { ...target, name: 'scope', value: 'exact' } })
    assert.equal(section.hidden, false)
    assert.equal(fields.title.disabled, false)
    assert.equal(fields.approve.checked, false)
    fields.approve.checked = true
    listeners.change({ target })
    assert.equal(fields.title.value, '<Editor>')
    assert.equal(fields.location.value, job.location)
    assert.equal(fields.approve.checked, false)
    fields.approve.checked = true
    fields.title.value = 'Different title'
    listeners.change({ target: { ...target, name: 'title' } })
    assert.equal(fields.title.value, 'Different title')
    assert.equal(fields.approve.checked, false)
    fields.approve.checked = true
    listeners.change({ target: { ...target, name: 'scope', value: 'schedule' } })
    assert.equal(section.hidden, true)
    assert.equal(fields.location.disabled, true)
    assert.equal(fields.approve.checked, false)
    listeners.close()
    await assert.rejects(run('workday-enable', workdayFields, undefined, [pdf], plan.email), /Reopen/)
  } finally {
    if (previous === undefined) delete globalThis.document
    else globalThis.document = previous
  }
})

test('Recruitee search approval is explicit, linked to the saved keywords and never inferred from the mode', async () => {
  const { run, show, calls } = await fixture()
  const row = { ...employer, watch: { ...employer.watch, query: 'Writer <Remote>' } }
  const search = { key: row.id, scope: 'schedule', doc: pdf.id }
  const scope = { direct: false, workspaceLinks: false, tailor: true, continuous: true, matchSchedule: true, title: '', location: '' }
  const proposal = { ...plan, ...scope, query: row.watch.query }
  await run('load', {}, async () => ({ mode: 'auto', boards: [row] }))
  assert.match(show(), /Enable Auto-apply for my searches/)
  assert.match(show(), /Set up Recruitee Auto-apply/)
  const form = await run('preapprove', search, undefined, [pdf])
  assert.match(form, /name="scope" required>\s*<option value="schedule">/)
  assert.match(form, /option value="exact"/)
  assert.match(form, /data-exact hidden/)
  assert.match(form, /Career history/)
  assert.doesNotMatch(form, /name="fixedPdf" checked/)
  assert.deepEqual(calls, [{ op: 'list' }])
  for (const changed of [{ query: 'Writer' }, { continuous: false }, { matchSchedule: false },
    { title: job.title }, { until: now + 604800 }, { file: 'Another PDF' }])
    await assert.rejects(run('plan', search, async () => ({ ...proposal, ...changed }), [pdf]), /changed/)
  const confirmation = await run('plan', search, async (body) => {
    assert.deepEqual(body, { op: 'plan', id: row.id, ...scope, doc: pdf.id })
    return proposal
  }, [pdf])
  assert.match(confirmation, /Writer &lt;Remote>/)
  assert.match(confirmation, /Multiple eligible applications/)
  assert.match(confirmation, /until I turn this off/)
  assert.doesNotMatch(confirmation, /seven days|9999|253402300799| checked/)
  await assert.rejects(run('arm', search), /confirm/)
  await run('arm', { ...choice, approve: 'on', matchSchedule: false }, async (body) => {
    assert.deepEqual(body, { op: 'arm', id: row.id, ...scope, doc: pdf.id, approve: true,
      proof: proposal.proof, expires: proposal.expires, until: proposal.until })
    return { mode: 'auto', boards: [row], rule: { ...rule, ...scope, query: row.watch.query, lastResult: 'question' } }
  })
  assert.match(show(), /Turn off Recruitee Auto-apply/)
  assert.match(show(), /Search · Writer &lt;Remote>/)
  assert.match(show(), /missing information in Questions/)
  assert.doesNotMatch(show(), /9999|253402300799|seven days|one exact match|board-preapprove/)
})

test('Empty Recruitee filters require an exact match and legacy one-shot approvals retain their end date', async () => {
  const { run, show, calls } = await fixture()
  await run('load', {}, async () => auto)
  const form = await run('preapprove', choice, undefined, [pdf])
  assert.match(form, /name="scope" value="exact"/)
  assert.doesNotMatch(form, /option value="schedule"/)
  for (const scope of ['schedule', '', undefined])
    await assert.rejects(run('plan', { ...choice, scope }, undefined, [pdf]), /exact title/)
  assert.deepEqual(calls, [{ op: 'list' }])
  await run('load', {}, async () => ({ ...auto, rule: { ...rule, continuous: undefined, expires: now + 86400 } }))
  assert.match(show(), /Waiting for one exact match/)
  assert.match(show(), /One application approved until /)
  assert.match(show(), /Cancel preapproval/)
  const disabled = await fixture({ ...owner, canSubmit: false })
  await disabled.run('load', {}, async () => auto)
  assert.doesNotMatch(disabled.show(), /board-preapprove/)
  await assert.rejects(disabled.run('preapprove', choice, undefined, [pdf]))
})

test('Workday approval follows the selected saved search and schedule without a weekly expiry', async () => {
  const { run, show } = await fixture(applicant)
  await run('load', {}, workdayList({ ...workday, prep: null }))
  assert.match(show(), /name="prep" value="setup">Set daily schedule/)
  assert.doesNotMatch(show(), />Schedule drafts</)
  await run('load', {}, workdayList())
  const form = await run('workday-setup', workdayFields, undefined, [pdf], plan.email)
  assert.match(form, /name="scope" required>\s*<option value="schedule">/)
  assert.match(form, /data-exact hidden/)
  assert.match(form, /Career history/)
  assert.doesNotMatch(form, /name="fixedPdf" checked/)
  assert.doesNotMatch(form, /7 days|seven days| checked/)
  const search = { key: board.id, firstName: 'Sample', lastName: 'Person', scope: 'schedule', document: pdf.id }
  await assert.rejects(run('workday-enable', search, undefined, [pdf], plan.email), /check the box/)
  await run('workday-enable', { ...search, approve: 'on' }, async (body) => {
    assert.deepEqual(body, { op: 'workday-enable', id: board.id, tailor: true, continuous: true, matchSchedule: true,
      firstName: 'Sample', lastName: 'Person', document: pdf.id, schedule: workday.prep.version, approve: true })
    return workdayList({ ...workday, workday: { enabled: true, available: true, status: 'ready',
      title: '', location: '', expires: null, matchSchedule: true, continuous: true } })()
  }, [pdf], plan.email)
  assert.match(show(), /Waiting for an eligible search match/)
  assert.match(show(), /Turn off Workday Auto-apply/)
  assert.doesNotMatch(show(), /expires|7 days|seven days|one exact match|253402300799/i)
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
    assert.match(form, /When you save, Auto-apply can send/)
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
  assert.match(form, /Set an Auto-apply time \(optional\)/)
  assert.match(form, /apply automatically after a scan/)
  assert.doesNotMatch(form, /name="slot" checked/)
  await run('schedule', {...daily, key:prepBoard.id, query:'Writer'}, async body => {
    assert.equal(body.schedule.apply, '')
    return {mode:'auto', autoSearches:true, boards:[{ ...employer, deliveryState:'active',
      watch:{...employer.watch, schedule:body.schedule, query:body.query} }]}
  })
  assert.match(show(), /Auto-apply runs after the scan/)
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
