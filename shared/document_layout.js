// The model and the local compiler must see the same template.
export async function documentLayout(type, editor, domain) {
  if (!editor || !['resume', 'coverletter'].includes(type)) throw new Error('Choose a document first.')
  if (editor.template === 'Advanced') {
    if (!editor.latexText?.trim()) throw new Error('The custom layout is empty.')
    return editor.latexText
  }
  // Two Column has no letter variant. Older profiles may still have that option saved.
  const layout = editor.template === 'Double' && type === 'resume' ? 'double'
    : ['None', 'Compressed'].includes(editor.template) ? 'compressed' : 'expanded'
  const suffix = type === 'coverletter' ? '_cl' : ''
  const response = await fetch(domain + '/' + layout + suffix + '.txt')
  if (!response.ok) throw new Error('Could not read the document template.')
  return response.text()
}
