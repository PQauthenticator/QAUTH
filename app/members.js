import { accountSecret, credentials, identifier, sealEntries, openEntries } from '../sdk/account.js'
import { authority, sign, operation, makePolicy, unseal, listDevices } from '../sdk/membership.js'
import { createIdentity } from '../sdk/device.js'
import { check, encode, random, token } from '../sdk/shared.js'
import { portable, recoveryBytes } from './secure.js'
import { post, linkFor, legacyRequest } from './transport.js'

async function admin(code, origin) {
  const owner = await authority(recoveryBytes(code), origin)
  const legacy = await accountSecret(recoveryBytes(code), origin)
  const pair = await credentials(legacy, origin)
  try {
    const pub = encode(pair.publicKey)
    return {
      owner,
      id: await identifier(pub),
      bootstrap: { publicKeys: { dsa: pub }, privateKeys: { dsa: encode(pair.secretKey) } },
    }
  } finally {
    pair.secretKey.fill(0)
  }
}
export async function signed(
  link,
  op,
  packet,
  origin = location.origin,
  call = post,
  auth,
  policy,
) {
  const { nonce, expires } = await call('challenge', { id: link.id })
  const who = auth?.owner ?? link.member
  const p = {
    v: 2,
    id: link.id,
    rev: link.rev,
    generation: link.generation,
    nonce,
    expires,
    op,
    packet,
    policy,
    pub: who.publicKeys.dsa,
  }
  const msg = operation(origin, p)
  p.signature = sign(msg, who)
  if (auth)
    p.bootstrap = { pub: auth.bootstrap.publicKeys.dsa, signature: sign(msg, auth.bootstrap) }
  const result = await call('request', p)
  if (result.revoked) throw Error('REVOKED')
  return result
}
async function linked(link, policy, secret) {
  return {
    ...link,
    v: 2,
    secret,
    devices: await listDevices(policy),
    device: await identifier(link.member.publicKeys.dsa),
  }
}
export async function incoming(origin, link, row) {
  const policy = row.packet.policy
  const secret = await unseal(origin, link, policy, link.member)
  return linked(link, policy, secret)
}
// A verified recovery key is required for all roster changes. It is never
// persisted in the member link. Every edit rotates the snapshot key.
async function update(auth, link, devices, data, origin, call) {
  check(devices.length >= 1)
  if (devices.length > 10) throw Error('FULL')
  const raw = random(32)
  const policy = await makePolicy(origin, link, auth.owner, devices, raw)
  const secret = encode(raw)
  raw.fill(0)
  const next = await linked({ ...link, dirty: token() }, policy, secret)
  const packet = await sealEntries(origin, next, data)
  const row = await signed(next, 'manage', packet, origin, call, auth, policy)
  check(!row.conflict && row.rev === link.rev + 1 && row.generation === link.generation)
  return { ...next, rev: row.rev, updated: row.updated, dirty: null }
}
export async function enableProtected(code, data, origin = location.origin, call = post) {
  const auth = await admin(code, origin),
    member = createIdentity()
  const current = data.cloud
  if (current) check(current.id === auth.id && !current.dirty && current.rev > 0 && current.v !== 2)
  const link = {
    id: auth.id,
    owner: auth.owner.publicKeys.dsa,
    member,
    rev: current?.rev ?? 0,
    generation: current?.generation ?? token(),
  }
  return update(auth, link, [member.publicKeys], data, origin, call)
}
export async function prepareRestore(code, origin = location.origin, call = post, reset = false) {
  const auth = await admin(code, origin)
  const link = { id: auth.id, owner: auth.owner.publicKeys.dsa, rev: 0, generation: token() }
  const row = await signed(link, 'read', undefined, origin, call, auth)
  check(!row.missing)
  if (row.legacy) {
    const old = await linkFor(code, origin)
    const result = await legacyRequest(old, 'read', undefined, origin, call)
    const entries = portable(await openEntries(origin, old, result))
    return {
      entries,
      join: async () => ({
        ...old,
        rev: result.rev,
        generation: result.generation,
        updated: result.updated,
        dirty: null,
      }),
    }
  }
  link.generation = row.generation
  const policy = row.packet.policy
  link.secret = await unseal(origin, link, policy, auth.owner)
  const entries = portable(await openEntries(origin, link, row))
  link.rev = row.rev
  link.member = createIdentity()
  if (policy.devices.length >= 10 && !reset) throw Error('FULL')
  return {
    entries,
    join: () =>
      update(
        auth,
        link,
        [...(reset && policy.devices.length === 10 ? [] : policy.devices), link.member.publicKeys],
        entries,
        origin,
        call,
      ),
  }
}
export async function restoreProtected(code, origin = location.origin, call = post) {
  const { entries, join } = await prepareRestore(code, origin, call)
  return { ...entries, cloud: await join() }
}
export async function manage(code, data, action, target, origin = location.origin, call = post) {
  const link = data.cloud,
    auth = await admin(code, origin)
  check(
    link.id === auth.id && auth.owner.publicKeys.dsa === link.owner && link.v === 2 && !link.dirty,
  )
  if (action === 'remove') {
    const r = await signed(link, 'remove', undefined, origin, call, auth)
    check(r.removed)
    return {}
  }
  const row = await signed({ ...link, rev: 0 }, 'read', undefined, origin, call, auth)
  check(row.rev === link.rev && row.generation === link.generation)
  const policy = row.packet.policy
  const secret = await unseal(origin, link, policy, auth.owner)
  const current = await openEntries(origin, { ...link, secret }, row)
  let devices = policy.devices
  check(devices.some((m) => m.dsa === link.member.publicKeys.dsa))
  let member
  if (action === 'revoke') {
    const ids = await listDevices(policy)
    const index = ids.findIndex((m) => m.id === target)
    check(index >= 0 && target !== link.device)
    devices = devices.filter((_, i) => i !== index)
  } else if (action === 'add') {
    member = createIdentity()
    devices = [...devices, member.publicKeys]
  } else check(action === 'rotate')
  const cloud = await update(auth, link, devices, current, origin, call)
  if (!member) return { cloud }
  return { cloud, grant: { ...cloud, member, device: await identifier(member.publicKeys.dsa) } }
}
