// dango's server, started inside a browser tab. Mirrors server/src/server.ts
// without the parts that need a real OS (HTTP listener, signals, Discord IPC).
import { vfs } from './shims/vfs.js'
import { initSqlite, saveAllDatabases } from './shims/sqlite.js'
import { installProviderLoader } from './shims/provider-loader.js'

export async function startBackend(opts: { wasmUrl: string; version: string }) {
  await vfs.load()
  vfs.writeBytes(
    '/app/package.json',
    new TextEncoder().encode(JSON.stringify({ name: '@serifpersia/dango', version: opts.version })),
    { persist: false }
  )
  await initSqlite(opts.wasmUrl)
  installProviderLoader()
  // server modules read config and the vfs at import time, so load them only now
  const server = await import('./backend-app.js')
  const app = await server.boot()
  const flushAll = () => {
    saveAllDatabases()
    void vfs.flush()
  }
  addEventListener('pagehide', flushAll)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushAll()
  })
  setInterval(flushAll, 30000)
  return app
}
