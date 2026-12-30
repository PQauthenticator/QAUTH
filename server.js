import { cleanExpired } from './retention.js'
import http from 'node:http'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { backend } from './backend.js'
import { openDB } from './local-db.js'

const port = Number(process.env.PORT || 4173)
const origin = process.env.QAUTH_ORIGIN || 'http://127.0.0.1:' + port
const env = { ...process.env, DB: openDB(process.env.QAUTH_DB || ':memory:') }
const mime = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript',
  css: 'text/css',
  png: 'image/png',
  webmanifest: 'application/manifest+json',
  woff2: 'font/woff2',
  svg: 'image/svg+xml',
}
let windows = new Map()
export async function handle(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
  )
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()')
  try {
    if (req.headers.host !== new URL(origin).host) return res.writeHead(403).end()
    if (req.method === 'POST' && req.url.startsWith('/api/')) {
      if (req.headers.origin !== origin || req.headers['content-type'] !== 'application/json')
        return res.writeHead(403).end()
      const now = Date.now(),
        ip = req.socket.remoteAddress
      if (!windows.has(ip) || windows.get(ip).end <= now)
        windows.set(ip, { end: now + 60000, count: 0 })
      if (++windows.get(ip).count > 180) return res.writeHead(429).end()
      let raw = ''
      req.setEncoding('utf8')
      for await (const s of req) {
        raw += s
        if (raw.length > (['/api/cloud-request', '/api/copy-send'].includes(req.url) ? 900000 : 16000))
          throw Error()
      }
      const result = await backend(env, origin, req.url.slice(5), JSON.parse(raw), ip)
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result))
    }
    const name = ['/', '/demo', '/developers'].includes(req.url) ? 'index.html' : req.url.substring(1)
    if (req.method !== 'GET' || !/^[a-zA-Z0-9_-]+\.(html|js|css|png|webmanifest|woff2|svg)$/.test(name))
      return res.writeHead(404).end()
    const data = await readFile(join(import.meta.dirname, 'dist', name))
    res.writeHead(200, { 'Content-Type': mime[name.split('.')[1]] }).end(data)
  } catch {
    res.writeHead(400).end()
  }
}
if (process.env.NODE_ENV !== 'test') {
  const cleanup = () => cleanExpired(env.DB).catch(() => console.error('QAUTH scheduled cleanup failed'))
  cleanup()
  setInterval(cleanup, 300000).unref()
}
if (process.env.NODE_ENV !== 'test')
  http
    .createServer(handle)
    .listen(port, '127.0.0.1', () =>
      console.log('QAUTH  ' + origin + '   |   SDK demo  ' + origin + '/demo')
    )
