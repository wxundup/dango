// Loads provider .mjs modules (downloaded into the vfs) as blob-URL modules.
// Providers expect Node globals (fetch with any header, Buffer, process) and,
// in one case, node:vm; these come from globalThis.__dangoNode.
import { Buffer } from './buffer.js'
import proc from './process.js'
import { vfs } from './vfs.js'
import { dangoFetch } from './net.js'

// node:vm stand-in: each context is a hidden same-origin iframe, so top-level
// declarations in the evaluated script become globals of that context.
const frames = new WeakMap()
const vm = {
  createContext(obj = {}) {
    const iframe = document.createElement('iframe')
    iframe.style.display = 'none'
    iframe.setAttribute('aria-hidden', 'true')
    document.documentElement.appendChild(iframe)
    const win = iframe.contentWindow
    frames.set(obj, { win, base: new Set(Object.getOwnPropertyNames(win)) })
    return obj
  },
  runInContext(code, obj) {
    const f = frames.get(obj)
    if (!f) throw new Error('vm.runInContext: not a context')
    const { win, base } = f
    for (const k of Object.keys(obj)) {
      const v = obj[k]
      if (v === obj) continue
      try {
        win[k] = v
      } catch {
        // read-only window property
      }
    }
    const result = win.eval(String(code))
    for (const k of Object.getOwnPropertyNames(win)) {
      if (base.has(k) || k in obj) continue
      obj[k] = win[k]
    }
    return result
  },
  runInNewContext(code, obj = {}) {
    return vm.runInContext(code, vm.createContext(obj))
  },
  isContext: (o) => frames.has(o),
}

globalThis.__dangoNode = { fetch: dangoFetch, Buffer, process: proc, vm }

const PRELUDE =
  'const { fetch, Buffer, process } = globalThis.__dangoNode;\n'

export function installProviderLoader() {
  globalThis.__dangoImportProvider = async (filePath) => {
    const bytes = vfs.readBytes(filePath)
    if (!bytes) throw new Error(`provider module missing: ${filePath}`)
    let src = new TextDecoder().decode(bytes)
    src = src.replace(
      /^\s*import\s+(\w+)\s+from\s+['"](?:node:)?vm['"];?/m,
      (_m, name) => `const ${name} = globalThis.__dangoNode.vm;`
    )
    // Providers that offload work to a worker check workerData.dangoProvider to run
    // inline when "inside" the worker. Claim to be that worker so the work runs here.
    const file = filePath.split('/').pop() || ''
    const id = (/^(.+)-\d+\.\d+\.\d+-[^-]+\.mjs$/.exec(file) || [, file.split('-')[0]])[1]
    src = src.replace(
      /^\s*import\s+\{([^}]*)\}\s+from\s+['"](?:node:)?worker_threads['"];?/m,
      (_m, names) =>
        `const {${names}} = { Worker: class { constructor() { throw new Error('worker_threads is not available in the browser build') } }, workerData: { dangoProvider: ${JSON.stringify(id)} }, parentPort: { postMessage() {}, on() {}, once() {} }, isMainThread: false };`
    )
    const url = URL.createObjectURL(new Blob([PRELUDE, src], { type: 'text/javascript' }))
    try {
      return await import(/* @vite-ignore */ url)
    } finally {
      URL.revokeObjectURL(url)
    }
  }
}
