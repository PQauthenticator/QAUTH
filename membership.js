import { identifier, limit } from './sdk/account.js'
import { operation, verify, verifyPolicy } from './sdk/membership.js'
import { check, decode } from './sdk/shared.js'

// Store policy and snapshot in one row. Membership changes, rekey and
// revision advancement must be a single database compare-and-swap.
export async function memberRequest(origin, p, stmt, rate) {
  check(['read', 'write', 'manage', 'remove'].includes(p.op))
  const message = operation(origin, p)
  verify(message, p.pub, p.signature)
  const used = await stmt(
    'DELETE FROM qauth_challenge WHERE nonce=? AND account=? AND expires=? AND expires>? RETURNING account',
    p.nonce,
    p.id,
    p.expires,
    Date.now(),
  ).first()
  check(used)
  const row = await stmt(
    'SELECT generation,revision,packet,updated FROM qauth_cloud WHERE account=?',
    p.id,
  ).first()
  const prev = row && JSON.parse(row.packet)
  const policy = prev?.policy
  if (!policy) {
    if (p.op === 'read' && !row) return { missing: true }
    if (!p.bootstrap) return { revoked: true }
    check((await identifier(p.bootstrap.pub)) === p.id)
    verify(message, p.bootstrap.pub, p.bootstrap.signature)
    if (p.op === 'read') return { legacy: true }
    check(p.op === 'manage')
  } else {
    const admin = policy.owner.dsa === p.pub
    if (!admin && !policy.devices.some((m) => m.dsa === p.pub)) return { revoked: true }
    if (p.op === 'manage' || p.op === 'remove') check(admin)
    if (p.op === 'read') {
      return {
        generation: row.generation,
        rev: row.revision,
        updated: row.updated,
        packet: p.rev === row.revision && p.generation === row.generation ? null : prev,
      }
    }
  }
  if (row ? row.generation !== p.generation || row.revision !== p.rev : p.rev !== 0)
    return { conflict: true }
  if (p.op === 'remove') {
    const r = await stmt(
      'DELETE FROM qauth_cloud WHERE account=? AND generation=? AND revision=?',
      p.id,
      p.generation,
      p.rev,
    ).run()
    return { removed: r.meta.changes === 1 }
  }
  await rate('cloud-write', 32)
  check(
    typeof p.packet?.body === 'string' &&
      p.packet.body.length >= 64 &&
      p.packet.body.length <= limit,
  )
  decode(p.packet.iv, 12)
  decode(p.packet.body)
  if (p.op === 'manage') {
    verifyPolicy(origin, p.id, p.generation, p.policy, p.pub)
    check(p.policy.epoch !== policy?.epoch)
  } else check(policy && p.policy === undefined)
  const updated = Date.now()
  const body = JSON.stringify({ iv: p.packet.iv, body: p.packet.body, policy: p.policy ?? policy })
  if (!row) await rate('cloud-new', 6)
  const r = row
    ? await stmt(
        'UPDATE qauth_cloud SET packet=?,revision=revision+1,updated=? WHERE account=? AND generation=? AND revision=?',
        body,
        updated,
        p.id,
        p.generation,
        p.rev,
      ).run()
    : await stmt(
        'INSERT INTO qauth_cloud(account,generation,revision,packet,updated) VALUES(?,?,1,?,?) ON CONFLICT(account) DO NOTHING',
        p.id,
        p.generation,
        body,
        updated,
      ).run()
  return r.meta.changes === 1
    ? { generation: p.generation, rev: p.rev + 1, updated }
    : { conflict: true }
}
