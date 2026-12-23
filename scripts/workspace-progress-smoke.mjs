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
  const seed = async (count) => {
    await page.evaluate(async (count) => {
      const { localProfile, edit } = await import('./sync.js')
      const { blank, save } = await import('./store.js')
      const state = blank()
      const p = localProfile('Sample applicant')
      state.profiles.push(p)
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
      await save('workspace', state)
    }, count)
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

  // Supply a synthetic team view locally. No host or other accounts are involved.
  await page.context().setOffline(true)
  await page.evaluate(async () => {
    const { load, save } = await import('./store.js')
    const { setTeam } = await import('./sync.js')
    const state = await load('workspace')
    const account = { id: 'owner', name: 'Example', role: 'owner' }
    state.auth = { account, teamEnabled: true }
    const p = state.profiles[0]
    p.mode = 'hosted'
    setTeam(p, {
      members: [account],
      questions: [],
      jobs: { draft: { status: 'waiting' }, 'job-2': { status: 'review' } },
    })
    await save('workspace', state)
    const channel = new BroadcastChannel('fja-workspace')
    channel.postMessage({ account: account.id })
    channel.close()
  })
  await draft.getByText('Waiting for help').waitFor()
  assert.match(await progress.innerText(), /1 saved without a submission · 1 waiting/)
  assert.doesNotMatch(await progress.innerText(), /ready for review/)
  assert.equal(await draft.locator('[data-action=record]').count(), 0)
  console.log('Application updates passed at 19, 20 and 41 unique submissions, including a reload and phone layout.')
} finally {
  await browser.close()
}
