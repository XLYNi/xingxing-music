/* 网易云音源 · 曲目映射、可播过滤、取流与歌词。 */
const https = require('https')
const { post } = require('./netease-http.cjs')
const { getSongsByIds } = require('./netease-detail.cjs')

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

// ---------- 输入联想 ----------
// 官方的联想接口一次能带歌名、歌手、专辑三类，正好对上搜索框要的三种角标。
// 上限压到 6：联想只是"少敲几个字"，给多了会把真正的搜索结果挤到视口外。
/**
 * @param {string} keyword
 * @param {AbortSignal | null} [signal]
 * @returns {Promise<Array<{ word: string, type: 'song' | 'singer' | 'album', sub: string }>>}
 */
async function suggest(keyword, signal) {
  const q = String(keyword || '').trim()
  if (!q || q.length > 40) return []
  /** @type {NeteaseResponse} */
  const j = await post('/weapi/search/suggest/web', { s: q, limit: 6 }, signal)
  // 限流时上游回的是 4xx/5xx 的 body，没有 result；当作"这个词没有联想"，不要抛给输入框。
  const result = /** @type {{ songs?: NeteaseSong[], artists?: NeteaseSong[], albums?: NeteaseSong[] }} */ (
    j?.result || {}
  )
  /** @type {Array<{ word: string, type: 'song' | 'singer' | 'album', sub: string }>} */
  const out = []
  for (const s of result.songs || []) {
    const name = String(s.name || '')
    if (!name) continue
    out.push({
      word: name,
      type: 'song',
      sub: (s.artists || s.ar || []).map((x) => (typeof x === 'string' ? x : x.name || '')).join(' / '),
    })
  }
  for (const a of result.artists || []) {
    const name = String(a.name || '')
    if (name) out.push({ word: name, type: 'singer', sub: '' })
  }
  for (const al of result.albums || []) {
    const name = String(al.name || '')
    if (!name) continue
    const owner = /** @type {{ name?: string } | undefined } */ (al.artist)
    out.push({ word: name, type: 'album', sub: String(owner?.name || '') })
  }
  return out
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
module.exports = {
  mapSong,
  filterPlayable,
  search,
  suggest,
  getPlayUrl,
  getLyric,
  normalizePlayUrl,
}
