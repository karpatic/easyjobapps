// Optional local integration exercise. No external traffic or regular browser profile.
// FJA_HOST_DIR, FJA_PLAYWRIGHT (absolute path to playwright-core/index.mjs), FJA_CHROME
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
const { FJA_HOST_DIR: host, FJA_PLAYWRIGHT: pw, FJA_CHROME: chrome } = process.env
const { chromium } = await import(pw)
const base = await mkdtemp(path.join(tmpdir(), 'workspace-test-'))
const children = []
let browser
async function serve(script, params) {
  const socket = createServer()
  socket.listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  await new Promise((resolve) => socket.close(resolve))
  const proc = spawn(
    'python3',
    [
      '-IB',
      path.join(host, script + '.py'),
      '--state',
      path.join(base, script),
      '--port',
      String(port),
      ...params,
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  )
  children.push(proc)
  await Promise.race([
    once(proc.stdout, 'data'),
    once(proc, 'exit').then(() => {
      throw Error('Host did not start')
    }),
  ])
  return 'http://127.0.0.1:' + port
}
const button = (p, name) => p.getByRole('button', { name, exact: true }).first().click()
const fill = (p, name, value) => p.getByLabel(name, { exact: true }).fill(value)
const modal = (p) => p.locator('dialog')
const profile = async (p, name, hosted) => {
  await button(p, '+ New')
  await fill(p, 'Applicant name', name)
  if (hosted) await p.locator('[name=mode]').selectOption('hosted')
  await button(p, 'Create profile')
  await p.getByRole('heading', { name, exact: true }).waitFor()
}
async function account(p, name) {
  await button(p, 'Sign in or register')
  await fill(p, 'Account name', name)
  await fill(p, 'Password · 12 or more characters', 'synthetic-user-password')
  await button(p, 'Create account')
  await p.getByRole('button', { name, exact: true }).waitFor()
}
async function join(p, code) {
  await button(p, 'Join a profile')
  await fill(p, 'Invitation code', code)
  await button(p, 'Join profile')
  await modal(p).waitFor({ state: 'hidden' })
}
const sync = async (p) => {
  await button(p, 'Sync now')
  await p.waitForFunction(
    () =>
      document.querySelector('#notice').textContent === 'Up to date.' ||
      document.querySelector('#sync-status').textContent,
  )
}
try {
  const url = await serve('serve', ['--assets', path.resolve('workspace'), '--browser', chrome])
  const relay = await serve('relay', ['--allow-origin', url])
  browser = await chromium.launch({
    executablePath: chrome,
    headless: true,
    args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  })
  const errors = []
  async function start() {
    const page = await browser.newPage({ viewport: { width: 1120, height: 860 } })
    page.setDefaultTimeout(7000)
    page.on('pageerror', (err) => {
      errors.push(err)
      console.error(err.message)
    })
    page.on('dialog', (d) => d.accept())
    await page.route('**/*', (route) =>
      [url, relay].includes(new URL(route.request().url()).origin) ? route.continue() : route.abort(),
    )
    await page.goto(url)
    await page.getByText('Who are you helping?').waitFor()
    await page.evaluate(() => navigator.serviceWorker.ready)
    return page
  }
  const a = await start(),
    b = await start()
  await account(a, 'ExampleOwner')
  await account(b, 'ExampleManager')
  await profile(a, 'Hosted applicant', true)
  await fill(a, 'Phone', '111')
  await button(a, 'Save details')
  await button(a, 'Sync now')
  await button(a, 'Sharing')
  await button(a, 'Invite someone')
  await modal(a).locator('select').selectOption('manager')
  await button(a, 'Create invitation')
  const code = await a.locator('#code').inputValue()
  await button(a, 'Close')
  await join(b, code)
  await b.waitForFunction(() => document.querySelector('[name=phone]')?.value === '111')
  await b.context().setOffline(true)
  await b.reload()
  await fill(b, 'Location', 'Exampletown')
  await button(b, 'Save details')
  await b.getByText('Details saved.').waitFor()
  await button(a, 'Profile')
  await fill(a, 'Phone', '222')
  await button(a, 'Save details')
  await button(a, 'Sync now')
  await b.context().setOffline(false)
  await button(b, 'Sync now')
  await b.waitForFunction(() => document.querySelector('[name=phone]')?.value === '222')
  await button(a, 'Sync now')
  await a.waitForFunction(() => document.querySelector('[name=location]')?.value === 'Exampletown')
  console.log('Offline reload and two-account merge passed')
  await button(a, 'Applications')
  await button(a, 'Add application')
  await fill(a, 'Company', 'Acme')
  await fill(a, 'Position', 'Tester')
  await button(a, 'Save application')
  await button(a, 'Sync now')
  await button(a, 'Create hosted draft PDF')
  await a.getByText('Draft saved in Documents.').waitFor({ timeout: 25000 })
  await button(a, 'Profile')
  await a.getByRole('button', { name: 'Application draft.pdf' }).waitFor()
  console.log('Hosted PDF passed')
  if (process.env.FJA_SCREENSHOT) await a.screenshot({ path: process.env.FJA_SCREENSHOT })
  await button(a, 'Sharing')
  await button(a, 'Manage access')
  await button(a, 'Revoke')
  await a.getByText('ExampleManager', { exact: false }).waitFor({ state: 'hidden' })
  await button(a, 'Close')
  await button(b, 'Sync now')
  await b.getByText('Who are you helping?').waitFor()
  console.log('Revoked profile removed on reconnect')
  await profile(a, 'Shared applicant', false)
  await fill(a, 'Full name', 'Fictional Person')
  await button(a, 'Save details')
  await button(a, 'Sharing')
  await button(a, 'Pair a device')
  await fill(a, 'Device or person', 'Other laptop')
  await modal(a).locator('select').selectOption('manager')
  await a.locator('summary').click()
  await fill(a, 'Relay origin', relay)
  await fill(a, 'Mailbox creation code', await readFile(path.join(base, 'relay/create-code'), 'utf8'))
  await button(a, 'Create pairing code')
  const ticket = await a.locator('#code').inputValue()
  await button(a, 'Close')
  await sync(a)
  await a.context().setOffline(true)
  await join(b, ticket)
  await button(b, 'Sync now')
  await b.waitForFunction(() => document.querySelector('[name=name]')?.value === 'Fictional Person')
  await fill(b, 'Location', 'New town')
  await button(b, 'Save details')
  await button(b, 'Sync now')
  await b.getByText('Up to date.').waitFor()
  await b.context().setOffline(true)
  await a.context().setOffline(false)
  await button(a, 'Profile')
  await button(a, 'Sync now')
  await a.waitForFunction(() => document.querySelector('[name=location]')?.value === 'New town')
  const db = await readFile(path.join(base, 'relay/mail.sqlite'))
  assert(!db.includes('Fictional Person') && !db.includes('New town'))
  console.log('Asynchronous relay round-trip and plaintext exclusion passed')
  await button(a, 'Sharing')
  await button(a, 'Revoke device')
  await a.getByText('Other laptop').waitFor({ state: 'hidden' })
  assert.deepEqual(errors, [])
} catch (e) {
  for (const ctx of browser?.contexts() || [])
    for (const p of ctx.pages())
      console.error('Test page status', await p.locator('#problem,#notice,#sync-status, h1, h2').allTextContents())
  throw e
} finally {
  await browser?.close()
  for (const c of children) if (c.exitCode === null) c.kill()
  await rm(base, { recursive: true, force: true })
}
