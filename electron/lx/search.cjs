/*
 * 落雪音源 · 搜索
 *
 * 各平台单页上限不同，聚合歌单需要分页累加；重叠热词用短期缓存合并，
 * 避免首屏对同一关键词重复发几百个请求。
 */
const { requestAsync } = require('./http-client.cjs')
const { getSourcePrefs } = require('./source-prefs.cjs')
const { kuwoAlbumCover } = require('./kuwo.cjs')

/**
 * 归一化后的搜索结果。字段与渲染层 Track 的必需子集一致，musicInfo 保留各平台取流所需参数。
 * @typedef {object} SearchTrack
 * @property {string} platform
 * @property {string} mid
 * @property {string} title
 * @property {string} artist
 * @property {string} album
 * @property {number} duration
 * @property {string} image
 * @property {Record<string, string>} musicInfo
 */

/** @typedef {(keyword: string, page?: number, signal?: AbortSignal | null) => Promise<SearchTrack[]>} Searcher */

/** @typedef {{ name?: string }} Singer */
/** @typedef {{ songmid?: string, songname?: string, albummid?: string, albumname?: string, interval?: number, singer?: Singer[] }} TxSong */
/** @typedef {{ data?: { song?: { list?: TxSong[] } } }} TxResponse */
/** @typedef {{ id?: number | string, name?: string, artists?: Singer[], ar?: Singer[], album?: { name?: string, picUrl?: string, blurPicUrl?: string, picId?: number | string }, duration?: number }} WySong */
/** @typedef {{ result?: { songs?: WySong[] } }} WyResponse */
/** @typedef {{ songs?: { id?: number | string, album?: { picUrl?: string } }[] }} WyDetailResponse */
/** @typedef {{ MUSICRID?: string, SONGID?: string, SONGNAME?: string, ARTIST?: string, ALBUM?: string, DURATION?: number | string, web_albumpic_short?: string, PICPATH?: string }} KwSong */
/** @typedef {{ abslist?: KwSong[] | KwSong }} KwResponse */
/** @typedef {{ hash?: string, '320hash'?: string, sqhash?: string, album_id?: string | number, songname?: string, song_name?: string, singername?: string, albumname?: string, album_name?: string, duration?: number, album_sizable_cover?: string, trans_param?: { union_cover?: string } }} KgSong */
/** @typedef {{ data?: { info?: KgSong[] } }} KgResponse */

// ---------- 搜索：构造各平台 musicInfo ----------
// tx 需 songmid；wy 需 id；kg 需 hash；kw 需 id；mg 需 copyrightId
// 各平台单次搜索的硬上限（实测）：QQ n>50 直接返回空、酷狗 pagesize 上限 30、酷我 rn 30。
// 聚合歌单要"有多少接多少"，只能分页累加，不能把单次 count 调大。
/** @type {Record<string, number>} */
const SEARCH_PAGE_SIZE = { tx: 50, wy: 50, kw: 30, kg: 30 }
// 聚合类歌单每个热词最多翻多少页（安全边界，防止无限翻页拖垮加载）。
// 5 页 ≈ QQ 250 / 酷狗 150 / 酷我 150 首每热词，多热词聚合去重后已足够丰富。
const LX_SEARCH_MAX_PAGES = 5

/**
 * @param {string} keyword
 * @param {number} [page]
 * @param {AbortSignal | null} [signal]
 * @returns {Promise<SearchTrack[]>}
 */
async function searchTx(keyword, page = 1, signal) {
  const url =
    'https://c.y.qq.com/soso/fcgi-bin/client_search_cp?w=' +
    encodeURIComponent(keyword) +
    `&format=json&n=${SEARCH_PAGE_SIZE.tx}&p=${page}`
  const response = /** @type {{ body: TxResponse }} */ (await requestAsync(url, { signal }))
  const list = response.body?.data?.song?.list || []
  return list.map((s) => {
    // albummid 为空时不能拼 URL，否则会生成 T002R300x300M000.jpg 这种必然 404 的地址。
    const albummid = s.albummid || ''
    const singer = (s.singer || []).map((x) => x.name || '').join(' / ')
    return {
      mid: String(s.songmid || ''),
      title: s.songname || '',
      artist: singer,
      album: s.albumname || '',
      duration: s.interval || 0,
      image: albummid
        ? `https://y.qq.com/music/photo_new/T002R300x300M000${albummid}.jpg?max_age=2592000`
        : '',
      platform: 'tx',
      musicInfo: {
        id: String(s.songmid || ''),
        songmid: String(s.songmid || ''),
        name: s.songname || '',
        singer,
        album: s.albumname || '',
        albummid,
      },
    }
  })
}

/**
 * @param {string} keyword
 * @param {number} [page]
 * @param {AbortSignal | null} [signal]
 * @returns {Promise<SearchTrack[]>}
 */
async function searchWy(keyword, page = 1, signal) {
  const size = SEARCH_PAGE_SIZE.wy
  const url =
    'https://music.163.com/api/search/get/web?s=' +
    encodeURIComponent(keyword) +
    `&type=1&offset=${(page - 1) * size}&limit=${size}`
  const response = /** @type {{ body: WyResponse }} */ (
    await requestAsync(url, { headers: { Referer: 'https://music.163.com/' }, signal })
  )
  const songs = response.body?.result?.songs || []
  const tracks = songs.map((s) => {
    const singer = (s.artists || s.ar || []).map((x) => x.name || '').join(' / ')
    return {
      mid: String(s.id || ''),
      title: s.name || '',
      artist: singer,
      album: s.album?.name || '',
      duration: Math.round((s.duration || 0) / 1000),
      image: s.album?.picUrl || s.album?.blurPicUrl || '',
      platform: 'wy',
      musicInfo: {
        id: String(s.id || ''),
        name: s.name || '',
        singer,
        album: s.album?.name || '',
      },
    }
  })
  /*
   * 搜索接口只返回 album.picId（数字），不返回 picUrl，直接映射会让落雪·WY 整列没有封面。
   * 有缺图时批量查一次详情接口拿真实 CDN 地址；详情接口按 id 数组一次能查完整页，
   * 不会变成每首歌一个请求。补图失败不影响搜索结果本身，留空显示占位图。
   */
  const missing = tracks.filter((t) => !t.image && t.mid)
  if (missing.length) {
    try {
      const ids = missing.map((t) => t.mid).join(',')
      const detail = /** @type {{ body: WyDetailResponse }} */ (
        await requestAsync(`https://music.163.com/api/song/detail?ids=[${ids}]`, {
          headers: { Referer: 'https://music.163.com/' },
          signal,
        })
      )
      /** @type {Map<string, string>} */
      const coverById = new Map()
      for (const s of detail.body?.songs || []) {
        // 详情接口给的是 http 地址，页面是 https，直接引用会被混合内容拦截。
        const pic = String(s?.album?.picUrl || '').replace(/^http:/i, 'https:')
        if (pic) coverById.set(String(s.id || ''), pic)
      }
      for (const t of missing) t.image = coverById.get(t.mid) || ''
    } catch {
      // 忽略：封面缺失只影响观感，不能让整次搜索失败。
    }
  }
  return tracks
}

// 酷我/酷狗接口把字段里的符号做了 JSON 转义直接返回（"周杰伦\u0026五月天"，有时还会是
// 双重转义 "\\u0026"），当普通字符串用就会原样显示成 \u0026。这里把整串反斜杠 + uXXXX
// 一起还原成真实字符（&、<、> 等）。
/**
 * @param {unknown} value
 * @returns {string}
 */
function unescapeUnicode(value) {
  if (typeof value !== 'string') return ''
  return value
    .replace(/\\+u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
}

/**
 * @param {string} keyword
 * @param {number} [page]
 * @param {AbortSignal | null} [signal]
 * @returns {Promise<SearchTrack[]>}
 */
async function searchKw(keyword, page = 1, signal) {
  const url =
    'https://search.kuwo.cn/r.s?all=' +
    encodeURIComponent(keyword) +
    `&ft=music&itemset=web_2013&client=kt&pn=${page - 1}&rn=${SEARCH_PAGE_SIZE.kw}&rformat=json&encoding=utf8`
  const { body } = await requestAsync(url, { signal })
  let json = /** @type {KwResponse} */ ({})
  if (typeof body === 'string') {
    try {
      // 故意剔除控制字符：接口偶尔回带 \p{Cc} 类脏字符，直接 JSON.parse 会失败。
      // 用 Unicode 属性转义代替字面量控制字符，既覆盖 C0/C1，也不用压 eslint 规则。
      const cleaned = body.replace(/\p{Cc}/gu, '')
      // 先按标准 JSON 解析。只有确实解析失败才把单引号转双引号，否则合法 JSON 里的撇号（如 Don't Stop）会被全局替换成双引号而解析失败。
      try {
        json = /** @type {KwResponse} */ (JSON.parse(cleaned))
      } catch {
        json = /** @type {KwResponse} */ (JSON.parse(cleaned.replace(/'/g, '"')))
      }
    } catch {
      json = {}
    }
  } else if (body && typeof body === 'object') {
    json = /** @type {KwResponse} */ (body)
  }
  const rawList = json?.abslist
  if (!rawList) return []
  const list = Array.isArray(rawList) ? rawList : [rawList]
  return list.map((s) => ({
    mid: String(s.MUSICRID || s.SONGID || ''),
    title: unescapeUnicode(s.SONGNAME),
    artist: unescapeUnicode(s.ARTIST),
    album: unescapeUnicode(s.ALBUM),
    duration: Number(s.DURATION || 0),
    // 搜索接口只给 web_albumpic_short 路径；拼成 300px 专辑封面，避免榜单/列表全是灰音符。
    image: kuwoAlbumCover(s.web_albumpic_short || s.PICPATH),
    platform: 'kw',
    musicInfo: {
      id: String(s.MUSICRID || s.SONGID || ''),
      rid: String(s.MUSICRID || ''),
      name: unescapeUnicode(s.SONGNAME),
      singer: unescapeUnicode(s.ARTIST),
      album: unescapeUnicode(s.ALBUM),
    },
  }))
}

/**
 * @param {string} keyword
 * @param {number} [page]
 * @param {AbortSignal | null} [signal]
 * @returns {Promise<SearchTrack[]>}
 */
async function searchKg(keyword, page = 1, signal) {
  // mobilecdn.kugou.com 的证书经常和 CDN 节点不匹配（TLS 校验直接失败），与榜单同一个 mobileservice 域名稳定可用；返回结构一致，还带 union_cover。
  const url =
    'https://mobileservice.kugou.com/api/v3/search/song?keyword=' +
    encodeURIComponent(keyword) +
    `&page=${page}&pagesize=${SEARCH_PAGE_SIZE.kg}&format=json`
  const response = /** @type {{ body: KgResponse }} */ (await requestAsync(url, { signal }))
  const list = response.body?.data?.info || []
  return list.map((s) => {
    const cover = String(s.trans_param?.union_cover || s.album_sizable_cover || '').replace('{size}', '300')
    return {
      mid: String(s.hash || ''),
      title: unescapeUnicode(s.songname || s.song_name),
      artist: unescapeUnicode(s.singername),
      album: unescapeUnicode(s.albumname || s.album_name),
      duration: Number(s.duration || 0),
      image: cover.replace(/^http:/i, 'https:'),
      platform: 'kg',
      musicInfo: {
        hash: String(s.hash || ''),
        '320hash': String(s['320hash'] || ''),
        sqhash: String(s.sqhash || ''),
        album_id: String(s.album_id || ''),
        name: unescapeUnicode(s.songname || s.song_name),
        singer: unescapeUnicode(s.singername),
        album: unescapeUnicode(s.albumname || s.album_name),
      },
    }
  })
}

/** @type {Record<string, Searcher>} */
const SEARCHERS = { tx: searchTx, wy: searchWy, kw: searchKw, kg: searchKg }
/**
 * @param {string} platform
 * @returns {string[]}
 */
function sourceKeys(platform) {
  const prefs = getSourcePrefs()
  if (platform && SEARCHERS[platform]) return prefs.enabled[platform] ? [platform] : []
  return prefs.order.filter((id) => prefs.enabled[id] && SEARCHERS[id])
}

/**
 * @param {string} keyword
 * @param {string} platform
 * @param {number} count
 * @param {number} [page]
 * @param {AbortSignal | null} [signal]
 * @returns {Promise<SearchTrack[]>}
 */
async function search(keyword, platform, count, page = 1, signal) {
  // 用户手动搜索：按页取（count 为单页大小）。未指定平台则按设置的优先级并行搜启用平台。
  const keys = sourceKeys(platform)
  const at = Math.max(1, Math.floor(Number(page) || 1))
  const results = await Promise.all(
    keys.map((k) =>
      SEARCHERS[k](keyword, at, signal).catch((/** @type {unknown} */ err) => {
        // 取消不是单个平台失败，不能吞掉后继续等其他平台。
        if (err instanceof Error && err.name === 'AbortError') throw err
        return []
      }),
    ),
  )
  return results
    .flat()
    .filter(Boolean)
    .slice(0, Math.max(1, count || 20))
}

// 聚合歌单专用：分页拉全直到拿够 want、某页空、或达到安全页数上限。
// platform 为空时并行拉全部平台后合并（主题歌单/热度推荐跨平台用）。
/**
 * @param {string} keyword
 * @param {string} platform
 * @param {number} want
 * @returns {Promise<SearchTrack[]>}
 */
async function searchAllOne(keyword, platform, want) {
  const fetcher = SEARCHERS[platform]
  if (!fetcher) return []
  /** @type {SearchTrack[]} */
  const out = []
  const size = SEARCH_PAGE_SIZE[platform] || 30
  const target = Math.max(1, want || 200)
  const pages = Math.min(LX_SEARCH_MAX_PAGES, Math.ceil(target / size))
  let emptyStreak = 0
  for (let page = 1; page <= pages && out.length < target; page++) {
    /** @type {SearchTrack[]} */
    let list = []
    try {
      list = await fetcher(keyword, page)
    } catch {
      emptyStreak += 1
      if (emptyStreak >= 2) break
      continue
    }
    if (!list.length) {
      emptyStreak += 1
      if (emptyStreak >= 2) break
      continue
    }
    emptyStreak = 0
    out.push(...list)
    if (list.length < size) break // 不满一页 = 该词结果已到尽头
  }
  return out.slice(0, target)
}

/**
 * @param {string} keyword
 * @param {string} platform
 * @param {number} want
 * @returns {Promise<SearchTrack[]>}
 */
async function searchAll(keyword, platform, want) {
  const keys = sourceKeys(platform)
  const groups = await Promise.all(keys.map((k) => searchAllOne(keyword, k, want).catch(() => [])))
  return groups.flat().filter(Boolean)
}

/** @type {Map<string, { t: number, p: Promise<SearchTrack[]> }>} */
const searchCache = new Map()
const SEARCH_CACHE_TTL = 3 * 60 * 1000
const SEARCH_CACHE_MAX = 32
function pruneSearchCache() {
  const now = Date.now()
  for (const [k, v] of searchCache) {
    if (now - v.t >= SEARCH_CACHE_TTL) searchCache.delete(k)
  }
  while (searchCache.size > SEARCH_CACHE_MAX) {
    const oldest = searchCache.keys().next().value
    if (oldest === undefined) break
    searchCache.delete(oldest)
  }
}

/**
 * @param {string} keyword
 * @param {string} platform
 * @param {number} count
 * @returns {Promise<SearchTrack[]>}
 */
function cachedSearchAll(keyword, platform, count) {
  // 平台开关/顺序变化后，同一关键词的结果集合不同，缓存键必须带上当前启用序列，否则刚关掉的平台会从 3 分钟缓存里继续冒出来。
  const key = 'all|' + sourceKeys(platform).join(',') + '|' + keyword + '|' + (platform || '') + '|' + count
  const hit = searchCache.get(key)
  if (hit && Date.now() - hit.t < SEARCH_CACHE_TTL) return hit.p
  if (hit) searchCache.delete(key)
  const p = searchAll(keyword, platform, count)
    .then((list) => {
      // 空结果不写缓存：上游限流/超时也会被 searchAllOne 吞成 []，缓存 3 分钟会把
      // 「酷我某主题榜整张消失」固定下来；空结果下次重新请求即可。
      if (list.length) searchCache.set(key, { t: Date.now(), p: Promise.resolve(list) })
      else searchCache.delete(key)
      pruneSearchCache()
      return list
    })
    .catch((err) => {
      searchCache.delete(key)
      throw err
    })
  searchCache.set(key, { t: Date.now(), p })
  pruneSearchCache()
  return p
}

module.exports = {
  SEARCHERS,
  cachedSearchAll,
  search,
  searchAll,
  sourceKeys,
}
