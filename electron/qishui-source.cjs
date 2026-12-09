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
const { call, isLoggedIn, isAuthError } = require('./qishui-client.cjs')
const { createSuggestCache } = require('./lib/suggest-cache.cjs')
const {
  authFail,
  coverFromUrlCover,
  getLyric,
  getPlayUrl,
  mapTrack,
  qishuiErrorText,
  search,
} = require('./qishui-media.cjs')
const { getLiked, getRecent } = require('./qishui-account.cjs')
const { freshFirst, currentUid, loadModes, getFeed, getSceneFeed } = require('./qishui-feed.cjs')
const { registerQishuiIpc } = require('./qishui-ipc.cjs')

/**
 * @typedef {{ mid: string, title: string, artist: string, image: string, duration: number, album: string }} QishuiTrack
 * @typedef {{
 *   ok: boolean,
 *   list?: QishuiTrack[],
 *   total?: number,
 *   msg?: string,
 *   needLogin?: boolean,
 * }} QishuiResult
 */

// 红心卡的首屏缓存：liked 本身只缓存 10s（手机端新增红心要尽快出现），撑不到用户点进汽水页；这里改成"预取一次、进页用一次"，第二次进页照旧重新拉。
/** @type {{ at: number, uid: string, value: QishuiResult } | null} */
let firstLiked = null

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

/** @type {{ at: number, limit: number, uid: string, value: QishuiResult } | null} */
let firstRecent = null
/** @type {Promise<QishuiResult> | null} */
let firstRecentInflight = null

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

/*
 * 输入联想：车机开放协议里没有 suggest 接口，只能用一次小限额搜索顶替。
 * 未登录时不发——匿名态这趟请求大概率直接回鉴权错误，白绕一圈还会把空结果写进缓存。
 * 只取前 5 条：汽水的搜索是整包返回，联想要的是"提示"，不是又一份结果页。
 */
/**
 * @param {string} keyword
 * @param {AbortSignal} signal
 * @returns {Promise<Array<{ word: string, type: 'song', sub: string }>>}
 */
async function suggest(keyword, signal) {
  const q = String(keyword || '').trim()
  if (!q || !isLoggedIn()) return []
  const res = await search(q, 6, 0, signal)
  const list = Array.isArray(res?.list) ? res.list : []
  return list
    .slice(0, 5)
    .filter((t) => t && t.title)
    .map((t) => ({ word: String(t.title), type: /** @type {const} */ ('song'), sub: String(t.artist || '') }))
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
  registerQishuiIpc(ipcMain, {
    qishuiErrorText,
    search,
    suggest: createSuggestCache(suggest),
    getPlayUrl,
    getLyric,
    getLikedCached,
    getRecentCached,
    getFeed,
    getSceneFeed,
    setDislike,
    warmFirstScreen,
  })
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
