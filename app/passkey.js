import { bytes, random, encode, decode, check } from '../sdk/shared.js'
import { openVault, storageKey } from './vault.js'
export const passkeySlot = 'qauth.prf.v1'
export const webApp =
  ['https:', 'http:'].includes(location.protocol) && !window.Capacitor?.isNativePlatform?.()
export const supported =
  webApp &&
  isSecureContext &&
  !!window.PublicKeyCredential &&
  !!navigator.credentials?.create &&
  !!navigator.credentials?.get
export function hasPasskey() {
  try {
    return supported && !!localStorage.getItem(passkeySlot)
  } catch {
    return false
  }
}
function aad(slot) {
  return bytes(JSON.stringify(['QAUTH/PRF/v1', location.origin, slot.id, slot.salt]))
}
export async function wrappingKey(slot) {
  const id = decode(slot.id)
  const credential = await navigator.credentials.get({
    publicKey: {
      challenge: random(32),
      timeout: 60000,
      userVerification: 'required',
      allowCredentials: [{ type: 'public-key', id }],
      extensions: { prf: { eval: { first: decode(slot.input, 32) } } },
    },
  })
  check(credential && encode(new Uint8Array(credential.rawId)) === slot.id)
  const result = credential.getClientExtensionResults().prf?.results?.first
  if (!result || result.byteLength !== 32) throw new Error('NO_PRF')
  try {
    return await crypto.subtle.importKey('raw', result, { name: 'AES-GCM' }, false, [
      'wrapKey',
      'unwrapKey',
    ])
  } finally {
    new Uint8Array(result).fill(0)
  }
}
// No authentication decision is sent to a server. The authenticator supplies a secret
// for local key unwrapping. A successful WebAuthn UI alone never unlocks the vault.
export async function openWithPasskey(record) {
  const slot = JSON.parse(localStorage.getItem(passkeySlot))
  check(slot.salt === JSON.parse(record).salt)
  const wrap = await wrappingKey(slot)
  const key = await crypto.subtle.unwrapKey(
    'raw',
    decode(slot.wrapped, 48),
    wrap,
    { name: 'AES-GCM', iv: decode(slot.iv, 12), additionalData: aad(slot) },
    'AES-GCM',
    false,
    ['encrypt', 'decrypt']
  )
  const vault = await openVault(key, record)
  check(
    localStorage.getItem(storageKey) === record &&
      localStorage.getItem(passkeySlot) === JSON.stringify(slot)
  )
  return { ...vault, record }
}
