/* QQ 音乐 IPC：搜索、播放、歌词、QRC、收藏、雷达/电台/榜单，含视觉 fixture 分支。 */
const { errorMessage } = require('./lib/errors.cjs')
const { withSearchRequest } = require('./lib/search-session.cjs')
const { createSuggestCache } = require('./lib/suggest-cache.cjs')
const { search, suggest } = require('./qqmusic-search.cjs')
const { getPlayUrl } = require('./qqmusic-play.cjs')
const { getLyric, getQrcForTrack } = require('./qqmusic-lyric.cjs')
const { getFavorite } = require('./qqmusic-account.cjs')
const { getGuess, getRadioTrack, getHot } = require('./qqmusic-recommend.cjs')

/** @typedef {import('./qqmusic-types.cjs').QqIpcHandler} QqIpcHandler */
/**
 * @param {import('electron').IpcMain} ipcMain
 */
function register(ipcMain) {
  ipcMain.handle(
    'qq-search',
    /** @type {QqIpcHandler} */ (
      async (_e, { keyword, page, count, sessionId } = {}) => {
        try {
          return {
            ok: true,
            list: await withSearchRequest(String(sessionId || ''), 'qq', (signal) =>
              search(String(keyword || ''), page || 1, count || 20, signal),
            ),
          }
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
  // 输入联想：不带 sessionId、不参与搜索会话取消；高频短请求失败就让下拉空着。
  // 同词复用、换词即取消交给 suggest-cache：smartbox 对连续请求很敏感，边打边发容易整段空回。
  const cachedSuggest = createSuggestCache(suggest)
  ipcMain.handle(
    'qq-suggest',
    /** @type {QqIpcHandler} */ (
      async (_e, { keyword } = {}) => {
        try {
          // null = 被更新的词顶掉，下拉已换内容，静默回空表。
          return { ok: true, list: (await cachedSuggest(String(keyword || ''))) || [] }
        } catch (err) {
          return { ok: false, msg: errorMessage(err), list: [] }
        }
      }
    ),
  )
  ipcMain.handle(
    'qq-playurl',
    /** @type {QqIpcHandler} */ (
      async (_e, { mid, quality } = {}) => {
        try {
          return await getPlayUrl(String(mid || ''), quality || 'standard')
        } catch (err) {
          return { ok: false, msg: errorMessage(err) }
        }
      }
    ),
  )
  ipcMain.handle(
    'qq-lyric',
    /** @type {QqIpcHandler} */ (
      async (_e, { mid } = {}) => {
        try {
          return { ok: true, ...(await getLyric(String(mid || ''))) }
        } catch (err) {
          return { ok: false, msg: errorMessage(err) }
        }
      }
    ),
  )
  ipcMain.handle(
    'qq-qrc',
    /** @type {QqIpcHandler} */ (
      async (_e, { opts } = {}) => {
        try {
          return await getQrcForTrack(opts || {})
        } catch (err) {
          return { ok: false, msg: errorMessage(err) }
        }
      }
    ),
  )
  ipcMain.handle(
    'qq-favorite',
    /** @type {QqIpcHandler} */ (
      async (_e, { limit, start } = {}) => {
        try {
          return await getFavorite(limit || 0, start || 0)
        } catch (err) {
          return { ok: false, msg: errorMessage(err) }
        }
      }
    ),
  )
  ipcMain.handle(
    'qq-guess',
    /** @type {QqIpcHandler} */ (
      async (_e, { pages, limit, startPage, excludeMids } = {}) => {
        try {
          if (process.env.XINGXING_FIXTURE === '1') {
            const { visualQqFixture } = require('./lib/visual-source-fixture.cjs')
            return visualQqFixture('guess')
          }
          return await getGuess(pages || 0, limit || 0, startPage || 0, excludeMids || [])
        } catch (err) {
          return { ok: false, msg: errorMessage(err) }
        }
      }
    ),
  )
  ipcMain.handle(
    'qq-radio-track',
    /** @type {QqIpcHandler} */ (
      async (_e, { pages, limit, startPage, excludeMids } = {}) => {
        try {
          if (process.env.XINGXING_FIXTURE === '1') {
            const { visualQqFixture } = require('./lib/visual-source-fixture.cjs')
            return visualQqFixture('radio')
          }
          return await getRadioTrack(pages || 0, limit || 0, startPage || 0, excludeMids || [])
        } catch (err) {
          return { ok: false, msg: errorMessage(err) }
        }
      }
    ),
  )
  ipcMain.handle(
    'qq-hot',
    /** @type {QqIpcHandler} */ (
      async (_e, { limit } = {}) => {
        try {
          if (process.env.XINGXING_FIXTURE === '1') {
            const { visualQqFixture } = require('./lib/visual-source-fixture.cjs')
            return visualQqFixture('hot')
          }
          return await getHot(limit || 0)
        } catch (err) {
          return { ok: false, msg: errorMessage(err) }
        }
      }
    ),
  )
}

module.exports = { register }
