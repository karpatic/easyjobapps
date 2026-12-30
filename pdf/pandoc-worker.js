// Pandoc preserves YAML, Markdown escaping and the existing $if$/$for$ template language.
self.onmessage = async ({ data }) => {
  try {
    const { convert } = await import('./vendor/pandoc/pandoc.js')
    const result = await convert({ from: 'markdown', to: 'latex', template: 'template.tex', standalone: true },
      data.text, { 'template.tex': new Blob([data.latex]) })
    if (!result.stdout || !result.stdout.includes('\\begin{document}')) {
      throw new Error(result.stderr || 'Pandoc produced no LaTeX document.')
    }
    self.postMessage({ text: result.stdout })
  } catch (error) {
    self.postMessage({ error: 'Local template expansion failed. Check the document YAML and template.',
      log: String(error.message) })
  }
}
