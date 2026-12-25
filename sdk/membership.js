import { bytes, check, random, encode, decode, dsa, kem, token } from './shared.js'
import { derive, identifier } from './account.js'

// Recovery authority is derived directly from the original recovery bytes.
// The shared credential stored by legacy clients cannot derive these keys.
export async function authority(raw, origin) {
  const a = await derive(raw, origin, 'owner-signing-v2')
  const b = await derive(raw, origin, 'owner-recovery-v2', 512)
  try {
    const sign = dsa.keygen(a),
      encryption = kem.keygen(b)
    return {
      publicKeys: { dsa: encode(sign.publicKey), kem: encode(encryption.publicKey) },
      privateKeys: { dsa: encode(sign.secretKey), kem: encode(encryption.secretKey) },
    }
  } finally {
    a.fill(0)
    b.fill(0)
    raw.fill(0)
  }
}
const context = (...args) => bytes(JSON.stringify(['QAUTH/membership/2', ...args]))
export function sign(data, identity) {
  const key = decode(identity.privateKeys.dsa, dsa.lengths.secretKey)
  try {
    return encode(dsa.sign(data, key))
  } finally {
    key.fill(0)
  }
}
export function verify(data, pub, signature) {
  check(
    dsa.verify(decode(signature, dsa.lengths.signature), data, decode(pub, dsa.lengths.publicKey)),
  )
}
export function operation(origin, p) {
  return context(
    'request',
    origin,
    p.id,
    p.generation,
    p.rev,
    p.op,
    p.pub,
    p.nonce,
    p.expires,
    p.packet ?? null,
    p.policy ?? null,
  )
}
const roster = (origin, id, generation, policy) =>
  context('policy', origin, id, generation, policy.epoch, policy.owner, policy.devices)
const binding = (origin, id, generation, epoch, pub) =>
  context('wrap', origin, id, generation, epoch, pub.dsa, pub.kem)
async function key(shared, info) {
  try {
    const base = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey'])
    return await crypto.subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-384',
        salt: context('salt'),
        info: await crypto.subtle.digest('SHA-384', info),
      },
      base,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    )
  } finally {
    shared.fill(0)
  }
}
export async function makePolicy(origin, link, owner, devices, secret) {
  const epoch = token()
  async function seal(pub) {
    const { sharedSecret, cipherText } = kem.encapsulate(decode(pub.kem, kem.lengths.publicKey))
    const iv = random(12),
      info = binding(origin, link.id, link.generation, epoch, pub)
    const body = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: info },
      await key(sharedSecret, info),
      secret,
    )
    return {
      dsa: pub.dsa,
      kem: pub.kem,
      added: pub.added || Date.now(),
      ct: encode(cipherText),
      iv: encode(iv),
      body: encode(new Uint8Array(body)),
    }
  }
  const policy = {
    epoch,
    owner: await seal(owner.publicKeys),
    devices: await Promise.all(devices.map(seal)),
  }
  policy.signature = sign(roster(origin, link.id, link.generation, policy), owner)
  return policy
}
export function verifyPolicy(origin, id, generation, policy, owner) {
  check(policy.owner.dsa === owner && /^[\w-]{32}$/.test(policy.epoch))
  check(Array.isArray(policy.devices) && policy.devices.length > 0 && policy.devices.length <= 10)
  const used = new Set()
  for (const m of [policy.owner, ...policy.devices]) {
    check(Number.isSafeInteger(m.added) && !used.has(m.dsa) && !used.has(m.kem))
    used.add(m.dsa)
    used.add(m.kem)
    decode(m.dsa, dsa.lengths.publicKey)
    decode(m.kem, kem.lengths.publicKey)
    decode(m.ct, kem.lengths.cipherText)
    decode(m.iv, 12)
    decode(m.body, 48)
  }
  verify(roster(origin, id, generation, policy), owner, policy.signature)
}
export async function unseal(origin, link, policy, identity) {
  verifyPolicy(origin, link.id, link.generation, policy, link.owner)
  const pub = identity.publicKeys
  const m = [policy.owner, ...policy.devices].find((m) => m.dsa === pub.dsa && m.kem === pub.kem)
  if (!m) throw Error('REVOKED')
  const sk = decode(identity.privateKeys.kem, kem.lengths.secretKey)
  try {
    const shared = kem.decapsulate(decode(m.ct, kem.lengths.cipherText), sk)
    const info = binding(origin, link.id, link.generation, policy.epoch, pub)
    return encode(
      new Uint8Array(
        await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: decode(m.iv, 12), additionalData: info },
          await key(shared, info),
          decode(m.body, 48),
        ),
      ),
    )
  } finally {
    sk.fill(0)
  }
}
export async function listDevices(policy) {
  return Promise.all(
    policy.devices.map(async (m) => ({ id: await identifier(m.dsa), added: m.added })),
  )
}
