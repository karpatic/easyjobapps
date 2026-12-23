import test from 'node:test'
import assert from 'node:assert/strict'
import { edit, localProfile, syncHosted, forgetSession } from '../workspace/sync.js'
import { materialize } from '../workspace/merge.js'
import { pair, readTicket, outgoing, receive, mailbox, seal, open, endpoint } from '../workspace/peer.js'

function devices(role = 'manager', canSubmit = false, relay = null) {
  const owner = localProfile('Fictional applicant')
  const { link, ticket } = pair(owner, 'Second browser', role, canSubmit, relay)
  owner.links.push(link)
  const peer = readTicket(ticket)
  return { owner, peer, link, remote: peer.links[0] }
}
const a = { device: 'owner-1' },
  b = { device: 'peer-2' }

test('pairing sends only missing edits and enforces roles even for delayed delivery', () => {
  const { owner, peer, link, remote } = devices()
  edit(a, owner, 'fields', 'phone', 'One')
  receive(peer, remote, outgoing(owner, link))
  edit(b, peer, 'fields', 'city', 'Two')
  const reply = outgoing(peer, remote)
  assert.equal(reply.length, 1)
  receive(owner, link, reply)
  receive(owner, link, reply)
  assert.deepEqual(materialize(owner.log).fields, { phone: 'One', city: 'Two' })
  assert.deepEqual(
    outgoing(
      owner,
      link,
      peer.log.map((c) => c.id),
    ),
    [],
  )
  assert.throws(() => edit(b, peer, 'submissions', undefined, { job: '1', at: 'today' }))
  assert.throws(() => receive(owner, link, [{ ...reply[0], actor: 'someone-else' }]))
  assert.throws(() => receive(owner, link, [{ ...reply[0], collection: 'settings', key: 'owner' }]))
  assert.throws(() => receive(owner, link, [{ ...reply[0], collection: 'submissions' }]))
  owner.links = []
  assert.throws(() => receive(owner, link, reply))
  assert.throws(() => outgoing(owner, link))
})
test('viewers cannot publish, including when their own copy is modified', () => {
  const { owner, peer, link } = devices('viewer', true)
  assert.equal(peer.canSubmit, false)
  assert.throws(() => edit(b, peer, 'fields', 'name', 'test'))
  peer.role = 'manager'
  edit(b, peer, 'fields', 'name', 'test')
  assert.throws(() => receive(owner, link, peer.log))
})
test('mail is limited to the intended link, direction and purpose', async () => {
  const { link, remote } = devices()
  const payload = { message: 'Mock phone number' }
  const packet = await seal(link, payload)
  assert.ok(!packet.includes(payload.message))
  assert.deepEqual(await open(remote, packet), payload)
  await assert.rejects(open(remote, packet, 'signal'))
  await assert.rejects(open(link, packet))
  await assert.rejects(open(devices().remote, packet))
  for (const url of [
    'http://public.test/',
    'https://bad:password@example.test/',
    'https://example.test/?token=foo',
  ])
    assert.throws(() => endpoint(url))
})
test('relayed clients keep changes after network errors and tolerate duplicate receipts', async () => {
  const { owner, peer, link, remote } = devices('manager', true, {
    origin: 'http://localhost:18171',
    owner: 'a'.repeat(43),
    peer: 'b'.repeat(43),
  })
  const packets = []
  const relay = async (origin, route, token, data) => {
    if (route === '/mail/send') {
      packets.push({ seq: packets.length + 1, packet: data.packet, token })
      return {}
    }
    return {
      packets: packets
        .filter((p) => p.seq > data.cursor && p.token !== token)
        .map(({ packet, seq }) => ({ packet, seq })),
    }
  }
  edit(a, owner, 'fields', 'name', 'Example Applicant')
  await assert.rejects(
    mailbox(owner, link, async () => {
      throw Error('offline')
    }),
  )
  assert.deepEqual(link.sent, [])
  await mailbox(owner, link, relay)
  packets.push({ ...packets[0], seq: 2 })
  await mailbox(peer, remote, relay)
  assert.equal(peer.log.length, 1)
  edit(b, peer, 'submissions', undefined, { job: 'opening', at: 'today' })
  await mailbox(peer, remote, relay)
  await mailbox(owner, link, relay)
  assert.equal(Object.values(materialize(owner.log).submissions)[0].job, 'opening')
})
test('hosted checkpoints retain unsent rows and forget only signed-in data', async () => {
  const state = { auth: { account: { id: 'owner' } }, device: 'A' }
  const p = { ...localProfile('Cloud'), mode: 'hosted', pending: [], cursor: 0 }
  const local = localProfile('Local')
  state.profiles = [p, local]
  state.active = p.id
  edit(state, p, 'fields', 'name', 'Sample')
  await assert.rejects(
    syncHosted(state, p, async () => {
      throw Error('Offline')
    }),
  )
  assert.equal(p.pending.length, 1)
  await syncHosted(state, p, async (state, action, data) => ({
    cursor: 1,
    changes: data.changes,
    authors: { owner: 'Test' },
  }))
  assert.equal(p.log.length, 1)
  assert.equal(p.pending.length, 0)
  assert.equal(state.people.owner, 'Test')
  forgetSession(state)
  assert.deepEqual(state.profiles, [local])
  assert.equal(state.active, local.id)
  assert.equal(state.auth, null)
})
