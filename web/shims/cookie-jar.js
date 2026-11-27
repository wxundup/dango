// Browsers drop Set-Cookie from script-built Responses and refuse a Cookie header on
// script-built Requests, so the backend's own cookies (profile session, LAN session)
// live here instead. One user per browser: a single jar, persisted in localStorage.
const KEY = 'dango:backend-cookies'
const NativeResponse = globalThis.Response
let jar = {}
try {
  jar = JSON.parse(localStorage.getItem(KEY) || '{}') || {}
} catch {
  jar = {}
}

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(jar))
  } catch {
    // storage blocked: cookies last for this tab only
  }
}

export function storeSetCookie(line) {
  const [pair, ...attrs] = String(line).split(';')
  const eq = pair.indexOf('=')
  if (eq < 1) return
  const name = pair.slice(0, eq).trim()
  const value = pair.slice(eq + 1).trim()
  let expires = null
  for (const a of attrs) {
    const [k, v = ''] = a.split('=')
    const key = k.trim().toLowerCase()
    if (key === 'max-age') expires = Date.now() + Number(v.trim()) * 1000
    else if (key === 'expires' && expires === null) expires = Date.parse(v.trim())
  }
  if (!value || (expires !== null && !(expires > Date.now()))) delete jar[name]
  else jar[name] = { value, expires }
  save()
}

export function cookieHeader() {
  const now = Date.now()
  return Object.entries(jar)
    .filter(([, c]) => c.expires === null || c.expires > now)
    .map(([n, c]) => `${n}=${c.value}`)
    .join('; ')
}

function capture(headers) {
  if (!headers) return
  if (headers instanceof Headers) headers.getSetCookie().forEach(storeSetCookie)
  else if (Array.isArray(headers)) headers.forEach(([k, v]) => k.toLowerCase() === 'set-cookie' && storeSetCookie(v))
  else for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() === 'set-cookie') [].concat(v).forEach(storeSetCookie)
}

export class DangoResponse extends NativeResponse {
  constructor(body, init) {
    capture(init?.headers)
    super(body, init)
  }
  static [Symbol.hasInstance](x) {
    return x instanceof NativeResponse
  }
}
