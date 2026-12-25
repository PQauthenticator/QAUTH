import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { openDB } from '../local-db.js'
import { cleanExpired, cleanupCron, scheduled } from '../retention.js'
import worker from '../api-worker.js'
import { enableProtected, restoreProtected, manage } from '../app/members.js'
import { recoveryCode } from '../app/secure.js'
import { backend } from '../backend.js'

test('both hosts serve HSTS on HTTPS API, errors and fallback without covering other subdomains', async () => {
  for (const host of ['qauth.tech', 'www.qauth.tech']) {
    const origin = 'https://' + host
    for (const path of ['/', '/api/push-key', '/api/unknown']) {
      const options =
        path === '/'
          ? {}
          : {
              method: 'POST',
              headers: { Origin: origin, 'Content-Type': 'application/json' },
              body: '{}',
            }
      const r = await worker.fetch(new Request(origin + path, options), {})
      assert.equal(r.headers.get('strict-transport-security'), 'max-age=2592000')
    }
  }
})

test('idle cleanup only purges expired temporary rows and is safe to repeat', async (t) => {
  const DB = openDB(),
    cutoff = Date.now()
  t.after(() => DB.close())
  const run = (q, ...args) =>
    DB.prepare(q)
      .bind(...args)
      .run()
  for (const id of ['past', 'now', 'future']) {
    const end = cutoff + { past: -1, now: 0, future: 600000 }[id]
    run('INSERT INTO qauth_requests (access,expires,body) VALUES(?,?,?)', id, end, '{}')
    run(
      'INSERT INTO qauth_transfer (id,expires,writer,reader,offer) VALUES(?,?,?,?,?)',
      id,
      end,
      'w',
      'r',
      '{}',
    )
    run('INSERT INTO qauth_challenge VALUES(?,?,?)', id, 'test', end)
    run('INSERT INTO qauth_limits VALUES(?,?,1)', id, end)
  }
  for (let n = 0; n < 255; n++) run('INSERT INTO qauth_limits VALUES(?,?,1)', 'batch' + n, cutoff)
  run('INSERT INTO qauth_cloud VALUES(?,?,?,?,?)', 'active', 'test', 1, '{}', cutoff - 10000000)
  await assert.rejects(cleanExpired(DB, cutoff + 100000))
  await worker.scheduled({ cron: 'other' }, { DB })
  const count = (table) =>
    DB.prepare('SELECT count(*) as n FROM ' + table)
      .bind()
      .first().n
  assert.equal(count('qauth_limits'), 258)
  for (let n = 0; n < 2; n++) {
    await worker.scheduled({ cron: cleanupCron }, { DB })
    for (const table of [
      'qauth_requests',
      'qauth_transfer',
      'qauth_challenge',
      'qauth_limits',
      'qauth_cloud',
    ])
      assert.equal(count(table), 1)
  }
  assert.equal(DB.prepare('SELECT access FROM qauth_requests').bind().first().access, 'future')
})

test('cleanup errors never disclose the database message', async () => {
  const DB = {
    prepare() {
      throw Error('synthetic private value')
    },
  }
  await assert.rejects(
    scheduled({ cron: cleanupCron }, { DB }),
    (e) => e.message === 'QAUTH scheduled cleanup failed',
  )
})

test('isolated post-deletion restore drill recovers a retained encrypted account and preserves a deletion', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'qauth-drill-'))
  const file = join(dir, 'source.sqlite'),
    restored = join(dir, 'restored.sqlite')
  const env = { DB: openDB(file) }
  t.after(() => {
    env.DB.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const origin = 'https://test.example'
  const call = (route, body) => backend(env, origin, 'cloud-' + route, body, 'synthetic')
  const keep = recoveryCode(),
    remove = recoveryCode()
  const data = {
    codes: [],
    passwords: [{ issuer: 'Demo', label: 'Fixture', password: crypto.randomUUID() }],
  }
  await enableProtected(keep, data, origin, call)
  const cloud = await enableProtected(remove, data, origin, call)
  await manage(remove, { ...data, cloud }, 'remove', null, origin, call)
  env.DB.close()
  copyFileSync(file, restored)
  env.DB = openDB(restored)
  await cleanExpired(env.DB)
  assert.equal(
    (await restoreProtected(keep, origin, call)).passwords[0].password,
    data.passwords[0].password,
  )
  await assert.rejects(restoreProtected(remove, origin, call))
})
