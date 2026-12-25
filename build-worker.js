import { rollup } from 'rollup'
import { nodeResolve } from '@rollup/plugin-node-resolve'
import { transform } from 'esbuild'
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
const assets = Object.fromEntries(
  readdirSync('dist', { withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => e.name)
    .map((name) => [name, readFileSync('dist/' + name).toString('base64')])
)
const bundle = await rollup({
  input: 'worker.js',
  plugins: [
    {
      name: 'site-assets',
      resolveId: (id) => (id === './site-assets.js' ? 'site-assets' : null),
      load: (id) => (id === 'site-assets' ? 'export default ' + JSON.stringify(assets) : null),
    },
    nodeResolve({ browser: true }),
  ],
})
const { output } = await bundle.generate({ format: 'es' })
const code = await transform(output[0].code, {
  format: 'esm',
  minify: true,
  target: 'es2022',
})
writeFileSync('worker.mjs', code.code)
await bundle.close()
