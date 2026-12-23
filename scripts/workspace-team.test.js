import assert from 'node:assert/strict'
import test from 'node:test'
import { canCheckPosting, needsYou, paused, teamView } from '../workspace/team.js'

// No host, account or Telegram required.
const escape = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')
const view = teamView({
  h: escape,
  button: (action, text) => '[button:' + action + ']' + escape(text),
  textarea: (name) => name,
  field: (name) => name,
  format: () => 'tomorrow',
  submit: (text) => text,
})
const owner = { id: 'owner', name: 'Sample Applicant', role: 'owner' }
const manager = { id: 'manager', name: 'First Manager', role: 'manager' }
const second = { id: 'other', name: 'Second Manager', role: 'manager' }
const question = {
  id: 'q1', job: 'j1', assignee: owner.id, prompt: 'Which workplace?', kind: 'history',
  answer: null, canRedirect: true,
}
const state = () => ({
  members: [owner, manager, second],
  jobs: { j1: { manager: manager.id, status: 'waiting' } },
  questions: [{ ...question }],
  saved: [],
})
const snapshot = { applications: { j1: { title: 'Editor', company: 'ACME' }, j2: { title: 'Writer' } }, submissions: {} }
const modal = (team, uid, action, key) => view.show(action, key, { team, uid, snapshot, modal: (_title, html) => html })

test('Questions count follows the assignee. A paused job leaves other applications alone.', () => {
  const team = state()
  assert.equal(needsYou(team, owner.id), 1)
  assert.equal(needsYou(team, manager.id), 0)
  assert.equal(paused(team, 'j1'), true)
  assert.equal(paused(team, 'j2'), false)
  assert.match(view.inbox(team, owner.id, snapshot), /Ask First Manager/)
  assert.match(view.inbox(team, manager.id, snapshot), /Waiting for Sample Applicant/)
  assert.doesNotMatch(view.inbox(team, manager.id, snapshot), /team-reply|team-redirect/)
  team.questions[0].assignee = manager.id
  assert.equal(needsYou(team, manager.id), 1)
  assert.match(view.inbox(team, manager.id, snapshot), /Ask Sample Applicant/)
  assert.throws(() => modal(team, owner.id, 'team-reply', 'q1'), /changed/)
  team.jobs.j1.status = 'skipped'
  assert.equal(needsYou(team, manager.id), 0)
  assert.doesNotMatch(view.inbox(team, manager.id, snapshot), /team-reply|team-redirect/)
  assert.match(modal(team, owner.id, 'team-events', 'j1'), /Resume application/)
  assert.doesNotMatch(modal(team, owner.id, 'team-events', 'j1'), /Skip application|Ready for review/)
})

test('Only the owner may opt into reuse of personal answers. Answers and names render as text.', () => {
  const team = state()
  assert.match(modal(team, owner.id, 'team-reply', 'q1'), /name="remember"/)
  team.questions[0].kind = 'review'
  assert.doesNotMatch(modal(team, owner.id, 'team-reply', 'q1'), /name="remember"/)
  team.questions[0].kind = 'personal'
  team.questions[0].assignee = manager.id
  assert.doesNotMatch(modal(team, manager.id, 'team-reply', 'q1'), /name="remember"/)
  team.questions[0].answer = '<img src=x>'
  team.jobs.j1.status = 'review'
  team.saved.push({ id: 's1', kind: 'personal', prompt: 'Question', answer: 'Private reusable value' })
  assert.equal(needsYou(team, manager.id), 0)
  assert.equal(paused(team, 'j1'), false)
  const html = view.inbox(team, owner.id, snapshot)
  assert.match(html, /&lt;img/)
  assert.doesNotMatch(html, /<img/)
  assert.match(html, /Private reusable value/)
  assert.doesNotMatch(view.inbox(team, manager.id, snapshot), /Private reusable value/)
})

test('Assignment and controls use the job manager and owner. New jobs never pick an arbitrary manager.', () => {
  const team = state()
  assert.match(view.jobLine(team, 'j1', owner.id, false), /Assign manager/)
  assert.doesNotMatch(view.jobLine(team, 'j1', second.id, false), /Assign manager|Update team|Ask a question/)
  assert.match(modal(team, owner.id, 'team-compose', 'j2'), /name="expectedManager" value="owner"/)
  assert.match(modal({ ...team, members: [owner, manager] }, owner.id, 'team-compose', 'j2'), /name="expectedManager" value="manager"/)
  team.jobs.j1.interviewAt = 1770000000
  assert.match(view.jobLine(team, 'j1', owner.id, false), /Interview update · tomorrow/)
  assert.match(modal(team, second.id, 'team-compose', 'j2'), /name="expectedManager" value="other"/)
  assert.match(modal(team, owner.id, 'team-events', 'j1'), /Interview invitation/)
  assert.doesNotMatch(modal(team, owner.id, 'team-events', 'j1'), /Ready for review/)
  team.jobs.j1.manager = second.id
  assert.match(modal(team, owner.id, 'team-compose', 'j1'), /name="expectedManager" value="other"/)
  assert.match(view.jobLine(team, 'j1', second.id, false), /Ask a question/)
})

test('Telegram invitations and alert controls are profile-specific and separate from sign-in', () => {
  const p = { mode: 'hosted', name: 'Applicant', role: 'owner', telegram: { enabled: true, alerts: true,
    pending: [{ id: 'request', role: 'owner', proof: 'ABCD', name: '<img src=x>' }] } }
  const auth = { telegramEnabled: true, deliveryEnabled: true, account: { telegram: true, telegramOnly: true } }
  const html = view.telegram(p, auth, true)
  assert.match(html, /ABCD/)
  assert.match(html, /Approve link/)
  assert.match(html, /Mute bot alerts/)
  assert.doesNotMatch(html, /<img|Disconnect this profile|Link my Telegram/)
  const limited = view.telegram({ ...p, role: 'manager' }, auth, true)
  assert.doesNotMatch(limited, /ABCD|Approve link|Invite a manager/)
  assert.equal(view.telegram({ ...p, mode: 'local' }, auth, false), '')
  assert.equal(view.telegram(p, { ...auth, telegramEnabled: false }, false), '')
  assert.match(view.telegram(p, { ...auth, account: { telegram: false } }, false), /Link my Telegram/)
  assert.match(view.telegramLogin(), /Link code/)
})

test('Check posting respects supported boards, active assignment and status', () => {
  const team = state()
  const posting = 'https://job-boards.greenhouse.io/example/jobs/123'
  for (const link of [posting, 'https://boards.eu.greenhouse.io/embed/job_app?for=example&token=123', 'https://www.storyblok.com/job/?gh_jid=124']) {
    assert.equal(canCheckPosting(link), true)
  }
  for (const link of ['', null, 'https://user@boards.greenhouse.io/example/jobs/12', 'http://boards.greenhouse.io/example/jobs/123',
      'https://storyblok.com/job?gh_jid=12&gh_jid=13', 'https://boards.greenhouse.io/foo/../example/jobs/123',
      'https://boards.greenhouse.io/embed/job_app?token=12', 'https://greenhouse.io.example.org/example/jobs/123']) {
    assert.equal(canCheckPosting(link), false)
  }
  assert.match(view.jobLine(team, 'j1', manager.id, false, posting), /Check posting for questions/)
  assert.doesNotMatch(view.jobLine(team, 'j1', owner.id, true, posting), /Check posting for questions/)
  assert.doesNotMatch(view.jobLine(team, 'j1', second.id, false, posting), /Check posting for questions/)
  assert.doesNotMatch(view.jobLine(team, 'j1', owner.id, false), /Check posting for questions/)
  team.jobs.j1.status = 'skipped'
  assert.doesNotMatch(view.jobLine(team, 'j1', owner.id, false, posting), /Check posting for questions/)
})

test('Only a linked Telegram user can connect their own bot AI', () => {
  const auth = { telegramEnabled: true, deliveryEnabled: true, account: { telegram: true, telegramOnly: true } }
  const p = { ...owner, mode: 'hosted', telegram: { enabled: true, aiConnected: false } }
  const html = view.telegram(p, auth, true)
  assert.match(html, /tg-ai-connect/)
  assert.match(html, /Personal API key/)
  assert.match(html, /three recent exchanges/)
  for (const other of [{ ...p, role: 'viewer' }, { ...p, telegram: { enabled: false }}])
    assert.doesNotMatch(view.telegram(other,auth,true), /tg-ai-connect/)
  assert.doesNotMatch(view.telegram(p, auth, false), /tg-ai-connect/)
  p.telegram.aiConnected = true
  assert.match(view.telegram(p, auth, true), /tg-ai-remove/)
  assert.doesNotMatch(view.telegram(p, auth, true), /Personal API key/)
})
