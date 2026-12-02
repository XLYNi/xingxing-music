/*
 * QQ 音乐音源（主进程）
 *
 * 负责搜索、播放地址、歌词与收藏等接口调用。
 * Cookie 由 secure-store 加密后存于 userData/qq-cookie.txt，仅留在本地。
 */
const https = require('https')
const path = require('path')
const { Worker } = require('worker_threads')
const { dataFile } = require('./data-path.cjs')
const secureStore = require('./secure-store.cjs')
const { loadQqMusicApi } = require('./lib/qqmusic-package.cjs')
const { withSourceRetry } = require('./lib/source-retry.cjs')
const { withSearchRequest, abortError } = require('./lib/search-session.cjs')

const COOKIE_PATH = dataFile('qq-cookie.txt')

// 复用了登录模块的 ESM 包（推荐/歌单接口），动态 import 保持单例。
// 包入口统一交给 lib/qqmusic-package.cjs 做标准解析 + asarUnpack 映射。
let apiPromise = null
function getApi() {
  if (!apiPromise) {
    apiPromise = loadQqMusicApi().catch((err) => {
      apiPromise = null
      throw err
    })
  }
  return apiPromise
}

// 把 qqmusic-api-enhanced 的歌曲对象映射为前端统一结构
function mapSong(s) {
  const info = s.data || s
  const singer = info.singer || info.singers || []
  const mid = info.mid || s.mid
  return {
    mid,
    title: info.name || info.title || '',
    artist: Array.isArray(singer) ? singer.map((x) => x.name).join(' / ') : singer?.name || '',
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

// 去掉 cachedCookie 死变量——Cookie 需在扫码登录后实时更新，本就每次读盘，缓存变量赋值后从未被读取，删除以保持代码清晰。
function getCookie() {
  try {
    const raw = secureStore.read(COOKIE_PATH).trim()
    return raw.replace(/^cookie\s*[:：]\s*/i, '').trim()
  } catch {
    return ''
  }
}

// 从 Cookie 解析真实 uin，并计算 g_tk，让扫码登录对取流链路真正生效
function cookieUin() {
  const m = /(?:^|;\s*)uin=(\d+)/.exec(getCookie())
  return m ? m[1] : '0'
}
function gtk() {
  const m = /(?:^|;\s*)p_skey=([^;]+)/.exec(getCookie())
  let hash = 5381
  if (m) for (const c of m[1]) hash += (hash << 5) + c.charCodeAt(0)
  return hash & 0x7fffffff
}

const MAX_RESPONSE_BYTES = 32 * 1024 * 1024

function requestOnce(url, { method = 'GET', headers = {}, body, signal } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false
    let req = null
    const cleanup = () => signal?.removeEventListener('abort', onAbort)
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
          const err = new Error(`QQ 音源 HTTP ${res.statusCode || 0}`)
          err.statusCode = res.statusCode
          finish(reject, err)
          return
        }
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
            const err = new Error(`QQ 音源响应不是 JSON（HTTP ${res.statusCode || 0}）`)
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
      const err = new Error('QQ 音源请求超时')
      err.code = 'ETIMEDOUT'
      req.destroy()
      finish(reject, err)
    })
    if (body) req.write(body)
    req.end()
  })
}

function request(url, options = {}) {
  return withSourceRetry(() => requestOnce(url, options), {
    attempts: 2,
    baseDelay: 350,
    maxDelay: 1200,
    label: 'qq-http',
    onRetry: (err, attempt) => console.warn('[qqmusic] 请求失败，自动重试', attempt, err?.message || err),
  })
}

// QRC 下载接口返回 XML/CDATA，不是 JSON，单独拿原文。
function requestTextOnce(url) {
  return new Promise((resolve, reject) => {
    let settled = false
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
          const err = new Error(`QQ 音源 HTTP ${res.statusCode || 0}`)
          err.statusCode = res.statusCode
          finish(reject, err)
          return
        }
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
      const err = new Error('QQ 音源请求超时')
      err.code = 'ETIMEDOUT'
      req.destroy()
      finish(reject, err)
    })
  })
}

function requestText(url) {
  return withSourceRetry(() => requestTextOnce(url), {
    attempts: 2,
    baseDelay: 350,
    maxDelay: 1200,
    label: 'qq-http-text',
    onRetry: (err, attempt) => console.warn('[qqmusic] 文本请求失败，自动重试', attempt, err?.message || err),
  })
}

// qqmusic-api-enhanced 的 requestCgi 不检查 HTTP 状态，也不重试。
// 所有读取型 CGI 都经过这里：HTTP 408/429/5xx 交给统一重试，业务 code 原样返回。
function requestCgi(api, module, method, param, options = {}, label = 'qq-cgi') {
  if (typeof api?.requestCgi !== 'function') throw new Error('当前 QQ 音乐 API 版本不支持 CGI 请求')
  return withSourceRetry(
    async () => {
      const res = await api.requestCgi(module, method, param, options)
      if (Number(res?.status) >= 400) {
        const err = new Error(`QQ CGI HTTP ${res.status}`)
        err.statusCode = Number(res.status)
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
        console.warn('[qqmusic] CGI 失败，自动重试', label, attempt, err?.message || err),
    },
  )
}

// 包内方法（song_url / user_playlist / playlist_track_all）同样可能被单次网络抖动打断。
function callPackage(api, method, args = [], label = 'qq-package') {
  if (typeof api?.[method] !== 'function') throw new Error(`当前 QQ 音乐 API 版本不支持 ${method}`)
  return withSourceRetry(
    async () => {
      const res = await api[method](...args)
      if (Number(res?.status) >= 400) {
        const err = new Error(`QQ 接口 HTTP ${res.status}`)
        err.statusCode = Number(res.status)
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
        console.warn('[qqmusic] 包接口失败，自动重试', label, attempt, err?.message || err),
    },
  )
}

// 搜索歌曲：返回 [{ mid, title, artist, album, duration, image }]
async function search(keyword, page = 1, count = 20, signal) {
  const url =
    'https://c.y.qq.com/soso/fcgi-bin/client_search_cp?w=' +
    encodeURIComponent(keyword) +
    `&format=json&n=${count}&p=${page}`
  const json = await request(url, { signal })
  const list = json?.data?.song?.list || []
  return list.map((s) => ({
    mid: s.songmid,
    songid: s.songid,
    title: s.songname,
    artist: (s.singer || []).map((x) => x.name).join(' / '),
    album: s.albumname,
    duration: s.interval || 0,
    // albummid 为空时不能拼 URL：会拼出 T002R300x300M000.jpg 这种空 mid 地址，必然 404
    image: s.albummid
      ? `https://y.qq.com/music/photo_new/T002R300x300M000${s.albummid}.jpg?max_age=2592000`
      : '',
  }))
}

// QQ 音乐官方三档：标准（128）/ 高品质（320）/ 无损（FLAC）。
// filename 必须跟 songmid 一起送进 vkey 接口，客户端才会返回对应码率的 purl。
const QQ_QUALITY_FORMATS = {
  standard: { type: '128', prefix: 'M500', ext: '.mp3' },
  high: { type: '320', prefix: 'M800', ext: '.mp3' },
  lossless: { type: 'flac', prefix: 'F000', ext: '.flac' },
}
// 高档位取不到时按官方客户端的做法逐级回退，避免选“无损”直接播不出来。
const QQ_QUALITY_FALLBACK = {
  standard: ['standard'],
  high: ['high', 'standard'],
  lossless: ['lossless', 'high', 'standard'],
}

// 从直链文件名前缀识别实际拿到的档位：M500=128k、M800=320k、F000=FLAC。
// 服务端即使请求高档位也可能只给低档，不能只看请求参数就宣称“无损”。
function detectQQLevel(url) {
  let path = ''
  try {
    path = new URL(url).pathname.toUpperCase()
  } catch {
    path = String(url || '').toUpperCase()
  }
  if (path.includes('/F000')) return 'lossless'
  if (path.includes('/M800')) return 'high'
  if (path.includes('/M500') || path.includes('/C400')) return 'standard'
  return ''
}

// 获取播放地址：优先走 qqmusic-api-enhanced 的 song_url（带官方 filename），失败时回退到项目原有的 musicu.fcg 请求，保证标准档在旧登录态下仍可播放。
async function getPlayUrl(mid, quality = 'standard') {
  // 未知音质不再静默降级成 standard，避免设置页/调用方把错误档位当成已生效。
  if (!QQ_QUALITY_FALLBACK[quality]) return { ok: false, msg: '不支持的 QQ 音质档位：' + quality }
  const guid = String(Math.floor(1000000000 + Math.random() * 9000000000))
  // 登录态用真实 uin / g_tk，未登录回退游客值（保持原有可播放性）
  const cookie = getCookie()
  const uin = cookie ? cookieUin() : '0'
  const token = cookie && uin !== '0' ? String(gtk()) : '5381'
  const chain = QQ_QUALITY_FALLBACK[quality] || QQ_QUALITY_FALLBACK.standard
  const api = await getApi().catch(() => null)
  let lastMsg = ''

  const fromPackage = async (level) => {
    if (!api?.song_url) return null
    const format = QQ_QUALITY_FORMATS[level] || QQ_QUALITY_FORMATS.standard
    try {
      const json = await callPackage(api, 'song_url', [{ id: mid, type: format.type, cookie }], 'qq-song-url')
      const url = json?.body?.urls?.[mid] || json?.body?.data?.[0]?.url || ''
      if (url && !url.includes('RS02')) return url
      lastMsg = json?.body?.raw?.msg || json?.body?.message || lastMsg
    } catch (err) {
      lastMsg = err.message
    }
    return null
  }

  const fromLegacy = async (level) => {
    const format = QQ_QUALITY_FORMATS[level] || QQ_QUALITY_FORMATS.standard
    const data = {
      req_0: {
        module: 'vkey.GetVkeyServer',
        method: 'CgiGetVkey',
        param: {
          guid,
          songmid: [mid],
          songtype: [0],
          // 标准档沿用旧请求（不传 filename）；只有高品质/无损才指定 filename。
          ...(level === 'standard' ? {} : { filename: [`${format.prefix}${mid}${mid}${format.ext}`] }),
          uin,
          loginflag: 1,
          platform: '20',
        },
      },
      comm: { uin: Number(uin) || 0, format: 'json', ct: 24, cv: 0 },
    }
    const qs = new URLSearchParams({
      '-': 'getplaysongvkey',
      g_tk: token,
      loginUin: uin,
      hostUin: '0',
      format: 'json',
      inCharset: 'utf8',
      outCharset: 'utf-8',
      notice: '0',
      platform: 'yqq.json',
      needNewCode: '0',
      data: JSON.stringify(data),
    })
    const headers = {}
    if (cookie) headers.Cookie = cookie
    try {
      const json = await request('https://u.y.qq.com/cgi-bin/musicu.fcg?' + qs.toString(), { headers })
      const info = json?.req_0?.data?.midurlinfo?.[0]
      const purl = info?.purl || ''
      const sips = json?.req_0?.data?.sip || []
      if (!info || !purl || purl.includes('RS02')) {
        lastMsg = json?.req_0?.data?.msg || lastMsg
        return null
      }
      const sip = sips.find((s) => /stream|qqmusic|\.tc\.qq\.com/.test(s)) || sips[0] || ''
      return sip + purl
    } catch (err) {
      lastMsg = err.message
      return null
    }
  }

  for (const level of chain) {
    const url = (await fromPackage(level)) || (await fromLegacy(level))
    if (url) return { ok: true, url, quality: detectQQLevel(url) || level }
  }

  // 只匹配明确的权限/版权失败信号；不能把响应里出现 purl 这类普通字段当成拒因。
  const denied = /fnameHitCache|110\.176|RS02|无版权|not.*available|no.*copyright/i.test(lastMsg || '')
  return {
    ok: false,
    needVip: denied,
    msg: denied
      ? '该歌曲当前账号无播放权限（可能需要 QQ 音乐会员，或受版权/地区限制）'
      : lastMsg || '无法获取播放地址（可能需要登录或该歌曲无版权）',
  }
}

// 获取歌词（LRC 原文 + 翻译，base64 解码）
async function getLyric(mid) {
  const json = await request(
    'https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=' +
      encodeURIComponent(mid) +
      '&format=json&nobase64=0',
  )
  const decode = (s) => {
    if (!s) return ''
    try {
      return Buffer.from(s, 'base64').toString('utf-8')
    } catch {
      return s
    }
  }
  return { lyric: decode(json?.lyric), trans: decode(json?.trans) }
}

// ---------- QQ QRC 逐字歌词：搜索歌曲 → lyric_download.fcg → 解密 → 转 yrc ----------
function qrcKey(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/\s+/g, '')
}
function decodeXml(s) {
  return String(s || '')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
}
// QRC 是 [行首,行时长] 文本(字首,字时长)文本...，字首是绝对毫秒。
// 转成和网易云 yrc 同样的 [行首,行时长](字首,时长,0)文本...，前端只认这一种。
function qrcXmlToYrc(xml) {
  const lm = String(xml || '').match(/LyricContent="([\s\S]*?)"/)
  if (!lm) return ''
  const content = decodeXml(lm[1])
  const out = []
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim()
    const head = line.match(/^\[(\d+),(\d+)\](.*)$/)
    if (!head) continue
    const lineStart = Number(head[1])
    const lineDur = Number(head[2])
    const chars = []
    // 歌词正文本身可能含英文括号。按时间标签的位置切文本，而不是把
    // “非括号字符”当作文本，否则 “(Live)” 这类歌词会被整段吞掉。
    const re = /\((\d+),(\d+)\)/g
    let cursor = 0
    let m
    while ((m = re.exec(head[3]))) {
      const text = head[3].slice(cursor, m.index)
      cursor = re.lastIndex
      if (!text) continue
      const rawStart = Number(m[1])
      const start = rawStart >= lineStart ? rawStart : lineStart + rawStart
      chars.push({ text, start, dur: Number(m[2]) })
    }
    const text = chars
      .map((c) => c.text)
      .join('')
      .trim()
    if (!text) continue
    out.push(`[${lineStart},${lineDur}]` + chars.map((c) => `(${c.start},${c.dur},0)${c.text}`).join(''))
  }
  return out.join('\n')
}

// QRC 解密（DES + inflate）放到一次性 worker 线程，避免长歌词卡住主进程。
// worker 按需创建、unref 不阻止退出；超时直接 terminate，防止病态数据把线程挂死。
function decryptQrcAsync(hex, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'qrc-worker.cjs'))
    worker.unref()
    let settled = false
    const done = (fn, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        void worker.terminate()
      } catch (_) {}
      fn(value)
    }
    const timer = setTimeout(() => done(reject, new Error('QRC 解密超时')), timeoutMs)
    worker.once('message', (msg) => {
      if (msg && msg.ok) done(resolve, String(msg.text || ''))
      else done(reject, new Error((msg && msg.msg) || 'QRC 解密失败'))
    })
    worker.once('error', (err) => done(reject, err))
    worker.once('exit', (code) => {
      if (!settled) done(reject, new Error('QRC worker 退出：' + code))
    })
    try {
      worker.postMessage({ hex: String(hex || '') })
    } catch (err) {
      done(reject, err)
    }
  })
}

async function fetchQrcBySongId(songid) {
  if (!songid) return ''
  const raw = await requestText(
    'https://c.y.qq.com/qqmusic/fcgi-bin/lyric_download.fcg?version=15&miniversion=99&lrctype=4&musicid=' +
      encodeURIComponent(songid),
  )
  const s = raw.indexOf('<![CDATA[')
  const e = raw.indexOf(']]>', s)
  if (s < 0 || e < 0) return ''
  const hex = raw.slice(s + 9, e).trim()
  if (!hex) return ''
  try {
    return qrcXmlToYrc(await decryptQrcAsync(hex))
  } catch (err) {
    console.warn('[qqmusic] QRC 解密失败，退回普通歌词:', err && err.message)
    return ''
  }
}

const qrcLookupCache = new Map()
const QRC_CACHE_TTL = 30 * 60 * 1000
const QRC_CACHE_MAX = 100
// 当前曲目没有逐字轴时（尤其网易云老歌 / 落雪 WY），按歌名+歌手找 QQ QRC。
// 只接受歌名完全相同的候选，避免同名翻唱把节奏带错。
async function getQrcForTrack({ title, artist, duration } = {}) {
  const wanted = qrcKey(title)
  if (!wanted) return { ok: false, msg: '没有歌名' }
  // 同名不同版本（Live/伴奏/不同时长）不能共用一份逐字轴
  // 缓存键带上时长（无时长才退回通用键）。
  const durNum = Number(duration)
  const durKey = Number.isFinite(durNum) && durNum > 0 ? Math.round(durNum) : 0
  const cacheKey = wanted + '|' + qrcKey(artist) + '|' + durKey
  const cached = qrcLookupCache.get(cacheKey)
  // 缓存加 TTL 与容量上限，长会话不会无限增长。
  if (cached?.yrc && Date.now() - cached.at < QRC_CACHE_TTL) return { ...cached, cached: true }
  if (cached) qrcLookupCache.delete(cacheKey)
  const query = [title, String(artist || '').split('/')[0]].filter(Boolean).join(' ')
  const list = await search(query, 1, 20)
  const exact = list.filter((x) => qrcKey(x.title) === wanted && x.songid)
  if (!exact.length) return { ok: false, msg: 'QQ 没有同名歌词' }
  const artistKey = qrcKey(artist)
  const ranked = exact
    .map((x) => ({
      x,
      artistMatch: artistKey && qrcKey(x.artist).includes(artistKey) ? 2 : 0,
      durDiff: duration ? Math.abs(Number(x.duration || 0) - Number(duration)) : 0,
    }))
    .sort((a, b) => b.artistMatch - a.artistMatch || a.durDiff - b.durDiff)
  for (const { x } of ranked) {
    try {
      const yrc = await fetchQrcBySongId(x.songid)
      if (yrc) {
        const hit = {
          ok: true,
          yrc,
          title: x.title,
          artist: x.artist,
          duration: x.duration,
          songid: x.songid,
          at: Date.now(),
        }
        qrcLookupCache.set(cacheKey, hit)
        while (qrcLookupCache.size > QRC_CACHE_MAX) qrcLookupCache.delete(qrcLookupCache.keys().next().value)
        return hit
      }
    } catch (_) {
      /* 换下一个候选 */
    }
  }
  return { ok: false, msg: 'QQ 没有可用的 QRC' }
}

// QQ CGI 的登录态错误码并不统一；只有明确的凭据/登录错误才提示重新登录，网络超时、5xx 等失败必须让前端走重试，而不是把用户引到扫码页。
const QQ_AUTH_CODES = new Set([1000, 1001, 1040, -100, -1000])
function isQqAuthFailure(body = {}) {
  const code = Number(body?.code)
  return (
    QQ_AUTH_CODES.has(code) || /未登录|登录已?失效|请?登录|cookie|uin|auth/i.test(String(body?.msg || ''))
  )
}

// 我的收藏（我喜欢）：QQ 音乐 App 同款官方 CGI（music.srfDissInfo.DissInfo/CgiGetDiss, dirid=201）
// 分页拉全 songlist（每页 30），确保收藏几百首都完整。
// start 让前端两段式：先拉前 100 首"立刻出卡"，剩下的从 start=100 后台补齐。
async function getFavorite(limit = 0, start = 0) {
  const from = Math.max(0, Number(start) || 0)
  const cookie = getCookie()
  if (!cookie) return { ok: false, needLogin: true, msg: '扫码登录后可查看我的收藏' }
  const api = await getApi()
  if (!api.requestCgi) {
    // 兜底：老包走 playlist_track_all
    const uRes = await callPackage(api, 'user_playlist', [{ cookie }], 'qq-user-playlist')
    const playlists = uRes?.body?.data?.v_playlist || []
    if (!playlists.length) return { ok: false, needLogin: true, msg: '未获取到收藏歌单，请重新登录' }
    const fav = playlists.find((p) => p.dirName === '我喜欢') || playlists[0]
    const res = await callPackage(
      api,
      'playlist_track_all',
      [{ id: fav.tid, limit: 1000, offset: from, cookie }],
      'qq-playlist-all',
    )
    const all = res?.body?.songs || []
    const list = limit > 0 ? all.slice(0, limit) : all
    return {
      ok: true,
      name: fav.dirName,
      total: res?.body?.total || fav.songNum || all.length,
      list: list.map(mapSong),
      start: from,
    }
  }
  const req = (songBegin, songNum) =>
    requestCgi(
      api,
      'music.srfDissInfo.DissInfo',
      'CgiGetDiss',
      {
        disstid: 0,
        dirid: 201,
        tag: true,
        song_begin: songBegin,
        song_num: songNum,
        userinfo: true,
        orderlist: true,
      },
      { platform: 'h5', sign: false, cookie, timeout: 10000 },
      `qq-favorite-${songBegin}`,
    )

  const all = []
  let name = '我喜欢'
  let total = 0
  let partial = false
  const PAGE = 100
  // 按 hasmore 继续翻页，只保留 20000 的安全上限，避免异常 hasmore 导致无限循环。
  const maxCount = limit > 0 ? Math.min(limit, 20000) : 20000
  for (let begin = from; begin < from + maxCount; begin += PAGE) {
    let r
    try {
      r = await req(begin, PAGE)
    } catch (err) {
      // 第一页就失败时必须返回失败，不能返回 ok:true + 空列表，
      // 否则用户会以为收藏被清空。网络错误也不能伪装成“登录失效”。
      if (begin === from) {
        return { ok: false, msg: err?.message || '收藏加载失败，请稍后重试' }
      }
      partial = true
      console.warn('[qqmusic] 收藏后续分页失败:', begin, err?.message || err)
      break
    }
    const body = r?.body || {}
    if (body.code !== 0 && begin === from) {
      const auth = isQqAuthFailure(body)
      return {
        ok: false,
        needLogin: auth,
        msg: body.msg || (auth ? '登录态失效，请重新扫码登录' : '收藏加载失败，请稍后重试'),
      }
    }
    if (body.code !== 0) {
      partial = true
      console.warn('[qqmusic] 收藏分页返回业务错误:', begin, body.code, body.msg || '')
      break
    }
    if (begin === from) {
      name = body.dirinfo?.title || '我喜欢'
      total = body.total_song_num || body.dirinfo?.songnum || 0
    }
    const songs = body.songlist || []
    for (const s of songs) if (s && s.mid) all.push(mapSong(s))
    if (!body.hasmore || !songs.length) break
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  const list = limit > 0 ? all.slice(0, limit) : all
  const totalKnown = total > 0
  return {
    ok: true,
    name,
    total: totalKnown ? total : list.length,
    totalKnown,
    list,
    start: from,
    ...(partial ? { partial: true, msg: '部分收藏加载失败，已展示已取到的歌曲' } : {}),
  }
}

// 分批并发拉取分页（小并发 + 短间隔：比纯串行快 3~4 倍，又不触发限流）
// fetchOne(page) 返回 Promise；extract(r) 返回该页曲目数组；返回去重后的曲目数组。
// N-ENDLESS：startPage 让无限流从上次续拉处继续翻页；excludeMids 排除已入队的旧歌，保证续拉拿到的是新的一批，不重复循环同一批。
async function fetchPagesBatched(
  totalPages,
  fetchOne,
  extract,
  batchSize,
  gap,
  startPage = 0,
  excludeMids = [],
) {
  const seen = new Set((Array.isArray(excludeMids) ? excludeMids : []).map(String))
  const list = []
  let failures = 0
  for (let base = 0; base < totalPages; base += batchSize) {
    const jobs = []
    for (let p = base; p < Math.min(base + batchSize, totalPages); p++) {
      jobs.push(
        Promise.resolve()
          .then(() => fetchOne(startPage + p))
          .then(extract)
          .catch((err) => {
            failures += 1
            console.warn('[qqmusic] 分页失败:', startPage + p, err && err.message)
            return []
          }),
      )
    }
    const results = await Promise.all(jobs)
    for (const songs of results) {
      for (const s of songs) {
        const mid = s && (s.mid || s.id)
        if (!mid || seen.has(String(mid))) continue
        seen.add(String(mid))
        list.push(s)
      }
    }
    if (base + batchSize < totalPages) await new Promise((resolve) => setTimeout(resolve, gap))
  }
  // 整批全失败时不能伪装成"这批没歌"；抛错误让上层给出重试提示。
  if (!list.length && failures) throw new Error('分页拉取全部失败，请稍后重试')
  return list
}

// 猜你想听：QQ 音乐官方个性化推荐（雷达 GetRadarSong，无限推荐流）
// 分批并发翻页去重，凑出足够大的不重复推荐池，避免卡片反复循环同几首。
// N-ENDLESS：startPage + excludeMids 让前端在播到队尾时续拉下一批新歌。
async function getGuess(pages = 0, limit = 0, startPage = 0, excludeMids = []) {
  const api = await getApi()
  const cookie = getCookie()
  if (!api.requestCgi) throw new Error('当前 QQ 音乐 API 版本不支持个性化推荐接口')
  // IPC 的 pages 不可信，最多 60 页，避免一次调用把推荐接口翻几百页。
  const totalPages = Math.min(60, Math.max(1, Number(pages) || 20))
  const opt = { platform: 'h5', sign: false, cookie: cookie || undefined, timeout: 10000 }
  const songs = await fetchPagesBatched(
    totalPages,
    (page) =>
      requestCgi(
        api,
        'music.recommend.TrackRelationServer',
        'GetRadarSong',
        { Page: page },
        opt,
        `qq-radar-${page}`,
      ),
    (r) => (r?.body?.VecSongs || []).map((x) => x && x.Track).filter(Boolean),
    3,
    150,
    startPage,
    excludeMids,
  )
  const list = songs.map(mapSong)
  const out = limit > 0 ? list.slice(0, limit) : list
  return {
    ok: true,
    total: out.length,
    list: out,
    source: 'radar',
    startPage,
    nextPage: startPage + totalPages,
  }
}

// 猜你想听（电台版）：QQ 音乐官方「猜你喜欢」电台（id=99，get_radio_track）
// 分批并发翻页去重，凑出足够大的不重复池，避免卡片反复循环同几首。
// N-ENDLESS：startPage + excludeMids 让前端在播到队尾时续拉下一批新歌。
async function getRadioTrack(pages = 0, limit = 0, startPage = 0, excludeMids = []) {
  const api = await getApi()
  const cookie = getCookie()
  if (!api.requestCgi) throw new Error('当前 QQ 音乐 API 版本不支持电台推荐接口')
  // 同上，分页参数统一封顶。
  const totalPages = Math.min(60, Math.max(1, Number(pages) || 20))
  const opt = { platform: 'h5', sign: false, cookie: cookie || undefined, timeout: 10000 }
  const songs = await fetchPagesBatched(
    totalPages,
    (page) =>
      requestCgi(
        api,
        'music.radioProxy.MbTrackRadioSvr',
        'get_radio_track',
        { id: 99, page },
        opt,
        `qq-radio-${page}`,
      ),
    (r) => (r?.body?.tracks || []).filter(Boolean),
    2,
    120,
    startPage,
    excludeMids,
  )
  const list = songs.map(mapSong)
  const out = limit > 0 ? list.slice(0, limit) : list
  return {
    ok: true,
    total: out.length,
    list: out,
    source: 'radio',
    name: '猜你喜欢',
    startPage,
    nextPage: startPage + totalPages,
  }
}

// QQ 音乐官方巅峰榜·热歌榜（topid=26，App 同款官方 CGI）
// 用 music.musicToplist.Toplist/GetDetail 分页取 300 首（含 songId），再用
// music.trackInfo.UniformRuleCtrl/CgiGetTrackInfo 批量换 mid（播放链路需要 mid）。
async function getHot(limit = 0) {
  const api = await getApi()
  const cookie = getCookie()
  if (!api.requestCgi) throw new Error('当前 QQ 音乐 API 版本不支持官方榜单接口')
  const req = (module, method, param, label) =>
    requestCgi(
      api,
      module,
      method,
      param,
      { platform: 'h5', sign: false, cookie: cookie || undefined, timeout: 10000 },
      label,
    )
  // 1) 榜单详情：begin/num 分页，topid=26 共 300 首
  const detail = await req(
    'music.musicToplist.Toplist',
    'GetDetail',
    { topid: 26, begin: 0, num: 300 },
    'qq-hot-detail',
  )
  const d = detail?.body?.data || detail?.body?.GetDetail?.data || detail?.body?.req_0?.data || {}
  const songs = d.song || []
  const title = d.title || '巅峰榜·热歌'
  if (!songs.length) return { ok: false, msg: '榜单数据为空' }
  // 2) 批量把 songId 换成完整曲目（拿 mid / 歌手 / 专辑 / 封面）
  const ids = songs.map((s) => s.songId).filter(Boolean)
  const tracks = []
  let failedBatches = 0
  const BATCH = 60
  for (let i = 0; i < ids.length; i += BATCH) {
    const chunk = ids.slice(i, i + BATCH)
    let info
    try {
      info = await req(
        'music.trackInfo.UniformRuleCtrl',
        'CgiGetTrackInfo',
        { ids: chunk, types: chunk.map(() => 0) },
        `qq-hot-tracks-${i}`,
      )
    } catch (err) {
      failedBatches += 1
      console.warn('[qqmusic] 榜单曲目批次失败:', i, err?.message || err)
      continue
    }
    const v = info?.body?.CgiGetTrackInfo || info?.body?.req_0 || info?.body || {}
    const got = v?.data?.tracks || v?.tracks || []
    for (const t of got) if (t && t.mid) tracks.push(mapSong(t))
    if (i + BATCH < ids.length) await new Promise((resolve) => setTimeout(resolve, 300))
  }
  // 榜单本身可能只有 songId；详情全部失败时不能伪装成“空榜单”。
  if (!tracks.length && ids.length) {
    return { ok: false, msg: '榜单曲目详情获取失败，请稍后重试' }
  }
  const out = limit > 0 ? tracks.slice(0, limit) : tracks
  return {
    ok: true,
    name: title,
    total: tracks.length,
    list: out,
    ...(failedBatches ? { partial: true, failedBatches } : {}),
  }
}

function register(ipcMain) {
  ipcMain.handle('qq-search', async (_e, { keyword, page, count, sessionId } = {}) => {
    try {
      return {
        ok: true,
        list: await withSearchRequest(sessionId, 'qq', (signal) =>
          search(keyword, page || 1, count || 20, signal),
        ),
      }
    } catch (err) {
      return { ok: false, aborted: err.name === 'AbortError', msg: err.message, list: [] }
    }
  })
  ipcMain.handle('qq-playurl', async (_e, { mid, quality } = {}) => {
    try {
      return await getPlayUrl(mid, quality)
    } catch (err) {
      return { ok: false, msg: err.message }
    }
  })
  ipcMain.handle('qq-lyric', async (_e, { mid } = {}) => {
    try {
      return { ok: true, ...(await getLyric(mid)) }
    } catch (err) {
      return { ok: false, msg: err.message }
    }
  })
  ipcMain.handle('qq-qrc', async (_e, { opts } = {}) => {
    try {
      return await getQrcForTrack(opts || {})
    } catch (err) {
      return { ok: false, msg: err.message }
    }
  })
  ipcMain.handle('qq-favorite', async (_e, { limit, start } = {}) => {
    try {
      return await getFavorite(limit || 0, start || 0)
    } catch (err) {
      return { ok: false, msg: err.message }
    }
  })
  ipcMain.handle('qq-guess', async (_e, { pages, limit, startPage, excludeMids } = {}) => {
    try {
      return await getGuess(pages || 0, limit || 0, startPage || 0, excludeMids || [])
    } catch (err) {
      return { ok: false, msg: err.message }
    }
  })
  ipcMain.handle('qq-radio-track', async (_e, { pages, limit, startPage, excludeMids } = {}) => {
    try {
      return await getRadioTrack(pages || 0, limit || 0, startPage || 0, excludeMids || [])
    } catch (err) {
      return { ok: false, msg: err.message }
    }
  })
  ipcMain.handle('qq-hot', async (_e, { limit } = {}) => {
    try {
      return await getHot(limit || 0)
    } catch (err) {
      return { ok: false, msg: err.message }
    }
  })
}

module.exports = {
  register,
  search,
  getPlayUrl,
  getLyric,
  getQrcForTrack,
  getFavorite,
  getGuess,
  getRadioTrack,
  getHot,
}
