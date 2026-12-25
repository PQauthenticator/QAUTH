// Server-only adapter. One transactional SQLite database shared by the service
// processes. The host verifies a real session on every sensitive operation.
import { createVerifier } from './index.js'
import { check, decode, dsa, payload } from './shared.js'
import { enrollmentMessage } from './enrollment.js'
import { createHash } from 'node:crypto'

export function createAccountService({ origin, db, authorize }) {
  check(typeof authorize === 'function' && db?.prepare && new URL(origin).protocol === 'https:')
  createVerifier(origin)
  db.exec(`
 CREATE TABLE IF NOT EXISTS qa_enrolled (
  origin TEXT NOT NULL,device TEXT NOT NULL,account TEXT NOT NULL,keys TEXT NOT NULL,
  added INTEGER NOT NULL, PRIMARY KEY(origin,device));
 CREATE TABLE IF NOT EXISTS qa_pending (
  origin TEXT NOT NULL,id TEXT NOT NULL,kind TEXT NOT NULL,account TEXT NOT NULL,
  session TEXT NOT NULL,device TEXT NOT NULL,expires INTEGER NOT NULL,
  value TEXT NOT NULL,status TEXT NOT NULL,PRIMARY KEY(origin,id));
 CREATE INDEX IF NOT EXISTS qa_expiry ON qa_pending(expires);
 CREATE INDEX IF NOT EXISTS qa_device ON qa_pending(origin,device);`)
  const sql = (q) => db.prepare(q)
  function atomic(fn) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const v = fn()
      db.exec('COMMIT')
      return v
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  async function session(context, action) {
    const principal = await authorize(context, action)
    check(principal?.authenticated === true && principal.csrfVerified === true)
    const { account, sessionId, verifiedAt } = principal
    check(typeof account === 'string' && account.length > 0 && account.length <= 128)
    check(typeof sessionId === 'string' && sessionId.length >= 32 && sessionId.length <= 1024)
    const age = Date.now() - verifiedAt
    check(Number.isSafeInteger(verifiedAt) && age >= 0 && age <= 300000)
    return { account, hash: createHash('sha256').update(sessionId).digest('hex') }
  }
  function active(account, device) {
    const r = sql('SELECT keys FROM qa_enrolled WHERE origin=? AND account=? AND device=?').get(
      origin,
      account,
      device,
    )
    check(r)
    return JSON.parse(r.keys)
  }
  function load(id, kind, s) {
    const r = sql('SELECT * FROM qa_pending WHERE origin=? AND id=? AND kind=? AND expires>?').get(
      origin,
      id,
      kind,
      Date.now(),
    )
    check(r && (!s || (s.account === r.account && s.hash === r.session)))
    return { ...r, ...JSON.parse(r.value) }
  }
  async function begin(ctx, kind, input) {
    const s = await session(ctx, kind)
    const devices = new Map(),
      pending = new Map()
    const v = createVerifier(origin, { devices, pending })
    const supplied = kind === 'enroll' ? input : active(s.account, input)
    const keys = { dsa: supplied.dsa, kem: supplied.kem }
    const binding = v.register(s.account, keys)
    if (kind === 'login') {
      devices.set(input, devices.get(binding.device))
      binding.device = input
    }
    const req = await v.begin(binding.device, s.hash)
    const c = pending.get(req.id).c
    atomic(() => {
      sql('DELETE FROM qa_pending WHERE expires<=?').run(Date.now())
      if (kind === 'login') active(s.account, binding.device)
      check(
        sql('SELECT count(*) AS n FROM qa_pending WHERE origin=? AND account=?').get(
          origin,
          s.account,
        ).n < 12,
      )
      sql('INSERT INTO qa_pending VALUES (?,?,?,?,?,?,?,?,?)').run(
        origin,
        c.id,
        kind,
        s.account,
        s.hash,
        binding.device,
        c.expires,
        JSON.stringify({ c, keys }),
        'pending',
      )
    })
    return { ...req, binding }
  }
  function drop(id) {
    check(
      sql('DELETE FROM qa_pending WHERE origin=? AND id=? AND expires>?').run(
        origin,
        id,
        Date.now(),
      ).changes === 1,
    )
  }
  return {
    purgeExpired() {
      return sql('DELETE FROM qa_pending WHERE origin=? AND expires<=?').run(origin, Date.now()).changes
    },
    beginEnrollment: (ctx, keys) => begin(ctx, 'enroll', keys),
    async confirmEnrollment(ctx, { id, signature }) {
      const s = await session(ctx, 'enroll')
      return atomic(() => {
        const r = load(id, 'enroll', s)
        check(
          dsa.verify(
            decode(signature, dsa.lengths.signature),
            enrollmentMessage(r.c, r.keys),
            decode(r.keys.dsa, dsa.lengths.publicKey),
          ),
        )
        drop(id)
        sql('INSERT INTO qa_enrolled VALUES (?,?,?,?,?)').run(
          origin,
          r.device,
          s.account,
          JSON.stringify(r.keys),
          Date.now(),
        )
        return { account: s.account, origin, device: r.device }
      })
    },
    beginLogin: (ctx, device) => begin(ctx, 'login', device),
    finish({ id, decision, signature }) {
      return atomic(() => {
        const r = load(id, 'login')
        const keys = active(r.account, r.device)
        check(
          r.status === 'pending' &&
            dsa.verify(
              decode(signature, dsa.lengths.signature),
              payload(r.c, decision),
              decode(keys.dsa, dsa.lengths.publicKey),
            ),
        )
        const status = decision === 'approve' ? 'approved' : 'denied'
        check(
          sql(
            "UPDATE qa_pending SET status=? WHERE origin=? AND id=? AND status='pending' AND expires>?",
          ).run(status, origin, id, Date.now()).changes === 1,
        )
        return { status: 'received' }
      })
    },
    async consume(ctx, id) {
      const s = await session(ctx, 'login')
      return atomic(() => {
        const r = load(id, 'login', s)
        active(s.account, r.device)
        if (r.status !== 'pending') drop(id)
        return { account: s.account, device: r.device, status: r.status }
      })
    },
    async list(ctx) {
      const s = await session(ctx, 'list')
      return sql(
        'SELECT device,added FROM qa_enrolled WHERE account=? AND origin=? ORDER BY added',
      ).all(s.account, origin)
    },
    async revoke(ctx, device) {
      const s = await session(ctx, 'revoke')
      return atomic(() => {
        check(
          sql('DELETE FROM qa_enrolled WHERE account=? AND origin=? AND device=?').run(
            s.account,
            origin,
            device,
          ).changes === 1,
        )
        sql('DELETE FROM qa_pending WHERE origin=? AND device=?').run(origin, device)
        return { revoked: true }
      })
    },
  }
}
