/*
 * 网易云音乐官方音源（主进程）
 *
 * 复用 netease-login.cjs 的 weapi 加密与扫码登录态，直连官方接口：
 * - 搜索：/weapi/search/get
 * - 播放地址：/weapi/song/enhance/player/url/v1
 * - 歌词：/weapi/song/lyric
 * - 收藏：/weapi/user/playlist、/weapi/v3/playlist/detail
 * - 心动模式：/eapi/api/playmode/intelligence/list（eapi 加密）
 * - 私人漫游：/weapi/v1/radio/get（每次 1 首，反复拉取去重成池）
 * - 私人雷达：/weapi/v3/discovery/recommend/songs
 */
const { errorMessage } = require('./lib/errors.cjs')
const { withSearchRequest } = require('./lib/search-session.cjs')
const { createSuggestCache } = require('./lib/suggest-cache.cjs')
const {
  search,
  suggest: fetchSuggest,
  getPlayUrl,
  getLyric,
  normalizePlayUrl,
} = require('./netease-play.cjs')
const { getUserId, getFavorite } = require('./netease-account.cjs')
const { getHeartbeat, getRoaming, getRadar } = require('./netease-recommend.cjs')

/*
 * 联想的节流与取消都在 suggest-cache 里：它没有 sessionId，不能被「取消搜索」
 * 牵连，但同样需要同一个词复用、换词时掐掉上一次请求。
 */
const cachedSuggest = createSuggestCache(fetchSuggest)

/**
 * @typedef {{
 *   keyword?: string,
 *   count?: number,
 *   offset?: number,
 *   sessionId?: string,
 *   id?: string,
 *   quality?: string,
 *   limit?: number,
 *   seedId?: string,
 *   pulls?: number,
 *   excludeIds?: unknown[],
 * }} NeteaseIpcPayload
 * @typedef {(event: import('electron').IpcMainInvokeEvent, payload: NeteaseIpcPayload) => Promise<unknown>} NeteaseIpcHandler
 */

/**
 * @param {import('electron').IpcMain} ipcMain
 */
function register(ipcMain) {
  ipcMain.handle(
    'netease-search',
    /** @type {NeteaseIpcHandler} */ (
      async (_e, { keyword, count, offset, sessionId } = {}) => {
        try {
          return await withSearchRequest(String(sessionId || ''), 'netease', (signal) =>
            search(String(keyword || ''), count || 30, offset || 0, signal),
          )
        } catch (err) {
          return {
            ok: false,
            aborted: err instanceof Error && err.name === 'AbortError',
            msg: errorMessage(err),
            list: [],
          }
        }
      }
    ),
  )
  ipcMain.handle(
    'netease-suggest',
    /** @type {NeteaseIpcHandler} */ (
      async (_e, { keyword } = {}) => {
        try {
          // null 表示这次请求已被更新的一个词顶掉，上层下拉早就换了内容，静默返回空表。
          return { ok: true, list: (await cachedSuggest(String(keyword || ''))) || [] }
        } catch (err) {
          return { ok: false, msg: errorMessage(err), list: [] }
        }
      }
    ),
  )
  ipcMain.handle(
    'netease-playurl',
    /** @type {NeteaseIpcHandler} */ (
      async (_e, { id, quality } = {}) => {
        try {
          return await getPlayUrl(String(id || ''), quality || 'exhigh')
        } catch (err) {
          return { ok: false, msg: errorMessage(err) }
        }
      }
    ),
  )
  ipcMain.handle(
    'netease-lyric',
    /** @type {NeteaseIpcHandler} */ (
      async (_e, { id } = {}) => {
        try {
          return await getLyric(String(id || ''))
        } catch (err) {
          return { ok: false, msg: errorMessage(err) }
        }
      }
    ),
  )
  ipcMain.handle(
    'netease-favorite',
    /** @type {NeteaseIpcHandler} */ (
      async (_e, { limit } = {}) => {
        try {
          return await getFavorite(limit || 0)
        } catch (err) {
          return { ok: false, msg: errorMessage(err) }
        }
      }
    ),
  )
  ipcMain.handle(
    'netease-heartbeat',
    /** @type {NeteaseIpcHandler} */ (
      async (_e, { count, seedId } = {}) => {
        try {
          return await getHeartbeat(count || 100, seedId || '')
        } catch (err) {
          return { ok: false, msg: errorMessage(err) }
        }
      }
    ),
  )
  ipcMain.handle(
    'netease-roaming',
    /** @type {NeteaseIpcHandler} */ (
      async (_e, { pulls, excludeIds } = {}) => {
        try {
          return await getRoaming(pulls || 20, excludeIds || [])
        } catch (err) {
          return { ok: false, msg: errorMessage(err) }
        }
      }
    ),
  )
  ipcMain.handle('netease-radar', async () => {
    try {
      return await getRadar()
    } catch (err) {
      return { ok: false, msg: errorMessage(err) }
    }
  })
}

module.exports = {
  normalizePlayUrl,
  register,
  search,
  getPlayUrl,
  getLyric,
  getFavorite,
  getHeartbeat,
  getRoaming,
  getRadar,
  getUserId,
}
