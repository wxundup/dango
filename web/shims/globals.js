// Injected into every backend module (esbuild `inject`).
import { Buffer } from './buffer.js'
import proc from './process.js'
import { dangoFetch } from './net.js'
import { DangoResponse } from './cookie-jar.js'

// Node timers are objects with unref(); browser timers are numbers
for (const k of ['unref', 'ref', 'refresh'])
  if (!Number.prototype[k])
    Object.defineProperty(Number.prototype, k, { value: function () { return this }, configurable: true })
if (!Number.prototype.hasRef) Object.defineProperty(Number.prototype, 'hasRef', { value: () => false, configurable: true })
if (!globalThis.setImmediate) globalThis.setImmediate = (fn, ...a) => setTimeout(fn, 0, ...a)
if (!globalThis.clearImmediate) globalThis.clearImmediate = (id) => clearTimeout(id)

export { Buffer, proc as process, dangoFetch as fetch, DangoResponse as Response }
