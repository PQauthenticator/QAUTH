import { scheduled, hsts } from './retention.js'
import { backend } from './backend.js'
export default {
  scheduled,
  async fetch(req, env) {
    const url = new URL(req.url)
    if (url.protocol === 'http:') {
      url.protocol = 'https:'
      return Response.redirect(url.toString(), 308)
    }
    const headers = {
      'Strict-Transport-Security': hsts,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
      'Content-Security-Policy':
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    }
    const fail = (status) => new Response(null, { status, headers })
    if (
      !['qauth.tech', 'www.qauth.tech'].includes(url.hostname) &&
      url.pathname.startsWith('/api/') &&
      url.pathname !== '/api/push-key'
    ) return fail(403)
    try {
      if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
        if (
          req.headers.get('Origin') !== url.origin ||
          req.headers.get('Content-Type') !== 'application/json'
        )
          return fail(403)
        const limit = ['/api/cloud-request', '/api/copy-send'].includes(url.pathname) ? 900000 : 16000
        if (Number(req.headers.get('Content-Length')) > limit) return fail(413)
        const data = await req.text()
        if (data.length > limit) return fail(413)
        const client =
          req.headers.get('cf-connecting-ip') || 'guest'
        const result = await backend(env, url.origin, url.pathname.slice(5), JSON.parse(data), client)
        return Response.json(result, { headers })
      }
      return fail(404)
    } catch {
      return fail(400)
    }
  },
}
