// SwiftLaTeX worker adapter: all TeX lookups use the bundled filesystem, never a package server.
(async () => {
  try {
    const response = await fetch('../texlive/files.json.gz')
    if (!response.ok) throw new Error('Could not load bundled TeX packages')
    const files = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).json()
    importScripts('swiftlatexpdftex.js')
    // Its kpse hooks normally fetch arbitrary package names; replace both, fail closed on missing files.
    kpse_find_file_impl = (nameptr, format) => {
      const name = UTF8ToString(nameptr)
      const candidates = name.includes('.') ? [name]
        : [name, `${name}.tex`, `${name}.tfm`, `${name}.fmt`, `${name}.mf`, `${name}.map`, `${name}.enc`]
      const bundledName = candidates.find((candidate) => Object.hasOwn(files, candidate)) || ''
      if (!bundledName) {
        self.memlog += `[Bundled TeX file missing: ${name} (format ${format})]\n`
        return 0
      }
      return allocate(intArrayFromString('/tex/' + bundledName), 'i8', ALLOC_NORMAL)
    }
    kpse_find_pk_impl = (nameptr, dpi) => {
      const name = UTF8ToString(nameptr)
      const bundledName = Object.hasOwn(files, name) ? name
        : Object.hasOwn(files, `${name}.${dpi}pk`) ? `${name}.${dpi}pk`
        : Object.hasOwn(files, `${name}.pk`) ? `${name}.pk`
        : ''
      if (!bundledName) {
        self.memlog += `[Bundled TeX PK file missing: ${name} (${dpi} dpi)]\n`
        return 0
      }
      return allocate(intArrayFromString('/tex/' + bundledName), 'i8', ALLOC_NORMAL)
    }
    Module.printErr = (line) => { self.memlog += line + '\n' }
    Module.postRun = () => {
      for (const [name, data] of Object.entries(files)) {
        FS.writeFile('/tex/' + name, Uint8Array.from(atob(data), c => c.charCodeAt(0)))
      }
      self.initmem = dumpHeapMemory()
      self.postMessage({ result: 'ok' })
    }
  } catch {
    self.postMessage({ result: 'failed', error: 'Could not initialize the local LaTeX engine.' })
  }
})()
