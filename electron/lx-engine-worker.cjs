// 落雪 CCNET 音源脚本的独立宿主进程（Electron utilityProcess）。
//
// 为什么单独开进程：vm 不是安全边界，第三方 2.26MB 脚本如果留在主进程，
// 一旦脚本被替换/注入，escape 出去就能直接碰主进程的 fs / IPC。放到 utilityProcess 后，
// 它没有主进程的窗口/IPC 权限，最坏情况只影响自己这个子进程。
//
// 协议：主进程 postMessage({type:'init', scriptPath}) → 回 {type:'ready', platforms}
//       主进程 postMessage({type:'call', id, source, action, info}) → 回 {type:'result', id, ok, data|msg}
const fs = require('fs')
const vm = require('vm')
const http = require('http')
const https = require('https')
const crypto = require('crypto')

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

// 和主进程里的 lxsource 用同一套上限：响应体 32MB，超了直接掐断
const MAX_BODY_BYTES = 32 * 1024 * 1024
function request(url, options = {}, callback) {
  if (typeof options === 'function') { callback = options; options = {} }
  const method = (options.method || 'GET').toUpperCase()
  const headers = Object.assign({}, options.headers || {})
  let body = options.body
  if (options.form) {
    body = new URLSearchParams(options.form).toString()
    headers['content-type'] = 'application/x-www-form-urlencoded'
  } else if (body && typeof body === 'object') {
    body = JSON.stringify(body)
    headers['content-type'] = headers['content-type'] || 'application/json'
  }
  if (!headers['user-agent']) headers['user-agent'] = UA
  const mod = String(url).startsWith('https:') ? https : http
  const req = mod.request(url, {
    method, headers,
    ...(mod === https ? { rejectUnauthorized: true } : {}),
  }, (res) => {
    const chunks = []
    let total = 0
    let over = false
    res.on('data', (c) => {
      if (over) return
      total += c.length
      if (total > MAX_BODY_BYTES) {
        over = true
        try { res.destroy() } catch (_) {}
        try { callback(new Error('响应体过大（超过 ' + (MAX_BODY_BYTES >> 20) + ' MB）'), { body: undefined }, undefined) } catch (_) {}
        return
      }
      chunks.push(c)
    })
    res.on('end', () => {
      if (over) return
      const text = Buffer.concat(chunks).toString('utf8')
      let parsed
      try { parsed = JSON.parse(text) } catch { parsed = text }
      const resp = { body: parsed, statusCode: res.statusCode, status: res.statusCode, headers: res.headers }
      try { callback(null, resp, parsed) } catch (e) { callback(e, resp, parsed) }
    })
  })
  req.on('error', (err) => {
    try { callback(err, { body: undefined }, undefined) } catch (_) {}
  })
  if (options.timeout) req.setTimeout(options.timeout, () => req.destroy(new Error('timeout')))
  if (body) req.write(body)
  req.end()
  return () => req.destroy()
}

function buildEngine(script) {
  const sources = {}
  const handlers = {}
  const head = script.slice(0, 800)
  const info = {}
  for (const key of ['name', 'description', 'version', 'author', 'homepage']) {
    const m = head.match(new RegExp('@' + key + '\\s+(.+)'))
    info[key] = m ? m[1].trim() : ''
  }
  info.rawScript = script

  const quietConsole = {
    log() {}, info() {}, warn() {}, error() {}, debug() {},
    group() {}, groupEnd() {}, trace() {}, table() {}, dir() {},
  }
  const lx = {
    version: '2.11.0',
    env: 'desktop',
    currentScriptInfo: info,
    EVENT_NAMES: new Proxy({}, { get: (_t, k) => String(k) }),
    utils: { buffer: Buffer, crypto },
    on(event, handler) {
      if (!handlers[event]) handlers[event] = []
      handlers[event].push(handler)
    },
    send(event, datas) {
      if (event === 'inited') Object.assign(sources, (datas && datas.sources) || {})
    },
    request,
  }
  const sandbox = {
    console: quietConsole,
    setTimeout, clearTimeout, setInterval, clearInterval,
    Buffer, URL, URLSearchParams, TextEncoder, TextDecoder,
    Date, Promise, Error, JSON, Math, Map, Set, RegExp,
    encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN,
    lx,
  }
  sandbox.globalThis = sandbox
  sandbox.window = sandbox
  sandbox.self = sandbox

  vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } })
  vm.runInContext(script, sandbox, { timeout: 25000, filename: 'CCNET.js' })

  const reqHandler = (handlers.request || [])[0]
  if (typeof reqHandler !== 'function') throw new Error('音源脚本未注册 request 处理器')
  const available = Object.keys(sources)
  if (!available.length) throw new Error('音源脚本未声明任何可用平台')

  return {
    platforms: available.filter((k) => k !== 'local'),
    call(source, action, callInfo) {
      return Promise.resolve()
        .then(() => reqHandler({ source, action, info: callInfo }))
        .then((data) => ({ ok: true, data }))
        .catch((e) => ({ ok: false, msg: (e && e.message) || String(e) }))
    },
  }
}

let engine = null
process.parentPort.on('message', async (event) => {
  const m = event && event.data
  if (!m || typeof m.type !== 'string') return
  if (m.type === 'init') {
    try {
      const script = await fs.promises.readFile(m.scriptPath, 'utf8')
      engine = buildEngine(script)
      process.parentPort.postMessage({ type: 'ready', platforms: engine.platforms })
    } catch (err) {
      process.parentPort.postMessage({ type: 'init-error', msg: (err && err.message) || String(err) })
    }
    return
  }
  if (m.type === 'call') {
    if (!engine) {
      process.parentPort.postMessage({ type: 'result', id: m.id, ok: false, msg: '音源引擎尚未初始化' })
      return
    }
    const res = await engine.call(m.source, m.action, m.info)
    process.parentPort.postMessage({ type: 'result', id: m.id, ok: res.ok, data: res.data, msg: res.msg })
  }
})
