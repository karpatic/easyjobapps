// Local package check. Run after npm run package with the same FJA_PLAYWRIGHT
// and FJA_CHROME environment variables as workspace-smoke.mjs.
import assert from 'node:assert/strict'
import path from 'node:path'
const { FJA_PLAYWRIGHT, FJA_CHROME } = process.env
if (!FJA_PLAYWRIGHT || !FJA_CHROME) throw Error('Supply local Playwright and Chromium paths.')
const { chromium } = await import(FJA_PLAYWRIGHT)
const ext = path.resolve('output')
const browser = await chromium.launchPersistentContext('', {
  headless: true,
  executablePath: FJA_CHROME,
  args: [
    '--disable-background-networking',
    '--no-default-browser-check',
    '--no-first-run',
    '--disable-component-update',
    '--host-resolver-rules=MAP * ~NOTFOUND',
    '--disable-extensions-except=' + ext,
    '--load-extension=' + ext,
  ],
})
try {
  await browser.route(/^https?:\/\//, (route) => route.abort())
  browser.setDefaultTimeout(6500)
  const worker = browser.serviceWorkers()[0] || (await browser.waitForEvent('serviceworker'))
  const origin = 'chrome-extension://' + new URL(worker.url()).hostname + '/'
  const panel = await browser.newPage()
  const errors = []
  panel.on('pageerror', (e) => errors.push(e.stack))
  await panel.goto(origin + 'dist/popup.html')
  await panel.evaluate(() => {
    localStorage.setItem('tour', 'never')
    localStorage.setItem('storageNotice', '1')
  })
  await panel.reload()
  const launcher = panel.getByRole('button', { name: 'Workspace' })
  await launcher.waitFor()
  for (const width of [320, 360, 440]) {
    await panel.setViewportSize({ width, height: 690 })
    const bounds = await panel
      .locator('.profileSwitcher button')
      .evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().toJSON()))
    assert.equal(bounds.length, 4)
    assert.ok(bounds.every((rect) => rect.left >= 0 && rect.right <= width))
    assert.ok(bounds.every((rect) => Math.abs(rect.top - bounds[0].top) < 2))
  }
  const before = await panel.locator('#profile-switcher-select').inputValue()
  const [workspace] = await Promise.all([browser.waitForEvent('page'), launcher.click()])
  await workspace.waitForURL(origin + 'workspace/index.html')
  workspace.on('pageerror', (e) => errors.push(e.stack))
  const result = await workspace.evaluate(async () => {
    const ext = await import('./extension.js')
    if (!ext.isExtension()) throw new Error('missing extension context')
    const before = await ext.readProfiles()
    const created = await ext.writeProfile('Synthetic replica', {
      fields: { bio: 'Fictional biography', phone: '555-0100', 'Resume · Skills': 'Example' },
      applications: {
        mock: {
          company: 'Fake',
          title: 'Electrician',
          notes: 'Job',
          status: 'Draft',
          url: 'https://jobs.example.test/123',
        },
      },
      documents: { cv: { name: 'fictional.pdf', mime: 'application/pdf', data: btoa('%PDF-fake') } },
      skills: { zebra: 'Zebra' },
    })
    return { before, created, copy: await ext.readProfile(created.id) }
  })
  assert.equal(result.before.length, 1)
  assert.equal(result.copy.fields.bio, 'Fictional biography')
  assert.equal(result.copy.fields.phone, '555-0100')
  assert.equal(result.copy.fields['Resume · Skills'], 'Example')
  assert.equal(result.copy.documents.cv.name, 'fictional.pdf')
  assert.equal(result.copy.skills.zebra, 'Zebra')
  assert.equal(Object.values(result.copy.applications)[0].company, 'Fake')
  await workspace.locator('button[data-action="import"]').first().click()
  await workspace.locator('dialog select[name="id"]').selectOption(result.created.id)
  await workspace.locator('dialog input[name="label"]').fill('Independent copy')
  await workspace.getByRole('button', { name: 'Copy profile' }).click()
  await workspace.getByRole('heading', { name: 'Independent copy' }).waitFor()
  assert.equal(await workspace.locator('input[name="phone"]').inputValue(), '555-0100')
  assert.equal(await workspace.locator('textarea[name="bio"]').inputValue(), 'Fictional biography')
  await workspace.locator('input[name="name"]').fill('Test Person')
  await workspace.getByRole('button', { name: 'Save details' }).click()
  await workspace.waitForFunction(
    () => document.querySelector('input[name="name"]')?.defaultValue === 'Test Person',
  )
  await workspace.reload()
  await workspace.getByRole('heading', { name: 'Independent copy' }).waitFor()
  assert.equal(await workspace.locator('input[name="name"]').inputValue(), 'Test Person')
  workspace.once('dialog', (d) => d.accept())
  await workspace.getByRole('button', { name: 'Copy into extension' }).click()
  await panel
    .locator('#profile-switcher-select option')
    .filter({ hasText: 'Independent copy' })
    .waitFor({ state: 'attached' })
  await panel
    .locator('#profile-switcher-select option')
    .filter({ hasText: 'Synthetic replica' })
    .waitFor({ state: 'attached' })
  assert.equal(await panel.locator('#profile-switcher-select').inputValue(), before)
  await panel.locator('#profile-switcher-select').selectOption(result.created.id)
  await panel.waitForFunction(
    (id) => window.userData?.profileId === id && window.userData?.bio?.[0]?.text?.includes('555-0100'),
    result.created.id,
  )
  await panel.reload()
  await panel.waitForFunction(
    (id) => window.userData?.profileId === id && window.userData?.resumes?.[0]?.title === 'Skills',
    result.created.id,
  )
  const count = await panel.locator('#profile-switcher-select option').count()
  assert.equal(count, 3)
  panel.once('dialog', (d) => d.accept())
  await panel.locator('.profileSwitcher button.remove').click()
  await panel.waitForFunction((id) => window.userData?.profileId !== id, result.created.id)
  const retained = await workspace.evaluate(async (id) => {
    const ext = await import('./extension.js')
    const t = await import('../client/table.js')
    const profiles = await ext.readProfiles()
    const id2 = profiles.find((x) => x.label === 'Independent copy').id
    return [
      profiles.length,
      !!(await t.getIndexedDbItem(t.workspaceDocumentsKey(id))),
      !!(await t.getIndexedDbItem(t.workspaceDocumentsKey(id2))),
    ]
  }, result.created.id)
  assert.deepEqual(retained, [2, false, true])
  assert.deepEqual(errors, [])
  console.log('Extension launcher, profile copy in both directions, selection, reload and scoped deletion passed.')
} finally {
  await browser.close()
}
