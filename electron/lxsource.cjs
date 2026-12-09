/*
 * 落雪（LX Music）聚合音源接入（主进程）
 *
 * 这里只保留 IPC 编排与对外导出。请求、搜索、取流、歌词、榜单和引擎运行时
 * 分别放在 electron/lx/ 下，避免单文件继续膨胀，也方便单独测试纯逻辑。
 *
 * 音源来自网络社区，可能失效或变动；仅用于本地播放工具，请勿用于分发或商业用途。
 */
const { errorMessage } = require('./lib/errors.cjs')
const { requestAsync } = require('./lx/http-client.cjs')
const { configureSourceSettings, filterBoardsBySources, getSourcePrefs } = require('./lx/source-prefs.cjs')
const { getEngine, resetEngine, warmup } = require('./lx/engine-runtime.cjs')
const { cachedSearchAll, search, searchAll, searchPlatform, sourceKeys } = require('./lx/search.cjs')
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
const { createSuggestCache } = require('./lib/suggest-cache.cjs')

/** @typedef {{ getSourceSettings?: () => unknown, getMainWindow?: () => import('electron').BrowserWindow|null }} LxSourceDeps */
/** @typedef {{ keyword?: string, platform?: string, count?: number, all?: boolean, page?: number, sessionId?: string }} LxSearchPayload */
/** @typedef {{ track?: Parameters<typeof getPlayUrl>[0], quality?: string }} LxPlayUrlPayload */
/** @typedef {{ track?: Parameters<typeof getLyric>[0] }} LxLyricPayload */
/** @typedef {{ group?: string }} LxToplistPayload */
/** @typedef {{ id?: string, enabled?: boolean }} LxEngineTogglePayload */
/** @typedef {{ id?: string }} LxEngineRemovePayload */

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {LxSourceDeps} [deps]
 */
function register(ipcMain, { getSourceSettings, getMainWindow } = {}) {
  configureSourceSettings(getSourceSettings)
  ipcMain.handle(
    'lx-search',
    /** @type {(event: import('electron').IpcMainInvokeEvent, payload?: LxSearchPayload) => Promise<unknown>} */
    async (_e, { keyword, platform, count, all, page, sessionId } = {}) => {
      // 视觉巡检用固定 fixture：不走线上搜索，保证多来源、封面和分页的像素基线可复现。
      if (process.env.XINGXING_FIXTURE === '1') {
        const { visualLxSearchFixture } = require('./lib/visual-search-fixture.cjs')
        return { ...visualLxSearchFixture(platform), platforms: ['tx', 'kw'] }
      }
      try {
        return await withSearchRequest(sessionId || '', `lx:${platform || 'all'}`, async (signal) => {
          // all=true：聚合歌单用，分页拉全（有多少接多少，重叠词走缓存去重）；否则普通单页搜索。
          const keys = sourceKeys(platform || 'all')
          if (!keys.length) return { ok: true, list: [], platforms: [] }
          // 单平台走严格模式：该平台的失败要原样报给渲染层，否则和「这首歌这个平台确实没有」
          // 都会变成空列表，界面只能笼统提示「暂无结果」。
          const only = keys.length === 1 ? keys[0] : ''
          const list = all
            ? await cachedSearchAll(keyword || '', platform || 'all', count || 250)
            : only
              ? await searchPlatform(keyword || '', only, count || 20, page || 1, signal)
              : await search(keyword || '', platform || 'all', count || 20, page || 1, signal)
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
      } catch (err) {
        return {
          ok: false,
          aborted: err instanceof Error && err.name === 'AbortError',
          msg: errorMessage(err),
        }
      }
    },
  )
  /*
   * 输入联想：落雪没有独立 suggest，只能用单平台小限额搜索顶替。
   * 只查酷我/酷狗——tx 与 wy 已经有直连通道，再问一遍会让同一首歌在下拉里出现两次。
   * 两个平台都没启用时直接返回空，不做无意义的上游请求。
   */
  const cachedSuggest = createSuggestCache(async (keyword, signal) => {
    const platform = ['kw', 'kg'].find((id) => sourceKeys(id).length > 0)
    if (!platform) return []
    const list = await searchPlatform(keyword, platform, 4, 1, signal)
    return list.slice(0, 4).map((t) => ({
      word: t.title,
      type: /** @type {const} */ ('song'),
      sub: t.artist || '',
    }))
  })
  ipcMain.handle(
    'lx-suggest',
    /** @type {(event: import('electron').IpcMainInvokeEvent, payload?: { keyword?: string }) => Promise<unknown>} */
    async (_e, { keyword } = {}) => {
      try {
        // null = 被更新的词顶掉，下拉已换内容，静默回空表。
        return { ok: true, list: (await cachedSuggest(String(keyword || ''))) || [] }
      } catch (err) {
        return { ok: false, msg: errorMessage(err), list: [] }
      }
    },
  )
  ipcMain.handle(
    'lx-playurl',
    /** @type {(event: import('electron').IpcMainInvokeEvent, payload?: LxPlayUrlPayload) => Promise<unknown>} */
    async (_e, { track, quality } = {}) => {
      try {
        if (!track) return { ok: false, msg: '缺少歌曲信息' }
        return await getPlayUrl(track, quality)
      } catch (err) {
        return { ok: false, msg: errorMessage(err) }
      }
    },
  )
  ipcMain.handle(
    'lx-lyric',
    /** @type {(event: import('electron').IpcMainInvokeEvent, payload?: LxLyricPayload) => Promise<unknown>} */
    async (_e, { track } = {}) => {
      try {
        if (!track) return { ok: false, msg: '缺少歌曲信息' }
        return await getLyric(track)
      } catch (err) {
        return { ok: false, msg: errorMessage(err) }
      }
    },
  )
  ipcMain.handle(
    'lx-toplist',
    /** @type {(event: import('electron').IpcMainInvokeEvent, payload?: LxToplistPayload) => Promise<unknown>} */
    async (_e, { group } = {}) => {
      try {
        // 视觉巡检用固定榜单卡，避免线上更新频率/曲目数写进像素基线。
        if (process.env.XINGXING_FIXTURE === '1') {
          const { visualBoardsFixture } = require('./lib/visual-source-fixture.cjs')
          return visualBoardsFixture()
        }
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
        return { ok: false, msg: errorMessage(err), boards: [] }
      }
    },
  )
  ipcMain.handle('lx-check-updates', async () => {
    try {
      return await checkLxUpdates({ requestAsync })
    } catch (err) {
      return { ok: false, msg: errorMessage(err), engines: [] }
    }
  })
  ipcMain.handle('lx-custom-engines-list', async () => {
    try {
      return { ok: true, engines: customEngines.listCustomEngines() }
    } catch (err) {
      return { ok: false, msg: errorMessage(err), engines: [] }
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
    } catch (err) {
      return { ok: false, msg: errorMessage(err) }
    }
  })
  ipcMain.handle(
    'lx-custom-engine-set-enabled',
    /** @type {(event: import('electron').IpcMainInvokeEvent, payload?: LxEngineTogglePayload) => Promise<unknown>} */
    async (_e, { id, enabled } = {}) => {
      try {
        const next = customEngines.setCustomEngineEnabled(String(id || ''), enabled === true)
        if (!next) return { ok: false, msg: '自定义音源不存在' }
        if (!next.enabled) {
          // 停用后立即丢掉旧子进程；再次启用时重新初始化，避免继续使用旧脚本状态。
          await resetEngine(next.id)
          return { ok: true, engine: next }
        }
        try {
          const config = customEngines.getCustomEngine(next.id)
          if (!config) return { ok: false, msg: '自定义音源配置已失效' }
          const engine = await getEngine(config)
          const saved = customEngines.setCustomEnginePlatforms(next.id, engine.platforms)
          return { ok: true, engine: saved || next, platforms: engine.platforms || [] }
        } catch (err) {
          // 加载失败不能留下一个“已启用但永远报错”的条目；回滚到停用并清掉崩溃计数。
          customEngines.setCustomEngineEnabled(next.id, false)
          await resetEngine(next.id)
          return { ok: false, msg: '自定义音源加载失败：' + errorMessage(err) }
        }
      } catch (err) {
        return { ok: false, msg: errorMessage(err) }
      }
    },
  )
  ipcMain.handle(
    'lx-custom-engine-remove',
    /** @type {(event: import('electron').IpcMainInvokeEvent, payload?: LxEngineRemovePayload) => Promise<unknown>} */
    async (_e, { id } = {}) => {
      try {
        const removed = customEngines.removeCustomEngine(String(id || ''))
        if (!removed) return { ok: false, msg: '自定义音源不存在' }
        await resetEngine(removed.id)
        return { ok: true, engine: removed }
      } catch (err) {
        return { ok: false, msg: errorMessage(err) }
      }
    },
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
