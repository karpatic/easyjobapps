// GitHub's "latest" endpoint skips preview builds. Only consider published
// releases carrying the installable extension, never source archives alone.
const feed = 'https://api.github.com/repos/karpatic/easyjobapps/releases?per_page=30'
const releases = 'https://github.com/karpatic/easyjobapps/releases'
const day = 24 * 60 * 60 * 1000
const resultKey = 'extensionUpdateResult'
export const preferenceKey = 'extensionUpdatesOnOpen'

function versionParts(version) {
  if (typeof version !== 'string') return null
  const match = /^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})(?:-preview\.(\d{8}))?$/.exec(version)
  if (!match) return null
  const preview = match[4]
  if (preview) {
    const date = preview.slice(0, 4) + '-' + preview.slice(4, 6) + '-' + preview.slice(6)
    if (!Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) return null
  }
  // A stable build follows all previews of the same package version.
  return [...match.slice(1, 4).map(Number), preview ? Number(preview) : Infinity]
}

export function isNewer(candidate, installed) {
  const a = versionParts(candidate)
  const b = versionParts(installed)
  if (!a || !b) return false
  const i = a.findIndex((part, index) => part !== b[index])
  return i !== -1 && a[i] > b[i]
}

export function releasePage(version) {
  return versionParts(version) ? releases + '/tag/v' + version : releases
}

export function latestZip(rows) {
  if (!Array.isArray(rows)) return null
  let latest = null
  for (const row of rows) {
    if (row?.draft !== false || typeof row.tag_name !== 'string' || !row.tag_name.startsWith('v')) continue
    const version = row.tag_name.slice(1)
    if (!versionParts(version) || (row.prerelease && !version.includes('-preview.'))) continue
    if (latest && !isNewer(version, latest)) continue
    const zip = 'freejobapps-chrome-extension-' + version.split('-')[0] + '.zip'
    if (!Array.isArray(row.assets)) continue
    const uploaded = row.assets.some(asset => asset?.name === zip && asset.state === 'uploaded'
      && Number.isSafeInteger(asset.size) && asset.size > 0)
    if (uploaded) latest = version
  }
  return latest
}

// Only the panel calls this. Automatic checks share one daily result across
// profiles and windows. A failed attempt also gets a cooldown for offline use.
export async function checkRelease(storage, manual = false) {
  const saved = await storage.get([preferenceKey, resultKey])
  const cached = saved[resultKey]
  if (!manual) {
    if (saved[preferenceKey] !== true) return null
    if (Number.isSafeInteger(cached?.checkedAt)) {
      const age = Date.now() - cached.checkedAt
      if (age >= 0 && age < day && (cached.version === null || versionParts(cached.version))) return cached
    }
  }
  let version = null
  try {
    const response = await fetch(feed, {
      credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
      cache: 'no-store', signal: AbortSignal.timeout(8000),
    })
    if (response.ok) version = latestZip(await response.json())
  } catch {
    // Timeouts and offline sessions leave the rest of the panel usable.
  }
  const result = { checkedAt: Date.now(), version }
  await storage.set({ [resultKey]: result })
  return result
}
