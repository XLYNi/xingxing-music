// 落雪 LX 音源脚本的独立宿主进程（Electron utilityProcess）。
// 为什么单独开进程：vm 不是安全边界，第三方脚本如果留在主进程，一旦脚本被替换/注入，escape 出去就能直接碰主进程的 fs / IPC。放到 utilityProcess 后，它没有主进程的窗口/IPC
// 权限，最坏情况只影响自己这个子进程。
//
// 协议：主进程 postMessage({type:'init', script, expectedSha256, allowedHosts}) → 回 {type:'ready', platforms, sources}
//       主进程 postMessage({type:'call', id, source, action, info}) → 回 {type:'result', id, ok, data|msg}
const vm = require('vm')
const http = require('http')
const https = require('https')
const net = require('net')
const crypto = require('crypto')
const { isPrivateHost, isPrivateAddress, safeLookup } = require('./net/remote-guard.cjs')
const { isAllowedEngineHost } = require('./lx/host-allowlist.cjs')

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

// 每个引擎的允许域名；空数组表示沿用 CCNET 的“只做公网 SSRF 防护、不限制域名”。
// 星海会连作者后端换 token，必须额外收紧到它声明的域名，避免脚本被替换后请求任意公网。
/** @type {any[]} */
let allowedHosts = []

// 和主进程里的 lxsource 用同一套上限：响应体 32MB，超了直接掐断
const MAX_BODY_BYTES = 32 * 1024 * 1024

/** @param {...any} args */
function debugLog(...args) {
  if (process.env.XINGXING_LX_DEBUG !== '1') return
  try {
    process.parentPort?.postMessage?.({ type: 'debug', msg: args.map(String).join(' ') })
  } catch {}
}

// 不再把"任意 URL 请求"完整外包给第三方脚本。只允许公网 http(s)，明确拒绝 localhost / 私网 / 链路本地地址，避免脚本把本机服务当跳板或探测内网。
// DNS 解析校验复用主进程的 remote-guard；主机名白名单只对非 IP 域名走 remote-guard
// 的全拒绝策略，公网 IP 字面地址（部分上游会用）按私网段判断放行。
/**
 * @param {string} host
 */
function isBlockedRequestHost(host) {
  const h = String(host || '')
    .toLowerCase()
    .trim()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '')
  if (!h) return true
  const ipVersion = net.isIP(h)
  if (ipVersion === 4) return isPrivateAddress(h)
  if (ipVersion === 6) return true
  return isPrivateHost(h)
}
/**
 * @param {string} url
 */
function assertRequestUrl(url) {
  let parsed
  try {
    parsed = new URL(String(url))
  } catch {
    throw new Error('非法请求地址')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('只允许 http(s) 请求')
  if (isBlockedRequestHost(parsed.hostname)) throw new Error('拒绝访问本机/私网地址')
  if (allowedHosts.length) {
    const host = String(parsed.hostname || '').toLowerCase()
    if (!isAllowedEngineHost(host, allowedHosts)) throw new Error('请求域名不在该引擎白名单: ' + host)
  }
  return parsed
}

/**
 * @param {string} url
 * @param {Record<string, any>} options
 * @param {(...args: any[]) => void} callback
 */
/**
 * @param {string} url
 * @param {Record<string, any>} options
 * @param {(...args: any[]) => void} callback
 */
function request(url, options = {}, callback) {
  if (typeof options === 'function') {
    callback = /** @type {(...args: any[]) => void} */ (options)
    options = {}
  }
  try {
    assertRequestUrl(url)
  } catch (/** @type {any} */ err) {
    debugLog('request blocked', err.message)
    try {
      callback(err, { body: undefined }, undefined)
    } catch {}
    return () => {}
  }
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
  const req = mod.request(
    url,
    {
      method,
      headers,
      lookup: safeLookup,
      ...(mod === https ? { rejectUnauthorized: true } : {}),
    },
    (res) => {
      /** @type {any[]} */
      const chunks = []
      let total = 0
      let over = false
      res.on('data', (c) => {
        if (over) return
        total += c.length
        if (total > MAX_BODY_BYTES) {
          over = true
          try {
            res.destroy()
          } catch {}
          try {
            callback(
              new Error('响应体过大（超过 ' + (MAX_BODY_BYTES >> 20) + ' MB）'),
              { body: undefined },
              undefined,
            )
          } catch {}
          return
        }
        chunks.push(c)
      })
      res.on('end', () => {
        if (over) return
        const status = Number(res.statusCode) || 0
        if (status < 200 || status >= 300) {
          debugLog('http status', status, new URL(String(url)).hostname)
          try {
            callback(
              Object.assign(new Error(`HTTP ${status || 'unknown'} ${url}`), { statusCode: status }),
              { body: undefined, statusCode: status, status },
              undefined,
            )
          } catch {}
          return
        }
        /** @type {any} */
        const text = Buffer.concat(chunks).toString('utf8')
        let parsed
        try {
          parsed = JSON.parse(text)
        } catch {
          parsed = text
        }
        const resp = { body: parsed, statusCode: status, status, headers: res.headers }
        try {
          callback(null, resp, parsed)
        } catch (/** @type {any} */ e) {
          callback(e, resp, parsed)
        }
      })
    },
  )
  req.on('error', (err) => {
    debugLog('request error', err.message)
    try {
      callback(err, { body: undefined }, undefined)
    } catch {}
  })
  req.setTimeout(options.timeout || 15000, () => req.destroy(new Error('timeout')))
  if (body) req.write(body)
  req.end()
  return () => req.destroy()
}

/**
 * @param {any} script
 * @param {string} filename
 */
function buildEngine(script, filename = 'lx-engine.js') {
  const sources = {}
  /** @type {Record<string, any[]>} */
  const handlers = {}
  const head = script.slice(0, 800)
  const info = {}
  for (const key of ['name', 'description', 'version', 'author', 'homepage']) {
    const m = head.match(new RegExp('@' + key + '\\s+(.+)'))
    ;/** @type {Record<string, any>} */ (info)[key] = m ? m[1].trim() : ''
  }
  info.rawScript = script

  const quietConsole = {
    log() {},
    info() {},
    warn() {},
    error() {},
    debug() {},
    group() {},
    groupEnd() {},
    trace() {},
    table() {},
    dir() {},
  }
  const lx = {
    version: '2.11.0',
    env: 'desktop',
    currentScriptInfo: info,
    EVENT_NAMES: new Proxy({}, { get: (_t, k) => String(k) }),
    utils: { buffer: Buffer, crypto },
    /**
     * @param {string} event
     * @param {any} handler
     */
    on(event, handler) {
      if (!handlers[event]) handlers[event] = []
      handlers[event].push(handler)
    },
    /**
     * @param {string} event
     * @param {any} datas
     */
    send(event, datas) {
      if (event === 'inited') Object.assign(sources, (datas && datas.sources) || {})
    },
    request,
  }
  /** @type {Record<string, any>} */
  const sandbox = {
    console: quietConsole,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Buffer,
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    Date,
    Promise,
    Error,
    JSON,
    Math,
    Map,
    Set,
    RegExp,
    encodeURIComponent,
    decodeURIComponent,
    parseInt,
    parseFloat,
    isNaN,
    lx,
  }
  sandbox.globalThis = sandbox
  sandbox.window = sandbox
  sandbox.self = sandbox

  vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } })
  vm.runInContext(script, sandbox, { timeout: 25000, filename })

  const reqHandler = (handlers.request || [])[0]
  if (typeof reqHandler !== 'function') throw new Error('音源脚本未注册 request 处理器')
  const available = Object.keys(sources)
  if (!available.length) throw new Error('音源脚本未声明任何可用平台')

  return {
    platforms: available.filter((k) => k !== 'local'),
    sources,
    /**
     * @param {string} source
     * @param {string} action
     * @param {any} callInfo
     */
    /**
     * @param {string} source
     * @param {string} action
     * @param {any} callInfo
     */
    /**
     * @param {string} source
     * @param {string} action
     * @param {any} callInfo
     */
    call(source, action, callInfo) {
      return Promise.resolve()
        .then(() => reqHandler({ source, action, info: callInfo }))
        .then((data) => ({ ok: true, data }))
        .catch((e) => ({ ok: false, msg: (e && e.message) || String(e) }))
    },
  }
}

/** @type {any} */
let engine = null
// utilityProcess 的 MessagePort 关闭意味着主进程已退出/主动断连
// 子进程不能变成孤儿继续跑第三方脚本。
function shutdown(code = 0) {
  try {
    ;/** @type {any} */ (process.parentPort)?.close?.()
  } catch {}
  process.exit(code)
}
;/** @type {any} */ (process.parentPort).on('close', () => process.exit(0))
process.on('SIGTERM', () => process.exit(0))
process.on('SIGINT', () => process.exit(0))
process.parentPort.on('message', async (event) => {
  const m = event && event.data
  if (!m || typeof m.type !== 'string') return
  if (m.type === 'init') {
    try {
      // 主进程只读一次脚本并把内容直接送来；这里校验同一份字符串，不再按路径二次读盘，杜绝“校验后文件被替换”的 TOCTOU。
      if (typeof m.script !== 'string' || !m.script) throw new Error('音源脚本内容为空')
      const expected = String(m.expectedSha256 || '').toLowerCase()
      if (!/^[a-f0-9]{64}$/.test(expected)) throw new Error('缺少有效的引擎 SHA-256 锁定值')
      const label = String(m.label || m.filename || '音源引擎')
      const hash = crypto.createHash('sha256').update(m.script, 'utf8').digest('hex')
      if (hash !== expected) throw new Error(`音源内核校验失败：${label} 的 SHA-256 与锁定值不一致`)
      allowedHosts = Array.isArray(m.allowedHosts)
        ? m.allowedHosts
            .map(/** @type {(h: any) => any} */ ((h) => String(h || '').toLowerCase()))
            .filter(Boolean)
        : []
      engine = buildEngine(m.script, String(m.filename || 'lx-engine.js'))
      process.parentPort.postMessage({
        type: 'ready',
        platforms: engine.platforms,
        sources: engine.sources,
      })
    } catch (/** @type {any} */ err) {
      process.parentPort.postMessage({ type: 'init-error', msg: (err && err.message) || String(err) })
      // 初始化失败后不再保留一个空转的宿主进程；父进程会按崩溃计数决定是否重试。
      setTimeout(() => shutdown(1), 50)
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
