import { cloud } from './cloud.js'
import { relay } from './relay.js'
import { createVerifier } from './sdk/index.js'
import { token, check, random, decode, dsa, kem, bytes } from './sdk/shared.js'
import { demoAccount } from './demo.js'
import { validateSubscription, deliver, settings } from './push.js'
const digest = async (value) => {
  check(typeof value === 'string' && value.length > 0 && value.length < 512)
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes(value))), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('')
}
export async function backend(env, origin, path, p, client, send = deliver) {
  const stmt = (sql, ...args) => env.DB.prepare(sql).bind(...args)
  const now = Date.now()
  const rate = async (group, max) => {
    const bucket = await digest(group + ':' + client)
    const row = await stmt(
      'INSERT INTO qauth_limits VALUES(?,?,1) ON CONFLICT(bucket) DO UPDATE SET hits=CASE WHEN until_ms<=? THEN 1 ELSE hits+1 END,until_ms=CASE WHEN until_ms<=? THEN excluded.until_ms ELSE until_ms END RETURNING hits',
      bucket,
      now + 60000,
      now,
      now
    ).first()
    check(row.hits <= max)
  }
  if (path === 'push-key') return { publicKey: settings(env)?.publicKey || null }
  await rate('all', 220)
  if (path.startsWith('cloud-')) return cloud(origin, path, p, stmt, rate)
  if (path.startsWith('copy-')) return relay(path, p, stmt, rate, digest)
  if (path === 'push-test') {
    await rate('test', 4)
    check(settings(env))
    return send(p.subscription, 'test', env)
  }
  const devices = new Map(),
    pending = new Map()
  const verifier = createVerifier(origin, { devices, pending })
  const begin = async (r) => {
    const session = token(),
      hashed = await digest(session)
    const req = await verifier.begin(r.binding.device, hashed)
    r.pending = pending.get(req.id)
    r.envelope = req.envelope
    return { id: req.id, code: req.code, expires: req.expires, session }
  }
  if (path === 'new') {
    await rate('register', 14)
    await stmt('DELETE FROM qauth_requests WHERE expires<=?', now).run()
    await stmt('DELETE FROM qauth_limits WHERE until_ms<=?', now).run()
    const binding = verifier.register(demoAccount, p.keys),
      access = token()
    const pair = Array.from(random(6), (x) => x.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
    const r = { binding, keys: { dsa: p.keys.dsa, kem: p.keys.kem } }
    if (!p.single && p.subscription && settings(env))
      r.subscription = validateSubscription(p.subscription)
    const reply = p.single ? await begin(r) : { pair, until: now + 120000 }
    await stmt(
      'INSERT INTO qauth_requests(access,pair,session,expires,body) VALUES(?,?,?,?,?)',
      await digest(access),
      p.single ? null : await digest(pair),
      r.pending?.session || null,
      reply.expires || reply.until,
      JSON.stringify(r)
    ).run()
    return { binding, access, ...reply }
  }
  check(['start', 'poll', 'finish', 'status', 'cancel'].includes(path))
  if (path === 'start') await rate('start', 12)
  const [column, value] =
    path === 'start'
      ? ['pair', p.pair]
      : path === 'status'
        ? ['session', p.session]
        : ['access', p.access]
  const row = await stmt(
    'SELECT * FROM qauth_requests WHERE ' + column + '=? AND expires>?',
    await digest(value),
    now
  ).first()
  check(row)
  const r = JSON.parse(row.body)
  check(r.binding.origin === origin)
  const cas = async (sql, ...args) => {
    const out = await stmt(
      sql + ' WHERE access=? AND rev=? AND expires>?',
      ...args,
      row.access,
      row.rev,
      Date.now()
    ).run()
    check(out.meta.changes === 1)
  }
  if (path === 'poll') return { envelope: r.envelope }
  if (path === 'cancel') {
    await cas('DELETE FROM qauth_requests')
    return { cancelled: true }
  }
  devices.set(r.binding.device, {
    account: r.binding.account,
    sign: decode(r.keys.dsa, dsa.lengths.publicKey),
    encrypt: decode(r.keys.kem, kem.lengths.publicKey),
  })
  if (path === 'start') {
    const sub = r.subscription
    delete r.subscription
    const reply = await begin(r)
    await cas(
      'UPDATE qauth_requests SET rev=rev+1, pair=NULL, session=?, expires=?,body=?',
      r.pending.session,
      reply.expires,
      JSON.stringify(r)
    )
    if (sub)
      try {
        reply.notified = (await send(sub, 'approval', env)).accepted
      } catch {
        reply.notified = false
      }
    return reply
  }
  check(r.pending)
  pending.set(r.pending.c.id, r.pending)
  if (path === 'finish') {
    const status = verifier.finish(p.reply)
    await cas('UPDATE qauth_requests SET rev=rev+1,body=?', JSON.stringify(r))
    return { status }
  }
  const { status } = verifier.consume(p.id, await digest(p.session))
  if (status !== 'pending') await cas('DELETE FROM qauth_requests')
  return { status }
}
