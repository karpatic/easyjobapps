// Synthetic Telegram exercise for the optional companion host. Run from the project root
// with FJA_HOST_DIR, FJA_PLAYWRIGHT and FJA_CHROME set as for workspace-smoke.mjs.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'

const { FJA_HOST_DIR: host, FJA_PLAYWRIGHT: pw, FJA_CHROME: chrome } = process.env
assert(host && pw && chrome, 'Set FJA_HOST_DIR, FJA_PLAYWRIGHT and FJA_CHROME.')
const { chromium } = await import(pw)
const root = await mkdtemp(path.join(tmpdir(), 'fja-team-'))
const fixture = path.join(root, 'fixture.py')
// The verifier exists only in a temporary, loopback-only test process. No bot,
// token, network delivery worker, real identity or production state is used.
await writeFile(
  fixture,
  `
from pathlib import Path
import sys
sys.path.insert(0, sys.argv[1])
from serve import Workspace
from accounts import Accounts

class SampleOnly:
    def __init__(self):
        self.codes = {"owner-test": 101, "manager-test": 202, "reopen-test": 101,
                      "new-test": 303, "linked-test": 303, "later-test": 202,
                      "return-test": 202, "expired-test": 404, "visitor-test": 505}

    def verify_user(self, launch, *, linked=None, **kwargs):
        if launch not in self.codes:
            raise ValueError
        if linked is not None and not linked(self.codes[launch]):
            return None
        return {"id": self.verify(launch, **kwargs), "first_name": "Taylor"}

    def preapproved(self, uid):
        return uid in (101, 303, 404)

    def verify(self, launch, **kwargs):
        if launch not in self.codes:
            raise ValueError
        uid = self.codes.pop(launch)
        if not self.preapproved(uid) and not kwargs["admitted"](uid):
            raise ValueError
        return uid

app = Accounts(Path(__file__).parent / "state", telegram=SampleOnly(), delivery=True, invited=True, registration=False)
with Workspace(0, app, assets=Path(sys.argv[2])) as server:
    print(server.server_port, flush=True)
    server.serve_forever()
`,
)
const server = spawn('python3', ['-IB', fixture, path.resolve(host), path.resolve('workspace')], {
  env: { PATH: '/usr/bin:/bin', HOME: root },
  stdio: ['ignore', 'pipe', 'inherit'],
})
const errors = []
const modal = (p) => p.locator('dialog')
const button = (p, name) => p.getByRole('button', { name, exact: true }).first().click()
const fill = (p, name, text) => modal(p).getByLabel(name, { exact: true }).fill(text)
const see = (p, text) => p.getByText(text, { exact: true }).first().waitFor()
const tab = (p, name) => button(p.locator('nav.tabs'), name)
const sync = async (p) => {
  const control = p.getByRole('button', { name: 'Sync now', exact: true }).first()
  const before = await control.elementHandle()
  await control.click()
  await p.waitForFunction((button) => !button.isConnected, before)
  await before.dispose()
}
async function profile(p, label) {
  await button(p, '+ New')
  await fill(p, 'Applicant name', label)
  await button(modal(p), 'Create profile')
  await see(p.locator('main'), label)
  await sync(p)
}
async function optIn(p) {
  await tab(p, 'Sharing')
  await button(p, 'Turn on bot alerts')
  await see(p, 'Bot alerts are on.')
}
const job = (p, title) => p.locator('article').filter({ hasText: title })
async function addJob(p, title) {
  await button(p, 'Add application')
  await fill(p, 'Position', title)
  await fill(p, 'Company', 'Sample Studio')
  await button(modal(p), 'Save application')
  await job(p, title).waitFor()
  await sync(p)
}
async function ask(p, title, kind, prompt) {
  await button(job(p, title), 'Ask a question')
  await modal(p).locator('[name=kind]').selectOption(kind)
  await fill(p, 'Question', prompt)
  await button(modal(p), 'Ask question')
  await modal(p).waitFor({ state: 'hidden' })
}
let browser
try {
  const lines = createInterface({ input: server.stdout })
  const [port] = await Promise.race([
    once(lines, 'line'),
    once(server, 'exit').then(() => {
      throw Error('Test host did not start.')
    }),
  ])
  assert.match(port, /^[0-9]+$/)
  const url = 'http://127.0.0.1:' + port
  browser = await chromium.launch({
    executablePath: chrome,
    headless: true,
    chromiumSandbox: true,
    args: [
      '--disable-background-networking',
      '--disable-sync',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
    env: { PATH: '/usr/bin:/bin', HOME: root, TMPDIR: root },
  })
  async function register(id, name, pilot = false, invite = "") {
    const p = await browser.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      serviceWorkers: 'block',
    })
    p.setDefaultTimeout(5500)
    p.on('pageerror', () => errors.push('Page error'))
    p.on('dialog', (d) => d.accept())
    p.on('response', (res) => {
      if (res.status() >= 400) errors.push(res.status() + ' ' + new URL(res.url()).pathname)
    })
    await p.route('**/*', async (route) => {
      const requested = new URL(route.request().url())
      if (requested.origin === url) {
        if (pilot && requested.pathname === '/app.js') {
          const response = await route.fetch()
          const body = (await response.text()).replace(
            "location.origin === 'https://app.easyjobapps.com' && location.pathname === '/workspace/'",
            'true',
          )
          return route.fulfill({ response, body })
        }
        return route.continue()
      }
      errors.push('Unexpected network call')
      return route.abort()
    })
    await p.goto(url + '/#' + (invite ? 'join=' + invite + '&' : '') + 'tgWebAppData=' + id + '-test')
    if (!name) return p
    if (!pilot) await modal(p).locator('summary').click()
    await fill(p, 'Account name', name)
    await button(modal(p), 'Create account')
    await see(p, 'Who are you helping?')
    assert.equal(new URL(p.url()).hash, '')
    return p
  }
  const owner = await register('owner', 'Alex')
  const manager = await register('manager')
  await profile(owner, 'Other profile')
  await profile(owner, 'Sample profile')
  await optIn(owner)
  await button(owner, 'Invite a manager')
  const code = await modal(owner).locator('#code').inputValue()
  assert.ok(code.startsWith('invite_'))
  await button(modal(owner), 'Close')
  await fill(manager, 'Link code', code)
  await fill(manager, 'Your name (optional)', 'Jordan')
  await button(modal(manager), 'Continue')
  const proof = await modal(manager).locator('.proof').innerText()
  assert.ok(proof)
  assert.equal(await manager.locator('nav .profile').count(), 0)
  await see(manager.locator('main'), 'Waiting for approval')
  assert.equal(await manager.locator('[data-action=new]').count(), 0)
  await sync(owner)
  assert.equal(await owner.locator('.telegram .proof').innerText(), proof)
  await button(owner, 'Approve link')
  await owner.locator('.telegram .proof').waitFor({ state: 'detached' })
  await sync(manager)
  await see(manager.locator('main'), 'Sample profile')
  assert.equal(await manager.locator('nav .profile').count(), 1)
  assert.doesNotMatch(await manager.locator('body').innerText(), /Other profile/)
  await optIn(manager)
  assert.equal(await manager.locator('[data-action=tg-create-manager]').count(), 0)
  await button(manager, 'Mute bot alerts')
  await see(manager, 'Turn on bot alerts')
  await optIn(manager)

  await tab(manager, 'Applications')
  await addJob(manager, 'Writer')
  await addJob(manager, 'Designer')
  await ask(manager, 'Writer', 'other', 'When was your previous employment?')
  await see(manager, 'Waiting for Alex')
  await sync(owner)
  await tab(owner, 'Applications')
  await see(job(owner, 'Writer'), 'Waiting for Alex')
  assert.equal(await job(owner, 'Writer').locator('[data-action=record]').count(), 0)
  assert.equal(await job(owner, 'Designer').locator('[data-action=record]').count(), 1)
  await tab(owner, 'Questions')
  await button(owner, 'Ask Jordan')
  await see(owner, 'Waiting for Jordan')
  await sync(manager)
  await button(manager, 'Answer')
  assert.equal(await modal(manager).locator('[name=remember]').count(), 0)
  await fill(manager, 'Your answer', 'Sample reply')
  await button(modal(manager), 'Save answer')
  await see(manager, 'Answer saved. Ready for review.')
  await sync(owner)
  await tab(owner, 'Applications')
  await see(job(owner, 'Writer'), 'Ready for review')
  assert.equal(await job(owner, 'Writer').locator('[data-action=record]').count(), 1)
  await ask(owner, 'Designer', 'resume', 'Which example resume?')
  await see(owner, 'Waiting for Jordan')
  await sync(manager)
  await button(manager, 'Ask Alex')
  await see(manager, 'Waiting for Alex')
  await sync(owner)
  await button(owner, 'Answer')
  await fill(owner, 'Your answer', 'Sample document')
  await button(modal(owner), 'Save answer')
  await see(owner, 'Answer saved. Ready for review.')

  const personal = 'What was the end date of your last role?'
  await tab(manager, 'Applications')
  await ask(manager, 'Writer', 'history', personal)
  await sync(owner)
  await button(owner, 'Answer')
  await fill(owner, 'Your answer', 'Sample date')
  await modal(owner).locator('[name=remember]').check()
  await button(modal(owner), 'Save answer')
  await see(owner, 'Saved answers')
  await sync(manager)
  assert.equal(await manager.locator('[data-action=team-forget]').count(), 0)
  await tab(manager, 'Applications')
  await ask(manager, 'Designer', 'history', personal)
  await manager.locator('main details summary').click()
  await see(job(manager, 'Designer').filter({ hasText: personal }), 'Sample date')
  await button(owner, 'Stop reusing')
  await owner.locator('[data-action=team-forget]').waitFor({ state: 'detached' })
  for (const p of [owner, manager]) {
    const width = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    assert.ok(width <= 2, 'Horizontal overflow in the mobile view')
    assert.equal(await p.evaluate(() => localStorage.length + sessionStorage.length), 0)
    assert.deepEqual(await p.evaluate(async () => (await indexedDB.databases()).map((db) => db.name)), [])
  }
  await tab(owner, 'Sharing')
  await button(owner, 'Manage access')
  await button(modal(owner), 'Revoke')
  await modal(owner).getByRole('button', { name: 'Revoke' }).waitFor({ state: 'detached' })
  await sync(manager)
  await see(manager, 'Who are you helping?')
  assert.doesNotMatch(await manager.locator('body').innerText(), /Sample profile|Sample Studio|Sample reply/)
  assert.deepEqual(errors, [])
  const visitor = await register('visitor', null, true)
  await see(modal(visitor), 'Private beta')
  assert.equal(await visitor.locator('[data-action=tg-register]').count(), 0)
  await modal(visitor).locator('summary').click()
  await modal(visitor).getByLabel('Link code').waitFor()
  const fresh = await register('new', 'Sam', true)
  await profile(fresh, 'Test applicant')
  await tab(fresh, 'Sharing')
  await button(fresh, 'Invite a manager')
  const urlField = modal(fresh).getByLabel('One-time manager link')
  const urlValue = await urlField.inputValue()
  assert.match(urlValue, /^https:\/\/t\.me\/EasyJobAppsBot[?]start=manager_[a-zA-Z0-9_-]{32}$/)
  const payload = new URL(urlValue).searchParams.get('start')
  await modal(fresh).locator('.manager-link svg').waitFor()
  await button(modal(fresh), 'Close')
  const receiving = await register('later', null, true, payload)
  await see(modal(receiving), 'Manager invitation')
  assert.equal(await receiving.locator('nav .profile').count(), 0)
  assert.equal(new URL(receiving.url()).hash, '')
  await button(modal(receiving), 'Accept')
  await see(receiving.locator('main'), 'Test applicant')
  await see(receiving.locator('aside'), 'You manage this profile')
  assert.equal(await receiving.locator('[data-action=delete]').count(), 0)
  assert.equal(await receiving.locator('.proof').count(), 0)
  const returning = await register('return', null, true)
  await see(returning.locator('main'), 'Test applicant')
  assert.equal(await returning.locator('dialog[open]').count(), 0)
  const returningOwner = await register('linked', null, true)
  await see(returningOwner.locator('aside'), 'You own this profile')
  await tab(returningOwner, 'Sharing')
  await button(returningOwner, 'Manage access')
  await modal(returningOwner).getByRole('button', { name: 'Revoke' }).waitFor()
  const replay = await register('expired', null, true, payload)
  await button(modal(replay), 'Accept')
  await see(modal(replay), 'Invitation unavailable')
  assert.equal(await replay.locator('nav .profile').count(), 0)
  assert.deepEqual(errors, ['403 /api/telegram'])
  console.log('Passed mobile registration, QR and link, consent, direct grant, role limits, automatic return and replay rejection.')
  console.log(
    'Passed two Telegram sessions, scope, approval, alert settings, independent jobs, two-way handoff, saved answers, review, volatile storage and revocation.',
  )
} finally {
  try {
    await browser?.close()
  } finally {
    if (server.exitCode == null && server.signalCode == null) {
      server.kill()
      await once(server, 'exit')
    }
    await rm(root, { recursive: true, force: true })
  }
}
