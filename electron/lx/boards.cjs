/*
 * 落雪音源 · 榜单
 *
 * 网易/酷狗/QQ 走官方公开榜单，酷我用多组主题热词聚合。榜单首次加载要打
 * 30+ 个上游请求，所以内存缓存 3 分钟、磁盘快照 24 小时；快照过期后先用旧图，
 * 再后台刷新。
 */
const { requestAsync } = require('./http-client.cjs')
const { cachedSearchAll } = require('./search.cjs')
const {
  KW_BOARDS_FILE,
  OFFICIAL_BOARDS_FILE,
  makeBoardGroup,
  readBoardsSnapshot,
} = require('./boards-cache.cjs')

/**
 * 榜单曲目：与 SearchTrack 同形，musicInfo 允许各平台数值型 id。
 * @typedef {object} BoardTrack
 * @property {string} platform
 * @property {string} mid
 * @property {string} title
 * @property {string} artist
 * @property {string} image
 * @property {number} duration
 * @property {Record<string, string | number | undefined>} musicInfo
 */

/**
 * @typedef {object} Board
 * @property {string} id
 * @property {string} name
 * @property {string} platform
 * @property {string} sub
 * @property {BoardTrack[]} tracks
 */

/** @typedef {{ ok: boolean, boards: Board[], msg: string }} BoardResult */
/** @typedef {{ method?: string, body?: string, headers?: Record<string, string>, timeout?: number, signal?: AbortSignal | null }} RequestOptions */

/** @typedef {{ name?: string }} Singer */
/** @typedef {{ id?: number | string, name?: string, artists?: Singer[], ar?: Singer[], album?: { picUrl?: string }, al?: { picUrl?: string }, duration?: number }} WyTrack */
/** @typedef {{ list?: { id?: number | string, name?: string, updateFrequency?: string }[] }} NeteaseToplistResponse */
/** @typedef {{ playlist?: { tracks?: WyTrack[], trackIds?: { id?: number | string }[] }, songs?: WyTrack[] }} NeteaseDetailResponse */

/** @typedef {{ rankid?: number | string, rankname?: string }} KgRank */
/** @typedef {{ hash?: string, '320hash'?: string, sqhash?: string, songname?: string, song_name?: string, album_sizable_cover?: string, trans_param?: { union_cover?: string }, duration?: number, album_id?: number | string, authors?: { author_name?: string, name?: string }[] }} KgTrack */
/** @typedef {{ data?: { info?: KgRank[] } }} KgRankListResponse */
/** @typedef {{ data?: { total?: number | string, info?: KgTrack[] } }} KgRankSongResponse */

/** @typedef {{ songmid?: string, strMediaMid?: string, songname?: string, songorig?: string, singer?: Singer[], albummid?: string, albumname?: string, interval?: number }} TxTrack */
/** @typedef {{ topinfo?: { ListName?: string }, songlist?: { data?: TxTrack }[] }} QqBoardResponse */

// ---------- 真实榜单：网易 toplist + 酷狗 rank ----------
// CCNET 脚本只提供取流地址，榜单改为直接访问各平台公开接口，再把曲目构造成
// 落雪可播的 track；不按固定数量截断，只留安全上限防止异常响应撑爆内存。
const LX_BOARD_HARD_CAP = 1000

/**
 * @param {WyTrack} t
 * @returns {BoardTrack | null}
 */
function normalizeWyTrack(t) {
  if (!t) return null
  const id = String(t.id || '')
  if (!id) return null
  const name = t.name || ''
  const artists = (t.artists || t.ar || [])
    .map((a) => a.name || '')
    .filter(Boolean)
    .join(' / ')
  const pic = t.album?.picUrl || t.al?.picUrl || ''
  return {
    platform: 'wy',
    mid: id,
    title: name,
    artist: artists,
    image: pic,
    duration: Math.round((t.duration || 0) / 1000),
    musicInfo: { id, name, singer: artists },
  }
}

/**
 * @param {KgTrack} s
 * @returns {BoardTrack | null}
 */
function normalizeKgTrack(s) {
  if (!s) return null
  const hash = s.hash || s['320hash'] || s.sqhash || ''
  if (!hash) return null
  const name = String(s.songname || s.song_name || '').trim()
  if (!name) return null
  const authors = Array.isArray(s.authors) ? s.authors : []
  const artists =
    authors
      .map((a) => a && (a.author_name || a.name))
      .filter(Boolean)
      .join(' / ') || '未知歌手'
  const cover = String(s.album_sizable_cover || s.trans_param?.union_cover || '').replace('{size}', '300')
  return {
    platform: 'kg',
    mid: hash,
    title: name,
    artist: artists,
    image: cover.replace(/^http:/i, 'https:'),
    duration: Number(s.duration || 0),
    musicInfo: {
      hash,
      '320hash': s['320hash'] || '',
      sqhash: s.sqhash || '',
      name,
      singer: artists,
      album_id: s.album_id,
    },
  }
}

/**
 * @param {string} url
 * @param {RequestOptions} options
 * @param {number} [retries]
 * @returns {Promise<unknown>}
 */
async function fetchJsonRetry(url, options, retries = 2) {
  for (let i = 0; i <= retries; i++) {
    try {
      const { body } = await requestAsync(url, options)
      if (body && typeof body === 'object') return body
    } catch {}
    if (i < retries) await new Promise((r) => setTimeout(r, 250))
  }
  return null
}

/**
 * @returns {Promise<Board[]>}
 */
async function neteaseBoards() {
  const listBody = /** @type {NeteaseToplistResponse | null} */ (
    await fetchJsonRetry('https://music.163.com/api/toplist', {
      headers: { Referer: 'https://music.163.com/' },
      timeout: 10000,
    })
  )
  const list = listBody?.list || []
  // 官方前 4 张：飙升榜 / 新歌榜 / 原创榜 / 热歌榜
  const picks = list.filter((b) => b?.id && b?.name).slice(0, 4)
  const boards = await Promise.all(
    picks.map(async (b) => {
      const detail = /** @type {NeteaseDetailResponse | null} */ (
        await fetchJsonRetry(
          'https://music.163.com/api/v3/playlist/detail?id=' + encodeURIComponent(String(b.id)),
          { headers: { Referer: 'https://music.163.com/' }, timeout: 10000 },
        )
      )
      const playlist = detail?.playlist || {}
      // playlist.tracks 通常只有 10 首，完整曲目在 trackIds（热歌榜可达 200）。
      // 用 song/detail 批量按 id 补全：按真实 trackIds 全量补全，不设固定上限。
      // 接口对单次请求体大小敏感，分批 100 个 id 请求后合并，保证 200 首也能拿全。
      let raw = playlist.tracks || []
      const ids = (playlist.trackIds || [])
        .map((x) => x.id)
        .filter((id) => id !== undefined)
        .slice(0, LX_BOARD_HARD_CAP)
      if (ids.length > raw.length) {
        try {
          // 分批请求之间互不依赖，整批并发，单榜补全耗时从「批数 × 往返」
          // 压到「一趟往返」。
          /** @type {(number | string)[][]} */
          const chunks = []
          for (let i = 0; i < ids.length; i += 100) chunks.push(ids.slice(i, i + 100))
          const parts = await Promise.all(
            chunks.map(async (chunk) => {
              const c = encodeURIComponent(
                JSON.stringify(chunk.map((id) => ({ id }))),
              )
              const full = /** @type {NeteaseDetailResponse | null} */ (
                await fetchJsonRetry('https://music.163.com/api/v3/song/detail', {
                  method: 'POST',
                  body: 'c=' + c,
                  headers: {
                    Referer: 'https://music.163.com/',
                    'content-type': 'application/x-www-form-urlencoded',
                  },
                  timeout: 10000,
                })
              )
              return full?.songs || []
            }),
          )
          const all = parts.flat()
          if (all.length) raw = all
        } catch {
          /* 补全失败则保留原始 tracks */
        }
      }
      const tracks = raw
        .slice(0, LX_BOARD_HARD_CAP)
        .map(normalizeWyTrack)
        .filter((track) => track !== null)
      return {
        id: 'wy-' + String(b.id),
        name: b.name || '',
        platform: 'wy',
        sub: b.updateFrequency || '网易云音乐官方榜单',
        tracks,
      }
    }),
  )
  return boards.filter((b) => b.tracks.length > 0)
}

/**
 * @returns {Promise<Board[]>}
 */
async function kugouBoards() {
  const listBody = /** @type {KgRankListResponse | null} */ (
    await fetchJsonRetry('https://mobileservice.kugou.com/api/v3/rank/list?version=9108', { timeout: 10000 }, 3)
  )
  /** @type {KgRank[]} */
  let infos = listBody?.data?.info || []
  // rank/list 偶发返回空，兜底用经典 rankid（TOP500 / 飙升榜）
  if (!infos.length) {
    infos = [
      { rankid: 8888, rankname: 'TOP500' },
      { rankid: 6666, rankname: '飙升榜' },
    ]
  }
  const picks = infos.filter((b) => b?.rankid && b?.rankname).slice(0, 4)
  const boards = await Promise.all(
    picks.map(async (b) => {
      // 一次把 pagesize 给到硬上限：实测酷狗对 pagesize=1000 只返回该榜真实
      // total（如 TOP500=500），无需先取 100 首拿 total 再补拉，省一趟往返。
      const full = /** @type {KgRankSongResponse | null} */ (
        await fetchJsonRetry(
          'https://mobileservice.kugou.com/api/v3/rank/song?rankid=' +
            encodeURIComponent(String(b.rankid)) +
            '&page=1&pagesize=' +
            LX_BOARD_HARD_CAP +
            '&version=9108',
          { timeout: 15000 },
          3,
        )
      )
      const total = Math.min(Number(full?.data?.total) || 0, LX_BOARD_HARD_CAP)
      let info = full?.data?.info || []
      // 极少数榜返回条数小于 total（接口自己截断）时再补一次，正常榜单不会走到这里。
      if (total > info.length) {
        const more = /** @type {KgRankSongResponse | null} */ (
          await fetchJsonRetry(
            'https://mobileservice.kugou.com/api/v3/rank/song?rankid=' +
              encodeURIComponent(String(b.rankid)) +
              '&page=1&pagesize=' +
              total +
              '&version=9108',
            { timeout: 15000 },
            3,
          )
        )
        if ((more?.data?.info || []).length >= info.length) info = more?.data?.info || []
      }
      const tracks = info
        .slice(0, LX_BOARD_HARD_CAP)
        .map(normalizeKgTrack)
        .filter((track) => track !== null)
      return { id: 'kg-' + String(b.rankid), name: b.rankname || '', platform: 'kg', sub: '酷狗音乐官方榜单', tracks }
    }),
  )
  return boards.filter((b) => b.tracks.length > 0)
}

// QQ 音乐官方榜单：c.y.qq.com 的 toplist CGI 实测可用（24 个有效榜，字段与搜索一致）。
// 曲目带 songmid，交给 getPlayUrl 的 QQ 官方 vkey 链路解析，播放稳定。
/**
 * @param {TxTrack | undefined} s
 * @returns {BoardTrack | null}
 */
function normalizeTxBoardSong(s) {
  if (!s) return null
  const mid = s.songmid || s.strMediaMid || ''
  if (!mid) return null
  const name = s.songname || s.songorig || ''
  const artists = (s.singer || [])
    .map((a) => a.name || '')
    .filter(Boolean)
    .join(' / ')
  const albummid = s.albummid || ''
  return {
    platform: 'tx',
    mid,
    title: name,
    artist: artists,
    image: albummid ? `https://y.qq.com/music/photo_new/T002R300x300M000${albummid}.jpg?max_age=2592000` : '',
    duration: Number(s.interval || 0),
    musicInfo: { id: mid, songmid: mid, name, singer: artists, album: s.albumname || '', albummid },
  }
}

// 选取曲目质量高、覆盖面广的官方榜（排除 MV 榜 0 首 / 有声榜等非音乐榜）。
// name 以榜单详情 topinfo.ListName 为准，fallback 仅作详情偶发失败时的兜底。
const QQ_BOARD_PICKS = [
  { id: 26, fallback: 'QQ 热歌榜' },
  { id: 4, fallback: 'QQ 流行指数榜' },
  { id: 27, fallback: 'QQ 新歌榜' },
  { id: 62, fallback: 'QQ 飙升榜' },
  { id: 60, fallback: 'QQ 抖音热歌榜' },
  { id: 28, fallback: 'QQ 网络歌曲榜' },
  { id: 63, fallback: 'QQ DJ 舞曲榜' },
  { id: 65, fallback: 'QQ 国风热歌榜' },
  { id: 29, fallback: 'QQ 影视金曲榜' },
  { id: 64, fallback: 'QQ 综艺新歌榜' },
  { id: 36, fallback: 'QQ K 歌金曲榜' },
  { id: 5, fallback: 'QQ 内地榜' },
  { id: 58, fallback: 'QQ 说唱榜' },
  { id: 57, fallback: 'QQ 电音榜' },
  { id: 3, fallback: 'QQ 欧美榜' },
  { id: 78, fallback: 'QQ 国乐榜' },
]

/**
 * @returns {Promise<Board[]>}
 */
async function qqBoards() {
  const boards = await Promise.all(
    QQ_BOARD_PICKS.map(async (p) => {
      const d = /** @type {QqBoardResponse | null} */ (
        await fetchJsonRetry(
          'https://c.y.qq.com/v8/fcg-bin/fcg_v8_toplist_cp.fcg?topid=' +
            p.id +
            '&format=json&inCharset=utf-8&outCharset=utf-8',
          { timeout: 10000 },
        )
      )
      const name = d?.topinfo?.ListName || p.fallback
      const tracks = (d?.songlist || [])
        .map((x) => normalizeTxBoardSong(x && x.data))
        .filter((track) => track !== null)
        .slice(0, LX_BOARD_HARD_CAP)
      return { id: 'tx-' + p.id, name, platform: 'tx', sub: 'QQ 音乐官方榜单', tracks }
    }),
  )
  return boards.filter((b) => b.tracks.length > 0)
}

// 酷我官方榜单接口需 CSRF token，实测页面拿不到 cookie、移动端 403，改用官方搜索的多组主题热词聚合。
// 曲目来自酷我官方搜索接口、由落雪音源解析播放，文案标注为搜索热度（非官方榜单）。
// id 需带主题后缀，避免多张酷我榜 id 冲突（contextLists / 去重 key 都依赖 board.id）。
/**
 * @param {string} platform
 * @param {string} name
 * @param {string[]} words
 * @param {string} sub
 * @param {string} idSuffix
 * @returns {Promise<Board>}
 */
async function aggregationBoard(platform, name, words, sub, idSuffix) {
  // 每个热词分页拉全（searchAll），聚合去重后接入；走 cachedSearchAll，重叠热词只请求一次。
  const results = await Promise.all(
    words.map((w) => cachedSearchAll(w, platform, KW_BOARD_WANT).catch(() => [])),
  )
  /** @type {Map<string, { item: import('./search.cjs').SearchTrack, n: number }>} */
  const freq = new Map()
  /** @type {string[]} */
  const order = []
  for (const list of results) {
    if (!Array.isArray(list)) continue
    for (const item of list) {
      if (item.platform !== platform) continue
      const key = item.mid || item.title
      if (!freq.has(key)) {
        freq.set(key, { item, n: 0 })
        order.push(key)
      }
      const entry = freq.get(key)
      if (entry) entry.n += 1
    }
  }
  const tracks = order
    .map((k) => freq.get(k))
    .filter((entry) => entry !== undefined)
    .sort((a, b) => b.n - a.n)
    .map((x) => x.item)
    .slice(0, LX_BOARD_HARD_CAP)
  return { id: platform + '-' + (idSuffix || 'hot'), name, platform, sub, tracks }
}

// 酷我：官方榜接口不可用，用多组主题热词各聚合成一张歌单，id 用主题名拼音避免冲突。
// 每个词只取 60 首（2 页）：100 个请求的突发容易被酷我限流，返回大量空页导致整张榜消失。
const KW_BOARD_WANT = 60
const KW_THEMES = [
  { suffix: 'hot', name: '酷我热歌榜', words: ['热门', '流行', '经典', '网络'] },
  { suffix: 'douyin', name: '酷我抖音榜', words: ['抖音', '短视频', '神曲', '网红'] },
  { suffix: 'oldies', name: '酷我怀旧榜', words: ['怀旧', '经典老歌', '80后', '90后'] },
  { suffix: 'love', name: '酷我情歌榜', words: ['情歌', '伤感', '恋爱', '失恋'] },
  { suffix: 'dj', name: '酷我 DJ 榜', words: ['dj', '舞曲', '嗨曲', '重低音'] },
]

/**
 * @returns {Promise<Board[]>}
 */
async function kwBoards() {
  const boards = await Promise.all(
    KW_THEMES.map((t) =>
      aggregationBoard('kw', t.name, t.words, '酷我音乐 · 搜索热度（非官方榜单）', t.suffix).catch(
        () => null,
      ),
    ),
  )
  return /** @type {Board[]} */ (boards.filter((b) => b !== null && b.tracks.length > 0))
}

const getOfficialBoards = makeBoardGroup({
  file: OFFICIAL_BOARDS_FILE,
  // 首段：网易 / 酷狗 / QQ 官方榜单（24 张，约 32 个上游请求）。
  load: async () => {
    const [wy, kg, tx] = await Promise.all([
      neteaseBoards().catch(() => []),
      kugouBoards().catch(() => []),
      qqBoards().catch(() => []),
    ])
    return [...wy, ...kg, ...tx]
  },
})

const getAggregatedBoards = makeBoardGroup({
  file: KW_BOARDS_FILE,
  // 第二段：酷我搜索热度聚合榜（20 个热词 × 2 页 = 40 个上游请求）。
  // 这段如果和官方榜单一起发，会把首屏挤到并发队列后面；由渲染层等主题歌单/热度推荐落地后再请求。
  load: () => kwBoards().catch(() => []),
})

/**
 * @returns {Promise<BoardResult>}
 */
async function getToplist() {
  // 兼容入口：一次拿全两段（官方 + 聚合）。页面首屏走 getOfficialBoards 两段式。
  const [official, aggregated] = await Promise.all([getOfficialBoards(), getAggregatedBoards()])
  const boards = [...(official.boards || []), ...(aggregated.boards || [])]
  return { ok: boards.length > 0, boards, msg: boards.length ? '' : '榜单暂时无法加载' }
}

module.exports = {
  KW_BOARDS_FILE,
  getAggregatedBoards,
  getOfficialBoards,
  getToplist,
  readBoardsSnapshot,
}
