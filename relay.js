import { check, decode, kem } from './sdk/shared.js'
import { maxLife } from './sdk/transfer.js'
export async function relay(path, p, stmt, rate, digest) {
  const now = Date.now()
  decode(p.id, 32)
  if (path === 'copy-open') {
    await rate('copy-open', 5)
    const { offer, writer, read } = p
    check(
      offer.id === p.id &&
        Number.isSafeInteger(offer.expires) &&
        offer.expires > now &&
        offer.expires <= now + maxLife + 15000
    )
    decode(offer.pk, kem.lengths.publicKey)
    decode(offer.tag, 32)
    decode(writer, 32)
    check(/^[\w-]{32}$/.test(read))
    await stmt('DELETE FROM qauth_transfer WHERE expires<=?', now).run()
    await stmt('DELETE FROM qauth_limits WHERE until_ms<=?', now).run()
    await stmt(
      'INSERT INTO qauth_transfer (id,expires,writer,reader,offer) VALUES(?,?,?,?,?)',
      p.id,
      offer.expires,
      writer,
      await digest(read),
      JSON.stringify(offer)
    ).run()
    return { ok: true }
  }
  if (path === 'copy-find') {
    await rate('copy-find', 14)
    const r = await stmt(
      'SELECT offer FROM qauth_transfer WHERE id=? AND expires>? AND packet IS NULL',
      p.id,
      now
    ).first()
    check(r)
    return JSON.parse(r.offer)
  }
  if (path === 'copy-send') {
    await rate('copy-send', 6)
    const { packet } = p
    decode(packet.wrapped, kem.lengths.cipherText)
    decode(packet.iv, 12)
    check(typeof packet.body === 'string' && packet.body.length < 720000 && packet.body.length > 4500)
    const writer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(p.write))
    const result = await stmt(
      'UPDATE qauth_transfer SET packet=? WHERE id=? AND expires>? AND writer=? AND packet IS NULL',
      JSON.stringify({
        wrapped: packet.wrapped,
        iv: packet.iv,
        body: packet.body,
      }),
      p.id,
      now,
      btoa(String.fromCharCode(...new Uint8Array(writer)))
    ).run()
    check(result.meta.changes === 1)
    return { ok: true }
  }
  const reader = await digest(p.read)
  if (path === 'copy-cancel') {
    await stmt('DELETE FROM qauth_transfer WHERE id=? AND reader=?', p.id, reader).run()
    return { ok: true }
  }
  check(path === 'copy-take')
  const r = await stmt(
    'DELETE FROM qauth_transfer WHERE id=? AND reader=? AND expires>? AND packet IS NOT NULL RETURNING packet',
    p.id,
    reader,
    now
  ).first()
  if (r) return { packet: JSON.parse(r.packet) }
  check(
    await stmt(
      'SELECT id FROM qauth_transfer WHERE id=? AND reader=? AND expires>?',
      p.id,
      reader,
      now
    ).first()
  )
  return { waiting: true }
}
