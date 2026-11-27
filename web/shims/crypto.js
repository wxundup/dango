// Synchronous subset of node:crypto used by the server.
import { Buffer } from './buffer.js'
import { sha256, sha224 } from '@noble/hashes/sha256'
import { sha1 } from '@noble/hashes/sha1'
import { md5 } from '@noble/hashes/legacy'
import { sha512, sha384 } from '@noble/hashes/sha512'
import { hmac } from '@noble/hashes/hmac'
import { scrypt } from '@noble/hashes/scrypt'
import { pbkdf2 } from '@noble/hashes/pbkdf2'
import { cbc, ctr, gcm, ecb } from '@noble/ciphers/aes'

const HASHES = { sha256, sha224, sha1, md5, sha512, sha384 }
const pickHash = (alg) => {
  const h = HASHES[String(alg).toLowerCase().replace('-', '')]
  if (!h) throw new Error(`Unsupported hash ${alg}`)
  return h
}
const bytes = (d, enc) => (typeof d === 'string' ? new Uint8Array(Buffer.from(d, enc || 'utf8')) : new Uint8Array(d))
const out = (u8, enc) => {
  const b = Buffer.from(u8)
  return enc ? b.toString(enc) : b
}

class Hash {
  constructor(make) {
    this.h = make()
  }
  update(d, enc) {
    this.h.update(bytes(d, enc))
    return this
  }
  digest(enc) {
    return out(this.h.digest(), enc)
  }
  copy() {
    const c = Object.create(Hash.prototype)
    c.h = this.h.clone()
    return c
  }
}

export function createHash(alg) {
  const h = pickHash(alg)
  return new Hash(() => h.create())
}
export function createHmac(alg, key) {
  const h = pickHash(alg)
  return new Hash(() => hmac.create(h, bytes(key)))
}

export function randomBytes(n, cb) {
  const b = Buffer.alloc(n)
  for (let i = 0; i < n; i += 65536) globalThis.crypto.getRandomValues(b.subarray(i, Math.min(n, i + 65536)))
  if (cb) queueMicrotask(() => cb(null, b))
  return b
}
export const randomUUID = () => globalThis.crypto.randomUUID()
export const randomInt = (a, b) => {
  const [min, max] = b === undefined ? [0, a] : [a, b]
  return min + Math.floor((globalThis.crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32) * (max - min))
}
export const getRandomValues = (a) => globalThis.crypto.getRandomValues(a)
export const webcrypto = globalThis.crypto
export const subtle = globalThis.crypto?.subtle

export function timingSafeEqual(a, b) {
  if (a.length !== b.length) throw new RangeError('Input buffers must have the same byte length')
  let r = 0
  for (let i = 0; i < a.length; i++) r |= a[i] ^ b[i]
  return r === 0
}

export function scryptSync(password, salt, keylen, opts = {}) {
  const N = opts.N ?? opts.cost ?? 16384
  const r = opts.r ?? opts.blockSize ?? 8
  const p = opts.p ?? opts.parallelization ?? 1
  return Buffer.from(scrypt(bytes(password), bytes(salt), { N, r, p, dkLen: keylen }))
}
export function scrypt_(password, salt, keylen, opts, cb) {
  if (typeof opts === 'function') [cb, opts] = [opts, {}]
  try {
    const k = scryptSync(password, salt, keylen, opts)
    queueMicrotask(() => cb(null, k))
  } catch (e) {
    queueMicrotask(() => cb(e))
  }
}
export { scrypt_ as scrypt }
export function pbkdf2Sync(password, salt, iterations, keylen, digest) {
  return Buffer.from(pbkdf2(pickHash(digest), bytes(password), bytes(salt), { c: iterations, dkLen: keylen }))
}

function cipherFor(alg, key, iv, decrypt, autoPad = true) {
  const a = String(alg).toLowerCase()
  const m = /^aes-(128|192|256)-(cbc|ctr|ecb|gcm)$/.exec(a)
  if (!m) throw new Error(`Unsupported cipher ${alg}`)
  const k = bytes(key)
  const i = iv ? bytes(iv) : undefined
  const mode = m[2]
  const make = () =>
    mode === 'cbc'
      ? cbc(k, i, { disablePadding: !autoPad })
      : mode === 'ecb'
        ? ecb(k, { disablePadding: !autoPad })
        : mode === 'ctr'
          ? ctr(k, i)
          : gcm(k, i)
  return { make, decrypt }
}

class Cipher {
  constructor(alg, key, iv, decrypt) {
    this.spec = { alg, key, iv, decrypt }
    this.chunks = []
    this.autoPad = true
    this.tag = null
  }
  setAutoPadding(v = true) {
    this.autoPad = v
    return this
  }
  setAuthTag(t) {
    this.tag = bytes(t)
    return this
  }
  getAuthTag() {
    return this.authTag
  }
  setAAD() {
    return this
  }
  update(d, inEnc, outEnc) {
    this.chunks.push(bytes(d, inEnc))
    return outEnc ? '' : Buffer.alloc(0)
  }
  final(outEnc) {
    const { alg, key, iv, decrypt } = this.spec
    const c = cipherFor(alg, key, iv, decrypt, this.autoPad).make()
    let data = Buffer.concat(this.chunks.map((x) => Buffer.from(x)))
    if (decrypt && this.tag) data = Buffer.concat([data, Buffer.from(this.tag)])
    let res = decrypt ? c.decrypt(new Uint8Array(data)) : c.encrypt(new Uint8Array(data))
    if (!decrypt && /gcm/i.test(alg)) {
      this.authTag = Buffer.from(res.slice(-16))
      res = res.slice(0, -16)
    }
    return out(res, outEnc)
  }
}
export const createCipheriv = (alg, key, iv) => new Cipher(alg, key, iv, false)
export const createDecipheriv = (alg, key, iv) => new Cipher(alg, key, iv, true)

export default {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  randomInt,
  getRandomValues,
  timingSafeEqual,
  scryptSync,
  scrypt: scrypt_,
  pbkdf2Sync,
  createCipheriv,
  createDecipheriv,
  webcrypto,
  subtle,
}
