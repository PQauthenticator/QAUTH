import { cpSync, mkdirSync, writeFileSync } from 'node:fs'
import { rollup } from 'rollup'
import { nodeResolve } from '@rollup/plugin-node-resolve'
import { transform } from 'esbuild'

const bundle = await rollup({ input: 'api-worker.js', plugins: [nodeResolve({ browser: true })] })
try {
  const { output } = await bundle.generate({ format: 'es' })
  if (output.length !== 1) throw new Error('Expected a single API bundle')
  const { code } = await transform(output[0].code, { format: 'esm', minify: true, target: 'es2022' })
  mkdirSync('.wrangler/qauth', { recursive: true })
  writeFileSync('.wrangler/qauth/api.mjs', code)
} finally {
  await bundle.close()
}

// Mirror the API response policy for requests served directly by the CDN.
const worker = (await import('./.wrangler/qauth/api.mjs')).default
const response = await worker.fetch(new Request('https://qauth.tech/'), {})
if (response.status !== 404 || !response.headers.has('Content-Security-Policy')) {
  throw new Error('Unexpected API fallback')
}
const rules = ['/*', ...Array.from(response.headers, ([k, v]) => '  ' + k + ': ' + v),
  '  X-Qauth-Delivery: static', '']
cpSync('dist', '.wrangler/qauth/assets', { recursive: true })
writeFileSync('.wrangler/qauth/assets/_headers', rules.join('\n'))
writeFileSync('.wrangler/qauth/assets/_redirects', '/ /index.html 200\n/demo /index.html 200\n/developers /index.html 200\n')
