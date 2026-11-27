// Discord RPC needs a local IPC socket; the browser build cannot reach it.
export class Client {
  constructor() {
    this.user = null
  }
  on() {
    return this
  }
  once() {
    return this
  }
  async login() {
    throw new Error('Discord RPC is not available in the browser build')
  }
  async destroy() {}
}
export default { Client }
export const StatusDisplayType = { NAME: 0, STATE: 1, DETAILS: 2 }
export const ActivityType = { Playing: 0, Listening: 2, Watching: 3 }
