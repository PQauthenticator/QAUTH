import { noteExport } from './health.js'
import { encode, decode, random, check, bytes } from '../sdk/shared.js'
import { createIdentity } from '../sdk/device.js'
import { parseAccount, storageKey } from './vault.js'
import { organization } from './organize.js'

const to64 = (b) => encode(new Uint8Array(b))
const format = 'QAUTH/local/2'
const aad = (id, kind) => bytes(JSON.stringify([format, id, kind]))
const alg = (iv, additionalData) => ({ name: 'AES-GCM', iv, additionalData })
const wrapping = async (secret) =>
  crypto.subtle.importKey('raw', secret, 'AES-GCM', false, ['wrapKey', 'unwrapKey'])
export function recoveryBytes(text) {
  const value = text.replace(/[\s-]/g, '').toUpperCase()
  check(/^[0-9A-F]{64}$/.test(value))
  return Uint8Array.from(value.match(/../g), (pair) => parseInt(pair, 16))
}
export function recoveryCode() {
  return Array.from(random(32), (n) => n.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()
    .match(/.{8}/g)
    .join('-')
}
export function portable(data) {
  check(Array.isArray(data.codes) && Array.isArray(data.passwords))
  const codes = data.codes.map((c) => {
    const parsed = parseAccount(c.secret, c.issuer, c.label)
    check(
      ['SHA1', 'SHA256', 'SHA512'].includes(c.algorithm) &&
        [6, 8].includes(c.digits) &&
        Number.isInteger(c.period) &&
        c.period >= 10 &&
        c.period <= 120,
    )
    return {
      ...parsed,
      algorithm: c.algorithm,
      digits: c.digits,
      period: c.period,
      ...organization(c),
    }
  })
  const passwords = data.passwords.map((entry) => {
    const { issuer, label, password } = entry
    check(
      typeof issuer === 'string' &&
        typeof label === 'string' &&
        typeof password === 'string' &&
        issuer.length <= 100 &&
        label.length <= 150 &&
        password.length <= 2048,
    )
    return {
      issuer,
      label,
      password,
      id: crypto.randomUUID(),
      ...organization(entry),
    }
  })
  return { codes, passwords }
}
async function wrap(key, protector, id, kind) {
  const iv = random(12)
  return {
    iv: encode(iv),
    cipher: to64(await crypto.subtle.wrapKey('raw', key, protector, alg(iv, aad(id, kind)))),
  }
}
async function unwrap(slot, protector, id, kind) {
  return crypto.subtle.unwrapKey(
    'raw',
    decode(slot.cipher, 48),
    protector,
    alg(decode(slot.iv, 12), aad(id, kind)),
    'AES-GCM',
    false,
    ['encrypt', 'decrypt'],
  )
}
const binding = (slot) => ['passkey', slot.id, slot.input, slot.origin]
async function encryptSnapshot(data, code, slot, prf) {
  const id = encode(random(32))
  // This key is exportable only during wrapping. Open vault keys are non-extractable.
  const fresh = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, [
    'encrypt',
    'decrypt',
  ])
  const passkey = slot ? { ...slot, ...(await wrap(fresh, prf, id, binding(slot))) } : undefined
  const recovery = await wrap(fresh, await wrapping(recoveryBytes(code)), id, 'recovery')
  const header = { v: 2, id, passkey, recovery }
  const record = await saveSecure({
    header,
    key: fresh,
    data: { ...portable(data), identity: createIdentity(), cloud: data.cloud },
  })
  await recover(record, code)
  return record
}
export async function protect(data, slot, prf, code) {
  return unlockSecure(await encryptSnapshot(data, code, slot, prf), prf)
}
// Legacy-only export uses a fresh recovery key. The source stays unchanged.
export async function migrationBackup(data, code) {
  return backup(await encryptSnapshot(data, code))
}
export async function saveSecure({ header, key, data }) {
  const iv = random(12)
  const body = await crypto.subtle.encrypt(
    alg(iv, aad(header.id, ['data', header.recovery.iv, header.recovery.cipher])),
    key,
    bytes(JSON.stringify(data)),
  )
  return JSON.stringify({ ...header, iv: encode(iv), body: to64(body) })
}
async function read(obj, key) {
  const { id, passkey, recovery } = obj
  check(obj.v === 2 && decode(id, 32) && typeof obj.body === 'string')
  const clear = await crypto.subtle.decrypt(
    alg(decode(obj.iv, 12), aad(id, ['data', recovery.iv, recovery.cipher])),
    key,
    decode(obj.body),
  )
  const data = JSON.parse(new TextDecoder().decode(clear))
  check(Array.isArray(data.codes) && Array.isArray(data.passwords) && data.identity?.privateKeys)
  return { key, data, header: { v: 2, id, passkey, recovery } }
}
export async function unlockSecure(record, prf) {
  const obj = JSON.parse(record)
  const key = await unwrap(obj.passkey, prf, obj.id, binding(obj.passkey))
  return { ...(await read(obj, key)), record }
}
export async function recover(record, code, local = false) {
  const obj = JSON.parse(record)
  const key = await unwrap(obj.recovery, await wrapping(recoveryBytes(code)), obj.id, 'recovery')
  const { data } = await read(obj, key)
  return local && data.cloud ? { ...portable(data), cloud: data.cloud } : portable(data)
}
export function backup(record) {
  const { v, id, recovery, iv, body } = JSON.parse(record)
  check(v === 2)
  return JSON.stringify({ v, id, recovery, iv, body })
}
export function downloadBackup(record) {
  const url = URL.createObjectURL(new Blob([backup(record)], { type: 'application/octet-stream' }))
  const a = document.createElement('a')
  a.download = 'QAUTH-' + new Date().toISOString().slice(0, 10) + '.qauth'
  a.href = url
  document.body.appendChild(a)
  a.click()
  a.remove()
  noteExport(record)
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}
export function commitVault(original, vault) {
  check(localStorage.getItem(storageKey) === original && vault.header.v === 2)
  localStorage.setItem(storageKey, vault.record)
  localStorage.removeItem('qauth.prf.v1')
  localStorage.removeItem('qauth.pending.v2')
}
