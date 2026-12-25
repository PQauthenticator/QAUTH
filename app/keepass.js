import { argon2id, argon2d } from 'hash-wasm'
import { parseAccount } from './vault.js'
const { Kdbx, Credentials, ProtectedValue, CryptoEngine } = window.kdbxweb
CryptoEngine.setArgon2Impl(
  async (password, salt, memorySize, iterations, hashLength, parallelism, type, version) => {
    if (
      memorySize > 131072 ||
      iterations > 40 ||
      parallelism > 16 ||
      version !== 0x13 ||
      ![0, 2].includes(type)
    )
      throw Error('LIMIT')
    const data = await (type === 2 ? argon2id : argon2d)({
      password: new Uint8Array(password),
      salt: new Uint8Array(salt),
      memorySize,
      iterations,
      hashLength,
      parallelism,
      outputType: 'binary',
    })
    return data.buffer
  }
)
const field = (row, name) => {
  const v = row.fields.get(name)
  return typeof v === 'string' ? v : v?.getText?.() || ''
}
export async function readKeePass(file, pass, keyFile, existing) {
  if (!file || file.size > 8388608 || keyFile?.size > 1048576) throw Error('LIMIT')
  const cred = new Credentials(
    pass ? ProtectedValue.fromString(pass) : null,
    keyFile ? await keyFile.arrayBuffer() : null
  )
  const db = await Kdbx.load(await file.arrayBuffer(), cred)
  const passwords = [],
    codes = []
  let skipped = 0
  const seen = new Set(existing.passwords.map((p) => JSON.stringify([p.issuer, p.label])))
  const seeds = new Set(existing.codes.map((c) => c.secret))
  function visit(group) {
    if (group.uuid.id === db.meta.recycleBinUuid?.id) return
    for (const row of group.entries) {
      const issuer = field(row, 'Title').trim(),
        label = field(row, 'UserName'),
        password = field(row, 'Password')
      const otp = field(row, 'otp') || field(row, 'OTP')
      const tag = JSON.stringify([issuer, label])
      if (!issuer || issuer.length > 100 || label.length > 150 || password.length > 2048) {
        skipped++
        continue
      }
      if (password && !seen.has(tag) && !password.includes('{REF:')) {
        seen.add(tag)
        passwords.push({ issuer, label, password, id: crypto.randomUUID() })
      } else if (password || !otp) skipped++
      if (otp) {
        try {
          if (!/^otpauth:\/\/totp\//i.test(otp)) throw Error()
          const account = parseAccount(otp, issuer, label)
          if (seeds.has(account.secret)) throw Error()
          seeds.add(account.secret)
          codes.push(account)
        } catch {
          skipped++
        }
      }
    }
    for (const child of group.groups) visit(child)
  }
  for (const group of db.groups) visit(group)
  return { passwords, codes, skipped }
}
