export { ml_dsa65 as dsa } from '@noble/post-quantum/ml-dsa.js'
export { ml_kem768 as kem } from '@noble/post-quantum/ml-kem.js'
export const bytes = (s) => new TextEncoder().encode(s)
export const encode = (buf) => {
  let s = ''
  for (let i = 0; i < buf.length; i += 8192) s += String.fromCharCode(...buf.subarray(i, i + 8192))
  return btoa(s)
}
export function check(ok) {
  if (!ok) throw new Error('Invalid or expired QAUTH request')
}
export function decode(s, n) {
  check(typeof s === 'string' && (!n || s.length === 4 * Math.ceil(n / 3)))
  const b = Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
  check((!n || b.length === n) && encode(b) === s)
  return b
}
export const random = (n) => crypto.getRandomValues(new Uint8Array(n))
export const token = () => encode(random(24)).replaceAll('+', '-').replaceAll('/', '_')
export const ttl = 90000
export const payload = (c, decision) => {
  check(decision === 'approve' || decision === 'deny')
  return bytes(
    JSON.stringify([
      'QAUTH/login/v1',
      c.origin,
      c.device,
      c.account,
      c.id,
      c.nonce,
      c.code,
      c.issued,
      c.expires,
      decision,
    ])
  )
}
export async function messageCipher(secret, id, iv, input, op) {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey'])
  secret.fill(0)
  const aead = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: bytes(id), info: bytes('QAUTH/v1/login-key') },
    key,
    { name: 'AES-GCM', length: 256 },
    false,
    [op]
  )
  return new Uint8Array(
    await crypto.subtle[op](
      { name: 'AES-GCM', iv, additionalData: bytes('QAUTH/v1/' + id) },
      aead,
      input
    )
  )
}
