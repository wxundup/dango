const LEVELS = { trace: 10, debug: 20, info: 30, warn: 40, error: 50, fatal: 60 }
function make(bindings = {}, level = 'info') {
  const log = {}
  for (const [name, n] of Object.entries(LEVELS)) {
    log[name] = (obj, msg, ...rest) => {
      if (n < LEVELS[log.level]) return
      const fn = n >= 50 ? console.error : n >= 40 ? console.warn : n >= 30 ? console.info : console.debug
      if (typeof obj === 'string') fn('[dango]', obj, msg ?? '', ...rest)
      else fn('[dango]', msg ?? '', { ...bindings, ...obj })
    }
  }
  log.level = level
  log.child = (b) => make({ ...bindings, ...b }, log.level)
  log.isLevelEnabled = (l) => LEVELS[l] >= LEVELS[log.level]
  log.flush = () => {}
  return log
}
export default function pino(opts) {
  return make({}, opts?.level || 'info')
}
pino.transport = () => ({})
pino.destination = () => ({})
pino.stdTimeFunctions = { isoTime: () => '' }
