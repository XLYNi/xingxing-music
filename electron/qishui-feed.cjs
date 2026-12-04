/* 汽水音源 · 推荐流与场景电台。首屏缓存按账号分桶，一次消费即作废。 */
const { call, isAuthError, currentUser } = require('./qishui-client.cjs')
const { authFail, mapList, qishuiErrorText } = require('./qishui-media.cjs')

/**
 * @typedef {{
 *   id?: string | number,
 *   base_info?: { name?: string, duration_ms?: number | string },
 *   related_info?: { artist_links?: Array<{ name?: string, simple_display_name?: string }>, album_link?: { name?: string } },
 *   display_info?: { cover_url?: { urls?: unknown[], uri?: string, template_prefix?: string } },
 * }} QishuiRawTrack
 * @typedef {{ mid: string, title: string, artist: string, image: string, duration: number, album: string }} QishuiTrack
 * @typedef {{
 *   ok: boolean,
 *   list?: QishuiTrack[],
 *   total?: number,
 *   hasMore?: boolean,
 *   source?: string,
 *   scene?: string,
 *   sceneId?: string,
 *   msg?: string,
 *   needLogin?: boolean,
 * }} QishuiResult
 * @typedef {{ id?: string | number, name?: string }} QishuiMode
 * @typedef {{ at: number, value: QishuiResult }} QishuiFirstCell
 */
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

function currentUid() {
  const user = /** @type {{ id?: string, userId?: string } | null} */ (currentUser())
  return String(user?.id || user?.userId || '')
}
module.exports = {
  freshFirst,
  currentUid,
  loadModes,
  getFeed,
  getSceneFeed,
}
