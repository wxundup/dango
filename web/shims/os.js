export const homedir = () => '/home/web'
export const tmpdir = () => '/tmp'
export const platform = () => 'linux'
export const type = () => 'Linux'
export const release = () => 'browser'
export const arch = () => 'wasm'
export const hostname = () => 'browser'
export const cpus = () => [{ model: 'browser', speed: 0 }]
export const totalmem = () => 4 * 1024 ** 3
export const freemem = () => 2 * 1024 ** 3
export const networkInterfaces = () => ({})
export const userInfo = () => ({ username: 'web', homedir: '/home/web' })
export const EOL = '\n'
export default { homedir, tmpdir, platform, type, release, arch, hostname, cpus, totalmem, freemem, networkInterfaces, userInfo, EOL }
