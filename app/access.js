import { random, encode, check } from '../sdk/shared.js'
import { storageKey } from './vault.js'
import { wrappingKey, supported } from './passkey.js'
import { unlockSecure, protect } from './secure.js'

export async function createPasskey(data, code) {
  check(supported)
  const name = 'QAUTH ' + Array.from(random(4), (n) => n.toString(16).padStart(2, '0')).join('')
  const cred = await navigator.credentials.create({
    publicKey: {
      challenge: random(32),
      rp: { name: 'QAUTH' },
      user: { id: random(32), name, displayName: name },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      authenticatorSelection: {
        residentKey: 'required',
        userVerification: 'required',
      },
      extensions: { prf: {} },
      attestation: 'none',
      timeout: 60000,
    },
  })
  if (!cred?.getClientExtensionResults().prf?.enabled) throw Error('NO_PRF')
  const slot = {
    id: encode(new Uint8Array(cred.rawId)),
    input: encode(random(32)),
    origin: location.origin,
  }
  // A second, user-verified get proves that this provider can return the PRF.
  return protect(data, slot, await wrappingKey(slot), code)
}
export async function authenticate(record) {
  const { passkey, v } = JSON.parse(record)
  check(v === 2 && passkey.origin === location.origin)
  const vault = await unlockSecure(record, await wrappingKey(passkey))
  check(localStorage.getItem(storageKey) === record)
  return vault
}
