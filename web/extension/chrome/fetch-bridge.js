// Background half of the hosted-page fetch bridge. Loaded by background.js.
;(() => {
  const ext = typeof browser !== 'undefined' ? browser : chrome
  const dnr = ext.declarativeNetRequest
  // Headers fetch() cannot set from script; the background sets them with a
  // per-request session rule instead.
  const RULE_HEADERS = new Set(['referer', 'origin', 'cookie', 'user-agent', 'sec-fetch-site', 'sec-fetch-mode', 'sec-fetch-dest'])
  const SKIP = new Set(['host', 'content-length', 'connection', 'accept-encoding', 'keep-alive', 'transfer-encoding'])
  let nextRule = 1000

  const toB64 = (u) => {
    let s = ''
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000))
    return btoa(s)
  }
  const fromB64 = (s) => {
    const bin = atob(s)
    const u = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i)
    return u
  }
  // urlFilter treats * ^ | as syntax; a wildcard in their place still pins the request
  const filterFor = (url) => '|' + url.replace(/[*^|]/g, '*') + '|'

  async function addRule(url, ruleHeaders) {
    if (!dnr || !dnr.updateSessionRules) return null
    const requestHeaders = Object.entries(ruleHeaders).map(([header, value]) => ({ header, operation: 'set', value }))
    if (!('origin' in ruleHeaders)) requestHeaders.push({ header: 'origin', operation: 'remove' })
    const id = nextRule++
    if (nextRule > 900000) nextRule = 1000
    await dnr.updateSessionRules({
      removeRuleIds: [id],
      addRules: [
        {
          id,
          priority: 2,
          action: { type: 'modifyHeaders', requestHeaders },
          condition: { urlFilter: filterFor(url), tabIds: [-1], resourceTypes: ['xmlhttprequest', 'other'] },
        },
      ],
    })
    return id
  }
  const dropRule = (id) => {
    if (id != null) dnr.updateSessionRules({ removeRuleIds: [id] }).catch(() => {})
  }

  ext.runtime.onConnect.addListener((port) => {
    if (port.name !== 'dango-fetch') return
    const ac = new AbortController()
    let reader = null
    let closed = false
    port.onDisconnect.addListener(() => {
      closed = true
      ac.abort()
      reader?.cancel().catch(() => {})
    })
    const send = (m) => {
      if (!closed) port.postMessage(m)
    }
    port.onMessage.addListener(async (m) => {
      if (m.type === 'pull') {
        if (!reader) return
        try {
          const { done, value } = await reader.read()
          if (done) send({ type: 'end' })
          else send({ type: 'chunk', b64: toB64(value) })
        } catch (err) {
          send({ type: 'error', error: String(err && err.message ? err.message : err) })
        }
        return
      }
      if (m.type !== 'start') return
      let ruleId = null
      try {
        const headers = {}
        const ruleHeaders = {}
        for (const [k, v] of Object.entries(m.headers || {})) {
          const key = k.toLowerCase()
          if (SKIP.has(key) || v == null || v === '') continue
          if (RULE_HEADERS.has(key)) ruleHeaders[key] = String(v)
          else headers[key] = String(v)
        }
        // the real browser UA matches its own TLS fingerprint and cf_clearance; keep it
        delete ruleHeaders['user-agent']
        ruleId = await addRule(m.url, ruleHeaders)
        const res = await fetch(m.url, {
          method: m.method || 'GET',
          headers,
          body: m.body ? fromB64(m.body) : undefined,
          redirect: m.redirect === 'manual' ? 'manual' : 'follow',
          // never attach the browser's own cookies: page code could otherwise read any site as the user
          credentials: 'omit',
          cache: 'no-store',
          signal: ac.signal,
        })
        dropRule(ruleId)
        ruleId = null
        const outHeaders = {}
        res.headers.forEach((v, k) => {
          // the body arrives decoded; stale length/encoding headers would corrupt it downstream
          if (k !== 'content-encoding' && k !== 'content-length' && k !== 'set-cookie') outHeaders[k] = v
        })
        reader = res.body ? res.body.getReader() : null
        send({
          type: 'head',
          status: res.type === 'opaqueredirect' ? 302 : res.status,
          statusText: res.statusText,
          headers: outHeaders,
          url: res.url,
          redirected: res.redirected,
        })
        if (!reader) send({ type: 'end' })
      } catch (err) {
        dropRule(ruleId)
        send({ type: 'error', error: String(err && err.message ? err.message : err) })
      }
    })
  })
})()
