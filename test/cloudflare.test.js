import test from 'node:test'
import assert from 'node:assert/strict'
import worker from '../api-worker.js'

test('Cloudflare routes assets separately and redirects HTTP', async () => {
  const redirect = await worker.fetch(new Request('http://qauth.tech/demo?q=1'), {})
  assert.equal(redirect.status, 308)
  assert.equal(redirect.headers.get('location'), 'https://qauth.tech/demo?q=1')
  const fallback = await worker.fetch(new Request('https://qauth.tech/'), {})
  assert.equal(fallback.status, 404)
  assert.equal(fallback.headers.get('cache-control'), 'no-store')
  assert.match(fallback.headers.get('content-security-policy'), /frame-ancestors 'none'/)
})

test('Cloudflare API checks host, origin and JSON requests', async () => {
  const post = (host, path, origin = 'https://' + host) =>
    worker.fetch(new Request('https://' + host + '/api/' + path, {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: '{}'
    }), {})
  assert.equal((await post('preview.invalid', 'cloud-request')).status, 403)
  assert.equal((await post('qauth.tech', 'push-key', 'https://other.invalid')).status, 403)
  for (const host of ['qauth.tech', 'www.qauth.tech']) {
    const response = await post(host, 'push-key')
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { publicKey: null })
  }
})
