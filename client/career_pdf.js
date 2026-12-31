// MV3 can run with no page and no window for the panel's Pandoc workers.
// Use PDF's built-in fonts and literal strings only. If a name or achievement
// cannot be printed faithfully, the caller has the approved PDF.
import { relevantCareer } from '../shared/career.js'

const winAnsi = '€\0‚ƒ„…†‡ˆ‰Š‹Œ\0Ž\0\0‘’“”•–—˜™š›œ\0žŸ'
function literal(value) {
  return value.replace(/[^ -~]|[()\\]/gu, char => {
    const code = char.codePointAt(0)
    if (code >= 32 && code < 127) return '\\' + char
    if (code >= 160 && code <= 255) return '\\' + code.toString(8)
    const extended = winAnsi.indexOf(char)
    if (code < 32 || extended < 0) throw Error('Unsupported résumé character.')
    return '\\' + (128 + extended).toString(8)
  })
}

// Conservative Helvetica widths, with complete words and achievements.
function wrap(value, size, width) {
  const lines = []
  let line = '', used = 0
  for (const word of value.trim().split(/\s+/)) {
    let length = 0
    for (const ch of word) length += size * (/[MW@%]|[^ -~]/.test(ch) ? 1.02 : /[ilI.,:!|']/.test(ch) ? .34 :
      /[a-z0-9]/.test(ch) && !/[wm]/.test(ch) ? .63 : .91)
    if (length > width) throw Error('Unbreakable résumé text.')
    if (used + length > width) {
      lines.push(line)
      line = ''
      used = 0
    }
    line += (line ? ' ' : '') + word
    used += length + size * .28
  }
  if (line) lines.push(line)
  return lines
}

function pdf(content) {
  const font = name => '<< /Type /Font /Subtype /Type1 /BaseFont /' + name + ' /Encoding /WinAnsiEncoding >>'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>',
    font('Helvetica'), font('Helvetica-Bold'),
    '<< /Length ' + content.length + ' >>\nstream\n' + content + 'endstream',
  ]
  // All non-ASCII bytes were octal-escaped, so lengths are byte offsets.
  let file = '%PDF-1.4\n'
  let xref = 'xref\n0 7\n0000000000 65535 f \n'
  objects.forEach((object,i) => {
    xref += String(file.length).padStart(10, '0') + ' 00000 n \n'
    file += (i+1) + ' 0 obj\n' + object + '\nendobj\n'
  })
  file += xref + 'trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n' + file.length + '\n%%EOF\n'
  return file
}

const labels = { work:'Selected experience', project:'Projects', education:'Education',
  award:'Awards', language:'Languages', other:'Additional experience' }

export function careerPdf(contact, facts, posting) {
  const file = render(contact, relevantCareer(facts, posting))
  if (file) return new Blob([file], { type:'application/pdf' })
}

export function careerFile(contact, facts) {
  try {
    const file = render(contact, facts)
    if (file) return { name: 'Resume.pdf', mime: 'application/pdf', data: btoa(file) }
  } catch { /* Unprintable text needs a saved PDF. */ }
}

function render({ name, email }, selected) {
  if (!selected.some(f => ['work','project'].includes(f.type) && f.achievements.length)) return
  let content = '', y = 741, experience = false
  const write = (text, size, bold = false, inset = 0, color = '0.06 0.20 0.26') => {
    for (const line of wrap(text, size, 522 - inset)) {
      content += 'BT /F' + (bold ? 2 : 1) + ' ' + size + ' Tf ' + color + ' rg ' +
        (45 + inset) + ' ' + y + ' Td (' + literal(line) + ') Tj ET\n'
      y -= size + 4
    }
  }
  write(name, 22, true)
  write(email, 10)
  for (const [kind,label] of Object.entries(labels)) {
    let heading = true
    for (const entry of selected.filter(f => f.type === kind)) {
      const start = content, top = y
      if (heading) {
        y -= 12
        write(label.toUpperCase(), 10, true, 0, '0.03 0.39 0.34')
        content += '0.60 0.74 0.71 RG 0.6 w 45 ' + (y + 8) + ' m 567 ' + (y + 8) + ' l S\n'
      }
      y -= 9
      write([entry.title, entry.organization, entry.dates].filter(s => s.trim()).join(' · '), 11, true)
      let included = 0
      for (const line of entry.achievements) {
        const before = content, position = y
        write('•  ' + line.replace(/^•\s*/, ''), 10.5, false, 7)
        if (y < 32) { content = before; y = position; break }
        included++
      }
      if (y < 32 || (entry.achievements.length && !included)) {
        content = start
        y = top
        continue
      }
      heading = false
      if (included && ['work','project'].includes(kind)) experience = true
    }
  }
  if (experience) return pdf(content)
}
