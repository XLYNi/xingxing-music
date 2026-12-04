/* 汽水音源 · 账号态红心与最近播放。只依赖消息层与映射函数，不参与 IPC 注册。 */
const { call, isLoggedIn, isAuthError, currentUser } = require('./qishui-client.cjs')
const { runLimited } = require('./lib/source-retry.cjs')
const { authFail, mapList, mapTrack, qishuiErrorText } = require('./qishui-media.cjs')

/**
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
 *   display_info?: { cover_url?: { urls?: unknown[], uri?: string, template_prefix?: string } },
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
 *   msg?: string,
 *   needLogin?: boolean,
 *   name?: string,
 * }} QishuiResult
 * @typedef {{ key: string, at: number, value: QishuiResult }} QishuiLikedCache
 * @typedef {{ key: string, promise: Promise<QishuiResult> }} QishuiLikedInflight
 * @typedef {{ id: string, ownerId: string, trackCnt: number }} QishuiPlaylistRef
 */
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

module.exports = {
  getLiked,
  getRecent,
}
