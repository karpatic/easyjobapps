// The host authorizes each action and returns a fresh view of this profile.
// Keep answers, invite proofs and assignment data out of the offline change log.
const categories = {
  history: 'Work history',
  eligibility: 'Work eligibility',
  salary: 'Salary',
  personal: 'Other personal detail',
  resume: 'Resume choice',
  decision: 'Application decision',
  stuck: 'Browser problem',
  review: 'Review',
  other: 'Auto-detect topic',
}
const applicant = new Set(['history', 'eligibility', 'salary', 'personal'])
const states = { waiting: 'Waiting', active: 'In progress', skipped: 'Skipped', review: 'Ready for review' }
const events = {
  interview: 'Interview invitation',
  review: 'Ready for review',
  stuck: 'Report a problem',
  skip: 'Skip application',
  resume: 'Resume application',
}

// A display hint only. The host re-checks its stored URL and reads the public
// listing by board and posting number. The client sends only the saved job ID.
export function canCheckPosting(url) {
  if (typeof url !== 'string' || /[\x00-\x20\x7f\\]/.test(url)) return false
  const parsed = /^https:\/\/([^/?#]+)(\/[^?#]*)(?:\?([^#]*))?(?:#.*)?$/i.exec(url)
  if (!parsed) return false
  const [, host, path, query = ''] = parsed
  if (query.split('&').length > 64) return false
  const params = new URLSearchParams(query)
  const single = (name) => params.getAll(name).length === 1 && params.get(name)
  const jobId = (value) => /^[1-9]\d{0,12}$/.test(value)
  if (/^(?:www\.)?storyblok\.com$/i.test(host))
    return /^\/job\/?$/.test(path) && jobId(single('gh_jid'))
  if (!/^(?:job-)?boards\.(?:eu\.)?greenhouse\.io$/i.test(host)) return false
  if (path === '/embed/job_app') return !!single('for') && /^[a-zA-Z0-9][\w-]{0,79}$/.test(single('for')) && jobId(single('token'))
  return /^\/[a-zA-Z0-9][\w-]{0,79}\/jobs\/[1-9]\d{0,12}\/?$/.test(path)
}

export function needsYou(team, uid) {
  return team?.questions.filter((q) => q.assignee === uid && q.answer == null && team.jobs[q.job]?.status !== 'skipped').length || 0
}
export function paused(team, job) {
  return ['waiting', 'skipped'].includes(team?.jobs[job]?.status)
}

function details(team, job, uid) {
  const owner = team.members.find((m) => m.role === 'owner')
  const found = team.jobs[job]
  const manager =
    team.members.find((m) => m.id === found?.manager) ||
    team.members.find((m) => m.id === uid && m.role === 'manager') ||
    (team.members.length === 2 && team.members.find((m) => m.role === 'manager')) ||
    owner
  const status = found?.status
  return {
    owner, manager, status,
    involved: [owner.id, manager.id].includes(uid),
    open: team.questions.filter((q) => q.job === job && q.answer == null),
  }
}

// Keep the private link on this device. A manager URL fits QR version 5-M
// (37 modules, byte mode, two 43-byte blocks, 24 check bytes per block).
function invitationQR(url, login = false) {
  const bytes = new TextEncoder().encode(url)
  if (bytes.length > 84) throw Error('Invitation too long for a QR code.')
  const data = [0x40 | (bytes.length >> 4)]
  let tail = bytes.length & 15
  for (const b of bytes) {
    data.push((tail << 4) | (b >> 4))
    tail = b & 15
  }
  data.push(tail << 4) // four terminator bits
  for (let i = 0; data.length < 86; i++) data.push(i % 2 ? 0x11 : 0xec)

  // QR Reed-Solomon generator for 24 check bytes, leading coefficient 1 omitted.
  const generator = [122,118,169,70,178,237,216,102,115,150,229,73,130,72,61,43,206,1,237,247,127,217,144,117]
  function block(input) {
    const parity = Array(24).fill(0)
    for (const value of input) {
      const factor = parity.shift() ^ value
      parity.push(0)
      generator.forEach((coefficient, index) => {
        let a = factor
        for (let b = coefficient; b; b >>= 1) {
          if (b & 1) parity[index] ^= a
          a = (a << 1) ^ (a & 128 ? 0x11d : 0)
        }
      })
    }
    return input.concat(parity)
  }
  const left = block(data.slice(0, 43)), right = block(data.slice(43))
  const stream = left.flatMap((value, i) => [value, right[i]])
  const matrix = Array.from({ length: 37 }, () => Array(37))
  for (let i = 0; i < 37; i++) matrix[i][6] = matrix[6][i] = !(i % 2)
  for (const [x, y] of [[3,3], [33,3], [3,33], [30,30]]) {
    const alignment = x === 30, radius = alignment ? 2 : 4
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (x + dx < 0 || x + dx > 36 || y + dy < 0 || y + dy > 36) continue
        const d = Math.max(Math.abs(dx), Math.abs(dy))
        matrix[y + dy][x + dx] = alignment ? d !== 1 : d !== 2 && d !== 4
      }
    }
  }
  // The two format strips encode level M with mask 0.
  const strip = [0,1,2,3,4,5,7,8]
  for (let i = 0; i < 15; i++) {
    const dark = Boolean(0x5412 & (1 << i))
    if (i < 8) matrix[strip[i]][8] = matrix[8][36 - i] = dark
    else matrix[8][strip[14 - i]] = matrix[22 + i][8] = dark
  }
  matrix[29][8] = true
  let bit = 0, up = true
  for (let col = 36; col > 0; col -= 2) {
    if (col === 6) col-- // skip the timing column
    for (let row = 0; row < 37; row++) {
      const y = up ? 36 - row : row
      for (const x of [col, col - 1]) {
        if (matrix[y][x] !== undefined) continue
        const dark = (stream[bit >> 3] ?? 0) >> (7 - bit % 8) & 1
        matrix[y][x] = dark ^ ((x + y) % 2 === 0)
        bit++
      }
    }
    up = !up
  }
  let path = ''
  matrix.forEach((row, y) => row.forEach((dark, x) => { if (dark) path += `M${x} ${y}h1v1h-1z` }))
  return `<svg role="img" aria-label="${login ? 'Scan to open Free Job Apps in Telegram' : 'Scan to open this manager invitation in Telegram'}" viewBox="-4 -4 45 45" shape-rendering="crispEdges">
    <rect x="-4" y="-4" width="45" height="45" fill="white"/><path d="${path}" fill="black"/></svg>`
}

export function teamView({ h, button, submit, textarea, field, format, answerOptions }) {
  const btn = (action, label, key, type) => button('team-' + action, label, key, type)
  const hidden = (name, value) => '<input type="hidden" name="' + name + '" value="' + h(value) + '">'
  const title = (job) => h([job?.title, job?.company].filter(Boolean).join(' · ') || 'Application')
  function question(q, team, uid, job) {
    const { owner, manager, status } = details(team, q.job, uid)
    const mine = q.assignee === uid
    const other = q.assignee === owner.id ? manager : owner
    const who = team.members.find((m) => m.id === q.assignee)
    const answered = q.answer != null
    const tag = answered ? 'Answered' : status === 'skipped' ? 'On hold' : mine ? 'Needs you' : 'Waiting for ' + (who?.name || 'a reply')
    return `<article class="question">
     <div class="row between"><small>${h(categories[q.kind])}</small><span class="tag ${!answered && mine && status !== 'skipped' ? 'attention' : ''}">${h(tag)}</span></div>
     <h3>${title(job)}</h3>${mine && !answered ? `<small>Question ${h(q.id.slice(0, 8).toUpperCase())}</small>` : ''}<p class="lines">${h(q.prompt)}</p>
     ${answered ? '<p class="answer lines">' + h(q.answer) + '</p>' : mine && status !== 'skipped' ?
       `<div class="row">${btn('reply', 'Answer', q.id, 'primary')}${q.canRedirect ? btn('redirect', 'Ask ' + other.name, q.id) : ''}</div>` : ''}
    </article>`
  }

  function inbox(team, uid, snapshot) {
    if (!team) return '<section class="card"><h2>Questions</h2><p>Connect and sync to see this profile’s questions.</p></section>'
    const mine = needsYou(team, uid)
    const sorted = team.questions.filter((q) => q.answer == null && team.jobs[q.job]?.status !== 'skipped')
      .sort((a, b) => Number(b.assignee === uid) - Number(a.assignee === uid))
    const previous = team.questions.filter((q) => q.answer != null || team.jobs[q.job]?.status === 'skipped')
    const view = (q) => question(q, team, uid, snapshot.applications[q.job])
    return `<section class="card"><div class="row between">
      <h2>${mine ? 'Needs you · ' + mine : 'Questions'}</h2>${button('page','Applications','Applications','small')}</div>
      ${sorted.map(view).join('') || '<p>You’re caught up. Ask a question from an application.</p>'}
    </section>
    ${team.saved?.length && team.members.some((m) => m.id === uid && m.role === 'owner') ?
      `<section class="card"><h2>Saved answers</h2><p>Only matching questions for this profile can reuse these answers. Removing one leaves past answers in place.</p>
      ${team.saved.map((q) => `<article><small>${h(categories[q.kind])}</small><h3 class="lines">${h(q.prompt)}</h3><p class="lines">${h(q.answer)}</p>${btn('forget', 'Stop reusing', q.id, 'danger')}</article>`).join('')}</section>` : ''}
    ${previous.length ? `<section class="card"><details><summary>Answered or on hold · ${previous.length}</summary>${previous.map(view).join('')}</details></section>` : ''}`
  }

  function jobLine(team, job, uid, recorded, posting) {
    if (!team) return ''
    const { owner, manager, status, involved, open } = details(team, job, uid)
    const names = new Set(open.map((q) => team.members.find((m) => m.id === q.assignee)?.name).filter(Boolean))
    const state = recorded ? '' : names.size && status === 'waiting' ? 'Waiting for ' + [...names].join(' and ') :
      status === 'waiting' && involved ? 'Waiting for help' : states[status]
    return `<div class="routing">
     <div class="row">${state ? '<span class="tag ' + (status === 'waiting' ? 'attention' : '') + '">' + h(state) + '</span>' : ''}
      ${status ? '<span>Handled by ' + h(manager.name) + '</span>' : ''}
      ${involved && team.jobs[job]?.interviewAt ? '<span class="tag attention">Interview update · ' + h(format(team.jobs[job].interviewAt * 1000)) + '</span>' : ''}
      ${open.length ? button('page', 'Questions · ' + open.length, 'Questions', 'subtle') : ''}
     </div>
     <div class="row">
       ${involved && status !== 'skipped' && !recorded && canCheckPosting(posting) ? btn('check-posting', 'Check posting for questions', job, 'primary') : ''}
       ${involved && status !== 'skipped' && !recorded ? btn('compose', 'Ask a question', job) : ''}
       ${uid === owner.id && team.members.length > 1 && !recorded ? btn('choose', 'Assign manager', job) : ''}
       ${involved ? btn('events', 'Update team', job) : ''}
     </div></div>`
  }

  function show(action, key, { team, uid, snapshot, modal }) {
    if (!team) throw Error('Sync to load the latest questions.')
    if (action === 'team-reply') {
      const q = team.questions.find((entry) => entry.id === key)
      if (!q || q.assignee !== uid || q.answer != null) throw Error('This question changed. Sync and reopen it.')
      const { owner } = details(team, q.job, uid)
      const options = answerOptions?.(q)
      return modal('Answer question', `<form class="stack" data-action="team-answer">
        ${hidden('id', key)}<h3>${title(snapshot.applications[q.job])}</h3><p class="lines">${h(q.prompt)}</p>
        ${options ? '' : textarea('Your answer','answer','','required autocomplete="off" maxlength="4096"')}
        ${uid === owner.id && applicant.has(q.kind) ? '<label class="check"><input type="checkbox" name="remember"> Reuse my answer for matching questions on this profile</label>' : ''}
        <p>The owner and assigned manager can see the answer. An approved Auto-apply search can continue once the required answers are in.</p>
        ${options ? `<div class="answer-entry">${options}</div>` : submit('Save answer')}</form>`)
    }
    const job = snapshot.applications[key]
    if (!job) throw Error('Check that the application is still on this profile.')
    const { owner, manager, status, open } = details(team, key, uid)
    const label = `<h3>${title(job)}</h3>${hidden('job', key)}${hidden('expectedManager', manager.id)}`
    if (action === 'team-compose') {
      const options = (personal) => Object.entries(categories)
        .filter(([kind]) => kind !== 'other' && applicant.has(kind) === personal)
        .map(([kind, name]) => `<option value="${kind}">${name}</option>`).join('')
      return modal('Ask a question', `<form class="stack" data-action="team-ask">${label}
        <label>Topic<select name="kind" required><option value="other">Auto-detect topic</option><optgroup label="Applicant · ${h(owner.name)}">${options(true)}</optgroup><optgroup label="Handling the application · ${h(manager.name)}">${options(false)}</optgroup></select></label>
        <p data-recipient role="status">Personal questions go to ${h(owner.name)}. Other questions go to ${h(manager.name)}.</p>
        ${textarea('Question','prompt','','required autocomplete="off" maxlength="1000"')}
        <p>Only this job waits for a reply. The owner and assigned manager can read the question and answer.</p>
        ${submit('Ask question')}</form>`)
    }
    if (action === 'team-choose') {
      return modal('Assign manager', `<form class="stack" data-action="team-assign">${label}
       <label>Who’s applying?<select name="manager">${team.members.map((m) => `<option value="${h(m.id)}" ${m.id === manager.id ? 'selected' : ''}>${h(m.name)} · ${m.role === 'owner' ? 'Owner' : 'Manager'}</option>`).join('')}</select></label>
       <p>The assigned person can see previous answers. They handle application decisions, reviews and problems. Personal questions go to ${h(owner.name)}.</p>
       ${submit('Save assignment')}</form>`)
    }
    if (action === 'team-events') {
      const submitted = Object.values(snapshot.submissions).some((r) => r.job === key)
      const choices = status === 'skipped' ? ['resume'] : submitted ? ['interview'] :
        [...(!open.length ? ['review'] : []), 'stuck', 'interview', 'skip']
      return modal('Update team', `<div class="stack">${label}
        <p>${status === 'skipped' ? 'Resume to put unanswered questions back in the queue.' :
          'Interviews go to the owner and the person applying. ' + (submitted ? '' : 'Reviews and problems go to ' + h(manager.name) + '. Skipping pauses any open questions.')}</p>
        ${choices.map((kind) => `<form data-action="team-event">${hidden('job',key)}${hidden('expectedManager',manager.id)}${hidden('kind',kind)}<button type="submit" class="${kind === 'skip' ? 'danger' : ''}">${events[kind]}</button></form>`).join('')}
      </div>`)
    }
  }

  function managerLink(url, expires) {
    const share = typeof globalThis.navigator?.share === 'function'
    return `<section class="manager-link">
      <p>Send privately. The first person to accept can edit your profile, read its history, download documents and prepare applications. They can’t submit them. You can revoke access, but downloaded copies remain.</p>
      <div class="manager-actions">
        ${button('copy-manager', 'Copy link', '', 'primary')}
        ${share ? button('share-manager', 'Share link') : ''}
      </div>
      <input id="manager-link" aria-label="One-time manager link" readonly autocomplete="off" spellcheck="false" value="${h(url)}">
      <figure>${invitationQR(url)}<figcaption>Scan to accept in Telegram</figcaption></figure>
      <p><strong>One use · 10 minutes</strong><br>Expires ${h(format(expires * 1000))}. Cancel in Sharing.</p>
    </section>`
  }

  function telegramAI(p, auth, inTelegram) {
    if (!inTelegram || !auth.deliveryEnabled || !p.telegram?.enabled || p.role === 'viewer' ||
        typeof p.telegram.aiConnected !== 'boolean') return ''
    return `<details class="stack">
      <summary>Telegram AI · ${p.telegram.aiConnected ? 'Connected' : 'Set up'}</summary>
      <p>The bot can answer questions about your account without sending saved records to AI. Use /personalize in your bot chat to preview an optional bio and skills summary. Your provider gets that summary only after you approve it. Use /personalize_off to stop. PDFs and replies to question alerts stay out of AI chat.</p>
      ${p.telegram.aiConnected ? `<p>Send your question as a new message to the bot. Use /clear to forget the last three exchanges. Use /chat_off to disconnect.</p>
        ${button('tg-ai-remove', 'Disconnect AI')}` :
        `<form class="stack" data-action="tg-ai-connect" autocomplete="off">
          ${field('API base URL', 'endpoint', '', 'type="url" placeholder="https://example.org/v1" required maxlength="400" autocapitalize="off" spellcheck="false"')}
          ${field('Model ID', 'model', '', 'required maxlength="160" autocapitalize="off" spellcheck="false"')}
          ${field('Personal API key', 'providerKey', '', 'type="password" required minlength="8" maxlength="1024" autocomplete="new-password"')}
          <p>Use an OpenAI-compatible provider. Your key stays encrypted on the host. This replaces any previous chat connection for your Telegram account. Only you can use it.</p>
          <label class="check"><input type="checkbox" name="consent" required> Send my ordinary bot messages and up to three recent exchanges to this provider. Usage may cost money. Telegram receives the conversation. The host clears temporary context after 30 minutes of inactivity.</label>
          ${submit('Connect AI chat')}
        </form>`}
    </details>`
  }

  function telegram(p, auth, inTelegram) {
    if (!auth?.telegramEnabled || p.mode !== 'hosted') return ''
    const { enabled, alerts, pending = [] } = p.telegram || {}
    const owner = p.role === 'owner'
    return `<section class="card telegram">
      <div class="row between"><h2>Telegram for ${h(p.name)}</h2><span class="tag">${enabled ? 'Connected' : 'Off'}</span></div>
      <p>${enabled ? 'You can open this profile in Telegram.' : 'Connect your Telegram account to open this profile in the Mini App.'}</p>
      ${auth.account.telegram ?
        `<div class="row">${auth.account.telegramOnly ? '' : !enabled && inTelegram ? '<p>Use the web app or extension to enable access again.</p>' : button(enabled ? 'tg-disable' : 'tg-enable', enabled ? 'Disconnect this profile' : 'Link my Telegram')}
        ${enabled && (auth.deliveryEnabled || alerts) && p.role !== 'viewer' ? button(alerts ? 'tg-mute' : 'tg-notify', alerts ? 'Mute bot alerts' : 'Turn on bot alerts') : ''}</div>` :
        !inTelegram ? button('telegram-code', 'Link my Telegram') : ''}
      ${enabled && p.role !== 'viewer' ? `<p>${auth.deliveryEnabled ? (alerts ? 'Bot alerts are on. Use Reply on a question alert within 24 hours, or answer in Questions to keep your text out of Telegram.' : 'Bot alerts are off. Check Questions for updates.') : 'Bot delivery is off on this host.'}</p>` : ''}
      ${telegramAI(p, auth, inTelegram)}
      ${owner ? `<div class="share-telegram"><h3>Link another person</h3>
        <p>Send a private link to a manager who can help with applications. Inviting the applicant to take ownership still requires your approval.</p>
        <div class="row">${button('tg-create-manager','Invite a manager')}${button('tg-create-owner','Invite the applicant')}</div></div>
        ${pending.map((invite) => `<article>
          <small>${invite.role === 'owner' ? 'Applicant · new owner' : 'Manager'} · ${invite.direct ? 'Link available' : invite.proof ? 'Request received' : 'Waiting for request'}</small>
          ${invite.proof ? `<h3>${h(invite.name)}</h3><p>Compare this code with the person you invited in a separate conversation.</p>
          <strong class="proof">${h(invite.proof)}</strong>
          <p>${invite.role === 'owner' ? 'They become the owner. You stay as a manager without submission permission.' : 'They can edit and prepare applications. You stay the owner.'}</p>` : ''}
          <p>Expires ${format(invite.expires * 1000)}</p>
          <div class="row">${invite.proof ? button('tg-approve','Approve link',invite.id,'primary') : ''}${button('tg-cancel',invite.proof ? 'Decline request' : 'Cancel invitation',invite.id)}</div>
        </article>`).join('')}` : ''}
      </section>`
  }

  function telegramLogin(firstVisit = false, canRegister = false) {
    if (firstVisit) {
      const intro = canRegister ? `<form class="stack" data-action="tg-register">
        <p>Choose a name others will recognize. Telegram will sign you in automatically next time.</p>
        ${field('Account name', 'name', '', 'required autocomplete="off" minlength="3" maxlength="48"')}
        ${submit('Create account')}</form>`
        : '<p>New applicants need approval to join. Helping someone? Ask them for a manager link or QR code and open it in Telegram.</p>'
      return intro + `<details class="join-telegram"><summary>Use an invitation or link an existing account</summary>
        <form data-action="telegram" class="stack">
          ${field('Link code', 'code', '', 'required autocomplete="off" maxlength="128" autocapitalize="off"')}
          <div data-invite-name hidden>${field('Your name (optional)', 'display', '', 'autocomplete="off" maxlength="48"')}</div>
          ${submit('Continue')}</form></details>`
    }
    return `<form data-action="telegram" class="stack"><p>Returning? Leave the code blank. If someone invited you, enter their Telegram invitation code. Have a web account here? Link it first with your own code.</p>
       ${field('Link code', 'code', '', 'autocomplete="off" maxlength="128" autocapitalize="off"')}
       <div data-invite-name hidden>${field('Your name (optional)', 'display', '', 'autocomplete="off" maxlength="48"')}<p>If this invitation creates an account, the person inviting you will see this name.</p></div>
       ${submit('Continue')}</form>
       <details class="join-telegram"><summary>Create a Free Job Apps account with Telegram</summary>
       <form class="stack" data-action="tg-register"><p>For preapproved Telegram users. Choose a name other people can recognize.</p>
         ${field('Account name', 'name', '', 'required autocomplete="off" minlength="3" maxlength="48"')}
         ${submit('Create account')}</form></details>`
  }

  function updateRecipient(select, team, uid) {
    const form = select.closest('form[data-action="team-ask"]')
    if (!form || !team) return
    const { owner, manager } = details(team, form.elements.job.value, uid)
    form.querySelector('[data-recipient]').textContent = select.value === 'other' ?
      'Personal questions go to ' + owner.name + '. Other questions go to ' + manager.name + '.' :
      'Goes to ' + (applicant.has(select.value) ? owner : manager).name
  }
  return { invitationQR, inbox, jobLine, show, managerLink, telegram, telegramLogin, updateRecipient }
}
