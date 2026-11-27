// Builds the static, serverless dango into ./dist (deploy that folder to the site's /anime/).
import { build } from '../server/node_modules/esbuild/lib/main.js'
import { execFileSync } from 'node:child_process'
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const root = join(here, '..')
const out = join(here, 'dist')
const base = process.env.DANGO_BASE || '/anime/'
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
const shim = (f) => join(here, 'shims', f)

rmSync(out, { recursive: true, force: true })

const alias = {
  fs: shim('vfs.js'),
  'node:fs': shim('vfs.js'),
  'fs/promises': shim('fs-promises.js'),
  'node:fs/promises': shim('fs-promises.js'),
  path: 'path-browserify',
  'node:path': 'path-browserify',
  crypto: shim('crypto.js'),
  'node:crypto': shim('crypto.js'),
  zlib: shim('zlib.js'),
  'node:zlib': shim('zlib.js'),
  url: shim('url.js'),
  'node:url': shim('url.js'),
  async_hooks: shim('async_hooks.js'),
  'node:async_hooks': shim('async_hooks.js'),
  os: shim('os.js'),
  'node:os': shim('os.js'),
  'node:sqlite': shim('sqlite.js'),
  'got-scraping': shim('net.js'),
  pino: shim('pino.js'),
  dotenv: shim('dotenv.js'),
  child_process: shim('empty.js'),
  'node:child_process': shim('empty.js'),
  stream: shim('empty.js'),
  'node:stream': shim('empty.js'),
  'stream/promises': shim('empty.js'),
  'node:stream/promises': shim('empty.js'),
  ws: shim('ws.js'),
  '@xhayper/discord-rpc': shim('discord-rpc.js'),
  '@hono/node-server': shim('node-server.js'),
  '@hono/node-server/conninfo': shim('node-server.js'),
  '@hono/node-server/serve-static': shim('node-server.js'),
  events: join(here, 'node_modules/events/events.js'),
  'node:events': join(here, 'node_modules/events/events.js'),
  buffer: shim('buffer.js'),
  'node:buffer': shim('buffer.js'),
}

await build({
  entryPoints: [join(here, 'backend.ts')],
  outdir: join(out, 'backend'),
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  sourcemap: process.env.DANGO_SOURCEMAP === '1',
  alias,
  inject: [shim('globals.js')],
  nodePaths: [join(root, 'server/node_modules'), join(here, 'node_modules')],
  define: {
    'import.meta.dirname': '"/app/server/dist"',
    'import.meta.filename': '"/app/server/dist/server.js"',
    global: 'globalThis',
    __dirname: '"/app/server/dist"',
    __filename: '"/app/server/dist/server.js"',
    'process.env.NODE_ENV': '"production"',
  },
  logLevel: 'warning',
})
cpSync(join(here, 'node_modules/sql.js/dist/sql-wasm.wasm'), join(out, 'backend/sql-wasm.wasm'))

execFileSync('pnpm', ['exec', 'vite', 'build', '--outDir', join(out), '--emptyOutDir', 'false'], {
  cwd: join(root, 'client'),
  stdio: 'inherit',
  env: { ...process.env, DANGO_WEB: '1', DANGO_BASE: base, npm_package_version: version },
})

cpSync(join(here, 'sw.js'), join(out, 'sw.js'))

mkdirSync(join(out, 'extension'), { recursive: true })
const stage = join(here, '.ext-stage')
rmSync(stage, { recursive: true, force: true })
mkdirSync(join(stage, 'dango-extension'), { recursive: true })
// web/extension holds only the files that differ from upstream dango-extension
for (const b of ['chrome', 'firefox']) {
  cpSync(join(root, 'dango-extension', b), join(stage, 'dango-extension', b), { recursive: true })
  cpSync(join(here, 'extension', b), join(stage, 'dango-extension', b), { recursive: true })
}
execFileSync('zip', ['-qr', join(out, 'extension/dango-extension.zip'), 'dango-extension'], { cwd: stage })
rmSync(stage, { recursive: true, force: true })

writeFileSync(join(out, 'version.txt'), `${version}\n`)
console.log(`built ${out} for base ${base}`)
