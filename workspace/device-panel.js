// Imported by the packaged extension only. Hosted profiles have their own rules.
import { materialize } from './merge.js'
import { edit } from './sync.js'
import { grants, delegates, matching, pending, prior, approve, queue, stop, recruiteeSites } from './device-apply.js'
import { destination } from './device-recruitee.js'
import { careerFile } from '../client/career_pdf.js'
import { careerFacts } from '../shared/career.js'

const defaultResume = s => careerFile(s.fields, careerFacts(s.fields))

const eligible = p => p?.canSubmit && (p.mode === 'local' && p.role === 'owner' ||
  p.mode === 'peer' && p.role === 'manager' && !p.links[0]?.mail && !p.links[0]?.disabled)
const changed = () => { throw Error('The applicant, permission or job changed. Refresh Applications.') }
const version = p => p.log.length + '/' + (p.log.at(-1)?.id || '')
const allowed = (item) => item.enabled && item.valid
const token = (p, job, grant = '') => JSON.stringify([p.id,version(p),job,grant])

export function controls({ h, field, submit, button, modal, notice }) {
  function summary(state,p,s) {
    if (!eligible(p)) return ''
    const rules = grants(state,p,s)
    const list = rules.map(g => {
      const label = g.valid ? g.enabled ? 'Active here' : 'Off here' : 'Applicant or PDF changed. Ask the owner to renew.'
      const delegate = p.links.find(l => l.id === g.link)
      const key = token(p,'',g.id)
      const shared = g.origin === recruiteeSites
      return '<article><strong>' + (shared ? 'Recruitee' : h(g.company)) + ' · ' + h(g.title || 'All titles') + '</strong><p>' +
        (shared ? 'Supported employers' : h(g.origin)) + ' · ' + (g.tailor === true ? 'Tailor from career history or use ' : 'Always use ') +
        h(s.documents[g.pdf]?.name) + (delegate ? ' · ' + h(delegate.label) : '') +
        '</p><p>' + label + '</p><div class="row">' +
        (g.valid ? button(g.enabled ? 'device-off' : 'device-on',g.enabled ? 'Pause here' : 'Enable on this computer',key) : '') +
        (p.role === 'owner' ? button('device-stop','Stop for everyone',key,'danger') : '') + '</div></article>'
    }).join('')
    return '<section class="card"><h2>Background Auto-apply</h2>' +
      (list || (p.role === 'owner'
        ? '<p>Choose Set up Auto-apply on a saved Recruitee job. One setting can cover future jobs across employers.</p>'
        : '<p>Name this browser in Work and sync directly with the owner so they can include you in Auto-apply.</p>')) +
      '<p>Chrome can continue with the panel closed. Paired computers exchange receipts and stops when they sync. Until then, both can send the same application.</p></section>'
  }

  function jobControls(state,p,s,id) {
    if (!eligible(p)) return ''
    const job = s.applications[id], target = destination(job.url)
    if (!target) return ''
    const reason = prior(p,s,id,job.url)
    if (reason) return '<p>' + h(reason) + '</p>'
    const item = pending(state,p,s,id)
    if (item) {
      const wait = item.wait
      return '<p>' + h(!item.grant.enabled ? 'Paused on this computer.' : wait?.reason || 'Queued for background delivery.') +
        ' ' + (!wait || !item.grant.enabled ? '' : wait.status === 'waiting'
          ? button('page','Update applicant details','Profile')
          : wait.status === 'blocked' ? button('device-refresh','Check again',token(p,id,item.grant.id)) : '') +
        ' ' + button('device-draft','Keep as draft',token(p,id,item.grant.id)) + '</p>'
    }
    const g = matching(state,p,s,job)
    if (g) return g.enabled ? button('device-queue','Apply in background',token(p,id,g.id),'primary')
      : '<p>Auto-apply is paused on this computer.</p>'
    if (grants(state,p,s).some(r => r.origin === target.origin || r.origin === recruiteeSites))
      return '<p>Check the job title filter and profile details in Background Auto-apply.</p>'
    return p.role === 'owner' ? button('device-form','Set up Auto-apply',token(p,id)) : ''
  }

  function newJob(state,p,s) {
    const ids = eligible(p) && grants(state,p,s).filter(allowed).map(g => g.id)
    if (!ids?.length) return ''
    return '<label class="check"><input type="checkbox" name="automatic" checked value="' +
      h(JSON.stringify(ids)) + '"> Auto-apply when this new job matches an active permission. Choose Draft to save only.</label>'
  }

  function saved(state,p,id,selected) {
    if (!selected) return
    const s = materialize(p.log), job = s.applications[id]
    if (!['Considering','Ready'].includes(job.status)) return
    const g = matching(state,p,s,job)
    if (!g || !allowed(g) || !JSON.parse(selected).includes(g.id) || prior(p,s,id,job.url))
      return notice('Job saved. Check Applications for its status and matching permissions.')
    queue(state,p,id,g.id)
    notice('Queued for ' + p.name + '.')
  }

  function read(state,key) {
    const [id,stamp,job,grant] = JSON.parse(key)
    const p = state.profiles.find(p => p.id === id)
    if (state.active !== id || !eligible(p) || version(p) !== stamp) changed()
    const s = materialize(p.log)
    const g = grants(state,p,s).find(r => r.id === grant)
    const target = job && destination(s.applications[job]?.url)
    if (grant && !g || job && !target) changed()
    return { p,s,g,job,target }
  }

  // Chrome only accepts optional site access requests during a user gesture.
  async function before(state,action,data) {
    const {p,s,g,job,target} = read(state,data.key)
    if (action === 'device-form') {
      const a = s.applications[job]
      const files = Object.entries(s.documents).filter(([id]) => !id.startsWith('draft-'))
        .sort(([a],[b]) => Number(a.startsWith('tailored:')) - Number(b.startsWith('tailored:')))
      const general = files.some(([id]) => !id.startsWith('tailored:'))
      const automatic = !general && defaultResume(s)
      const docs = (automatic ? '<option value="">Create from Career history</option>' : '') +
        files.map(([id,pdf]) => '<option value="' + h(id) + '">' + h(pdf.name) +
          (id.startsWith('tailored:') ? ' (job-specific)' : '') + '</option>').join('')
      if (!docs || !s.fields.name || !s.fields.email)
        throw Error('Save the full name, email and résumé PDF in Profile first.')
      const devices = delegates(p,s).map(d => '<option value="' + h(d.key) + '">' + h(d.label) + '</option>').join('')
      modal('Auto-apply for ' + p.name,
        '<form class="stack" data-action="device-approve"><input type="hidden" name="key" value="' + h(data.key) + '">' +
        '<p>Send this application for ' + h(a.title) + ' at ' + h(a.company) + ' and future matching jobs saved for Auto-apply.</p>' +
        '<label>Where to apply<select name="scope"><option value="recruitee">All supported Recruitee employers</option>' +
        '<option value="employer">Only ' + h(a.company) + '</option></select></label>' +
        '<p>Chrome asks once for access to the sites you choose. Existing employer settings take priority.</p>' +
        field('Job title must contain','title','','maxlength="240"') +
        '<p>Leave blank for all titles you save for Auto-apply. If you choose one employer, the default is this job title.</p>' +
        '<label>Résumé PDF<select name="pdf">' + docs + '</select></label>' +
        '<label>For each opening<select name="resumeMode"><option value="auto">Tailor from career history</option>' +
        '<option value="file">Always send the selected PDF</option></select></label>' +
        '<p>Chrome can build a résumé locally using relevant entries from your current career history, including synced edits. ' +
        'Profile notes stay out. If there’s no match or the résumé can’t be created, Chrome sends the selected PDF unchanged.</p>' +
        '<p>Use ' + h(s.fields.name) + ' · ' + h(s.fields.email) + ' and the saved phone number if required.</p>' +
        '<label>Who may apply?<select name="delegate"><option value="">This computer</option>' + devices +
        '</select></label><p>Choosing a paired manager also lets their computer apply independently. Both may send before receipts sync. Stops take effect when received.</p>' +
        '<p>To include a manager, pair directly with submission access, have them name their browser in Work and sync.</p>' +
        submit('Enable and apply') + '</form>')
      return true
    }
    if (action === 'device-approve' || action === 'device-on' || action === 'device-refresh') {
      const origin = g?.origin || (data.scope === 'recruitee' ? recruiteeSites : target.origin)
      if (!await chrome.permissions.request({origins:[origin + '/*']})) throw Error('Chrome needs access to the selected sites.')
    }
    return false
  }

  function handle(state,action,data) {
    const {p,s,g,job} = read(state,data.key)
    switch (action) {
      case 'device-approve': {
        let pdf = data.pdf
        if (!pdf) {
          const doc = defaultResume(s)
          if (!doc) changed()
          pdf = 'career:' + crypto.randomUUID()
          edit(state,p,'documents',pdf,doc)
        }
        const title = data.scope === 'employer' && !data.title?.trim() ? s.applications[job].title : data.title
        approve(state,p,materialize(p.log),{...data,title,job,pdf})
        return notice('Auto-apply enabled for ' + p.name + '.')
      }
      case 'device-stop':
        stop(state,p,g)
        return notice('Stopped here. Sync to send the stop to paired computers.')
      case 'device-on':
      case 'device-off':
        if (!g.valid) changed()
        p.devices ??= {}
        p.devices[g.id] = action === 'device-on'
        return
      case 'device-draft':
        if (!pending(state,p,s,job)) changed()
        edit(state,p,'applications',job,{status:'Draft'})
        return notice('Saved as a draft. Sync this change with other devices.')
      case 'device-refresh': {
        const item = pending(state,p,s,job)
        if (item?.wait?.status !== 'blocked') changed()
        delete p.deviceWaits[item.id]
        return
      }
      case 'device-queue':
        queue(state,p,job,g.id)
        return notice('Queued for ' + p.name + '.')
      default: changed()
    }
  }

  function revoke(state,p,link) {
    const rules = grants(state,p,materialize(p.log)).filter(g => g.link === link.id)
    for (const g of rules) stop(state,p,g)
  }

  function status(state,p,s) {
    if (!eligible(p)) return ''
    const rules = grants(state,p,s)
    if (rules.some(allowed)) return 'Auto-apply on this computer'
    if (rules.some(r => r.valid)) return 'Auto-apply paused here'
    return rules.length ? 'Permission needs updating' : 'Set up Auto-apply in Applications'
  }
  return { summary, status, jobControls, newJob, saved, before, handle, revoke }
}
