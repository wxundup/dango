// node:sqlite (DatabaseSync / StatementSync) on top of sql.js.
// Each database is exported to the vfs file at its path after writes.
import initSqlJs from 'sql.js/dist/sql-wasm.js'
import { vfs } from './vfs.js'

let SQL = null
export async function initSqlite(wasmUrl) {
  SQL = await initSqlJs({ locateFile: () => wasmUrl })
}

const MEMORY = ':memory:'
const open = new Set()

function bindable(v) {
  if (typeof v === 'bigint') return Number(v)
  if (typeof v === 'boolean') return v ? 1 : 0
  if (v === undefined) return null
  if (v instanceof Uint8Array && !(v.constructor === Uint8Array)) return new Uint8Array(v)
  return v
}

function bindArgs(args) {
  if (args.length === 1 && args[0] && typeof args[0] === 'object' && !(args[0] instanceof Uint8Array)) {
    const out = {}
    for (const [k, v] of Object.entries(args[0])) {
      const key = /^[:$@?]/.test(k) ? k : `:${k}`
      out[key] = bindable(v)
      // node:sqlite accepts bare names for any prefix
      out[`$${k.replace(/^[:$@]/, '')}`] = bindable(v)
      out[`@${k.replace(/^[:$@]/, '')}`] = bindable(v)
    }
    return out
  }
  return args.map(bindable)
}

// sql.js statements hold WASM memory until freed, and node:sqlite callers
// (drizzle) never finalize, so each call prepares, runs and frees its own.
export class StatementSync {
  constructor(owner, sql) {
    this.owner = owner
    this.sourceSQL = sql
    this.returnArrays = false
  }
  setReturnArrays(v) {
    this.returnArrays = !!v
  }
  setReadBigInts() {}
  setAllowBareNamedParameters() {}
  setAllowUnknownNamedParameters() {}
  with(args, fn) {
    const s = this.owner.db.prepare(this.sourceSQL)
    try {
      const b = bindArgs(args)
      if (Array.isArray(b) ? b.length : Object.keys(b).length) s.bind(b)
      return fn(s)
    } finally {
      s.free()
    }
  }
  columns() {
    return this.with([], (s) => s.getColumnNames().map((name) => ({ name, column: name })))
  }
  all(...args) {
    const rows = this.with(args, (s) => {
      const out = []
      while (s.step()) out.push(this.returnArrays ? s.get() : s.getAsObject())
      return out
    })
    this.owner.afterStatement(this.sourceSQL)
    return rows
  }
  get(...args) {
    const row = this.with(args, (s) => (s.step() ? (this.returnArrays ? s.get() : s.getAsObject()) : undefined))
    this.owner.afterStatement(this.sourceSQL)
    return row
  }
  run(...args) {
    this.with(args, (s) => {
      while (s.step()) {
        /* drain RETURNING rows */
      }
    })
    const changes = this.owner.db.getRowsModified()
    const lastInsertRowid = this.owner.lastRowId()
    this.owner.afterStatement(this.sourceSQL, true)
    return { changes, lastInsertRowid }
  }
  *iterate(...args) {
    for (const row of this.all(...args)) yield row
  }
}

const WRITE_RE = /^\s*(insert|update|delete|replace|create|drop|alter|commit|end|release|vacuum|reindex|upsert|with)/i

export class DatabaseSync {
  constructor(path, options) {
    if (!SQL) throw new Error('sqlite shim not initialised')
    this.path = path && path !== MEMORY ? String(path) : null
    const bytes = this.path ? vfs.readBytes(this.path) : null
    this.db = bytes && bytes.length ? new SQL.Database(bytes) : new SQL.Database()
    this.pragmas = new Map()
    this.isOpen = true
    this.saveTimer = null
    this.dirty = false
    open.add(this)
    void options
  }
  get isTransaction() {
    return !this.autocommit()
  }
  autocommit() {
    // sql.js has no sqlite3_get_autocommit binding: probing with BEGIN is cheap and exact
    try {
      this.db.exec('BEGIN')
    } catch {
      return false
    }
    this.db.exec('ROLLBACK')
    return true
  }
  lastRowId() {
    try {
      const r = this.db.exec('SELECT last_insert_rowid()')
      return r[0]?.values[0][0] ?? 0
    } catch {
      return 0
    }
  }
  exec(sql) {
    // WAL settings mean nothing for an in-memory sql.js database
    sql = String(sql).replace(/PRAGMA\s+(journal_mode|wal_checkpoint)[^;]*;?/gi, '')
    for (const m of sql.matchAll(/PRAGMA\s+(\w+)\s*=\s*[^;]+;?/gi)) this.pragmas.set(m[1].toLowerCase(), m[0])
    const into = /^\s*VACUUM\s+INTO\s+'((?:[^']|'')*)'\s*;?\s*$/i.exec(sql)
    if (into) {
      vfs.writeBytes(into[1].replace(/''/g, "'"), this.exportBytes())
      return
    }
    if (!sql.trim()) return
    this.db.exec(sql)
    this.afterStatement(sql, true)
  }
  prepare(sql) {
    return new StatementSync(this, sql)
  }
  function() {}
  aggregate() {}
  enableLoadExtension() {}
  afterStatement(sql, maybeWrite = false) {
    if (!this.path) return
    if (maybeWrite || WRITE_RE.test(sql)) {
      this.dirty = true
      this.scheduleSave()
    }
  }
  // shortcut: a write in the last ~0.5s before the tab closes can be lost (IndexedDB is async); move to OPFS in a worker if that matters
  scheduleSave(delay = 250) {
    if (this.saveTimer) return
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      this.save()
    }, delay)
  }
  save() {
    if (!this.isOpen || !this.path || !this.dirty) return true
    if (!this.autocommit()) {
      this.scheduleSave(500)
      return false
    }
    vfs.writeBytes(this.path, this.exportBytes())
    this.dirty = false
    return true
  }
  exportBytes() {
    if (!this.autocommit()) throw new Error('cannot export a database inside a transaction')
    // export() closes and reopens the sql.js handle: statements must re-prepare and pragmas replay
    const bytes = this.db.export()
    for (const p of this.pragmas.values()) {
      try {
        this.db.exec(p)
      } catch {
        // ignore
      }
    }
    return bytes
  }
  close() {
    if (!this.isOpen) return
    this.save()
    this.db.close()
    this.isOpen = false
    open.delete(this)
  }
}

export function saveAllDatabases() {
  for (const d of open) d.save()
}

export const constants = {}
export default { DatabaseSync, StatementSync, constants }
