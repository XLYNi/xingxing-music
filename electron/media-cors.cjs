/* 媒体跨域探测：逐跳校验重定向并固定 DNS，结果按来源缓存 5 分钟。 */
const { resolveSafeRemoteUrl, isPrivateMediaHost, pinnedLookup } = require('./lib/safe-remote-url.cjs')

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {{ mainWindowApi: { isMainContentSender: (event: import('electron').IpcMainInvokeEvent) => boolean } }} ctx
 */
function registerMediaCors(ipcMain, { mainWindowApi }) {
  /** @type {Map<string, {allow: boolean, until: number}>} */
  const mediaCorsCache = new Map()
  const MEDIA_CORS_CACHE_MAX = 200

  // 逐跳校验并固定 DNS 解析结果，避免 fetch 自动跟随重定向时跳到内网。
  /**
   * @param {string} url
   * @param {number} redirects
   */
  async function probeMediaCors(url, redirects = 3) {
    const safe = await resolveSafeRemoteUrl(url)
    return new Promise((resolve) => {
      let settled = false
      const done = /** @type {(allow: boolean) => void} */ (
        (allow) => {
          if (settled) return
          settled = true
          resolve(allow)
        }
      )
      const mod = safe.url.protocol === 'http:' ? require('http') : require('https')
      let req
      try {
        req = mod.request(
          safe.url,
          {
            method: 'GET',
            headers: { Range: 'bytes=0-1' },
            lookup: pinnedLookup(safe.address, safe.family),
          },
          (res) => {
            const status = Number(res.statusCode) || 0
            if (status >= 300 && status < 400 && res.headers.location && redirects > 0) {
              let next = ''
              try {
                next = new URL(res.headers.location, safe.url).href
              } catch {
                next = ''
              }
              try {
                res.destroy()
              } catch {
                // 已关闭
              }
              if (!next) return done(false)
              void probeMediaCors(next, redirects - 1).then(done)
              return
            }
            const allow = !!String(res.headers['access-control-allow-origin'] || '').trim()
            try {
              res.destroy()
            } catch {
              // 已关闭
            }
            done(allow)
          },
        )
      } catch {
        done(false)
        return
      }
      req.setTimeout(4000, () => req.destroy(new Error('cors timeout')))
      req.on('error', () => done(false))
      req.end()
    })
  }

  ipcMain.handle('media-cors-check', async (event, { url } = {}) => {
    if (!mainWindowApi.isMainContentSender(event)) return { ok: false, allow: false }
    let target
    try {
      target = new URL(String(url || ''))
    } catch {
      return { ok: false, allow: false }
    }
    if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) {
      return { ok: false, allow: false }
    }
    if (isPrivateMediaHost(target.hostname)) return { ok: false, allow: false }
    const origin = target.origin
    const cached = mediaCorsCache.get(origin)
    if (cached && cached.until > Date.now()) return { ok: true, allow: cached.allow }
    let allow = false
    try {
      allow = await probeMediaCors(target.href)
      if (mediaCorsCache.size >= MEDIA_CORS_CACHE_MAX) {
        const oldest = mediaCorsCache.keys().next().value
        if (oldest) mediaCorsCache.delete(oldest)
      }
      mediaCorsCache.set(origin, { allow, until: Date.now() + 5 * 60 * 1000 })
      return { ok: true, allow }
    } catch {
      if (mediaCorsCache.size >= MEDIA_CORS_CACHE_MAX) {
        const oldest = mediaCorsCache.keys().next().value
        if (oldest) mediaCorsCache.delete(oldest)
      }
      mediaCorsCache.set(origin, { allow: false, until: Date.now() + 60 * 1000 })
      return { ok: false, allow: false }
    }
  })
}

module.exports = { registerMediaCors }
