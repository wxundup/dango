export const fileURLToPath = (u) => decodeURIComponent(new URL(String(u)).pathname)
export const pathToFileURL = (p) => new URL('file://' + encodeURI(p))
const _URL = globalThis.URL
const _USP = globalThis.URLSearchParams
export { _URL as URL, _USP as URLSearchParams }
export const parse = (u) => new _URL(u)
export const format = (u) => String(u)
export default { fileURLToPath, pathToFileURL, URL: _URL, URLSearchParams: _USP, parse, format }
