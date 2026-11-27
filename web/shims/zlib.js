import { Buffer } from './buffer.js'
import { gunzipSync as gz, inflateSync as inf, unzlibSync, gzipSync as gzc, deflateSync as dfl } from 'fflate'

const u8 = (b) => new Uint8Array(b.buffer ? b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) : b)
export const gunzipSync = (b) => Buffer.from(gz(u8(b)))
// node's inflateSync expects a zlib header; fall back to raw deflate
export const inflateSync = (b) => {
  try {
    return Buffer.from(unzlibSync(u8(b)))
  } catch {
    return Buffer.from(inf(u8(b)))
  }
}
export const inflateRawSync = (b) => Buffer.from(inf(u8(b)))
export const gzipSync = (b) => Buffer.from(gzc(u8(typeof b === 'string' ? Buffer.from(b) : b)))
export const deflateSync = (b) => Buffer.from(dfl(u8(typeof b === 'string' ? Buffer.from(b) : b)))
export const brotliDecompressSync = () => {
  throw new Error('brotli is not available in the browser build')
}
export const unzipSync = (b) => (b[0] === 0x1f ? gunzipSync(b) : inflateSync(b))
export const constants = {}
export default { gunzipSync, inflateSync, inflateRawSync, gzipSync, deflateSync, brotliDecompressSync, unzipSync, constants }
