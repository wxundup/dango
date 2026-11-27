// In-memory filesystem for the browser backend. Files persist to IndexedDB.
// Call `await vfs.load()` before any server module touches fs.
import { Buffer } from './buffer.js'
import pathMod from 'path-browserify'

const files = new Map() // absolute path -> Uint8Array
const dirs = new Set(['/'])
const dirty = new Set()
const removed = new Set()
let dbp = null
let flushTimer = null

const norm = (p) => {
  if (p instanceof URL) p = p.pathname
  p = String(p)
  if (p.startsWith('file://')) p = decodeURIComponent(new URL(p).pathname)
  return pathMod.resolve('/', p)
}

function idb() {
  if (!dbp)
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open('dango-vfs', 1)
      req.onupgradeneeded = () => req.result.createObjectStore('files')
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  return dbp
}

function scheduleFlush(delay = 250) {
  if (flushTimer) return
  flushTimer = setTimeout(() => {
    flushTimer = null
    flush().catch((err) => console.error('[dango] vfs flush failed', err))
  }, delay)
}

export async function flush() {
  if (!dirty.size && !removed.size) return
  const db = await idb()
  const tx = db.transaction('files', 'readwrite')
  const store = tx.objectStore('files')
  for (const p of removed) store.delete(p)
  for (const p of dirty) if (files.has(p)) store.put(files.get(p), p)
  dirty.clear()
  removed.clear()
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

export async function load() {
  const db = await idb()
  const tx = db.transaction('files', 'readonly')
  const store = tx.objectStore('files')
  await new Promise((resolve, reject) => {
    const req = store.openCursor()
    req.onsuccess = () => {
      const cur = req.result
      if (!cur) return resolve()
      files.set(cur.key, new Uint8Array(cur.value))
      addParents(cur.key)
      cur.continue()
    }
    req.onerror = () => reject(req.error)
  })
}

function addParents(p) {
  let d = pathMod.dirname(p)
  while (!dirs.has(d)) {
    dirs.add(d)
    d = pathMod.dirname(d)
  }
}

function enoent(p, op) {
  const e = new Error(`ENOENT: no such file or directory, ${op} '${p}'`)
  e.code = 'ENOENT'
  e.errno = -2
  e.path = p
  return e
}

function toBytes(data, enc) {
  if (typeof data === 'string') return new Uint8Array(Buffer.from(data, enc || 'utf8'))
  if (data instanceof Uint8Array) return new Uint8Array(data)
  if (data instanceof ArrayBuffer) return new Uint8Array(data.slice(0))
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength))
  return new Uint8Array(Buffer.from(String(data)))
}

function encOf(opts) {
  return typeof opts === 'string' ? opts : opts?.encoding
}

export function writeBytes(p, bytes, { persist = true } = {}) {
  p = norm(p)
  addParents(p)
  files.set(p, bytes)
  removed.delete(p)
  if (persist) {
    dirty.add(p)
    scheduleFlush()
  }
}

export function readBytes(p) {
  return files.get(norm(p))
}

const statOf = (p) => {
  p = norm(p)
  const isFile = files.has(p)
  const isDir = !isFile && dirs.has(p)
  if (!isFile && !isDir) throw enoent(p, 'stat')
  const now = new Date()
  return {
    size: isFile ? files.get(p).byteLength : 0,
    isFile: () => isFile,
    isDirectory: () => isDir,
    isSymbolicLink: () => false,
    mtime: now,
    mtimeMs: now.getTime(),
    ctime: now,
    birthtime: now,
    mode: isDir ? 0o40755 : 0o100644,
  }
}

const fsSync = {
  existsSync: (p) => {
    try {
      p = norm(p)
    } catch {
      return false
    }
    return files.has(p) || dirs.has(p)
  },
  readFileSync(p, opts) {
    const n = norm(p)
    const b = files.get(n)
    if (!b) throw enoent(n, 'open')
    const buf = Buffer.from(b)
    const enc = encOf(opts)
    return enc ? buf.toString(enc) : buf
  },
  writeFileSync(p, data, opts) {
    writeBytes(p, toBytes(data, encOf(opts)))
  },
  appendFileSync(p, data, opts) {
    const n = norm(p)
    const prev = files.get(n) || new Uint8Array()
    const add = toBytes(data, encOf(opts))
    const out = new Uint8Array(prev.length + add.length)
    out.set(prev)
    out.set(add, prev.length)
    writeBytes(n, out)
  },
  mkdirSync(p) {
    p = norm(p)
    dirs.add(p)
    addParents(p)
  },
  readdirSync(p, opts) {
    p = norm(p)
    if (!dirs.has(p)) throw enoent(p, 'scandir')
    const names = new Set()
    const prefix = p === '/' ? '/' : p + '/'
    for (const k of [...files.keys(), ...dirs]) {
      if (k !== p && k.startsWith(prefix)) names.add(k.slice(prefix.length).split('/')[0])
    }
    const list = [...names].sort()
    if (opts?.withFileTypes)
      return list.map((name) => {
        const full = prefix + name
        return { name, isFile: () => files.has(full), isDirectory: () => dirs.has(full) && !files.has(full) }
      })
    return list
  },
  statSync: (p, opts) => {
    try {
      return statOf(p)
    } catch (e) {
      if (opts?.throwIfNoEntry === false) return undefined
      throw e
    }
  },
  lstatSync: (p) => statOf(p),
  unlinkSync(p) {
    p = norm(p)
    if (!files.has(p)) throw enoent(p, 'unlink')
    files.delete(p)
    dirty.delete(p)
    removed.add(p)
    scheduleFlush()
  },
  rmSync(p, opts) {
    p = norm(p)
    if (!files.has(p) && !dirs.has(p)) {
      if (opts?.force) return
      throw enoent(p, 'rm')
    }
    const prefix = p + '/'
    for (const k of [...files.keys()])
      if (k === p || k.startsWith(prefix)) {
        files.delete(k)
        dirty.delete(k)
        removed.add(k)
      }
    for (const d of [...dirs]) if (d === p || d.startsWith(prefix)) dirs.delete(d)
    scheduleFlush()
  },
  rmdirSync(p, opts) {
    fsSync.rmSync(p, { ...opts, force: true })
  },
  renameSync(a, b) {
    a = norm(a)
    b = norm(b)
    const data = files.get(a)
    if (!data) throw enoent(a, 'rename')
    files.delete(a)
    dirty.delete(a)
    removed.add(a)
    writeBytes(b, data)
  },
  copyFileSync(a, b) {
    const data = files.get(norm(a))
    if (!data) throw enoent(norm(a), 'copyfile')
    writeBytes(b, new Uint8Array(data))
  },
  accessSync(p) {
    if (!fsSync.existsSync(p)) throw enoent(norm(p), 'access')
  },
  realpathSync: (p) => norm(p),
  chmodSync() {},
  utimesSync() {},
  openSync() {
    return 3
  },
  closeSync() {},
  fsyncSync() {},
  watch() {
    return { close() {}, on() {} }
  },
  watchFile() {},
  unwatchFile() {},
  createReadStream() {
    throw new Error('createReadStream is not supported in the browser build')
  },
  createWriteStream() {
    throw new Error('createWriteStream is not supported in the browser build')
  },
}
fsSync.realpathSync.native = fsSync.realpathSync

const wrap =
  (fn) =>
  async (...args) =>
    fn(...args)

const handles = new Map()
const promises = {
  readFile: wrap(fsSync.readFileSync),
  writeFile: wrap(fsSync.writeFileSync),
  appendFile: wrap(fsSync.appendFileSync),
  mkdir: wrap(fsSync.mkdirSync),
  readdir: wrap(fsSync.readdirSync),
  stat: wrap(fsSync.statSync),
  lstat: wrap(fsSync.lstatSync),
  unlink: wrap(fsSync.unlinkSync),
  rm: wrap(fsSync.rmSync),
  rmdir: wrap(fsSync.rmdirSync),
  rename: wrap(fsSync.renameSync),
  copyFile: wrap(fsSync.copyFileSync),
  access: wrap(fsSync.accessSync),
  realpath: wrap(fsSync.realpathSync),
  chmod: async () => {},
  utimes: async () => {},
  async open(p, flags = 'r') {
    const n = norm(p)
    if (String(flags).includes('x') && fsSync.existsSync(n)) {
      const e = new Error(`EEXIST: file already exists, open '${n}'`)
      e.code = 'EEXIST'
      throw e
    }
    if (String(flags).match(/[wa]/) && !files.has(n)) writeBytes(n, new Uint8Array())
    if (!files.has(n)) throw enoent(n, 'open')
    const h = {
      fd: handles.size + 10,
      close: async () => {},
      readFile: (o) => promises.readFile(n, o),
      writeFile: (d, o) => promises.writeFile(n, d, o),
      write: async (d) => {
        fsSync.appendFileSync(n, d)
        return { bytesWritten: d.length }
      },
      sync: async () => {},
      stat: () => promises.stat(n),
    }
    return h
  },
}

const cbify =
  (fn) =>
  (...args) => {
    const cb = typeof args[args.length - 1] === 'function' ? args.pop() : null
    let res, err
    try {
      res = fn(...args)
    } catch (e) {
      err = e
    }
    if (cb) queueMicrotask(() => cb(err || null, res))
  }

const fs = {
  ...fsSync,
  promises,
  constants: { F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1 },
  readFile: cbify(fsSync.readFileSync),
  writeFile: cbify(fsSync.writeFileSync),
  rename: cbify(fsSync.renameSync),
  unlink: cbify(fsSync.unlinkSync),
  mkdir: cbify(fsSync.mkdirSync),
  stat: cbify(fsSync.statSync),
  exists: (p, cb) => queueMicrotask(() => cb(fsSync.existsSync(p))),
  access: cbify(fsSync.accessSync),
  copyFile: cbify(fsSync.copyFileSync),
  rm: cbify(fsSync.rmSync),
  readdir: cbify(fsSync.readdirSync),
}

export const vfs = { load, flush, writeBytes, readBytes, files, dirs, scheduleFlush }
export { promises }
export const {
  existsSync,
  readFileSync,
  writeFileSync,
  appendFileSync,
  mkdirSync,
  readdirSync,
  statSync,
  lstatSync,
  unlinkSync,
  rmSync,
  rmdirSync,
  renameSync,
  copyFileSync,
  accessSync,
  realpathSync,
  createReadStream,
  createWriteStream,
  openSync,
  closeSync,
  watch,
} = fs
export const { readFile, writeFile, rename, unlink, mkdir, stat, exists, access, copyFile, rm, readdir, constants } = fs
export default fs
