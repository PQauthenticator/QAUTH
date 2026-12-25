import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAccountService } from '../sdk/service.js'
import { signEnrollment } from '../sdk/enrollment.js'
import { createIdentity, openRequest, signDecision } from '../sdk/device.js'
import { token } from '../sdk/shared.js'
import { openDB } from '../local-db.js'
import { backend } from '../backend.js'
import { enableProtected, restoreProtected, manage } from '../app/members.js'
import { recoveryCode } from '../app/secure.js'
import { linkFor, reconcile, request } from '../app/sync.js'
import { openEntries } from '../sdk/account.js'
const origin = 'https://qauth.tech'
function setup(t) {
  const env = { DB: openDB() }
  t.after(() => env.DB.close())
  const call = (route, p) =>
    backend(env, origin, 'cloud-' + route, JSON.parse(JSON.stringify(p)), 'test')
  const a = { codes: [], passwords: [] }
  return { a, k: recoveryCode(), call }
}
test('revocation rotates the snapshot key and keeps the other devices in sync', async (t) => {
  const { a, k, call } = setup(t)
  a.cloud = await enableProtected(k, a, origin, call)
  const b = await restoreProtected(k, origin, call)
  a.cloud = (await reconcile(a, origin, call)).cloud
  const grant = await manage(k, a, 'add', undefined, origin, call)
  a.cloud = grant.cloud
  const other = { ...a, cloud: grant.grant }
  assert.equal(a.cloud.devices.length, 3)
  await assert.rejects(manage(recoveryCode(), a, 'revoke', b.cloud.device, origin, call))
  await assert.rejects(manage(k, a, 'revoke', a.cloud.device, origin, call))
  await assert.rejects(request(a.cloud, 'remove', undefined, origin, call))
  const before = a.cloud
  a.cloud = (await manage(k, a, 'revoke', b.cloud.device, origin, call)).cloud
  assert.notEqual(a.cloud.secret, b.cloud.secret)
  assert.notEqual(a.cloud.secret, before.secret)
  await assert.rejects(reconcile(b, origin, call), /REVOKED/)
  b.cloud.dirty = token()
  await assert.rejects(reconcile(b, origin, call), /REVOKED/)
  const row = await request({ ...a.cloud, rev: 0 }, 'read', undefined, origin, call)
  await assert.rejects(openEntries(origin, b.cloud, row))
  const refreshed = await reconcile(other, origin, call)
  assert.equal(refreshed.cloud.secret, a.cloud.secret)
  assert.equal(refreshed.cloud.devices.length, 2)
  const next = await manage(k, a, 'rotate', null, origin, call)
  assert.notEqual(next.cloud.secret, a.cloud.secret)
  const restored = await restoreProtected(k, origin, call)
  assert.equal(restored.cloud.devices.length, 3)
  assert(!restored.cloud.devices.find((d) => d.id === b.cloud.device))
})
test('legacy upgrade preserves data and disables the old shared credential', async (t) => {
  const { a, k, call } = setup(t)
  a.passwords.push({ issuer: 'sample', label: 'user', password: token() })
  a.cloud = await linkFor(k, origin)
  a.cloud = (await reconcile(a, origin, call)).cloud
  const old = await restoreProtected(k, origin, call)
  a.cloud = await enableProtected(k, a, origin, call)
  assert.equal((await request(old.cloud, 'read', undefined, origin, call)).missing, true)
  const stale = { ...old.cloud, rev: a.cloud.rev }
  assert.equal((await request(stale, 'remove', undefined, origin, call)).removed, false)
  const restored = await restoreProtected(k, origin, call)
  assert.equal(restored.passwords[0].password, a.passwords[0].password)
  assert.notEqual(restored.cloud.device, a.cloud.device)
})
test('two service connections share authenticated enrollment, decisions, one-time consumption and withdrawal', async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'qa-service-'))
  const dbs = [0, 1].map(() => new DatabaseSync(join(tmp, 'db')))
  t.after(() => {
    for (const db of dbs) db.close()
    rmSync(tmp, { recursive: true, force: true })
  })
  const good = {
    account: 'account-1',
    sessionId: token(),
    authenticated: true,
    verifiedAt: Date.now(),
    csrfVerified: true,
  }
  const other = { ...good, account: 'account-2' },
    second = { ...good, sessionId: token() }
  const [a, b] = dbs.map((db) => createAccountService({ origin, db, authorize: (ctx) => ctx }))
  const i = createIdentity()
  for (const ctx of [
    null,
    { ...good, authenticated: false },
    { ...good, csrfVerified: false },
    { ...good, verifiedAt: 0 },
  ])
    await assert.rejects(a.beginEnrollment(ctx, i.publicKeys))
  const req = await a.beginEnrollment(good, i.publicKeys)
  const c = await openRequest(req.envelope, i.privateKeys, req.binding)
  const proof = signEnrollment(c, i)
  await assert.rejects(b.confirmEnrollment(second, proof))
  await assert.rejects(b.confirmEnrollment(good, signDecision(c, 'approve', i.privateKeys)))
  const { device } = await b.confirmEnrollment(good, proof)
  await assert.rejects(b.confirmEnrollment(good, proof))
  assert.equal((await a.list(good)).length, 1)
  await assert.rejects(a.beginLogin(other, device))
  async function pending(decision) {
    const r = await a.beginLogin(good, device)
    const opened = await openRequest(r.envelope, i.privateKeys, req.binding)
    const reply = signDecision(opened, decision, i.privateKeys)
    b.finish(reply)
    assert.throws(() => a.finish(reply))
    return r.id
  }
  const id = await pending('approve')
  await assert.rejects(b.consume(second, id))
  const results = await Promise.allSettled([a.consume(good, id), b.consume(good, id)])
  assert.equal(results.filter((x) => x.value?.status === 'approved').length, 1)
  assert.equal((await a.consume(good, await pending('deny'))).status, 'denied')
  const last = await pending('approve')
  await assert.rejects(a.revoke(other, device))
  await b.revoke(good, device)
  await assert.rejects(a.consume(good, last))
  await assert.rejects(a.beginLogin(good, device))
})

test('cancelled recovery does not enroll and a full roster supports confirmed recovery', async (t) => {
  const { prepareRestore } = await import('../app/members.js')
  const { a, k, call } = setup(t)
  a.cloud = await enableProtected(k, a, origin, call)
  await prepareRestore(k, origin, call)
  assert.equal((await reconcile(a, origin, call)).current, true)
  for (let i = 1; i < 10; i++) a.cloud = (await manage(k, a, 'add', null, origin, call)).cloud
  await assert.rejects(prepareRestore(k, origin, call), /FULL/)
  const { join } = await prepareRestore(k, origin, call, true)
  const current = await join()
  assert.equal(current.devices.length, 1)
  await assert.rejects(reconcile(a, origin, call), /REVOKED/)
})
