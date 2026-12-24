import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { bindInstall } from '../workspace/install.js'

const hosted = 'https://app.easyjobapps.com/workspace/'
const read = (file) => readFileSync('workspace/' + file, 'utf8')

test('workspace launches in its own scope with no identity, job, invitation or URL parameters', () => {
  const manifest = JSON.parse(read('manifest.webmanifest'))
  assert.equal(manifest.name, 'Free Job Apps')
  assert.equal(manifest.display, 'standalone')
  for (const path of [manifest.scope, manifest.id, manifest.start_url])
    assert.equal(new URL(path, hosted + 'manifest.webmanifest').href, hosted)
  const html = read('index.html')
  assert.match(html, /rel="manifest" href="\.\/manifest\.webmanifest"/)
  assert.match(html, /rel="apple-touch-icon" sizes="180x180" href="\.\/apple-touch-icon\.png"/)
  assert.match(html, /<dialog id="install-dialog" aria-labelledby="install-title" aria-describedby="install-steps">/)
  assert.deepEqual(manifest.icons.map((i) => [i.purpose, i.sizes]),
    [['any','192x192'], ['any','512x512'], ['maskable','512x512']])
  for (const {src, sizes} of [...manifest.icons, {src:'apple-touch-icon.png',sizes:'180x180'}]) {
    assert.match(src, /^(?:\.\/)?[a-z0-9-]+\.png$/)
    const png = readFileSync('workspace/' + src)
    assert.equal(png.toString('ascii', 1, 4), 'PNG')
    assert.equal(png.readUInt32BE(16) + 'x' + png.readUInt32BE(20), sizes)
    assert.equal(png[25], 2) // opaque RGB
  }
})

function browser({ telegram = false, url = hosted, userAgent = 'Chrome/150', standalone = false, iosStandalone = false,
  platform = '', maxTouchPoints = 0, embedded = false } = {}) {
  const events = {}, buttons = [{ hidden: true, setAttribute(name, value) { this[name] = value } }]
  const steps = {}, close = { addEventListener: (name, fn) => { events.close = fn } }
  const help = {
    open: false,
    querySelector: (sel) => sel === 'button' ? close : steps,
    showModal() { this.open = true },
    close() { this.open = false },
  }
  const listen = (name, fn) => { events[name] = fn }
  const mode = { matches: standalone, addEventListener: listen }
  const root = { addEventListener: listen, querySelectorAll: () => buttons }
  const win = {
    navigator: { userAgent, platform, maxTouchPoints, standalone: iosStandalone }, location: new URL(url), addEventListener: listen,
    document: { querySelector: (sel) => sel === '#app' ? root : help },
    matchMedia: () => mode,
    MutationObserver: class { constructor(fn) { events.render = fn } observe() {} },
  }
  win.top = embedded ? {} : win
  bindInstall({ telegram }, win)
  const click = () => events.click({target: {closest: () => buttons[0]}})
  return {events, buttons, help, steps, click, mode}
}

test('no install UI in Telegram, frames, standalone windows, offline editors or extensions', () => {
  for (const opts of [{telegram:true}, {url:hosted + '#tgWebAppData=sample'}, {userAgent:'Telegram'},
    {embedded:true}, {url:hosted + '?tgWebAppPlatform=web'}, {url:'https://example.invalid/workspace/'}, {url:'chrome-extension://id/workspace/index.html'}]) {
    const {events, buttons} = browser(opts)
    assert.equal(buttons[0].hidden, true)
    assert.equal(events.beforeinstallprompt, undefined)
  }
  assert.equal(browser({iosStandalone:true}).buttons[0].hidden, true)
  const {buttons, events, mode} = browser({standalone:true})
  assert.equal(buttons[0].hidden, true)
  mode.matches = false
  events.change()
  assert.equal(buttons[0].hidden, false)
  events.appinstalled()
  buttons.push({ ...buttons[0], hidden:false })
  events.render()
  assert.ok(buttons.every((b) => b.hidden))
})

test('native install is gesture-only, single use, protected from double taps, and survives a rerender', async () => {
  const {buttons, events, click, help} = browser()
  let prompted = 0, finish, prevented = false
  events.beforeinstallprompt({
    preventDefault() { prevented = true },
    prompt() { prompted++; return new Promise((resolve) => { finish = resolve }) },
  })
  assert.equal(prevented, true)
  assert.equal(prompted, 0)
  buttons.push({...buttons[0], hidden:true})
  events.render()
  assert.ok(buttons.every((b) => !b.hidden && b['aria-haspopup'] === 'dialog'))
  const result = click()
  await click()
  assert.equal(prompted, 1)
  assert.ok(buttons.every((b) => b.disabled))
  finish({outcome:'dismissed'})
  await result
  assert.ok(buttons.every((b) => !b.disabled && !b.hidden))
  assert.equal(help.open, false)
  await click()
  assert.equal(prompted, 1)
  assert.equal(help.open, true)
  events.close()
  assert.equal(help.open, false)
  events.beforeinstallprompt({preventDefault(){}, async prompt(){}, userChoice: Promise.resolve({outcome:'accepted'})})
  await click()
  assert.ok(buttons.every((b) => b.hidden))
})

test('manual steps match the device when install is unavailable or withdrawn', async () => {
  for (const [opts, copy] of [
    [{userAgent:'iPhone Safari/20'}, /Share.*Add to Home Screen.*Open as Web App/],
    [{platform:'MacIntel',maxTouchPoints:5}, /Add to Home Screen/],
    [{userAgent:'Macintosh Safari/20'}, /Add to Dock/],
    [{userAgent:'Android Chrome/150'}, /Chrome.*Home screen.*Install/],
    [{userAgent:'Chrome/150 Edg/150'}, /Edge.*More tools.*Apps/],
    [{userAgent:'Macintosh Chrome/150 Safari/20'}, /Chrome.*Install page as app/],
  ]) {
    const {events, help, click, steps} = browser(opts)
    events.beforeinstallprompt({preventDefault(){}, async prompt(){ throw Error('withdrawn') }})
    await click()
    assert.equal(help.open, true)
    assert.match(steps.textContent, copy)
  }
})

test('hosted worker never caches data, offline editor only precaches public files without credentials', async () => {
  for (const scope of [hosted, 'https://example.invalid/workspace/']) {
    const events = {}, files = [], deleted = []
    const caches = {
      async keys() { return ['fja-workspace-v5','other'] },
      async delete(k) { deleted.push(k) },
      async open() { return {async addAll(requests) { files.push(...requests) }} },
    }
    runInNewContext(read('sw.js'), {
      location:new URL(scope), URL, Request, caches,
      self:{registration:{scope}, clients:{async claim(){}}, addEventListener(name,fn){ events[name]=fn }},
    })
    for (const phase of ['install','activate']) {
      let complete
      events[phase]({waitUntil(promise){ complete=promise }})
      await complete
    }
    assert.deepEqual(deleted, ['fja-workspace-v5'])
    if (scope === hosted) {
      assert.equal(files.length, 0)
      for (const path of ['', 'app.js', 'api', '?tgWebAppData=sample'])
        events.fetch({request:new Request(scope+path), respondWith:assert.fail, waitUntil:assert.fail})
    } else {
      assert.ok(files.some((r)=>r.url === scope+'install.js'))
      for (const req of files) {
        assert.equal(req.credentials, 'omit')
        assert.equal(req.redirect, 'error')
        assert.ok(req.url.startsWith(scope))
        assert.match(req.url.slice(scope.length), /^(?:[a-z0-9-]+\.(?:js|html|css|png|webmanifest))?$/)
      }
    }
  }
})
