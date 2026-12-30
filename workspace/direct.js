// Browser-to-browser connection. No external signalling, STUN or TURN service.
// The user exchanges authenticated offers and answers over a trusted channel.
import { open, seal, batches, outgoing } from './peer.js'
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
export function direct(link, read, accept, status, revoke) {
  const pc = new RTCPeerConnection({ iceServers: [] })
  let incoming = [], incomingBytes = 0
  let channel,
    queue = Promise.resolve(),
    buffer = '',
    timer,
    deadline
  function close() {
    clearInterval(timer)
    clearTimeout(deadline)
    channel?.close()
    pc.close()
  }
  function run(fn) {
    queue = queue.then(fn).catch((e) => {
      close()
      status('Disconnected. ' + e.message)
    })
  }
  async function send(data) {
    const packet = await seal(link, data, 'rtc')
    for (let i = 0; i < packet.length; i += 16000) {
      while (channel.bufferedAmount > 256000 && channel.readyState === 'open') await wait(20)
      channel.send(packet.slice(i, i + 16000))
    }
    channel.send('!')
  }
  async function request() {
    const profile = await read()
    const current = profile.links.find(l => l.id === link.id)
    // Revocation allows only a stop and the peer's final delivery reports.
    if (current?.revoking) return send({ stop: current.revoking })
    if (current?.stopped) return send({ stopped: current.stopped, reports: current.finalReports || [] })
    await send({ known: profile.log.map((c) => c.id) })
  }
  function attach(ch) {
    if (channel) {
      ch.close()
      return
    }
    channel = ch
    ch.onopen = () => {
      clearTimeout(deadline)
      status('Connected directly. Keep both tabs open.')
      run(request)
      timer = setInterval(() => run(request), 12000)
    }
    ch.onclose = () => {
      clearInterval(timer)
      status('Direct connection closed.')
    }
    ch.onmessage = ({ data }) => {
      if (typeof data !== 'string' || buffer.length + data.length > 16 * 1024 * 1024) {
        close()
        return
      }
      if (data !== '!') {
        buffer += data
        return
      }
      const packet = buffer
      buffer = ''
      run(async () => {
        const msg = await open(link, packet, 'rtc')
        const profile = await read()
        const current = profile.links.find((l) => l.id === link.id)
        if (current?.revoking) {
          if (msg.stopped === current.revoking) {
            await revoke(msg.stopped, msg.reports)
            status('The paired computer confirmed removal.')
            close()
          } else await send({ stop: current.revoking })
        } else if (current?.stopped) {
          await request()
        } else if (!current?.host && typeof msg.stop === 'string') {
          // Acknowledge only after the peer's local checkpoint was cleared.
          await revoke(msg.stop)
          await request()
          status('Sharing ended. This device can no longer apply.')
        } else if (Array.isArray(msg.known)) {
          const parts = batches(outgoing(profile, current, msg.known))
          for (const [index, changes] of parts.entries()) await send({ changes, more:index + 1 < parts.length })
        } else {
          // A later batch can contain a newer stop or employer receipt.
          // Only expose a complete response to the background worker.
          incomingBytes += packet.length
          if (!Array.isArray(msg.changes) || msg.changes.length > 256 || incomingBytes > 128 * 1024 * 1024)
            throw Error('Invalid or oversized sync. No changes were saved.')
          incoming.push(msg.changes)
          if (msg.more === true) return
          await accept(incoming)
          incoming = []
          incomingBytes = 0
          status('Direct updates saved.')
        }
      })
    }
  }
  async function local(desc) {
    await pc.setLocalDescription(desc)
    for (let i = 0; i < 100 && pc.iceGatheringState !== 'complete'; i++) await wait(50)
    return seal(link, pc.localDescription.toJSON(), 'signal')
  }
  async function remote(data, type) {
    const desc = await open(link, data, 'signal')
    if (desc.type !== type) throw Error('Expected an ' + type + '.')
    await pc.setRemoteDescription(desc)
    if (pc.connectionState !== 'connected')
      deadline = setTimeout(
        () => {
          if (pc.connectionState !== 'connected') {
            close()
            status('Direct route timed out. Retry on the same network or pair with a relay.')
          }
        },
        type === 'answer' ? 20000 : 120000,
      )
  }
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed') {
      close()
      status('Direct route unavailable. Try the same network or use a relay.')
    }
  }
  return {
    close,
    offer: async () => {
      attach(pc.createDataChannel('fja'))
      return local(await pc.createOffer())
    },
    answer: async (offer) => {
      pc.ondatachannel = (e) => attach(e.channel)
      await remote(offer, 'offer')
      return local(await pc.createAnswer())
    },
    finish: (answer) => remote(answer, 'answer'),
  }
}
