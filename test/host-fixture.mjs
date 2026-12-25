// Loopback-only relying party for the integration test. No production accounts.
import { createServer } from 'node:https'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createAccountService } from '../sdk/service.js'
import { token, check } from '../sdk/shared.js'

process.once('message', ({ dir, primary, admin }) => {
  const origin = 'https://login.example.test'
  const db = new DatabaseSync(join(dir, 'sessions.sqlite'))
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS sessions (
      sid TEXT PRIMARY KEY, csrf TEXT, verified INTEGER, role TEXT, device TEXT
    )`)
  const sql = (q) => db.prepare(q)
  const service = createAccountService({
    origin,
    db,
    authorize(s, action) {
      check(s.role === (action === 'login' ? 'pending' : 'manager'))
      return {
        authenticated: true,
        csrfVerified: true,
        account: 'fixture',
        sessionId: s.sid,
        verifiedAt: s.verified,
      }
    },
  })
  function issue(res, role, device = null) {
    const sid = token(),
      csrf = token()
    sql('INSERT INTO sessions VALUES (?,?,?,?,?)').run(sid, csrf, Date.now(), role, device)
    res.setHeader(
      'Set-Cookie',
      '__Host-session=' + sid + '; Path=/; Secure; HttpOnly; SameSite=Strict',
    )
    return { csrf }
  }
  async function route(req, res) {
    check(req.method === 'POST' && req.headers.origin === origin)
    check(req.headers['content-type'] === 'application/json')
    let raw = ''
    for await (const chunk of req) {
      raw += chunk
      check(raw.length < 65536)
    }
    const data = JSON.parse(raw)
    if (req.url === '/primary') {
      // Synthetic pre-provisioned credentials. Separate identity-management grant.
      check(data.user === 'fixture' && data.secret === primary)
      if (data.grant !== undefined) check(data.grant === admin)
      return issue(res, data.grant === admin ? 'manager' : 'pending')
    }
    const cookie = /^__Host-session=([\w-]{32})$/.exec(req.headers.cookie || '')
    check(cookie)
    const s = sql('SELECT * FROM sessions WHERE sid=?').get(cookie[1])
    check(s && s.csrf === req.headers['x-csrf'] && Date.now() - s.verified < 300000)
    switch (req.url) {
      case '/enroll':
        return service.beginEnrollment(s, data)
      case '/confirm':
        return service.confirmEnrollment(s, data)
      case '/start':
        return service.beginLogin(s, data.device)
      case '/decision':
        check(s.role === 'pending')
        return service.finish(data)
      case '/consume': {
        const result = await service.consume(s, data.id)
        if (result.status !== 'approved') return { status: result.status }
        check(result.account === 'fixture')
        check(sql("DELETE FROM sessions WHERE sid=? AND role='pending'").run(s.sid).changes === 1)
        return issue(res, 'full', result.device)
      }
      case '/private':
        check(
          s.role === 'full' &&
            sql('SELECT 1 FROM qa_enrolled WHERE origin=? AND account=? AND device=?').get(
              origin,
              'fixture',
              s.device,
            ),
        )
        return { user: 'fixture' }
      case '/revoke': {
        const result = await service.revoke(s, data.device)
        sql('DELETE FROM sessions WHERE device=?').run(data.device)
        return result
      }
      default:
        throw Error()
    }
  }
  const server = createServer(
    {
      key: readFileSync(join(dir, 'tls.key')),
      cert: readFileSync(join(dir, 'tls.pem')),
    },
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('Content-Type', 'application/json')
      try {
        res.end(JSON.stringify(await route(req, res)))
      } catch {
        res.removeHeader('Set-Cookie')
        res.writeHead(403)
        res.end('{}')
      }
    },
  )
  server.listen(0, '127.0.0.1', () => process.send(server.address().port))
  process.on('disconnect', () => server.close(() => db.close()))
})
