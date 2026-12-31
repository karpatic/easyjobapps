// Strict projection shared by the résumé prompts and the offline device worker.
// Keep notes, arbitrary properties and unreadable entries out of both paths.
export function careerFacts(fields) {
  const facts = []
  for (const [key, raw] of Object.entries(fields || {})) {
    if (!key.startsWith('careerItem:') || typeof raw !== 'string') continue
    try {
      const { type, title = '', organization = '', dates = '', details = '' } = JSON.parse(raw)
      if (!['work', 'project', 'award', 'education', 'language', 'other'].includes(type)) continue
      if (![title, organization, dates, details].every(value => typeof value === 'string')) continue
      if (!title.trim() && !organization.trim()) continue
      const lines = details.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
      facts.push({ type, title, organization, dates, achievements: [...new Set(lines)] })
    } catch { /* Skip malformed entries. */ }
  }
  return facts
}

// Job text can rank the applicant's own facts, never supply résumé text.
const skip = new Set(('a about all an and are as at be by for from have in into is it of on or our the their this to ' +
  'we will with you your job team role work working experience years skills company looking required preferred').split(' '))
function terms(text) {
  const words = text.toLowerCase().replace(/<[^>]*>/g, ' ').match(/[\p{L}\p{N}]+[+#]*/gu) || []
  return new Set(words.filter(w => !skip.has(w) && /\p{L}/u.test(w)))
}

export function relevantCareer(facts, { title = '', text = '' } = {}) {
  const target = terms(title), posting = terms(text)
  const score = value => {
    let n = 0
    for (const word of terms(value)) n += target.has(word) ? 4 : posting.has(word) ? 1 : 0
    return n
  }
  const ranked = []
  for (const fact of facts) {
    const heading = score(fact.title)
    const lines = fact.achievements.map(line => ({ line, rank:score(line) })).sort((a,b) => b.rank - a.rank)
    const best = lines[0]?.rank || 0
    if (!heading && !best) continue
    const achievements = lines.filter(row => !best || row.rank).map(row => row.line)
    ranked.push({ rank:heading + best, entry: { ...fact, achievements } })
  }
  return ranked.sort((a,b) => b.rank - a.rank).map(row => row.entry)
}
