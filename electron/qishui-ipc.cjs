/* 汽水音源 · IPC 注册。句柄只做参数解包与异常兜底，业务在 media/account/feed 模块。 */
const { withSearchRequest } = require('./lib/search-session.cjs')

/**
 * @typedef {{
 *   keyword?: string,
 *   count?: number,
 *   offset?: number,
 *   sessionId?: string,
 *   track?: { mid?: string | number, id?: string | number },
 *   quality?: string,
 *   limit?: number,
 *   playedMids?: unknown[],
 *   isFirst?: boolean,
 *   sceneModeId?: string | number,
 *   id?: string,
 * }} QishuiIpcPayload
 * @typedef {(event: import('electron').IpcMainInvokeEvent, payload: QishuiIpcPayload) => Promise<unknown>} QishuiIpcHandler
 * @typedef {{
 *   qishuiErrorText: (err: unknown) => string,
 *   search: (keyword: string, count?: number, offset?: number, signal?: AbortSignal | null) => Promise<unknown>,
 *   suggest: (keyword: string) => Promise<unknown>,
 *   getPlayUrl: (track: object, quality?: string) => Promise<unknown>,
 *   getLyric: (track: object) => Promise<unknown>,
 *   getLikedCached: () => Promise<unknown>,
 *   getRecentCached: (limit?: number) => Promise<unknown>,
 *   getFeed: (playedMids?: unknown[], isFirst?: boolean) => Promise<unknown>,
 *   getSceneFeed: (playedMids?: unknown[], isFirst?: boolean, sceneModeId?: string | number) => Promise<unknown>,
 *   setDislike: (id: string) => Promise<unknown>,
 *   warmFirstScreen: () => void,
 * }} QishuiIpcHandlers
 */

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {QishuiIpcHandlers} handlers
 */
function registerQishuiIpc(ipcMain, handlers) {
  const {
    qishuiErrorText,
    search,
    suggest,
    getPlayUrl,
    getLyric,
    getLikedCached,
    getRecentCached,
    getFeed,
    getSceneFeed,
    setDislike,
    warmFirstScreen,
  } = handlers

  ipcMain.handle(
    'qishui-search',
    /** @type {QishuiIpcHandler} */ (
      async (_e, { keyword, count, offset, sessionId } = {}) => {
        try {
          return await withSearchRequest(String(sessionId || ''), 'qishui', (signal) =>
            search(String(keyword || ''), count || 20, offset || 0, signal),
          )
        } catch (err) {
          return {
            ok: false,
            aborted: err instanceof Error && err.name === 'AbortError',
            msg: qishuiErrorText(err),
            list: [],
          }
        }
      }
    ),
  )
  ipcMain.handle(
    'qishui-suggest',
    /** @type {QishuiIpcHandler} */ (
      async (_e, { keyword } = {}) => {
        try {
          // null = 被更新的词顶掉，下拉已经换内容了，无需再回填。
          return { ok: true, list: (await suggest(String(keyword || ''))) || [] }
        } catch (err) {
          return { ok: false, msg: qishuiErrorText(err), list: [] }
        }
      }
    ),
  )
  ipcMain.handle(
    'qishui-playurl',
    /** @type {QishuiIpcHandler} */ (
      async (_e, { track, quality } = {}) => {
        try {
          return await getPlayUrl(track || {}, quality)
        } catch (err) {
          return { ok: false, msg: qishuiErrorText(err) }
        }
      }
    ),
  )
  ipcMain.handle(
    'qishui-lyric',
    /** @type {QishuiIpcHandler} */ (
      async (_e, { track } = {}) => {
        try {
          return await getLyric(track || {})
        } catch (err) {
          return { ok: false, msg: qishuiErrorText(err) }
        }
      }
    ),
  )
  ipcMain.handle('qishui-liked', async () => {
    try {
      return await getLikedCached()
    } catch (err) {
      return { ok: false, msg: qishuiErrorText(err), list: [] }
    }
  })
  ipcMain.handle(
    'qishui-recent',
    /** @type {QishuiIpcHandler} */ (
      async (_e, { limit } = {}) => {
        try {
          return await getRecentCached(limit || 100)
        } catch (err) {
          return { ok: false, msg: qishuiErrorText(err), list: [] }
        }
      }
    ),
  )
  ipcMain.handle(
    'qishui-feed',
    /** @type {QishuiIpcHandler} */ (
      async (_e, { playedMids, isFirst } = {}) => {
        try {
          if (process.env.XINGXING_FIXTURE === '1') {
            const { visualQishuiFixture } = require('./lib/visual-source-fixture.cjs')
            return visualQishuiFixture('feed')
          }
          return await getFeed(playedMids || [], isFirst !== false)
        } catch (err) {
          return { ok: false, msg: qishuiErrorText(err), list: [] }
        }
      }
    ),
  )
  ipcMain.handle(
    'qishui-scene-feed',
    /** @type {QishuiIpcHandler} */ (
      async (_e, { playedMids, isFirst, sceneModeId } = {}) => {
        try {
          if (process.env.XINGXING_FIXTURE === '1') {
            const { visualQishuiFixture } = require('./lib/visual-source-fixture.cjs')
            return visualQishuiFixture('scene')
          }
          return await getSceneFeed(playedMids || [], isFirst !== false, sceneModeId || 1)
        } catch (err) {
          return { ok: false, msg: qishuiErrorText(err), list: [] }
        }
      }
    ),
  )
  ipcMain.handle(
    'qishui-dislike',
    /** @type {QishuiIpcHandler} */ (
      async (_e, { id } = {}) => {
        try {
          return await setDislike(String(id || ''))
        } catch (err) {
          return { ok: false, msg: qishuiErrorText(err) }
        }
      }
    ),
  )
  setTimeout(warmFirstScreen, 300)
}

module.exports = { registerQishuiIpc }
