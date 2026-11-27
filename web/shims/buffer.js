// feross/buffer lacks Node's 'base64url' encoding; providers and the server use it.
import * as mod from '../node_modules/buffer/index.js'

const { Buffer } = mod
const toB64 = (s) => {
  s = String(s).replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, '')
  return s + '='.repeat((4 - (s.length % 4)) % 4)
}
const isUrl = (e) => typeof e === 'string' && e.toLowerCase() === 'base64url'

if (!Buffer.__dangoPatched) {
  const from = Buffer.from
  Buffer.from = function (value, enc, len) {
    if (typeof value === 'string' && isUrl(enc)) return from.call(Buffer, toB64(value), 'base64')
    return from.call(Buffer, value, enc, len)
  }
  const byteLength = Buffer.byteLength
  Buffer.byteLength = function (s, enc) {
    if (typeof s === 'string' && isUrl(enc)) return byteLength.call(Buffer, toB64(s), 'base64')
    return byteLength.call(Buffer, s, enc)
  }
  const isEncoding = Buffer.isEncoding
  Buffer.isEncoding = (e) => isUrl(e) || isEncoding(e)
  const toString = Buffer.prototype.toString
  Buffer.prototype.toString = function (enc, start, end) {
    if (isUrl(enc)) return toString.call(this, 'base64', start, end).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    return toString.call(this, enc, start, end)
  }
  Buffer.__dangoPatched = true
}

export const { Blob, File, SlowBuffer, INSPECT_MAX_BYTES, kMaxLength, constants, atob, btoa } = mod
export { Buffer }
export default { ...mod, Buffer }
