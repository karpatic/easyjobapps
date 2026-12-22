// Construct only the public form. Never navigate to an address returned by a page.
export function greenhouseForm(target) {
  if (!target || typeof target.board !== 'string' || typeof target.id !== 'string' ||
      typeof target.eu !== 'boolean' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(target.board) ||
      !/^[1-9]\d{0,12}$/.test(target.id)) return null
  const host = target.eu ? 'job-boards.eu.greenhouse.io' : 'job-boards.greenhouse.io'
  return 'https://' + host + '/embed/job_app?for=' + target.board + '&token=' + target.id
}
