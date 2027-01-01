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
  other: 'Application detail',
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

// A suggestion becomes an answer only after an explicit choice. The server
// decides which answers can be reused and which employer choices are valid.
export function answerFields(q, owner, h, index = null, paired = false) {
  const grouped = index !== null
  const suffix = grouped ? '-' + index : ''
  const choices = Array.isArray(q.choices) ? q.choices.filter(c => typeof c === 'string' && c.trim()) : []
  const suggestions = [...new Set([q.suggestion, ...(Array.isArray(q.suggestions) ? q.suggestions : [])])]
    .filter(c => typeof c === 'string' && c.trim() && (!choices.length || choices.includes(c)))
  const name = 'answer' + suffix
  const label = h(q.label || q.prompt)
  const scope = q.scope ?? (applicant.has(q.kind) ? 'Matching wording only' : '')
  const compact = choices.length >= 2 && choices.length <= 4 && choices.every(c => c.length <= 60)
  const controls = compact
    ? `<div class="answer-choices">${choices.map(c => `<label><input type="radio" name="${name}" value="${h(c)}"${grouped ? '' : ' required'}><span>${h(c)}</span></label>`).join('')}</div>`
    : choices.length
      ? `<select aria-label="${label}" name="${name}"${grouped ? '' : ' required'}><option value="">Select an answer</option>${choices.map(c => `<option>${h(c)}</option>`).join('')}</select>`
      : `<textarea rows="1" aria-label="${label}" name="${name}" placeholder="Your answer" autocomplete="off" maxlength="4096"${grouped ? '' : ' required'}></textarea>`
  const roles = Array.isArray(q.roles) ? q.roles : []
  const other = q.roleField === 'title' ? 'employer' : 'title'
  const hints = suggestions.length && !paired ? `<div class="answer-suggestions"><span>${h(q.source || 'Suggested')}</span>${suggestions.map(c => {
    const matches = [...new Set(roles.filter(r => r[q.roleField] === c).map(r => r[other]))]
    const context = matches.length ? ' · ' + matches.join(' / ') : ''
    return `<button type="button" data-suggestion="${h(c)}">Use ${h(c + context)}</button>`
  }).join('')}</div>` : ''
  return `<div class="answer-fields" data-question="${h(q.id)}"${paired ? ' data-role-field="'+h(q.roleField)+'"' : ''}>
    ${q.retry ? '<p>The form couldn’t use the previous answer. Check the format or choices and try again.</p>' : ''}
    ${hints && suggestions.length > 2 ? '<details><summary>Choose from '+suggestions.length+' suggestions</summary>'+hints+'</details>' : hints}
    ${controls}
    <div class="answer-scope">
      ${owner && scope ? `<label class="check"><input type="checkbox" name="remember${suffix}">Reuse · ${h(scope)}</label>` : '<span>This application only</span>'}
      ${grouped && compact ? '<button class="subtle" type="button" data-clear-answer hidden>Clear</button>' : ''}
    </div>
  </div>`
}

export function teamView({ h, button, submit, textarea, field, format }) {
  const btn = (action, label, key, type) => button('team-' + action, label, key, type)
  const hidden = (name, value) => '<input type="hidden" name="' + name + '" value="' + h(value) + '">'
  const title = (job) => h([job?.title, job?.company].filter(Boolean).join(' · ') || 'Application')
  function savedAnswers(team, uid) {
    if (!team?.saved?.length || !team.members.some(m => m.id === uid && m.role === 'owner')) return ''
    return `<section class="card reusable"><h2>Saved answers</h2>
      <p>Only for this profile. Changes apply to future questions.</p>
      ${team.saved.map(q => `<article>
        <h3>${h(q.label || q.prompt)}</h3>
        <strong class="lines">${h(q.answer)}</strong>
        <p>${h(q.scope === '' ? 'Unavailable for reuse' : q.scope ?? 'Matching wording only')}</p>
        ${q.label && q.label !== q.prompt ? `<details><summary>Original question</summary><p class="lines">${h(q.prompt)}</p></details>` : ''}
        <div class="row">${q.scope === '' ? btn('forget', 'Remove', q.id, 'subtle') : btn('edit-saved', 'Edit', q.id) + btn('forget', 'Stop reusing', q.id, 'subtle')}</div>
      </article>`).join('')}</section>`
  }

  function questionManagers(team, uid) {
    if (!Array.isArray(team.questionManagers)) return ''
    const owner = team.members.find(m => m.role === 'owner')
    const managers = team.members.filter(m => m.role === 'manager')
    if (!owner || !managers.length) return ''
    if (owner.id !== uid) {
      const active = team.questionManagers.includes(uid)
      if (!active && !team.questions.some(q => q.assignee === uid && q.answer == null &&
          applicant.has(q.kind) && team.jobs[q.job]?.status !== 'skipped')) return ''
      return `<section class="card"><h3>${active ? 'You handle personal questions for jobs you manage' : 'Personal questions'}</h3>
        <p>Your replies can go on that job’s employer form and won’t be reused for other jobs. Team decisions and requests for help stay within the team. Choose <strong>Ask ${h(owner.name)}</strong> to pass a question back.</p></section>`
    }
    return `<section class="card"><h3>Personal questions</h3>
      <p>Let a manager answer open personal questions and future employer questions for jobs they handle. Their answers can go on those forms. Team decisions and requests for help stay within the team.</p>
      ${managers.map(m => {
        const active = team.questionManagers.includes(m.id)
        return `<div class="line"><span>${h(m.name)} · ${active ? 'Answers for you' : 'You answer'}</span>
          ${active ? btn('take-back', 'Answer myself', m.id) : btn('delegate', 'Let ' + m.name + ' answer', m.id, 'primary')}</div>`
      }).join('')}
      <p>Alert settings and submission rights stay the same. Use <strong>Ask</strong> to pass a single question back.</p></section>`
  }

  function inbox(team, uid, snapshot, approval = () => '') {
    if (!team) return '<section class="card"><h2>Questions</h2><p>Connect and sync to see this profile’s questions.</p></section>'
    const mine = needsYou(team, uid)
    const jobs = new Map(), past = []
    for (const q of team.questions) {
      if (q.answer != null || team.jobs[q.job]?.status === 'skipped') past.push(q)
      else {
        if (!jobs.has(q.job)) jobs.set(q.job, [])
        jobs.get(q.job).push(q)
      }
    }
    let index = 0
    const groups = [...jobs].sort(([,a], [,b]) => Number(b.some(q => q.assignee === uid)) - Number(a.some(q => q.assignee === uid)))
    const cards = groups.map(([id, list]) => {
      const job = snapshot.applications[id]
      const { owner, manager } = details(team, id, uid)
      const other = uid === owner.id ? manager : owner
      const assigned = list.filter(q => q.assignee === uid)
      const employer = assigned.filter(q => q.roleField === 'employer')
      const roles = employer.length === 1 && assigned.filter(q => q.roleField === 'title').length === 1
        && Array.isArray(employer[0].roles) ? employer[0].roles : []
      return `<section class="card answer-job">
        <div class="row between"><h3>${title(job)}</h3>${job ? approval(id) : ''}</div>
        ${assigned.map(q => `<fieldset>
          <legend>${h(q.label || q.prompt)}</legend>
          ${q.label && q.label !== q.prompt ? `<p class="lines">${h(q.prompt)}</p>` : ''}
          ${roles.length && q === employer[0] ? `<label>Fill employer and job title together
            <select data-choose-role><option value="">Choose a role or type below</option>
            ${roles.map((role,i) => `<option value="${i+1}" data-employer="${h(role.employer)}" data-title="${h(role.title)}">${h(role.title)} · ${h(role.employer)} (${h(role.source)})</option>`).join('')}
            </select></label>` : ''}
          ${answerFields(q, uid === owner.id, h, index++, roles.length && ['title','employer'].includes(q.roleField))}
          ${q.canRedirect ? btn('redirect', 'Ask ' + other.name, q.id, 'subtle') : ''}
        </fieldset>`).join('')}
        ${list.filter(q => q.assignee !== uid).map(q =>
          `<article><strong>Waiting for ${h(team.members.find(m => m.id === q.assignee)?.name || 'a reply')}</strong><p class="lines">${h(q.prompt)}</p></article>`).join('')}
      </section>`
    }).join('')
    return `<div class="row between">
      <h2>${mine ? 'Needs you · ' + mine : 'Questions'}</h2>${button('page','Applications','Applications','small')}</div>
      ${questionManagers(team, uid)}
      ${mine ? `<form data-action="team-answers" class="inline-answer answer-batch stack" autocomplete="off">
        <p>Answer what you can. Leave the rest blank. The applicant and assigned manager can see replies. Auto-apply can resume when the missing answers are in.</p>
        ${cards}
        <div class="save-answers"><span role="status">Choose or enter an answer</span><button type="submit" class="primary" disabled>Save answers</button></div>
      </form>` : cards || '<p>You’re caught up.</p>'}
      ${savedAnswers(team, uid)}
      ${past.length ? `<section class="card"><details><summary>Answered or on hold · ${past.length}</summary>
        ${past.map(q => `<article><h3>${title(snapshot.applications[q.job])}</h3><p class="lines">${h(q.prompt)}</p>
          ${q.answer == null ? '<span class="tag">On hold</span>' : `<p class="answer lines">${h(q.answer)}</p>`}</article>`).join('')}
      </details></section>` : ''}`
  }

  function jobLine(team, job, uid, recorded, posting, delivery) {
    if (!team) return ''
    const { owner, manager, status, involved, open } = details(team, job, uid)
    const names = new Set(open.map((q) => team.members.find((m) => m.id === q.assignee)?.name).filter(Boolean))
    const state = recorded || (delivery && !open.length && status === 'review') ? '' : names.size && status === 'waiting' ? 'Waiting for ' + [...names].join(' and ') :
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
    if (action === 'team-edit-saved') {
      const q = team.saved?.find(entry => entry.id === key)
      if (!q || q.scope === '' || !team.members.some(m => m.id === uid && m.role === 'owner')) throw Error('Sync to see current saved answers.')
      const choices = Array.isArray(q.choices) && q.choices.length
        ? `<label>Your answer<select name="answer" required><option value="">Select an answer</option>${q.choices.map(c =>
            `<option value="${h(c)}"${q.answer === c ? ' selected' : ''}>${h(c)}</option>`).join('')}</select></label>` : ''
      return modal('Edit saved answer', `<form class="stack" data-action="team-edit-answer">
        ${hidden('id', q.id)}<h3>${h(q.label || q.prompt)}</h3>
        <p>${h(q.scope ?? 'Matching wording only')} · Future questions only</p>
        ${choices || textarea('Your answer', 'answer', q.answer, 'required maxlength="4096"')}${submit('Save changes')}</form>`)
    }
    if (action === 'team-reply') {
      const q = team.questions.find(entry => entry.id === key)
      if (!q || q.assignee !== uid || q.answer != null || team.jobs[q.job]?.status === 'skipped') throw Error('This question changed. Sync and reopen it.')
      const { owner } = details(team, q.job, uid)
      return modal('Answer question', `<form class="stack" data-action="team-answer">
        ${hidden('id', key)}<h3>${title(snapshot.applications[q.job])}</h3><p class="lines">${h(q.prompt)}</p>
        ${answerFields(q, uid === owner.id, h)}
        <p>The applicant and assigned manager can see your answer. Auto-apply can resume once all required answers are in.</p>
        ${submit('Save answer')}</form>`)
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
       <p>The assigned person can see previous answers. They handle application decisions, reviews and problems. ${Array.isArray(team.questionManagers) ? 'Choose who answers personal questions in Questions.' : 'Personal questions go to ' + h(owner.name) + '.'}</p>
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
      <p><strong>This link works once, for 10 minutes.</strong><br>Only the link expires. Once accepted, manager access continues until you revoke it.<br>Link expires ${h(format(expires * 1000))}. Cancel in Sharing.</p>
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
      ${enabled && p.role !== 'viewer' ? `<p>${auth.deliveryEnabled ? (alerts ? 'Bot alerts are on. Use Reply on a question alert while the question is open, or answer in Questions to keep your text out of Telegram.' : 'Bot alerts are off. Check Questions for updates.') : 'Bot delivery is off on this host.'}</p>` : ''}
      ${telegramAI(p, auth, inTelegram)}
      ${owner ? `<div class="share-telegram"><h3>Link another person</h3>
        <p>Send a private link to a manager who can help with applications. Inviting the applicant to take ownership still requires your approval.</p>
        <div class="row">${button('tg-create-manager','Invite a manager')}${button('tg-create-owner','Invite the applicant')}</div></div>
        ${pending.map((invite) => `<article>
          <small>${invite.role === 'owner' ? 'Applicant · new owner' : 'Manager'} · ${invite.direct ? 'Link available' : invite.proof ? 'Request received' : 'Waiting for request'}</small>
          ${invite.proof ? `<h3>${h(invite.name)}</h3><p>Compare this code with the person you invited in a separate conversation.</p>
          <strong class="proof">${h(invite.proof)}</strong>
          <p>${invite.role === 'owner' ? 'They become the owner. You stay as a manager without submission permission.' : 'They can edit and prepare applications. You stay the owner.'}</p>` : ''}
          <p>This invitation expires ${format(invite.expires * 1000)}. Accepted access continues until revoked.</p>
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
  return { invitationQR, inbox, savedAnswers, jobLine, show, managerLink, telegram, telegramLogin, updateRecipient }
}
