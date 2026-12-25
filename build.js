import { transform } from 'esbuild'
import { rollup } from 'rollup'
import { nodeResolve } from '@rollup/plugin-node-resolve'
import commonjs from '@rollup/plugin-commonjs'
import { readFileSync as read, writeFileSync as write, cpSync, readdirSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { Resvg } from '@resvg/resvg-js'
cpSync('public', 'dist', { recursive: true })
write(
  'dist/style.css',
  read('public/style.css', 'utf8') +
    '\n' +
    read('public/mobile.css', 'utf8') +
    '\n' +
    read('public/secure.css', 'utf8')
)
for (const i of [192, 512])
  write(
    'dist/icon-' + i + '.png',
    new Resvg(read('public/mark.svg'), { fitTo: { mode: 'width', value: i } }).render().asPng()
  )
const fonts = {
  latin: '@fontsource-variable/manrope/files/manrope-latin-wght-normal',
  ext: '@fontsource-variable/manrope/files/manrope-latin-ext-wght-normal',
  mono: '@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal',
}
for (const [name, path] of Object.entries(fonts))
  cpSync('node_modules/' + path + '.woff2', 'dist/' + name + '.woff2')
for (const [input, file, format] of [
  ['app/main.jsx', 'dist/app.js', 'iife'],
  ['server.js', 'start.mjs', 'es'],
]) {
  const bundle = await rollup({
    input,
    plugins: [
      nodeResolve({ browser: format === 'iife' }),
      commonjs(),
      {
        name: 'jsx',
        transform(code, id) {
          if (id.endsWith('.jsx'))
            return transform(code, {
              loader: 'jsx',
              jsxFactory: 'h',
              jsxFragment: 'Fragment',
              target: 'es2022',
            }).then((r) => r.code)
        },
      },
    ],
  })
  const { output } = await bundle.generate({ format })
  write(
    file,
    format === 'es'
      ? output[0].code
      : (await transform(output[0].code, { minify: true, target: 'es2022' })).code
  )
  await bundle.close()
}
const keepass = read('node_modules/kdbxweb/dist/kdbxweb.min.js', 'utf8')
write('dist/app.js', keepass + '\n;' + read('dist/app.js', 'utf8'))
const assets = readdirSync('dist', { withFileTypes: true })
  .filter((e) => e.isFile() && e.name !== 'sw.js')
  .map((e) => e.name)
const hash = createHash('sha256')
for (const a of assets) hash.update(read('dist/' + a))
const sw = read('sw.js', 'utf8')
write(
  'dist/sw.js',
  'const VERSION="' +
    hash.update(sw).digest('hex').slice(0, 16) +
    '", ASSETS=' +
    JSON.stringify(['/', ...assets.map((a) => '/' + a)]) +
    ';\n' +
    sw
)
// A standalone local preview has an in-process verifier and no network dependencies.
let css = read('dist/style.css', 'utf8')
for (const f of Object.keys(fonts))
  css = css.replaceAll(
    f + '.woff2',
    'data:font/woff2;base64,' + read('dist/' + f + '.woff2').toString('base64')
  )
const source = read('dist/app.js', 'utf8').replaceAll('</script', '<\\/script')
let html = read('public/index.html', 'utf8')
  .replace(/<link[^>]+>/g, '')
  .replace('</head>', '<style>' + css + '</style></head>')
  .replace('<script defer src="app.js"></script>', () => '<script>' + source + '</script>')
for (const img of ['mark', 'chip'])
  html = html.replaceAll(
    img + '.svg',
    'data:image/svg+xml;base64,' + read('dist/' + img + '.svg').toString('base64')
  )
const packages = [
  'qrcode',
  'kdbxweb',
  'hash-wasm',
  '@block65/webcrypto-web-push',
  'uint8array-extras',
  'fflate',
  'preact',
  'otpauth',
  'jsqr',
  'lucide',
  '@noble/post-quantum',
  '@noble/hashes',
  '@noble/curves',
  'otpauth/node_modules/@noble/hashes',
  '@fontsource-variable/manrope',
  '@fontsource/ibm-plex-mono',
  '@capacitor/core',
  '@capacitor/android',
  '@capacitor/ios',
]
const licenses = packages
  .map((name) => {
    const dir = 'node_modules/' + name + '/'
    const info = JSON.parse(read(dir + 'package.json'))
    const license = readdirSync(dir).find((n) => /^license(\.\w+)?$/i.test(n))
    return (
      info.name + ' ' + info.version + '\n' + (license ? read(dir + license, 'utf8') : info.license)
    )
  })
  .join('\n\n')
write('THIRD-PARTY.txt', licenses)
const entry = html.match(/<script>([\s\S]*)<\/script>/)[1].replace(/\r\n/g, '\n')
const digest = createHash('sha256').update(entry).digest('base64')
const policy =
  "default-src 'none'; img-src data: blob:; font-src data:; style-src 'unsafe-inline'; script-src 'wasm-unsafe-eval' 'sha256-" +
  digest +
  "'; base-uri 'none'; form-action 'none'"
html = html.replace(
  '<head>',
  '<head><meta http-equiv="Content-Security-Policy" content="' + policy + '">'
)
write('QAUTH.html', html + '\n<!--\n' + licenses.replaceAll('--', '—') + '\n-->')
