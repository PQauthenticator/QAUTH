import { token, check } from '../sdk/shared.js'
import { accountId, accountSecret, sealEntries, openEntries, signRequest } from '../sdk/account.js'
import { recoveryBytes, portable } from './secure.js'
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
async function post(route, body) {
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
export async function request(link, op, packet, origin = location.origin, call = post) {
  const challenge = await call('challenge', { id: link.id })
  return call('request', await signRequest(origin, link, challenge, op, packet))
}
const clean = (link, row) => ({
  ...link,
  generation: row.generation,
  rev: row.rev,
  updated: row.updated,
  dirty: null,
})
async function unpack(origin, link, row) {
  const data = await openEntries(origin, link, row)
  return { entries: portable(data), commit: data.commit, cloud: clean(link, row) }
}
export async function restoreCloud(code, origin = location.origin, call = post) {
  const link = await linkFor(code, origin),
    row = await request(link, 'read', undefined, origin, call)
  check(!row.missing)
  const { entries, cloud } = await unpack(origin, link, row)
  return { ...entries, cloud }
}
// Only apply results to the same local snapshot that initiated the request.
export async function reconcile(data, origin = location.origin, call = post) {
  const link = data.cloud
  if (link.dirty) {
    const row = await request(link, 'write', await sealEntries(origin, link, data), origin, call)
    if (!row.conflict) {
      check(row.rev === link.rev + 1 && row.generation === link.generation)
      return { cloud: clean(link, row) }
    }
  }
  const row = await request(link, 'read', undefined, origin, call)
  if (row.missing || (link.rev > 0 && row.generation !== link.generation)) throw Error('MISSING')
  if (row.rev === link.rev && !link.dirty) return { current: true }
  const remote = await unpack(origin, link, row)
  if (link.dirty) {
    // A lost acknowledgement is safe to recover without writing the same change twice.
    if (remote.commit === link.dirty && row.rev === link.rev + 1) return { cloud: remote.cloud }
    return { conflict: remote }
  }
  return { cloud: remote.cloud, entries: remote.entries }
}
