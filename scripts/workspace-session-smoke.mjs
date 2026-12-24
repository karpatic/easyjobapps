// Synthetic hosted sign-in, no external traffic or regular browser profile.
// Run from the project root with FJA_PLAYWRIGHT and FJA_CHROME as in workspace-smoke.mjs.
import assert from 'node:assert/strict'
import path from 'node:path'
const { chromium } = await import(process.env.FJA_PLAYWRIGHT)
const browser = await chromium.launch({
  executablePath: process.env.FJA_CHROME,
  args: ['--host-resolver-rules=MAP * ~NOTFOUND'],
})
try {
  const origin = 'https://app.easyjobapps.com'
  const home = origin + '/workspace/'
  const context = await browser.newContext({ viewport: { width: 360, height: 760 }, serviceWorkers: 'block' })
  context.setDefaultTimeout(4500)
  const account = { id: 'a', name: 'Example', telegram: true }
  const profile = { id: 'p', name: 'Example applicant', role: 'owner', canSubmit: true }
  const secret = 'a'.repeat(43)
  const cookie = '__Host-fja_remember=' + secret
  const entries = [], errors = []
  context.on('page', page => page.on('pageerror', error => errors.push(error.message)))
  await context.route('**/*', async route => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== origin || url.search) return route.abort()
    if (req.method() === 'GET' && /^\/workspace\/([a-z0-9.-]+)?$/.test(url.pathname))
      return route.fulfill({ path: path.resolve('workspace', path.basename(url.pathname) === 'workspace' ? 'index.html' : path.basename(url.pathname)) })
    if (req.method() !== 'POST') return route.abort()
    const data = req.postDataJSON()
    const auth = await req.headerValue('authorization')
    const remembered = (await req.headerValue('cookie')) === cookie
    const send = (json, status = 200, age) => route.fulfill({
      status, json, headers: age === undefined ? {} :
        { 'set-cookie': cookie + '; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=' + age },
    })
    if (url.pathname === '/api/telegram') {
      entries.push({data, remembered})
      if (data.resume && !remembered || data.browserLink === 'z'.repeat(43)) return send({error:'Expired'},401)
      return send({account, token:'test-' + entries.length}, 200, data.remember ? 2592000 : undefined)
    }
    if (url.pathname === '/api/logout') {
      entries.push({logout:true, remembered, auth})
      return send({}, auth ? 200 : 401, 0)
    }
    if (!auth || remembered) errors.push('Non-auth request must use only the tab token')
    if (url.pathname === '/api/me') return send({account, profiles: [profile]})
    if (url.pathname === '/api/sync') return send({cursor:0,changes:[]})
    return route.abort()
  })
  let page = await context.newPage()
  const identity = () => page.locator('.web-identity')
  const opened = async () => {
    await identity().waitFor()
    await page.getByRole('heading',{name:profile.name}).waitFor()
    assert.equal(page.url(), home)
    assert.deepEqual(await page.evaluate(async () =>
      [document.cookie, localStorage.length, sessionStorage.length, (await indexedDB.databases()).length]), ['',0,0,0])
  }
  await page.goto(home)
  await page.getByText(/up to 30 days/).waitFor()
  assert.equal(await page.locator('#link-error').isVisible(), false)
  assert.deepEqual(entries, [{data:{resume:true},remembered:false}])
  await page.locator('summary').click()
  await page.fill('#browser-code','ABCD-EFGH-2345')
  await page.locator('form button').click()
  await opened()
  assert.deepEqual(entries.at(-1).data,{browserCode:'ABCD-EFGH-2345',remember:true})
  await page.close()
  page = await context.newPage()
  await page.goto(home)
  await opened()
  assert.deepEqual(entries.at(-1),{data:{resume:true}, remembered:true})
  await page.reload()
  await opened()
  assert.equal(entries.length,4)
  await identity().getByText('Sign out').click()
  await page.getByText('Signed out of this browser.').waitFor()
  assert.deepEqual(entries.at(-1),{logout:true,remembered:true,auth:'Bearer test-4'})
  await page.reload()
  await page.locator('.web-entry').waitFor()
  assert.equal(entries.at(-1).remembered,false)

  const link = 'x'.repeat(43)
  await page.goto(home + '#signin=' + link)
  await opened()
  assert.deepEqual(entries.at(-1).data,{browserLink:link, remember:true})
  const before = entries.length
  for (const fragment of ['#signin=bad', '#signin='+'z'.repeat(43)]) {
    await page.close()
    page = await context.newPage()
    await page.goto(home + fragment)
    await page.locator('#link-error').waitFor()
    assert.equal(page.url(), home)
    assert.equal(await identity().count(),0)
  }
  assert.equal(entries.length,before+1)
  assert.equal(entries.at(-1).data.browserLink,'z'.repeat(43))
  await page.close()
  page = await context.newPage()
  await page.goto(home+'#tgWebAppData=synthetic')
  await page.getByRole('heading',{name:profile.name}).waitFor()
  assert.deepEqual(entries.at(-1),{data:{initData:'synthetic',code:'',auto:true},remembered:false})
  await page.close()
  page = await context.newPage()
  await page.clock.install()
  await page.goto(home)
  await opened()
  await page.clock.fastForward(3601000)
  await page.getByText('Continue in this browser').waitFor()
  assert.equal(await identity().count(),0)
  await page.getByText('Sign out',{exact:true}).click()
  await page.getByText('Signed out of this browser.').waitFor()
  assert.deepEqual(entries.at(-1),{logout:true,remembered:true,auth:null})
  assert.deepEqual(await context.cookies(),[])
  assert.deepEqual(errors,[])
  console.log('Passed code and link sign-in, tab reopen, reload, logout, invalid links, Mini App isolation and tab timeout.')
} finally {
  await browser.close()
}
