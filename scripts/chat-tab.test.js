import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import { transformFileSync } from '@babel/core'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server.js'
import { publicState } from '../client/telegram_runtime.js'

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

// Render the production JSX in isolation. No provider or browser connection is needed.
const component = new URL('../client/components/app/apply/TelegramChat.js', import.meta.url)
const telegramUi = {}
runInNewContext(transformFileSync(component.pathname).code, { require: createRequire(component), exports: telegramUi })
const renderBot = (telegram, hasOpenAiKey = true) => renderToStaticMarkup(
  React.createElement(telegramUi.default, { telegram, hasOpenAiKey }),
)

test('personal bot setup uses a masked input without echoing a token', () => {
  const html = renderBot({ phase: 'off', token: 'fake-token-for-rendering' }, false)
  assert.match(html, /https:\/\/t\.me\/BotFather/)
  assert.match(html, /\/newbot/)
  assert.match(html, /type="password"/)
  assert.match(html, /autoComplete="off"/)
  assert.match(html, /Connect/)
  assert.match(html, /OpenAI API key in Settings/)
  assert.doesNotMatch(html, /fake-token-for-rendering|<form|Disconnect|Open Telegram/)
})

test('Telegram pairing only exposes a valid short-lived private link while waiting for Start', () => {
  const link = 'https://t.me/example_bot?start=' + 'a'.repeat(32)
  const html = renderBot({ phase: 'pairing', username: 'example_bot', link })
  assert.ok(html.includes('href="' + link + '"'))
  assert.match(html, /noopener noreferrer/)
  assert.match(html, /Copy link/)
  assert.match(html, /10 minutes/)
  assert.match(html, /Cancel pairing/)
  assert.doesNotMatch(html, /type="password"/)

  for (const invalid of ['https://t.me.example.com/a?start=foo', 'javascript:alert(1)', link + '&bad=1']) {
    const invalidHtml = renderBot({ phase: 'pairing', link: invalid })
    assert.doesNotMatch(invalidHtml, /href=|Copy link/)
    assert.match(invalidHtml, /Cancel pairing/)
  }
  assert.doesNotMatch(renderBot({ phase: 'connected', link }), /\?start=|Copy link|type="password"/)
})

test('paired bot controls respect worker state and keep recovery available', () => {
  const active = renderBot({ phase: 'connected', username: 'example_bot', busy: true })
  assert.match(active, /@example_bot/)
  assert.match(active, /Preparing a Telegram reply/)
  assert.match(active, />Pause</)
  assert.match(active, /Disconnect/)
  assert.match(renderBot({ phase: 'paused' }), />Resume</)
  const error = renderBot({ phase: 'error', error: 'Example error' })
  assert.match(error, /role="alert">Example error/)
  assert.match(error, />Retry</)
  assert.match(error, /Disconnect/)
})

test('a previously saved Mini App bot offers no personal pairing link or retry', () => {
  const html = renderBot(publicState({
    phase: 'pairing', username: 'EasyJobAppsBot', nonce: 'b'.repeat(32),
    messages: [], pendingUpdates: [], queue: [],
  }))
  assert.match(html, /role="alert">This bot runs the Free Job Apps Mini App/)
  assert.match(html, /Disconnect/)
  assert.doesNotMatch(html, /href=|Copy link|Open Telegram|>Retry<|>Resume<|>Pause<|API key in Settings/)
})

test('browser and Telegram chats keep separate histories, and only the worker communicates with Telegram', () => {
  const chat = read('client/components/app/apply/App_Apply_Tab_Chat.js')
  const telegram = read('client/components/app/apply/TelegramChat.js')
  assert.match(chat, /<ProfileChat key=\{profileId\}/)
  assert.match(chat, /telegramView \? telegram\.messages \|\| \[\] : messages/)
  assert.match(chat, /telegramView \? telegram\.pendingUpdates \|\| \[\] : pendingUpdates/)
  assert.match(chat, /saveProfileChatState\(storage, profileId, \{ messages, pendingUpdates, status \}\)/)
  assert.match(chat, /telegram\.run\('dismiss', \{ id \}\)/)
  assert.match(chat, /telegram\.run\('reset'\)/)
  assert.match(chat, /currentTextForTarget\(\{ userData, target: update.target \}\) !== update.currentText/)
  assert.match(telegram, /location\?\.protocol === 'chrome-extension:'/)
  assert.match(telegram, /telegramCommand\(profileId, 'status'\)/)
  assert.match(telegram, /chrome\.storage\.session\.get\(key\)/)
  assert.match(telegram, /chrome\.storage\.onChanged\.removeListener\(onChange\)/)
  assert.match(telegram, /tokenInput\.current\.value = ''\s+run\('connect', \{ token \}\)/)
  assert.doesNotMatch(telegram, /console\.|localStorage|\.storage\.\w+\.set\(/)
  assert.doesNotMatch(chat + telegram, /api\.telegram\.org|chatbot\.easyjobapps\.com|setInterval\(|syncRelayEvents/)
})
