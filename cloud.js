import { memberRequest } from './membership.js'
import { identifier, limit, proof } from './sdk/account.js'
import { check, decode, dsa, encode, random } from './sdk/shared.js'
export async function cloud(origin, path, p, stmt, rate) {
  const now = Date.now()
  decode(p.id, 48)
  if (path === 'cloud-challenge') {
    await rate('cloud-challenge', 65)
    const nonce = encode(random(32)),
      expires = now + 60000
    await stmt('DELETE FROM qauth_challenge WHERE expires<=?', now).run()
    await stmt('DELETE FROM qauth_limits WHERE until_ms<=?', now).run()
    await stmt(
      'INSERT INTO qauth_challenge (nonce,account,expires) VALUES(?,?,?)',
      nonce,
      p.id,
      expires,
    ).run()
    return { nonce, expires }
  }
  check(
    path === 'cloud-request' &&
      (['read', 'write', 'remove'].includes(p.op) || (p.v === 2 && p.op === 'manage')),
  )
  check(Number.isSafeInteger(p.rev) && p.rev >= 0 && p.rev < Number.MAX_SAFE_INTEGER)
  check(typeof p.generation === 'string' && /^[a-zA-Z0-9_-]{32}$/.test(p.generation))
  decode(p.nonce, 32)
  check(Number.isSafeInteger(p.expires) && p.expires > now && p.expires <= now + 60000)
  if (p.v === 2) return memberRequest(origin, p, stmt, rate)
  check((await identifier(p.pub)) === p.id)
  if (p.op === 'write') {
    check(
      typeof p.packet?.body === 'string' &&
        p.packet.body.length <= limit &&
        p.packet.body.length >= 64,
    )
    decode(p.packet.iv, 12)
    decode(p.packet.body)
  } else check(p.packet === undefined)
  check(
    dsa.verify(
      decode(p.signature, dsa.lengths.signature),
      await proof(origin, p),
      decode(p.pub, dsa.lengths.publicKey),
    ),
  )
  const used = await stmt(
    'DELETE FROM qauth_challenge WHERE nonce=? AND account=? AND expires=? AND expires>? RETURNING account',
    p.nonce,
    p.id,
    p.expires,
    Date.now(),
  ).first()
  check(used)
  if (p.op === 'read') {
    const row = await stmt(
      "SELECT generation,revision, CASE WHEN revision=? AND generation=? THEN NULL ELSE packet END AS packet, updated FROM qauth_cloud WHERE account=? AND json_extract(packet, '$.policy') IS NULL",
      p.rev,
      p.generation,
      p.id,
    ).first()
    if (!row) return { missing: true }
    return {
      generation: row.generation,
      rev: row.revision,
      updated: row.updated,
      packet: JSON.parse(row.packet),
    }
  }
  if (p.op === 'remove') {
    check(p.rev > 0)
    const r = await stmt(
      "DELETE FROM qauth_cloud WHERE account=? AND revision=? AND generation=? AND json_extract(packet, '$.policy') IS NULL",
      p.id,
      p.rev,
      p.generation,
    ).run()
    return { removed: r.meta.changes === 1 }
  }
  await rate('cloud-write', 32)
  const body = JSON.stringify({ iv: p.packet.iv, body: p.packet.body })
  if (p.rev === 0) await rate('cloud-new', 6)
  const r =
    p.rev === 0
      ? await stmt(
          'INSERT INTO qauth_cloud(account,generation,revision,packet,updated) VALUES(?,?,1,?,?) ON CONFLICT(account) DO NOTHING',
          p.id,
          p.generation,
          body,
          now,
        ).run()
      : await stmt(
          "UPDATE qauth_cloud SET packet=?,revision=revision+1,updated=? WHERE account=? AND revision=? AND generation=? AND json_extract(packet, '$.policy') IS NULL",
          body,
          now,
          p.id,
          p.rev,
          p.generation,
        ).run()
  return r.meta.changes === 1
    ? { generation: p.generation, rev: p.rev + 1, updated: now }
    : { conflict: true }
}
