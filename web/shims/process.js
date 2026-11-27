const listeners = new Map()
const start = performance.now()
const proc = {
  env: { NODE_ENV: 'production', HOME: '/home/web' },
  argv: ['node', '/app/server/dist/server.js'],
  platform: 'linux',
  arch: 'wasm',
  pid: 1,
  version: 'v22.12.0',
  // no versions.node: libraries such as sql.js would take their Node code paths
  versions: {},
  release: { name: 'node' },
  execArgv: [],
  exitCode: undefined,
  cwd: () => '/app',
  chdir() {},
  uptime: () => (performance.now() - start) / 1000,
  memoryUsage: () => ({ rss: 0, heapUsed: 0, heapTotal: 0, external: 0 }),
  nextTick: (fn, ...args) => queueMicrotask(() => fn(...args)),
  hrtime: Object.assign(
    (prev) => {
      const t = performance.now()
      const s = Math.floor(t / 1000)
      const ns = Math.floor((t % 1000) * 1e6)
      if (!prev) return [s, ns]
      return [s - prev[0], ns - prev[1]]
    },
    { bigint: () => BigInt(Math.floor(performance.now() * 1e6)) }
  ),
  on(ev, fn) {
    if (!listeners.has(ev)) listeners.set(ev, [])
    listeners.get(ev).push(fn)
    return proc
  },
  once(ev, fn) {
    return proc.on(ev, fn)
  },
  off() {
    return proc
  },
  removeListener() {
    return proc
  },
  removeAllListeners() {
    return proc
  },
  emit() {
    return false
  },
  listeners: () => [],
  setMaxListeners() {
    return proc
  },
  emitWarning() {},
  exit(code) {
    console.warn('[dango] backend called process.exit', code)
  },
  kill() {},
  send: undefined,
  connected: false,
  stdout: { write: (s) => console.log(String(s).trimEnd()), isTTY: false, on() {} },
  stderr: { write: (s) => console.warn(String(s).trimEnd()), isTTY: false, on() {} },
  stdin: { on() {}, setRawMode() {}, isTTY: false, resume() {}, pause() {} },
}
export default proc
