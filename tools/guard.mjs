import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

// Keep diagnostics limited to filenames. CI checks the tracked release tree.
const paths = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
  .split('\0')
  .filter(Boolean)
const blocked =
  /(^|\/)(\.env(?:\..*)?|\.wrangler|\.npmrc|credentials(?:\.json)?|id_rsa|id_ed25519)(\/|$)|\.(?:p12|pfx|pem|keyx?|sqlite.*|db|kdbx|qauth|log)$/i
const secret =
  /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|(?:VAPID_PRIVATE_KEY|CLOUDFLARE_API_TOKEN|GITHUB_TOKEN)\s*[:=]\s*['"]?[A-Za-z0-9_-]{32,}|(?:github_pat_|gh[pousr]_)[a-zA-Z0-9_]{32,}/
for (const path of paths) {
  assert(!blocked.test(path), 'Forbidden tracked path: ' + path)
  const text = readFileSync(path, 'utf8')
  assert(!secret.test(text), 'Possible credential in ' + path)
  if (
    /^(app\/|sdk\/|(?:api-worker|worker|retention|backend|membership|cloud|relay|push)\.js$)/.test(
      path,
    ) &&
    /\.[cm]?jsx?$/.test(path)
  )
    assert(!/console\s*\./.test(text), 'Review runtime logging in ' + path)
}
const lock = JSON.parse(readFileSync('package-lock.json')).packages
for (const [name, entry] of Object.entries(lock)) {
  if (!name) continue
  assert(/^sha512-[\w+/]+={0,2}$/.test(entry.integrity), 'Missing package digest: ' + name)
  assert.equal(new URL(entry.resolved).origin, 'https://registry.npmjs.org')
}
for (const file of ['package.json', 'sdk/package.json']) {
  const p = JSON.parse(readFileSync(file))
  for (const [name, version] of Object.entries({ ...p.dependencies, ...p.devDependencies })) {
    assert.match(version, /^\d+\.\d+\.\d+$/)
    assert.equal(lock['node_modules/' + name].version, version)
  }
}
console.log(
  'Checked',
  paths.length,
  'tracked paths and',
  Object.keys(lock).length - 1,
  'locked packages',
)
