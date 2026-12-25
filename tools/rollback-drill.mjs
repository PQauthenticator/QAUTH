// Isolated release rehearsal. Never reads provider credentials or sends network requests.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { rollup } from 'rollup'
import { nodeResolve } from '@rollup/plugin-node-resolve'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { openDB } from '../local-db.js'
import { enableProtected, restoreProtected, manage } from '../app/members.js'
import { reconcile } from '../app/sync.js'
import { recoveryCode } from '../app/secure.js'
import { token } from '../sdk/shared.js'
import { cleanupCron, hsts } from '../retention.js'
import current from '../.wrangler/qauth/api.mjs'

const previous = 'f5f270967bc800ad0b702abe712a74aea2f326e0'
const git = (...args) => execFileSync('git', args)
const dir = mkdtempSync('.wrangler/rehearsal-')
const db = openDB()
try {
  // Copy only tracked source from the pinned revision. Never execute its build scripts.
  const paths = git('ls-tree', '-r', '--name-only', previous).toString().trim().split('\n')
  for (const path of paths.filter((p) => /^(sdk\/)?[\w-]+\.js$/.test(p))) {
    const file = join(dir, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, git('show', previous + ':' + path))
  }
  const entry = join(dir, 'fallback.mjs')
  // Keep today's transport policy and scheduler around the previous API.
  writeFileSync(
    entry,
    `
    import old from './api-worker.js'
    import { scheduled, hsts } from '../../retention.js'
    export default {scheduled,async fetch(req,env){
      const response=await old.fetch(req,env)
      if(new URL(req.url).protocol!=='https:') return response
      const copy=new Response(response.body,response)
      copy.headers.set('Strict-Transport-Security',hsts)
      return copy
    }}`,
  )
  const bundle = await rollup({
    input: entry,
    plugins: [nodeResolve({ browser: true })],
    onwarn(warn, defaultHandler) {
      if (warn.code === 'UNRESOLVED_IMPORT') throw Error(warn.message)
      defaultHandler(warn)
    },
  })
  const target = join(dir, 'rollback.mjs')
  try {
    await bundle.write({ file: target, format: 'es' })
  } finally {
    await bundle.close()
  }
  const fallback = (await import(pathToFileURL(target))).default
  const origin = 'https://qauth.tech',
    env = { DB: db }
  let worker = current
  const call = async (op, data) => {
    const r = await worker.fetch(
      new Request(origin + '/api/cloud-' + op, {
        method: 'POST',
        headers: { origin, 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
      env,
    )
    assert.equal(r.headers.get('strict-transport-security'), hsts)
    assert.equal(r.status, 200)
    return r.json()
  }
  const key = recoveryCode(),
    owner = { codes: [], passwords: [] }
  owner.cloud = await enableProtected(key, owner, origin, call)
  const removed = await restoreProtected(key, origin, call)
  owner.cloud = (await reconcile(owner, origin, call)).cloud
  owner.cloud = (await manage(key, owner, 'revoke', removed.cloud.device, origin, call)).cloud
  await assert.rejects(reconcile(removed, origin, call), /REVOKED/)
  worker = fallback
  await assert.rejects(reconcile(removed, origin, call), /REVOKED/)
  assert.equal((await reconcile(owner, origin, call)).current, true)
  const marker = token()
  owner.passwords.push({ issuer: 'drill', label: 'fixture', password: marker })
  owner.cloud.dirty = token()
  owner.cloud = (await reconcile(owner, origin, call)).cloud
  db.prepare("INSERT INTO qauth_limits VALUES('drill',1,1)").bind().run()
  await worker.scheduled({ cron: cleanupCron }, env)
  assert.equal(
    db.prepare("SELECT count(*) AS n FROM qauth_limits WHERE bucket='drill'").bind().first().n,
    0,
  )
  worker = current
  const restored = await restoreProtected(key, origin, call)
  assert.equal(restored.passwords[0].password, marker)
  assert(!restored.cloud.devices.some((d) => d.id === removed.cloud.device))
  await assert.rejects(reconcile(removed, origin, call), /REVOKED/)
  const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
  const evidence = {
    previous,
    current: hash('.wrangler/qauth/api.mjs'),
    fallback: hash(target),
    checks: [
      'revocation',
      'read',
      'write',
      'HSTS',
      'scheduled cleanup',
      'recovery',
      'return to current',
    ],
  }
  writeFileSync('.wrangler/rollback.json', JSON.stringify(evidence, null, 2) + '\n')
  console.log('Isolated Worker rollback passed', evidence)
} finally {
  db.close()
  rmSync(dir, { recursive: true, force: true })
}
