import { signed, incoming } from './members.js'
import { check } from '../sdk/shared.js'
import { openEntries, sealEntries } from '../sdk/account.js'
import { portable } from './secure.js'
import { post, linkFor, legacyRequest } from './transport.js'
export { linkFor }
export async function request(link, op, packet, origin = location.origin, call = post) {
  return (link.v === 2 ? signed : legacyRequest)(link, op, packet, origin, call)
}
const clean = (link, row) => ({
  ...link,
  generation: row.generation,
  rev: row.rev,
  updated: row.updated,
  dirty: null,
})
async function unpack(origin, link, row) {
  if (link.v === 2) link = await incoming(origin, link, row)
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
