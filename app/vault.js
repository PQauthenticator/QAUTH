import { bytes, encode, decode, random, check } from '../sdk/shared.js'
import { createIdentity } from '../sdk/device.js'
import { TOTP, Secret } from 'otpauth'
const iterations = 600000
const aad = bytes('QAUTH/vault/v1')
export const storageKey = 'qauth.v1'
export async function derive(password, salt, forWrapping = false) {
  const input = await crypto.subtle.importKey('raw', bytes(password), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    input,
    { name: 'AES-GCM', length: 256 },
    forWrapping,
    ['encrypt', 'decrypt']
  )
}
export async function seal({ key, salt, data }) {
  const iv = random(12)
  const body = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad },
    key,
    bytes(JSON.stringify(data))
  )
  return JSON.stringify({
    v: 1,
    salt: encode(salt),
    iv: encode(iv),
    body: encode(new Uint8Array(body)),
  })
}
export async function unlock(password, record) {
  const obj = JSON.parse(record)
  check(obj.v === 1)
  const salt = decode(obj.salt, 16)
  return openVault(await derive(password, salt), record)
}
export async function openVault(key, record) {
  const obj = JSON.parse(record)
  check(obj.v === 1)
  const salt = decode(obj.salt, 16)
  const data = JSON.parse(
    new TextDecoder().decode(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: decode(obj.iv, 12), additionalData: aad },
        key,
        decode(obj.body)
      )
    )
  )
  check(Array.isArray(data.codes) && Array.isArray(data.passwords) && data.identity.privateKeys)
  return { data, key, salt }
}
export async function createVault(password) {
  const salt = random(16),
    key = await derive(password, salt)
  return {
    salt,
    key,
    data: { identity: createIdentity(), codes: [], passwords: [] },
  }
}
export function parseAccount(input, issuer = '', label = '') {
  let secret = input.trim(),
    algorithm = 'SHA1',
    digits = 6,
    period = 30
  if (/^otpauth:/i.test(secret)) {
    const url = new URL(secret),
      p = url.searchParams
    check(url.host === 'totp' && !url.username && !url.password && !url.hash)
    for (const k of ['secret', 'issuer', 'digits', 'period', 'algorithm'])
      check(p.getAll(k).length <= 1)
    const name = decodeURIComponent(url.pathname.slice(1)),
      split = name.indexOf(':')
    const prefix = split < 0 ? '' : name.slice(0, split).trim()
    check(!prefix || !p.has('issuer') || prefix === p.get('issuer'))
    label = name.slice(split + 1).trim()
    issuer = p.get('issuer') || prefix || issuer || label
    secret = p.get('secret') || ''
    if (p.has('algorithm')) algorithm = p.get('algorithm').toUpperCase().replace('-', '')
    if (p.has('digits')) digits = Number(p.get('digits'))
    if (p.has('period')) period = Number(p.get('period'))
  }
  secret = secret.toUpperCase().replace(/[\s-]/g, '').replace(/=+$/, '')
  check(
    /^[A-Z2-7]{16,512}$/.test(secret) && Secret.fromBase32(secret).base32.replace(/=+$/, '') === secret
  )
  check(
    ['SHA1', 'SHA256', 'SHA512'].includes(algorithm) &&
      [6, 8].includes(digits) &&
      Number.isInteger(period) &&
      period >= 10 &&
      period <= 120
  )
  check(issuer.trim().length > 0 && issuer.length <= 100 && label.length <= 150)
  return {
    issuer: issuer.trim(),
    label: label.trim(),
    secret,
    algorithm,
    digits,
    period,
    id: crypto.randomUUID(),
  }
}
export const codeAt = (item, timestamp) => new TOTP(item).generate({ timestamp })
export const generatePassword = () =>
  Array.from(
    random(24),
    (n) => 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!$%&*+-'[n & 63]
  ).join('')
