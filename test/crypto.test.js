import { addTransfer, reviewTransfer } from '../app/migration.js'
import { transferQR } from './transfer-fixture.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createVerifier } from '../sdk/index.js'
import { createIdentity, openRequest, signDecision } from '../sdk/device.js'
import { createVault, seal, unlock, parseAccount, codeAt, generatePassword } from '../app/vault.js'
import { demoService } from '../demo.js'
import { Secret } from 'otpauth'
import { createPublicKey, verify, encapsulate } from 'node:crypto'
import { payload, kem } from '../sdk/shared.js'

const device = createIdentity(),
  origin = 'https://account.example',
  server = createVerifier(origin)
const trusted = server.register('test', device.publicKeys)
const session = crypto.randomUUID()
const request = () => server.begin(trusted.device, session)
const open = ({ envelope }) => openRequest(envelope, device.privateKeys, trusted)
test('independent OpenSSL verification of ML-DSA-65 and ML-KEM-768 interoperability', async () => {
  const spki = (header, raw) =>
    createPublicKey({
      type: 'spki',
      format: 'der',
      key: Buffer.concat([Buffer.from(header, 'hex'), Buffer.from(raw, 'base64')]),
    })
  const dsaKey = spki('308207b2300b0609608648016503040312038207a100', device.publicKeys.dsa)
  const kemKey = spki('308204b2300b0609608648016503040402038204a100', device.publicKeys.kem)
  const c = await open(await request())
  const reply = signDecision(c, 'approve', device.privateKeys)
  assert.ok(verify(null, payload(c, 'approve'), dsaKey, Buffer.from(reply.signature, 'base64')))
  const { sharedKey, ciphertext } = encapsulate(kemKey)
  const secret = kem.decapsulate(ciphertext, Buffer.from(device.privateKeys.kem, 'base64'))
  assert.ok(sharedKey.equals(secret))
})
test('ML-KEM encrypted login, verified approval, one-time consumption and session binding', async () => {
  const req = await request(),
    c = await open(req)
  assert.equal(c.code, req.code)
  assert.ok(!JSON.stringify(req.envelope).includes(c.nonce))
  const reply = signDecision(c, 'approve', device.privateKeys)
  assert.throws(() => server.finish({ ...reply, decision: 'deny' }))
  assert.throws(() => server.finish({ ...reply, signature: reply.signature.slice(4) }))
  assert.equal(server.finish(reply), 'approved')
  assert.throws(() => server.finish(reply))
  assert.throws(() => server.consume(req.id, 'other'))
  assert.equal(server.consume(req.id, session).status, 'approved')
  assert.throws(() => server.consume(req.id, session))
})
test('wrong keys, tampering, origin substitution, revocation', async () => {
  const r = await request()
  await assert.rejects(openRequest(r.envelope, createIdentity().privateKeys, trusted))
  await assert.rejects(
    openRequest(r.envelope, device.privateKeys, { ...trusted, origin: 'https://other.test' })
  )
  const body = Buffer.from(r.envelope.body, 'base64')
  body[0] ^= 1
  await assert.rejects(open({ ...r, envelope: { ...r.envelope, body: body.toString('base64') } }))
  const temp = server.register('another', device.publicKeys)
  const pending = await server.begin(temp.device, session)
  server.revoke(temp.device)
  assert.throws(() => server.consume(pending.id, session))
})
test('expired challenge cannot be approved', async () => {
  const req = await request(),
    c = await open(req),
    reply = signDecision(c, 'approve', device.privateKeys)
  const now = Date.now
  try {
    Date.now = () => c.expires
    assert.throws(() => server.finish(reply))
    await assert.rejects(open(req))
  } finally {
    Date.now = now
  }
})
test('two-client pairing is single-use and denial cannot authorize login', async () => {
  const call = demoService(origin),
    { binding, access, pair } = await call('new', { keys: device.publicKeys })
  const browser = await call('start', { pair })
  await assert.rejects(call('start', { pair }))
  const { envelope } = await call('poll', { access })
  const c = await openRequest(envelope, device.privateKeys, binding)
  await call('finish', { access, reply: signDecision(c, 'deny', device.privateKeys) })
  assert.equal((await call('status', browser)).status, 'denied')
  await assert.rejects(call('status', browser))
})
test('vault encryption round trip, wrong password and modified data', async () => {
  const v = await createVault('a test passphrase')
  v.data.passwords.push({ password: 'not-in-plaintext' })
  const rec = await seal(v)
  assert.ok(!rec.includes('not-in-plaintext') && !rec.includes(v.data.identity.privateKeys.dsa))
  assert.notEqual(rec, await seal(v))
  assert.deepEqual((await unlock('a test passphrase', rec)).data, v.data)
  await assert.rejects(unlock('other', rec))
  const data = JSON.parse(rec)
  data.iv = Buffer.alloc(12).toString('base64')
  await assert.rejects(unlock('a test passphrase', JSON.stringify(data)))
  for (let i = 0; i < 100; i++) assert.equal(generatePassword().length, 24)
})
test('RFC 6238 Appendix B, all 18 vectors', () => {
  const rows = [
    [59, '94287082', '46119246', '90693936'],
    [1111111109, '07081804', '68084774', '25091201'],
    [1111111111, '14050471', '67062674', '99943326'],
    [1234567890, '89005924', '91819424', '93441116'],
    [2000000000, '69279037', '90698825', '38618901'],
    [20000000000, '65353130', '77737706', '47863826'],
  ]
  for (const [i, n] of [20, 32, 64].entries()) {
    const secret = Secret.fromUTF8('1234567890'.repeat(7).slice(0, n)).base32
    const acc = parseAccount(
      'otpauth://totp/App:dev?issuer=App&secret=' +
        secret +
        '&digits=8&algorithm=' +
        ['SHA1', 'SHA256', 'SHA512'][i]
    )
    for (const row of rows) assert.equal(codeAt(acc, row[0] * 1000), row[i + 1])
  }
})
test('malformed and ambiguous OTP accounts are rejected', () => {
  for (const bad of [
    'ABC',
    'otpauth://hotp/test?secret=JBSWY3DPEHPK3PXP',
    'otpauth://totp/App:user?issuer=Other&secret=JBSWY3DPEHPK3PXP',
    'otpauth://totp/test?secret=JBSWY3DPEHPK3PXP&digits=9',
  ])
    assert.throws(() => parseAccount(bad, 'test'))
})

test('Google transfer handles out-of-order parts and excludes duplicate and unsupported entries', () => {
  const first = addTransfer(null, transferQR(1, 3, 7, 2, 2, 2))
  assert.throws(() => reviewTransfer(first, []))
  assert.throws(() => addTransfer(first, transferQR(1, 3)))
  assert.throws(() => addTransfer(first, transferQR(0, 3, 8)))
  assert.throws(() => addTransfer(first, transferQR(0, 2)))
  const batch = addTransfer(addTransfer(first, transferQR(2, 3, 7, 1)), transferQR(0, 3))
  const { codes, unsupported } = reviewTransfer(batch, [])
  assert.equal(unsupported, 1)
  assert.equal(codes.length, 2)
  assert.equal(codes[0].issuer, 'Example')
  assert.equal(codes[0].label, 'sample-0')
  assert.equal(codes[0].period, 30)
  assert.equal(codes[0].secret, new Secret({buffer: new Uint8Array(20).fill(1).buffer}).base32)
  assert.equal(codes[1].algorithm, 'SHA256')
  assert.equal(codes[1].digits, 8)
  assert.equal(reviewTransfer(batch, codes).duplicates, 2)
  assert.equal(reviewTransfer(addTransfer(null, transferQR(0, 1, 7, 2, 4)), []).unsupported, 1)
})

test('Google transfer rejects malformed or incomplete QR input', () => {
  for (const input of [transferQR(1, 1), transferQR(0, 0), transferQR() + '&data=bad',
    'otpauth-migration://offline?data=Cv8=', transferQR().slice(0, -12),
    'https://example.org/', 'otpauth-migration://offline?data=%']) {
    assert.throws(() => addTransfer(null, input))
  }
})
