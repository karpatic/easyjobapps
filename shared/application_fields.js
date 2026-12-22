// Shared by the page scanner and the review component.
;(() => {
  const manualOnly = /\b(?:age|born|birth\w*|dob|gender|sex(?:ual)?|pronouns?|race|disabil\w*|veteran|eeoc|marital|pregnan\w*|orienta\w*|transgender|ethnic\w*|hispanic|lgbt\w*|military|religio\w*|demographic\w*|identity|citizen\w*|nationality|visa|sponsor\w*|immigration|authori[sz]\w*|eligible|eligibility|clearance|legal\w*|permit|rights? to work|ctc|salary|wages?|compensation|pay|criminal|convict\w*|background check|medical|health|eeo|ssn|social security|passport|tax|bank|credit|password|pin|secret|token|api key|captcha|sign(?:ature)?|consent|accept|confirm|affirm|agree\w*|certif\w*|acknowledge\w*|terms|privacy|subscribe|opt.in|national.origin|voluntary|self.ident\w*|attest\w*)\b/i

  globalThis.canSuggestAnswer = function (field) {
    return field?.editable === true && typeof field.label === 'string' && field.label.trim().length > 0 &&
      !manualOnly.test(field.label.replace(/_/g, ' ')) && /^(?:text|tel|email|number|url|textarea|select)$/i.test(field.kind)
  }
})()
