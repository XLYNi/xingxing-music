/* 网易云音源 · 请求层：weapi POST 与 eapi 加密，统一超时/429/5xx 重试。 */
const crypto = require('crypto')
const ne = require('./netease-login.cjs')
const { withSourceRetry } = require('./lib/source-retry.cjs')
const { errorMessage } = require('./lib/errors.cjs')

const _post = ne.post
const getCookie = ne.getCookie
const getCsrf = () => {
  const m = /__csrf=([^;]+)/.exec(getCookie())
  return m ? m[1] : ''
}

/**
 * @typedef {{
 *   id?: string | number,
 *   name?: string,
 *   album?: { name?: string, picUrl?: string, blurPicUrl?: string },
 *   al?: { name?: string, picUrl?: string, blurPicUrl?: string },
 *   artists?: Array<string | { name?: string }>,
 *   ar?: Array<string | { name?: string }>,
 *   singer?: Array<string | { name?: string }>,
 *   picUrl?: string,
 *   duration?: number,
 *   dt?: number,
 *   interval?: number,
 *   specialType?: number,
 *   trackCount?: number,
 *   tracks?: NeteaseSong[],
 *   trackIds?: Array<{ id?: string | number }>,
 *   coverImgUrl?: string,
 *   coverUrl?: string,
 *   songInfo?: NeteaseSong,
 *   [field: string]: unknown,
 * }} NeteaseSong
 * @typedef {{
 *   id?: string | number,
 *   name?: string,
 *   specialType?: number,
 *   trackCount?: number,
 *   tracks?: NeteaseSong[],
 *   trackIds?: Array<{ id?: string | number }>,
 *   coverImgUrl?: string,
 *   coverUrl?: string,
 * }} NeteasePlaylist
 * @typedef {{
 *   mid: string,
 *   title: string,
 *   artist: string,
 *   album: string,
 *   duration: number,
 *   image: string,
 * }} NeteaseTrack
 * @typedef {{
 *   code?: number,
 *   msg?: string,
 *   result?: { songs?: NeteaseSong[], songCount?: number },
 *   data?: NeteaseSong[] & { dailySongs?: NeteaseSong[] },
 *   songs?: NeteaseSong[],
 *   playlist?: NeteasePlaylist[] | NeteasePlaylist,
 *   recommend?: NeteasePlaylist[],
 *   profile?: { userId?: string | number },
 *   account?: { id?: string | number },
 *   yrc?: { lyric?: string },
 *   lrc?: { lyric?: string },
 *   tlyric?: { lyric?: string },
 * }} NeteaseResponse
 * @typedef {{
 *   ok: boolean,
 *   list?: NeteaseTrack[],
 *   total?: number,
 *   msg?: string,
 *   needLogin?: boolean,
 *   source?: string,
 *   partial?: boolean,
 *   playableCount?: number,
 *   playlist?: { id?: string | number, name?: string, cover?: string },
 *   lyric?: string,
 *   trans?: string,
 *   yrc?: string,
 *   name?: string,
 *   totalKnown?: boolean,
 * }} NeteaseResult
 * @typedef {{
 *   id?: string | number,
 *   url?: string,
 *   code?: number,
 *   type?: string,
 *   br?: number,
 *   size?: number,
 *   level?: string,
 *   freeTrialInfo?: { start?: number, end?: number } | null,
 * }} NeteasePlayItem
 * @typedef {{
 *   ok: boolean,
 *   url?: string,
 *   quality?: string,
 *   size?: number,
 *   bitrate?: number,
 *   format?: string,
 *   preview?: boolean,
 *   trialStartSec?: number,
 *   trialEndSec?: number,
 *   msg?: string,
 * }} NeteasePlayResult
 */

// weapi POST（返回已解析 json）—— 必须传登录 cookie，否则是游客身份
// 响应若轮换 __csrf，先并回 cookie，再让下一次请求使用新值。
// 网络超时/429/5xx 只重试一次；业务 code（版权、未登录等）立即返回，不重复打上游。
const post =
  /** @type {(pathname: string, data: Record<string, unknown>, signal?: AbortSignal | null) => Promise<NeteaseResponse>} */ (
    async (pathname, data, signal) =>
      withSourceRetry(
        async () => {
          // 每次尝试都重新读 __csrf：第一次请求可能已把它轮换掉，重试不能继续用旧值。
          const res = await _post(pathname, { ...data, csrf_token: getCsrf() }, getCookie(), signal)
          const payload = /** @type {{ setCookie?: unknown, json?: NeteaseResponse }} */ (res)
          if (Array.isArray(payload.setCookie) && payload.setCookie.length) {
            await ne.mergeFromSetCookie(payload.setCookie)
          }
          if (payload.json?.code === -1 && /响应解析失败/i.test(String(payload.json?.msg || ''))) {
            throw new Error('网易云响应不是合法 JSON')
          }
          return /** @type {NeteaseResponse} */ (payload.json || {})
        },
        {
          attempts: 2,
          baseDelay: 350,
          maxDelay: 1200,
          label: `netease-${pathname}`,
          onRetry: (err, attempt) =>
            console.warn('[netease] 请求失败，自动重试', pathname, attempt, errorMessage(err)),
        },
      )
  )

// eapi POST（心动模式等 /api 接口需要）：AES-ECB(key='e82ckenh8dichen8')
const EAPI_KEY = 'e82ckenh8dichen8'
/**
 * @param {string} pathname
 * @param {Record<string, unknown> | string} obj
 * @returns {string}
 */
function eapiBody(pathname, obj) {
  const text = typeof obj === 'object' ? JSON.stringify(obj) : String(obj)
  const digest = crypto.createHash('md5').update(`nobody${pathname}use${text}md5forencrypt`).digest('hex')
  const data = `${pathname}-36cd479b6b5-${text}-36cd479b6b5-${digest}`
  const cipher = crypto.createCipheriv('aes-128-ecb', Buffer.from(EAPI_KEY), null)
  return new URLSearchParams({
    params: Buffer.concat([cipher.update(data, 'utf8'), cipher.final()]).toString('hex'),
  }).toString()
}
/**
 * @param {string} pathname
 * @param {Record<string, unknown> | string} obj
 * @returns {Promise<NeteaseResponse>}
 */
function postEapiOnce(pathname, obj) {
  const body = eapiBody(pathname, obj)
  return new Promise((resolve, reject) => {
    let settled = false
    /**
     * @template T
     * @param {(value: T) => void} fn
     * @param {T} value
     */
    const done = (fn, value) => {
      if (settled) return
      settled = true
      fn(value)
    }
    const req = require('https').request(
      {
        hostname: 'music.163.com',
        port: 443,
        path: '/eapi' + pathname,
        method: 'POST',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
          Referer: 'https://music.163.com/',
          Origin: 'https://music.163.com',
          'Content-Type': 'application/x-www-form-urlencoded',
          'Content-Length': Buffer.byteLength(body),
          Cookie: getCookie(),
        },
      },
      (res) => {
        let d = ''
        let tooLarge = false
        res.setEncoding('utf8')
        res.on('data', (chunk) => {
          if (tooLarge) return
          if (d.length + chunk.length > 2 * 1024 * 1024) {
            tooLarge = true
            try {
              res.destroy()
            } catch {}
            done(reject, new Error('eapi 响应体超过 2MB 上限'))
            return
          }
          d += chunk
        })
        res.on('end', () => {
          if (tooLarge) return
          if (res.statusCode !== 200) {
            done(reject, new Error('eapi HTTP ' + (res.statusCode || 'unknown')))
            return
          }
          try {
            done(resolve, /** @type {NeteaseResponse} */ (JSON.parse(d)))
          } catch {
            done(reject, new Error('eapi 响应不是合法 JSON: ' + d.slice(0, 120)))
          }
        })
      },
    )
    req.on('error', (e) => done(reject, e))
    req.setTimeout(12000, () => {
      req.destroy()
      done(reject, new Error('eapi timeout'))
    })
    req.write(body)
    req.end()
  })
}

/**
 * @param {string} pathname
 * @param {Record<string, unknown> | string} obj
 * @returns {Promise<NeteaseResponse>}
 */
function postEapi(pathname, obj) {
  return withSourceRetry(() => postEapiOnce(pathname, obj), {
    attempts: 2,
    baseDelay: 350,
    maxDelay: 1200,
    label: `netease-eapi-${pathname}`,
    onRetry: (err, attempt) =>
      console.warn('[netease] eapi 请求失败，自动重试', pathname, attempt, errorMessage(err)),
  })
}
module.exports = { post, postEapi }
