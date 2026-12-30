// Shared by the page scanner and the review component.
;(() => {
  // Locally transferred jobs stay bound when the user changes the active
  // applicant. Older saved posts may store metadata as an object or JSON.
  globalThis.workspaceJobRequest = function (post) {
    let meta = post?.meta
    if (typeof meta === 'string') {
      try { meta = JSON.parse(meta) } catch { return null }
    }
    return meta?.workspaceRequest ?? null
  }

  // Use the same job identity in the content scripts and profile storage. Exclude applicant documents.
  globalThis.applicationPostIdentity = function (value) {
    const post = value || {}
    const id = post.id || post.post_id || ''
    const companyId = post.company_id || post.companyId || ''
    const link = post.link || post.applicationUrl || ''
    const title = post.jobTitle || post.job_title || ''
    const company = post.companyName || post.company_name || ''
    const text = post.text || ''
    const request = globalThis.workspaceJobRequest(post)
    const binding = request && [request.profileId, request.requestId]
    return JSON.stringify({ id, companyId, link, title, company, text, ...(binding && { binding }) })
  }

  const manualOnly = /\b(?:age|born|birth\w*|dob|gender|sex(?:ual)?|pronouns?|race|disabil\w*|veteran|eeoc|marital|pregnan\w*|orienta\w*|transgender|ethnic\w*|hispanic|lgbt\w*|military|religio\w*|demographic\w*|identity|citizen\w*|nationality|visa|sponsor\w*|immigration|authori[sz]\w*|eligible|eligibility|clearance|legal\w*|permit|rights? to work|ctc|salary|wages?|compensation|pay|criminal|convict\w*|medical|health|eeo|ssn|social security|passport|tax|bank|credit|password|pin|secret|token|api key|captcha|sign(?:ature)?|consent|accept|confirm|affirm|agree\w*|certif\w*|acknowledge\w*|terms|privacy|subscribe|opt.in|national.origin|voluntary|self.ident\w*|attest\w*)\b/i

  // Keep hiring disclosures manual even when a site uses a plain text field.
  const disclosure = /\b(?:(?:reference|background) checks?|notice period|availability to (?:join|start)|accommodations?|connections? to (?:current )?employees?|name(?:s|\(s\))? of (?:the )?employees?|nature of your relationship)\b/i

  globalThis.canSuggestAnswer = function (field) {
    return field?.editable === true && typeof field.label === 'string' && field.label.trim().length > 0 &&
      !manualOnly.test(field.label.replace(/_/g, ' ')) && !disclosure.test(field.label.replace(/_/g, ' ')) &&
      /^(?:text|tel|email|number|url|textarea|select)$/i.test(field.kind)
  }
})()
