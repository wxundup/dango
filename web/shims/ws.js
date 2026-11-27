export class WebSocket {
  constructor() {
    throw new Error('ws is not available in the browser build')
  }
}
export class WebSocketServer {
  constructor() {}
  on() {}
  close() {}
}
export default WebSocket
