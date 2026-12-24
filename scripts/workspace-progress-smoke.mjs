// Run from the repo root with FJA_PLAYWRIGHT and FJA_CHROME as in workspace-smoke.mjs.
// Every page request is served from the workspace directory or blocked.
import assert from 'node:assert/strict'
import path from 'node:path'
const { chromium } = await import(process.env.FJA_PLAYWRIGHT)
const browser = await chromium.launch({
  executablePath: process.env.FJA_CHROME,
  args: ['--host-resolver-rules=MAP * ~NOTFOUND'],
})
try {
  const page = await browser.newPage({ viewport: { width: 340, height: 760 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(5000)
  page.on('dialog', (d) => d.accept())
  const origin = 'http://127.0.0.1'
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== origin || !/^\/[a-z]+\.(js|css|html)$/.test(url.pathname)) return route.abort()
    return route.fulfill({ path: path.resolve('workspace', url.pathname.slice(1)) })
  })
  await page.goto(origin + '/index.html')
  await page.getByText('Who are you helping?').waitFor()
  const show = async () => {
    await page.reload()
    await page.getByRole('button', { name: 'Applications', exact: true }).click()
    await progress.waitFor()
  }
  const progress = page.locator('.application-progress')
  const updates = progress.locator('details')
  const seed = async (count, extraDrafts = 0) => {
    await page.evaluate(async ({ count, extraDrafts }) => {
      const { localProfile, edit } = await import('./sync.js')
      const { blank, save } = await import('./store.js')
      const state = blank()
      const p = localProfile('Sample applicant')
      state.profiles.push(p, localProfile('Second applicant'))
      state.active = p.id
      // Out-of-order receipts, a duplicate and a removed job.
      for (let i = count; i > 0; i--) {
        const job = 'job-' + i
        const title = i <= 20 ? 'Writer' : '<Editor>'
        edit(state, p, 'applications', job, { title, company: 'Example', status: 'Considering' })
        edit(state, p, 'submissions', undefined, { job, title, at: new Date(1000 * i).toISOString() })
      }
      edit(state, p, 'submissions', undefined, { job: 'job-2', title: 'Duplicate', at: 'unknown' })
      edit(state, p, 'applications', 'job-1', undefined)
      edit(state, p, 'applications', 'draft', { title: 'Designer', company: 'Example', status: 'Submitted' })
      for (let i = 0; i < extraDrafts; i++)
        edit(state, p, 'applications', 'draft-' + i, { title: 'Reporter', company: 'Example', status: 'Considering' })
      await save('workspace', state)
    }, { count, extraDrafts })
    await show()
  }
  await seed(19)
  assert.match(await progress.innerText(), /19 of 20/)
  assert.equal(await updates.count(), 0)
  assert.equal(await page.locator('article .alert').count(), 1)
  const draft = page.locator('article').filter({ hasText: 'Designer' })
  assert.match(await draft.innerText(), /No submission recorded/)
  await draft.getByRole('button', { name: 'Record submission' }).click()
  await updates.waitFor()
  assert.match(await updates.innerText(), /19 × Writer · 1 × Designer/)
  assert.match(await progress.innerText(), /0 of 20 · Next update at 40/)
  await show()
  assert.equal(await updates.count(), 1)
  assert.equal(await draft.locator('[data-action=record]').count(), 0)
  await seed(41)
  assert.match(await progress.innerText(), /1 of 20 · Next update at 60/)
  assert.equal(await updates.count(), 2)
  assert.match(await updates.first().innerText(), /20 × <Editor>/)
  await updates.last().locator('summary').click()
  assert.match(await updates.last().innerText(), /20 × Writer/)
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))

  // A duplicated receipt and seven drafts must not trigger the first five-job check-in.
  await seed(4, 6)
  const form = page.locator('form[data-action="checkin-interval"]')
  const interval = form.locator('select[name="interval"]')
  const setIntervalForProfile = async (size, next) => {
    await interval.selectOption(size)
    await form.getByRole('button').click()
    await progress.getByText('Next update at ' + next + ' submissions').waitFor()
  }
  assert.equal(await interval.inputValue(), '20')
  await setIntervalForProfile('5', 5)
  assert.match(await progress.innerText(), /4 of 5 · Next update at 5/)
  assert.equal(await updates.count(), 0)
  const record = page.locator('article').filter({ hasText: 'Reporter' }).getByRole('button', { name: 'Record submission' })
  for (let count = 5; count <= 10; count++) {
    await record.first().click()
    await progress.getByText(count + ' unique submissions recorded', { exact: true }).waitFor()
    assert.equal(await updates.count(), count < 10 ? 1 : 2)
    if (count === 5) {
      assert.match(await progress.innerText(), /0 of 5 · Next update at 10/)
      assert.match(await updates.innerText(), /4 × Writer · 1 × Reporter/)
    }
  }
  await show()
  assert.equal(await interval.inputValue(), '5')
  assert.match(await progress.innerText(), /0 of 5 · Next update at 15/)
  assert.equal(await updates.count(), 2)
  assert.match(await updates.first().innerText(), /Submissions 6–10.*\s+5 × Reporter/)
  assert.match(await updates.last().innerText(), /Submissions 1–5/)
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))

  const switchTo = async (name) => {
    const applicant = page.locator('.profile').filter({ hasText: name })
    await applicant.click()
    await progress.waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: 'Applications', exact: true }).click()
    await progress.waitFor()
  }
  await switchTo('Second applicant')
  assert.equal(await interval.inputValue(), '20')
  assert.match(await progress.innerText(), /0 of 20 · Next update at 20/)
  await setIntervalForProfile('10', 10)
  await switchTo('Sample applicant')
  assert.equal(await interval.inputValue(), '5')
  assert.deepEqual(await page.evaluate(async () => {
    const { load } = await import('./store.js')
    const { materialize } = await import('./merge.js')
    const state = await load('workspace')
    return state.profiles.map((p) => materialize(p.log).settings['applications:checkin'])
  }), ['5', '10'])

  // Supply a synthetic team view locally. No host or other accounts are involved.
  await page.context().setOffline(true)
  const teamView = (role) => page.evaluate(async (role) => {
    const { load, save } = await import('./store.js')
    const { setTeam } = await import('./sync.js')
    const state = await load('workspace')
    const members = ['owner', 'manager'].map((id) => ({ id, role: id, name: 'Example ' + id }))
    const account = members.find((member) => member.role === role)
    state.auth = { account, teamEnabled: true }
    const p = state.profiles[0]
    p.mode = 'hosted'
    p.role = role
    setTeam(p, {
      members,
      questions: [],
      jobs: { draft: { status: 'waiting', manager: 'manager' }, 'job-2': { status: 'review', manager: 'manager' } },
    })
    await save('workspace', state)
    const channel = new BroadcastChannel('fja-workspace')
    channel.postMessage({ account: account.id })
    channel.close()
  }, role)
  await teamView('owner')
  await draft.getByText('Waiting for help').waitFor()
  assert.match(await progress.innerText(), /1 saved without a submission · 1 waiting/)
  assert.doesNotMatch(await progress.innerText(), /ready for review/)
  assert.equal(await draft.locator('[data-action=record]').count(), 0)
  assert.equal(await interval.inputValue(), '5')
  await teamView('manager')
  await form.waitFor({ state: 'detached' })
  assert.match(await progress.innerText(), /0 of 5 · Next update at 15/)
  assert.equal(await updates.count(), 2)
  console.log('Phone check-ins passed at 4, 5, 10, 19, 20 and 41 unique submissions, including reload, profile isolation and manager view.')
} finally {
  await browser.close()
}
