/* QQ 音乐 HTTP 客户端：SDK 加载、歌曲映射、带重试的 JSON/文本/CGI/包方法请求。 */
const { errorMessage } = require('./lib/errors.cjs')
const https = require('https')
const { loadQqMusicApi } = require('./lib/qqmusic-package.cjs')
const { withSourceRetry } = require('./lib/source-retry.cjs')
const { abortError } = require('./lib/search-session.cjs')

/** @typedef {import('./qqmusic-types.cjs').QqSdkApi} QqSdkApi */
/** @typedef {import('./qqmusic-types.cjs').QqSong} QqSong */
/** @typedef {import('./qqmusic-types.cjs').QqMappedTrack} QqMappedTrack */
/** @typedef {import('./qqmusic-types.cjs').QqPackageMethod} QqPackageMethod */
/** @typedef {import('./qqmusic-types.cjs').RequestOptions} RequestOptions */
/** @type {Promise<QqSdkApi> | null} */
let apiPromise = null

// 复用了登录模块的 ESM 包（推荐/歌单接口），动态 import 保持单例。
// 包入口统一交给 lib/qqmusic-package.cjs 做标准解析 + asarUnpack 映射。
/** @returns {Promise<QqSdkApi>} */
function getApi() {
  if (!apiPromise) {
    apiPromise = /** @type {Promise<QqSdkApi>} */ (
      loadQqMusicApi().catch((err) => {
        apiPromise = null
        throw err
      })
    )
  }
  return apiPromise
}

// 把 qqmusic-api-enhanced 的歌曲对象映射为前端统一结构
/** @param {QqSong} s @returns {QqMappedTrack} */
function mapSong(s) {
  const info = s.data || s
  const singer = info.singer || info.singers || []
  const mid = info.mid || s.mid
  return {
    mid,
    title: info.name || info.title || '',
    artist: Array.isArray(singer) ? singer.map((x) => x.name || '').join(' / ') : singer?.name || '',
    album: info.album?.name || '',
    duration: info.interval || 0,
    image: info.album?.mid
      ? `https://y.qq.com/music/photo_new/T002R300x300M000${info.album.mid}.jpg?max_age=2592000`
      : '',
  }
}
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

const MAX_RESPONSE_BYTES = 32 * 1024 * 1024

/**
 * @param {string} url
 * @param {RequestOptions} [options]
 * @returns {Promise<unknown>}
 */
function requestOnce(url, { method = 'GET', headers = {}, body, signal } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false
    /** @type {import('http').ClientRequest | null} */
    let req = null
    const cleanup = () => signal?.removeEventListener('abort', onAbort)
    /**
     * @template T
     * @param {(value: T) => void} fn
     * @param {T} value
     */
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      cleanup()
      fn(value)
    }
    const onAbort = () => {
      try {
        req?.destroy()
      } catch {}
      finish(reject, abortError())
    }
    if (signal?.aborted) {
      finish(reject, abortError())
      return
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    req = https.request(
      url,
      {
        method,
        headers: {
          'User-Agent': UA,
          Referer: 'https://y.qq.com/',
          ...headers,
        },
      },
      (res) => {
        // 403/429/5xx 的 HTML 不能当作 {_raw} 继续往下走，否则调用方会误以为“没有结果”。
        // 这里统一按 HTTP 状态抛错，交给 withSourceRetry 判断是否可重试。
        if ((res.statusCode || 0) >= 400) {
          res.resume()
          const err = /** @type {Error & { statusCode?: number }} */ (
            new Error(`QQ 音源 HTTP ${res.statusCode || 0}`)
          )
          err.statusCode = res.statusCode
          finish(reject, err)
          return
        }
        /** @type {Buffer[]} */
        const chunks = []
        let total = 0
        res.on('data', (c) => {
          if (settled) return
          total += c.length
          if (total > MAX_RESPONSE_BYTES) {
            res.destroy()
            finish(reject, new Error('QQ 音源响应超过 32MB 上限'))
            return
          }
          chunks.push(c)
        })
        res.on('end', () => {
          if (settled) return
          const text = Buffer.concat(chunks).toString('utf8')
          try {
            finish(resolve, JSON.parse(text))
          } catch {
            const err = /** @type {Error & { statusCode?: number }} */ (
              new Error(`QQ 音源响应不是 JSON（HTTP ${res.statusCode || 0}）`)
            )
            err.statusCode = res.statusCode
            finish(reject, err)
          }
        })
        // headers 之后连接出错/被中断时也要 reject，不能等满 12s 超时。
        res.on('error', (err) => finish(reject, err))
        res.on('aborted', () => finish(reject, new Error('QQ 音源响应中断')))
      },
    )
    req.on('error', (err) => finish(reject, err))
    req.setTimeout(12000, () => {
      const err = /** @type {Error & { code?: string }} */ (new Error('QQ 音源请求超时'))
      err.code = 'ETIMEDOUT'
      req.destroy()
      finish(reject, err)
    })
    if (body) req.write(body)
    req.end()
  })
}

/** @param {string} url @param {RequestOptions} [options] */
function request(url, options = {}) {
  return withSourceRetry(() => requestOnce(url, options), {
    attempts: 2,
    baseDelay: 350,
    maxDelay: 1200,
    label: 'qq-http',
    onRetry: (err, attempt) => console.warn('[qqmusic] 请求失败，自动重试', attempt, errorMessage(err)),
  })
}

// QRC 下载接口返回 XML/CDATA，不是 JSON，单独拿原文。
/**
 * @param {string} url
 * @returns {Promise<string>}
 */
function requestTextOnce(url) {
  return new Promise((resolve, reject) => {
    let settled = false
    /**
     * @template T
     * @param {(value: T) => void} fn
     * @param {T} value
     */
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      fn(value)
    }
    const req = https.get(
      url,
      {
        headers: {
          'User-Agent': UA,
          Referer: 'https://y.qq.com/',
          Accept: '*/*',
        },
      },
      (res) => {
        if ((res.statusCode || 0) >= 400) {
          res.resume()
          const err = /** @type {Error & { statusCode?: number }} */ (
            new Error(`QQ 音源 HTTP ${res.statusCode || 0}`)
          )
          err.statusCode = res.statusCode
          finish(reject, err)
          return
        }
        /** @type {Buffer[]} */
        const chunks = []
        let total = 0
        res.on('data', (c) => {
          if (settled) return
          total += c.length
          if (total > MAX_RESPONSE_BYTES) {
            res.destroy()
            finish(reject, new Error('QQ 音源响应超过 32MB 上限'))
            return
          }
          chunks.push(c)
        })
        res.on('end', () => {
          if (!settled) finish(resolve, Buffer.concat(chunks).toString('utf8'))
        })
        res.on('error', (err) => finish(reject, err))
        res.on('aborted', () => finish(reject, new Error('QQ 音源响应中断')))
      },
    )
    req.on('error', (err) => finish(reject, err))
    req.setTimeout(12000, () => {
      const err = /** @type {Error & { code?: string }} */ (new Error('QQ 音源请求超时'))
      err.code = 'ETIMEDOUT'
      req.destroy()
      finish(reject, err)
    })
  })
}

/** @param {string} url */
function requestText(url) {
  return withSourceRetry(() => requestTextOnce(url), {
    attempts: 2,
    baseDelay: 350,
    maxDelay: 1200,
    label: 'qq-http-text',
    onRetry: (err, attempt) => console.warn('[qqmusic] 文本请求失败，自动重试', attempt, errorMessage(err)),
  })
}

// qqmusic-api-enhanced 的 requestCgi 不检查 HTTP 状态，也不重试。
// 所有读取型 CGI 都经过这里：HTTP 408/429/5xx 交给统一重试，业务 code 原样返回。
/**
 * @param {QqSdkApi} api
 * @param {string} module
 * @param {string} method
 * @param {Record<string, unknown>} param
 * @param {RequestOptions} [options]
 * @param {string} [label]
 */
function requestCgi(api, module, method, param, options = {}, label = 'qq-cgi') {
  if (typeof api?.requestCgi !== 'function') throw new Error('当前 QQ 音乐 API 版本不支持 CGI 请求')
  return withSourceRetry(
    async () => {
      const res = await api.requestCgi(module, method, param, options)
      const status = /** @type {{ status?: number }} */ (res).status
      if (Number(status) >= 400) {
        const err = /** @type {Error & { statusCode?: number }} */ (new Error(`QQ CGI HTTP ${status}`))
        err.statusCode = Number(status)
        throw err
      }
      return res
    },
    {
      attempts: 2,
      baseDelay: 350,
      maxDelay: 1200,
      label,
      onRetry: (err, attempt) =>
        console.warn('[qqmusic] CGI 失败，自动重试', label, attempt, errorMessage(err)),
    },
  )
}

// 包内方法（song_url / user_playlist / playlist_track_all）同样可能被单次网络抖动打断。
/**
 * @param {QqSdkApi} api
 * @param {QqPackageMethod} method
 * @param {unknown[]} [args]
 * @param {string} [label]
 */
function callPackage(api, method, args = [], label = 'qq-package') {
  const fn = api[method]
  if (typeof fn !== 'function') throw new Error(`当前 QQ 音乐 API 版本不支持 ${method}`)
  return withSourceRetry(
    async () => {
      const res = await fn(...args)
      const status = /** @type {{ status?: number }} */ (res).status
      if (Number(status) >= 400) {
        const err = /** @type {Error & { statusCode?: number }} */ (new Error(`QQ 接口 HTTP ${status}`))
        err.statusCode = Number(status)
        throw err
      }
      return res
    },
    {
      attempts: 2,
      baseDelay: 350,
      maxDelay: 1200,
      label,
      onRetry: (err, attempt) =>
        console.warn('[qqmusic] 包接口失败，自动重试', label, attempt, errorMessage(err)),
    },
  )
}
module.exports = { getApi, mapSong, request, requestOnce, requestText, requestCgi, callPackage }
