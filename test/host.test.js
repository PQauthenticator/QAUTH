import test from 'node:test'
import assert from 'node:assert/strict'
import { fork, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request } from 'node:https'
import { token } from '../sdk/shared.js'
import { createIdentity, openRequest, signDecision } from '../sdk/device.js'
import { signEnrollment } from '../sdk/enrollment.js'

test(
  'two HTTPS host processes issue one session and invalidate it on device removal',
  { timeout: 45000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'qa-host-'))
    const children = [],
      primary = token(),
      admin = token()
    t.after(async () => {
      await Promise.all(
        children.map(async (child) => {
          if (child.exitCode !== null || child.signalCode) return
          const closed = once(child, 'exit')
          child.kill()
          await closed
        }),
      )
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
    })
    const win = 'C:/Program Files/Git/usr/bin/openssl.exe'
    execFileSync(
      existsSync(win) ? win : 'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '1',
        '-subj',
        '/CN=login.example.test',
        '-addext',
        'subjectAltName=DNS:login.example.test',
        '-keyout',
        'tls.key',
        '-out',
        'tls.pem',
      ],
      { cwd: dir, stdio: 'ignore' },
    )
    const ca = readFileSync(join(dir, 'tls.pem'))
    async function boot() {
      const child = fork(new URL('./host-fixture.mjs', import.meta.url), [], { execArgv: [] })
      children.push(child)
      const ready = once(child, 'message')
      child.send({ dir, primary, admin })
      const [port] = await ready
      return (path, data = {}, auth = {}) =>
        new Promise((resolve, reject) => {
          const req = request(
            {
              hostname: '127.0.0.1',
              port,
              servername: 'login.example.test',
              path,
              ca,
              agent: false,
              method: 'POST',
              signal: AbortSignal.timeout(8000),
              headers: {
                'Content-Type': 'application/json',
                Origin: 'https://login.example.test',
                Cookie: auth.cookie || '',
                'X-CSRF': auth.csrf || '',
              },
            },
            async (res) => {
              try {
                let raw = ''
                for await (const c of res) raw += c
                const header = res.headers['set-cookie']?.[0]
                resolve({
                  ...JSON.parse(raw),
                  code: res.statusCode,
                  header,
                  cookie: header?.split(';')[0],
                })
              } catch (e) {
                reject(e)
              }
            },
          )
          req.on('error', reject)
          req.end(JSON.stringify(data))
        })
    }
    const a = await boot(),
      b = await boot()
    const login = (grant) => a('/primary', { user: 'fixture', secret: primary, grant })
    const manager = await login(admin),
      s = await login(),
      other = await login()
    const id = createIdentity()
    assert.equal((await b('/enroll', id.publicKeys, s)).code, 403)
    assert.equal((await b('/enroll', id.publicKeys, { ...manager, csrf: '' })).code, 403)
    const r = await a('/enroll', id.publicKeys, manager)
    assert.equal(r.binding.origin, 'https://login.example.test')
    assert.equal(r.binding.account, 'fixture')
    const proof = signEnrollment(await openRequest(r.envelope, id.privateKeys, r.binding), id)
    const { device } = await b('/confirm', proof, manager)
    assert.equal(device, r.binding.device)
    async function decide(session, decision) {
      const challenge = await a('/start', { device }, session)
      const opened = await openRequest(challenge.envelope, id.privateKeys, r.binding)
      const signed = signDecision(opened, decision, id.privateKeys)
      const receipt = await b('/decision', signed, session)
      assert.equal(receipt.status, 'received')
      assert.equal(receipt.cookie, undefined)
      return { id: challenge.id }
    }
    const denied = await b('/consume', await decide(other, 'deny'), other)
    assert.equal(denied.status, 'denied')
    assert.equal(denied.cookie, undefined)
    const req = await decide(s, 'approve')
    assert.equal((await a('/private', {}, s)).code, 403)
    assert.equal((await b('/consume', req, other)).code, 403)
    const results = await Promise.all([a('/consume', req, s), b('/consume', req, s)])
    assert.deepEqual(results.map((r) => r.code).sort(), [200, 403])
    const full = results.find((r) => r.cookie)
    assert.match(full.header, /Path=\/; Secure; HttpOnly; SameSite=Strict/)
    assert.notEqual(full.cookie, s.cookie)
    assert.equal((await b('/private', {}, s)).code, 403)
    assert.equal((await b('/private', {}, full)).user, 'fixture')
    const pending = await decide(other, 'approve')
    assert.equal((await a('/revoke', { device }, manager)).revoked, true)
    assert.equal((await b('/private', {}, full)).code, 403)
    assert.equal((await b('/consume', pending, other)).code, 403)
    assert.equal((await a('/start', { device }, other)).code, 403)
  },
)
