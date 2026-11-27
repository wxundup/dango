export const serve = () => ({ close: (cb) => cb && cb() })
export const serveStatic = () => async (_c, next) => next()
export const getConnInfo = () => ({ remote: { address: '127.0.0.1', addressType: 'IPv4' } })
export default { serve, serveStatic, getConnInfo }
