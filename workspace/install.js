// Strip the private fragment even on malformed or misdirected links. A code
// can only be exchanged by the top-level hosted workspace, never the editor.
export function takeBrowserLink(win = window) {
  const { location, history } = win
  if (!location.hash.startsWith('#signin=')) return null
  const match = /^#signin=([A-Za-z0-9_-]{43})$/.exec(location.hash)
  const valid = win.top === win && !location.search && location.origin === 'https://app.easyjobapps.com' &&
    location.pathname === '/workspace/'
  history.replaceState(null, '', location.pathname)
  return valid && match ? match[1] : ''
}

// Install the hosted workspace only from a regular, top-level browser window.
function directions({ userAgent: ua, platform, maxTouchPoints }) {
  if (/iPhone|iPad|iPod/.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1))
    return 'In Safari, tap Share, then Add to Home Screen. Turn on Open as Web App if shown, then tap Add.'
  if (/Android/.test(ua))
    return 'In Chrome, tap the three-dot menu. Choose Install and create shortcut or Add to Home screen, then Install.'
  if (/Edg\//.test(ua))
    return 'In Edge, open the three-dot menu, then More tools and Apps. Choose Install this site as an app.'
  if (/Macintosh/.test(ua) && /Safari\//.test(ua) && !/Chrome\//.test(ua))
    return 'In Safari, click Share, choose Add to Dock, then click Add.'
  return 'In Chrome, click the install icon in the address bar. Or open the three-dot menu, choose Cast, save, and share, then Install page as app.'
}

export function bindInstall({ telegram = false, installRequested = false } = {}, win = window) {
  const { location, navigator, document } = win
  if (telegram || win.top !== win || location.origin !== 'https://app.easyjobapps.com' ||
      location.pathname !== '/workspace/' || /tgWebApp/i.test(location.search + location.hash) ||
      /Telegram/i.test(navigator.userAgent))
    return

  const root = document.querySelector('#app')
  const help = document.querySelector('#install-dialog')
  const steps = help.querySelector('#install-steps')
  const close = help.querySelector('button')
  const install = document.createElement('button')
  install.type = 'button'
  install.hidden = true
  install.className = 'primary'
  install.textContent = 'Install app'
  install.setAttribute('data-install-native', '')
  close.before(install)
  close.textContent = 'Close'
  steps.setAttribute('aria-live', 'polite')
  const standalone = win.matchMedia('(display-mode: standalone), (display-mode: window-controls-overlay)')
  let deferred, pending = false, installed = false
  const hidden = () => installed || standalone.matches || navigator.standalone === true
  function updateHelp() {
    // The native offer may arrive after the direct install link has opened.
    install.hidden = !deferred && !pending
    install.disabled = pending
    close.className = install.hidden ? 'primary' : 'subtle'
    steps.textContent = install.hidden
      ? directions(navigator) + (installRequested ? ' Already installed? Use the Free Job Apps icon on your device.' : '')
      : 'Choose Install app, then confirm in your browser to open Free Job Apps in its own window.'
  }
  function showHelp() {
    if (hidden() || help.open) return
    updateHelp()
    help.showModal()
    if (!install.hidden) install.focus()
  }
  function refresh() {
    for (const button of root.querySelectorAll('button[data-install]')) {
      button.hidden = hidden()
      button.disabled = pending
      button.setAttribute('aria-haspopup', 'dialog')
    }
    if (hidden() && help.open) help.close()
  }
  // The profile and sign-in screens replace their controls on each render.
  new win.MutationObserver(refresh).observe(root, { childList: true, subtree: true })
  standalone.addEventListener?.('change', refresh)
  win.addEventListener('pageshow', refresh)
  win.addEventListener('appinstalled', () => {
    installed = true
    deferred = undefined
    refresh()
  })
  win.addEventListener('beforeinstallprompt', (event) => {
    if (hidden() || typeof event.prompt !== 'function') return
    event.preventDefault()
    deferred = event
    if (help.open) updateHelp()
  })
  async function requestInstall() {
    if (hidden() || pending) return
    const fromDialog = help.open
    const request = deferred
    if (request) {
      // Browsers require a direct gesture and each event is usable only once.
      deferred = undefined
      pending = true
      install.disabled = true
      refresh()
      try {
        const result = await request.prompt()
        const choice = result || (await request.userChoice)
        if (choice?.outcome === 'accepted') installed = true
        return
      } catch {
        // The browser may withdraw the prompt before the button is tapped.
      } finally {
        pending = false
        refresh()
        if (help.open) updateHelp()
      }
    }
    if (!fromDialog) showHelp()
  }
  close.addEventListener('click', () => help.close())
  install.addEventListener('click', requestInstall)
  root.addEventListener('click', (event) => {
    if (event.target.closest('button[data-install]')) return requestInstall()
  })
  refresh()
  if (installRequested) showHelp()
}
