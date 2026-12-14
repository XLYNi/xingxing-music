/* 设置页「数据与关于」：版本信息、更新检查、备份恢复、缓存清理与重启。 */
const { app, clipboard, dialog, session, shell } = require('electron')

/* 手动下载入口：国内直连 GitHub 更新源经常超时，这里固定指向夸克与蓝奏云分享页。
   渲染层只能“打开固定地址”，参数里不带 URL——避免这道门变成任意外链的开口。 */
const MANUAL_UPDATE_URL = 'https://pan.quark.cn/s/456b98415796'
const LANZOU_UPDATE_URL = 'https://wwbld.lanzouw.com/b01jtmqm6h'
/* 蓝奏云这个分享页没有 ?pwd= 之类的免密参数，页面脚本只认输入框。
   系统浏览器不允许应用注入脚本，打开前把密码写进剪贴板，粘贴即可。 */
const LANZOU_UPDATE_PASSWORD = '1234'
const { errorMessage } = require('./lib/errors.cjs')
const { writeFileAtomicAsync } = require('./lib/atomic-write.cjs')
const { dataFile, dataDir } = require('./data-path.cjs')
const { resolveDownloadsDir } = require('./store/downloads.cjs')
const {
  checkForUpdatesNow,
  downloadUpdateNow,
  installUpdateNow,
  getUpdateStatus,
} = require('./auto-update.cjs')
const { checkManifestUpdate } = require('./update-manifest.cjs')

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {{
 *   mainWindowApi: {
 *     get: () => import('electron').BrowserWindow | null,
 *     isMainContentSender: (event: import('electron').IpcMainInvokeEvent) => boolean,
 *   },
 *   settings: { get: () => import('./store/settings-sanitize.cjs').AppSettings },
 * }} ctx
 */
function registerAppIpc(ipcMain, { mainWindowApi, settings }) {
  // 设置页「数据与关于」：只读版本/路径，清理 Chromium 缓存，检查应用更新。
  ipcMain.handle('app-get-info', async (event) => {
    if (!mainWindowApi.isMainContentSender(event)) return { ok: false }
    return {
      ok: true,
      version: app.getVersion(),
      packaged: app.isPackaged,
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      platform: process.platform,
      dataDir: dataDir(),
      downloadsDir: resolveDownloadsDir(settings.get()),
      update: getUpdateStatus(),
    }
  })
  ipcMain.handle('app-get-update-status', async (event) => {
    if (!mainWindowApi.isMainContentSender(event)) return { ok: false }
    return getUpdateStatus()
  })
  ipcMain.handle('app-check-update', async (event) => {
    if (!mainWindowApi.isMainContentSender(event)) return { ok: false }
    return checkForUpdatesNow()
  })
  ipcMain.handle('app-download-update', async (event) => {
    if (!mainWindowApi.isMainContentSender(event)) return { ok: false }
    return downloadUpdateNow()
  })
  ipcMain.handle('app-install-update', async (event) => {
    if (!mainWindowApi.isMainContentSender(event)) return { ok: false }
    return installUpdateNow()
  })
  /* 启动提醒：读国内版本清单（Gitee），只回答“有没有新版”，不碰安装包。 */
  ipcMain.handle('app-check-manifest', async (event) => {
    if (!mainWindowApi.isMainContentSender(event)) return { ok: false }
    try {
      return await checkManifestUpdate(app.getVersion())
    } catch (err) {
      return { ok: false, msg: errorMessage(err) || '版本清单不可达' }
    }
  })
  ipcMain.handle('app-open-data-dir', async (event) => {
    if (!mainWindowApi.isMainContentSender(event)) return { ok: false }
    try {
      const dir = dataDir()
      const err = await shell.openPath(dir)
      return err ? { ok: false, msg: err } : { ok: true, dir }
    } catch (err) {
      return { ok: false, msg: errorMessage(err) || '打开数据目录失败' }
    }
  })

  /* 手动更新：交给系统浏览器打开夸克分享页，应用内不碰下载与登录态。 */
  ipcMain.handle('app-open-manual-update', async (event) => {
    if (!mainWindowApi.isMainContentSender(event)) return { ok: false }
    try {
      await shell.openExternal(MANUAL_UPDATE_URL)
      return { ok: true, url: MANUAL_UPDATE_URL }
    } catch (err) {
      return { ok: false, msg: errorMessage(err) || '打开夸克网盘失败' }
    }
  })

  /* 蓝奏云备用入口：先把提取密码放进剪贴板，再用系统浏览器打开分享页。 */
  ipcMain.handle('app-open-lanzou-update', async (event) => {
    if (!mainWindowApi.isMainContentSender(event)) return { ok: false }
    let passwordCopied = false
    try {
      void clipboard.writeText(LANZOU_UPDATE_PASSWORD)
      passwordCopied = true
    } catch {
      /* 剪贴板被别的程序占用时仍然打开页面，密码在设置页里也写着。 */
    }
    try {
      await shell.openExternal(LANZOU_UPDATE_URL)
      return { ok: true, url: LANZOU_UPDATE_URL, passwordCopied }
    } catch (err) {
      return { ok: false, msg: errorMessage(err) || '打开蓝奏云失败' }
    }
  })

  // 数据备份只包含可迁移的用户数据，不含 safeStorage 加密的登录凭据。
  const BACKUP_FILES = [
    ['settings', 'xx-app-settings.json'],
    ['playlists', 'xx-playlists.json'],
    ['localLibrary', 'xx-local-library.json'],
    ['playback', 'xx-playback-state.json'],
  ]

  // 路径类设置不随备份迁移：否则一个手改的备份文件就能把任意绝对路径写进
  // trustedPaths。恢复后目录回到默认，用户需要重新选择。
  /**
   * @param {string} content
   */
  function stripPathSettings(content) {
    try {
      const obj = JSON.parse(content)
      if (!obj || typeof obj !== 'object') return content
      const record = /** @type {Record<string, unknown>} */ (obj)
      const downloads = record.downloads
      if (downloads && typeof downloads === 'object') {
        ;/** @type {Record<string, unknown>} */ (downloads).dir = ''
      }
      const cache = record.cache
      if (cache && typeof cache === 'object') {
        ;/** @type {Record<string, unknown>} */ (cache).dir = ''
      }
      const libraryWatch = record.libraryWatch
      if (libraryWatch && typeof libraryWatch === 'object') {
        ;/** @type {Record<string, unknown>} */ (libraryWatch).folders = []
      }
      return JSON.stringify(record, null, 2)
    } catch {
      return content
    }
  }

  ipcMain.handle('app-export-backup', async (event) => {
    if (!mainWindowApi.isMainContentSender(event)) return { ok: false }
    const win = mainWindowApi.get()
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
    const options = {
      title: '备份星星Music数据',
      defaultPath: `星星Music-备份-${stamp}.json`,
      filters: [{ name: 'JSON 备份', extensions: ['json'] }],
    }
    const picked = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (picked.canceled || !picked.filePath) return { ok: false, canceled: true }
    try {
      const fsp = require('fs').promises
      const files = /** @type {Record<string, {name: string, content: string}>} */ ({})
      for (const [key, name] of BACKUP_FILES) {
        try {
          const content = await fsp.readFile(dataFile(name), 'utf8')
          files[key] = {
            name,
            content: key === 'settings' ? stripPathSettings(content) : content,
          }
        } catch {
          // 从未使用过的数据文件可以缺失，恢复时保留当前值。
        }
      }
      const bundle = {
        format: 'xingxing-music-backup',
        version: 1,
        exportedAt: new Date().toISOString(),
        files,
      }
      await fsp.writeFile(picked.filePath, JSON.stringify(bundle, null, 2), 'utf8')
      return { ok: true, filePath: picked.filePath, count: Object.keys(files).length }
    } catch (err) {
      return { ok: false, msg: errorMessage(err) || '备份失败' }
    }
  })

  ipcMain.handle('app-import-backup', async (event) => {
    if (!mainWindowApi.isMainContentSender(event)) return { ok: false }
    const win = mainWindowApi.get()
    const options = {
      title: '恢复星星Music数据',
      properties: /** @type {Array<'openFile'>} */ (['openFile']),
      filters: [{ name: 'JSON 备份', extensions: ['json'] }],
    }
    const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (picked.canceled || !picked.filePaths?.[0]) return { ok: false, canceled: true }
    /** @type {{format?: unknown, version?: unknown, files?: Record<string, unknown>}|null} */
    let bundle = null
    try {
      const st = await require('fs').promises.stat(picked.filePaths[0])
      if (!st.isFile() || st.size > 50 * 1024 * 1024) {
        return { ok: false, msg: '备份文件超过 50MB 上限或不是普通文件' }
      }
      bundle = JSON.parse(await require('fs').promises.readFile(picked.filePaths[0], 'utf8'))
    } catch (err) {
      return { ok: false, msg: '备份文件无法读取：' + errorMessage(err) }
    }
    if (bundle?.format !== 'xingxing-music-backup' || !bundle.files) {
      return { ok: false, msg: '不是星星Music的备份文件' }
    }
    if (Number(bundle.version) !== 1) {
      return { ok: false, msg: '不支持的备份版本：' + String(bundle.version || '未知') }
    }
    const allowed = new Map(/** @type {[string, string][]} */ (BACKUP_FILES))
    const restored = []
    const suffix = `.before-restore-${Date.now()}`
    try {
      const fsp = require('fs').promises
      for (const [key] of BACKUP_FILES) {
        const entry = /** @type {Record<string, unknown>|undefined} */ (bundle.files[key])
        // 只接受白名单键和字符串内容，避免备份文件把任意路径写进数据目录。
        if (!entry || typeof entry.content !== 'string' || entry.name !== allowed.get(key)) continue
        if (entry.content.length > 30 * 1024 * 1024) throw new Error(`备份中的 ${key} 超过 30MB 上限`)
        const content = key === 'settings' ? stripPathSettings(entry.content) : entry.content
        JSON.parse(content) // 先验证是合法 JSON，再落盘
        const target = dataFile(/** @type {string} */ (allowed.get(key)))
        try {
          await fsp.copyFile(target, target + suffix)
        } catch {}
        const ok = await writeFileAtomicAsync(target, content)
        if (!ok) throw new Error(`写入 ${allowed.get(key)} 失败`)
        restored.push(key)
      }
      if (!restored.length) return { ok: false, msg: '备份里没有可恢复的数据' }
      return { ok: true, restored, restartRequired: true }
    } catch (err) {
      return { ok: false, msg: errorMessage(err) || '恢复失败' }
    }
  })

  ipcMain.handle('app-relaunch', async (event) => {
    if (!mainWindowApi.isMainContentSender(event)) return { ok: false }
    app.relaunch()
    app.exit(0)
    return { ok: true }
  })
  ipcMain.handle('app-clear-cache', async (event) => {
    if (!mainWindowApi.isMainContentSender(event)) return { ok: false }
    try {
      const before = await session.defaultSession.getCacheSize()
      await session.defaultSession.clearCache()
      try {
        await session.defaultSession.clearCodeCaches({})
      } catch {}
      const after = await session.defaultSession.getCacheSize()
      return { ok: true, before, after }
    } catch (err) {
      return { ok: false, msg: errorMessage(err) || '缓存清理失败' }
    }
  })
}

module.exports = { registerAppIpc }
