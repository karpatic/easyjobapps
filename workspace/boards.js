// This tab is a temporary view of one hosted profile. Only an explicit import
// goes through addJob and into the application's shared history.
export function publicLink(raw) {
  if (typeof raw !== 'string') return ''
  const value = raw.trim()
  if (!/^https:\/\/[a-z0-9.-]+(?:[/?#]|$)/i.test(value) ||
      /[\\\s\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value)) return ''
  try {
    const url = new URL(value)
    if (!/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(url.hostname) ||
        /\.(?:localhost|local|internal|lan|home|arpa)$/i.test(url.hostname) ||
        /\/(?:log[-_]?in|sign[-_]?in|auth|oauth2?|sso|reset[-_]?password)(?:\/|$)/i.test(decodeURIComponent(url.pathname))) return ''
    url.hash = ''
    for (const key of [...url.searchParams.keys()]) {
      if (/^(?:utm_.*|gclid|fbclid|gh_src|source|ref|referrer|trackingId)$/i.test(key)) url.searchParams.delete(key)
      if (/(?:token|secret|password|session|signature|auth|api[_-]?key)|^(?:code|key|pwd|pass|otp|email|user|login|sso|sig)$/i.test(key)) return ''
    }
    return url.href.length <= 2048 ? url.href : ''
  } catch {
    return ''
  }
}

function requireLink(value) {
  const link = publicLink(value)
  if (!link) throw Error('Use a public HTTPS link without sign-in details or private codes.')
  return link
}

const listings = (jobs) => jobs.map(({ title, company, location, url }) => ({ title, company, location, url: publicLink(url) }))
  .filter((job) => job.url)
const checkedAt = (seconds) => new Date(seconds * 1000).toLocaleString(undefined, {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
})

export function boardView({ h, button, submit, field, modal, notice }) {
  let view
  const btn = (action, label, key, type) => button('board-' + action, label, key, type)
  const keyField = (key) => `<input type="hidden" name="key" value="${h(key)}">`
  const link = (url, label) => `<a class="board-link" target="_blank" rel="noopener noreferrer" href="${h(url)}">${h(label)} ↗</a>`
  const urlAttrs = 'type="url" inputmode="url" placeholder="https://…" required maxlength="2048" autocomplete="off" spellcheck="false" autocapitalize="none"'
  const matches = (p) => view && p?.id === view.id && p.role === view.role
  const dialog = () => globalThis.document?.querySelector('#dialog')
  dialog()?.addEventListener('close', () => {
    if (!view || dialog().open) return
    delete view.preview
    delete view.manage
    delete view.confirmAuto
  })
  function clear() {
    view = undefined
    if (dialog()?.querySelector('.board-modal')) dialog().close()
  }
  function prefill(url) {
    if (!view?.boards || view.role === 'viewer') return false
    view.url = publicLink(url)
    return !!view.url
  }

  function results({ jobs, query, checked, failed }, hourly = false) {
    const status = failed ? 'Couldn’t check this board.' : jobs.length ?
      jobs.length + (jobs.length === 1 ? ' job found' : ' jobs found') : 'No jobs found. Try a different search.'
    return `<div class="board-results">${hourly ? '' : `<strong role="status">${status}</strong>
      <p>${query ? 'Filter · ' + h(query) : 'All jobs'} · ${h(checkedAt(checked))}</p>`}
      ${failed ? `<p>${jobs.length ? 'These matches are from a previous check.' : 'Open the board to browse jobs or try again later.'}</p>` : ''}
      ${jobs.map((job) => `<article class="row between">
        <div><h3>${link(job.url, job.title || 'View posting')}</h3>
        <p>${h([job.company, job.location].filter(Boolean).join(' · '))}</p></div>
        ${btn(hourly ? 'match' : 'import', 'Add to Applications', job.url)}
      </article>`).join('')}</div>`
  }

  const watchLimit = () => view.boards.filter((board) => board.watch).length >= 5
  function hourly(row, owner) {
    const watch = row.watch
    if (!watch) return owner ? `<details class="board-watch"><summary>Hourly checks</summary>
      ${watchLimit() ? '<p>Five boards are already checked hourly. Stop one to add another.</p>' : `
        <p>Check hourly using the filter above. The team sees matches. No applications are sent. Up to five boards per profile.</p>
        <button type="submit" name="watch" value="on">Start hourly checks</button>`}
    </details>` : ''
    const count = watch.jobs.length
    return `<details class="board-watch"><summary>Hourly · ${watch.checked ?
      `${watch.failed ? 'Check failed · ' : ''}${count}${count === 1 ? ' match' : ' matches'}
        <span>Last checked ${h(checkedAt(watch.checked))}</span>` : 'First check within an hour'}</summary>
      <p>${watch.query ? 'Filter · ' + h(watch.query) : 'All jobs'}<br>Next check within an hour. Matches are listings only.</p>
      ${owner ? btn('unwatch', 'Stop hourly checks', row.id) : ''}
      ${count || watch.failed ? results(watch, true) : ''}
    </details>`
  }

  function board(row, owner, editor) {
    const scan = view.scan?.id === row.id ? view.scan : null
    const host = new URL(row.url).hostname
    return `<article class="board-item">
      <div class="board-meta"><h3>${link(row.url, row.name)}</h3>
        ${owner ? btn('manage', 'Manage', row.id) : ''}
        <p>${h(host)}${owner && row.connected ? ' · Login saved' : ''}</p></div>
      ${!editor ? '' : !row.canScan ? '<p>Open this site to browse jobs. You can paste a posting link above.</p>' : `
        <form class="board-form" data-action="board-scan">${keyField(row.id)}
          ${field('Filter jobs (optional)', 'query', scan?.query ?? row.watch?.query, 'type="search" maxlength="160" placeholder="Job title or keyword" autocomplete="off"')}
          ${submit('Check for jobs')}
          ${!row.watch ? hourly(row, owner) : ''}
        </form>
        ${host.endsWith('.myworkdayjobs.com') ? '<p>Workday receives your search terms. Use job keywords only.</p>' : ''}
        ${row.watch ? hourly(row, owner) : ''}
        ${scan ? results(scan) : ''}`}
    </article>`
  }

  function modePanel(owner) {
    const auto = view.mode === 'auto'
    return `<section class="card boards">
      <div class="row between"><h2>Application mode</h2>
      ${owner ? `<div role="group" aria-label="Application mode" class="board-mode">
        ${auto ? btn('mode', 'Draft', 'draft') : '<span aria-current="true">Draft</span>'}
        ${auto ? '<span aria-current="true">Auto-send</span>' : btn('mode', 'Auto-send', 'auto')}
      </div>` : `<span class="tag">${auto ? 'Auto-send' : 'Draft'}</span>`}</div>
      <p>${auto ? 'Auto-send works only for eligible Recruitee jobs. The owner must review the job, choose a resume and confirm in Applications.' :
        'Draft is the default. Apply on the employer’s site. Only eligible Recruitee jobs support Auto-send.'}</p>
      <p>Adding a board or saving a job never sends an application.</p>
    </section>`
  }

  function show(p) {
    if (!matches(p) || !view.boards) {
      clear()
      return `<section class="card boards"><h2>Job boards</h2>${btn('load', 'Load job boards')}</section>`
    }
    const owner = p.role === 'owner'
    const editor = owner || p.role === 'manager'
    return `${editor ? `<section class="card boards board-paste">
      <div class="row between"><h2>Paste a job link</h2>${btn('help', 'Help', '', 'subtle')}</div>
      <form class="board-form" data-action="board-preview">
        ${field('Public posting URL for ' + p.name, 'url', view.url, urlAttrs)}${submit('Preview job')}
      </form>
      <p>Use a public link, including Workday. If the site blocks the preview, you can enter the details yourself.</p>
    </section>` : ''}${modePanel(owner)}
    <section class="card boards">
      <div class="row between"><h2>Saved boards</h2>${editor ? btn('new', '+ Add board') : ''}</div>
      ${view.boards.some((row) => row.watch) ? btn('load', 'Refresh hourly results', '', 'subtle') : ''}
      ${view.boards.map((row) => board(row, owner, editor)).join('') || `<p>${editor ?
        'Save a company’s careers page here to find jobs again.' : 'No boards saved yet.'}</p>`}
    </section>`
  }

  function help() {
    return modal('How to add a job', `<ol class="board-modal board-steps">
      <li><strong>Find a posting.</strong> Paste a public link and tap Preview job. Check for jobs also works on saved Greenhouse, Workday, Ashby, Lever and Recruitee boards.</li>
      <li><strong>Save the job.</strong> Check the title and company. Fill in missing details, then tap Add to Applications.</li>
      <li><strong>Review it in Applications.</strong> In Draft mode, apply on the employer’s site. With Auto-send, the owner confirms each eligible Recruitee job and resume before sending.</li>
    </ol>`)
  }

  function manage(row) {
    view.manage = row.id
    const privateAttrs = 'required type="password" autocomplete="off" autocapitalize="none" spellcheck="false"'
    return modal('Private board settings', `<div class="board-modal stack">
      <div><h3>${h(row.name)}</h3><p>Save a private login only for this exact site</p>
        <strong>${h(new URL(row.url).origin)}</strong></div>
      <form class="stack" data-action="board-credentials" method="post" autocomplete="off">
        ${keyField(row.id)}
        ${field('Username or email', 'username', '', privateAttrs + ' maxlength="512"')}
        ${field('Password', 'password', '', privateAttrs + ' maxlength="4096"')}
        <p>Only save a login if you trust this host. Logins are encrypted on the server and hidden from managers. The host can decrypt them. Saving a login does not sign you in. Searches use public listings.</p>
        ${submit(row.connected ? 'Replace private login' : 'Save private login')}
      </form>
      <div class="row">${row.connected ? btn('forget', 'Clear login', row.id, 'danger') : ''}${btn('remove', 'Remove board', row.id, 'danger')}</div>
    </div>`)
  }

  function preview(p, url, job) {
    view.preview = { url, text: typeof job?.text === 'string' ? job.text : '' }
    return modal(job ? 'Review job' : 'Enter job details', `<form class="board-modal stack" data-action="board-add">
      ${job ? '' : '<p>We couldn’t read the posting. Enter the details below to keep the link.</p>'}
      ${link(url, new URL(url).hostname)}
      ${field('Job title', 'title', job?.title, 'required maxlength="240"')}
      ${field('Company', 'company', job?.company, 'required maxlength="240"')}
      ${field('Location (optional)', 'location', job?.location, 'maxlength="240"')}
      ${view.preview.text ? `<details><summary>View posting text</summary><p class="lines">${h(view.preview.text)}</p></details>` : ''}
      <p>Everyone with access to <strong>${h(p.name)}</strong> can read this in Applications. Nothing will be submitted.</p>
      ${submit('Add to Applications')}</form>`)
  }

  async function run(action, data, p, call, addJob) {
    if (!p?.id || !['owner', 'manager', 'viewer'].includes(p.role)) throw Error('Choose a profile first.')
    if (action === 'board-load') {
      clear()
      view = { id: p.id, role: p.role }
    }
    if (!matches(p) || (!view.boards && action !== 'board-load')) throw Error('Reopen Job boards for the current profile.')
    const active = view
    const request = async (body) => {
      const progress = { preview: 'Reading the posting…', scan: 'Checking for jobs…' }[body.op]
      if (progress) notice(progress)
      try {
        return await call(body)
      } catch (error) {
        if (active === view && [401, 403].includes(error.status)) clear()
        throw error
      } finally {
        if (progress && active === view) notice('')
      }
    }
    const refresh = async (body, message) => {
      const result = await request(body)
      if (active !== view) return
      const boards = []
      for (const { id, name, url, connected, canScan, watch } of result.boards) {
        const safe = publicLink(url)
        if (!safe) continue
        const row = { id, name, url: safe, connected: p.role === 'owner' && connected, canScan }
        if (canScan && watch && p.role !== 'viewer') {
          const { query, checked, failed, jobs } = watch
          row.watch = { query, checked, failed, jobs: listings(jobs) }
        }
        boards.push(row)
      }
      view = { id: p.id, role: p.role, boards, mode: result.mode }
      if (message) {
        dialog()?.close()
        notice(message)
      }
    }
    if (action === 'board-load') return refresh({ op: 'list' })
    if (p.role === 'viewer') throw Error('This profile is read only.')
    const row = view.boards.find((entry) => entry.id === data.key)
    if (action === 'board-help') return help()
    if (action === 'board-preview') {
      const url = requireLink(data.url)
      let job
      try {
        job = await request({ op: 'preview', url })
      } catch (error) {
        if ([401, 403].includes(error.status)) throw error
      }
      if (active === view) {
        view.url = url
        return preview(p, url, job)
      }
      return
    }
    if (action === 'board-scan') {
      if (!row?.canScan) throw Error('Open the board to browse jobs on its site.')
      const query = (data.query || '').trim()
      if (query.length > 160) throw Error('Use a shorter search.')
      if (data.watch === 'on') {
        if (p.role !== 'owner') throw Error('Only the owner can start hourly checks.')
        if (row.watch) throw Error('Stop hourly checks first to change the filter.')
        if (watchLimit()) throw Error('Stop hourly checks on another board first.')
        return refresh({ op: 'watch', id: row.id, query }, 'Hourly checks started. First check within an hour.')
      }
      const scan = { id: row.id, query, jobs: [] }
      try {
        const { jobs } = await request({ op: 'scan', id: row.id, query })
        scan.jobs = listings(jobs)
      } catch (error) {
        if ([401, 403].includes(error.status)) throw error
        scan.failed = true
      }
      scan.checked = Math.floor(Date.now() / 1000)
      if (active === view) view.scan = scan
      return
    }
    if (['board-import', 'board-match', 'board-add'].includes(action)) {
      const job = action === 'board-import' ? view.scan?.jobs?.find((entry) => entry.url === data.key) :
        action === 'board-match' ? view.boards.flatMap((board) => board.watch?.jobs || []).find((entry) => entry.url === data.key) :
        view.preview && { ...view.preview, title: data.title.trim(), company: data.company.trim(), location: (data.location || '').trim() }
      if (!job) throw Error('Check the posting again.')
      if (!job.title || !job.company) {
        if (action !== 'board-add') return preview(p, job.url, job)
        throw Error('Enter a job title and company.')
      }
      await addJob({ text: '', ...job })
      if (active === view) clear()
      return
    }
    if (action === 'board-new') return modal('Add board', `<form class="stack board-modal" data-action="board-save">
      ${field('Board name', 'name', '', 'required maxlength="100" placeholder="Company name"')}
      ${field('Public careers page', 'url', '', urlAttrs)}
      <p>The team can see this link. Supported boards such as Workday and Recruitee offer Check for jobs. Other boards open on their own site.</p>
      ${submit('Save board')}</form>`)
    if (action === 'board-save') {
      if (!data.name.trim()) throw Error('Enter a board name.')
      return refresh({ op: 'save', name: data.name.trim(), url: requireLink(data.url) }, 'Board saved.')
    }
    if (p.role !== 'owner') throw Error('Only the profile owner can change board settings.')
    if (action === 'board-unwatch' && row?.watch)
      return refresh({ op: 'unwatch', id: row.id }, 'Hourly checks stopped.')
    if (action === 'board-mode' && data.key === 'draft') return refresh({ op: 'mode', mode: 'draft' }, 'Draft mode is on.')
    if (action === 'board-mode' && data.key === 'auto') {
      view.confirmAuto = true
      return modal('Allow Auto-send?', `<form class="board-modal stack" data-action="board-consent">
        <p>Only simple, eligible Recruitee applications can be sent through this connection. In Applications, you must review each job, select a resume and confirm before sending.</p>
        <p>Adding a board or saving a login never sends an application. For Workday and other sites, apply yourself.</p>
        <label class="check"><input type="checkbox" name="agree" required> I allow Auto-send for eligible, reviewed applications for ${h(p.name)}.</label>
        ${submit('Enable Auto-send')}</form>`)
    }
    if (action === 'board-consent' && view.confirmAuto && data.agree === 'on')
      return refresh({ op: 'mode', mode: 'auto' }, 'Auto-send preference saved.')
    if (!row) throw Error('Check the selected board and try again.')
    if (action === 'board-manage') return manage(row)
    if (view.manage !== row.id) throw Error('Open the private settings for this board.')
    if (action === 'board-credentials') {
      dialog()?.querySelector('form[data-action="board-credentials"]')?.reset()
      const { username, password } = data
      delete data.username
      delete data.password
      if (!username?.trim() || !password) throw Error('Enter a username and password.')
      try {
        await refresh({ op: 'credentials', id: row.id, username, password }, 'Private login saved.')
      } catch {
        throw Error('Couldn’t save the login. Check access and re-enter both fields.')
      }
      return
    }
    if (action === 'board-forget' && row.connected) {
      if (window.confirm('Clear the private login for ' + new URL(row.url).origin + '?'))
        return refresh({ op: 'forget', id: row.id }, 'Private login cleared.')
      return
    }
    if (action === 'board-remove') {
      if (window.confirm('Remove ' + row.name + ' and its saved login? Jobs already in Applications will stay there.'))
        return refresh({ op: 'remove', id: row.id }, 'Board removed.')
      return
    }
    throw Error('Check the board settings and try again.')
  }
  return { show, run, clear, prefill }
}
