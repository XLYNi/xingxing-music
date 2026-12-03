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

/**
 * @typedef {{ method?: string, headers?: Record<string, string>, body?: unknown, form?: Record<string, string>, timeout?: number }} WorkerRequestOptions
 * @typedef {{ body?: unknown, statusCode?: number, status?: number, headers?: Record<string, string|string[]|undefined> }} WorkerResponse
 * @typedef {(err: Error|null, resp?: WorkerResponse, parsed?: unknown) => void} WorkerRequestCallback
 * @typedef {(payload?: unknown) => unknown} EngineHandler
 * @typedef {{ platforms: string[], sources: Record<string, unknown>, call: (source: string, action: string, info: Record<string, unknown>) => Promise<{ ok: boolean, data?: unknown, msg?: string }> }} BuiltEngine
 * @typedef {{ type?: string, id?: number, script?: string, expectedSha256?: string, label?: string, filename?: string, allowedHosts?: unknown, source?: string, action?: string, info?: Record<string, unknown> }} WorkerMessage
 */

/** @param {unknown} error */
function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

// 每个引擎的允许域名；空数组表示沿用 CCNET 的“只做公网 SSRF 防护、不限制域名”。
// 星海会连作者后端换 token，必须额外收紧到它声明的域名，避免脚本被替换后请求任意公网。
/** @type {string[]} */
let allowedHosts = []

// 和主进程里的 lxsource 用同一套上限：响应体 32MB，超了直接掐断
const MAX_BODY_BYTES = 32 * 1024 * 1024

/** @param {unknown[]} args */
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
 * @param {WorkerRequestOptions|WorkerRequestCallback} [options]
 * @param {WorkerRequestCallback} [callback]
 */
function request(url, options = {}, callback = () => {}) {
  const requestOptions = /** @type {WorkerRequestOptions} */ (typeof options === 'function' ? {} : options)
  const done = typeof options === 'function' ? options : callback
  try {
    assertRequestUrl(url)
  } catch (err) {
    debugLog('request blocked', errorMessage(err))
    try {
      done(err instanceof Error ? err : new Error(String(err)), { body: undefined }, undefined)
    } catch {}
    return () => {}
  }
  const method = (requestOptions.method || 'GET').toUpperCase()
  const headers = Object.assign({}, requestOptions.headers || {})
  /** @type {string|Buffer|undefined} */
  let body =
    typeof requestOptions.body === 'string' || Buffer.isBuffer(requestOptions.body)
      ? requestOptions.body
      : undefined
  if (requestOptions.form) {
    body = new URLSearchParams(requestOptions.form).toString()
    headers['content-type'] = 'application/x-www-form-urlencoded'
  } else if (
    requestOptions.body &&
    typeof requestOptions.body === 'object' &&
    !Buffer.isBuffer(requestOptions.body)
  ) {
    body = JSON.stringify(requestOptions.body)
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
      /** @type {Buffer[]} */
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
            done(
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
            done(
              Object.assign(new Error(`HTTP ${status || 'unknown'} ${url}`), { statusCode: status }),
              { body: undefined, statusCode: status, status },
              undefined,
            )
          } catch {}
          return
        }
        /** @type {string} */
        const text = Buffer.concat(chunks).toString('utf8')
        /** @type {unknown} */
        let parsed
        try {
          parsed = JSON.parse(text)
        } catch {
          parsed = text
        }
        const resp = { body: parsed, statusCode: status, status, headers: res.headers }
        try {
          done(null, resp, parsed)
        } catch (e) {
          done(e instanceof Error ? e : new Error(String(e)), resp, parsed)
        }
      })
    },
  )
  req.on('error', (err) => {
    debugLog('request error', err.message)
    try {
      done(err, { body: undefined }, undefined)
    } catch {}
  })
  req.setTimeout(requestOptions.timeout || 15000, () => req.destroy(new Error('timeout')))
  if (body) req.write(body)
  req.end()
  return () => req.destroy()
}

/**
 * @param {string} script
 * @param {string} [filename]
 * @returns {BuiltEngine}
 */
function buildEngine(script, filename = 'lx-engine.js') {
  /** @type {Record<string, unknown>} */
  const sources = {}
  /** @type {Record<string, EngineHandler[]>} */
  const handlers = {}
  const head = script.slice(0, 800)
  /** @type {Record<string, string>} */
  const info = {}
  for (const key of ['name', 'description', 'version', 'author', 'homepage']) {
    const m = head.match(new RegExp('@' + key + '\\s+(.+)'))
    info[key] = m ? m[1].trim() : ''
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
     * @param {EngineHandler} handler
     */
    on(event, handler) {
      if (!handlers[event]) handlers[event] = []
      handlers[event].push(handler)
    },
    /**
     * @param {string} event
     * @param {unknown} datas
     */
    send(event, datas) {
      if (event === 'inited' && datas && typeof datas === 'object' && 'sources' in datas) {
        Object.assign(sources, /** @type {{sources?: Record<string, unknown>}} */ (datas).sources || {})
      }
    },
    request,
  }
  /** @type {Record<string, unknown>} */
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
     * @param {Record<string, unknown>} callInfo
     */
    call(source, action, callInfo) {
      return Promise.resolve()
        .then(() => reqHandler({ source, action, info: callInfo }))
        .then((data) => ({ ok: true, data }))
        .catch((e) => ({ ok: false, msg: errorMessage(e) }))
    },
  }
}

/** @type {BuiltEngine|null} */
let engine = null
// utilityProcess 的 MessagePort 关闭意味着主进程已退出/主动断连
// 子进程不能变成孤儿继续跑第三方脚本。
function shutdown(code = 0) {
  try {
    ;/** @type {{ close?: () => void }} */ (process.parentPort).close?.()
  } catch {}
  process.exit(code)
}
;/** @type {{ on: (event: string, handler: () => void) => void }} */ (process.parentPort).on('close', () =>
  process.exit(0),
)
process.on('SIGTERM', () => process.exit(0))
process.on('SIGINT', () => process.exit(0))
process.parentPort.on('message', async (event) => {
  const m = /** @type {WorkerMessage|undefined} */ (event && event.data)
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
        ? /** @type {string[]} */ (m.allowedHosts).map((h) => String(h || '').toLowerCase()).filter(Boolean)
        : []
      engine = buildEngine(m.script, String(m.filename || 'lx-engine.js'))
      process.parentPort.postMessage({
        type: 'ready',
        platforms: engine.platforms,
        sources: engine.sources,
      })
    } catch (err) {
      process.parentPort.postMessage({ type: 'init-error', msg: errorMessage(err) })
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
    const res = await engine.call(String(m.source || ''), String(m.action || ''), m.info || {})
    process.parentPort.postMessage({ type: 'result', id: m.id, ok: res.ok, data: res.data, msg: res.msg })
  }
})
