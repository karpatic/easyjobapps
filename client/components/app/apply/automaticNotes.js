import '../../../../shared/model_choices.js'

// Require the active panel and the saved profile to agree before sending or saving.
function settings(rows) {
  if (!Array.isArray(rows)) return null
  let value = rows[0]?.text ?? {}
  if (typeof value === 'string') {
    try { value = JSON.parse(value) } catch { return null }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  if (value.localAI != null && value.localAI.autoNotes !== true) return null
  return value
}

export async function updateAutomaticNotes({ profileId, profileSession, source, context }, current, route) {
  const profile = window.userData
  if (!current() || !settings(profile?.applySettings ?? [])) return
  const { connection } = globalThis.FreeJobModels
  const provider = connection(profile)
  if (!provider.ready) return
  const matches = user => {
    const ai = connection(user)
    return ai.ready && provider.local === ai.local && provider.base === ai.base && provider.key === ai.key
  }
  const read = async () => {
    const rows = await route({ profileId, profileSession }, '/userinfo_view/applysettings')
    const saved = settings(rows)
    if (!current() || !saved || !settings(window.userData?.applySettings ?? []) ||
        !matches(window.userData) || !matches({ ...profile, applySettings: rows })) return
    return { rows, saved }
  }

  const initial = await read()
  if (!initial) return
  const aiNotes = initial.saved.aiNotes || ''
  const update = await route({
    catalogAiNotes: true, aiNotes, profileId, profileSession, __aiProfile: profile,
    context: { source, ...context, applicantBio: profile.bio?.[0]?.text || '', selectedResume: profile.editorData?.resume || {} },
  }, '/extension_chat')
  if (!current() || typeof update?.aiNotes !== 'string' || update.aiNotes === aiNotes) return

  const latest = await read()
  if (!latest || (latest.saved.aiNotes || '') !== aiNotes) return
  const applySettings = { ...latest.saved, aiNotes: update.aiNotes }
  const saved = await route({ applysettings: applySettings, profileId, profileSession }, '/userinfo_update_single')
  if (saved && current() && matches(window.userData)) {
    window.userData = { ...window.userData, applySettings: [{ ...latest.rows[0], text: applySettings }] }
  }
}
