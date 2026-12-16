import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import {
  buildBioWithAssumptionCorrection,
  buildDocumentTextUpdate,
  createChatRequestPayload,
} from '../client/components/app/apply/chat_helpers.js'

const read = (file) => readFileSync(file, 'utf8')

const userData = {
  username: 'local',
  bio: [{ id: 1, text: 'Backend engineer who has led API migrations.' }],
  resumes: [
    {
      id: 7,
      title: 'Platform Resume',
      text: JSON.stringify({
        id: 7,
        title: 'Platform Resume',
        text: 'Built APIs and reduced deployment time by 35 percent.',
        tailorText: 'Emphasize platform reliability.',
        template: 'Expanded',
      }),
    },
  ],
  coverletters: [
    {
      id: 9,
      title: 'Platform Cover Letter',
      text: JSON.stringify({
        id: 9,
        title: 'Platform Cover Letter',
        text: 'I am excited to bring platform experience to your team.',
        tailorText: 'Keep it direct.',
        template: 'Compressed',
      }),
    },
  ],
  editorData: {
    resume: {
      id: 7,
      title: 'Platform Resume',
      text: 'Built APIs and reduced deployment time by 35 percent.',
      tailorText: 'Emphasize platform reliability.',
      template: 'Expanded',
    },
    coverletter: {
      id: 9,
      title: 'Platform Cover Letter',
      text: 'I am excited to bring platform experience to your team.',
      tailorText: 'Keep it direct.',
      template: 'Compressed',
    },
  },
}

const postData = {
  id: 42,
  company_id: 5,
  companyName: 'Acme Systems',
  jobTitle: 'Senior Platform Engineer',
  link: 'https://acme.example/jobs/42',
  text: 'We need a platform engineer with API, reliability, and deployment automation experience.',
  resumeText: 'Generated resume content for Acme.',
  coverletterText: 'Generated cover letter content for Acme.',
}

test('chat request payload includes local profile, selected documents, generated content, and job context', () => {
  const payload = createChatRequestPayload({
    message: 'Where am I strongest for this role?',
    messages: [
      { role: 'assistant', content: 'I can help with this application.' },
      { role: 'user', content: 'What should I emphasize?' },
    ],
    userData,
    postData,
  })

  assert.equal(payload.message, 'Where am I strongest for this role?')
  assert.deepEqual(payload.messages, [
    { role: 'assistant', content: 'I can help with this application.' },
    { role: 'user', content: 'What should I emphasize?' },
  ])
  assert.equal(payload.context.applicantBio, userData.bio[0].text)
  assert.equal(payload.context.selectedResume.text, userData.editorData.resume.text)
  assert.equal(payload.context.selectedCoverletter.text, userData.editorData.coverletter.text)
  assert.equal(payload.context.generatedResumeText, postData.resumeText)
  assert.equal(payload.context.generatedCoverletterText, postData.coverletterText)
  assert.equal(payload.context.currentJob.companyName, postData.companyName)
  assert.equal(payload.context.currentJob.jobTitle, postData.jobTitle)
  assert.equal(payload.context.currentJob.text, postData.text)
})

test('chat document proposal helper updates only the selected saved document text', () => {
  const update = buildDocumentTextUpdate({
    userData,
    type: 'resume',
    nextText: 'Built APIs, improved reliability, and owned deployment automation for platform teams.',
  })

  assert.equal(update.canApply, true)
  assert.equal(update.record.id, 7)
  assert.equal(update.nextEditorData.resume.text, 'Built APIs, improved reliability, and owned deployment automation for platform teams.')
  assert.equal(update.nextRecord.title, 'Platform Resume')
  assert.equal(JSON.parse(update.nextRecord.text).tailorText, 'Emphasize platform reliability.')
  assert.equal(JSON.parse(update.nextRecord.text).text, 'Built APIs, improved reliability, and owned deployment automation for platform teams.')
})

test('chat document proposal helper blocks transparent saves for unsaved selections', () => {
  const update = buildDocumentTextUpdate({
    userData: {
      ...userData,
      editorData: { ...userData.editorData, coverletter: { id: 'new', title: '', text: '' } },
    },
    type: 'coverletter',
    nextText: 'A stronger cover letter.',
  })

  assert.equal(update.canApply, false)
  assert.match(update.reason, /save a cover letter/i)
})

test('assumption corrections append or replace explicit application answers in bio text', () => {
  const appended = buildBioWithAssumptionCorrection({
    currentBio: 'Backend engineer.',
    question: 'Consent to receive text message updates about this job application',
    answer: 'No - I do not consent to receiving text messages',
  })

  assert.match(appended, /Backend engineer\./)
  assert.match(appended, /Application answer - Consent to receive text message updates/)
  assert.match(appended, /No - I do not consent to receiving text messages/)

  const replaced = buildBioWithAssumptionCorrection({
    currentBio: appended,
    question: 'Consent to receive text message updates about this job application',
    answer: 'Yes - I consent to receiving text messages',
  })

  assert.match(replaced, /Yes - I consent to receiving text messages/)
  assert.doesNotMatch(replaced, /No - I do not consent/)
})

test('side-panel source replaces Q/A with the connected Chat surface', () => {
  const applySource = read('client/components/app/App_Apply.js')
  const chatSource = read('client/components/app/apply/App_Apply_Tab_Chat.js')
  const popupSource = read('client/components/app/content_popup.js')
  const contentSource = read('client/components/content.js')
  const routerSource = read('client/router.js')
  const routesSource = read('shared/routes.js')

  assert.match(applySource, /App_Apply_Tab_Chat\.js/)
  assert.match(applySource, />\s*Chat\s*</)
  assert.doesNotMatch(applySource, />\s*Q\/A\s*</)
  assert.match(applySource, /setUserData=\{setUserData\}/)
  assert.match(applySource, /setPostData=\{setPostData\}/)
  assert.match(applySource, /onRegenerateDocument=\{handleGenerateDocument\}/)
  assert.match(routesSource, /\/extension_chat/)
  assert.match(routerSource, /status:\s*'success'[\s\S]*type:\s*'noGptKey'/)
  assert.match(chatSource, /routeForProfile\(payload,\s*['"]\/extension_chat['"]/)
  assert.match(chatSource, /loadProfileChatState/)
  assert.match(chatSource, /saveProfileChatState/)
  assert.match(chatSource, /__profileId = profileId/)
  assert.match(chatSource, /__profileSession = Number\.isInteger\(window\?\.profileSession\)/)
  assert.match(chatSource, /proposedUpdates/)
  assert.match(chatSource, /Apply Update/)
  assert.match(chatSource, /handleAssumptionReview/)
  assert.match(chatSource, /buildBioWithAssumptionCorrection/)
  assert.match(chatSource, /\/userinfo_update_single/)
  assert.match(chatSource, /applyAssumptionCorrection/)
  assert.match(popupSource, /reviewAssumption/)
  assert.match(popupSource, /handleTabClick\?\.\('chat'\)/)
  assert.match(contentSource, /applyAssumptionCorrection/)
  assert.doesNotMatch(chatSource, /localStorage\.setItem\(['"]questioninput/)
})

test('chat keeps suggested responses in a compact composer dropdown', () => {
  const chatSource = read('client/components/app/apply/App_Apply_Tab_Chat.js')
  const styleSource = read('client/style.css')

  assert.match(chatSource, /aria-label=["']Suggested responses["']/)
  assert.match(chatSource, /<select[\s\S]*value=\{suggestedResponse\}/)
  assert.match(chatSource, /setMessageInput\(event\.target\.value\)/)
  assert.match(chatSource, /className=["']chatConversation["']/)
  assert.doesNotMatch(chatSource, /chatEmpty__questions/)
  assert.doesNotMatch(chatSource, /chatPromptBar__quick/)
  assert.doesNotMatch(chatSource, /className=["']chatFollowups["']/)
  assert.match(styleSource, /\.chatConversation\s*\{[\s\S]*overflow-y:\s*auto/)
  assert.match(styleSource, /\.chatPromptBar\s*\{[\s\S]*flex:\s*0 0 auto/)
  assert.doesNotMatch(styleSource, /\.chatPromptBar\s*\{[^}]*position:\s*sticky/)
  assert.match(styleSource, /\.chatPromptBar select\s*\{[\s\S]*width:\s*min\(230px, 100%\)/)
})

test('suggested responses are action-oriented coaching prompts', () => {
  const chatSource = read('client/components/app/apply/App_Apply_Tab_Chat.js')

  assert.match(chatSource, /Please walk me through[\s\S]*asking me one question at a time[\s\S]*optimal resume and cover letter\./)
  assert.match(chatSource, /Please identify the most important job requirements and ask me for missing examples or evidence/)
  assert.match(chatSource, /Please help me turn my relevant experience into specific, measurable accomplishments/)
  assert.doesNotMatch(chatSource, /Where am I strongest|What information is missing from this application|localFollowUpQuestions|latestModelSuggestions/)
})

test('chat does not reserve persistent controls for document regeneration', () => {
  const chatSource = read('client/components/app/apply/App_Apply_Tab_Chat.js')
  const styleSource = read('client/style.css')

  assert.doesNotMatch(chatSource, />\s*Regenerate Resume\s*</)
  assert.doesNotMatch(chatSource, />\s*Regenerate Cover Letter\s*</)
  assert.doesNotMatch(chatSource, /chatHeader__actions/)
  assert.doesNotMatch(styleSource, /chatHeader__actions/)
})

test('chat omits loaded-job and application-context chrome', () => {
  const chatSource = read('client/components/app/apply/App_Apply_Tab_Chat.js')
  const styleSource = read('client/style.css')

  assert.doesNotMatch(chatSource, /Loaded role|Load a job posting for tailored guidance\./)
  assert.doesNotMatch(chatSource, /chatContext/)
  assert.doesNotMatch(styleSource, /\.chatContext/)
  assert.doesNotMatch(styleSource, /\.chatHeader p/)
})

test('chat reset clears conversation state and the UI stays compact', () => {
  const chatSource = read('client/components/app/apply/App_Apply_Tab_Chat.js')
  const styleSource = read('client/style.css')

  assert.match(chatSource, /const clearLocalConversation = \(\) => \{[\s\S]*setMessages\(\[\]\)[\s\S]*setPendingUpdates\(\[\]\)[\s\S]*setStatus\(\{ type: 'idle', message: '' \}\)/)
  assert.match(chatSource, /const resetConversation = async \(\) => \{/)
  assert.match(chatSource, /aria-label=["']Reset conversation["']/)
  assert.doesNotMatch(chatSource, /chatPill--ready|chatPill--warn/)
  assert.match(styleSource, /\.chatPanel \*\s*\{[^}]*font-size:\s*13px/)
  assert.match(styleSource, /\.chatHeader h2\s*\{[^}]*font-size:\s*14px/)
  assert.match(styleSource, /\.chatHeader__reset\s*\{[^}]*min-height:\s*24px/)
  assert.match(styleSource, /\.chatPromptBar__send,[\s\S]*\.chatProposal__apply\s*\{[^}]*background:\s*#218838/)
  assert.match(styleSource, /\.chatConversation\s*\{[^}]*min-height:\s*240px/)
  assert.doesNotMatch(styleSource, /\.chatConversation\s*\{[^}]*background:/)
  assert.match(styleSource, /\.chatPromptBar__composer textarea\s*\{[^}]*height:\s*36px/)
})

test('chat shows compact unlink and copy-link controls for Telegram relay state', () => {
  const chatSource = read('client/components/app/apply/App_Apply_Tab_Chat.js')
  const styleSource = read('client/style.css')
  const renderSource = chatSource.split('return (\n    <section className="chatPanel"')[1]

  assert.match(chatSource, /const \[telegramLink, setTelegramLink\] = useState\(''\)/)
  assert.match(chatSource, /const \[telegramCopyStatus, setTelegramCopyStatus\] = useState\('idle'\)/)
  assert.match(chatSource, /const copyTelegramLink = async \(\) => \{/)
  assert.match(chatSource, /navigator\?\.clipboard\?\.writeText\(telegramLink\)/)
  assert.match(chatSource, /setTelegramCopyStatus\('success'\)/)
  assert.match(chatSource, /setTelegramCopyStatus\('error'\)/)
  assert.match(chatSource, /const canShareTelegramLink = Boolean\(telegramLink\) && !telegramLinked/)
  assert.match(renderSource, /canShareTelegramLink[\s\S]*Copy link/)
  assert.match(renderSource, /telegramLinked[\s\S]*Unlink Telegram/)
  assert.match(renderSource, /aria-label=["']Copy Telegram link["']/)
  assert.match(renderSource, /aria-label=["']Unlink Telegram["']/)
  assert.match(renderSource, /role=["']status["'][\s\S]*aria-live=["']polite["']/)
  assert.match(renderSource, /telegramCopyStatus === 'error'[\s\S]*value=\{telegramLink\}[\s\S]*readOnly/)
  assert.doesNotMatch(renderSource, /\{relayId\}|\{pendingTelegramRelayId\}/)
  assert.doesNotMatch(chatSource, /console\.(?:log|info|warn|error)\([^)]*telegramLink/)
  assert.match(styleSource, /\.chatRelayControls\s*\{[\s\S]*display:\s*flex/)
  assert.match(styleSource, /\.chatRelayControls__button\s*\{[\s\S]*min-height:\s*24px/)
  assert.match(styleSource, /\.chatRelayControls__copyStatus\s*\{[\s\S]*font-size:\s*11px/)
  assert.match(styleSource, /\.chatRelayControls__fallback\s*\{[\s\S]*font-size:\s*11px/)
})

test('chat opens and stores a copyable Telegram link while waiting for confirmed start', () => {
  const chatSource = read('client/components/app/apply/App_Apply_Tab_Chat.js')
  const enableSource = chatSource
    .split('const enableTelegramRelay = async () => {')[1]
    ?.split('const unlinkTelegramRelay = async () => {')[0]
  const markLinkedSource = chatSource
    .split('const markTelegramLinked = useCallback(')[1]
    ?.split('const applyRelayStatus = useCallback')[0]

  assert.ok(enableSource)
  assert.ok(markLinkedSource)
  assert.match(enableSource, /setTelegramLink\(linkResult\.link\)/)
  assert.match(enableSource, /window\.open\(linkResult\.link,\s*['_"]_blank['_"],\s*['_"]noopener['_"]\)/)
  assert.match(enableSource, /setStatus\(\{ type: 'linking', message: 'Open Telegram and tap Start\. Waiting for Telegram \/start\.' \}\)/)
  assert.match(enableSource, /applyRelayStatus\(linkResult, linkRelayId, \{ waiting: true \}\)/)
  assert.match(markLinkedSource, /setTelegramLink\(''\)/)
  assert.match(markLinkedSource, /setTelegramCopyStatus\('idle'\)/)
})

test('chat relay polling is coordinator-gated across link, cancel, unlink, and reset transitions', () => {
  const chatSource = read('client/components/app/apply/App_Apply_Tab_Chat.js')
  const syncSource = chatSource
    .split('const syncRelayHistory = useCallback(async')[1]
    ?.split('useEffect(() => {')[0]
  const enableSource = chatSource
    .split('const enableTelegramRelay = async () => {')[1]
    ?.split('const saveTelegramRelayId = async')[0]
  const cancelSource = chatSource
    .split('const cancelPendingTelegramLink = async () => {')[1]
    ?.split('const unlinkTelegramRelay = async () => {')[0]
  const unlinkSource = chatSource
    .split('const unlinkTelegramRelay = async () => {')[1]
    ?.split('const updateProposalText =')[0]
  const resetSource = chatSource
    .split('const resetConversation = async () => {')[1]
    ?.split('const hasLocalConversation =')[0]

  assert.ok(syncSource)
  assert.ok(enableSource)
  assert.ok(cancelSource)
  assert.ok(unlinkSource)
  assert.ok(resetSource)
  assert.match(chatSource, /createRelaySynchronizationCoordinator/)
  assert.match(chatSource, /const relaySyncCoordinatorRef = useRef\(null\)/)
  assert.match(chatSource, /const relayTransitionInFlightRef = useRef\(false\)/)
  assert.match(chatSource, /relaySyncCoordinatorRef\.current = createRelaySynchronizationCoordinator\(\)/)
  assert.match(syncSource, /poll && relayTransitionInFlightRef\.current/)
  assert.match(syncSource, /relaySyncCoordinatorRef\.current\.runSync/)
  assert.match(syncSource, /poll,/)
  assert.match(enableSource, /const linkTransition = beginRelayTransition\(\)/)
  assert.match(enableSource, /await linkTransition\.ready[\s\S]*relayClient\.link/)
  assert.match(enableSource, /linkTransition\.finish\(\)/)
  assert.match(enableSource, /linkTransition\.fail\(\)/)
  assert.match(cancelSource, /const cancelTransition = beginRelayTransition\(\)/)
  assert.match(cancelSource, /await cancelTransition\.ready[\s\S]*relayClient\.unlink/)
  assert.match(cancelSource, /cancelTransition\.finish\(\)/)
  assert.match(cancelSource, /cancelTransition\.fail\(\)/)
  assert.match(unlinkSource, /const unlinkTransition = beginRelayTransition\(\)/)
  assert.match(unlinkSource, /await unlinkTransition\.ready[\s\S]*relayClient\.unlink/)
  assert.match(unlinkSource, /unlinkTransition\.finish\(\)/)
  assert.match(unlinkSource, /unlinkTransition\.fail\(\)/)
  assert.match(resetSource, /const resetTransition = beginRelayTransition\(\)/)
  assert.match(resetSource, /await resetTransition\.ready[\s\S]*relayClient\.reset/)
  assert.match(resetSource, /resetTransition\.finish\(\)/)
  assert.match(resetSource, /resetTransition\.fail\(\)/)
  assert.match(enableSource, /syncRelayHistory\(\{ relayId: linkRelayId, waiting: true \}\)/)
  assert.match(unlinkSource, /syncRelayHistory\(\{ relayId: unlinkRelayId, waiting: true, quiet: true \}\)/)
  assert.match(chatSource, /window\.setInterval\(pollRelayHistory/)
  assert.match(chatSource, /window\.setInterval\(pollPendingTelegramLink/)
})

test('pending relay polling cannot overwrite transactional status banners', () => {
  const chatSource = read('client/components/app/apply/App_Apply_Tab_Chat.js')
  const applyStatusSource = chatSource
    .split('const applyRelayStatus = useCallback(')[1]
    ?.split('useEffect(() => {')[0]
  const syncSource = chatSource
    .split('const syncRelayHistory = useCallback(async')[1]
    ?.split('useEffect(() => {')[0]
  const processQueuedReplySource = chatSource
    .split('const processTelegramMessage = async () => {')[1]
    ?.split('processTelegramMessage()')[0]

  assert.ok(applyStatusSource)
  assert.ok(syncSource)
  assert.ok(processQueuedReplySource)
  assert.match(chatSource, /guardRelayStatusUpdate/)
  assert.match(applyStatusSource, /preserveTransactional: waiting/)
  assert.match(syncSource, /guardRelayStatusUpdate\([\s\S]*preserveTransactional: waiting/)
  assert.match(chatSource, /transactional: true/)
  assert.match(chatSource, /isRelayTransactionBusy\(\)/)
  assert.match(chatSource, /await syncRelayEvents\(\[userMessage, reply\.relayAssistantMessage\]\)/)
  assert.match(chatSource, /createTelegramQueuedReplyOutbox/)
  assert.match(chatSource, /telegramQueuedReplyOutboxRef = useRef\(null\)/)
  assert.match(chatSource, /pendingReply = telegramQueuedReplyOutboxRef\.current\.remember/)
  assert.match(chatSource, /await syncRelayEvents\(\[pendingReply\.relayAssistantMessage\]\)/)
  assert.match(chatSource, /reconcileTelegramQueuedReplyOutbox/)
  assert.match(chatSource, /reconciliation\.action === 'finalize'/)
  assert.ok(processQueuedReplySource.indexOf('const relayOperation = await syncRelayEvents([pendingReply.relayAssistantMessage])') < processQueuedReplySource.indexOf('if (!telegramQueuedReplyOutboxRef.current.clear(replyTo)) return'))
  assert.ok(processQueuedReplySource.indexOf('if (!telegramQueuedReplyOutboxRef.current.clear(replyTo)) return') < processQueuedReplySource.indexOf('setMessages((current) => mergeRelayMessages(current, [pendingReply.assistantMessage]))'))
  assert.ok(processQueuedReplySource.indexOf('setMessages((current) => mergeRelayMessages(current, [pendingReply.assistantMessage]))') < processQueuedReplySource.indexOf('finishAssistantTurn({ proposedUpdates: pendingReply.proposedUpdates })'))
  assert.match(chatSource, /telegramQueuedReplyOutboxRef\.current\.clear\(replyTo\)/)
  assert.match(chatSource, /if \(acknowledgedTelegramReply\) setTelegramQueueVersion/)
  assert.doesNotMatch(chatSource, /processedTelegramReply/)
  assert.doesNotMatch(applyStatusSource, /if \(!quiet\) setStatus\(\{ type: 'linking'/)
})

test('successful Telegram unlink boundaries clear queued reply retry state after server confirmation', () => {
  const chatSource = read('client/components/app/apply/App_Apply_Tab_Chat.js')
  const cancelSource = chatSource
    .split('const cancelPendingTelegramLink = async () => {')[1]
    ?.split('const unlinkTelegramRelay = async () => {')[0]
  const unlinkSource = chatSource
    .split('const unlinkTelegramRelay = async () => {')[1]
    ?.split('const updateProposalText =')[0]
  const clearRetryStateSource = chatSource
    .split('const clearTelegramQueuedReplyRetryState = useCallback(')[1]
    ?.split('const suggestedResponses =')[0]

  assert.ok(cancelSource)
  assert.ok(unlinkSource)
  assert.ok(clearRetryStateSource)
  assert.match(chatSource, /clearTelegramQueuedReplyBoundaryState/)
  assert.match(clearRetryStateSource, /telegramQueuedReplyOutboxRef\.current/)
  assert.match(clearRetryStateSource, /processingReplyRef: processingTelegramReplyRef/)
  assert.match(clearRetryStateSource, /missingKeyMessageRef: missingKeyTelegramMessageRef/)
  assert.match(clearRetryStateSource, /setTelegramQueueVersion/)
  assert.ok(cancelSource.indexOf('await relayClient.unlink({ relayId: cancelledRelayId })') < cancelSource.indexOf('clearTelegramQueuedReplyRetryState()'))
  assert.ok(cancelSource.indexOf('clearTelegramQueuedReplyRetryState()') < cancelSource.indexOf('cancelTransition.finish()'))
  assert.ok(unlinkSource.indexOf('await relayClient.unlink({ relayId })') < unlinkSource.indexOf('clearTelegramQueuedReplyRetryState()'))
  assert.ok(unlinkSource.indexOf('clearTelegramQueuedReplyRetryState()') < unlinkSource.indexOf('unlinkTransition.finish()'))
  assert.ok(unlinkSource.indexOf('clearTelegramQueuedReplyRetryState()') < unlinkSource.indexOf('setPendingTelegramRelayId(unlinkRelayId)'))
  assert.doesNotMatch(cancelSource.split('catch (error)')[1] || '', /clearTelegramQueuedReplyRetryState/)
  assert.doesNotMatch(unlinkSource.split('catch (error)')[1] || '', /clearTelegramQueuedReplyRetryState/)
})

test('chat can cancel a pending Telegram link without globally disabling browser chat', () => {
  const chatSource = read('client/components/app/apply/App_Apply_Tab_Chat.js')
  const renderSource = chatSource.split('return (\n    <section className="chatPanel"')[1]
  const cancelSource = chatSource
    .split('const cancelPendingTelegramLink = async () => {')[1]
    ?.split('const unlinkTelegramRelay = async () => {')[0]

  assert.ok(cancelSource)
  assert.match(chatSource, /const pendingTelegramLink = Boolean\(pendingTelegramRelayId\) && !telegramLinked/)
  assert.match(chatSource, /status\.type === 'linking' && !pendingTelegramLink/)
  assert.doesNotMatch(chatSource, /const busy = \[[^\]]*'linking'/)
  assert.match(cancelSource, /relayClient\.unlink\(\{ relayId: cancelledRelayId \}\)/)
  assert.match(cancelSource, /const cancelledRelayId = pendingTelegramRelayId/)
  assert.ok(cancelSource.indexOf("setPendingTelegramRelayId('')") < cancelSource.indexOf('await relayClient.unlink'))
  assert.ok(cancelSource.indexOf("setTelegramLink('')") < cancelSource.indexOf('await relayClient.unlink'))
  assert.match(cancelSource, /setPendingTelegramRelayId\(''\)/)
  assert.match(cancelSource, /setTelegramLink\(''\)/)
  assert.match(cancelSource, /setChatMode\(CHAT_MODE_BROWSER\)/)
  assert.match(cancelSource, /setStatus\(\{ type: 'success', message: 'Telegram link cancelled\. Browser-only chat is ready\.' \}\)/)
  assert.match(cancelSource, /Generate a fresh link or check Telegram state/)
  assert.doesNotMatch(cancelSource, /saveTelegramRelayId|window\.open|syncRelayHistory\(\{ relayId: pendingTelegramRelayId|setTelegramLink\(unlinkResult\.link/)
  assert.match(renderSource, /pendingTelegramLink[\s\S]*Cancel link/)
  assert.match(renderSource, /aria-label=["']Cancel Telegram link["']/)
})
