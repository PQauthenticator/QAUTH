import { token, check } from '../sdk/shared.js'
import { accountId, accountSecret, signRequest } from '../sdk/account.js'
import { recoveryBytes } from './secure.js'
export async function linkFor(code, origin = location.origin) {
  const secret = await accountSecret(recoveryBytes(code), origin)
  return {
    secret,
    id: await accountId(secret, origin),
    generation: token(),
    rev: 0,
    dirty: token(),
    updated: 0,
  }
}
export async function post(route, body) {
  const r = await fetch('/api/cloud-' + route, {
    method: 'POST',
    credentials: 'omit',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  })
  if (!r.ok) throw Error('UNAVAILABLE')
  return r.json()
}
export async function legacyRequest(link, op, packet, origin = location.origin, call = post) {
  const challenge = await call('challenge', { id: link.id })
  return call('request', await signRequest(origin, link, challenge, op, packet))
}
