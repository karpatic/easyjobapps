// Inspect the active job and form without switching tabs or rewriting the page.
window.jobPage = (() => {
  const profiles = [
    ['LinkedIn', /(^|\.)linkedin\.com$/, '#job-details,.jobs-description-content__text,.show-more-less-html__markup', '.jobs-easy-apply-modal,.jobs-easy-apply-content,.jobs-easy-apply-modal__content'],
    ['Greenhouse', /^(job-boards(?:\.eu)?|boards)\.greenhouse\.io$/, '.job__description,#content', '#application-form,#application_form,.application--container'],
    ['Ashby', /^jobs\.ashbyhq\.com$/, '#overview', '#form,.ashby-application-form-container,.application--container'],
    ['Workable', /^apply\.workable\.com$/, '[data-ui="job-description"],[data-ui="job-requirements"],[data-ui="job-benefits"]', 'form[data-ui="application-form"]'],
    ['Lever', /^jobs(\.eu)?\.lever\.co$/, '.section-wrapper .section.page-centered', '#application-form'],
    ['BambooHR', /\.bamboohr\.com$/, 'main#micro-container2', 'form#applicationForm'],
    ['SmartRecruiters', /^jobs\.smartrecruiters\.com$/, 'main.jobad-main', 'form#application-form'],
    ['Workday', /\.myworkdayjobs\.com$/, '[data-automation-id="jobPostingDescription"]', '[data-automation-id="applyFlowPage"]'],
    ['Indeed', /(^|\.)indeed\.com$/, '#jobDescriptionText', '#ia-container form'],
    ['iCIMS', /\.icims\.com$/, '.iCIMS_JobContent', '.iCIMS_JobApplication form'],
    ['Rippling', /^ats\.rippling\.com$/, '[data-testid="job-description"]', 'form#application-form'],
  ]
  const [site, , description, application] = profiles.find(([, host]) => host.test(location.hostname)) || []
  const text = el => el?.textContent?.replace(/\s+/g, ' ').trim() || ''
  const blocked = () => !!document.querySelector('#challenge-running,#challenge-form,#cf-challenge-running') ||
    /^(just a moment|blocked|access denied|(performing )?security verification|verify you are human|attention required|too many requests)/i.test(document.title)
  const embedded = () => document.querySelector('iframe[src*="greenhouse.io/"],iframe[src*=".icims.com/"],iframe[src*="ashbyhq.com/"]')
  const missing = () => blocked() ? 'Complete the site verification yourself, then try again.' :
    embedded() ? 'Open the embedded application on its original site, then try again.' :
    'Open the job description first, or paste it under Manually Load.'

  // Inspect public job references only. Never read the frame's document or forward its URL.
  function embeddedApplication() {
    if (site && application && document.querySelector(application)) return null
    const matches = []
    for (const frame of document.querySelectorAll('iframe[src]')) {
      if (!frame.src) continue
      let url
      try { url = new URL(frame.src) } catch { continue }
      if (!/^(job-boards|boards)(\.eu)?\.greenhouse\.io$/.test(url.hostname)) continue
      if (!/^\/embed\/job_app\/?$|^\/[^/]+\/jobs\/[^/]+\/?$/.test(url.pathname)) continue
      matches.push({ url, frame })
    }
    if (!matches.length) return null
    // An uncertain embed still prevents filling unrelated forms around it.
    if (matches.length !== 1 || location.protocol !== 'https:') return {}
    const { url, frame } = matches[0]
    if (url.protocol !== 'https:' || url.port || url.username || url.password ||
        url.pathname !== '/embed/job_app' || frame.hasAttribute?.('srcdoc') ||
        !frame.isConnected || frame.closest('[inert],[hidden],[aria-hidden="true"]') ||
        !frame.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true })) return {}
    const board = url.searchParams.get('for')
    const id = url.searchParams.get('token')
    if (!board || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(board) || !/^[1-9]\d{0,12}$/.test(id) ||
        url.searchParams.getAll('for').length !== 1 || url.searchParams.getAll('token').length !== 1 ||
        [...url.searchParams.keys()].some(key => /validity|invite|auth|signature|secret|private|internal/i.test(key))) return {}
    const pageIds = new URLSearchParams(location.search).getAll('gh_jid')
    if (pageIds.length && (pageIds.length !== 1 || pageIds[0] !== id)) return {}
    return { greenhouse: { board, id, eu: url.hostname.endsWith('.eu.greenhouse.io') } }
  }

  function unrelated(form) {
    return form && /login|sign.?in|newsletter|search|subscribe|share|job.alert/i.test(
      [form.id, form.className, form.getAttribute?.('action'), form.getAttribute?.('aria-label')].join(' '))
  }

  function pageText(root) {
    if (!root) return ''
    const copy = root.cloneNode(true)
    copy.querySelectorAll('script,style,link,meta,noscript,svg,iframe,nav,footer,form,input,select,textarea,button,[hidden],[aria-hidden="true"],[contenteditable],#freejobapps-container,#status-toast-outer').forEach(el => el.remove())
    copy.querySelectorAll('br,p,li,h1,h2,h3,section,div').forEach(el => el.append('\n'))
    return copy.textContent.replace(/[ \t]+/g, ' ').replace(/\n\s*\n/g, '\n').trim().slice(0, 30000)
  }

  function posting() {
    if (blocked() || (site === 'Lever' && /\/apply\/?$/.test(location.pathname))) return null
    const parts = description ? [...document.querySelectorAll(description)].map(pageText).filter(Boolean) : []
    const title = text(document.querySelector('.job__title,.app-title,.top-card-layout__title,.posting-headline h2,main h1,[data-ui="job-title"],.job-details-jobs-unified-top-card__job-title')) || text(document.querySelector('h1'))
    const company = text(document.querySelector('.company-name,.topcard__org-name-link,.job-details-jobs-unified-top-card__company-name'))
    const specific = parts.join('\n').trim()
    const fallback = specific.length < 100
    if (fallback && (site === 'Ashby' && document.querySelector('#form') || /\/(apply|application)\/?$/.test(location.pathname))) return null
    const body = fallback ? pageText(document.querySelector('main,article,[role="main"]') || document.body) : specific
    if (body.length < 100 || (fallback && !/responsibilit|qualification|experience|description|about (the|this)|requirements|what you|position overview/i.test(body))) return null
    const url = new URL(location.pathname, location.origin)
    for (const key of ['jk', 'currentJobId', 'gh_jid']) {
      const value = new URLSearchParams(location.search).get(key)
      if (value && /^[a-z0-9-]{1,40}$/i.test(value)) url.searchParams.set(key, value)
    }
    const textValue = [url, document.title, title, company, body].filter(Boolean).join('\n').slice(0, 30000)
    return { text: textValue, needsCleaning: fallback, ...(company && { companyName: company }) }
  }

  const controls = 'input,textarea,select,[role="combobox"],[role="radiogroup"],[contenteditable="true"]'
  function eligible(el) {
    if (!el.isConnected || unrelated(el.form) || el.disabled || el.readOnly || el.matches(':disabled') || el.closest('[inert],[aria-disabled="true"],[role="search"],nav,header,footer,.ashby-application-form-autofill-uploader')) return false
    if (/^(hidden|password|search|submit|image|button|reset|color|range)$/i.test(el.type)) return false
    if (el.closest('[hidden],[aria-hidden="true"]') && (el.type !== 'file' || !site)) return false
    if (el.type === 'file' && !el.checkVisibility() && !el.labels?.[0]?.checkVisibility() &&
        !el.parentElement?.querySelector('.jobs-document-upload__upload-button,.application-label,button')?.checkVisibility()) return false
    if (el.type !== 'file' && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false
    if (el.matches('[role="combobox"],[role="radiogroup"]') && el.querySelector('input,select,textarea')) return false
    return !/captcha|honeypot|one-time-code|current-password|new-password|credit.card|cc-number|otp.code|csrf|verification.code|do.not.fill/i.test([el.id, el.name, el.autocomplete, el.getAttribute('aria-label')].join(' '))
  }

  function streetAddress(el, label) {
    // The applicant must enter a street address on the page. Email and web addresses
    // remain ordinary fields. A site may identify the address only in its markup.
    if (/\b(?:street-address|address-line[123])\b/i.test(el.autocomplete)) return true
    if (/^(?:street|address)\s*[*:✱]?$/i.test(label.trim())) return true
    return [label, el.id, el.name, el.placeholder, el.dataset.ui].some(hint => {
      const words = (hint || '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ')
      return /\b(?:street\s*(?:address|name|number)|(?:home|mailing|physical|postal|residential|current|permanent)\s*address|addr(?:ess)?\s*(?:line\s*)?[123])\b/i.test(words)
    })
  }

  function describe(el) {
    const labelled = (el.getAttribute('aria-labelledby') || '').split(' ').map(id => text(document.getElementById(id))).join(' ').trim()
    const group = el.closest('[role="group"],fieldset,.fb-dash-form-element,.jobs-easy-apply-form-section__grouping,.ashby-application-form-field-entry,.field-wrapper,.application-question,.field,.form-group,[data-automation-id^="formField"]')
    const caption = text(el.labels?.[0]?.querySelector('.application-label')) ||
      (el.type === 'file' && (text(group?.querySelector('.upload-label')) || text(el.parentElement?.querySelector('.jobs-document-upload__upload-button'))))
    const label = caption || el.getAttribute('aria-label') || labelled || text(el.labels?.[0]) || text(group?.querySelector('label,legend,.application-label')) || el.placeholder || el.name || el.id || ''
    const legend = /^(radio|checkbox)$/.test(el.type) ? text(el.closest('fieldset')?.querySelector('legend,.ashby-application-form-question-title')) : ''
    const kind = el.getAttribute('role') === 'combobox' ? 'combobox' : el.tagName === 'SELECT' ? 'select' : el.type || 'custom'
    const required = el.required || el.getAttribute('aria-required') === 'true' || group?.getAttribute('aria-required') === 'true' ||
      /[*✱]/.test(label + legend) || !!group?.querySelector('label[class*="required" i],label[aria-required="true"],label[required]')
    const options = kind === 'select' ? [...el.options].filter(o => o.value && !o.disabled).map(o => o.label).slice(0, 150) : []
    const question = (legend && legend !== label ? legend + ' / ' + label : label).trim().slice(0, 280)
    const key = [legend, label, el.id, el.name, el.dataset.ui].join(' ')
    const editable = !!question && !el.multiple && !streetAddress(el, label) && canSuggestAnswer({ label: key, kind, editable: true })
    const upload = kind === 'file' && !/photo|avatar|picture|autofill/i.test(key) &&
      (/cover.?letter/i.test(key) ? 'coverletter' : /r[eé]sum[eé]|\bcv\b/i.test(key) ? 'resume' : '')
    return { el, form: el.form, label: question || 'Unlabeled ' + kind, kind, editable, required: !!required, options, upload }
  }

  // Ashby sometimes backs two visible buttons with one hidden checkbox.
  // Show the question once for manual review. Never click either button.
  function ashbyChoice(box) {
    const entry = box.closest('.ashby-application-form-field-entry')
    if (!entry || entry.querySelectorAll('input[type="checkbox"]').length !== 1) return
    const buttons = [...entry.querySelectorAll('button')]
    const options = buttons.map(text)
    if (!/^(yes,no|no,yes)$/i.test(options.join(',')) || buttons.length !== 2) return
    if (!eligible(entry) || box.matches(':disabled') || box.disabled || box.checked || buttons.some(button =>
      button.disabled || !button.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) ||
      button.getAttribute('aria-pressed') === 'true')) return null
    const field = describe(entry)
    const required = field.required || box.required || box.getAttribute('aria-required') === 'true'
    return { ...field, form: box.form, kind: 'checkbox', editable: false, options, required }
  }

  function fields(root) {
    if (!root || root.querySelector('input[type="password"]') || root.matches('[role="search"]')) return []
    const items = []
    for (const el of new Set(root.querySelectorAll(controls))) {
      if (site === 'Ashby' && el.type === 'checkbox') {
        const choice = ashbyChoice(el)
        if (choice) items.push(choice)
        if (choice !== undefined) continue
      }
      if (eligible(el)) items.push(describe(el))
    }
    return items.filter(f => !/captcha|verification code|password|do not fill/i.test(f.label) && f.el.id !== 'follow-company-checkbox')
  }

  function scan(generic = false) {
    if (blocked() || embeddedApplication()) return []
    const known = application && document.querySelector(application)
    if (!generic && known) return fields(known)
    // Never treat sign-in or people search as an application on LinkedIn.
    if (site === 'LinkedIn') return fields(known || document.querySelector('form[action*="easy-apply"],[role="dialog"] form[id*="apply"]'))
    const roots = [...document.querySelectorAll('form,[role="form"],#form,[data-ui="application-form"]')]
    if (!roots.length && !known) roots.push(document.querySelector('main') || document.body)
    if (known && !roots.includes(known)) roots.push(known)
    const candidates = roots.map(root => {
      if (root.matches('[role="search"]') || unrelated(root)) return []
      const list = fields(root)
      const isApplication = root === known || list.some(f => f.upload) ||
        /application|\bapply\b|applicant|job.?form/i.test([root.id, root.className, root.getAttribute('aria-label'),
          text(root.querySelector('legend,h1,h2')), text(root.querySelector('button[type="submit"],button:not([type])')), root.querySelector('input[type="submit"]')?.value].join(' ')) ||
        (list.length >= 2 && list.some(f => /resume|portfolio|linkedin|cover letter|work experience/i.test(f.label)))
      return isApplication ? list : []
    })
    return candidates.sort((a, b) => b.length - a.length)[0] || []
  }
  return { site, posting, scan, eligible, describe, blocked, embedded, embeddedApplication, missing, application }
})()

async function getPost(source = {}) {
  const post = window.jobPage.posting()
  if (!post) return { error: 'missing', message: window.jobPage.missing() }
  if (!source.profileId) chrome.runtime.sendMessage({ toAppAction: 'handleAutoLoad', data: {
    newPostData: post, needsCleaning: post.needsCleaning, profileId: await getChromeStorage('freeJobAppsActiveProfileId'),
  } }).catch(() => {})
  return post
}

window.getForms = async function () {
  const page = window.jobPage
  if (page.site === 'Ashby' && !document.querySelector('#form') && document.querySelector('#overview')) {
    const tab = document.querySelector('#job-application-form')
    const target = tab?.tagName === 'A' && new URL(tab.href, location.href)
    if (target && target.origin === location.origin && target.pathname === location.pathname.replace(/\/$/, '') + '/application') tab.click()
  }
  // Some sites mount the application asynchronously. Stop waiting as soon as fields appear.
  for (let n = 0; n < 5; n++) {
    const specific = page.application && document.querySelector(page.application) && page.scan()
    if (specific?.length) return { fields: specific, stage: 'site' }
    if (page.embeddedApplication()) return { fields: [], stage: 'embedded' }
    const generic = page.scan(true)
    if (generic.length || page.blocked()) return { fields: generic, stage: 'generic' }
    await window.delay(200)
  }
  return { fields: [], stage: 'generic' }
}
