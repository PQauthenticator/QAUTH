import {
  check,
  token,
  dsa,
  kem,
  payload,
  messageCipher,
  random,
  encode,
  decode,
  bytes,
  ttl,
} from './shared.js'

// One process per store. For a cluster, replace the maps with an atomic shared store.
export function createVerifier(origin, store = {}) {
  const url = new URL(origin)
  check(
    url.origin === origin &&
      (url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))
  )
  const devices = store.devices || new Map(),
    pending = store.pending || new Map()
  function sweep() {
    for (const [id, r] of pending) if (r.c.expires <= Date.now()) pending.delete(id)
  }
  function get(id) {
    const r = pending.get(id)
    check(r && devices.has(r.c.device) && Date.now() < r.c.expires)
    return r
  }
  return {
    // Only call after the host application authorizes device enrollment.
    register(account, publicKeys) {
      check(typeof account === 'string' && account.length > 0 && account.length <= 128)
      const device = token()
      devices.set(device, {
        account,
        sign: decode(publicKeys.dsa, dsa.lengths.publicKey),
        encrypt: decode(publicKeys.kem, kem.lengths.publicKey),
      })
      return { origin, account, device }
    },
    revoke(device) {
      devices.delete(device)
      for (const [id, r] of pending) if (r.c.device === device) pending.delete(id)
    },
    async begin(device, session) {
      sweep()
      const d = devices.get(device)
      check(d && typeof session === 'string' && session.length >= 16 && pending.size < 1000)
      const id = token(),
        issued = Date.now()
      const code = String(new DataView(random(4).buffer).getUint32(0) % 1000000).padStart(6, '0')
      const c = {
        origin,
        device,
        account: d.account,
        id,
        nonce: token(),
        code,
        issued,
        expires: issued + ttl,
      }
      const { cipherText, sharedSecret } = kem.encapsulate(d.encrypt)
      const iv = random(12)
      const body = await messageCipher(sharedSecret, id, iv, bytes(JSON.stringify(c)), 'encrypt')
      check(devices.has(device))
      pending.set(id, { session, c, status: 'pending' })
      return {
        id,
        code,
        expires: c.expires,
        envelope: { id, wrapped: encode(cipherText), iv: encode(iv), body: encode(body) },
      }
    },
    finish({ id, decision, signature }) {
      const r = get(id)
      check(r.status === 'pending')
      const sig = decode(signature, dsa.lengths.signature)
      check(dsa.verify(sig, payload(r.c, decision), devices.get(r.c.device).sign))
      check(Date.now() < r.c.expires)
      r.status = decision === 'approve' ? 'approved' : 'denied'
      return r.status
    },
    // A login may be granted ONLY for a consumed "approved" result in its original session.
    consume(id, session) {
      const r = get(id)
      check(session === r.session)
      if (r.status !== 'pending') pending.delete(id)
      return { status: r.status, account: r.c.account, device: r.c.device }
    },
  }
}
