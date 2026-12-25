import { createECDH } from 'node:crypto'
import { writeFileSync } from 'node:fs'
const k = createECDH('prime256v1')
k.generateKeys()
writeFileSync(
  '.env',
  'VAPID_PUBLIC_KEY=' +
    k.getPublicKey().toString('base64url') +
    '\nVAPID_PRIVATE_KEY=' +
    k.getPrivateKey().toString('base64url') +
    '\nVAPID_SUBJECT=' +
    (process.env.VAPID_SUBJECT || 'https://example.invalid') +
    '\n',
  { flag: 'wx', mode: 0o600 }
)
console.log(
  'Created .env. Set VAPID_SUBJECT to your real contact URL or mailto address before enabling push.'
)
