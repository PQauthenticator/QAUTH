import { scheduled, hsts } from './retention.js'
import { backend } from './backend.js'
import assets from './site-assets.js'
const mime = {
  html: 'text/html; charset=utf-8',
  js: 'application/javascript',
  css: 'text/css',
  png: 'image/png',
  webmanifest: 'application/manifest+json',
  woff2: 'font/woff2',
  svg: 'image/svg+xml',
}
export default {
  scheduled,
  async fetch(req, env) {
    const url = new URL(req.url)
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
          req.headers.get('oai-authenticated-user-id') || req.headers.get('cf-connecting-ip') || 'guest'
        const result = await backend(env, url.origin, url.pathname.slice(5), JSON.parse(data), client)
        return Response.json(result, { headers })
      }
      const file = ['/', '/demo', '/developers'].includes(url.pathname) ? 'index.html' : url.pathname.slice(1)
      if (!['HEAD', 'GET'].includes(req.method) || !Object.hasOwn(assets, file)) return fail(404)
      headers['Content-Type'] = mime[file.split('.').pop()]
      return new Response(
        req.method === 'HEAD' ? null : Uint8Array.from(atob(assets[file]), (c) => c.charCodeAt(0)),
        { headers }
      )
    } catch {
      return fail(400)
    }
  },
}
