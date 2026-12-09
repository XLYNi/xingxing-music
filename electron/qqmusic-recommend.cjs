/* QQ 音乐推荐与榜单：雷达/电台/热歌榜，分页并发去重并支持续拉。 */
const { errorMessage } = require('./lib/errors.cjs')
const { getApi, mapSong, requestCgi } = require('./qqmusic-client.cjs')
const { getCookie } = require('./qqmusic-auth.cjs')

/** @typedef {import('./qqmusic-types.cjs').QqSong} QqSong */
/** @typedef {import('./qqmusic-types.cjs').QqMappedTrack} QqMappedTrack */
/** @typedef {import('./qqmusic-types.cjs').QqSdkApi} QqSdkApi */
/** @typedef {import('./qqmusic-types.cjs').QqRadarResponse} QqRadarResponse */
/** @typedef {import('./qqmusic-types.cjs').QqRadioResponse} QqRadioResponse */
/** @typedef {import('./qqmusic-types.cjs').QqHotDetailResponse} QqHotDetailResponse */
/** @typedef {import('./qqmusic-types.cjs').QqHotTracksResponse} QqHotTracksResponse */
// 分批并发拉取分页（小并发 + 短间隔：比纯串行快 3~4 倍，又不触发限流）
// fetchOne(page) 返回 Promise；extract(r) 返回该页曲目数组；返回去重后的曲目数组。
// N-ENDLESS：startPage 让无限流从上次续拉处继续翻页；excludeMids 排除已入队的旧歌，保证续拉拿到的是新的一批，不重复循环同一批。
/**
 * @template { { mid?: string | number, id?: string | number } } T
 * @param {number} totalPages
 * @param {(page: number) => Promise<unknown>} fetchOne
 * @param {(res: unknown) => T[]} extract
 * @param {number} batchSize
 * @param {number} gap
 * @param {number} [startPage]
 * @param {unknown[]} [excludeMids]
 * @returns {Promise<T[]>}
 */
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
  /** @type {T[]} */
  const list = []
  let failures = 0
  for (let base = 0; base < totalPages; base += batchSize) {
    /** @type {Array<Promise<T[]>>} */
    const jobs = []
    for (let p = base; p < Math.min(base + batchSize, totalPages); p++) {
      jobs.push(
        Promise.resolve()
          .then(() => fetchOne(startPage + p))
          .then(extract)
          .catch((err) => {
            failures += 1
            console.warn('[qqmusic] 分页失败:', startPage + p, errorMessage(err))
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
/**
 * @param {number} pages
 * @param {number} limit
 * @param {number} [startPage]
 * @param {unknown[]} [excludeMids]
 * @param {{ api?: QqSdkApi }} [deps] 测试注入 SDK；生产调用不传，走模块单例
 */
async function getGuess(pages = 0, limit = 0, startPage = 0, excludeMids = [], deps = {}) {
  const api = deps.api || (await getApi())
  const cookie = getCookie()
  if (!api.requestCgi) throw new Error('当前 QQ 音乐 API 版本不支持个性化推荐接口')
  // IPC 的 pages 不可信，最多 60 页，避免一次调用把推荐接口翻几百页。
  const totalPages = Math.min(60, Math.max(1, Number(pages) || 20))
  const opt = { platform: 'h5', sign: false, cookie: cookie || undefined, timeout: 10000 }
  const songs = await fetchPagesBatched(
    totalPages,
    /** @type {(page: number) => Promise<unknown>} */ (
      (page) =>
        requestCgi(
          api,
          'music.recommend.TrackRelationServer',
          'GetRadarSong',
          { Page: page },
          opt,
          `qq-radar-${page}`,
        )
    ),
    (r) => {
      const rows = /** @type {QqRadarResponse} */ (r)?.body?.VecSongs || []
      return /** @type {QqSong[]} */ (rows.map((x) => x && x.Track).filter(Boolean))
    },
    3,
    150,
    startPage,
    excludeMids,
  )
  const list = songs.map(mapSong)
  const out = limit > 0 ? list.slice(0, limit) : list
  // 只有首屏空才是异常：登录态偶发失效/风控时接口会回 200 空壳（tracks:null），
  // 前端把它当成功就不会再重试，卡片会一直空到重启。续拉撞空是正常"没更多了"，
  // 保持 ok:true 让 useEndlessFeed 用自己的连续空页计数收尾。
  const firstLoad = startPage === 0 && (!Array.isArray(excludeMids) || excludeMids.length === 0)
  if (!out.length && firstLoad) return { ok: false, msg: '雷达推荐暂时没有数据，请稍后重试' }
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
/**
 * @param {number} pages
 * @param {number} limit
 * @param {number} [startPage]
 * @param {unknown[]} [excludeMids]
 * @param {{ api?: QqSdkApi }} [deps] 测试注入 SDK；生产调用不传，走模块单例
 */
async function getRadioTrack(pages = 0, limit = 0, startPage = 0, excludeMids = [], deps = {}) {
  const api = deps.api || (await getApi())
  const cookie = getCookie()
  if (!api.requestCgi) throw new Error('当前 QQ 音乐 API 版本不支持电台推荐接口')
  // 同上，分页参数统一封顶。
  const totalPages = Math.min(60, Math.max(1, Number(pages) || 20))
  const opt = { platform: 'h5', sign: false, cookie: cookie || undefined, timeout: 10000 }
  const songs = await fetchPagesBatched(
    totalPages,
    /** @type {(page: number) => Promise<unknown>} */ (
      (page) =>
        requestCgi(
          api,
          'music.radioProxy.MbTrackRadioSvr',
          'get_radio_track',
          { id: 99, page },
          opt,
          `qq-radio-${page}`,
        )
    ),
    (r) => /** @type {QqSong[]} */ (/** @type {QqRadioResponse} */ (r)?.body?.tracks || []),
    2,
    120,
    startPage,
    excludeMids,
  )
  const list = songs.map(mapSong)
  const out = limit > 0 ? list.slice(0, limit) : list
  // 同上：电台接口在登录态飘忽时会返回 tracks:null 的空壳，首屏空必须当失败让前端重试；
  // 续拉撞空是正常收尾，交给 useEndlessFeed 的连续空页计数。
  const firstLoad = startPage === 0 && (!Array.isArray(excludeMids) || excludeMids.length === 0)
  if (!out.length && firstLoad) return { ok: false, msg: '猜你喜欢暂时没有数据，请稍后重试' }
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
  /** @type {(module: string, method: string, param: Record<string, unknown>, label: string) => Promise<unknown>} */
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
  const detail = /** @type {QqHotDetailResponse} */ (
    await req('music.musicToplist.Toplist', 'GetDetail', { topid: 26, begin: 0, num: 300 }, 'qq-hot-detail')
  )
  const d = detail?.body?.data || detail?.body?.GetDetail?.data || detail?.body?.req_0?.data || {}
  const songs = d.song || []
  const title = d.title || '巅峰榜·热歌'
  if (!songs.length) return { ok: false, msg: '榜单数据为空' }
  // 2) 批量把 songId 换成完整曲目（拿 mid / 歌手 / 专辑 / 封面）
  const ids = /** @type {Array<string | number>} */ (
    songs.map((s) => s.songId).filter((id) => id !== undefined && id !== null)
  )
  /** @type {QqMappedTrack[]} */
  const tracks = []
  let failedBatches = 0
  const BATCH = 60
  for (let i = 0; i < ids.length; i += BATCH) {
    const chunk = ids.slice(i, i + BATCH)
    /** @type {QqHotTracksResponse | undefined} */
    let info
    try {
      info = /** @type {QqHotTracksResponse} */ (
        await req(
          'music.trackInfo.UniformRuleCtrl',
          'CgiGetTrackInfo',
          { ids: chunk, types: chunk.map(() => 0) },
          `qq-hot-tracks-${i}`,
        )
      )
    } catch (err) {
      failedBatches += 1
      console.warn('[qqmusic] 榜单曲目批次失败:', i, errorMessage(err))
      continue
    }
    // 上游结构有两种：嵌套在 CgiGetTrackInfo/req_0 下，或直接平铺在 body.tracks。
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

module.exports = { getGuess, getRadioTrack, getHot }
