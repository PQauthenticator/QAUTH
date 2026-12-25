import { createVerifier } from './sdk/index.js'
import { token, check, random } from './sdk/shared.js'

export const demoAccount = 'demo@qauth.test'
export function demoService(origin) {
  const verifier = createVerifier(origin)
  const pairs = new Map(),
    clients = new Map(),
    sessions = new Map()
  function sweep() {
    for (const [key, r] of clients)
      if (r.until <= Date.now()) {
        verifier.revoke(r.binding.device)
        clients.delete(key)
        pairs.delete(r.pair)
        sessions.delete(r.session)
      }
  }
  async function begin(r) {
    check(!r.request)
    r.session = token()
    r.request = verifier.begin(r.binding.device, r.session)
    const { code, expires, id } = await r.request
    sessions.set(r.session, r)
    return { code, expires, id, session: r.session }
  }
  return async function route(path, p = {}) {
    sweep()
    if (path === 'new') {
      check(clients.size < 300)
      const binding = verifier.register(demoAccount, p.keys)
      const access = token()
      const pair = Array.from(random(6), (x) => x.toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase()
      const until = Date.now() + 120000
      const r = { binding, until, pair }
      clients.set(access, r)
      if (p.single) return { binding, access, ...(await begin(r)) }
      pairs.set(pair, r)
      return { binding, access, pair, until }
    }
    if (path === 'start') {
      const r = pairs.get(p.pair)
      check(r)
      pairs.delete(p.pair)
      r.until = Date.now() + 90000
      return begin(r)
    }
    if (path === 'status') {
      check(sessions.has(p.session))
      const result = verifier.consume(p.id, p.session)
      if (result.status !== 'pending') sessions.delete(p.session)
      return { status: result.status }
    }
    const r = clients.get(p.access)
    check(r)
    if (path === 'poll') return { envelope: (await r.request)?.envelope }
    if (path === 'finish') {
      check(r.request && (await r.request).id === p.reply.id)
      return { status: verifier.finish(p.reply) }
    }
    throw Error('Invalid action')
  }
}
