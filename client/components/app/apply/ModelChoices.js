import React from 'react'
import '../../../../shared/model_choices.js'

const { settings, defaultModel } = globalThis.FreeJobModels
const tasks = {
  jobs: 'Job extraction', forms: 'Form answers', docs: 'Document generation',
  chat: 'Chat and Telegram', assist: 'Recovery and issue drafts',
}

export function modelDraft(models, local) {
  const saved = settings(models || {}, local)
  return { text: saved?.order.join('\n') || (local ? '' : defaultModel), primary: saved?.primary || {} }
}

export function modelSettings({ text, primary }, local) {
  return settings({ order: text.split(/[\s,]+/).filter(Boolean), primary }, local)
}

export default function ModelChoices({ draft, choices, onChange, local }) {
  const field = { display: 'block', width: '100%', boxSizing: 'border-box', padding: 5, marginTop: 3, fontSize: 14 }
  return (
    <details open={local || undefined} style={{ marginBottom: '1em' }}>
      <summary><b>{local ? 'Local models' : 'OpenAI models'}</b><u style={{ float: 'right', fontSize: 16 }}>{local ? '' : choices ? 'Edit' : 'Check IDs'}</u></summary>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 10, marginTop: 8, fontSize: 14 }}>
        Enter up to five model IDs, one per line. Each task tries its selected model first, then the others in list order.{!local && ' Retries may cost extra.'}
        <label style={{ fontSize: 14 }}>Model priority
          <textarea style={field} spellCheck={false} value={draft.text} placeholder={local ? 'Model ID' : defaultModel}
            onChange={e => onChange({ ...draft, text: e.target.value })} />
        </label>
        {choices && (!local || choices.order.length > 1) && Object.entries(tasks).map(([task, label]) => (
          <label key={task} style={{ fontSize: 14 }}>{label}
            <select style={field} value={choices.primary[task] || ''}
              onChange={e => onChange({ ...draft, primary: { ...draft.primary, [task]: e.target.value } })}>
              <option value="">Default ({choices.order[0]})</option>
              {choices.order.map(id => <option key={id}>{id}</option>)}
            </select>
          </label>
        ))}
        Choose Save below to apply changes to this profile.
      </div>
      {!choices && (!local || draft.text) && <div role="alert" style={{ fontSize: 14, color: '#9b2626' }}>Enter one to five distinct model IDs. Leave out URLs and keys.</div>}
    </details>
  )
}
