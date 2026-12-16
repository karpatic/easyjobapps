(function () {
  const root = globalThis

  root.static_resource_endpoint = function static_resource_endpoint() {
    if (root.chrome?.runtime?.getURL) return root.chrome.runtime.getURL('rsc')
    const origin = root.window?.location?.origin || root.window?.origin
    if (origin) return `${origin}/rsc`
    return './rsc'
  }
})()
