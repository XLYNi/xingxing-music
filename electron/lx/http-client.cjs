/*
 * 落雪音源 · HTTP 请求层
 *
 * 统一处理 SSRF 白名单、响应体上限、超时与并发队列。所有上游请求都应走这里，
 * 不要在业务模块里直接用 http/https，否则会漏掉私网校验与并发保护。
 */
const http = require('http')
const https = require('https')
const { isPrivateHost, safeLookup } = require('../net/remote-guard.cjs')
const { abortError } = require('../lib/search-session.cjs')

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

// ---------- 通用网络请求 ----------
// 响应体上限：音源接口正常只有几十 KB，给 32 MB 已经很宽松
// 没有上限时一个恶意/异常响应就能把主进程内存吃满（vm 沙箱里的脚本可发起任意请求）
const MAX_BODY_BYTES = 32 * 1024 * 1024

/**
 * @typedef {{ method?: string, headers?: Record<string, string>, body?: unknown, form?: Record<string, string>, timeout?: number, signal?: AbortSignal|null }} LxRequestOptions
 * @typedef {{ body?: unknown, statusCode?: number, status?: number, headers?: Record<string, string|string[]|undefined> }} LxResponse
 * @typedef {(err: Error|null, resp?: LxResponse, parsedBody?: unknown) => void} LxRequestCallback
 */

/** @param {unknown} error */
function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * @param {string} url
 * @param {LxRequestOptions|LxRequestCallback} [options]
 * @param {LxRequestCallback} [callback]
 */
function request(url, options = {}, callback = () => {}) {
  const requestOptions = /** @type {LxRequestOptions} */ (typeof options === 'function' ? {} : options)
  const done = typeof options === 'function' ? options : callback
  let u
  try {
    u = new URL(String(url))
  } catch {
    process.nextTick(() => done(new Error('无效的请求地址')))
    return () => {}
  }
  // 统一 SSRF 校验。协议只允许 http(s)，主机名先拒私网，建连时再用 safeLookup 校验真实 DNS 结果，防止解析到内网。
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    process.nextTick(() => done(new Error('不支持的请求协议')))
    return () => {}
  }
  if (isPrivateHost(u.hostname)) {
    process.nextTick(() => done(new Error('拒绝请求内网地址')))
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
  } else if (requestOptions.body && typeof requestOptions.body === 'object' && !Buffer.isBuffer(requestOptions.body)) {
    body = JSON.stringify(requestOptions.body)
    headers['content-type'] = headers['content-type'] || 'application/json'
  }
  if (!headers['user-agent']) headers['user-agent'] = UA
  const mod = u.protocol === 'https:' ? https : http
  let settled = false
  /** @type {LxRequestCallback} */
  const finish = (err, resp, parsedBody) => {
    if (settled) return
    settled = true
    // 回调只能结算一次；catch 里绝不能拿同一个响应再调一次。
    try {
      done(err, resp, parsedBody)
    } catch (e) {
      console.warn('[lxsource] request 回调异常:', errorMessage(e))
    }
  }
  // 永远校验证书。此前遇到证书错误会"对这一次请求降级 insecure 重放"——
  // 那等于在任何证书告警时把整条链路交给中间人，而这些响应还会进 vm 执行。宁可失败。
  const req = mod.request(
    u,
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
          finish(
            new Error('响应体过大（超过 ' + (MAX_BODY_BYTES >> 20) + ' MB）'),
            { body: undefined },
            undefined,
          )
          return
        }
        chunks.push(c)
      })
      res.on('aborted', () => finish(new Error('响应中断'), { body: undefined }, undefined))
      res.on('error', (e) => finish(e, { body: undefined }, undefined))
      res.on('end', () => {
        if (over) return
        const status = Number(res.statusCode) || 0
        const resHeaders = res.headers
        // 非 2xx 一律按失败返回：此前 302 登录墙 / 403 防盗链会被当成正常 JSON/文本，上层解析不到字段后静默降级成空数组，用户只能看到"没有结果"。
        if (status < 200 || status >= 300) {
          finish(
            Object.assign(new Error(`HTTP ${status || 'unknown'} ${u.href}`), { statusCode: status }),
            { body: undefined, statusCode: status, status, headers: resHeaders },
            undefined,
          )
          return
        }
        /** @type {Buffer} */
        const buf = Buffer.concat(chunks)
        const text = buf.toString('utf8')
        /** @type {unknown} */
        let parsed
        try {
          parsed = JSON.parse(text)
        } catch {
          parsed = text
        }
        finish(null, { body: parsed, statusCode: status, status, headers: resHeaders }, parsed)
      })
    },
  )
  req.on('error', (err) => {
    const code = String(/** @type {{ code?: string }} */ (err).code || '') + ' ' + String(err.message || '')
    const isCertErr = /CERT|UNABLE_TO_VERIFY|SELF_SIGNED|ALTNAME|ISSUER|certificate/i.test(code)
    if (mod === https && isCertErr) {
      err.message = `TLS 证书校验失败（已拒绝不安全重放）：${err.message}`
    }
    finish(err, { body: undefined }, undefined)
  })
  if (requestOptions.timeout) req.setTimeout(requestOptions.timeout, () => req.destroy(new Error('timeout')))
  if (body) req.write(body)
  req.end()
  return () => req.destroy()
}

// 榜单/主题聚合会同时发起几十个热词请求；无上限并发会被平台限流/拖慢首屏。
// requestAsync 统一走并发闸门，超出的排队；vm 内脚本直接 request 不受影响。
// 6 并发时 130+ 个榜单请求要排 20 多轮，首屏 1.8 秒；改成 12 仍是有限并发，实测 28 张榜全部成功、首屏降到 1 秒左右。
// 主题歌单/热度推荐改为默认加载后，整页峰值约 32 榜单 + 40 酷我 + 150 搜索 ≈ 220 个请求
// 队列上限必须能一次性容下，否则会有一批请求被直接拒绝（120 时实测会缺卡）。
const MAX_ACTIVE_REQUESTS = 12
const MAX_QUEUED_REQUESTS = 260
const DEFAULT_REQUEST_TIMEOUT_MS = 15000
const QUEUE_WAIT_TIMEOUT_MS = 30000
let activeRequests = 0
/** @type {Array<() => void>} */
const requestWaiters = []
function drainRequestQueue() {
  while (activeRequests < MAX_ACTIVE_REQUESTS && requestWaiters.length) {
    const next = requestWaiters.shift()
    try {
      next?.()
    } catch {}
  }
}
/**
 * @param {string} url
 * @param {LxRequestOptions} [options]
 */
function requestAsync(url, options = {}) {
  const opts = Object.assign({ timeout: DEFAULT_REQUEST_TIMEOUT_MS }, options)
  const signal = opts.signal
  return new Promise((resolve, reject) => {
    let settled = false
    let started = false
    /** @type {null|(() => void)} */
    let destroy = null
    /** @type {null|(() => void)} */
    let entry = null
    /** @type {NodeJS.Timeout|null} */
    let waitTimer = null
    const cleanup = () => signal?.removeEventListener('abort', onAbort)
    /** @type {(err: Error|null, resp?: LxResponse, body?: unknown) => void} */
    const finish = (err, resp, body) => {
      if (settled) return
      settled = true
      cleanup()
      if (started) activeRequests = Math.max(0, activeRequests - 1)
      try {
        if (err) reject(err)
        else resolve({ resp, body })
      } finally {
        if (started) drainRequestQueue()
      }
    }
    const onAbort = () => {
      if (entry) {
        const at = requestWaiters.indexOf(entry)
        if (at >= 0) requestWaiters.splice(at, 1)
        entry = null
      }
      if (waitTimer) clearTimeout(waitTimer)
      try {
        destroy?.()
      } catch {}
      finish(abortError())
    }
    if (signal?.aborted) {
      reject(abortError())
      return
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    const start = () => {
      if (settled) return
      started = true
      activeRequests += 1
      const { signal: _signal, ...requestOptions } = opts
      try {
        // request() 返回 destroy 句柄，取消时直接断开 socket。
        destroy = request(url, requestOptions, finish)
      } catch (err) {
        finish(err instanceof Error ? err : new Error(String(err)))
      }
    }
    if (activeRequests < MAX_ACTIVE_REQUESTS) start()
    else if (requestWaiters.length >= MAX_QUEUED_REQUESTS) {
      // 上游批量请求异常时不能无限堆积；超过队列上限直接失败，让调用方退避重试。
      finish(new Error('音源请求排队已满，请稍后重试'))
    } else {
      // 单请求 15s 不代表排队也能无限等；排队超过 30s 直接失败，避免页面卡在加载态。
      entry = () => {
        entry = null
        if (waitTimer) clearTimeout(waitTimer)
        start()
      }
      waitTimer = setTimeout(() => {
        if (entry) {
          const at = requestWaiters.indexOf(entry)
          if (at >= 0) requestWaiters.splice(at, 1)
          entry = null
        }
        finish(new Error('音源请求排队超时，请稍后重试'))
      }, QUEUE_WAIT_TIMEOUT_MS)
      requestWaiters.push(entry)
    }
  })
}

module.exports = {
  MAX_BODY_BYTES,
  UA,
  request,
  requestAsync,
}
