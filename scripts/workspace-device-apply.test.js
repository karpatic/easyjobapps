import assert from 'node:assert/strict'
import test from 'node:test'
import { localProfile, edit } from '../workspace/sync.js'
import { pair, readTicket, outgoing, receive, deliveryReport, receiveFinal } from '../workspace/peer.js'
import { materialize } from '../workspace/merge.js'
import { approve, grants, pending, reserve, finish, queue, prior, stop } from '../workspace/device-apply.js'

const snapshot = profile => materialize(profile.log)
const job = {
  title: 'Field engineer', company: 'Example', status: 'Considering',
  url: 'https://example.recruitee.com/o/engineer',
}
const offer = 'https://example.recruitee.com/13'

function setup() {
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
  approve(owner,p,snapshot(p),{job:'j',pdf:'doc',title:'Engineer',delegate})
  syncToPeer()
  const [grant] = grants(other,q,snapshot(q))
  assert.equal(grant.enabled,false)
  q.devices = {[grant.id]:true}
  return {owner,other,p,q,grant,link,syncToPeer,syncToOwner}
}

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
