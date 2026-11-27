// Runs on the hosted dango page. Relays the page's upstream requests to the
// background, which fetches without CORS limits and with the requested headers.
;(() => {
  const ext = typeof browser !== 'undefined' ? browser : chrome
  const version = ext.runtime.getManifest().version
  document.documentElement.dataset.dangoBridge = version
  const ports = new Map()
  const b64ToBuf = (s) => {
    const bin = atob(s)
    const u = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i)
    return u.buffer
  }
  const bufToB64 = (buf) => {
    const u = new Uint8Array(buf)
    let s = ''
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000))
    return btoa(s)
  }
  const reply = (msg, transfer) => window.postMessage({ dango: 'res', ...msg }, location.origin, transfer || [])

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || typeof e.data.dango !== 'string') return
    const m = e.data
    if (m.dango === 'req') {
      let port
      try {
        port = ext.runtime.connect({ name: 'dango-fetch' })
      } catch (err) {
        reply({ id: m.id, type: 'error', error: String(err && err.message ? err.message : err) })
        return
      }
      ports.set(m.id, port)
      port.onMessage.addListener((r) => {
        if (r.type === 'chunk') {
          const buf = typeof r.b64 === 'string' ? b64ToBuf(r.b64) : r.data
          reply({ id: m.id, type: 'chunk', data: buf }, [buf])
        } else {
          reply({ id: m.id, ...r })
          if (r.type === 'end' || r.type === 'error') {
            ports.delete(m.id)
            port.disconnect()
          }
        }
      })
      port.onDisconnect.addListener(() => {
        if (ports.has(m.id)) {
          ports.delete(m.id)
          reply({ id: m.id, type: 'error', error: 'extension disconnected' })
        }
      })
      port.postMessage({
        type: 'start',
        url: m.url,
        method: m.method,
        headers: m.headers,
        body: m.body ? bufToB64(m.body) : null,
        redirect: m.redirect,
      })
    } else if (m.dango === 'pull') {
      ports.get(m.id)?.postMessage({ type: 'pull' })
    } else if (m.dango === 'cancel') {
      const p = ports.get(m.id)
      ports.delete(m.id)
      p?.disconnect()
    }
  })
})()
