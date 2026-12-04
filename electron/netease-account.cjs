/* 网易云音源 · 账号态收藏与批量歌曲详情。 */
const ne = require('./netease-login.cjs')
const { post } = require('./netease-http.cjs')
const { mapSong } = require('./netease-play.cjs')
const { getSongsByIds } = require('./netease-detail.cjs')
const getCookie = ne.getCookie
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

module.exports = { getUserId, getFavorite, getSongsByIds }
