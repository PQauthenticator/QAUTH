import { bytes, payload, check, decode, dsa, encode } from './shared.js'
export function enrollmentMessage(c, keys) {
  return bytes(
    JSON.stringify(['QAUTH/enroll/1', encode(payload(c, 'approve')), keys.dsa, keys.kem]),
  )
}
// Call after opening the enrollment envelope and confirming the account,
// service origin and comparison number in a dedicated enrollment prompt.
export function signEnrollment(c, identity) {
  check(Date.now() < c.expires)
  const sk = decode(identity.privateKeys.dsa, dsa.lengths.secretKey)
  try {
    return { id: c.id, signature: encode(dsa.sign(enrollmentMessage(c, identity.publicKeys), sk)) }
  } finally {
    sk.fill(0)
  }
}
