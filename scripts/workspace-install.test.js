import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { bindInstall, takeBrowserLink } from '../workspace/install.js'

const hosted = 'https://app.easyjobapps.com/workspace/'
const read = (file) => readFileSync('workspace/' + file, 'utf8')

test('only an unambiguous private sign-in fragment can reach the hosted browser', () => {
  const sample = 'a_-' + 'x'.repeat(40)
  const fragment = '#signin=' + sample
  for (const [url, expected, embedded] of [
    [hosted + fragment, sample], [hosted + fragment, '', true],
    [hosted + fragment + '&join=other', ''], [hosted + fragment + fragment, ''],
    [hosted + fragment + 'x', ''], [hosted + fragment.slice(0, -1), ''],
    [hosted + '?x=1' + fragment, ''], ['https://example.invalid/workspace/' + fragment, ''],
    [hosted + 'index.html' + fragment, ''], [hosted + '#signin=', ''],
    [hosted + '#install', null], [hosted + '#tgWebAppData=sample', null],
  ]) {
    const location = new URL(url)
    const win = {location, history:{replaceState(_state, _title, path) { location.href = new URL(path, url) }}}
    win.top = embedded ? {} : win
    assert.equal(takeBrowserLink(win), expected)
    assert.equal(location.href, expected === null ? url : location.origin + location.pathname)
    assert.equal(takeBrowserLink(win), null)
  }
})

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

function browser({ telegram = false, installRequested = false, url = hosted, userAgent = 'Chrome/150', standalone = false, iosStandalone = false,
  platform = '', maxTouchPoints = 0, embedded = false } = {}) {
  const events = {}, buttons = [{ hidden: true, setAttribute(name, value) { this[name] = value } }]
  const native = { ...buttons[0], addEventListener: (name, fn) => { events.install = fn }, focus() {} }
  const steps = { setAttribute: buttons[0].setAttribute }
  const close = { before(el) { assert.equal(el, native) }, addEventListener: (name, fn) => { events.close = fn } }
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
    document: { querySelector: (sel) => sel === '#app' ? root : help, createElement: () => native },
    matchMedia: () => mode,
    MutationObserver: class { constructor(fn) { events.render = fn } observe() {} },
  }
  win.top = embedded ? {} : win
  bindInstall({ telegram, installRequested }, win)
  const click = () => events.click({target: {closest: () => buttons[0]}})
  return {events, buttons, help, steps, click, mode, native, close}
}

test('no install UI in Telegram, frames, standalone windows, offline editors or extensions', () => {
  for (const opts of [{telegram:true}, {url:hosted + '#tgWebAppData=sample'}, {userAgent:'Telegram'},
    {embedded:true}, {url:hosted + '?tgWebAppPlatform=web'}, {url:'https://example.invalid/workspace/'}, {url:'chrome-extension://id/workspace/index.html'}]) {
    const {events, buttons, help} = browser({...opts, installRequested:true})
    assert.equal(help.open, false)
    assert.equal(buttons[0].hidden, true)
    assert.equal(events.beforeinstallprompt, undefined)
  }
  for (const opts of [{iosStandalone:true}, {standalone:true}]) {
    const direct = browser({ ...opts, installRequested:true })
    assert.equal(direct.buttons[0].hidden, true)
    assert.equal(direct.help.open, false)
  }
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

test('direct install shows instructions immediately and switches to native install only on a gesture', async () => {
  const {events, native, help, steps, close, buttons} = browser({url:hosted + '#install', installRequested:true})
  assert.equal(help.open, true)
  assert.equal(close.textContent, 'Close')
  assert.equal(native.hidden, true)
  assert.match(steps.textContent, /Install page as app/)
  assert.match(steps.textContent, /Already installed/)
  let count = 0
  events.beforeinstallprompt({preventDefault(){}, async prompt() { count++; return {outcome:'accepted'} }})
  assert.equal(native.hidden, false)
  assert.equal(native.textContent, 'Install app')
  assert.equal(count, 0)
  await events.install()
  assert.equal(count, 1)
  assert.equal(help.open, false)
  assert.ok(buttons.every((b) => b.hidden))
})

test('direct install can close, never reopens on render and falls back after native dismissal', async () => {
  const {events, help, steps, native} = browser({installRequested:true, userAgent:'Android Chrome/150'})
  events.beforeinstallprompt({preventDefault(){}, async prompt() { return {outcome:'dismissed'} }})
  await events.install()
  assert.equal(help.open, true)
  assert.ok(native.hidden)
  assert.match(steps.textContent, /Home screen/)
  events.close()
  events.render()
  events.pageshow()
  assert.equal(help.open, false)
  const safari = browser({installRequested:true, userAgent:'iPhone Safari/20'})
  assert.match(safari.steps.textContent, /Add to Home Screen/)
  assert.equal(safari.native.hidden, true)
  safari.events.appinstalled()
  assert.equal(safari.help.open, false)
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
