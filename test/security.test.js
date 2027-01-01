import { passwordReview, protection } from '../app/health.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { random, encode } from '../sdk/shared.js'
import { createIdentity } from '../sdk/device.js'
import { createInvite, parseLink, verifyOffer, sendCopy, receiveCopy } from '../sdk/transfer.js'
import {
  protect,
  recover,
  recoveryCode,
  saveSecure,
  unlockSecure,
  backup,
  portable,
} from '../app/secure.js'
import { categoryList, organization, organizedEntries } from '../app/organize.js'
import { parseAccount } from '../app/vault.js'
import { unlock } from '../app/vault.js'
import { backend } from '../backend.js'
import { openDB } from '../local-db.js'
const origin = 'https://qauth.example'
const slot = { origin, id: encode(random(32)), input: encode(random(32)) }
const createKey = () =>
  crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['wrapKey', 'unwrapKey'])
const fixture = {
  codes: [],
  passwords: [{ issuer: 'demo', label: 'user', password: 'not exposed', id: 'sample' }],
}
test('favorites and categories are backward compatible, searchable and stable', () => {
  const entries = [
    { issuer: 'Old', label: 'legacy' },
    { issuer: 'GitHub', label: 'dev', category: 'Work' },
    { issuer: 'Wallet', label: 'main', category: 'work', favorite: true },
    { issuer: 'Mail', label: 'personal', category: 'Personal', favorite: true },
  ]
  assert.deepEqual(categoryList(entries), ['Personal', 'Work'])
  assert.deepEqual(organization({ category: '  work  ', favorite: true }, ['Work']), {
    category: 'Work',
    favorite: true,
  })
  assert.deepEqual(organization({ category: {}, favorite: 'true' }), {})
  assert.deepEqual(
    organizedEntries(entries).map((x) => x.issuer),
    ['Wallet', 'Mail', 'Old', 'GitHub'],
  )
  assert.deepEqual(
    organizedEntries(entries, 'work', 'category', 'Work').map((x) => x.issuer),
    ['Wallet', 'GitHub'],
  )
  assert.deepEqual(
    organizedEntries(entries, '', 'favorites').map((x) => x.issuer),
    ['Wallet', 'Mail'],
  )
  assert.deepEqual(
    organizedEntries(entries, '', 'uncategorized').map((x) => x.issuer),
    ['Old'],
  )
  assert.equal(entries[0].issuer, 'Old')
})
test('organization metadata survives encrypted backup, local unlock and device copy', async () => {
  const code = recoveryCode(),
    prf = await createKey()
  const source = {
    codes: [
      {
        ...parseAccount('JBSWY3DPEHPK3PXP', 'Test'),
        category: 'Private category',
        favorite: true,
      },
    ],
    passwords: [{ ...fixture.passwords[0], category: 'Work' }],
  }
  const v = await protect(source, slot, prf, code)
  assert(!v.record.includes('Private category') && !v.record.includes('favorite'))
  const check = (data) => {
    assert.equal(data.codes[0].category, 'Private category')
    assert.equal(data.codes[0].favorite, true)
    assert.equal(data.passwords[0].category, 'Work')
    assert.equal(data.passwords[0].favorite, undefined)
  }
  check((await unlockSecure(v.record, prf)).data)
  check(await recover(backup(v.record), code))
  const invite = await createInvite(origin)
  const packet = await sendCopy(origin, invite.link, invite.offer, v.data)
  assert(!JSON.stringify(packet).includes('Private category'))
  check(portable(await receiveCopy(invite, packet)))
})
test('random non-extractable vault key, no password fallback, device and recovery separation', async () => {
  const code = recoveryCode(),
    prf = await createKey()
  const v = await protect(fixture, slot, prf, code)
  assert(!v.record.includes(code) && !v.record.includes('not exposed'))
  assert.equal(v.key.extractable, false)
  assert(!backup(v.record).includes(slot.id))
  await assert.rejects(unlock('previous', v.record))
  await assert.rejects(unlockSecure(v.record, await createKey()))
  await assert.rejects(recover(v.record, recoveryCode()))
  const unlocked = await unlockSecure(v.record, prf)
  assert.equal(unlocked.data.passwords[0].password, 'not exposed')
  v.data.passwords[0].password = 'changed'
  const changed = await saveSecure(v)
  assert.notEqual(JSON.parse(changed).iv, JSON.parse(v.record).iv)
  assert.equal((await recover(backup(changed), code)).passwords[0].password, 'changed')
  assert.equal((await recover(v.record, code)).passwords[0].password, 'not exposed')
  const damaged = JSON.parse(changed)
  damaged.recovery.iv = encode(random(12))
  await assert.rejects(unlockSecure(JSON.stringify(damaged), prf))
  await assert.rejects(recover(JSON.stringify(damaged), code))
})
test('link integrity, cross-origin rejection, altered data, invalid ML-DSA signature, expiry and replay', async () => {
  const invite = await createInvite(origin)
  const { offer } = invite,
    link = await parseLink(invite.text)
  const src = { ...fixture, identity: createIdentity() }
  await assert.rejects(verifyOffer(origin, link, { ...offer, expires: offer.expires + 10 }))
  await assert.rejects(verifyOffer('https://other.example', link, offer))
  await assert.rejects(verifyOffer(origin, (await createInvite(origin)).link, offer))
  const badIdentity = createIdentity()
  badIdentity.privateKeys.dsa = src.identity.privateKeys.dsa
  const invalid = await sendCopy(origin, link, offer, {
    ...src,
    identity: badIdentity,
  })
  await assert.rejects(receiveCopy(invite, invalid))
  const packet = await sendCopy(origin, link, offer, src)
  assert(!JSON.stringify(packet).includes('not exposed'))
  await assert.rejects(receiveCopy(invite, { ...packet, iv: encode(random(12)) }))
  assert.deepEqual(await receiveCopy(invite, packet), fixture)
  await assert.rejects(receiveCopy(invite, packet))
  const now = Date.now
  try {
    Date.now = () => offer.expires
    await assert.rejects(sendCopy(origin, link, offer, src))
  } finally {
    Date.now = now
  }
})
test('relay rejects unauthorized sends, consumes only once, cleans up on cancel', async () => {
  const env = { DB: openDB() },
    api = (action, p) => backend(env, origin, 'copy-' + action, p, 'test')
  const invite = await createInvite(origin),
    { offer, read, writer, link } = invite,
    { id } = offer
  await api('open', { id, offer, read, writer })
  assert.deepEqual(await api('find', { id }), offer)
  await assert.rejects(api('take', { id, read: 'wrong' }))
  const packet = await sendCopy(origin, link, offer, {
    ...fixture,
    identity: createIdentity(),
  })
  await assert.rejects(api('send', { id, write: 'wrong', packet }))
  await api('send', { id, write: link.write, packet })
  await assert.rejects(api('send', { id, write: link.write, packet }))
  const results = await Promise.allSettled([1, 2].map(() => api('take', { id, read })))
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  const received = results.find((r) => r.status === 'fulfilled').value.packet
  assert.deepEqual(await receiveCopy(invite, received), fixture)
  const another = await createInvite(origin)
  await api('open', { ...another, id: another.offer.id })
  await api('cancel', { id: another.offer.id, read: another.read })
  await assert.rejects(api('find', { id: another.offer.id }))
  env.DB.close()
})

test('local password review counts affected entries without disclosing the values', () => {
  const values = ['sample', 'sample', 'password123456789', 'a'.repeat(22), '🦉1234567890abcd']
  const result = passwordReview(values.map((password) => ({ password })))
  assert.equal(result.reused, 2)
  assert.equal(result.weak, 4)
  assert.equal(result.issues.length, 4)
  for (const value of values) assert(!JSON.stringify(result).includes(value))
  assert.deepEqual(passwordReview([]), { reused: 0, weak: 0, issues: [] })
})

test('the center distinguishes optional sync from pending and failed backups', () => {
  const vault = { data: {} }
  const status = (cloud, state = {}, exported = 'unknown') =>
    protection(vault, { cloud, state }, exported)
  assert.equal(status(null).cloudIssue, false)
  assert.equal(status(null).backupIssue, true)
  assert.equal(status(null, {}, 'requested').backupIssue, false)
  assert.equal(status({ dirty: 'pending' }).cloudIssue, true)
  assert.equal(status({}, { error: true }).cloudIssue, true)
  assert.equal(status({}, { conflict: {} }).cloudIssue, true)
  assert.equal(status({}, { label: 'Synced' }).backupIssue, false)
  assert.equal(status(null).encrypted, false)
  assert.equal(status(null).passkey, false)
  assert.equal(status(null).approvals, false)
})
