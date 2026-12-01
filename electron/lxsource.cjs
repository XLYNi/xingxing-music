/*
 * 落雪（LX Music）聚合音源接入（主进程）
 *
 * 这里只保留 IPC 编排与对外导出。请求、搜索、取流、歌词、榜单和引擎运行时
 * 分别放在 electron/lx/ 下，避免单文件继续膨胀，也方便单独测试纯逻辑。
 *
 * 音源来自网络社区，可能失效或变动；仅用于本地播放工具，请勿用于分发或商业用途。
 */
const { getEngineConfig } = require('./lx/engines.cjs')
const { requestAsync } = require('./lx/http-client.cjs')
const { configureSourceSettings, filterBoardsBySources, getSourcePrefs } = require('./lx/source-prefs.cjs')
const { getEngine, resetEngine, warmup } = require('./lx/engine-runtime.cjs')
const { cachedSearchAll, search, searchAll, sourceKeys } = require('./lx/search.cjs')
const { getPlayUrl } = require('./lx/playback.cjs')
const { getLyric } = require('./lx/lyrics.cjs')
const {
  KW_BOARDS_FILE,
  getAggregatedBoards,
  getOfficialBoards,
  getToplist,
  readBoardsSnapshot,
} = require('./lx/boards.cjs')
const { checkLxUpdates, applyUpdate } = require('./lx/updates.cjs')

function register(ipcMain, { getSourceSettings } = {}) {
  configureSourceSettings(getSourceSettings)
  ipcMain.handle('lx-search', async (_e, { keyword, platform, count, all } = {}) => {
    try {
      // all=true：聚合歌单用，分页拉全（有多少接多少，重叠词走缓存去重）；否则普通单页搜索。
      const keys = sourceKeys(platform)
      if (!keys.length) return { ok: true, list: [], platforms: [] }
      const list = all
        ? await cachedSearchAll(keyword, platform, count || 250)
        : await search(keyword, platform, count || 20)
      const engine = await getEngine('ccnet')
      return { ok: true, list, platforms: keys.filter((id) => engine.platforms.includes(id)) }
    } catch (err) {
      return { ok: false, msg: err.message || String(err) }
    }
  })
  ipcMain.handle('lx-playurl', async (_e, { track, quality } = {}) => {
    try {
      return await getPlayUrl(track, quality)
    } catch (err) {
      return { ok: false, msg: err.message || String(err) }
    }
  })
  ipcMain.handle('lx-lyric', async (_e, { track } = {}) => {
    try {
      return await getLyric(track)
    } catch (err) {
      return { ok: false, msg: err.message || String(err) }
    }
  })
  ipcMain.handle('lx-toplist', async (_e, { group } = {}) => {
    try {
      const prefs = getSourcePrefs()
      // group='kw-peek' 只读磁盘快照、不触发上游：有快照就让渲染层立刻补 28 张卡。
      if (group === 'kw-peek') {
        if (!prefs.enabled.kw) return { ok: false, boards: [], cached: false, filtered: true }
        const snap = await readBoardsSnapshot(KW_BOARDS_FILE)
        return snap
          ? { ok: true, boards: snap.boards, cached: true, t: snap.t }
          : { ok: false, boards: [], cached: false }
      }
      // group='kw' 是首屏第二段（酷我聚合榜）；默认只回官方榜单，先把卡片放出来。
      if (group === 'kw' && !prefs.enabled.kw) {
        return { ok: true, boards: [], cached: false, filtered: true }
      }
      const result = group === 'kw' ? await getAggregatedBoards() : await getOfficialBoards()
      return { ...result, boards: filterBoardsBySources(result.boards) }
    } catch (err) {
      return { ok: false, msg: err.message || String(err), boards: [] }
    }
  })
  ipcMain.handle('lx-check-updates', async () => {
    try {
      return await checkLxUpdates({ requestAsync })
    } catch (err) {
      return { ok: false, msg: err.message || String(err), engines: [] }
    }
  })
  ipcMain.handle('lx-apply-update', async (_e, { engineId } = {}) => {
    try {
      return await applyUpdate({
        engineId,
        requestAsync,
        resetEngine,
        validate: async (id) => {
          await resetEngine(id)
          const config = getEngineConfig(id)
          if (!config) throw new Error('未知音源引擎')
          await getEngine(config)
        },
      })
    } catch (err) {
      return { ok: false, msg: err.message || String(err) }
    }
  })
}

module.exports = {
  register,
  search,
  searchAll,
  getPlayUrl,
  getLyric,
  getEngine,
  getToplist,
  warmup,
  resetEngine,
}
