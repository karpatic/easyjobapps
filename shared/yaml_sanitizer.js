const SCALAR_SEQUENCE_KEYS = new Set(['items', 'awards', 'tools'])

const quoteYamlScalar = (value) => `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`

const stripControlCharacters = (value) => {
  // Keep newline/tab semantics intact while removing control glyphs that break PDF output.
  return String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '')
}

const dequote = (value) => {
  const trimmed = value.trim()
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1).trim()
  }
  return trimmed
}

const isQuoted = (value) => {
  const trimmed = value.trim()
  return (trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))
}

const isYamlBooleanLike = (value) => /^(true|false|null|yes|no|on|off)$/i.test(value)

const getIndent = (line) => (line.match(/^\s*/) || [''])[0].length

const normalizeScalarText = (value) => dequote(String(value).replace(/\s+/g, ' ').trim())

const scalarFragmentFromLine = (line) => {
  let value = line.trim()
  if (!value || value.startsWith('#')) return ''

  const listMatch = value.match(/^-\s*(.*)$/)
  if (listMatch) value = listMatch[1].trim()

  return normalizeScalarText(value)
}

const joinScalarParts = (parts) => {
  return parts.filter(Boolean).reduce((result, part) => {
    if (!result) return part
    return /[:,;]$/.test(result) ? `${result} ${part}` : `${result}; ${part}`
  }, '')
}

const isIdentifierMappingValue = (value) => /^[A-Za-z_][A-Za-z0-9_-]*:\s*.*$/.test(dequote(value))

const nextIndentedContentLooksLikeObject = (lines, startIndex, itemIndent) => {
  for (let index = startIndex + 1; index < lines.length; index += 1) {
    const line = stripControlCharacters(lines[index])
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue

    if (getIndent(line) <= itemIndent) return false
    return /^[A-Za-z_][A-Za-z0-9_-]*:\s*.*$/.test(trimmed)
  }

  return false
}

const currentScalarSequenceContext = (contextStack, lineIndent) => {
  for (let index = contextStack.length - 1; index >= 0; index -= 1) {
    const context = contextStack[index]
    if (SCALAR_SEQUENCE_KEYS.has(context.key) && lineIndent > context.indent) return context
  }

  return null
}

const formatSequenceScalar = (prefix, value, options = {}) => {
  const { forceQuote = false, scalarKey = null } = options
  const unquotedValue = normalizeScalarText(value)

  if (!unquotedValue) return null
  if (scalarKey === 'items' && isYamlBooleanLike(unquotedValue)) return null

  const shouldQuote = forceQuote || unquotedValue.includes(':') || isYamlBooleanLike(unquotedValue)
  return `${prefix}${shouldQuote ? quoteYamlScalar(unquotedValue) : unquotedValue}`
}

const sanitizeYamlListItems = (yamlText) => {
  const lines = stripControlCharacters(yamlText).split('\n')
  const contextStack = []
  const sanitizedLines = []

  for (let index = 0; index < lines.length; index += 1) {
    const cleanLine = stripControlCharacters(lines[index])
    const trimmed = cleanLine.trim()
    const lineIndent = getIndent(cleanLine)

    if (trimmed && !trimmed.startsWith('#')) {
      while (contextStack.length && lineIndent <= contextStack[contextStack.length - 1].indent) {
        contextStack.pop()
      }
    }

    const keyOnlyMatch = cleanLine.match(/^(\s*)([A-Za-z_][A-Za-z0-9_-]*):\s*(?:#.*)?$/)
    if (keyOnlyMatch) {
      sanitizedLines.push(cleanLine)
      contextStack.push({ key: keyOnlyMatch[2], indent: lineIndent })
      continue
    }

    const listMatch = cleanLine.match(/^(\s*-\s+)(.*)$/)
    const scalarContext = currentScalarSequenceContext(contextStack, lineIndent)

    if (listMatch) {
      const prefix = listMatch[1]
      const itemIndent = getIndent(prefix)
      const value = listMatch[2].trim()

      if (scalarContext) {
        const parts = [scalarFragmentFromLine(value)]
        let nextIndex = index + 1

        while (nextIndex < lines.length) {
          const nextLine = stripControlCharacters(lines[nextIndex])
          const nextTrimmed = nextLine.trim()
          const nextIndent = getIndent(nextLine)

          if (!nextTrimmed || nextTrimmed.startsWith('#')) break
          if (nextIndent <= itemIndent) break

          const fragment = scalarFragmentFromLine(nextLine)
          if (fragment) parts.push(fragment)
          nextIndex += 1
        }

        const formattedLine = formatSequenceScalar(prefix, joinScalarParts(parts), {
          forceQuote: true,
          scalarKey: scalarContext.key,
        })

        if (formattedLine) sanitizedLines.push(formattedLine)
        index = nextIndex - 1
        continue
      }

      const unquotedValue = normalizeScalarText(value)

      if (
        isQuoted(value) &&
        isIdentifierMappingValue(unquotedValue) &&
        nextIndentedContentLooksLikeObject(lines, index, itemIndent)
      ) {
        sanitizedLines.push(`${prefix}${unquotedValue}`)
        continue
      }

      if (isIdentifierMappingValue(unquotedValue)) {
        sanitizedLines.push(cleanLine)
        continue
      }

      const formattedLine = formatSequenceScalar(prefix, unquotedValue)
      if (formattedLine) sanitizedLines.push(formattedLine)
      continue
    }

    if (scalarContext && trimmed && !trimmed.startsWith('#') && lineIndent > scalarContext.indent) {
      const prefix = `${' '.repeat(scalarContext.indent + 2)}- `
      const formattedLine = formatSequenceScalar(prefix, scalarFragmentFromLine(cleanLine), {
        forceQuote: true,
        scalarKey: scalarContext.key,
      })
      if (formattedLine) sanitizedLines.push(formattedLine)
      continue
    }

    sanitizedLines.push(cleanLine)
  }

  return sanitizedLines.join('\n')
}

const sanitizeYamlForPandoc = sanitizeYamlListItems

export {
  quoteYamlScalar,
  stripControlCharacters,
  sanitizeYamlForPandoc,
  sanitizeYamlListItems,
}
