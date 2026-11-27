// Browsers have no async context propagation. This keeps the store set while a
// sync callback runs, or until the returned promise settles. Concurrent async
// runs can see each other's store; the browser build has one user and one
// profile at a time, so that is acceptable.
export class AsyncLocalStorage {
  constructor() {
    this.store = undefined
  }
  getStore() {
    return this.store
  }
  enterWith(s) {
    this.store = s
  }
  exit(fn, ...args) {
    return this.run(undefined, fn, ...args)
  }
  disable() {
    this.store = undefined
  }
  run(store, fn, ...args) {
    const prev = this.store
    this.store = store
    let res
    try {
      res = fn(...args)
    } catch (e) {
      this.store = prev
      throw e
    }
    if (res && typeof res.then === 'function') {
      return res.finally(() => {
        if (this.store === store) this.store = prev
      })
    }
    this.store = prev
    return res
  }
}
export class AsyncResource {
  static bind(fn) {
    return fn
  }
  runInAsyncScope(fn, thisArg, ...args) {
    return fn.apply(thisArg, args)
  }
}
export default { AsyncLocalStorage, AsyncResource }
