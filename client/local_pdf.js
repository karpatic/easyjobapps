import { sanitizeYamlForPandoc } from '../shared/yaml_sanitizer.js'

// One fresh worker per stage/job: no applicant files survive compilation or cross concurrent profiles.
export async function compileLocalPdf({ text, latex, rawYaml = false }) {
  if (typeof text !== 'string' || !text.trim() || typeof latex !== 'string' || !latex.trim()) {
    throw new Error('Document text and a LaTeX template are required.')
  }
  if (rawYaml) text = sanitizeYamlForPandoc(text)
  const base = globalThis.chrome?.runtime?.getURL
    ? chrome.runtime.getURL('dist/pdf/') : new URL('./pdf/', document.baseURI).href
  const workers = new Set()
  const run = (path, options, start, receive) => new Promise((resolve, reject) => {
    const worker = new Worker(base + path, options)
    workers.add(worker)
    const finish = (error, value) => {
      clearTimeout(timeout)
      worker.terminate()
      workers.delete(worker)
      error ? reject(error) : resolve(value)
    }
    const timeout = setTimeout(() => finish(new Error('Local PDF compilation timed out. Try a shorter document.')), 120000)
    worker.onerror = () => finish(new Error('Local PDF worker failed. Reload the app and try again.'))
    worker.onmessageerror = () => finish(new Error('Local PDF worker returned an unreadable result.'))
    worker.onmessage = ({ data }) => {
      try { receive(data, worker, finish) } catch (error) { finish(error) }
    }
    start?.(worker)
  })
  const cancel = () => { for (const worker of workers) worker.terminate() }
  window.addEventListener('pagehide', cancel, { once: true })
  try {
    const source = /^\s*\\documentclass(?:\[|\{)/.test(text) ? text : await run('pandoc-worker.js',
      { type: 'module' }, worker => worker.postMessage({ text, latex }), (data, worker, finish) => {
        if (data.error) {
          const error = new Error(data.error)
          error.log = data.log // Local-only diagnostics; callers must not send compiler logs to AI or a server.
          finish(error)
        } else finish(null, data.text)
      })
    let passes = 0
    return await run('vendor/swiftlatex/local-worker.js', undefined, null, (data, worker, finish) => {
      if (!data.cmd) {
        if (data.result !== 'ok') return finish(new Error(data.error || 'Local LaTeX engine could not load.'))
        worker.postMessage({ cmd: 'writefile', url: 'main.tex', src: source })
        worker.postMessage({ cmd: 'setmainfile', url: 'main.tex' })
        worker.postMessage({ cmd: 'compilelatex' })
      } else if (data.result !== 'ok') {
        const error = new Error('Local LaTeX compilation failed. Check the template and supported packages/fonts.')
        error.log = data.log
        finish(error)
      } else if (data.cmd === 'compile') {
        // Second pass preserves links/references and layout that need the first pass aux files.
        if (++passes < 2) return worker.postMessage({ cmd: 'compilelatex' })
        const pdf = new Uint8Array(data.pdf)
        if (new TextDecoder().decode(pdf.subarray(0, 5)) !== '%PDF-') {
          return finish(new Error('Local compiler did not return a PDF.'))
        }
        finish(null, new Blob([pdf], { type: 'application/pdf' }))
      }
    })
  } finally {
    cancel()
    window.removeEventListener('pagehide', cancel)
  }
}

globalThis.compileLocalPdf = compileLocalPdf
