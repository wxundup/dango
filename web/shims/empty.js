// Node-only modules the browser build never uses for real.
const unsupported = (name) => () => {
  throw new Error(`${name} is not available in the browser build`)
}
export const execFileSync = unsupported('child_process')
export const execFile = unsupported('child_process')
export const execSync = unsupported('child_process')
export const exec = unsupported('child_process')
export const spawn = unsupported('child_process')
export const spawnSync = unsupported('child_process')
export const fork = unsupported('child_process')
export class Readable {
  static from() {
    throw new Error('stream is not available in the browser build')
  }
}
export class Writable {}
export class PassThrough {}
export class Transform {}
export const pipeline = unsupported('stream')
export const finished = unsupported('stream')
export default {}
