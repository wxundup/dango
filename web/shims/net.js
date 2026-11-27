// Upstream HTTP for the browser backend.
// With the dango extension installed, requests run in the extension's background
// (no CORS, any header, browser cookies). Without it, plain fetch is used and only
// CORS-enabled APIs (AniList, Kitsu, Jikan, TMDB) work.
import { Buffer } from './buffer.js'

const nativeFetch = globalThis.fetch.bind(globalThis)
const pending = new Map()
let seq = 0
let extInfo = null

function extPresent() {
  return !!document.documentElement.dataset.dangoBridge
}

export function extensionStatus() {
  return extInfo || (extPresent() ? { version: document.documentElement.dataset.dangoBridge } : null)
}

window.addEventListener('message', (e) => {
  if (e.source !== window || !e.data || e.data.dango !== 'res') return
  const p = pending.get(e.data.id)
  if (p) p(e.data)
})

function post(msg, transfer) {
  window.postMessage(msg, location.origin, transfer || [])
}

function isLocal(url) {
  return url.origin === location.origin || url.protocol === 'blob:' || url.protocol === 'data:'
}

async function bodyBytes(body) {
  if (body == null) return null
  if (typeof body === 'string') return new TextEncoder().encode(body)
  if (body instanceof URLSearchParams) return new TextEncoder().encode(body.toString())
  if (body instanceof ArrayBuffer) return new Uint8Array(body)
  if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
  if (body instanceof Blob) return new Uint8Array(await body.arrayBuffer())
  if (body instanceof FormData || body instanceof ReadableStream)
    return new Uint8Array(await new Response(body).arrayBuffer())
  return new TextEncoder().encode(String(body))
}

function extFetch(url, { method, headers, body, signal, redirect }) {
  const id = ++seq
  return new Promise((resolve, reject) => {
    let controller
    let done = false
    const finish = () => {
      done = true
      pending.delete(id)
    }
    const onAbort = () => {
      post({ dango: 'cancel', id })
      const err = new DOMException('The operation was aborted.', 'AbortError')
      if (controller) {
        try {
          controller.error(err)
        } catch {
          // already closed
        }
      } else reject(err)
      finish()
    }
    if (signal) {
      if (signal.aborted) return onAbort()
      signal.addEventListener('abort', onAbort, { once: true })
    }
    pending.set(id, (m) => {
      if (m.type === 'head') {
        const stream = new ReadableStream({
          start(c) {
            controller = c
          },
          pull() {
            if (!done) post({ dango: 'pull', id })
          },
          cancel() {
            post({ dango: 'cancel', id })
            finish()
          },
        })
        const nullBody = [101, 204, 205, 304].includes(m.status) || method === 'HEAD'
        const res = new Response(nullBody ? null : stream, {
          status: m.status >= 200 && m.status <= 599 ? m.status : 502,
          statusText: m.statusText || '',
          headers: m.headers,
        })
        Object.defineProperty(res, 'url', { value: m.url || url })
        Object.defineProperty(res, 'redirected', { value: !!m.redirected })
        if (nullBody) {
          post({ dango: 'cancel', id })
          finish()
        }
        resolve(res)
      } else if (m.type === 'chunk') {
        controller?.enqueue(new Uint8Array(m.data))
      } else if (m.type === 'end') {
        try {
          controller?.close()
        } catch {
          // ignore
        }
        finish()
      } else if (m.type === 'error') {
        const err = new TypeError(`fetch failed: ${m.error}`)
        if (controller) {
          try {
            controller.error(err)
          } catch {
            // ignore
          }
        } else reject(err)
        finish()
      }
    })
    const buf = body ? body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) : null
    post({ dango: 'req', id, url, method, headers, body: buf, redirect }, buf ? [buf] : [])
  })
}

export async function dangoFetch(input, init = {}) {
  const req = input instanceof Request ? input : null
  const url = new URL(req ? req.url : String(input instanceof URL ? input.href : input), location.href)
  if (isLocal(url) || !extPresent()) {
    if (!isLocal(url) && init.headers) {
      // browsers refuse these on cross-origin fetch; drop them so the call can still go out
      const h = new Headers(init.headers)
      for (const k of ['user-agent', 'referer', 'origin', 'cookie', 'host']) h.delete(k)
      init = { ...init, headers: h }
    }
    return nativeFetch(input, init)
  }
  const headers = {}
  new Headers(req?.headers || undefined).forEach((v, k) => (headers[k] = v))
  new Headers(init.headers || undefined).forEach((v, k) => (headers[k] = v))
  const method = String(init.method || req?.method || 'GET').toUpperCase()
  let body = init.body !== undefined ? init.body : req && !['GET', 'HEAD'].includes(method) ? await req.arrayBuffer() : null
  if (body instanceof URLSearchParams && !headers['content-type'])
    headers['content-type'] = 'application/x-www-form-urlencoded;charset=UTF-8'
  if (typeof body === 'string' && !headers['content-type']) headers['content-type'] = 'text/plain;charset=UTF-8'
  if (body instanceof FormData) {
    const r = new Response(body)
    headers['content-type'] = r.headers.get('content-type')
    body = await r.arrayBuffer()
  }
  return extFetch(url.href, {
    method,
    headers,
    body: await bodyBytes(body),
    signal: init.signal || req?.signal,
    redirect: init.redirect || 'follow',
  })
}

// ---- got-scraping replacement ----

function lowerHeaders(h) {
  const out = {}
  h.forEach((v, k) => {
    out[k] = k === 'set-cookie' ? [v] : v
  })
  return out
}

class HTTPError extends Error {
  constructor(response) {
    super(`Response code ${response.statusCode}`)
    this.name = 'HTTPError'
    this.response = response
  }
}

async function gotRequest(opts) {
  let url = new URL(String(opts.url || opts.prefixUrl || ''))
  if (opts.searchParams) {
    const sp = new URLSearchParams(opts.searchParams)
    sp.forEach((v, k) => url.searchParams.set(k, v))
  }
  const headers = { ...(opts.headers || {}) }
  let body = opts.body
  if (opts.json !== undefined) {
    body = JSON.stringify(opts.json)
    headers['content-type'] ??= 'application/json'
  } else if (opts.form !== undefined) {
    body = new URLSearchParams(opts.form).toString()
    headers['content-type'] ??= 'application/x-www-form-urlencoded'
  }
  if (opts.cookieJar && typeof opts.cookieJar.getCookieString === 'function') {
    const c = await opts.cookieJar.getCookieString(url.href)
    if (c) headers.cookie = headers.cookie ? `${headers.cookie}; ${c}` : c
  }
  const timeoutMs = typeof opts.timeout === 'number' ? opts.timeout : opts.timeout?.request || opts.timeout?.response || 30000
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), timeoutMs)
  if (opts.signal) opts.signal.addEventListener('abort', () => ac.abort(), { once: true })
  const retries = typeof opts.retry === 'number' ? opts.retry : (opts.retry?.limit ?? 0)
  let res
  for (let attempt = 0; ; attempt++) {
    try {
      res = await dangoFetch(url.href, {
        method: String(opts.method || 'GET').toUpperCase(),
        headers,
        body,
        signal: ac.signal,
        redirect: opts.followRedirect === false ? 'manual' : 'follow',
      })
      break
    } catch (e) {
      if (attempt >= retries || ac.signal.aborted) {
        clearTimeout(timer)
        if (ac.signal.aborted && !opts.signal?.aborted) {
          const te = new Error(`Timeout awaiting 'request' for ${timeoutMs}ms`)
          te.name = 'TimeoutError'
          te.code = 'ETIMEDOUT'
          throw te
        }
        throw e
      }
    }
  }
  const raw = Buffer.from(await res.arrayBuffer())
  clearTimeout(timer)
  const type = opts.responseType || 'text'
  const text = () => raw.toString(opts.encoding || 'utf8')
  let parsed
  if (type === 'buffer') parsed = raw
  else if (type === 'json') {
    try {
      parsed = raw.length ? JSON.parse(text()) : ''
    } catch (e) {
      if (opts.throwHttpErrors !== false || res.ok) throw e
      parsed = text()
    }
  } else parsed = text()
  const response = {
    statusCode: res.status,
    statusMessage: res.statusText,
    ok: res.ok,
    headers: lowerHeaders(res.headers),
    body: parsed,
    rawBody: raw,
    url: res.url || url.href,
    redirectUrls: res.redirected ? [new URL(res.url)] : [],
    request: { options: opts },
    isFromCache: false,
  }
  if (opts.throwHttpErrors !== false && (res.status < 200 || res.status >= 400)) throw new HTTPError(response)
  return response
}

function makeGot(defaults = {}) {
  const got = (urlOrOpts, maybe) => {
    const opts =
      typeof urlOrOpts === 'string' || urlOrOpts instanceof URL
        ? { ...defaults, ...maybe, url: String(urlOrOpts) }
        : { ...defaults, ...urlOrOpts }
    opts.headers = { ...(defaults.headers || {}), ...(opts.headers || {}) }
    const p = gotRequest(opts)
    p.json = () => p.then((r) => (typeof r.body === 'string' ? JSON.parse(r.body) : r.body))
    p.text = () => p.then((r) => (typeof r.body === 'string' ? r.body : r.rawBody.toString()))
    p.buffer = () => p.then((r) => r.rawBody)
    return p
  }
  for (const m of ['get', 'post', 'put', 'patch', 'delete', 'head'])
    got[m] = (u, o) => got(u, { ...o, method: m.toUpperCase() })
  got.extend = (...more) => makeGot(Object.assign({}, defaults, ...more.map((x) => x.options || x)))
  got.stream = () => {
    throw new Error('got.stream is not available in the browser build')
  }
  got.defaults = { options: defaults }
  return got
}

export const gotScraping = makeGot()
export const got = gotScraping
export { HTTPError }
export const TimeoutError = Error
export const RequestError = Error
export default gotScraping
