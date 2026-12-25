import { check, dsa, kem, messageCipher, decode, encode, ttl, payload } from './shared.js'
export function createIdentity() {
  const signing = dsa.keygen(),
    encryption = kem.keygen()
  return {
    publicKeys: { dsa: encode(signing.publicKey), kem: encode(encryption.publicKey) },
    privateKeys: { dsa: encode(signing.secretKey), kem: encode(encryption.secretKey) },
  }
}
// Get the expected registration from trusted local state, never from the envelope.
export async function openRequest(envelope, privateKeys, expected) {
  const { id, wrapped, iv, body } = envelope
  check(/^[\w-]{32}$/.test(id) && typeof body === 'string' && body.length < 4096)
  const ss = kem.decapsulate(
    decode(wrapped, kem.lengths.cipherText),
    decode(privateKeys.kem, kem.lengths.secretKey)
  )
  const raw = await messageCipher(ss, id, decode(iv, 12), decode(body), 'decrypt')
  const c = JSON.parse(new TextDecoder().decode(raw))
  check(
    c.id === id &&
      c.origin === expected.origin &&
      c.account === expected.account &&
      c.device === expected.device
  )
  check(
    Number.isSafeInteger(c.issued) &&
      c.issued <= Date.now() + 10000 &&
      c.expires === c.issued + ttl &&
      Date.now() < c.expires
  )
  check(/^[0-9]{6}$/.test(c.code) && /^[\w-]{32}$/.test(c.nonce))
  return Object.freeze(c)
}
export function signDecision(c, decision, privateKeys) {
  check(Date.now() < c.expires)
  const key = decode(privateKeys.dsa, dsa.lengths.secretKey)
  try {
    return { id: c.id, decision, signature: encode(dsa.sign(payload(c, decision), key)) }
  } finally {
    key.fill(0)
  }
}
