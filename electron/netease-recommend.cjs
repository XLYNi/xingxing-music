/* 网易云音源 · 心动模式、私人漫游与私人雷达。 */
const ne = require('./netease-login.cjs')
const { post, postEapi } = require('./netease-http.cjs')
const { errorMessage } = require('./lib/errors.cjs')
const { mapSong, filterPlayable } = require('./netease-play.cjs')
const { getSongsByIds } = require('./netease-detail.cjs')
const { getUserId } = require('./netease-account.cjs')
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
        console.warn('[netease] 漫游单次拉取失败:', errorMessage(err))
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
// v3 歌单详情只把前 n 首展开成 tracks，完整曲目顺序在 trackIds 里：只读 tracks 会让大歌单被
// n=100 截断。这里按 trackIds 顺序补齐缺失曲目，最多展开到 1000 首，避免极端歌单拖垮发现页首屏。
/**
 * @param {NeteasePlaylist} pl
 * @returns {Promise<NeteaseSong[]>}
 */
async function expandPlaylistTracks(pl) {
  const base = (Array.isArray(pl?.tracks) ? pl.tracks : []).filter(Boolean)
  const ids = (Array.isArray(pl?.trackIds) ? pl.trackIds : []).map((x) => String(x?.id || '')).filter(Boolean)
  if (!ids.length) return base
  const EXPAND_LIMIT = 1000
  const have = new Set(base.map((t) => String(t.id)))
  const missing = ids.filter((id) => !have.has(id)).slice(0, Math.max(0, EXPAND_LIMIT - base.length))
  if (!missing.length) return base
  /** @type {NeteaseSong[]} */
  let extra = []
  try {
    extra = await getSongsByIds(missing)
  } catch {
    // 补页失败不致命：保留已经拿到的 tracks，卡片照常出内容。
    extra = []
  }
  if (!extra.length) return base
  // 按 trackIds 的原始顺序拼回去，别把补出来的曲目全堆到末尾打乱歌单顺序。
  const byId = new Map()
  for (const t of [...base, ...extra]) {
    const id = String(t?.id || '')
    if (id) byId.set(id, t)
  }
  /** @type {NeteaseSong[]} */
  const ordered = []
  const seen = new Set()
  for (const id of ids) {
    const t = byId.get(id)
    if (!t || seen.has(id)) continue
    seen.add(id)
    ordered.push(t)
  }
  // tracks 里有、trackIds 里没有的曲目补在末尾，避免丢歌。
  for (const t of base) {
    const id = String(t?.id || '')
    if (!id || seen.has(id)) continue
    seen.add(id)
    ordered.push(t)
  }
  return ordered
}

/** @returns {Promise<NeteaseResult>} */
async function getRadar() {
  if (!ne.hasCookie()) return { ok: false, needLogin: true, msg: '私人雷达需要登录' }
  /** @type {NeteasePlaylist | null} */
  let radarPl = null
  try {
    const r = await post('/weapi/v1/discovery/recommend/resource', {})
    const list = r?.recommend || []
    // 只认 specialType=201 或名称含「私人雷达」；都没有就放弃这条路径回落每日推荐。
    // 不能拿 list[0] 兜底——那可能是任意一张小歌单，会顶着「私人雷达」的名义上卡片。
    radarPl =
      list.find((p) => p.specialType === 201) || list.find((p) => /私人雷达/.test(p.name || '')) || null
  } catch {
    /* 下面回落每日推荐 */
  }
  if (radarPl?.id) {
    try {
      const d = await post('/weapi/v3/playlist/detail', { id: radarPl.id, n: 100, s: 0 })
      const raw = d?.playlist
      const pl = /** @type {NeteasePlaylist} */ (Array.isArray(raw) ? raw[0] || {} : raw || {})
      const songs = await expandPlaylistTracks(pl)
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
module.exports = { getHeartbeat, getRoaming, getRadar, expandPlaylistTracks }
