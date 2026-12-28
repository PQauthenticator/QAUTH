import { Secret } from 'otpauth'
import { parseAccount } from './vault.js'

function requireValid(ok) {
  if (!ok) throw Error('Invalid transfer')
}

// Only the two protobuf message layouts used by offline migration v1.
// Reject unknown or repeated scalar fields rather than guessing their meaning.
function message(bytes, root) {
  let offset = 0
  const fields = new Map()
  function integer() {
    let value = 0n
    for (let n = 0n; n < 10n; n++) {
      const b = bytes[offset++]
      requireValid(b !== undefined && (n < 9n || b <= 1))
      value |= BigInt(b & 127) << (7n * n)
      if (b < 128) return value
    }
    throw Error('Invalid integer')
  }
  while (offset < bytes.length) {
    const tag = Number(integer()),
      id = Math.floor(tag / 8)
    requireValid(id >= 1 && id <= (root ? 5 : 7))
    const repeated = root && id === 1
    requireValid(repeated || !fields.has(id))
    if (id <= (root ? 1 : 3)) {
      requireValid(tag % 8 === 2)
      const size = Number(integer())
      requireValid(size <= bytes.length - offset)
      const part = bytes.subarray(offset, offset + size)
      offset += size
      if (repeated) {
        const list = fields.get(id) || []
        requireValid(list.length < 50)
        list.push(part)
        fields.set(id, list)
      } else fields.set(id, part)
    } else {
      requireValid(tag % 8 === 0)
      fields.set(id, integer())
    }
  }
  return fields
}

const utf8 = new TextDecoder('utf-8', { fatal: true })
function account(bytes) {
  const f = message(bytes, false)
  const algorithm = ['SHA1', 'SHA1', 'SHA256', 'SHA512'][Number(f.get(4) ?? 0)]
  const digits = [6, 6, 8][Number(f.get(5) ?? 0)]
  if (f.get(6) !== 2n || !algorithm || !digits || f.get(7)) return null
  const raw = f.get(1)
  if (!raw || raw.length < 10 || raw.length > 320) return null
  let label = utf8.decode(f.get(2)).trim(),
    issuer = utf8.decode(f.get(3)).trim()
  const split = label.indexOf(':')
  if (split > 0 && (!issuer || issuer === label.slice(0, split).trim())) {
    issuer = label.slice(0, split).trim()
    label = label.slice(split + 1).trim()
  }
  if (!issuer) {
    issuer = label
    label = ''
  }
  if (
    !issuer ||
    issuer.length > 100 ||
    label.length > 150 ||
    /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(issuer + label)
  )
    return null
  const key = new Secret({ buffer: raw.slice().buffer }).base32
  return { ...parseAccount(key, issuer, label), algorithm, digits }
}

export function addTransfer(previous, text) {
  requireValid(typeof text === 'string' && text.length <= 8192)
  const match = /^otpauth-migration:\/\/offline\/?\?data=([^&#\s]+)$/i.exec(text)
  requireValid(match)
  const encoded = decodeURIComponent(match[1])
  requireValid(/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))
  const msg = message(
    Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)),
    true
  )
  const size = Number(msg.get(3) ?? 1),
    index = Number(msg.get(4) ?? 0),
    id = msg.get(5)
  requireValid(
    msg.get(2) === 1n &&
      msg.has(1) &&
      size > 0 &&
      size <= 100 &&
      index < size &&
      (size === 1 || id !== undefined)
  )
  if (previous && (previous.id !== id || previous.size !== size)) throw Error('Different export')
  const parts = new Map(previous?.parts)
  if (parts.has(index)) throw Error('Already scanned')
  parts.set(index, msg.get(1).map(account))
  return { id, size, parts }
}

export function reviewTransfer(batch, saved) {
  requireValid(batch.parts.size === batch.size)
  const seen = new Set(saved.map((c) => c.secret)),
    codes = []
  let duplicates = 0,
    unsupported = 0
  for (let i = 0; i < batch.size; i++) {
    for (const entry of batch.parts.get(i)) {
      if (!entry) unsupported++
      else if (seen.has(entry.secret)) duplicates++
      else {
        seen.add(entry.secret)
        codes.push(entry)
      }
    }
  }
  return { codes, duplicates, unsupported }
}
