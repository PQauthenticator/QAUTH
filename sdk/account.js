import { bytes, encode, decode, check, dsa, random } from './shared.js'
export const limit = 700000
const context = (...args) => bytes(JSON.stringify(['QAUTH/cloud/1', ...args]))
const hash = async (b) => encode(new Uint8Array(await crypto.subtle.digest('SHA-384', b)))
export const identifier = (pub) => hash(decode(pub, dsa.lengths.publicKey))
export async function derive(raw, origin, usage, bits = 256) {
  const base = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveBits'])
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-384', salt: context(origin), info: context(usage) },
      base,
      bits,
    ),
  )
}
// The recovery secret itself is never retained by the account or sent to the service.
export async function accountSecret(raw, origin) {
  try {
    return encode(await derive(raw, origin, 'account'))
  } finally {
    raw.fill(0)
  }
}
export async function credentials(secret, origin) {
  const seed = await derive(decode(secret, 32), origin, 'ML-DSA-65')
  try {
    return dsa.keygen(seed)
  } finally {
    seed.fill(0)
  }
}
export async function accountId(secret, origin) {
  const pair = await credentials(secret, origin)
  try {
    return await identifier(encode(pair.publicKey))
  } finally {
    pair.secretKey.fill(0)
  }
}
async function vaultKey(secret, origin) {
  const raw = await derive(decode(secret, 32), origin, 'AES-256-GCM')
  try {
    return await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
  } finally {
    raw.fill(0)
  }
}
export async function sealEntries(origin, link, data) {
  const iv = random(12)
  const body = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: context('snapshot', origin, link.id, link.generation, link.rev + 1),
    },
    await vaultKey(link.secret, origin),
    bytes(JSON.stringify({ codes: data.codes, passwords: data.passwords, commit: link.dirty })),
  )
  if (body.byteLength > limit * 0.75) throw Error('SIZE')
  return { iv: encode(iv), body: encode(new Uint8Array(body)) }
}
export async function openEntries(origin, link, row) {
  check(
    row.rev > 0 &&
      /^[a-zA-Z0-9_-]{32}$/.test(row.generation) &&
      (!link.rev || link.generation === row.generation) &&
      Number.isSafeInteger(row.rev) &&
      row.rev >= link.rev &&
      row.packet.body.length <= limit,
  )
  const plain = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: decode(row.packet.iv, 12),
      additionalData: context('snapshot', origin, link.id, row.generation, row.rev),
    },
    await vaultKey(link.secret, origin),
    decode(row.packet.body),
  )
  const data = JSON.parse(new TextDecoder().decode(plain))
  check(typeof data.commit === 'string' && data.commit.length === 32)
  return data
}
export async function proof(origin, p) {
  return context(
    'request',
    origin,
    p.id,
    p.nonce,
    p.expires,
    p.op,
    p.rev,
    p.generation,
    p.packet?.iv ?? null,
    p.packet ? await hash(bytes(p.packet.body)) : null,
  )
}
export async function signRequest(origin, link, challenge, op, packet) {
  const keys = await credentials(link.secret, origin)
  try {
    const pub = encode(keys.publicKey)
    check((await identifier(pub)) === link.id)
    const p = {
      id: link.id,
      pub,
      op,
      nonce: challenge.nonce,
      expires: challenge.expires,
      rev: link.rev,
      generation: link.generation,
      packet,
    }
    p.signature = encode(dsa.sign(await proof(origin, p), keys.secretKey))
    return p
  } finally {
    keys.secretKey.fill(0)
  }
}
