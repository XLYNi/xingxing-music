/*
 * 音乐 CDN 的封面不返回 Access-Control-Allow-Origin，渲染进程里既不能当 WebGL 纹理，也不能经 canvas 取像素。这里在主进程侧取一次，转成 data URL
 * 交给渲染层使用（同源数据，无跨域问题）。带按字节计量的 LRU，避免拖动/切歌时重复下载。
 */
const https = require('https')
const http = require('http')
const { isPrivateHost, safeLookup } = require('./remote-guard.cjs')
const { isQishuiCdn } = require('./headers.cjs')

/** @type {Map<string, { dataUrl: string, bytes: number }>} */
const coverDataCache = new Map()
let coverDataBytes = 0
const COVER_CACHE_MAX_BYTES = 32 * 1024 * 1024 // 按字节而不是按条数：32 条 × 8MB 最坏 256MB
const COVER_CACHE_MAX_ENTRIES = 48 // data URL 字符串还有 JS 对象/base64 开销，单靠字节预算不够

/**
 * @param {string} url
 * @param {number} [redirects]
 * @returns {Promise<string | null>}
 */
function fetchCoverBuffer(url, redirects = 0) {
  return new Promise((resolve) => {
    let u
    try {
      u = new URL(url)
    } catch (_) {
      return resolve(null)
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return resolve(null)
    if (isPrivateHost(u.hostname)) return resolve(null)
    const mod = u.protocol === 'https:' ? https : http
    let settled = false
    /** @param {string | null} val */
    const done = (val) => {
      if (!settled) {
        settled = true
        resolve(val)
      }
    }
    /** @type {Record<string, string>} */
    const headers = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', Accept: 'image/*' }
    if (isQishuiCdn(url)) headers.Referer = 'https://www.douyin.com/'
    const req = mod.get(u, { headers, lookup: safeLookup }, (res) => {
      const status = Number(res.statusCode) || 0
      // 很多封面 CDN 会 302 到实际图片域名；每跳都重新解析并做私网校验。
      if (status >= 300 && status < 400 && res.headers.location && redirects < 3) {
        res.resume()
        let next
        try {
          next = new URL(res.headers.location, u).toString()
        } catch (_) {
          return done(null)
        }
        void fetchCoverBuffer(next, redirects + 1).then(done)
        return
      }
      if (status !== 200) {
        res.resume()
        return done(null)
      }
      const type = String(res.headers['content-type'] || 'image/jpeg').split(';')[0]
      if (!type.startsWith('image/')) {
        res.resume()
        return done(null)
      }
      const declared = Number(res.headers['content-length'] || 0)
      if (declared > 8 * 1024 * 1024) {
        res.resume()
        return done(null)
      }
      /** @type {Buffer[]} */
      const chunks = []
      let total = 0
      res.on('data', (/** @type {Buffer} */ chunk) => {
        total += chunk.length
        if (total > 8 * 1024 * 1024) {
          res.destroy()
          return done(null)
        }
        chunks.push(chunk)
      })
      res.on('end', () => {
        if (!total) return done(null)
        done(`data:${type};base64,${Buffer.concat(chunks, total).toString('base64')}`)
      })
      res.on('error', () => done(null))
      // 客户端提前断开时 IncomingMessage 会 close/aborted，原实现等不到 end，Promise 会一直挂着；这里统一收口。
      res.on('aborted', () => done(null))
      res.on('close', () => {
        if (!settled) done(null)
      })
    })
    req.setTimeout(10_000, () => req.destroy(new Error('封面请求超时')))
    req.on('error', () => done(null))
  })
}

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {{ isMainContentSender?: (event: import('electron').IpcMainInvokeEvent) => boolean }} [options]
 */
function register(ipcMain, { isMainContentSender } = {}) {
  ipcMain.handle(
    'image-data-url',
    async (/** @type {import('electron').IpcMainInvokeEvent} */ event, payload = {}) => {
      const { url } = /** @type {{ url?: string }} */ (payload)
      if (typeof isMainContentSender === 'function' && !isMainContentSender(event)) return null
      if (typeof url !== 'string' || url.length > 4096 || !/^https?:\/\//i.test(url)) return null
      try {
        if (isPrivateHost(new URL(url).hostname)) return null
      } catch {
        return null
      }
      if (coverDataCache.has(url)) {
        // Map 迭代顺序就是淘汰顺序：命中后必须挪到队尾，否则所谓 LRU 实际是 FIFO
        const hit = coverDataCache.get(url)
        if (!hit) return null
        coverDataCache.delete(url)
        coverDataCache.set(url, hit)
        return hit.dataUrl
      }
      try {
        // 走 Node http(s)，custom lookup 在建连时校验真实解析地址
        // fetchCoverBuffer 内部最多跟随 3 次 3xx，每一跳都重新做 DNS/私网校验。
        const dataUrl = await fetchCoverBuffer(url)
        if (!dataUrl) return null
        // 单条就超过预算的（极端大图）直接返回不缓存；其余按 LRU 淘汰到预算内。
        // dataUrl.length 直接当字节数只在这里成立：值是 base64 data URL，全 ASCII。
        if (dataUrl.length <= COVER_CACHE_MAX_BYTES) {
          while (
            coverDataCache.size &&
            (coverDataCache.size >= COVER_CACHE_MAX_ENTRIES ||
              coverDataBytes + dataUrl.length > COVER_CACHE_MAX_BYTES)
          ) {
            const oldest = coverDataCache.entries().next()
            if (oldest.done) break
            const [k, rec] = oldest.value
            coverDataCache.delete(k)
            coverDataBytes -= rec.bytes
          }
          coverDataCache.set(url, { dataUrl, bytes: dataUrl.length })
          coverDataBytes += dataUrl.length
        }
        return dataUrl
      } catch {
        return null
      }
    },
  )
}

module.exports = { register }
