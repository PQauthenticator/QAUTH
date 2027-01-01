import { transferQR, combinedQR } from './transfer-fixture.js'
import { createVault, seal, parseAccount } from '../app/vault.js'
import { chromium } from 'playwright-core'
import { Readable } from 'node:stream'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import QR from 'qrcode'
process.env.NODE_ENV = 'test'
if (!process.env.LIVE)
  process.env.QAUTH_ORIGIN = process.env.ALIAS_ONLY
    ? 'https://www.qauth.tech'
    : 'https://qauth.example'
const { handle } = await import(process.env.BUNDLED ? '../start.mjs' : '../server.js')
const origin = process.env.QAUTH_ORIGIN || 'http://127.0.0.1:4173'
const browser = await chromium.launch({ channel: process.env.BROWSER || 'chrome' })
const errors = []
const shot = async (page, name) => {
  if (process.env.SHOTS)
    await page.screenshot({ path: process.env.SHOTS + '/' + name + '.png', fullPage: true })
}
const button = (p, name) => p.getByRole('button', { name, exact: true }).first().click()
const see = (p, t) => p.getByText(t, { exact: true }).first().waitFor()
async function page(mobile, standalone = false) {
  const p = await browser.newPage({
    serviceWorkers: process.env.LIVE ? 'allow' : 'block',
    locale: 'tr-TR',
    viewport: mobile ? { width: 390, height: 844 } : { width: 1240, height: 820 },
    isMobile: mobile,
    hasTouch: mobile,
  })
  p.setDefaultTimeout(16000)
  p.on('pageerror', (e) => {
    console.error(e)
    errors.push(e)
  })
  // In-process HTTP adapter exercises the actual handler without requiring a listening socket.
  if (!standalone && !process.env.LIVE)
    await p.route('**/*', async (route) => {
      const req = route.request(),
        url = new URL(req.url())
      if (url.origin !== origin) return route.abort()
      const input = Readable.from([req.postData() || ''])
      Object.assign(input, {
        method: req.method(),
        url: url.pathname + url.search,
        headers: { ...req.headers(), host: url.host },
        socket: { remoteAddress: '127.0.0.1' },
      })
      const headers = {}
      await handle(input, {
        setHeader(k, v) {
          headers[k] = v
        },
        writeHead(status, extra) {
          Object.assign(headers, extra)
          return {
            end(body) {
              return route.fulfill({ status, headers, body: body || '' })
            },
          }
        },
      })
    })
  return p
}
async function virtual(p) {
  const cdp = await p.context().newCDPSession(p)
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      ctap2Version: 'ctap2_1',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      hasPrf: true,
      automaticPresenceSimulation: true,
    },
  })
}
async function complete(p) {
  const key = await p.locator('.recovery').innerText()
  assert.equal(key.replaceAll('-', '').length, 64)
  await button(p, 'I saved my key')
  await p.fill('[name=recovery]', 'wrong')
  await button(p, 'Confirm key')
  await p.getByRole('alert').waitFor()
  await p.fill('[name=recovery]', key)
  await button(p, 'Confirm key')
  await button(p, 'Create passkey')
  await button(p, 'Open vault')
  return key
}
try {
  if (process.env.ALIAS_ONLY && !process.env.LIVE) {
    const p = await page(true)
    await virtual(p)
    await p.goto(origin)
    await see(p, 'Continue to qauth.tech')
    assert.equal(await p.getByRole('button', { name: 'Recover previous www account' }).count(), 0)
    assert.equal(await p.locator('.origin-link').getAttribute('href'), 'https://qauth.tech/')
    assert.equal(await p.getByRole('button', { name: 'Create local vault' }).count(), 0)
    const legacy = await createVault('alias-synthetic-password')
    legacy.data.codes = [parseAccount('JBSWY3DPEHPK3PXP', 'Existing account')]
    const record = await seal(legacy)
    await p.evaluate((value) => localStorage.setItem('qauth.v1', value), record)
    await p.reload()
    await see(p, 'This vault is on www.qauth.tech')
    await p.fill('[name=pass]', 'alias-synthetic-password')
    await button(p, 'Verify and upgrade')
    await complete(p)
    await see(p, 'Existing account')
    await button(p, 'Lock')
    await p.reload()
    await button(p, 'Unlock with passkey')
    await button(p, 'Backup settings')
    const saved = p.waitForEvent('download')
    await button(p, 'Download backup')
    assert((await saved).suggestedFilename().endsWith('.qauth'))
    assert.equal(await p.getByRole('button', { name: 'Enable cloud sync' }).count(), 0)
    assert.deepEqual(errors, [])
    console.log('PASS www new-install handoff, existing vault upgrade, unlock and export')
  } else if (process.env.ABOUT_ONLY) await aboutScenario()
  else if (process.env.CLOUD_ONLY) await cloudScenario()
  else {
    const local = await page(true, true)
    await local.goto(pathToFileURL(resolve('QAUTH.html')).href)
    await button(local, 'Try demo accounts')
    await see(local, 'GitHub')
    await shot(local, 'codes')
    const uploadTransfer = async (i) => local.setInputFiles('input[type=file]', {
      name: 'transfer.png', mimeType: 'image/png', buffer: await QR.toBuffer(transferQR(i, 2)),
    })
    const beforeImport = await local.locator('.digits').count()
    await button(local, 'Add account')
    await button(local, 'Import from Google Authenticator')
    await uploadTransfer(1)
    await see(local, '1 of 2 QR codes scanned')
    await uploadTransfer(0)
    await see(local, '2 ready to import')
    await shot(local, 'transfer-review')
    assert.equal(await local.locator('.digits').count(), beforeImport)
    await button(local, 'Discard import')
    await uploadTransfer(0)
    await see(local, '1 of 2 QR codes scanned')
    await uploadTransfer(1)
    await button(local, 'Import 2 accounts')
    await see(local, 'sample-1')
    assert.equal(await local.locator('.digits').count(), beforeImport + 2)
    await button(local, 'Add account')
    await uploadTransfer(0)
    await see(local, '1 of 2 QR codes scanned')
    await uploadTransfer(1)
    await see(local, 'Duplicate keys skipped: 2')
    await button(local, 'Close')
    await button(local, 'Approvals')
    await button(local, 'Send test request')
    await see(local, 'Are you trying to sign in?')
    await shot(local, 'approval')
    await button(local, 'Approve')
    await see(local, 'Sign-in approved')
    await button(local, 'Passwords')
    for (const name of ['Example A', 'Example B']) {
      await button(local, 'Add password')
      await local.fill('input[placeholder="e.g. GitHub"]', name)
      await local.fill('input[type=password]', 'short-fixture')
      await button(local, 'Save')
      await see(local, name)
    }
    await button(local, 'Settings')
    await button(local, 'Security Center')
    const demoCenter = local.locator('#health-details')
    assert.equal(await demoCenter.locator('.health-edit').count(), 2)
    assert(!(await demoCenter.innerHTML()).includes('short-fixture'))
    assert.equal(await demoCenter.getByText('Vault encryption').count(), 0)
    await demoCenter.locator('.health-edit').first().click()
    await button(local, 'Generate strong password')
    await button(local, 'Save')
    await button(local, 'Settings')
    await button(local, 'Security Center')
    assert.equal(await demoCenter.locator('.health-edit').count(), 1)
    assert(!(await demoCenter.innerText()).includes('Reused ·'))
    await button(local, 'Exit demo')
    assert.equal(await local.evaluate(() => localStorage.length), 0)
    console.log('PASS standalone demo / ML-DSA approval / no persisted demo')
    const p = await page(true)
    const localRequests = []
    p.on('request', (req) => {
      const path = new URL(req.url()).pathname
      if (path.startsWith('/api/')) localRequests.push(path)
    })
    await p.goto(origin)
    await see(p, 'Create your vault')
    assert.equal(await p.locator('html').getAttribute('lang'), 'en')
    await shot(p, 'welcome')
    await p.getByRole('link', { name: 'About QAUTH' }).click()
    await see(p, 'About QAUTH')
    await p.locator('header .return').click()
    await see(p, 'Create your vault')
    await button(p, 'Install QAUTH')
    await see(p, 'Add to Home Screen')
    await shot(p, 'install')
    await button(p, 'Got it')

    await virtual(p)
    assert.equal(await p.locator('.setup button.primary').innerText(), 'Create local vault')
    assert.equal(await p.getByRole('button', { name: 'Create QAUTH account' }).count(), 0)
    await button(p, 'Create local vault')
    const recovery = await complete(p)
    await button(p, 'Add account')
    const buffer = await QR.toBuffer(
      'otpauth://totp/Qauth:alice?secret=JBSWY3DPEHPK3PXP&issuer=Qauth',
    )
    await p.setInputFiles('input[type=file]', { name: 'otp.png', mimeType: 'image/png', buffer })
    await p.getByText('QR code scanned', { exact: false }).waitFor()
    await button(p, 'Save')
    await see(p, 'alice')
    assert.match(await p.locator('.digits').innerText(), /^\d{3} \d{3}$/)
    await button(p, 'Add account')
    await p.fill('input[placeholder="e.g. GitHub"]', 'Manual')
    await p.fill('input[type=password]', 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ')
    await p.getByLabel('Category (optional)').fill('Work')
    await button(p, 'Save')
    await see(p, 'Manual')
    assert.equal(await p.locator('.digits').count(), 2)
    const manual = p.locator('article').filter({ hasText: 'Manual' })
    await manual.getByRole('button', { name: 'Add to favorites' }).click()
    await manual.getByRole('button', { name: 'Remove from favorites' }).waitFor()
    await button(p, 'Favorites')
    assert.equal(await p.locator('article').count(), 1)
    await button(p, 'All')
    await p.getByLabel('Filter by category').selectOption('c:Work')
    assert.equal(await p.locator('article').count(), 1)
    await button(p, 'All')
    for (const width of [320, 390]) {
      await p.setViewportSize({ width, height: 844 })
      assert(await p.locator('.organize-bar').evaluate(el => el.scrollWidth <= el.clientWidth))
    }
    await button(p, 'Add account')
    await p.setInputFiles('input[type=file]', {
      name: 'multi.png', mimeType: 'image/png', buffer: await QR.toBuffer(combinedQR()),
    })
    await see(p, 'Duplicate keys skipped: 1')
    await button(p, 'Import 2 accounts')
    await see(p, 'sample-0')
    await button(p, 'Passwords')
    await button(p, 'Add password')
    await p.fill('input[placeholder="e.g. GitHub"]', 'Sample')
    await p.getByLabel('Category (optional)').fill('Personal')
    await p.getByLabel('Add to favorites').check()
    await button(p, 'Generate strong password')
    const password = await p.locator('input[type=password]').inputValue()
    assert.equal(password.length, 24)
    await button(p, 'Save')
    await see(p, 'Sample')
    await button(p, 'Lock')
    await p.reload()
    const record = await p.evaluate(() => localStorage.getItem('qauth.v1'))

    for (const secret of ['JBSWY3DPEHPK3PXP', 'sample-1', 'Sample', password, recovery, 'Work', 'Personal', 'favorite'])
      assert(!record.includes(secret))
    assert.equal(JSON.parse(record).v, 2)
    assert.equal(await p.locator('input[type=password]').count(), 0)
    if (process.env.LIVE) {
      await p.waitForFunction(() => navigator.serviceWorker.controller)
      await p.context().setOffline(true)
      await p.reload()
    }
    await button(p, 'Unlock with passkey')
    await see(p, 'alice')
    await see(p, 'sample-1')
    await button(p, 'Favorites')
    await see(p, 'Manual')
    assert.equal(await p.locator('article').count(), 1)
    await p.context().setOffline(false)
    await button(p, 'Passwords')
    await p.locator('article .entry-category').getByText('Personal', { exact: true }).waitFor()
    await button(p, 'Remove from favorites')
    await button(p, 'Favorites')
    await see(p, 'No results found')
    await button(p, 'Clear filters')
    await button(p, 'Show password')
    await see(p, password)
    await button(p, 'Edit')
    await button(p, 'Delete entry')
    await button(p, 'Delete permanently')
    await see(p, 'Save your first password')
    console.log('PASS QR import / TOTP / password CRUD / reload / PRF unlock')
    await button(p, 'Settings')
    await see(p, 'On this device only')
    const warning = p.getByRole('note', { name: 'Cloud sync is off' })
    await warning.waitFor()
    assert.match(await warning.innerText(), /latest encrypted .qauth backup/)
    assert.match(await warning.innerText(), /matching recovery key/)
    const localDownload = p.waitForEvent('download')
    await button(p, 'Download local backup')
    assert.ok((await localDownload).suggestedFilename().endsWith('.qauth'))
    for (const width of [320, 390]) {
      await p.setViewportSize({ width, height: 844 })
      assert(await warning.evaluate((el) => el.scrollWidth <= el.clientWidth))
    }
    await button(p, 'Security Center')
    await see(p, 'AES-256-GCM')
    await see(p, 'Configured · WebAuthn PRF')
    await see(p, 'ML-DSA-65 and ML-KEM-768 keys present')
    await see(p, 'Off · Local only')
    await see(p, 'Download requested for this version')
    for (const width of [320, 1240, 390]) {
      await p.setViewportSize({ width, height: 844 })
      const panel = p.locator('.security-center')
      assert(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth))
      if (process.env.SHOTS)
        await panel.screenshot({ path: process.env.SHOTS + '/center-' + width + '.png' })
    }
    await button(p, 'Security Center')
    await shot(p, 'settings')
    await button(p, 'Enable cloud sync')
    await button(p, 'Keep vault local')
    await button(p, 'Enable cloud sync')
    await p.fill('[name=recovery]', 'bad-key')
    await button(p, 'Verify and enable')
    await p.getByRole('alert').waitFor()
    await button(p, 'Keep vault local')
    for (const version of [3, 4]) {
      const file = await p.evaluate(async (v) => {
        const { Kdbx, ProtectedValue, Credentials, Consts } = window.kdbxweb
        const db = Kdbx.create(new Credentials(ProtectedValue.fromString('test-password')), 'Test')
        db.setVersion(v)
        if (v === 4) db.setKdf(Consts.KdfId.Argon2id)
        const entry = db.createEntry(db.getDefaultGroup())
        entry.fields.set('Title', 'Example ' + v)
        entry.fields.set('UserName', 'test')
        entry.fields.set('Password', ProtectedValue.fromString('ImportSecret'))
        if (v === 4)
          entry.fields.set(
            'otp',
            ProtectedValue.fromString('otpauth://totp/Test:demo?secret=JBSWY3DPEHPK3PXA'),
          )
        return Array.from(new Uint8Array(await db.save()))
      }, version)
      await button(p, 'Import KDBX')
      await p.setInputFiles('[name=db]', {
        name: 'test.kdbx',
        mimeType: 'application/octet-stream',
        buffer: Buffer.from(file),
      })
      await p.fill('[name=password]', 'test-password')
      await button(p, 'Review import')
      await button(p, 'Import entries')
      await button(p, 'Passwords')
      await see(p, 'Example ' + version)
      await button(p, 'Settings')
    }
    console.log('PASS client-side KDBX 3 + KDBX 4 Argon2id imports')

    await button(p, 'Security Center')
    await see(p, 'Vault changed since last export')
    const exportEvent = p.waitForEvent('download')
    await button(p, 'Export encrypted backup')
    await exportEvent
    await see(p, 'Download requested for this version')
    await button(p, 'Security Center')
    const localCopy = p.waitForEvent('download')
    await button(p, 'Download backup')
    await localCopy
    await p.evaluate(() => window.dispatchEvent(new Event('online')))
    assert.deepEqual(localRequests, [])
    console.log(
      'PASS local setup, edits, reload, cancellation, wrong key, import and backup without API traffic',
    )
    const fresh = await page(true)
    await virtual(fresh)
    await fresh.goto(origin)
    await button(fresh, 'Receive a vault')
    await fresh.locator('details summary').click()
    const link = await fresh.locator('.linktext').innerText()
    await button(p, 'Transfer to device')
    await p.fill('[name=pair]', link)
    await button(p, 'Compare devices')
    assert.equal(
      await fresh.locator('.fingerprint').innerText(),
      await p.locator('.fingerprint').innerText(),
    )
    await button(p, 'Numbers match · Approve')
    await see(p, 'Encrypted copy sent')
    await button(p, 'Done')
    await complete(fresh)
    await see(fresh, 'alice')
    await button(fresh, 'Passwords')
    await see(fresh, 'Example 4')
    console.log('PASS separate-device authenticated and signed transfer')
    const download = p.waitForEvent('download')
    await button(p, 'Download backup')
    const file = await download
    const other = await page(true)
    await virtual(other)
    await other.goto(origin)
    await button(other, 'Restore backup')
    await other.setInputFiles('[name=backup]', await file.path())
    await other.fill('[name=recovery]', recovery)
    await button(other, 'Verify recovery key')
    await complete(other)
    await see(other, 'alice')
    await button(other, 'Lock')
    await button(other, 'Use recovery key')
    await other.fill('[name=recovery]', recovery)
    await button(other, 'Verify recovery key')
    await other.getByRole('alert').waitFor()
    console.log('PASS encrypted backup restore and independent new recovery key')
    const legacy = await page(false)
    await virtual(legacy)
    await legacy.goto(origin)
    const oldVault = await createVault('legacy-test-password')
    oldVault.data.codes = [parseAccount('JBSWY3DPEHPK3PXP', 'Legacy account')]
    const original = await seal(oldVault)
    await legacy.evaluate((rec) => localStorage.setItem('qauth.v1', rec), original)
    await legacy.reload()
    await legacy.fill('[name=pass]', 'legacy-test-password')
    await button(legacy, 'Verify and upgrade')
    const moveKey = await legacy.locator('.recovery').innerText()
    await button(legacy, 'I saved my key')
    await legacy.fill('[name=recovery]', moveKey)
    await button(legacy, 'Confirm key')
    await button(legacy, 'Save for another device')
    const moved = legacy.waitForEvent('download')
    await button(legacy, 'Download backup')
    const { readFile } = await import('node:fs/promises')
    const { recover } = await import('../app/secure.js')
    const saved = await readFile(await (await moved).path(), 'utf8')
    assert.equal((await recover(saved, moveKey)).codes[0].issuer, 'Legacy account')
    assert.equal(await legacy.evaluate(() => localStorage.getItem('qauth.v1')), original)
    await button(legacy, 'Done')
    console.log('PASS portable upgrade without creating a source passkey')
    await legacy.fill('[name=pass]', 'wrong')
    await button(legacy, 'Verify and upgrade')
    await legacy.getByRole('alert').waitFor()
    await legacy.fill('[name=pass]', 'legacy-test-password')
    await button(legacy, 'Verify and upgrade')
    await button(legacy, 'Cancel')
    assert.equal(await legacy.evaluate(() => localStorage.getItem('qauth.v1')), original)
    await legacy.fill('[name=pass]', 'legacy-test-password')
    await button(legacy, 'Verify and upgrade')
    await complete(legacy)
    await see(legacy, 'Legacy account')
    await button(legacy, 'Lock')
    assert.equal(await legacy.locator('[name=pass]').count(), 0)
    await button(legacy, 'Unlock with passkey')
    await see(legacy, 'Legacy account')
    console.log('PASS failed and cancelled migration, successful upgrade, no password fallback')
    await button(p, 'Approvals')
    await button(p, 'Send test request')
    await button(p, 'Deny')
    await see(p, 'Sign-in denied')
    await button(p, 'Start over')
    await button(p, 'Try another browser')
    const pair = await p.locator('.pair').innerText()
    await button(p, 'Lock')
    const desktop = await page(false)
    await desktop.goto(origin + '/demo')
    await button(desktop, 'Start sign-in')
    await see(desktop, 'Enter your pairing code.')
    await desktop.fill('[name=pair]', pair)
    await button(desktop, 'Start sign-in')
    await p.goto(origin + '/#approvals')
    await p.reload()
    await button(p, 'Unlock with passkey')
    await see(p, 'Are you trying to sign in?')
    assert.equal(
      await p.locator('.number').innerText(),
      await desktop.locator('.number').innerText(),
    )
    await button(p, 'Approve')
    await see(desktop, 'Sign-in approved')
    await see(p, 'Sign-in approved')
    console.log('PASS signed rejection / independent browser contexts / number match / approval')
    await p.evaluate(() => {
      const now = Date.now()
      Date.now = () => now + 121000
      window.dispatchEvent(new Event('visibilitychange'))
    })
    await see(p, 'Welcome back')
    console.log('PASS manual account / inactivity timeout')
    await desktop.goto(origin)
    await shot(desktop, 'desktop')
    await button(desktop, 'Try demo accounts')
    await see(desktop, 'Google')
    await shot(desktop, 'desktop-codes')
    await desktop.getByRole('searchbox').fill('GITHUB')
    await see(desktop, 'GitHub')
    await desktop.getByRole('searchbox').fill('')
    for (const width of [320, 360, 390, 768, 820, 1240]) {
      await desktop.setViewportSize({ width, height: 820 })
      assert(
        await desktop.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      )
    }
    assert.deepEqual(errors, [])
    console.log('PASS responsive 320–1240px / no uncaught browser errors')
  }
} finally {
  await browser.close()
}

async function cloudScenario() {
  const a = await page(true)
  const b = await page(true)
  for (const p of [a, b]) {
    await virtual(p)
    p.setDefaultTimeout(30000)
    await p.goto(origin)
  }
  const synced = (p) => p.locator('.cloudbadge').filter({ hasText: 'Synced' }).waitFor()
  const writes = []
  a.on('request', (req) => {
    if (req.url().includes('/api/cloud-')) writes.push(req.postData())
  })
  await button(a, 'Create local vault')
  const code = await complete(a)
  try {
    await see(a, 'On this device only')
    await button(a, 'Settings')
    await button(a, 'Enable cloud sync')
    assert.equal(writes.length, 0)
    await a.fill('[name=recovery]', code)
    await button(a, 'Verify and enable')
    await synced(a)
    await button(a, 'Codes')
    await button(a, 'Add account')
    await a.fill('input[placeholder="e.g. GitHub"]', 'Browser fixture')
    await a.fill('input[type=password]', 'JBSWY3DPEHPK3PXP')
    await button(a, 'Save')
    await see(a, 'Browser fixture')
    await synced(a)
    assert(writes.length >= 4)
    for (const secret of [code, 'Browser fixture', 'JBSWY3DPEHPK3PXP'])
      assert(!JSON.stringify(writes).includes(secret))
    await button(a, 'Settings')
    assert.equal(await a.locator('.local-warning').count(), 0)
    await shot(a, 'cloud-settings')
    console.log('PASS cloud enrollment, encrypted auto backup, no plaintext in account requests')
    await button(b, 'Restore cloud account')
    await b.fill('[name=recovery]', 'F'.repeat(64))
    await button(b, 'Restore account')
    await b.getByRole('alert').waitFor()
    await b.fill('[name=recovery]', code)
    await button(b, 'Restore account')
    await button(b, 'Create passkey')
    await button(b, 'Open vault')
    await see(b, 'Browser fixture')
    await synced(b)
    console.log('PASS recovery on a blank device with only the original account key')
    await button(b, 'Add account')
    await b.fill('input[placeholder="e.g. GitHub"]', 'Second device')
    await b.fill('input[type=password]', 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ')
    await button(b, 'Save')
    await see(b, 'Second device')
    await synced(b)
    await button(a, 'Sync now')
    await button(a, 'Codes')
    await see(a, 'Second device')
    await synced(a)
    console.log('PASS authenticated sync from second device')
    if (!process.env.LIVE) {
      await b.context().setOffline(true)
      async function addPassword(p, label) {
        await button(p, 'Passwords')
        await button(p, 'Add password')
        await p.fill('input[placeholder="e.g. GitHub"]', label)
        await button(p, 'Generate strong password')
        await button(p, 'Save')
        await see(p, label)
      }
      await addPassword(b, 'Offline change')
      await b.locator('.cloudbadge').filter({ hasText: 'Offline' }).waitFor()
      await addPassword(a, 'Online change')
      await synced(a)
      await b.context().setOffline(false)
      await b.locator('.cloudbadge').filter({ hasText: 'Review changes' }).waitFor()
      await button(b, 'Settings')
      await button(b, 'Compare versions')
      await button(b, 'Use cloud version')
      await synced(b)
      await button(b, 'Passwords')
      await see(b, 'Online change')
      console.log('PASS offline conflict, explicit choice and reconciliation')
      const c = await page(true)
      await virtual(c)
      await c.goto(origin)
      await button(c, 'Receive a vault')
      await c.locator('details summary').click()
      const link = await c.locator('.linktext').innerText()
      await button(a, 'Settings')
      await button(a, 'Transfer to device')
      await a.fill('[name=pair]', link)
      await button(a, 'Compare devices')
      assert.equal(
        await a.locator('.fingerprint').innerText(),
        await c.locator('.fingerprint').innerText(),
      )
      const grant = a.getByRole('checkbox', { name: 'Link this device to cloud sync' })
      assert.equal(await grant.isChecked(), false)
      await grant.check()
      await a.fill('[name=admin]', code)
      await button(a, 'Approve cloud link')
      await see(a, 'Encrypted copy sent')
      await button(a, 'Done')
      await complete(c)
      await synced(c)
      await see(c, 'Second device')
      console.log('PASS cloud account linking by signed encrypted device transfer')
      await button(a, 'Manage cloud account')
      await a.locator('.member-row button').last().click()
      await a.fill('[name=admin]', code)
      await button(a, 'Confirm change')
      await a.getByRole('button', { name: 'Manage cloud account' }).waitFor()
      await button(c, 'Settings')
      await button(c, 'Sync now')
      await c.locator('.cloudbadge').filter({ hasText: 'Device access removed' }).waitFor()
      await button(b, 'Settings')
      await button(b, 'Sync now')
      await synced(b)
      console.log('PASS removed device stops syncing, other device stays active')
    }
    await button(a, 'Settings')
    await button(a, 'Manage cloud account')
    await button(a, 'Delete cloud backup')
    await a.fill('[name=admin]', code)
    await button(a, 'Confirm change')
    await see(a, 'Enable cloud sync')
    await see(a, 'Cloud sync is off')
    await button(a, 'Codes')
    await see(a, 'Browser fixture')
    await button(b, 'Settings')
    await button(b, 'Sync now')
    await b.locator('.cloudbadge').filter({ hasText: 'Cloud copy missing' }).waitFor()
    console.log('PASS signed deletion keeps both local copies and stops cloud sync')
    await button(a, 'Settings')
    await button(a, 'Enable cloud sync')
    await a.fill('[name=recovery]', code)
    await button(a, 'Verify and enable')
    await synced(a)
    await button(a, 'Manage cloud account')
    await button(a, 'Delete cloud backup')
    await a.fill('[name=admin]', code)
    await button(a, 'Confirm change')
    await see(a, 'Enable cloud sync')
    console.log('PASS opt-in from a local vault and cloud cleanup')
  } catch (error) {
    if (process.env.LIVE) {
      // Remove only this run's synthetic account with its in-memory signed credential.
      const { restoreProtected, manage } = await import('../app/members.js')
      async function invoke(route, body) {
        const r = await a.request.post(origin + '/api/cloud-' + route, {
          data: body,
          headers: { Origin: origin, 'Content-Type': 'application/json' },
        })
        assert(r.ok())
        return r.json()
      }
      try {
        const recovered = await restoreProtected(code, origin, invoke)
        await manage(code, recovered, 'remove', null, origin, invoke)
        console.log('Removed temporary QA snapshot')
      } catch {
        console.log('No accessible QA snapshot to remove')
      }
    }
    throw error
  }
  assert.deepEqual(errors, [])
}

async function aboutScenario() {
  const p = await page(true)
  const traffic = []
  p.on('request', (req) => {
    if (new URL(req.url()).pathname.startsWith('/api/')) traffic.push(req.method())
  })
  await p.goto(origin)
  await p.getByRole('link', { name: 'Developer Playground' }).click()
  await see(p, 'Developer Playground')
  for (const width of [320, 390, 1240]) {
    await p.setViewportSize({ width, height: 844 })
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  await button(p, 'Sign in with QAUTH')
  await see(p, 'Approve sign-in?')
  const numbers = await p.locator('.dev-number').allTextContents()
  assert.equal(numbers.length, 2)
  assert.equal(numbers[0], numbers[1])
  await button(p, 'Approve')
  await see(p, 'Sign-in approved')
  await p.getByText(/Signature verified/).waitFor()
  await button(p, 'Try again')
  await button(p, 'Deny')
  await see(p, 'Sign-in denied')
  await p.getByText(/Signature verified/).waitFor()
  await button(p, 'Server integration')
  await p.getByText(/service.beginLogin/).waitFor()
  await p.getByRole('link', { name: 'Back to QAUTH' }).click()
  const beta = p.getByRole('link', { name: 'Register for closed Android Beta', exact: true })
  await beta.click()
  assert.equal(new URL(p.url()).pathname, '/beta.html')
  const signup = p.getByRole('link', { name: 'Register for closed Android Beta', exact: true })
  assert.equal(await signup.getAttribute('href'), 'https://docs.google.com/forms/d/e/1FAIpQLSdT8cAcs9VcgRPbANXKcI_NEkJrk4t29rEPsqV9jQQJqrAudg/viewform?usp=header')
  await p.getByRole('link', { name: 'Back to QAUTH', exact: true }).click()
  await see(p, 'Create your vault')
  const link = p.getByRole('link', { name: 'About QAUTH' })
  const github = p.getByRole('link', { name: 'GitHub', exact: true })
  async function checkWidths() {
    for (const width of [320, 360, 375, 390, 391, 420, 450, 500, 521, 768, 801, 860, 1001, 1240]) {
      await p.setViewportSize({ width, height: 844 })
      assert(
        await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        'overflow ' + width,
      )
      if (!p.url().includes('about.html')) {
        assert.equal(await link.count(), 1)
        const rect = await link.boundingBox()
        if (await p.locator('.welcome').count()) {
          assert.equal(await github.count(), 1)
          assert.equal(await github.getAttribute('href'), 'https://github.com/PQauthenticator/QAUTH')
          assert.equal(await github.getAttribute('target'), '_blank')
          assert.equal(await github.getAttribute('rel'), 'noopener noreferrer')
          const repo = await github.boundingBox()
          assert(repo.x > rect.x + rect.width && repo.x + repo.width <= width, 'GitHub ' + width)
          assert(Math.abs(repo.y - rect.y) < 2, 'GitHub alignment ' + width)
        }
        assert(rect && rect.y < 80 && rect.x + rect.width > width / 2, 'header ' + width)
      }
    }
  }
  await checkWidths()
  await shot(p, 'about-launch-desktop')
  await p.setViewportSize({ width: 390, height: 844 })
  await shot(p, 'about-launch')
  if (process.env.LIVE) {
    await p.waitForFunction(() => navigator.serviceWorker.controller)
    await p.context().setOffline(true)
  }
  await link.click()
  await see(p, 'About QAUTH')
  await p.locator('.jumps a[href="#compare"]').click()
  assert.equal(await p.locator('tbody tr').count(), 6)
  await checkWidths()
  await p.evaluate(() => window.scrollTo(0, 0))
  await shot(p, 'guide-desktop')
  await p.setViewportSize({ width: 390, height: 844 })
  await shot(p, 'guide-mobile')
  await p.locator('header .return').click()
  await button(p, 'Try demo accounts')
  await see(p, 'GitHub')
  await checkWidths()
  await link.click()
  await see(p, 'About QAUTH')
  await p.locator('footer .return').click()
  await see(p, 'Create your vault')
  assert.deepEqual(traffic, [])
  assert.deepEqual(errors, [])
  console.log(
    'PASS home and dashboard links, comparison, back links, 320-1240px and no API calls',
    process.env.LIVE ? 'offline from hosted PWA' : 'local',
  )
}
