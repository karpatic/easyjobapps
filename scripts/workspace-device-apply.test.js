import assert from 'node:assert/strict'
import test from 'node:test'
import { localProfile, edit } from '../workspace/sync.js'
import { pair, readTicket, outgoing, receive, deliveryReport, receiveFinal } from '../workspace/peer.js'
import { materialize } from '../workspace/merge.js'
import { approve, grants, pending, reserve, finish, queue, prior, stop } from '../workspace/device-apply.js'
import { prepare } from '../workspace/device-recruitee.js'
import { careerFacts } from '../shared/career.js'
import { careerPdf } from '../client/career_pdf.js'
import { controls } from '../workspace/device-panel.js'

const snapshot = profile => materialize(profile.log)
const job = {
  title: 'Field engineer', company: 'Example', status: 'Considering',
  url: 'https://example.recruitee.com/o/engineer',
}
const offer = 'https://example.recruitee.com/13'

test('career history supplies a fallback on a paired computer without a manual attachment', () => {
  const p = localProfile('Applicant')
  const state = { device:crypto.randomUUID(), active:p.id, profiles:[p] }
  edit(state,p,'fields','name','Example Applicant')
  edit(state,p,'fields','email','applicant@example.invalid')
  edit(state,p,'fields','careerItem:1', JSON.stringify({
    type:'work',title:'Field engineer',details:'Inspected equipment',notes:'Private information',
  }))
  edit(state,p,'applications','j',job)
  const key = JSON.stringify([p.id,p.log.length + '/' + p.log.at(-1).id,'j',''])
  controls({notice(){}}).handle(state, 'device-approve', {key,title:'Engineer',pdf:''})
  const s = snapshot(p)
  const [grant] = grants(state,p,s)
  assert.ok(grant.enabled && grant.valid && grant.tailor)
  const doc = atob(s.documents[grant.pdf].data)
  assert.match(doc, /Inspected equipment/)
  assert.doesNotMatch(doc, /Private information/)
})

function setup(resumeMode,scope) {
  const owner = { device: crypto.randomUUID() }, other = { device: crypto.randomUUID() }
  const p = localProfile('Applicant')
  const { ticket, link } = pair(p, 'Manager', 'manager', true)
  p.links.push(link)
  const q = readTicket(ticket), peer = q.links[0]
  const syncToPeer = () => receive(q,peer,outgoing(p,link,q.log.map(c => c.id)))
  const syncToOwner = () => receive(p,link,outgoing(q,peer,p.log.map(c => c.id)))
  const delegate = 'work:device:' + crypto.randomUUID()
  edit(other,q,'settings',delegate,'Manager browser')
  syncToOwner()
  edit(owner,p,'fields','name','Example Applicant')
  edit(owner,p,'fields','email','applicant@example.invalid')
  edit(owner,p,'documents','doc',{name:'resume.pdf', mime:'application/pdf', data:'JVBERi0xLjQK'})
  edit(owner,p,'applications','j',job)
  approve(owner,p,snapshot(p),{job:'j',pdf:'doc',title:'Engineer',delegate,resumeMode,scope})
  syncToPeer()
  const [grant] = grants(other,q,snapshot(q))
  assert.equal(grant.enabled,false)
  q.devices = {[grant.id]:true}
  return {owner,other,p,q,grant,link,syncToPeer,syncToOwner}
}

test('one Recruitee setting spans employers and preserves the actual posting origin on both computers', () => {
  const {owner,other,p,q,grant,syncToOwner} = setup('auto','recruitee')
  const another = {...job, company:'Other', url:'https://other.recruitee.com/o/engineer'}
  edit(other,q,'applications','another',another)
  queue(other,q,'another',grant.id)
  syncToOwner()
  for (const [state,profile] of [[other,q],[owner,p]]) {
    assert.equal(pending(state,profile,snapshot(profile),'another').grant.origin, 'https://other.recruitee.com')
    assert.equal(pending(state,profile,snapshot(profile),'j').grant.origin, 'https://example.recruitee.com')
  }
  edit(other,q,'applications','elsewhere',{...another,url:'https://other.example.org/o/engineer'})
  assert.throws(() => queue(other,q,'elsewhere',grant.id))
  edit(other,q,'applications','other-title',{...another,title:'Designer'})
  assert.throws(() => queue(other,q,'other-title',grant.id))
})

test('new approvals follow career changes but file-only and legacy approvals never substitute a résumé', () => {
  for (const mode of ['auto','file','legacy']) {
    const {owner,other,p,q,syncToPeer,grant} = setup(mode)
    if (mode === 'legacy') {
      const key = 'apply:grant:' + grant.origin
      const value = JSON.parse(snapshot(p).settings[key])
      delete value.tailor
      edit(owner,p,'settings',key,JSON.stringify(value))
      const [old] = grants(owner,p,snapshot(p))
      p.devices[old.id] = true
      queue(owner,p,'j',old.id)
      syncToPeer()
      q.devices[old.id] = true
    }
    const item = pending(other,q,snapshot(q),'j')
    assert.equal(item.career !== null, mode === 'auto')
    edit(owner,p,'fields','careerItem:1',JSON.stringify({type:'work',title:'Field technician'}))
    syncToPeer()
    if (mode === 'auto') {
      assert.equal(reserve(other,q,item,offer),undefined)
      const changed = pending(other,q,snapshot(q),'j')
      edit(owner,p,'fields','careerItem:1',undefined)
      syncToPeer()
      assert.equal(reserve(other,q,changed,offer),undefined)
      assert.ok(reserve(other,q,pending(other,q,snapshot(q),'j'),offer))
    } else assert.ok(reserve(other,q,item,offer))
  }
})

test('preparing the verified opening uses matching facts locally or the unchanged approved PDF', async t => {
  t.mock.method(Date,'now',() => Date.UTC(2026,11,1))
  const contact = {name:'Example (Applicant)', email:'sample@example.invalid', phone:'555-0000'}
  const pdf = {mime:'application/pdf', data:btoa('%PDF-original')}
  const facts = careerFacts({
    'careerItem:a':JSON.stringify({type:'work',title:'Tutor',organization:'Example School',
      dates:'2022',details:'Taught algebra\nLed choir',notes:'Private notes',secret:'Excluded'}),
    'careerItem:b':JSON.stringify({type:'work',title:'Cook',organization:'Cafe',details:'Baked cookies'}),
  })
  const opening = {id:13,status:'published',slug:'engineer',title:job.title,company_name:job.company,
    careers_url:job.url,careers_apply_url:job.url+'/c/new',locations:[],open_questions:[],
    options_cv:'required',options_phone:'off',options_photo:'off',options_cover_letter:'off',
    description:'<p>Algebra and calculus</p>'}
  t.mock.method(globalThis,'fetch',async (url, options) => {
    assert.equal(url,'https://example.recruitee.com/api/offers/engineer')
    assert.equal(options.method,undefined)
    return Response.json({offer:opening})
  })
  let upload
  const Original = globalThis.FormData
  globalThis.FormData = class extends Original {
    append(key,value,...rest) {
      if (key === 'candidate%5Bcv%5D') upload = value
      super.append(key,value,...rest)
    }
  }
  t.after(() => { globalThis.FormData = Original })
  const tailor = posting => careerPdf(contact, facts, posting)
  const check = async fn => {
    upload = null
    const result = await prepare({...job,notes:'Cook'},contact,pdf,fn)
    assert.equal(result.status,'ready')
    return upload.text()
  }
  const text = await check(tailor)
  assert.match(text,/^%PDF-1\.4/)
  assert.match(text,/Tutor.*Example School.*2022/)
  assert.match(text,/Taught algebra/)
  assert.doesNotMatch(text,/choir|cookies|Cafe|Cook|Private notes|Excluded|calculus|555-0000/)
  assert.equal(await check(null),'%PDF-original')
  contact.name = '李'
  assert.equal(await check(tailor),'%PDF-original')
  contact.name = 'Example'
  opening.description = 'Other work'
  assert.equal(await check(tailor),'%PDF-original')
  opening.title = 'Different job'
  const spy = t.mock.fn()
  assert.equal((await prepare(job,contact,pdf,spy)).status,'blocked')
  assert.equal(spy.mock.callCount(),0)
})

test('a manager can act offline and an uncertain attempt prevents a second send after sync', () => {
  const {owner,other,p,q,grant,syncToOwner} = setup()
  assert.throws(() => approve(other,q,snapshot(q),{job:'j'}))
  const stale = pending(owner,p,snapshot(p),'j')
  queue(other,q,'j',grant.id)
  const item = pending(other,q,snapshot(q),'j')
  const attempt = reserve(other,q,item,offer)
  assert.ok(attempt)
  assert.equal(reserve(other,q,item,offer),undefined)
  syncToOwner()
  assert.equal(reserve(owner,p,stale,offer),undefined)
  assert.match(prior(p,snapshot(p),'another-key',job.url),/Send started/)
  finish(other,q,item,offer,attempt,'sent')
  syncToOwner()
  assert.match(prior(p,snapshot(p),'another-key','another-url',offer),/already recorded/)
})

test('a pending send depends on the approved document, job revision and current permission', () => {
  for (const change of ['document','draft','stop']) {
    const {owner,other,p,q,syncToPeer} = setup()
    const item = pending(other,q,snapshot(q),'j')
    assert.ok(item)
    if (change === 'stop') stop(owner,p,grants(owner,p,snapshot(p))[0])
    if (change === 'draft') edit(owner,p,'applications','j',{status:'Draft'})
    if (change === 'document') edit(owner,p,'documents','doc',{...snapshot(p).documents.doc,name:'replacement.pdf'})
    syncToPeer()
    assert.equal(reserve(other,q,item,offer),undefined)
  }
})

test('final acknowledgement returns delivery history without accepting new work', () => {
  const {owner,other,p,q,link} = setup()
  const item = pending(other,q,snapshot(q),'j')
  const attempt = reserve(other,q,item,offer)
  finish(other,q,item,offer,attempt,'sent')
  stop(owner,p,grants(owner,p,snapshot(p))[0])
  link.disabled = true
  link.revoking = crypto.randomUUID()
  const reports = q.log.filter(c => deliveryReport(q.links[0],c))
  assert.throws(() => receiveFinal(p,link,link.revoking,q.log))
  assert.throws(() => receiveFinal(p,link,crypto.randomUUID(),reports))
  receiveFinal(p,link,link.revoking,reports)
  assert.equal(p.links.length,0)
  assert.match(prior(p,snapshot(p),'j',job.url),/already recorded/)
})
