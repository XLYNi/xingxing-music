/*
 * 落雪（LX Music）聚合音源接入（主进程）
 *
 * 这里只保留 IPC 编排与对外导出。请求、搜索、取流、歌词、榜单和引擎运行时
 * 分别放在 electron/lx/ 下，避免单文件继续膨胀，也方便单独测试纯逻辑。
 *
 * 音源来自网络社区，可能失效或变动；仅用于本地播放工具，请勿用于分发或商业用途。
 */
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
const { checkLxUpdates } = require('./lx/updates.cjs')
const customEngines = require('./lx/custom-engines.cjs')
const { withSearchRequest } = require('./lib/search-session.cjs')

/**
 * @param {any} ipcMain
 * @param {any} p1
 */
function register(ipcMain, { getSourceSettings, getMainWindow } = {}) {
  configureSourceSettings(getSourceSettings)
  ipcMain.handle(
    'lx-search',
    /** @type {(_e: any, p1: any) => any} */ (
      async (_e, { keyword, platform, count, all, page, sessionId } = {}) => {
        // 视觉巡检用固定 fixture：不走线上搜索，保证多来源、封面和分页的像素基线可复现。
        if (process.env.XINGXING_FIXTURE === '1') {
          const { visualLxSearchFixture } = require('./lib/visual-search-fixture.cjs')
          return { ...visualLxSearchFixture(platform), platforms: ['tx', 'kw'] }
        }
        try {
          return await withSearchRequest(sessionId, `lx:${platform || 'all'}`, async (signal) => {
            // all=true：聚合歌单用，分页拉全（有多少接多少，重叠词走缓存去重）；否则普通单页搜索。
            const keys = sourceKeys(platform)
            if (!keys.length) return { ok: true, list: [], platforms: [] }
            const list = all
              ? await cachedSearchAll(keyword, platform, count || 250)
              : await search(keyword, platform, count || 20, page || 1, signal)
            // 搜索走的是各平台公开接口，和取流引擎解耦；CCNET 初始化失败不应把已经
            // 搜到的结果一起丢掉，平台筛选先按启用的搜索源返回。
            let platforms = keys
            try {
              const engine = await getEngine('ccnet')
              platforms = keys.filter((id) => engine.platforms.includes(id))
            } catch {
              /* 自定义音源启用时仍可用搜索结果，具体取流由 playback 逐级回落 */
            }
            return { ok: true, list, platforms }
          })
        } catch (/** @type {any} */ err) {
          return { ok: false, aborted: err.name === 'AbortError', msg: err.message || String(err) }
        }
      }
    ),
  )
  ipcMain.handle(
    'lx-playurl',
    /** @type {(_e: any, p1: any) => any} */ (
      async (_e, { track, quality } = {}) => {
        try {
          return await getPlayUrl(track, quality)
        } catch (/** @type {any} */ err) {
          return { ok: false, msg: err.message || String(err) }
        }
      }
    ),
  )
  ipcMain.handle(
    'lx-lyric',
    /** @type {(_e: any, p1: any) => any} */ (
      async (_e, { track } = {}) => {
        try {
          return await getLyric(track)
        } catch (/** @type {any} */ err) {
          return { ok: false, msg: err.message || String(err) }
        }
      }
    ),
  )
  ipcMain.handle(
    'lx-toplist',
    /** @type {(_e: any, p1: any) => any} */ (
      async (_e, { group } = {}) => {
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
        } catch (/** @type {any} */ err) {
          return { ok: false, msg: err.message || String(err), boards: [] }
        }
      }
    ),
  )
  ipcMain.handle('lx-check-updates', async () => {
    try {
      return await checkLxUpdates({ requestAsync })
    } catch (/** @type {any} */ err) {
      return { ok: false, msg: err.message || String(err), engines: [] }
    }
  })
  ipcMain.handle('lx-custom-engines-list', async () => {
    try {
      return { ok: true, engines: customEngines.listCustomEngines() }
    } catch (/** @type {any} */ err) {
      return { ok: false, msg: err.message || String(err), engines: [] }
    }
  })
  ipcMain.handle('lx-custom-engine-import', async () => {
    try {
      // 文件路径必须由主进程的文件选择器产生，渲染层不能直接传任意路径。
      const { dialog } = require('electron')
      /** @type {import('electron').OpenDialogOptions} */
      const options = {
        title: '导入 LX 音源脚本',
        buttonLabel: '导入',
        filters: [{ name: 'LX 音源脚本', extensions: ['js'] }],
        properties: ['openFile'],
      }
      const parent = getMainWindow?.()
      const result = parent
        ? await dialog.showOpenDialog(parent, options)
        : await dialog.showOpenDialog(options)
      if (result.canceled || !result.filePaths?.[0]) return { ok: false, canceled: true }
      const imported = await customEngines.importScriptFile(result.filePaths[0])
      return { ok: true, ...imported }
    } catch (/** @type {any} */ err) {
      return { ok: false, msg: err.message || String(err) }
    }
  })
  ipcMain.handle(
    'lx-custom-engine-set-enabled',
    /** @type {(_e: any, p1: any) => any} */ (
      async (_e, { id, enabled } = {}) => {
        try {
          const next = customEngines.setCustomEngineEnabled(id, enabled === true)
          if (!next) return { ok: false, msg: '自定义音源不存在' }
          if (!next.enabled) {
            // 停用后立即丢掉旧子进程；再次启用时重新初始化，避免继续使用旧脚本状态。
            await resetEngine(next.id)
            return { ok: true, engine: next }
          }
          try {
            const engine = await getEngine(customEngines.getCustomEngine(next.id))
            const saved = customEngines.setCustomEnginePlatforms(next.id, engine.platforms)
            return { ok: true, engine: saved || next, platforms: engine.platforms || [] }
          } catch (/** @type {any} */ err) {
            // 加载失败不能留下一个“已启用但永远报错”的条目；回滚到停用并清掉崩溃计数。
            customEngines.setCustomEngineEnabled(next.id, false)
            await resetEngine(next.id)
            return { ok: false, msg: '自定义音源加载失败：' + (err?.message || String(err)) }
          }
        } catch (/** @type {any} */ err) {
          return { ok: false, msg: err.message || String(err) }
        }
      }
    ),
  )
  ipcMain.handle(
    'lx-custom-engine-remove',
    /** @type {(_e: any, p1: any) => any} */ (
      async (_e, { id } = {}) => {
        try {
          const removed = customEngines.removeCustomEngine(id)
          if (!removed) return { ok: false, msg: '自定义音源不存在' }
          await resetEngine(removed.id)
          return { ok: true, engine: removed }
        } catch (/** @type {any} */ err) {
          return { ok: false, msg: err.message || String(err) }
        }
      }
    ),
  )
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
  customEngines,
}
