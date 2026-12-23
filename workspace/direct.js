// Browser-to-browser connection. No external signalling, STUN or TURN service.
// The user exchanges authenticated offers and answers over a trusted channel.
import { open, seal, batches, outgoing } from './peer.js'
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
export function direct(link, read, accept, status) {
  const pc = new RTCPeerConnection({ iceServers: [] })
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
    await send({ known: (await read()).log.map((c) => c.id) })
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
        if (Array.isArray(msg.known)) {
          const profile = await read()
          const current = profile.links.find((l) => l.id === link.id)
          for (const changes of batches(outgoing(profile, current, msg.known))) await send({ changes })
        } else {
          await accept(msg.changes)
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
