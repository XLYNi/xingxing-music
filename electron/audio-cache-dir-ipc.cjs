/* 音乐缓存目录选择与重置：只接受目录选择器返回的路径。 */
const path = require('path')
const { dialog } = require('electron')

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {{
 *   mainWindowApi: { get: () => import('electron').BrowserWindow | null, isMainContentSender: (event: import('electron').IpcMainInvokeEvent) => boolean },
 *   audioCache: { dir: string },
 *   settings: {
 *     get: () => import('./store/settings-sanitize.cjs').AppSettings,
 *     setCacheDir: (dir: string) => { ok: boolean, cache?: { dir: string } },
 *     resetCacheDir: () => { ok: boolean },
 *   },
 * }} ctx
 */
function registerAudioCacheDirIpc(ipcMain, { mainWindowApi, audioCache, settings }) {
  ipcMain.handle('audio-cache-choose-dir', async (event) => {
    if (!mainWindowApi.isMainContentSender(event)) return { ok: false }
    const win = mainWindowApi.get()
    const current = audioCache.dir
    const options = {
      title: '选择音乐缓存目录',
      defaultPath: current,
      properties: /** @type {Array<'openDirectory'|'createDirectory'>} */ ([
        'openDirectory',
        'createDirectory',
      ]),
    }
    const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (picked.canceled || !picked.filePaths?.[0]) return { ok: false, canceled: true }
    const nextDir = path.resolve(picked.filePaths[0])
    const saved = settings.setCacheDir(nextDir)
    if (!saved.ok) return saved
    const savedCache = /** @type {{cache: {dir: string}}} */ (saved).cache
    return {
      ok: true,
      dir: savedCache.dir,
      restartRequired: path.resolve(current) !== nextDir,
    }
  })
  ipcMain.handle('audio-cache-reset-dir', async (event) => {
    if (!mainWindowApi.isMainContentSender(event)) return { ok: false }
    const before = settings.get().cache?.dir || ''
    const saved = settings.resetCacheDir()
    if (!saved.ok) return saved
    return { ok: true, dir: '', restartRequired: !!before }
  })
}

module.exports = { registerAudioCacheDirIpc }
