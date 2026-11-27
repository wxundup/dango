import fs from './vfs.js'
export function parse(src) {
  const out = {}
  for (const line of String(src).split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([\w.-]+)\s*=\s*(.*)?\s*$/.exec(line)
    if (!m) continue
    let v = (m[2] || '').trim()
    if (/^(['"`]).*\1$/.test(v)) v = v.slice(1, -1).replace(/\\n/g, '\n')
    else v = v.replace(/\s+#.*$/, '')
    out[m[1]] = v
  }
  return out
}
export function config(opts = {}) {
  const p = opts.path || '/app/.env'
  if (!fs.existsSync(p)) return { parsed: {} }
  const parsed = parse(fs.readFileSync(p, 'utf8'))
  for (const [k, v] of Object.entries(parsed)) if (opts.override || process.env[k] === undefined) process.env[k] = v
  return { parsed }
}
export default { parse, config }
