/*
 * 落雪音源 · 搜索
 *
 * 各平台单页上限不同，聚合歌单需要分页累加；重叠热词用短期缓存合并，
 * 避免首屏对同一关键词重复发几百个请求。
 */
const { requestAsync } = require('./http-client.cjs')
const { getSourcePrefs } = require('./source-prefs.cjs')
const { kuwoAlbumCover } = require('./kuwo.cjs')

// ---------- 搜索：构造各平台 musicInfo ----------
// tx 需 songmid；wy 需 id；kg 需 hash；kw 需 id；mg 需 copyrightId
// 各平台单次搜索的硬上限（实测）：QQ n>50 直接返回空、酷狗 pagesize 上限 30、酷我 rn 30。
// 聚合歌单要"有多少接多少"，只能分页累加，不能把单次 count 调大。
const SEARCH_PAGE_SIZE = { tx: 50, wy: 50, kw: 30, kg: 30 }
// 聚合类歌单每个热词最多翻多少页（安全边界，防止无限翻页拖垮加载）。
// 5 页 ≈ QQ 250 / 酷狗 150 / 酷我 150 首每热词，多热词聚合去重后已足够丰富。
const LX_SEARCH_MAX_PAGES = 5

async function searchTx(keyword, page = 1, signal) {
  const url =
    'https://c.y.qq.com/soso/fcgi-bin/client_search_cp?w=' +
    encodeURIComponent(keyword) +
    `&format=json&n=${SEARCH_PAGE_SIZE.tx}&p=${page}`
  const { body } = await requestAsync(url, { signal })
  const list = body?.data?.song?.list || []
  return list.map((s) => {
    // albummid 为空时不能拼 URL，否则会生成 T002R300x300M000.jpg 这种必然 404 的地址。
    const albummid = s.albummid || ''
    return {
      mid: s.songmid,
      title: s.songname,
      artist: (s.singer || []).map((x) => x.name).join(' / '),
      album: s.albumname,
      duration: s.interval || 0,
      image: albummid
        ? `https://y.qq.com/music/photo_new/T002R300x300M000${albummid}.jpg?max_age=2592000`
        : '',
      platform: 'tx',
      musicInfo: {
        id: s.songmid,
        songmid: s.songmid,
        name: s.songname,
        singer: (s.singer || []).map((x) => x.name).join(' / '),
        album: s.albumname,
        albummid,
      },
    }
  })
}

async function searchWy(keyword, page = 1, signal) {
  const size = SEARCH_PAGE_SIZE.wy
  const url =
    'https://music.163.com/api/search/get/web?s=' +
    encodeURIComponent(keyword) +
    `&type=1&offset=${(page - 1) * size}&limit=${size}`
  const { body } = await requestAsync(url, { headers: { Referer: 'https://music.163.com/' }, signal })
  const songs = body?.result?.songs || []
  return songs.map((s) => ({
    mid: String(s.id),
    title: s.name,
    artist: (s.artists || s.ar || []).map((x) => x.name).join(' / '),
    album: s.album?.name || '',
    duration: Math.round((s.duration || 0) / 1000),
    image: s.album?.picUrl || s.album?.blurPicUrl || '',
    platform: 'wy',
    musicInfo: {
      id: String(s.id),
      name: s.name,
      singer: (s.artists || s.ar || []).map((x) => x.name).join(' / '),
      album: s.album?.name || '',
    },
  }))
}

// 酷我/酷狗接口把字段里的符号做了 JSON 转义直接返回（"周杰伦\u0026五月天"，有时还会是
// 双重转义 "\\u0026"），当普通字符串用就会原样显示成 \u0026。这里把整串反斜杠 + uXXXX
// 一起还原成真实字符（&、<、> 等）。
const unescapeUnicode = (v) =>
  typeof v === 'string'
    ? v
        .replace(/\\+u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
        // 酷我搜索偶尔回 HTML 实体的 &nbsp; / &amp;，列表里会原样露出，统一还原。
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&quot;/gi, '"')
        .replace(/&#0*39;/g, "'")
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
    : v

async function searchKw(keyword, page = 1, signal) {
  const url =
    'https://search.kuwo.cn/r.s?all=' +
    encodeURIComponent(keyword) +
    `&ft=music&itemset=web_2013&client=kt&pn=${page - 1}&rn=${SEARCH_PAGE_SIZE.kw}&rformat=json&encoding=utf8`
  const { body } = await requestAsync(url, { signal })
  // 酷我返回单引号字面量，转成合法 JSON
  let json = body
  if (typeof body === 'string') {
    try {
      // 故意匹配控制字符：接口偶尔回带 \x00-\x1F 的脏字符，直接 JSON.parse 会失败
      // eslint-disable-next-line no-control-regex
      const cleaned = body.replace(/[\x00-\x1F]/g, '')
      // 先按标准 JSON 解析。只有确实解析失败才把单引号转双引号，否则合法 JSON 里的撇号（如 Don't Stop）会被全局替换成双引号而解析失败。
      try {
        json = JSON.parse(cleaned)
      } catch {
        json = JSON.parse(cleaned.replace(/'/g, '"'))
      }
    } catch {
      json = {}
    }
  }
  let list = json?.abslist
  if (!list) return []
  if (!Array.isArray(list)) list = [list]
  return list.map((s) => ({
    mid: String(s.MUSICRID || s.SONGID || ''),
    title: unescapeUnicode(s.SONGNAME) || '',
    artist: unescapeUnicode(s.ARTIST) || '',
    album: unescapeUnicode(s.ALBUM) || '',
    duration: Number(s.DURATION || 0),
    // 搜索接口只给 web_albumpic_short 路径；拼成 300px 专辑封面，避免榜单/列表全是灰音符。
    image: kuwoAlbumCover(s.web_albumpic_short || s.PICPATH),
    platform: 'kw',
    musicInfo: {
      id: String(s.MUSICRID || s.SONGID || ''),
      rid: String(s.MUSICRID || ''),
      name: unescapeUnicode(s.SONGNAME) || '',
      singer: unescapeUnicode(s.ARTIST) || '',
      album: unescapeUnicode(s.ALBUM) || '',
    },
  }))
}

async function searchKg(keyword, page = 1, signal) {
  // mobilecdn.kugou.com 的证书经常和 CDN 节点不匹配（TLS 校验直接失败），与榜单同一个 mobileservice 域名稳定可用；返回结构一致，还带 union_cover。
  const url =
    'https://mobileservice.kugou.com/api/v3/search/song?keyword=' +
    encodeURIComponent(keyword) +
    `&page=${page}&pagesize=${SEARCH_PAGE_SIZE.kg}&format=json`
  const { body } = await requestAsync(url, { signal })
  const list = body?.data?.info || []
  return list.map((s) => {
    const cover = String(s.trans_param?.union_cover || s.album_sizable_cover || '').replace('{size}', '300')
    return {
      mid: s.hash || '',
      title: unescapeUnicode(s.songname || s.song_name) || '',
      artist: unescapeUnicode(s.singername) || '',
      album: unescapeUnicode(s.albumname || s.album_name) || '',
      duration: Number(s.duration || 0),
      image: cover.replace(/^http:/i, 'https:'),
      platform: 'kg',
      musicInfo: {
        hash: s.hash || '',
        '320hash': s['320hash'] || '',
        sqhash: s.sqhash || '',
        album_id: s.album_id || '',
        name: unescapeUnicode(s.songname || s.song_name) || '',
        singer: unescapeUnicode(s.singername) || '',
        album: unescapeUnicode(s.albumname || s.album_name) || '',
      },
    }
  })
}

const SEARCHERS = { tx: searchTx, wy: searchWy, kw: searchKw, kg: searchKg }
function sourceKeys(platform) {
  const prefs = getSourcePrefs()
  if (platform && SEARCHERS[platform]) return prefs.enabled[platform] ? [platform] : []
  return prefs.order.filter((id) => prefs.enabled[id] && SEARCHERS[id])
}
async function search(keyword, platform, count, page = 1, signal) {
  // 用户手动搜索：按页取（count 为单页大小）。未指定平台则按设置的优先级并行搜启用平台。
  const keys = sourceKeys(platform)
  const at = Math.max(1, Math.floor(Number(page) || 1))
  const results = await Promise.all(
    keys.map((k) =>
      SEARCHERS[k](keyword, at, signal).catch((err) => {
        // 取消不是单个平台失败，不能吞掉后继续等其他平台。
        if (err?.name === 'AbortError') throw err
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
async function searchAllOne(keyword, platform, want) {
  const fetcher = SEARCHERS[platform]
  if (!fetcher) return []
  const out = []
  const size = SEARCH_PAGE_SIZE[platform] || 30
  const target = Math.max(1, want || 200)
  const pages = Math.min(LX_SEARCH_MAX_PAGES, Math.ceil(target / size))
  let emptyStreak = 0
  for (let page = 1; page <= pages && out.length < target; page++) {
    let list = []
    try {
      list = await fetcher(keyword, page)
    } catch (_) {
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

async function searchAll(keyword, platform, want) {
  const keys = sourceKeys(platform)
  const groups = await Promise.all(keys.map((k) => searchAllOne(keyword, k, want).catch(() => [])))
  return groups.flat().filter(Boolean)
}
const searchCache = new Map()
const SEARCH_CACHE_TTL = 3 * 60 * 1000
const SEARCH_CACHE_MAX = 32
function pruneSearchCache() {
  const now = Date.now()
  for (const [k, v] of searchCache) {
    if (now - v.t >= SEARCH_CACHE_TTL) searchCache.delete(k)
  }
  while (searchCache.size > SEARCH_CACHE_MAX) searchCache.delete(searchCache.keys().next().value)
}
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
    .catch((e) => {
      searchCache.delete(key)
      throw e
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
