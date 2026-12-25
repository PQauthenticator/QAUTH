import { bytes, check, encode, decode, kem, dsa, random, token } from './shared.js'
const label = 'QAUTH/device-copy/v1'
const serialize = (...parts) => bytes(JSON.stringify([label, ...parts]))
const hash = async (b) => new Uint8Array(await crypto.subtle.digest('SHA-256', b))
const b64 = (b) => encode(new Uint8Array(b))
export const maxLife = 180000
export const linkText = (s) =>
  'QAUTH1.' + encode(s).replace(/=+$/, '').replaceAll('/', '_').replaceAll('+', '-')
export async function parseLink(text) {
  check(/^QAUTH1\.[a-zA-Z0-9_-]{43}$/.test(text))
  const secret = decode(text.slice(7).replaceAll('_', '/').replaceAll('-', '+') + '=', 32)
  const derive = async (usage) => {
    const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits'])
    return new Uint8Array(
      await crypto.subtle.deriveBits(
        {
          name: 'HKDF',
          salt: bytes(label),
          info: bytes(usage),
          hash: 'SHA-256',
        },
        key,
        256
      )
    )
  }
  const id = encode(await derive('locator')),
    write = encode(await derive('publish'))
  const mac = await crypto.subtle.importKey(
    'raw',
    await derive('offer'),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  )
  return { id, write, mac, secret }
}
const offerBytes = (o, origin) => serialize('offer', origin, o.id, o.expires, o.pk)
export async function createInvite(origin) {
  const text = linkText(random(32)),
    link = await parseLink(text),
    keys = kem.keygen()
  const offer = {
    id: link.id,
    expires: Date.now() + maxLife,
    pk: encode(keys.publicKey),
  }
  offer.tag = b64(await crypto.subtle.sign('HMAC', link.mac, offerBytes(offer, origin)))
  const read = token()
  const writer = encode(await hash(bytes(link.write)))
  return { origin, text, link, offer, keys, read, writer }
}
export async function verifyOffer(origin, link, o) {
  check(
    o.id === link.id &&
      Number.isSafeInteger(o.expires) &&
      o.expires > Date.now() &&
      o.expires <= Date.now() + maxLife + 15000
  )
  decode(o.pk, kem.lengths.publicKey)
  check(await crypto.subtle.verify('HMAC', link.mac, decode(o.tag, 32), offerBytes(o, origin)))
  const fingerprint = await hash(serialize('compare', origin, o.id, o.pk, o.tag))
  return Array.from(fingerprint.slice(0, 4), (n) => n.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()
}
async function channel(shared, link) {
  const k = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey'])
  shared.fill(0)
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: link.secret,
      info: serialize('aes', link.id),
    },
    k,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  )
}
const transcript = (origin, offer, wrapped) =>
  serialize('channel', origin, offer.id, offer.pk, offer.expires, offer.tag, wrapped)
export async function sendCopy(origin, link, offer, data) {
  await verifyOffer(origin, link, offer)
  const { cipherText, sharedSecret } = kem.encapsulate(decode(offer.pk, kem.lengths.publicKey))
  const wrapped = encode(cipherText),
    iv = random(12),
    key = await channel(sharedSecret, link)
  const context = transcript(origin, offer, wrapped)
  const payload = JSON.stringify({
    codes: data.codes,
    passwords: data.passwords,
    cloud: data.cloud,
  })
  const pub = data.identity.publicKeys.dsa,
    sk = decode(data.identity.privateKeys.dsa, dsa.lengths.secretKey)
  let signature
  try {
    signature = encode(dsa.sign(serialize('approve', b64(context), pub, payload), sk))
  } finally {
    sk.fill(0)
  }
  const body = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: context },
    key,
    bytes(JSON.stringify({ pub, payload, signature }))
  )
  check(offer.expires > Date.now())
  return { wrapped, iv: encode(iv), body: b64(body) }
}
export async function receiveCopy(invite, packet) {
  const { offer, origin, link, keys } = invite
  check(!invite.used && typeof packet.body === 'string' && packet.body.length < 720000)
  await verifyOffer(origin, link, offer)
  const ss = kem.decapsulate(decode(packet.wrapped, kem.lengths.cipherText), keys.secretKey)
  const context = transcript(origin, offer, packet.wrapped)
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: decode(packet.iv, 12), additionalData: context },
    await channel(ss, link),
    decode(packet.body)
  )
  const { pub, payload, signature } = JSON.parse(new TextDecoder().decode(plain))
  check(
    dsa.verify(
      decode(signature, dsa.lengths.signature),
      serialize('approve', b64(context), pub, payload),
      decode(pub, dsa.lengths.publicKey)
    )
  )
  check(!invite.used && offer.expires > Date.now())
  invite.used = true
  keys.secretKey.fill(0)
  return JSON.parse(payload)
}
