/*
 * 网易云音乐官方音源（主进程）
 *
 * 复用 netease-login.cjs 的 weapi 加密与扫码登录态，直连官方接口：
 * - 搜索：/weapi/search/get
 * - 播放地址：/weapi/song/enhance/player/url/v1
 * - 歌词：/weapi/song/lyric
 * - 收藏：/weapi/user/playlist、/weapi/v3/playlist/detail
 * - 心动模式：/eapi/api/playmode/intelligence/list（eapi 加密）
 * - 私人漫游：/weapi/v1/radio/get（每次 1 首，反复拉取去重成池）
 * - 私人雷达：/weapi/v3/discovery/recommend/songs
 */
const crypto = require('crypto')
const https = require('https')
const ne = require('./netease-login.cjs')
const { withSourceRetry } = require('./lib/source-retry.cjs')
const { withSearchRequest } = require('./lib/search-session.cjs')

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

/** @param {unknown} err @returns {string} */
function neteaseErrorMessage(err) {
  if (err instanceof Error) return err.message
  if (err && typeof err === 'object') {
    const message = /** @type {{ message?: unknown }} */ (err).message
    if (message) return String(message)
  }
  return String(err || '')
}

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
            console.warn('[netease] 请求失败，自动重试', pathname, attempt, neteaseErrorMessage(err)),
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
      console.warn('[netease] eapi 请求失败，自动重试', pathname, attempt, neteaseErrorMessage(err)),
  })
}

// 统一的曲目映射（前端 toOnlineTrack 用 source='netease' 分支识别）
/**
 * @param {NeteaseSong | null | undefined} s
 * @returns {NeteaseTrack | null}
 */
function mapSong(s) {
  if (!s) return null
  const id = s.id
  // 网易云不同接口的曲目结构不统一：旧接口用 album/artists/duration，v3/v6 推荐与歌单接口用 al/ar/dt；只认前者会让封面和专辑整片为空。
  const album = (s.album && typeof s.album === 'object' ? s.album : null) || s.al || {}
  const artists = s.artists || s.ar || s.singer || []
  const pic = album.picUrl || album.blurPicUrl || s.picUrl || ''
  const duration = s.duration
    ? Math.round(s.duration / 1000)
    : s.dt
      ? Math.round(s.dt / 1000)
      : s.interval || 0
  return {
    mid: String(id),
    title: s.name || '',
    artist: (Array.isArray(artists) ? artists : [])
      .map((x) => (typeof x === 'string' ? x : x.name || ''))
      .join(' / '),
    album: album.name || '',
    duration,
    image: pic ? pic.replace(/^http:/, 'https:') : '',
  }
}

// ---------- 基础：搜索 / 播放 / 歌词 ----------
/**
 * @param {string} keyword
 * @param {number} [count]
 * @param {number} [offset]
 * @param {AbortSignal | null} [signal]
 * @returns {Promise<NeteaseResult>}
 */
async function search(keyword, count = 30, offset = 0, signal) {
  const q = String(keyword || '').trim()
  const start = Math.max(0, Math.floor(Number(offset) || 0))
  if (!q) return { ok: true, total: 0, list: [] }
  // 旧 /weapi/search/get 只回 album.picId、不回 picUrl，搜索结果会整片没有封面
  // 新版 cloudsearch 返回 al/ar/dt（含 al.picUrl），优先走它，失败或空结果再回落旧接口。
  /** @type {NeteaseResponse | null} */
  let j = null
  try {
    j = await post(
      '/weapi/cloudsearch/get/web',
      {
        s: q,
        type: 1,
        offset: start,
        limit: count || 30,
        total: true,
      },
      signal,
    )
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') throw err
    j = null
  }
  if (!(j?.code === 200 && Array.isArray(j.result?.songs) && j.result.songs.length)) {
    j = await post(
      '/weapi/search/get',
      {
        s: q,
        type: 1,
        offset: start,
        limit: count || 30,
        total: true,
      },
      signal,
    )
  }
  if (j.code !== 200) return { ok: false, msg: j.msg || '搜索失败 ' + j.code, list: [] }
  const songs = j.result?.songs || []
  let list = /** @type {NeteaseTrack[]} */ (songs.map(mapSong).filter(Boolean))
  // 旧接口只能给到 picId，无法直接拼 CDN 地址；用一次批量详情补齐缺失封面。
  const missingIds = list.filter((t) => !t.image).map((t) => t.mid)
  if (missingIds.length) {
    const details = await getSongsByIds(missingIds, null, signal)
    /** @type {Map<string, NeteaseTrack>} */
    const coverById = new Map()
    for (const s of details) {
      const mapped = mapSong(s)
      if (mapped?.image) coverById.set(String(s.id), mapped)
    }
    list = list.map((t) => (t.image ? t : { ...t, image: coverById.get(t.mid)?.image || '' }))
  }
  return { ok: true, total: j.result?.songCount || songs.length, list }
}

// 查询一批歌曲的可播放状态（一次批量请求，0.1s 级）→ 返回有源的 id 集合
// 用于推荐池过滤：官方 dailySongs/radio 里常混入版权限制(code=-110)的歌，不过滤的话卡片随机到这些歌就会「暂无可播放音源」。
// 推荐链路会反复过滤同一批歌，2 分钟缓存避免每次心跳/雷达/漫游都多打一轮上游。
const PLAYABLE_CACHE_TTL = 2 * 60 * 1000
const PLAYABLE_CACHE_MAX = 500
/** @type {Map<string, { ok: boolean, at: number }>} */
const playableCache = new Map()

/**
 * @param {unknown} ids
 * @returns {Promise<Set<string>>}
 */
async function playableIds(ids) {
  const valid = [...new Set((Array.isArray(ids) ? ids : []).map(String).filter(Boolean))]
  if (!valid.length) return new Set()
  const ok = new Set()
  /** @type {string[]} */
  const missing = []
  const now = Date.now()
  for (const id of valid) {
    const hit = playableCache.get(id)
    if (hit && now - hit.at < PLAYABLE_CACHE_TTL) {
      if (hit.ok) ok.add(id)
      continue
    }
    if (hit) playableCache.delete(id)
    missing.push(id)
  }
  // 分批，避免 URL 过长
  for (let i = 0; i < missing.length; i += 100) {
    const chunk = missing.slice(i, i + 100)
    try {
      const j = await post('/weapi/song/enhance/player/url/v1', {
        ids: chunk,
        level: 'standard',
        encodeType: 'aac',
      })
      for (const it of j.data || []) {
        const id = String(it.id)
        const playable = it.code === 200 && Boolean(it.url)
        playableCache.set(id, { ok: playable, at: Date.now() })
        if (playable) ok.add(id)
      }
    } catch {
      /* 单批失败不影响其它批；失败批次不写缓存，下一轮还会再试 */
    }
  }
  while (playableCache.size > PLAYABLE_CACHE_MAX) {
    const oldest = playableCache.keys().next().value
    if (!oldest) break
    playableCache.delete(oldest)
  }
  return ok
}

// 过滤推荐池，剔除无版权/无音源的歌曲；全被过滤时保留原列表避免空卡片
/**
 * @param {NeteaseResult} result
 * @returns {Promise<NeteaseResult>}
 */
async function filterPlayable(result) {
  if (!result?.ok || !Array.isArray(result.list) || !result.list.length) return result
  const ok = await playableIds(result.list.map((t) => t.mid))
  const kept = result.list.filter((t) => ok.has(String(t.mid)))
  if (!kept.length) return { ...result, playableCount: 0 } // 保守：宁可保留也无把卡片清空
  // 不要把原始 total 改写成过滤后的条数——卡片总量会和真实榜单/歌单数量对不上。
  // 另给 playableCount 供调用方按需展示。
  return { ...result, list: kept, playableCount: kept.length }
}

// 网易云官方档位：标准 / 较高 / 极高 / 无损。高档位无版权或账号权限不足时逐级回退。
const NETEASE_QUALITY_FALLBACK = {
  standard: ['standard'],
  higher: ['higher', 'standard'],
  exhigh: ['exhigh', 'higher', 'standard'],
  lossless: ['lossless', 'exhigh', 'higher', 'standard'],
}

// 服务端 level 字段并不可信：实测请求 lossless 也会返回 mp3/320k。
// 按真实容器和码率识别，避免把 320k MP3 冒充成无损。
/**
 * @param {unknown} item
 * @returns {string}
 */
function actualNeteaseLevel(item) {
  const row = /** @type {{ type?: unknown, br?: unknown }} */ (item || {})
  const type = String(row.type || '').toLowerCase()
  const br = Number(row.br) || 0
  if (type === 'flac' || type === 'alac' || br >= 500000) return 'lossless'
  if (br >= 256000) return 'exhigh'
  if (br >= 128000) return 'higher'
  return 'standard'
}

// 网易直链的 authSecret 兼容层。上游直链带该签名时第三方 CDN 会 403，去掉这一个参数仍保留其余签名；兼容策略集中在这里，便于测试和以后回退。
/**
 * @param {unknown} raw
 * @returns {{ url: string, strippedAuthSecret: boolean }}
 */
function normalizePlayUrl(raw) {
  const text = String(raw || '')
  try {
    const u = new URL(text)
    const strippedAuthSecret = u.searchParams.has('authSecret')
    if (strippedAuthSecret) u.searchParams.delete('authSecret')
    const secure = u.toString().replace(/^http:/, 'https:')
    return { url: secure, strippedAuthSecret }
  } catch {
    return { url: text.replace(/^http:/, 'https:'), strippedAuthSecret: false }
  }
}

/**
 * @param {string} id
 * @param {string} [quality]
 * @returns {Promise<NeteasePlayResult>}
 */
async function getPlayUrl(id, quality = 'exhigh') {
  /** @type {NeteasePlayItem | null} */
  let item = null
  let lastMsg = ''
  // 音质档位必须显式存在，未知值不再静默降级成 exhigh。
  const chain = /** @type {Record<string, string[]>} */ (NETEASE_QUALITY_FALLBACK)[quality]
  if (!chain) return { ok: false, msg: `不支持的网易云音质档位：${quality}` }
  for (const level of chain) {
    const j = await post('/weapi/song/enhance/player/url/v1', {
      ids: [String(id)],
      level,
      encodeType: level === 'lossless' ? 'flac' : 'aac',
    })
    if (j.code !== 200) {
      lastMsg = j.msg || '获取播放链接失败 ' + j.code
      continue
    }
    item = j.data?.[0] || null
    if (item && item.code === 200 && item.url) {
      item.level = actualNeteaseLevel(item)
      break
    }
    item = null
    lastMsg = '该歌曲暂无可播放音源'
  }
  if (!item || !item.url) return { ok: false, msg: lastMsg || '该歌曲暂无可播放音源' }
  // 网易云新版直链带 authSecret 签名，第三方客户端请求 CDN 会被拒（403 Tengine）。
  // 实测去掉该参数后同一链接可正常 206 播放，其余签名参数保留即可。
  const normalized = normalizePlayUrl(item.url)
  // size/br/type 是同一响应里就有的字段：音质菜单直接用它显示每档体积，不必再 HEAD 一次。
  // freeTrialInfo 表示上游只给了试听段；直接网易入口仍按自身权益播放，
  // 落雪聚合会在 playback.cjs 里据此拒绝试听、继续找完整源。
  const trial = item.freeTrialInfo && typeof item.freeTrialInfo === 'object' ? item.freeTrialInfo : null
  return {
    ok: true,
    url: normalized.url,
    quality: item.level,
    size: Number(item.size) || 0,
    bitrate: Number(item.br) || 0,
    format: String(item.type || ''),
    preview: Boolean(trial),
    ...(trial
      ? {
          trialStartSec: Number(trial.start) || 0,
          trialEndSec: Number(trial.end) || 0,
        }
      : {}),
  }
}

/**
 * @param {string} id
 * @returns {Promise<NeteaseResult>}
 */
async function getLyric(id) {
  const j = await post('/weapi/song/lyric', { id: String(id), lv: 1, kv: 1, tv: -1, yv: 1 })
  if (j.code !== 200) return { ok: false, msg: '歌词获取失败' }
  // yrc 是逐字时间轴：每行 [行开始,行时长] + (字开始,字时长,标记)字。
  // weapi 不透传时再走一次公开 lyric 接口；两路都失败就退回普通 LRC。
  let yrc = j.yrc?.lyric || ''
  if (!yrc) {
    try {
      yrc = await fetchYrc(id)
    } catch {
      /* 逐字歌词不可用不影响 LRC */
    }
  }
  return { ok: true, lyric: j.lrc?.lyric || '', trans: j.tlyric?.lyric || '', yrc }
}

// 公开 lyric 接口拿 yrc。只用于 karaoke 逐字时间轴，失败就静默退回 LRC。
/**
 * @param {string} id
 * @returns {Promise<string>}
 */
function fetchYrc(id) {
  return new Promise((resolve) => {
    const url =
      'https://music.163.com/api/song/lyric?id=' + encodeURIComponent(String(id)) + '&lv=-1&kv=-1&tv=-1&yv=1'
    const req = https.get(
      url,
      {
        headers: {
          Referer: 'https://music.163.com/',
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
        },
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume()
          resolve('')
          return
        }
        let body = ''
        let bytes = 0
        const max = 2 * 1024 * 1024
        res.setEncoding('utf8')
        res.on('data', (chunk) => {
          // 按 UTF-8 字节计数；中文字符的 string.length 远小于真实字节数。
          bytes += Buffer.byteLength(chunk, 'utf8')
          if (bytes > max) {
            body = ''
            try {
              res.destroy()
            } catch {}
            resolve('')
            return
          }
          body += chunk
        })
        res.on('end', () => {
          if (!body) {
            resolve('')
            return
          }
          try {
            resolve(/** @type {{ yrc?: { lyric?: string } }} */ (JSON.parse(body)).yrc?.lyric || '')
          } catch {
            resolve('')
          }
        })
      },
    )
    req.on('error', () => resolve(''))
    req.setTimeout(8000, () => {
      req.destroy()
      resolve('')
    })
  })
}

// ---------- 用户：我的收藏（我喜欢的音乐） ----------
// 收藏、心动、雷达会连续调用账号接口；5 分钟内复用同一个 uid，避免一次发现页加载把 /nuser/account/get 重复打三四遍。
const USER_ID_TTL = 5 * 60 * 1000
let userIdCache = { key: '', id: '', at: 0 }

function loginIdentity() {
  const m = /MUSIC_U=([^;]+)/.exec(getCookie())
  return m ? m[1] : ''
}

/** @returns {Promise<string>} */
async function getUserId() {
  const key = loginIdentity()
  if (key && userIdCache.key === key && userIdCache.id && Date.now() - userIdCache.at < USER_ID_TTL) {
    return userIdCache.id
  }
  // 从账号接口取 uid（profile 为空时回落到 cookie 内 userid 字段）
  const j = await post('/weapi/w/nuser/account/get', {})
  const uid = j.profile?.userId || j.account?.id
  if (uid) {
    if (key) userIdCache = { key, id: String(uid), at: Date.now() }
    return String(uid)
  }
  const m = /userid=(\d+)/i.exec(getCookie())
  return m ? m[1] : ''
}

/**
 * @param {number} [limit]
 * @returns {Promise<NeteaseResult>}
 */
async function getFavorite(limit = 0) {
  if (!ne.hasCookie()) return { ok: false, needLogin: true, msg: '扫码登录后可查看我的收藏' }
  const uid = await getUserId()
  if (!uid) return { ok: false, needLogin: true, msg: '未获取到登录用户，请重新登录' }
  const pl = await post('/weapi/user/playlist', { uid, limit: 100, offset: 0 })
  const playlists = Array.isArray(pl.playlist) ? pl.playlist : []
  const fav = playlists.find((p) => p.specialType === 5) || playlists[0]
  if (!fav) return { ok: false, msg: '未找到「我喜欢的音乐」歌单' }
  // 不再用一个 n=100000 的巨型请求拉全量。按 500 一页取到用户上限，每页都带上 s（offset）；超过 20000 首时截断，避免单次 IPC 返回过大。
  const want = limit > 0 ? Math.min(limit, 20000) : 20000
  /** @type {NeteaseSong[]} */
  const songs = []
  /** @type {Array<{ id?: string | number }>} */
  const trackIds = []
  let total = 0
  for (let offset = 0; offset < want; offset += 500) {
    const d = await post('/weapi/v3/playlist/detail', {
      id: fav.id,
      n: Math.min(500, want - offset),
      s: offset,
    })
    const detail = Array.isArray(d.playlist) ? d.playlist[0] : d.playlist
    const page = detail?.tracks || []
    const ids = detail?.trackIds || []
    if (detail?.trackCount) total = detail.trackCount
    if (page.length) songs.push(...page)
    if (ids.length) trackIds.push(...ids)
    if (!page.length && !ids.length) break
    if (total && offset + 500 >= total) break
    // 收藏很大时逐页拉取；留一点间隔，避免连续 500 条请求触发上游限流。
    if (offset + 500 < want) await new Promise((resolve) => setTimeout(resolve, 150))
  }
  // 若 detail 只给了 trackIds 没给 tracks，则按 id 批量取详情
  /** @type {{ failedPages: number }} */
  const detailStats = { failedPages: 0 }
  if (!songs.length && trackIds.length) {
    songs.push(
      ...(await getSongsByIds(
        trackIds
          .slice(0, want)
          .map((x) => x.id)
          .filter((id) => id !== undefined),
        detailStats,
      )),
    )
  }
  // 分页/详情补取可能产生重复曲目，按 song.id 去重后再截断。
  const seenSongs = new Set()
  /** @type {NeteaseSong[]} */
  const uniqueSongs = []
  for (const song of songs) {
    const id = String(song && song.id ? song.id : '')
    if (!id || seenSongs.has(id)) continue
    seenSongs.add(id)
    uniqueSongs.push(song)
  }
  const out = limit > 0 ? uniqueSongs.slice(0, limit) : uniqueSongs
  return {
    ok: true,
    name: fav.name || '我喜欢的音乐',
    total: total || uniqueSongs.length,
    totalKnown: total > 0,
    list: /** @type {NeteaseTrack[]} */ (out.map(mapSong).filter(Boolean)),
    ...(detailStats.failedPages
      ? { partial: true, failedPages: detailStats.failedPages, msg: '部分歌曲详情加载失败' }
      : {}),
  }
}

// 按 id 批量取歌曲详情（每次 limit 个，规避过长）
/**
 * @param {Array<string | number>} ids
 * @param {{ failedPages?: number } | null} [stats]
 * @param {AbortSignal | null} [signal]
 * @returns {Promise<NeteaseSong[]>}
 */
async function getSongsByIds(ids, stats = null, signal) {
  /** @type {NeteaseSong[]} */
  const out = []
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500)
    try {
      const j = await post(
        '/weapi/v3/song/detail',
        {
          c: JSON.stringify(chunk.map((id) => ({ id }))),
        },
        signal,
      )
      out.push(...(j.songs || []))
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') throw err
      // 记录失败批次，调用方（收藏）需要据此标记 partial。
      if (stats) stats.failedPages = (stats.failedPages || 0) + 1
    }
  }
  return out
}

// ---------- 心动模式 ----------
// N-ORIGINAL：原版心动模式「重点关注开启时正在播放的那首」——前端把当前播放曲 id 作为
// seedId 传入，用它作为 songId/startMusicId；没有 seed（未播放/非网易云曲）才退回红心第一首。
/**
 * @param {number} [count]
 * @param {string} [inputSeedId]
 * @returns {Promise<NeteaseResult>}
 */
async function getHeartbeat(count = 100, inputSeedId = '') {
  if (!ne.hasCookie()) return { ok: false, needLogin: true, msg: '心动模式需要登录' }
  // 需要红心歌单 id + 一首 seed；无红心歌时退回私人漫游
  let favId = ''
  let fallbackSeed = ''
  try {
    const uid = await getUserId()
    const pl = await post('/weapi/user/playlist', { uid, limit: 100, offset: 0 })
    const playlists = Array.isArray(pl.playlist) ? pl.playlist : []
    const fav = playlists.find((p) => p.specialType === 5)
    if (fav) {
      favId = String(fav.id || '')
      const d = await post('/weapi/v3/playlist/detail', { id: fav.id, n: 10, s: 0 })
      const detail = Array.isArray(d.playlist) ? d.playlist[0] : d.playlist
      fallbackSeed = String(detail?.tracks?.[0]?.id || detail?.trackIds?.[0]?.id || '')
    }
  } catch {
    /* 下面回落 */
  }
  // 优先用当前播放曲作 seed，其次红心第一首
  const seedId = String(inputSeedId || '') || fallbackSeed
  if (!favId || !seedId) {
    const fb = await getRoaming(30)
    return { ...fb, source: 'roaming-fallback' }
  }
  const j = await postEapi('/api/playmode/intelligence/list', {
    songId: seedId,
    playlistId: favId,
    type: 'fromPlayOne',
    startMusicId: seedId,
    count: count || 100,
  })
  if (j.code !== 200 || !Array.isArray(j.data)) return { ok: false, msg: '心动模式获取失败' }
  // 部分推荐项只有 id 没有 songInfo.name（版权/下架），过滤掉避免显示空白卡片
  const songs = (j.data || []).map((x) => x.songInfo || x).filter((s) => s && s.name)
  return await filterPlayable({
    ok: true,
    total: songs.length,
    list: /** @type {NeteaseTrack[]} */ (songs.map(mapSong).filter(Boolean)),
    source: 'heartbeat',
  })
}

// ---------- 私人漫游（私人 FM）----------
// N-ORIGINAL：支持 excludeIds 去重续拉——前端把已听过的 id 传进来，保证无限流里不重复循环。
/**
 * @param {number} [pulls]
 * @param {unknown[]} [excludeIds]
 * @returns {Promise<NeteaseResult>}
 */
async function getRoaming(pulls = 20, excludeIds = []) {
  if (!ne.hasCookie()) return { ok: false, needLogin: true, msg: '私人漫游需要登录' }
  const seen = new Set((Array.isArray(excludeIds) ? excludeIds : []).map(String))
  /** @type {NeteaseTrack[]} */
  const list = []
  let failed = false
  // 漫游是无限流的一页来源，pulls 必须硬上限，避免渲染层传入巨大值把主进程拖死。
  const pullCount = Math.min(60, Math.max(1, Number(pulls) || 20))
  // 每次 radio/get 都是一次独立的随机抽歌（没有游标），可以并发拉取后再去重。
  // 串行 20 次加每次 120ms 间隔实测 6.7s；改为 3 路并发后约为原来的 1/3。
  const CONCURRENCY = 3
  const perWorker = Math.ceil(pullCount / CONCURRENCY)
  const worker = async () => {
    for (let i = 0; i < perWorker; i++) {
      /** @type {NeteaseResponse | undefined} */
      let j
      try {
        j = await post('/weapi/v1/radio/get', {})
      } catch (err) {
        failed = true
        console.warn('[netease] 漫游单次拉取失败:', neteaseErrorMessage(err))
        return
      }
      if (j.code !== 200 || !j.data?.length) return
      for (const s of j.data) {
        const id = s.id
        if (!id || seen.has(String(id))) continue
        seen.add(String(id))
        const m = mapSong(s)
        if (m) list.push(m)
      }
      await new Promise((r) => setTimeout(r, 100))
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))
  // 一次都没拉到且确实发生过网络失败时，不能返回 ok:true + 空列表让卡片显示“没歌”。
  if (!list.length && failed) return { ok: false, msg: '私人漫游加载失败，请稍后重试', list: [] }
  /** @type {NeteaseResult} */
  const result = await filterPlayable({ ok: true, total: list.length, list, source: 'roaming' })
  return failed ? { ...result, partial: true } : result
}

// ---------- 私人雷达（每日个性化歌单）----------
// N-ORIGINAL：原版私人雷达是一个「每日更新的个性化歌单」（专属封面/歌单名，可点进列表），不是每日推荐歌曲列表。先从 recommend/resource 找雷达歌单（specialType=201），
// 再取详情。
/** @returns {Promise<NeteaseResult>} */
async function getRadar() {
  if (!ne.hasCookie()) return { ok: false, needLogin: true, msg: '私人雷达需要登录' }
  /** @type {NeteasePlaylist | null} */
  let radarPl = null
  try {
    const r = await post('/weapi/v1/discovery/recommend/resource', {})
    const list = r?.recommend || []
    // 雷达歌单：specialType===201 或名称含「私人雷达」；找不到则退回第一个推荐歌单
    radarPl =
      list.find((p) => p.specialType === 201) ||
      list.find((p) => /私人雷达/.test(p.name || '')) ||
      list[0] ||
      null
  } catch {
    /* 下面回落每日推荐 */
  }
  if (radarPl?.id) {
    try {
      const d = await post('/weapi/v3/playlist/detail', { id: radarPl.id, n: 100, s: 0 })
      const raw = d?.playlist
      const pl = /** @type {NeteasePlaylist} */ (Array.isArray(raw) ? raw[0] || {} : raw || {})
      const songs = pl?.tracks || []
      if (songs.length) {
        return await filterPlayable({
          ok: true,
          total: pl.trackCount || songs.length,
          list: /** @type {NeteaseTrack[]} */ (songs.map(mapSong).filter(Boolean)),
          source: 'radar-playlist',
          playlist: {
            id: radarPl.id,
            name: pl.name || radarPl.name || '私人雷达',
            cover: pl.coverImgUrl || radarPl.coverUrl || '',
          },
        })
      }
    } catch {
      /* 详情失败回落每日推荐 */
    }
  }
  // 回落：每日推荐歌曲（保留旧行为）
  const j = await post('/weapi/v3/discovery/recommend/songs', {})
  if (j.code !== 200) return { ok: false, msg: '私人雷达获取失败' }
  const songs = j.data?.dailySongs || []
  return await filterPlayable({
    ok: true,
    total: songs.length,
    list: /** @type {NeteaseTrack[]} */ (songs.map(mapSong).filter(Boolean)),
    source: 'radar-daily-fallback',
  })
}

// ---------- IPC 注册 ----------
/**
 * @typedef {{
 *   keyword?: string,
 *   count?: number,
 *   offset?: number,
 *   sessionId?: string,
 *   id?: string,
 *   quality?: string,
 *   limit?: number,
 *   seedId?: string,
 *   pulls?: number,
 *   excludeIds?: unknown[],
 * }} NeteaseIpcPayload
 * @typedef {(event: import('electron').IpcMainInvokeEvent, payload: NeteaseIpcPayload) => Promise<unknown>} NeteaseIpcHandler
 */

/**
 * @param {import('electron').IpcMain} ipcMain
 */
function register(ipcMain) {
  ipcMain.handle(
    'netease-search',
    /** @type {NeteaseIpcHandler} */ (
      async (_e, { keyword, count, offset, sessionId } = {}) => {
        try {
          return await withSearchRequest(String(sessionId || ''), 'netease', (signal) =>
            search(String(keyword || ''), count || 30, offset || 0, signal),
          )
        } catch (err) {
          return {
            ok: false,
            aborted: err instanceof Error && err.name === 'AbortError',
            msg: neteaseErrorMessage(err),
            list: [],
          }
        }
      }
    ),
  )
  ipcMain.handle(
    'netease-playurl',
    /** @type {NeteaseIpcHandler} */ (
      async (_e, { id, quality } = {}) => {
        try {
          return await getPlayUrl(String(id || ''), quality || 'exhigh')
        } catch (err) {
          return { ok: false, msg: neteaseErrorMessage(err) }
        }
      }
    ),
  )
  ipcMain.handle(
    'netease-lyric',
    /** @type {NeteaseIpcHandler} */ (
      async (_e, { id } = {}) => {
        try {
          return await getLyric(String(id || ''))
        } catch (err) {
          return { ok: false, msg: neteaseErrorMessage(err) }
        }
      }
    ),
  )
  ipcMain.handle(
    'netease-favorite',
    /** @type {NeteaseIpcHandler} */ (
      async (_e, { limit } = {}) => {
        try {
          return await getFavorite(limit || 0)
        } catch (err) {
          return { ok: false, msg: neteaseErrorMessage(err) }
        }
      }
    ),
  )
  ipcMain.handle(
    'netease-heartbeat',
    /** @type {NeteaseIpcHandler} */ (
      async (_e, { count, seedId } = {}) => {
        try {
          return await getHeartbeat(count || 100, seedId || '')
        } catch (err) {
          return { ok: false, msg: neteaseErrorMessage(err) }
        }
      }
    ),
  )
  ipcMain.handle(
    'netease-roaming',
    /** @type {NeteaseIpcHandler} */ (
      async (_e, { pulls, excludeIds } = {}) => {
        try {
          return await getRoaming(pulls || 20, excludeIds || [])
        } catch (err) {
          return { ok: false, msg: neteaseErrorMessage(err) }
        }
      }
    ),
  )
  ipcMain.handle('netease-radar', async () => {
    try {
      return await getRadar()
    } catch (err) {
      return { ok: false, msg: neteaseErrorMessage(err) }
    }
  })
}

module.exports = {
  normalizePlayUrl,
  register,
  search,
  getPlayUrl,
  getLyric,
  getFavorite,
  getHeartbeat,
  getRoaming,
  getRadar,
  getUserId,
}
