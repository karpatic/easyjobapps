import { extension_chat } from '../shared/extension_chat.js'
import { PROFILES_KEY, loadSharedPostData, mergePostData, scopedProfileStorageKey } from './profile_storage.js'
import { createChatRequestPayload, currentTextForTarget, normalizeChatResponse, selectedDocument } from './components/app/apply/chat_helpers.js'

async function readWorkspace(storage, profileId) {
  // Only the job posting is shared. Never use the active panel's unscoped userData.
  const [profiles, userData, documents, job] = await Promise.all([
    storage.get(PROFILES_KEY),
    storage.get(scopedProfileStorageKey(profileId, 'userData')),
    storage.get(scopedProfileStorageKey(profileId, 'postData')),
    loadSharedPostData(storage, {}, profileId),
  ])
  if (!Array.isArray(profiles) || !profiles.some(profile => profile?.id === profileId)
    || userData?.profileId !== profileId) return null
  return { userData, postData: mergePostData(job, documents, profileId) }
}

export async function telegramReply({ storage, profileId, message, messages = [], signal }) {
  if (typeof profileId !== 'string' || !profileId.trim() || typeof message !== 'string' || !message.trim()) {
    throw new Error('Select a profile and send a text message.')
  }
  const workspace = await readWorkspace(storage, profileId).catch(() => null)
  if (!workspace) throw new Error('Open Free Job Apps and check the linked profile.')
  const { userData, postData } = workspace
  const ai = globalThis.FreeJobModels.connection(userData)
  if (!ai.ready) throw new Error('Choose a server model or add an OpenAI API key in this profile’s Settings.')

  // Leave time to record a retry before Chrome's 30-second service worker fetch limit.
  const timeout = AbortSignal.timeout(25_000)
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
  let chat
  try {
    requestSignal.throwIfAborted()
    const payload = createChatRequestPayload({ userData, postData, message, messages })
    // Imported templates and editor state may contain arbitrary fields.
    for (const field of ['selectedResume', 'selectedCoverletter']) {
      const { title, text, tailorText } = payload.context[field]
      payload.context[field] = { title: typeof title === 'string' ? title : '', text, tailorText }
    }
    const response = await extension_chat({ ...payload, user_id: profileId }, { signal: requestSignal, telegram: true, userData })
    chat = normalizeChatResponse(response.data)
  } catch {
    // Do not expose storage exceptions, network errors or provider response bodies.
  }
  if (signal?.aborted) throw new DOMException('Chat request cancelled.', 'AbortError')
  if (timeout.aborted) throw new Error('The AI server took too long to respond.')
  if (!chat || chat.error || (!chat.reply && !chat.proposedUpdates.length)) {
    throw new Error(ai.local ? 'Check the selected AI server and model in Settings.' : 'Unable to get a reply from OpenAI. Check the API key and try again.')
  }
  return {
    reply: chat.reply || 'Review the proposed changes in Free Job Apps.',
    proposedUpdates: chat.proposedUpdates.map(update => ({
      ...update,
      ...(update.target === 'bio' ? {} : {
        documentId: String(selectedDocument(userData, update.target === 'resumeText' ? 'resume' : 'coverletter').id),
      }),
      currentText: currentTextForTarget({ userData, target: update.target }),
    })),
  }
}
