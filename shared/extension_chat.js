import { callChatGPT } from './gpt_call.js'

function parseChatJson(value) {
  if (!value) return {}
  if (typeof value === 'object') return value
  const trimmed = String(value).trim().replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```$/i, '').trim()
  try {
    return JSON.parse(trimmed)
  } catch (_error) {
    return { reply: String(value) }
  }
}

function normalizeChatArray(value, limit = 4) {
  if (!Array.isArray(value)) return []
  return value
    .filter((item) => typeof item === 'string' && item.trim())
    .map((item) => item.trim())
    .slice(0, limit)
}

function normalizeChatUpdates(value) {
  const validTargets = new Set(['bio', 'resumeText', 'coverletterText'])
  if (!Array.isArray(value)) return []
  return value
    .filter((item) => validTargets.has(item?.target) && typeof item?.replacement === 'string' && item.replacement.trim())
    .map((item) => ({
      target: item.target,
      title: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : item.target,
      rationale: typeof item.rationale === 'string' ? item.rationale.trim() : '',
      replacement: item.replacement,
    }))
    .slice(0, 3)
}

function normalizeChatActions(value) {
  const validActions = new Set(['regenerateResume', 'regenerateCoverletter'])
  if (!Array.isArray(value)) return []
  return value
    .filter((item) => validActions.has(item?.type))
    .map((item) => ({
      type: item.type,
      label: typeof item.label === 'string' && item.label.trim()
        ? item.label.trim()
        : item.type === 'regenerateResume' ? 'Regenerate Resume' : 'Regenerate Cover Letter',
      reason: typeof item.reason === 'string' ? item.reason.trim() : '',
    }))
    .slice(0, 2)
}

export async function extension_chat(body, { signal, telegram = false, userData } = {}) {
  const { message, messages = [], context = {}, user_id, oaikey } = body
  if (body.catalogAiNotes) {
    const raw = await callChatGPT([{ role: 'system', content: 'Return JSON only: {"aiNotes":"..."}. Update AI Internal Notes with short bullets of useful applicant information requested by this job/form but missing from the supplied applicant context. Preserve existing notes. Keep under 1200 words. Do not invent answers. For legal, identity, work authorization, demographic, salary, clearance, credential, certification, or education-date questions, only note that the applicant should confirm; do not treat notes as authority.' }, { role: 'user', content: `Current notes:\n${body.aiNotes || ''}\n\nJob/form context JSON:\n${JSON.stringify(context).slice(0, 30000)}` }], 'gpt-5.6-terra', 900, false, false, user_id, oaikey, signal, 'chat', userData)
    const parsed = parseChatJson(raw); return { status: 'success', data: { aiNotes: typeof parsed.aiNotes === 'string' ? parsed.aiNotes.trim().slice(0, 6000) : body.aiNotes || '' } }
  }
  const prompt = [
    {
      role: 'system',
      content: `
You are Chat inside Free Job Apps, a local-first job application assistant.

Use the supplied applicant profile, selected resume text, selected cover-letter text, generated document text, and current job posting to help this specific application.

Responsibilities:
- Answer questions about the applicant's qualifications using the supplied context.
- Ask targeted follow-up questions that would make this application stronger.
- When useful, propose reviewable updates to the applicant bio, selected resume source text, or selected cover-letter source text.
- If the user asks to regenerate the resume or cover letter, return a quick action instead of pretending that you saved or generated anything.

Rules:
- Do not invent credentials, employers, degrees, dates, certifications, or measurable outcomes.
- You may suggest wording that frames known experience more clearly.
- Never say that you applied, saved, changed, or overwrote profile data. The user must apply every change in the UI.
- Keep replies concise and practical for a narrow side panel.
- Return valid JSON only, with this shape:
{
  "reply": "short conversational answer",
  "followUpQuestions": ["1 to 3 targeted questions"],
  "proposedUpdates": [
    {
      "target": "bio | resumeText | coverletterText",
      "title": "short label",
      "rationale": "why this helps this application",
      "replacement": "full replacement text for that target"
    }
  ],
  "quickActions": [
    {
      "type": "regenerateResume | regenerateCoverletter",
      "label": "button label",
      "reason": "why this action helps"
    }
  ]
}
Only include proposedUpdates when the user asks for wording help or the next best step is clearly a text update.
${telegram
  ? 'This is a private Telegram conversation. Only reply is sent to the phone. Put any question directly in reply, one at a time. When proposing edits, tell the user to review them in Chat > Telegram in Chrome. Quick actions are unavailable here. For regeneration, direct the user to the browser.'
  : 'Always include followUpQuestions tailored to the current job when a job posting is available.'}
`,
    },
    {
      role: 'system',
      content: `Current application context as JSON:\n${JSON.stringify(context)}`,
    },
    {
      role: 'system',
      content: `Recent conversation as JSON:\n${JSON.stringify(messages)}`,
    },
    {
      role: 'user',
      content: message || 'Review this application and ask the highest value follow-up questions.',
    },
  ]

  const rawResponse = await callChatGPT(prompt, 'gpt-5.6-terra', 4096, false, false, user_id, oaikey, signal, 'chat', userData)
  if (!rawResponse) {
    return {
      status: 'success',
      data: {
        type: 'chatError',
        error: 'Chat could not get a reply. Check the AI provider and model in Settings.',
        reply: '',
        followUpQuestions: [],
        proposedUpdates: [],
        quickActions: [],
      },
    }
  }

  const parsed = parseChatJson(rawResponse) || {}
  return {
    status: 'success',
    data: {
      reply: typeof parsed.reply === 'string' ? parsed.reply.trim() : '',
      followUpQuestions: normalizeChatArray(parsed.followUpQuestions, 4),
      proposedUpdates: normalizeChatUpdates(parsed.proposedUpdates),
      quickActions: normalizeChatActions(parsed.quickActions),
    },
  }
}
