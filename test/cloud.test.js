import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openDB } from '../local-db.js'
import { backend } from '../backend.js'
import { token, random, encode } from '../sdk/shared.js'
import { createInvite, sendCopy, receiveCopy } from '../sdk/transfer.js'
import { createIdentity } from '../sdk/device.js'
import { signRequest, sealEntries, openEntries } from '../sdk/account.js'
import { linkFor, restoreCloud, reconcile, request } from '../app/sync.js'
import { recoveryCode } from '../app/secure.js'
const origin = 'https://qauth.example'
async function setup(t) {
  const env = { DB: openDB() }
  t.after(() => env.DB.close())
  const code = recoveryCode()
  const cloud = await linkFor(code, origin)
  const call = (route, p) => backend(env, origin, 'cloud-' + route, p, 'test')
  const data = {
    codes: [],
    passwords: [
      {
        issuer: 'test',
        label: 'name',
        password: 'never send this',
        category: 'Private category',
        favorite: true,
      },
    ],
    identity: createIdentity(),
    cloud,
  }
  return { call, data, cloud, code }
}
test('signed cloud enrollment, encrypted recovery, wrong key rejection and deletion', async (t) => {
  const { cloud, data, code, call } = await setup(t)
  const state = await reconcile(data, origin, call)
  assert.equal(state.cloud.rev, 1)
  const row = await request(cloud, 'read', undefined, origin, call)
  for (const secret of [
    code,
    cloud.secret,
    data.passwords[0].password,
    data.identity.privateKeys.dsa,
  ])
    assert(!JSON.stringify(row).includes(secret))
  assert.equal((await openEntries(origin, cloud, row)).identity, undefined)
  await assert.rejects(openEntries(origin, cloud, { ...row, rev: 2 }))
  await assert.rejects(
    openEntries(origin, cloud, {
      ...row,
      packet: { ...row.packet, iv: encode(random(12)) },
    }),
  )
  const recovered = await restoreCloud(code, origin, call)
  assert.equal(recovered.passwords[0].password, 'never send this')
  assert.equal(recovered.passwords[0].category, 'Private category')
  assert.equal(recovered.passwords[0].favorite, true)
  assert(!JSON.stringify(row).includes('Private category'))
  await assert.rejects(restoreCloud(recoveryCode(), origin, call))
  assert.equal((await request(state.cloud, 'remove', undefined, origin, call)).removed, true)
  await assert.rejects(restoreCloud(code, origin, call))
  await assert.rejects(
    reconcile({ ...data, cloud: { ...state.cloud, dirty: token() } }, origin, call),
    /MISSING/,
  )
  const next = await reconcile({ ...data, cloud: await linkFor(code, origin) }, origin, call)
  assert.notEqual(next.cloud.generation, state.cloud.generation)
  await assert.rejects(
    reconcile({ ...data, cloud: { ...state.cloud, dirty: token() } }, origin, call),
    /MISSING/,
  )
  assert.equal((await request(state.cloud, 'remove', undefined, origin, call)).removed, false)
})
test('request proof binds account, origin, ciphertext, version, operation and one-use nonce', async (t) => {
  const { cloud, data, call } = await setup(t)
  const nonce = await call('challenge', { id: cloud.id })
  const packet = await sealEntries(origin, cloud, data)
  const p = await signRequest(origin, cloud, nonce, 'write', packet)
  const other = await linkFor(recoveryCode(), origin)
  const fake = await signRequest(origin, other, nonce, 'write', packet)
  const foreign = await signRequest(origin, cloud, nonce, 'write', packet)
  for (const diff of [
    { rev: 3 },
    { op: 'read', packet: undefined },
    { packet: { ...packet, iv: encode(random(12)) } },
    { expires: Date.now() - 1 },
    { pub: fake.pub, signature: fake.signature },
    { id: other.id },
  ])
    await assert.rejects(call('request', { ...p, ...diff }))
  await assert.rejects(signRequest('https://other.example', cloud, nonce, 'write', packet))
  await call('request', p)
  await assert.rejects(call('request', foreign))
})
test('conflicting offline changes cannot overwrite a newer snapshot, lost acknowledgement reconciles', async (t) => {
  const { data, call, code } = await setup(t)
  const first = await reconcile(data, origin, call)
  assert.equal((await reconcile(data, origin, call)).cloud.rev, 1)
  const b = await restoreCloud(code, origin, call)
  const a = {
    ...data,
    cloud: { ...first.cloud, dirty: token() },
    passwords: [],
  }
  const updated = await reconcile(a, origin, call)
  assert.equal(updated.cloud.rev, 2)
  const pulled = await reconcile(b, origin, call)
  assert.equal(pulled.entries.passwords.length, 0)
  b.cloud.dirty = token()
  const stale = await reconcile(b, origin, call)
  assert.equal(stale.conflict.cloud.rev, 2)
  assert.equal((await restoreCloud(code, origin, call)).passwords.length, 0)
})
test('approved transfer conveys account access without transferring device signing keys', async (t) => {
  const { data, call } = await setup(t)
  data.cloud = (await reconcile(data, origin, call)).cloud
  const invite = await createInvite(origin)
  const packet = await sendCopy(origin, invite.link, invite.offer, data)
  assert(!JSON.stringify(packet).includes(data.cloud.secret))
  const received = await receiveCopy(invite, packet)
  assert.equal(received.identity, undefined)
  assert.equal((await reconcile(received, origin, call)).current, true)
})
