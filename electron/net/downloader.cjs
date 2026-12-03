/* 下载本体：HTTP(S) 取流、大小/类型校验、进度与取消。与下载队列解耦，便于单独测试中止路径；调用方负责 .part 的创建与清理。 */
const fs = require('fs')
const https = require('https')
const http = require('http')
const { isPrivateHost, safeLookup } = require('./remote-guard.cjs')
const { isQishuiCdn } = require('./headers.cjs')

const MAX_DOWNLOAD_BYTES = 512 * 1024 * 1024

/** @returns {NodeJS.ErrnoException} */
function cancelledError() {
  const err = /** @type {NodeJS.ErrnoException} */ (new Error('已取消下载'))
  err.code = 'ECANCELLED'
  err.name = 'AbortError'
  return err
}

/** @param {unknown} err */
function isCancelledError(err) {
  const e = /** @type {{ code?: unknown, name?: unknown }} */ (err || {})
  return e.code === 'ECANCELLED' || e.name === 'AbortError'
}

/**
 * @param {string} url
 * @param {string} dest
 * @param {number} [redirects]
 * @param {((progress: { received: number, total: number }) => void) | null} [onProgress]
 * @param {AbortSignal | null} [signal]
 * @returns {Promise<{ finalUrl: string, contentType: string, received: number }>}
 */
function downloadTo(url, dest, redirects = 0, onProgress = null, signal = null) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(cancelledError())
    if (redirects > 5) return reject(new Error('重定向次数过多'))
    let u
    try {
      u = new URL(url)
    } catch (_) {
      return reject(new Error('无效的下载地址'))
    }
    // 只允许 http(s)；重定向同样校验目标，避免 302 把下载引到内网/本机
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return reject(new Error('不支持的下载协议'))
    if (isPrivateHost(u.hostname)) return reject(new Error('拒绝下载内网地址'))

    const mod = u.protocol === 'https:' ? https : http
    /** @type {Record<string, string>} */
    const headers = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
    // 字节系 CDN 只放行 douyin 系 Referer；其余音源不带 Referer 反而更稳
    if (isQishuiCdn(url)) headers.Referer = 'https://www.douyin.com/'

    /** @type {import('http').ClientRequest | null} */
    let req = null
    /** @type {import('http').IncomingMessage | null} */
    let res = null
    /** @type {import('fs').WriteStream | null} */
    let file = null
    let settled = false
    const cleanup = () => {
      if (signal) signal.removeEventListener('abort', onAbort)
    }
    /** @param {{ finalUrl: string, contentType: string, received: number }} value */
    const finish = (value) => {
      if (settled) return
      settled = true
      cleanup()
      resolve(value)
    }
    /** @param {Error} err */
    const fail = (err) => {
      if (settled) return
      settled = true
      cleanup()
      try {
        file?.destroy()
      } catch (_) {}
      try {
        res?.destroy()
      } catch (_) {}
      reject(err)
    }
    // 取消时同时砍掉请求与写流；下载目录里的 .part 由 downloadTrackHandler 清。
    const onAbort = () => {
      const err = cancelledError()
      try {
        req?.destroy(err)
      } catch (_) {}
      fail(err)
    }
    if (signal) signal.addEventListener('abort', onAbort, { once: true })

    req = mod.get(u, { headers, lookup: safeLookup }, (response) => {
      res = response
      if (settled) {
        res.resume()
        return
      }
      const status = Number(res.statusCode) || 0
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume()
        let nextUrl
        try {
          nextUrl = new URL(res.headers.location, url).href
        } catch (_) {
          return fail(new Error('无效的下载重定向地址'))
        }
        // 交给下一跳继续监听同一个 signal；本跳的计时器/监听器先摘掉。
        cleanup()
        settled = true
        return downloadTo(nextUrl, dest, redirects + 1, onProgress, signal).then(resolve, reject)
      }
      if (status !== 200) {
        res.resume()
        return fail(new Error('下载失败 HTTP ' + status))
      }
      // 拦截“200 的 HTML 错误页”：不少音源防盗链会返回 200 text/html，
      // 照单全收会存成打不开的 .m4a，必须先按 content-type 拒绝。
      const ct = String(res.headers['content-type'] || '').toLowerCase()
      if (ct.includes('text/html') || ct.includes('application/json')) {
        res.resume()
        return fail(new Error('下载地址返回了非音频内容（可能被防盗链拦截）'))
      }
      const expected = Number(res.headers['content-length'] || 0)
      // 体积上限：既防误下超大文件，也防恶意服务器用无 Content-Length 的流写满磁盘
      if (expected > MAX_DOWNLOAD_BYTES) {
        res.resume()
        return fail(new Error('文件超过 512MB 上限'))
      }
      file = fs.createWriteStream(dest)
      let received = 0
      let lastProgressAt = 0
      // 下载进度节流到 200ms，避免边下边刷 IPC 把主进程/渲染层拖慢。
      /** @param {boolean} [force] */
      const report = (force = false) => {
        if (typeof onProgress !== 'function') return
        const now = Date.now()
        if (!force && now - lastProgressAt < 200) return
        lastProgressAt = now
        try {
          onProgress({ received, total: expected > 0 ? expected : 0 })
        } catch (_) {}
      }
      res.on('data', (/** @type {Buffer} */ chunk) => {
        if (settled) return
        received += chunk.length
        report()
        if (received > MAX_DOWNLOAD_BYTES) {
          res?.destroy()
          fail(new Error('文件超过 512MB 上限'))
        }
      })
      res.on('aborted', () => fail(new Error('下载连接中断')))
      res.on('error', fail)
      file.on('finish', () =>
        file?.close((err) => {
          if (settled) return
          if (err) return fail(err)
          // Content-Length 明示时校验完整性，防止半截文件被当成功入库
          if (expected > 0 && received < expected) {
            return fail(new Error('下载不完整（' + received + '/' + expected + '）'))
          }
          // 无 Content-Length 时至少拒绝 0 字节空文件。
          if (!received) return fail(new Error('下载内容为空'))
          report(true)
          finish({ finalUrl: u.href, contentType: ct, received })
        }),
      )
      file.on('error', fail)
      res.pipe(file)
    })
    req.on('error', (err) => fail(signal?.aborted ? cancelledError() : err))
    req.setTimeout(30000, () => req?.destroy(new Error('下载超时')))
  })
}

module.exports = { MAX_DOWNLOAD_BYTES, downloadTo, isCancelledError, cancelledError }
