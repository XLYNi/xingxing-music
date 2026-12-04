/*
 * 汽水音乐完整音源（主进程）
 *
 * 底层使用 qishui-music-api 的车机开放协议。匿名即可 search / feed / lyrics /
 * audio（standard / high 为明文，实际档位由账号权益与曲目决定）；登录态还支持
 * liked / recent / dislike 等账号能力，并绕开 PC 扫码轮询的 2156 风控。
 *
 * 对外 IPC 保持 search / playurl / lyric / liked / recent / feed / scene-feed
 * 的返回结构兼容。车机 audio 返回带签名的明文 HTTPS URL，直接交给播放器。
 */
const { call, isLoggedIn, isAuthError, errCode, currentUser } = require('./qishui-client.cjs')
const { runLimited } = require('./lib/source-retry.cjs')
const { withSearchRequest, abortError } = require('./lib/search-session.cjs')
const { errorMessage } = require('./lib/errors.cjs')

/**
 * @typedef {{
 *   urls?: unknown[],
 *   uri?: string,
 *   template_prefix?: string,
 * }} QishuiCover
 * @typedef {{
 *   id?: string | number,
 *   base_info?: {
 *     id?: string | number,
 *     name?: string,
 *     duration_ms?: number | string,
 *     owner_id?: string | number,
 *     track_cnt?: number,
 *     media_count?: number,
 *     resource_cnt?: { track_cnt?: number },
 *     type?: number,
 *   },
 *   related_info?: {
 *     artist_links?: Array<{ name?: string, simple_display_name?: string }>,
 *     album_link?: { name?: string },
 *   },
 *   display_info?: { cover_url?: QishuiCover },
 * }} QishuiRawTrack
 * @typedef {{
 *   mid: string,
 *   title: string,
 *   artist: string,
 *   image: string,
 *   duration: number,
 *   album: string,
 * }} QishuiTrack
 * @typedef {{
 *   id?: string | number,
 *   name?: string,
 * }} QishuiMode
 * @typedef {{
 *   ok: boolean,
 *   list?: QishuiTrack[],
 *   total?: number,
 *   offset?: number,
 *   expected?: number,
 *   whole?: boolean,
 *   partial?: boolean,
 *   skipped?: number,
 *   hasMore?: boolean,
 *   source?: string,
 *   scene?: string,
 *   sceneId?: string,
 *   msg?: string,
 *   needLogin?: boolean,
 *   url?: string,
 *   quality?: string,
 *   preview?: boolean,
 *   clipStartMs?: number,
 *   lyric?: string,
 *   yrc?: string,
 *   trans?: string,
 *   name?: string,
 * }} QishuiResult
 * @typedef {{ at: number, value: QishuiResult }} QishuiFirstCell
 * @typedef {{ key: string, at: number, value: QishuiResult }} QishuiLikedCache
 * @typedef {{ key: string, promise: Promise<QishuiResult> }} QishuiLikedInflight
 * @typedef {{ at: number, limit: number, uid: string, value: QishuiResult }} QishuiRecentCache
 * @typedef {{ id: string, ownerId: string, trackCnt: number }} QishuiPlaylistRef
 * @typedef {{
 *   keyword?: string,
 *   count?: number,
 *   offset?: number,
 *   sessionId?: string,
 *   track?: { mid?: string | number, id?: string | number },
 *   quality?: string,
 *   limit?: number,
 *   playedMids?: unknown[],
 *   isFirst?: boolean,
 *   sceneModeId?: string | number,
 *   id?: string,
 * }} QishuiIpcPayload
 * @typedef {(event: import('electron').IpcMainInvokeEvent, payload: QishuiIpcPayload) => Promise<unknown>} QishuiIpcHandler
 */

/** @param {unknown} err @returns {string} */
function qishuiErrorText(err) {
  return String(errCode(err) || errorMessage(err) || '')
}

// 抖音图片服务：urls[0] + uri + ~tplv-<prefix>-crop-center:500:500.jpg
/**
 * @param {QishuiCover | null | undefined} u
 */
function coverFromUrlCover(u) {
  if (!u || typeof u !== 'object') return ''
  const first = typeof u.urls?.[0] === 'string' ? u.urls[0] : ''
  const uri = typeof u.uri === 'string' ? u.uri : ''
  if (/^https?:\/\//i.test(first) && (!uri || first.includes(uri) || first.includes('?'))) return first
  if (!first && !uri) return ''
  let base = first
  // 协议相对地址必须补 https，否则渲染层拿到的是无效封面 URL。
  if (base.startsWith('//')) base = 'https:' + base
  let cover = base.includes(uri) ? base : `${base}${uri}`
  // 仍不是绝对 http(s) 的相对路径不回传，避免 <img> 反复 404。
  if (!/^https?:\/\//i.test(cover)) return ''
  if (cover && !cover.includes('~') && !cover.includes('?')) {
    const prefix = String(u.template_prefix || 'tplv-b829550vbb').replace(/^tplv-/, '')
    cover += `~tplv-${prefix || 'b829550vbb'}-crop-center:500:500.jpg`
  }
  return cover
}

// 车机曲目的展示字段：base_info.name / related_info.artist_links / display_info.cover_url
/**
 * @param {QishuiRawTrack} raw
 * @returns {QishuiTrack | null}
 */
function mapTrack(raw) {
  if (!raw?.id) return null
  const base = raw.base_info || {}
  const rel = raw.related_info || {}
  const disp = raw.display_info || {}
  const artists = Array.isArray(rel.artist_links)
    ? rel.artist_links.map((a) => a?.name || a?.simple_display_name || '').filter(Boolean)
    : []
  return {
    mid: String(raw.id),
    title: String(base.name || raw.id),
    artist: artists.join(' / ') || '未知歌手',
    image: coverFromUrlCover(disp.cover_url),
    duration: base.duration_ms ? Math.round(Number(base.duration_ms) / 1000) : 0,
    album: String(rel.album_link?.name || ''),
  }
}

/**
 * @param {unknown} items
 * @returns {QishuiTrack[]}
 */
function mapList(items) {
  const rows = /** @type {QishuiRawTrack[]} */ (Array.isArray(items) ? items : [])
  return rows.map(mapTrack).filter((t) => t !== null)
}

/**
 * @param {string} [msg]
 * @returns {QishuiResult}
 */
function authFail(msg) {
  return { ok: false, needLogin: true, msg: msg || '请先登录汽水音乐', list: [] }
}

/**
 * @param {string} keyword
 * @param {number} count
 * @param {number} [offset]
 * @param {AbortSignal | null} [signal]
 * @returns {Promise<QishuiResult>}
 */
async function search(keyword, count, offset = 0, signal) {
  try {
    const start = Math.max(0, Math.floor(Number(offset) || 0))
    // 汽水搜索接口以 limit/offset 分页；服务端忽略 offset 时上层会按曲目键去重，
    // 不会把重复结果塞进列表。
    const data = /** @type {{ items?: QishuiRawTrack[], total?: number }} */ (
      await call(
        'search',
        {
          query: String(keyword || ''),
          limit: Math.min(count || 20, 50),
          offset: start,
        },
        { signal },
      )
    )
    const list = mapList(data?.items)
    return { ok: true, list, total: Number(data?.total) || list.length, offset: start }
  } catch (err) {
    if (signal?.aborted) throw abortError()
    if (isAuthError(err)) return authFail('汽水搜索需要登录')
    return { ok: false, msg: qishuiErrorText(err), list: [] }
  }
}

const QISHUI_QUALITIES = new Set(['standard', 'high', 'lossless', 'hires'])
// 汽水音频实际会从字节系多个 CDN 下发；只放行这些后缀，避免把任意公网 URL
// 当成媒体源交给渲染层。新增 CDN 时先确认再补进来。
const QISHUI_AUDIO_SUFFIXES = [
  '365yg.com',
  'douyin.com',
  'douyinpic.com',
  'byteimg.com',
  'bytedance.com',
  'ixigua.com',
  'snssdk.com',
  'zijieapi.com',
  'amemv.com',
  'bytecdn.cn',
  'volccdn.com',
  'volces.com',
  'pstatp.com',
  'bdcgslb.com',
  'smtcdns.com',
]
/**
 * @param {string} host
 */
function isQishuiAudioHost(host) {
  const h = String(host || '').toLowerCase()
  return QISHUI_AUDIO_SUFFIXES.some((s) => h === s || h.endsWith('.' + s))
}

/**
 * @param {{ mid?: string | number, id?: string | number }} track
 * @param {string} [requestedQuality]
 * @returns {Promise<QishuiResult>}
 */
async function getPlayUrl(track, requestedQuality = 'standard') {
  const id = String(track?.mid || track?.id || '')
  if (!id) return { ok: false, msg: '缺少汽水歌曲 ID' }
  const quality = QISHUI_QUALITIES.has(requestedQuality) ? requestedQuality : 'standard'
  try {
    // 车机接口只给未加密明文；档位由账号权益与上游实际返回决定，不在本地伪造。
    const src = /** @type {{ url?: string, quality?: string, preview?: boolean, clipStartMs?: number }} */ (
      await call('audio', { id, quality })
    )
    if (!src?.url) return { ok: false, msg: '汽水未返回可播放音频' }
    // 上游 URL 不可信：只允许绝对 http(s)，避免把 file:/javascript:/data: 之类
    // 的地址交给渲染层当媒体源。
    let playUrl
    try {
      const parsed = new URL(String(src.url))
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { ok: false, msg: '汽水返回了不允许的播放地址协议' }
      }
      if (!isQishuiAudioHost(parsed.hostname)) {
        return { ok: false, msg: '汽水返回了不在允许 CDN 内的播放地址' }
      }
      playUrl = parsed.toString()
    } catch {
      return { ok: false, msg: '汽水返回了非法播放地址' }
    }
    return {
      ok: true,
      url: playUrl,
      quality: src.quality || 'standard',
      ...(src.preview ? { preview: true } : {}),
      ...(Number(src.clipStartMs) > 0 ? { clipStartMs: Number(src.clipStartMs) } : {}),
    }
  } catch (err) {
    if (isAuthError(err)) return { ok: false, needLogin: true, msg: '播放汽水歌曲需要登录' }
    return { ok: false, msg: qishuiErrorText(err) }
  }
}

// 车机歌词是 QRC 行：[startMs,durMs]<charOffset,charDur,flag>字...
// charOffset 是行内相对毫秒；前端 parseYrc 和 QQ/网易 yrc 一样要吃绝对字首，所以这里统一加上行首，否则桌面歌词会把整行字瞬间描满（逐字失效）。
/**
 * @param {unknown} content
 */
function toLrcAndYrc(content) {
  const lrc = []
  const yrc = []
  for (const line of String(content || '').split(/\r?\n/)) {
    const head = line.match(/^\[(\d+),(\d+)\](.*)$/)
    if (!head) continue
    const start = Number(head[1])
    const dur = Number(head[2])
    const body = head[3] || ''
    const plain = body.replace(/<(\d+),(\d+),(-?\d+)>/g, '').trim()
    const timed = body.replace(/<(\d+),(\d+),(-?\d+)>/g, (_, off, charDur, flag) => {
      const raw = Number(off)
      const abs = Number.isFinite(raw) && raw < start ? start + raw : raw
      return `(${abs},${charDur},${flag})`
    })
    if (plain) {
      const total = Math.floor(start / 1000)
      const mm = String(Math.floor(total / 60)).padStart(2, '0')
      const ss = String(total % 60).padStart(2, '0')
      const frac = String(start % 1000).padStart(3, '0')
      lrc.push(`[${mm}:${ss}.${frac}]${plain}`)
    }
    // 不能拿转换后的括号判断“有逐字轴”，歌词正文本身就可能含“(”。
    // 只认真正的 QRC 字级标签 <off,dur,flag>。
    if (/<\d+,\d+,-?\d+>/.test(body)) yrc.push(`[${start},${dur}]${timed}`)
  }
  return { lyric: lrc.join('\n'), yrc: yrc.join('\n') }
}

/**
 * @param {{ mid?: string | number, id?: string | number }} track
 * @returns {Promise<QishuiResult>}
 */
async function getLyric(track) {
  const id = String(track?.mid || track?.id || '')
  if (!id) return { ok: false, msg: '缺少汽水歌曲 ID' }
  try {
    const data = /** @type {{ lyric_entity?: { content?: string } }} */ (await call('lyrics', { id }))
    const content = data?.lyric_entity?.content || ''
    const { lyric, yrc } = toLrcAndYrc(content)
    if (!lyric && !yrc) return { ok: false, msg: '该歌曲暂无歌词' }
    return { ok: true, lyric, trans: '', yrc }
  } catch (err) {
    if (isAuthError(err)) return authFail('查看歌词需要登录')
    return { ok: false, msg: qishuiErrorText(err) }
  }
}

// 车机 liked_songs 返回的是 ID 列表，详情按批补（上限 200 首，避免一次拉太多）。
// 逐首串行 200 次 song_detail 会让首屏等数分钟；这里用小并发，
// 单曲失败不拖垮整批。
const LIKED_DETAIL_CONCURRENCY = 4

// /playlist/detail/ 用 type:1 取红心歌单时，车机只回可播的 4 首且 has_more:false
// 歌单元数据里的 track_cnt 仍是 8。这里从账号歌单里拿到红心歌单 id，再用
// playlist_tracks（type:null）试一次完整列表；补不全时至少保留歌单声明总数，让 UI 能明确显示“共 8 首 / 当前可播 4 首”，不再把 4 当成全部。
const LIKED_PLAYLIST_TTL = 10 * 60 * 1000
/** @type {QishuiPlaylistRef | null} */
let likedPlaylistCache = null
let likedPlaylistAt = 0
/** @type {Promise<QishuiPlaylistRef | null> | null} */
let likedPlaylistInflight = null

/** @returns {Promise<QishuiPlaylistRef | null>} */
async function findLikedPlaylist() {
  if (likedPlaylistCache && Date.now() - likedPlaylistAt < LIKED_PLAYLIST_TTL) {
    return likedPlaylistCache
  }
  if (likedPlaylistInflight) return likedPlaylistInflight
  const task = call('user_playlists', { limit: 100, offset: 0 })
    .then((/** @type {unknown} */ data) => {
      const payload = /** @type {{ items?: QishuiRawTrack[] }} */ (data)
      const items = Array.isArray(payload?.items) ? payload.items : []
      const pick =
        items.find(
          (it) =>
            Number(it?.base_info?.type) === 1 && /我喜欢|喜欢的音乐/.test(String(it?.base_info?.name || '')),
        ) || items.find((it) => Number(it?.base_info?.type) === 1)
      const base = pick?.base_info
      if (!base?.id) return null
      /** @type {QishuiPlaylistRef} */
      const ref = {
        id: String(base.id),
        ownerId: String(base.owner_id || ''),
        trackCnt: Number(base.track_cnt || base.media_count || base.resource_cnt?.track_cnt || 0),
      }
      likedPlaylistCache = ref
      likedPlaylistAt = Date.now()
      return ref
    })
    .catch(() => null)
    .finally(() => {
      if (likedPlaylistInflight === task) likedPlaylistInflight = null
    })
  likedPlaylistInflight = task
  return task
}

/**
 * @param {number} [limit]
 * @returns {Promise<QishuiResult>}
 */
async function loadLiked(limit = 200) {
  if (!isLoggedIn()) return authFail('登录后查看汽水红心歌曲')
  try {
    const [data, playlistRef] = await Promise.all([
      /** @type {Promise<{ ids?: Array<string | number>, total?: number, whole?: boolean }>} */ (
        call('liked_songs')
      ),
      findLikedPlaylist(),
    ])
    const ids = (Array.isArray(data?.ids) ? data.ids : []).slice(0, Math.min(limit || 200, 200))
    const declaredTotal = Number(data?.total) || ids.length
    if (!ids.length) {
      return {
        ok: true,
        name: '我喜欢的音乐',
        total: 0,
        expected: declaredTotal,
        list: [],
        whole: data?.whole !== false,
      }
    }

    // 红心歌单改用 type:null 直接读一次；若能拿到比 liked_songs 更多的曲目就用完整列表。
    let expected = declaredTotal
    if (playlistRef?.id) {
      try {
        const full =
          /** @type {{ items?: QishuiRawTrack[], collection?: { resource_cnt?: { track_cnt?: number } } }} */ (
            await call('playlist_tracks', {
              id: playlistRef.id,
              ownerId: playlistRef.ownerId,
              limit: 200,
              offset: 0,
            })
          )
        const list = mapList(full?.items)
        const trackCnt = Number(full?.collection?.resource_cnt?.track_cnt || 0)
        if (trackCnt > expected) expected = trackCnt
        if (list.length > ids.length) {
          const total = Math.max(expected, list.length)
          const skipped = Math.max(0, total - list.length)
          return {
            ok: true,
            name: '我喜欢的音乐',
            total: list.length,
            expected: total,
            list,
            whole: skipped === 0,
            ...(skipped ? { partial: true, skipped } : {}),
            source: 'car-liked-playlist',
          }
        }
      } catch {
        // 新路径失败就回退到 liked_songs 的逐首详情，不影响原链路。
      }
    }

    let sawAuthError = false
    const rows = await runLimited(ids, LIKED_DETAIL_CONCURRENCY, async (id) => {
      try {
        return mapTrack(/** @type {QishuiRawTrack} */ (await call('song_detail', { id: String(id) })))
      } catch (err) {
        if (isAuthError(err)) sawAuthError = true
        return null
      }
    })
    const list = /** @type {QishuiTrack[]} */ (rows.filter(Boolean))
    if (!list.length) {
      if (sawAuthError) return authFail('获取我的喜欢需要登录')
      return {
        ok: false,
        msg: '汽水红心歌曲详情加载失败，请稍后重试',
        list: [],
        total: 0,
        expected,
      }
    }
    const skipped = Math.max(0, expected - list.length)
    return {
      ok: true,
      name: '我喜欢的音乐',
      total: list.length,
      expected,
      list,
      whole: data?.whole !== false && skipped === 0,
      ...(skipped ? { partial: true, skipped } : {}),
    }
  } catch (err) {
    if (isAuthError(err)) return authFail('获取我的喜欢需要登录')
    return { ok: false, msg: qishuiErrorText(err), list: [] }
  }
}

// 从发现页切走再切回会解锁红心卡片重拉；10 秒缓存 + 在途请求复用，只合并快速切页的重复请求，同时让手机端刚新增的红心尽快出现。
const LIKED_CACHE_TTL = 10 * 1000
/** @type {QishuiLikedCache | null} */
let likedCache = null
/** @type {QishuiLikedInflight | null} */
let likedInflight = null

/**
 * @param {number} [limit]
 * @returns {Promise<QishuiResult>}
 */
async function getLiked(limit = 200) {
  if (!isLoggedIn()) return authFail('登录后查看汽水红心歌曲')
  const cap = Math.min(200, Math.max(1, Number(limit) || 200))
  const user = /** @type {{ id?: string, userId?: string } | null} */ (currentUser())
  const userId = user?.id || user?.userId || ''
  const key = userId ? `${userId}|${cap}` : ''
  if (key && likedCache && likedCache.key === key && Date.now() - likedCache.at < LIKED_CACHE_TTL) {
    return likedCache.value
  }
  if (key && likedInflight && likedInflight.key === key) return likedInflight.promise
  const promise = loadLiked(cap)
    .then((res) => {
      if (key && res?.ok) likedCache = { key, at: Date.now(), value: res }
      return res
    })
    .finally(() => {
      if (likedInflight?.promise === promise) likedInflight = null
    })
  if (key) likedInflight = { key, promise }
  return promise
}
/**
 * @param {number} [limit]
 * @returns {Promise<QishuiResult>}
 */
async function getRecent(limit = 100) {
  if (!isLoggedIn()) return authFail('登录后查看汽水播放足迹')
  try {
    const data = /** @type {{ items?: QishuiRawTrack[], hasMore?: boolean }} */ (
      await call('recent_played', { limit: Math.min(limit || 100, 100) })
    )
    const list = mapList(data?.items)
    return { ok: true, total: list.length, list, hasMore: Boolean(data?.hasMore), source: 'car-recent' }
  } catch (err) {
    if (isAuthError(err)) return authFail('获取汽水列表需要登录')
    return { ok: false, msg: qishuiErrorText(err), list: [] }
  }
}

// 本地再按已播放 mid 过滤一次，保证连续流不回推听过的歌。
/**
 * @param {QishuiTrack[]} list
 * @param {unknown} playedMids
 * @returns {QishuiTrack[]}
 */
function excludeHeard(list, playedMids) {
  const heard = new Set((Array.isArray(playedMids) ? playedMids : []).map(String))
  return heard.size ? list.filter((t) => !heard.has(String(t.mid))) : list
}

// 推荐流：车机自有队列状态（内部维护 count/场景），first 控制是否重置。
// 车机接口单次往返就要 1~1.5s，进页才发请求必然等满一趟；启动后预取首屏，缓存"用一次即失效"——这一批被页面消费掉就作废，下一批重新拉，不会把旧批次当新批次。
const FIRST_SCREEN_TTL = 5 * 60 * 1000
// 账号态数据按 uid 分桶：切号/登出后不能把上一个账号的推荐流或场景流当成本账号的。
/** @type {Map<string, QishuiFirstCell>} */
const firstFeed = new Map()
/** @type {Map<string, Promise<QishuiResult>>} */
const firstFeedInflight = new Map()
/** @type {Map<string, QishuiFirstCell>} */
const firstScene = new Map()
/** @type {Map<string, Promise<QishuiResult>>} */
const firstSceneInflight = new Map()
/** @type {QishuiRecentCache | null} */
let firstRecent = null
/** @type {Promise<QishuiResult> | null} */
let firstRecentInflight = null

/**
 * @param {QishuiFirstCell | null | undefined} cell
 * @param {number} [ttl]
 * @returns {QishuiFirstCell | null}
 */
function freshFirst(cell, ttl = FIRST_SCREEN_TTL) {
  return cell && Date.now() - cell.at < ttl ? cell : null
}

function accountKey() {
  return currentUid() || 'anonymous'
}

/**
 * @param {unknown} playedMids
 * @param {boolean} [isFirst]
 * @returns {Promise<QishuiResult>}
 */
async function requestFeed(playedMids, isFirst) {
  try {
    // 首屏只取 15 首（库里参数名是 count）；无限流播到队尾时再续拉下一批。
    const data = /** @type {{ items?: QishuiRawTrack[], hasMore?: boolean }} */ (
      await call('feed', { queue: 'fm', first: isFirst !== false, count: 15 })
    )
    const list = excludeHeard(mapList(data?.items), playedMids)
    return { ok: true, total: list.length, list, hasMore: Boolean(data?.hasMore), source: 'feed' }
  } catch (err) {
    if (isAuthError(err)) return authFail('汽水推荐需要登录')
    return { ok: false, msg: qishuiErrorText(err), list: [] }
  }
}

/**
 * @param {unknown} playedMids
 * @param {boolean} [isFirst]
 * @returns {Promise<QishuiResult>}
 */
async function getFeed(playedMids = [], isFirst = true) {
  warmModes()
  const shareable = isFirst !== false && !(Array.isArray(playedMids) && playedMids.length)
  if (!shareable) return requestFeed(playedMids, isFirst)
  const key = accountKey()
  const hit = freshFirst(firstFeed.get(key))
  if (hit) {
    firstFeed.delete(key)
    return hit.value
  }
  const pending = firstFeedInflight.get(key)
  if (pending) return pending
  const task = requestFeed(playedMids, isFirst).then((v) => {
    if (v?.ok && v.list?.length) firstFeed.set(key, { at: Date.now(), value: v })
    return v
  })
  firstFeedInflight.set(key, task)
  try {
    return await task
  } finally {
    if (firstFeedInflight.get(key) === task) firstFeedInflight.delete(key)
  }
}

// feed_modes 场景表在一次登录态内基本不变，缓存 10 分钟：避免每次进场景卡都多付一趟往返。
/** @type {QishuiMode[] | null} */
let modesCache = null
let modesAt = 0
/** @type {Promise<QishuiMode[]> | null} */
let modesInflight = null
const MODES_TTL = 10 * 60 * 1000
/** @returns {Promise<QishuiMode[]>} */
async function loadModes() {
  if (modesCache && Date.now() - modesAt < MODES_TTL) return modesCache
  if (modesInflight) return modesInflight
  const promise = call('feed_modes')
    .then((/** @type {unknown} */ modes) => {
      modesCache = /** @type {QishuiMode[]} */ (Array.isArray(modes) ? modes : [])
      modesAt = Date.now()
      return modesCache
    })
    .finally(() => {
      if (modesInflight === promise) modesInflight = null
    })
  modesInflight = promise
  return promise
}
// 另一张卡（推荐流）先起跑时顺手预热场景表，让场景卡少等一趟往返。
function warmModes() {
  loadModes().catch(() => {})
}

// 场景电台：先用 feed_modes 拿到真实场景 ID，再按场景拉流；失败退回普通推荐。
/**
 * @param {unknown} playedMids
 * @param {boolean} [isFirst]
 * @param {string | number} [sceneModeId]
 * @returns {Promise<QishuiResult>}
 */
async function requestSceneFeed(playedMids, isFirst, sceneModeId) {
  try {
    /** @type {QishuiMode[]} */
    let modes = []
    try {
      modes = await loadModes()
    } catch {
      modes = []
    }
    const wanted = String(sceneModeId || '')
    const mode = modes.find((m) => String(m?.id) === wanted) || modes[0] || null
    const scene = mode?.id
    /** @type {{ items?: QishuiRawTrack[], hasMore?: boolean } | null} */
    let data = null
    if (scene) {
      try {
        data = /** @type {{ items?: QishuiRawTrack[], hasMore?: boolean }} */ (
          await call('feed', { queue: 'fm', scene, first: isFirst !== false, count: 15 })
        )
      } catch {
        data = null
      }
    }
    if (!data?.items?.length) {
      data = /** @type {{ items?: QishuiRawTrack[], hasMore?: boolean }} */ (
        await call('feed', { queue: 'fm', first: isFirst !== false, count: 15 })
      )
    }
    const list = excludeHeard(mapList(data?.items), playedMids)
    return {
      ok: true,
      total: list.length,
      list,
      hasMore: Boolean(data?.hasMore),
      scene: mode?.name || '随心而听',
      sceneId: String(scene || sceneModeId || ''),
      source: 'scene',
    }
  } catch (err) {
    if (isAuthError(err)) return authFail('汽水场景电台需要登录')
    return { ok: false, msg: qishuiErrorText(err), list: [] }
  }
}

// 场景卡同一套首屏缓存：冷启动时它就是「feed_modes + feed」两趟串行，2.9s 就耗在这里。
/**
 * @param {unknown} playedMids
 * @param {boolean} [isFirst]
 * @param {string | number} [sceneModeId]
 * @returns {Promise<QishuiResult>}
 */
async function getSceneFeed(playedMids = [], isFirst = true, sceneModeId = 1) {
  const key = `${accountKey()}:${String(sceneModeId || 1)}`
  const shareable = isFirst !== false && !(Array.isArray(playedMids) && playedMids.length)
  if (!shareable) return requestSceneFeed(playedMids, isFirst, sceneModeId)
  const hit = freshFirst(firstScene.get(key))
  if (hit) {
    firstScene.delete(key)
    return hit.value
  }
  const inflight = firstSceneInflight.get(key)
  if (inflight) return inflight
  const task = requestSceneFeed(playedMids, isFirst, sceneModeId).then((v) => {
    if (v?.ok && v.list?.length) firstScene.set(key, { at: Date.now(), value: v })
    return v
  })
  firstSceneInflight.set(key, task)
  try {
    return await task
  } finally {
    if (firstSceneInflight.get(key) === task) firstSceneInflight.delete(key)
  }
}

// 红心卡的首屏缓存：liked 本身只缓存 10s（手机端新增红心要尽快出现），撑不到用户点进汽水页；这里改成"预取一次、进页用一次"，第二次进页照旧重新拉。
/** @type {{ at: number, uid: string, value: QishuiResult } | null} */
let firstLiked = null
function currentUid() {
  const user = /** @type {{ id?: string, userId?: string } | null} */ (currentUser())
  return String(user?.id || user?.userId || '')
}
async function getLikedCached() {
  const hit = freshFirst(firstLiked)
  // 账号态数据必须核对账号：预取后换号登录，不能把上一个账号的红心发给新账号。
  if (hit && firstLiked && firstLiked.uid === currentUid()) {
    const { value } = firstLiked
    firstLiked = null
    return value
  }
  return getLiked()
}

// 最近播放同样是一趟往返：预取一次，进页命中即用完作废（播放足迹随时会变）。
async function getRecentCached(limit = 100) {
  if (
    firstRecent &&
    freshFirst(firstRecent) &&
    firstRecent.limit === limit &&
    firstRecent.uid === currentUid()
  ) {
    const { value } = firstRecent
    firstRecent = null
    return value
  }
  if (firstRecentInflight) return firstRecentInflight
  const task = getRecent(limit).then((v) => {
    if (v?.ok) firstRecent = { at: Date.now(), limit, uid: currentUid(), value: v }
    return v
  })
  firstRecentInflight = task
  try {
    return await task
  } finally {
    if (firstRecentInflight === task) firstRecentInflight = null
  }
}

// 不感兴趣：车机写接口，需要登录态。disliked 必须是 boolean。
/**
 * @param {string} id
 */
async function setDislike(id) {
  if (!isLoggedIn()) return authFail('登录后才能使用不感兴趣')
  const songId = String(id || '')
  if (!songId) return { ok: false, msg: '缺少歌曲 id' }
  try {
    await call('dislike_song', { id: songId, disliked: true })
    return { ok: true }
  } catch (err) {
    if (isAuthError(err)) return authFail('不感兴趣操作需要登录')
    return { ok: false, msg: qishuiErrorText(err) }
  }
}

// 启动后预取首屏：车机接口单趟 1~1.5s，场景卡冷启动更是两趟串行（2.9s）。
// 把这几趟挪到用户还在看首页的空档里，进页时命中上面「用一次即失效」的缓存。
let warmStarted = false
function warmFirstScreen() {
  if (warmStarted) return
  // 未登录不预热账号态推荐：既没有个性化结果，也会在登录后留下匿名缓存。
  if (!isLoggedIn()) return
  warmStarted = true
  loadModes().catch(() => {}) // 场景卡的前置依赖，先起跑
  setTimeout(() => {
    getFeed().catch(() => {})
    getSceneFeed().catch(() => {})
    getRecentCached().catch(() => {})
    getLiked()
      .then((v) => {
        if (v?.ok) firstLiked = { at: Date.now(), uid: currentUid(), value: v }
      })
      .catch(() => {})
  }, 600)
}

/**
 * @param {import('electron').IpcMain} ipcMain
 */
function register(ipcMain) {
  ipcMain.handle(
    'qishui-search',
    /** @type {QishuiIpcHandler} */ (
      async (_e, { keyword, count, offset, sessionId } = {}) => {
        try {
          return await withSearchRequest(String(sessionId || ''), 'qishui', (signal) =>
            search(String(keyword || ''), count || 20, offset || 0, signal),
          )
        } catch (err) {
          return {
            ok: false,
            aborted: err instanceof Error && err.name === 'AbortError',
            msg: qishuiErrorText(err),
            list: [],
          }
        }
      }
    ),
  )
  ipcMain.handle(
    'qishui-playurl',
    /** @type {QishuiIpcHandler} */ (
      async (_e, { track, quality } = {}) => {
        try {
          return await getPlayUrl(track || {}, quality)
        } catch (err) {
          return { ok: false, msg: qishuiErrorText(err) }
        }
      }
    ),
  )
  ipcMain.handle(
    'qishui-lyric',
    /** @type {QishuiIpcHandler} */ (
      async (_e, { track } = {}) => {
        try {
          return await getLyric(track || {})
        } catch (err) {
          return { ok: false, msg: qishuiErrorText(err) }
        }
      }
    ),
  )
  ipcMain.handle('qishui-liked', async () => {
    try {
      return await getLikedCached()
    } catch (err) {
      return { ok: false, msg: qishuiErrorText(err), list: [] }
    }
  })
  ipcMain.handle(
    'qishui-recent',
    /** @type {QishuiIpcHandler} */ (
      async (_e, { limit } = {}) => {
        try {
          return await getRecentCached(limit || 100)
        } catch (err) {
          return { ok: false, msg: qishuiErrorText(err), list: [] }
        }
      }
    ),
  )
  ipcMain.handle(
    'qishui-feed',
    /** @type {QishuiIpcHandler} */ (
      async (_e, { playedMids, isFirst } = {}) => {
        try {
          if (process.env.XINGXING_FIXTURE === '1') {
            const { visualQishuiFixture } = require('./lib/visual-source-fixture.cjs')
            return visualQishuiFixture('feed')
          }
          return await getFeed(playedMids || [], isFirst !== false)
        } catch (err) {
          return { ok: false, msg: qishuiErrorText(err), list: [] }
        }
      }
    ),
  )
  ipcMain.handle(
    'qishui-scene-feed',
    /** @type {QishuiIpcHandler} */ (
      async (_e, { playedMids, isFirst, sceneModeId } = {}) => {
        try {
          if (process.env.XINGXING_FIXTURE === '1') {
            const { visualQishuiFixture } = require('./lib/visual-source-fixture.cjs')
            return visualQishuiFixture('scene')
          }
          return await getSceneFeed(playedMids || [], isFirst !== false, sceneModeId || 1)
        } catch (err) {
          return { ok: false, msg: qishuiErrorText(err), list: [] }
        }
      }
    ),
  )
  ipcMain.handle(
    'qishui-dislike',
    /** @type {QishuiIpcHandler} */ (
      async (_e, { id } = {}) => {
        try {
          return await setDislike(String(id || ''))
        } catch (err) {
          return { ok: false, msg: qishuiErrorText(err) }
        }
      }
    ),
  )
  setTimeout(warmFirstScreen, 300)
}

module.exports = {
  register,
  search,
  getPlayUrl,
  getLyric,
  getLiked,
  getRecent,
  getFeed,
  getSceneFeed,
  setDislike,
  // 导出纯映射，离线验证封面相对 URL 与 artist_links 解析。
  coverFromUrlCover,
  mapTrack,
}
