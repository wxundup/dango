// Page side of the static build. The service worker turns every /api/* request
// into a message; one tab per browser (the holder of a Web Lock) runs the
// backend and answers. Other tabs only render UI.
const BASE = import.meta.env.BASE_URL

type ApiMessage = {
  type: 'dango-api'
  url: string
  method: string
  headers: [string, string][]
  body: ArrayBuffer | null
}

type Backend = { fetch: (req: Request) => Promise<Response>; providersReady: () => Promise<unknown> }

let backend: Promise<Backend> | null = null
let isLeader = false

async function waitForController(): Promise<void> {
  if (navigator.serviceWorker.controller) return
  await new Promise<void>((resolve) => {
    navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true })
  })
}

function announce() {
  navigator.serviceWorker.controller?.postMessage({ type: 'dango-leader' })
}

async function serve(msg: ApiMessage, port: MessagePort) {
  if (!backend) {
    port.postMessage({ type: 'not-leader' })
    return
  }
  const ac = new AbortController()
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null
  port.onmessage = async (e) => {
    if (e.data?.type === 'cancel') {
      ac.abort()
      reader?.cancel().catch(() => {})
      port.close()
    } else if (e.data?.type === 'pull' && reader) {
      try {
        const { done, value } = await reader.read()
        if (done) {
          port.postMessage({ type: 'end' })
          port.close()
        } else {
          const buf = value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength)
          port.postMessage({ type: 'chunk', data: buf }, [buf])
        }
      } catch (err) {
        port.postMessage({ type: 'error', error: String(err) })
        port.close()
      }
    }
  }
  try {
    const app = await backend
    const u = new URL(msg.url)
    // the server expects to run on localhost; the browser build is "local" in the same sense
    const headers = new Headers(msg.headers.filter(([k]) => !['origin', 'referer'].includes(k.toLowerCase())))
    const req = new Request(`http://localhost:3000${u.pathname}${u.search}`, {
      method: msg.method,
      headers,
      body: msg.body && !['GET', 'HEAD'].includes(msg.method) ? msg.body : undefined,
      signal: ac.signal,
    })
    const res = await app.fetch(req)
    const outHeaders: [string, string][] = []
    res.headers.forEach((v, k) => {
      if (k !== 'content-encoding' && k !== 'content-length') outHeaders.push([k, v])
    })
    reader = res.body ? res.body.getReader() : null
    port.postMessage({ type: 'head', status: res.status, statusText: res.statusText, headers: outHeaders, hasBody: !!reader })
  } catch (err) {
    port.postMessage({
      type: 'head',
      status: 500,
      statusText: 'Backend error',
      headers: [['content-type', 'application/json']],
      hasBody: false,
      error: String(err),
    })
    port.close()
  }
}

function startLeader() {
  navigator.locks.request('dango-backend', () => {
    isLeader = true
    backend = import(/* @vite-ignore */ `${BASE}backend/backend.js`).then((m) =>
      m.startBackend({ wasmUrl: `${BASE}backend/sql-wasm.wasm`, version: __DANGO_VERSION__ })
    )
    backend.then(announce, (err) => console.error('[dango] backend failed to start', err))
    announce()
    // hold the lock for the life of the tab
    return new Promise<void>(() => {})
  })
}

const NOTICE_KEY = 'dango:web-ext-notice-dismissed'

function showExtensionNotice() {
  try {
    if (localStorage.getItem(NOTICE_KEY)) return
  } catch {
    // storage blocked: show the notice every time
  }
  const zip = `${BASE}extension/dango-extension.zip`
  const box = document.createElement('div')
  box.setAttribute('role', 'region')
  box.setAttribute('aria-label', 'Extension required for playback')
  box.style.cssText =
    'position:fixed;left:16px;right:16px;bottom:16px;z-index:2147483647;max-width:560px;margin:0 auto;' +
    'background:#171923;color:#e8e8f0;border:1px solid #2c2f40;border-radius:12px;padding:16px 18px;' +
    'font:14px/1.5 Outfit,system-ui,sans-serif;box-shadow:0 12px 40px rgba(0,0,0,.5)'
  box.innerHTML = `
    <strong style="display:block;font-size:15px;margin-bottom:6px">Install the dango extension to play anime</strong>
    <p style="margin:0 0 8px">Browsers block this page from reaching the streaming sites directly. Without the extension, browsing and your library work, but videos, manga pages and ASMR won't load.</p>
    <p style="margin:0 0 4px"><b>Chrome, Edge, Brave:</b> unzip, open <code>chrome://extensions</code>, turn on Developer mode, click Load unpacked, pick the <code>dango-extension/chrome</code> folder.</p>
    <p style="margin:0 0 12px"><b>Firefox:</b> open <code>about:debugging</code>, This Firefox, Load Temporary Add-on, pick <code>dango-extension/firefox/manifest.json</code>. Firefox removes it on restart.</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <a href="${zip}" download style="background:#897cff;color:#fff;text-decoration:none;padding:8px 14px;border-radius:8px;font-weight:600">Download extension</a>
      <button type="button" style="background:transparent;color:#e8e8f0;border:1px solid #3a3d52;padding:8px 14px;border-radius:8px;font:inherit;cursor:pointer">Not now</button>
    </div>`
  box.querySelector('button')!.addEventListener('click', () => {
    try {
      localStorage.setItem(NOTICE_KEY, '1')
    } catch {
      // ignore
    }
    box.remove()
  })
  document.body.appendChild(box)
}

// GitHub Pages serves the site-wide 404.html for unknown paths; it sends
// /anime/<route> here as ?route=<route> before the service worker exists.
function restoreRoute() {
  const params = new URLSearchParams(location.search)
  const route = params.get('route')
  if (route === null) return
  params.delete('route')
  const rest = params.toString()
  history.replaceState(null, '', `${BASE}${route.replace(/^\/+/, '')}${rest ? `?${rest}` : ''}${location.hash}`)
}

export async function bootWeb(): Promise<void> {
  if (!('serviceWorker' in navigator) || !('locks' in navigator)) {
    throw new Error('This browser lacks service workers or Web Locks, which dango needs.')
  }
  restoreRoute()
  if (!extensionVersion()) showExtensionNotice()
  navigator.serviceWorker.addEventListener('message', (e) => {
    const msg = e.data
    if (!msg || typeof msg.type !== 'string') return
    if (msg.type === 'dango-api' && e.ports[0]) void serve(msg, e.ports[0])
    else if (msg.type === 'dango-who-leads' && e.ports[0]) e.ports[0].postMessage({ leader: isLeader && !!backend })
  })
  navigator.serviceWorker.startMessages()
  await navigator.serviceWorker.register(`${BASE}sw.js`, { scope: BASE })
  await waitForController()
  navigator.serviceWorker.addEventListener('controllerchange', announce)
  startLeader()
}

export function extensionVersion(): string | null {
  return document.documentElement.dataset.dangoBridge || null
}
