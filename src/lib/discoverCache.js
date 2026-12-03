/*
 * 在线音源首屏缓存（discover 快照）。目的：冷启动/首次进页时先用上次的列表把卡片画出来，再在后台刷新，避免每次打开都要盯着 3–7 秒的骨架。只缓存内容流，不缓存"我的收藏/喜欢/最近播放"
 * 这类私人歌单——退出登录后不该在别人的会话里闪出上一账号的歌单封面。
 */
const STORE_KEY = 'xx-discover-cache-v1'
const VERSION = 1
// 卡片只需要一首封面 + 少量预览；列表页会自己重拉，所以缓存不需要全量。
const MAX_TRACKS = 20
const PRIVATE_KEYS = new Set(['favorite', 'neteaseFavorite', 'qishuiLiked', 'qishuiRecent'])

/** @typedef {import('../types/models').Track} Track */
/** @typedef {{ ok?: boolean, name?: string, total?: number, list?: Track[], playlist?: unknown, scene?: unknown, cached?: boolean }} DiscoverFeed */

/** @param {DiscoverFeed | null | undefined} feed */
function slimFeed(feed) {
  if (!feed || typeof feed !== 'object') return null
  if (feed.ok !== true || !Array.isArray(feed.list) || !feed.list.length) return null
  return {
    ok: true,
    name: feed.name,
    total: feed.total,
    list: feed.list.slice(0, MAX_TRACKS),
    ...(feed.playlist ? { playlist: feed.playlist } : {}),
    ...(feed.scene ? { scene: feed.scene } : {}),
  }
}

export function loadDiscoverCache() {
  try {
    const raw = localStorage.getItem(STORE_KEY)
    if (!raw) return null
    const data = JSON.parse(raw)
    if (!data || data.v !== VERSION || !data.feeds) return null
    /** @type {Record<string, DiscoverFeed>} */
    const out = {}
    for (const [key, feed] of Object.entries(data.feeds)) {
      if (PRIVATE_KEYS.has(key)) continue
      const slim = slimFeed(feed)
      if (slim) out[key] = { ...slim, cached: true }
    }
    return Object.keys(out).length ? out : null
  } catch {
    return null
  }
}

let saveTimer = /** @type {ReturnType<typeof setTimeout> | 0} */ (0)
/** @param {Record<string, DiscoverFeed | null | undefined>} discover */
export function saveDiscoverCache(discover) {
  if (!discover) return
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    try {
      /** @type {Record<string, DiscoverFeed>} */
      const feeds = {}
      for (const [key, feed] of Object.entries(discover)) {
        if (PRIVATE_KEYS.has(key)) continue
        const slim = slimFeed(feed)
        if (slim) feeds[key] = slim
      }
      if (!Object.keys(feeds).length) {
        localStorage.removeItem(STORE_KEY)
        return
      }
      localStorage.setItem(STORE_KEY, JSON.stringify({ v: VERSION, ts: Date.now(), feeds }))
    } catch {
      /* 配额满/被禁用时静默失败：缓存只是加速，不能影响主流程 */
    }
  }, 400)
}
