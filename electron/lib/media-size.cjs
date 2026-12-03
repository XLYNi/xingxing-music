/*
 * 音频直链的体积探测。音质菜单要显示每档实际文件大小，但 QQ / 落雪只给直链、
 * 不给 size，只能自己问 CDN。先发 HEAD 读 Content-Length；部分 CDN 不认 HEAD（403/405），退回
 * Range: bytes=0-0 读 Content-Range 里的总长度。都拿不到返回 0，界面显示 "—"，不做任何按码率乘以时长的估算——那会把 128k 的假无损算成"无损大小"。
 */
const https = require('https')
const http = require('http')
const { resolveSafeRemoteUrl, pinnedLookup } = require('./safe-remote-url.cjs')

const DEFAULT_TIMEOUT = 4000
const MAX_REDIRECTS = 3

/**
 * @typedef {{ bytes: number, status?: number }} SizeProbe
 * @typedef {{ url: URL, address: string, family: number }} SafeTarget
 * @param {string} url
 * @param {string} method
 * @param {Record<string, string>} headers
 * @param {number} timeout
 * @param {number} redirects
 * @param {boolean} [allowPrivate]
 * @returns {Promise<SizeProbe>}
 */
async function once(url, method, headers, timeout, redirects, allowPrivate = false) {
  /** @type {SafeTarget} */
  let safe
  try {
    if (allowPrivate) {
      const parsed = new URL(url)
      if (!['http:', 'https:'].includes(parsed.protocol)) return { bytes: 0 }
      safe = { url: parsed, address: '', family: 0 }
    } else {
      safe = await resolveSafeRemoteUrl(url)
    }
  } catch {
    return { bytes: 0 }
  }
  return new Promise((resolve) => {
    let settled = false
    /** @param {SizeProbe} value */
    const done = (value) => {
      if (settled) return
      settled = true
      resolve(value)
    }
    const target = safe.url
    const mod = target.protocol === 'http:' ? http : https
    /** @type {import('https').RequestOptions} */
    const requestOptions = { method, headers }
    if (safe.address) requestOptions.lookup = pinnedLookup(safe.address, safe.family)
    /** @type {import('http').ClientRequest | null} */
    let req = null
    try {
      req = mod.request(target, requestOptions, (res) => {
        const status = Number(res.statusCode) || 0
        if (status >= 300 && status < 400 && res.headers.location && redirects > 0) {
          let next = ''
          try {
            next = new URL(res.headers.location, target).href
          } catch {
            next = ''
          }
          try {
            res.destroy()
          } catch {
            // 已关闭
          }
          if (!next) {
            done({ bytes: 0 })
            return
          }
          void once(next, method, headers, timeout, redirects - 1, allowPrivate).then(done)
          return
        }
        const rangeTotal = String(res.headers['content-range'] || '').match(/\/\s*(\d+)\s*$/)
        const length = rangeTotal ? Number(rangeTotal[1]) : Number(res.headers['content-length']) || 0
        // 只要头：不能让 30MB 的正片顺着 socket 流下来。
        try {
          res.destroy()
        } catch {
          // 已关闭
        }
        done({ bytes: length > 0 ? length : 0, status })
      })
    } catch {
      done({ bytes: 0 })
      return
    }
    req.setTimeout(timeout, () => req?.destroy(new Error('size probe timeout')))
    req.on('error', () => done({ bytes: 0 }))
    req.end()
  })
}

/**
 * @param {string} url
 * @param {{ timeout?: number, headers?: Record<string, string>, allowPrivate?: boolean }} [options]
 * @returns {Promise<number>}
 */
async function probeFileSize(url, { timeout = DEFAULT_TIMEOUT, headers = {}, allowPrivate = false } = {}) {
  if (!url) return 0
  const head = await once(url, 'HEAD', headers, timeout, MAX_REDIRECTS, allowPrivate)
  if (head.bytes > 0) return head.bytes
  const ranged = await once(
    url,
    'GET',
    { ...headers, Range: 'bytes=0-0' },
    timeout,
    MAX_REDIRECTS,
    allowPrivate,
  )
  return ranged.bytes > 0 ? ranged.bytes : 0
}

module.exports = { probeFileSize }
