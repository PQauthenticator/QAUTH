import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import api from '../.wrangler/qauth/api.mjs'
import { hsts, cleanupCron } from '../retention.js'
import { openDB } from '../local-db.js'

const dir = '.wrangler/qauth/',
  assets = dir + 'assets/'
const read = (name) => readFileSync(dir + name)
const manifest = JSON.parse(read('assets/sw.js').toString().split('ASSETS=')[1].split(';')[0])
const assetFiles = (dir) =>
  readdirSync(dir).flatMap((name) =>
    name === '.well-known'
      ? readdirSync(dir + '/.well-known').map((file) => '.well-known/' + file)
      : [name],
  )
const association = '.well-known/assetlinks.json'
const files = [
  association,
  'about.css',
  'about.html',
  'app.js',
  'app.webmanifest',
  'beta.html',
  'chip.svg',
  'ext.woff2',
  'icon-192.png',
  'icon-512.png',
  'index.html',
  'latin.woff2',
  'mark.svg',
  'mobile.css',
  'mono.woff2',
  'privacy.html',
  'secure.css',
  'style.css',
  'sw.js',
]
assert.deepEqual(assetFiles(assets).sort(), [...files, '_headers', '_redirects'].sort())
assert.deepEqual(assetFiles('dist').sort(), files.slice().sort())
assert.deepEqual(
  [...manifest].sort(),
  ['/', ...files.filter((f) => f !== 'sw.js' && f !== association).map((f) => '/' + f)].sort(),
)
for (const f of files) assert(read('assets/' + f).equals(readFileSync('dist/' + f)))
const headers = read('assets/_headers').toString()
const origin = 'https://qauth.tech'
const response = await api.fetch(
  new Request(origin + '/api/push-key', {
    method: 'POST',
    headers: { origin, 'Content-Type': 'application/json' },
    body: '{}',
  }),
  {},
)
assert.equal(response.status, 200)
assert.equal(response.headers.get('strict-transport-security'), hsts)
for (const key of [
  'strict-transport-security',
  'content-security-policy',
  'permissions-policy',
  'referrer-policy',
  'x-content-type-options',
  'cache-control',
]) {
  assert(response.headers.has(key) && headers.includes(key + ': ' + response.headers.get(key)), key)
}
const DB = openDB()
try {
  DB.prepare('INSERT INTO qauth_limits VALUES(?,?,1)').bind('fixture', 1).run()
  await api.scheduled({ cron: cleanupCron }, { DB })
  assert.equal(DB.prepare('SELECT count(*) AS n FROM qauth_limits').bind().first().n, 0)
} finally {
  DB.close()
}
const digest = (b) => createHash('sha256').update(b).digest('hex')
const sha256 = Object.fromEntries(
  [
    'api.mjs',
    ...assetFiles(assets)
      .sort()
      .map((f) => 'assets/' + f),
  ].map((name) => [name, digest(read(name))]),
)
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const record = {
  tree: git('write-tree'),
  node: process.version,
  lock: digest(readFileSync('package-lock.json')),
  cleanupCron,
  hsts,
  sha256,
}
writeFileSync('.wrangler/release.json', JSON.stringify(record, null, 2) + '\n')
console.log('Verified Worker, static delivery and scheduler for tree', record.tree)
