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

export function bindInstall({ telegram = false } = {}, win = window) {
  const { location, navigator, document } = win
  if (telegram || win.top !== win || location.origin !== 'https://app.easyjobapps.com' ||
      location.pathname !== '/workspace/' || /tgWebApp/i.test(location.search + location.hash) ||
      /Telegram/i.test(navigator.userAgent))
    return

  const root = document.querySelector('#app')
  const help = document.querySelector('#install-dialog')
  const standalone = win.matchMedia('(display-mode: standalone), (display-mode: window-controls-overlay)')
  let deferred, pending = false, installed = false
  const hidden = () => installed || standalone.matches || navigator.standalone === true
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
  })
  help.querySelector('button').addEventListener('click', () => help.close())
  root.addEventListener('click', async (event) => {
    if (hidden() || pending || !event.target.closest('button[data-install]')) return
    const request = deferred
    if (request) {
      // Browsers require a direct gesture and each event is usable only once.
      deferred = undefined
      pending = true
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
      }
    }
    if (hidden() || help.open) return
    help.querySelector('#install-steps').textContent = directions(navigator)
    help.showModal()
  })
  refresh()
}
