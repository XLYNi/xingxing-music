/*
 * Electron 主进程入口。
 *
 * 负责应用生命周期、窗口创建、IPC 注册与安全策略安装；
 * 业务逻辑按领域拆到 login / *-source / store / net 等模块。
 */
const { app, BrowserWindow, ipcMain, session, shell, dialog, globalShortcut } = require('electron')
const path = require('path')
const fs = require('fs')
const os = require('os')
// 在 require 任何业务模块之前固定最终数据目录，
// 保证所有模块看到同一个路径。
// 显示名改为「星星Music」后，Electron 默认 userData 会随 productName 变化；
// 显式锚定旧目录，升级安装不丢现有设置、歌单和登录态。
try {
  app.setPath('userData', path.join(app.getPath('appData'), 'xingxing-music'))
} catch (err) {
  console.warn('[星星Music] 无法固定 userData 路径:', errorText(err))
}
try {
  const base = app.getPath('userData')
  // 冒烟/测试可显式指定隔离数据目录；正常启动仍锚定旧 dev-data。
  if (!process.env.XINGXING_DATA_DIR) {
    process.env.XINGXING_DATA_DIR = app.isPackaged ? base : path.join(base, 'dev-data')
  }
} catch (err) {
  console.warn('[星星Music] 无法解析 userData，持久化将使用系统临时目录:', errorText(err))
}
/** @param {unknown} err @returns {string} */
function errorText(err) {
  return err instanceof Error ? err.message : String(err)
}
const { dataFile, dataDir } = require('./data-path.cjs')
const { writeFileAtomicAsync } = require('./lib/atomic-write.cjs')
const { installCrashLogging, appendCrashLog } = require('./lib/crash-log.cjs')
const { installIpcResultContract } = require('./lib/ipc-result.cjs')
const { registerSearchCancel } = require('./lib/search-session.cjs')
const { resolveSafeRemoteUrl, isPrivateMediaHost, pinnedLookup } = require('./lib/safe-remote-url.cjs')
const secureStore = require('./secure-store.cjs')
const qqmusic = require('./qqmusic.cjs')
const login = require('./login.cjs')
const neteaseLogin = require('./netease-login.cjs')
const neteaseSource = require('./netease-source.cjs')
const lxsource = require('./lxsource.cjs')
const qualitySizes = require('./quality-sizes.cjs')
const qishuiLogin = require('./qishui-login.cjs')
const qishuiSource = require('./qishui-source.cjs')
const wallpaper = require('./wallpaper.cjs')
const {
  setupAutoUpdate,
  checkForUpdatesNow,
  downloadUpdateNow,
  installUpdateNow,
  getUpdateStatus,
} = require('./auto-update.cjs')

const { createSettings } = require('./store/settings.cjs')
const { createAudioCache } = require('./store/audio-cache.cjs')
const {
  register: registerPersistence,
  flushPlaybackState,
  flushLocalLibrary,
  flushPlaylists,
} = require('./store/persistence.cjs')
const { register: registerLibraryFiles } = require('./store/library-files.cjs')
const libraryWatch = require('./store/library-watch.cjs')
const {
  register: registerDownloads,
  setMaxConcurrentDownloads,
  resolveDownloadsDir,
} = require('./store/downloads.cjs')
const { register: registerCoverProxy } = require('./net/cover-proxy.cjs')
const { createAppUrlGuard } = require('./net/app-url.cjs')
const {
  registerSchemePrivileges,
  installAppProtocol,
  installLocalAudioProtocol,
  rememberLocalAudioPath,
} = require('./net/protocols.cjs')
const { installRefererOverride, installCsp, installPermissionPolicy } = require('./net/headers.cjs')
const { createMainWindow } = require('./window/main-window.cjs')
const { createLyricsWindowModule } = require('./window/lyrics-window.cjs')
const { createTrayModule } = require('./window/tray.cjs')

installCrashLogging()
// IPC 统一异常出口在窗口/歌词模块创建后再安装，以便注册层同时拿到两边的 sender 判定。
// Windows 任务栏/系统媒体卡片按 AUMID 识别应用；与 electron-builder 的 appId 保持一致，否则开发态会显示 Electron，
// 安装态也不能稳定把媒体卡片归到「星星Music」。
if (process.platform === 'win32') app.setAppUserModelId('com.xingxing.music')

const isDev = !app.isPackaged
const appUrl = 'app://bundle/index.html'
// 渲染层静态站点留在 app.asar 内，随 asar 一起受 embedded integrity 校验；
// Electron 主进程的 fs 已支持 asar 内 stat/createReadStream，app:// 协议直接流式读取。
const distDir = path.join(__dirname, '../dist')
const distIndex = app.isPackaged ? appUrl : path.join(__dirname, '../dist/index.html')
const isAppUrl = createAppUrlGuard({ isDev, distIndex, appUrl: app.isPackaged ? appUrl : '' })
const assetsDir = path.join(__dirname, 'assets')

// 冒烟/视觉巡检专用：生成 0.5s 8-bit 单声道静音 WAV，验证 local-audio 协议和媒体解码链路。
// 只在 XINGXING_SMOKE=1 或 XINGXING_FIXTURE=1 时调用，不参与正常启动。
function writeSmokeWav(dir = os.tmpdir()) {
  const dataSize = 16000
  const buf = Buffer.alloc(44 + dataSize, 128)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVE', 8)
  buf.write('fmt ', 12)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(8000, 24)
  buf.writeUInt32LE(8000, 28)
  buf.writeUInt16LE(1, 32)
  buf.writeUInt16LE(8, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(dataSize, 40)
  const file = path.join(dir, `xingxing-smoke-${process.pid}.wav`)
  fs.writeFileSync(file, buf)
  return file
}

// 冒烟/视觉巡检专用：把本地曲库写进隔离数据目录，启动后能从曲库页真实点歌。
function prepareSmokeLibrary() {
  if (process.env.XINGXING_SMOKE !== '1' && process.env.XINGXING_FIXTURE !== '1') return
  if (!process.env.XINGXING_DATA_DIR) return
  try {
    const dir = dataDir()
    fs.mkdirSync(dir, { recursive: true })
    smokeFixture = writeSmokeWav(dir)
    rememberLocalAudioPath(smokeFixture)
    fs.writeFileSync(
      dataFile('xx-local-library.json'),
      JSON.stringify([
        {
          source: 'local',
          key: 'local:smoke-tone',
          path: smokeFixture,
          title: 'Smoke Tone',
          artist: 'Smoke Artist',
          album: 'Smoke Album',
          duration: 0.5,
        },
      ]),
    )
  } catch (err) {
    console.warn('[smoke] prepare library failed:', errorText(err))
  }
}

// 单实例锁——多开会共享同一份 Cookie/session 并互相覆盖，这里直接拒绝第二个实例
const gotLock = app.requestSingleInstanceLock()
// 未拿到锁必须立刻 return，否则第二个实例仍会继续注册 IPC / 协议 / 窗口，与首个实例争抢同一份 Cookie/session，正是单实例锁要防的情况。
if (!gotLock) {
  app.quit()
  process.exit(0)
}

let appIsQuitting = false
/** @type {ReturnType<typeof createMainWindow>|null} */
let mainWindowApi = null
/** @type {ReturnType<typeof createLyricsWindowModule>|null} */
let lyricsApi = null
/** @type {ReturnType<typeof createTrayModule>|null} */
let trayApi = null
/** @type {ReturnType<typeof createAudioCache>|null} */
let audioCache = null
/** @type {string|null} */
let smokeFixture = null

// 自定义协议要在 app ready 之前登记特权，否则 protocol.handle 拿到的 URL
// 不会被当作标准 URL 解析，fetch/媒体元素的 Range 请求也走不通。
registerSchemePrivileges()

// 开机自启只在安装包里有意义；开发态调用会把 electron.exe 写进启动项，不能这么做。
/**
 * @param {boolean} enabled
 */
function applyAutoLaunch(enabled) {
  if (!app.isPackaged) return { ok: true, pending: true, msg: '打包安装后生效' }
  try {
    app.setLoginItemSettings({ openAtLogin: !!enabled })
    const actual = app.getLoginItemSettings().openAtLogin === true
    if (actual !== !!enabled) return { ok: false, msg: '系统未接受开机自启设置' }
    return { ok: true }
  } catch (err) {
    return { ok: false, msg: errorText(err) || '开机自启设置失败' }
  }
}

// 系统级播放热键只使用带修饰键的组合，避免抢占其它应用的空格/方向键。
const GLOBAL_SHORTCUTS = {
  playPause: 'Control+Alt+Space',
  next: 'Control+Alt+ArrowRight',
  prev: 'Control+Alt+ArrowLeft',
  mute: 'Control+Alt+KeyM',
}
/**
 * @param {boolean} enabled
 */
function applyGlobalShortcuts(enabled) {
  for (const accelerator of Object.values(GLOBAL_SHORTCUTS)) {
    try {
      globalShortcut.unregister(accelerator)
    } catch {}
  }
  if (!enabled) return { ok: true, enabled: false }
  const failed = []
  for (const [action, accelerator] of Object.entries(GLOBAL_SHORTCUTS)) {
    try {
      const ok = globalShortcut.register(accelerator, () => {
        const win = mainWindowApi?.get()
        if (win && !win.isDestroyed()) win.webContents.send('global-shortcut', action)
      })
      if (!ok) failed.push(action)
    } catch {
      failed.push(action)
    }
  }
  return { ok: failed.length === 0, enabled: true, failed }
}

const settings = createSettings({
  getMainWindow: () => mainWindowApi?.get() || null,
  getLyricsWindow: () => lyricsApi?.get() || null,
  onCloseActionChanged: () => trayApi?.refreshMenu(),
  onMediaKeysChanged: () => {
    trayApi?.registerMediaKeys()
    trayApi?.refreshMenu()
  },
  onAutoLaunchChanged: applyAutoLaunch,
  onGlobalShortcutsChanged: /** @type {(enabled: boolean) => void} */ (applyGlobalShortcuts),
  onDownloadSettingsChanged: (downloads) => setMaxConcurrentDownloads(downloads?.concurrency),
  onCacheSettingsChanged: (cache) => audioCache?.applySettings(cache),
  onLibraryWatchChanged: async (folders) => {
    await libraryWatch.applyFolders(folders)
  },
})

mainWindowApi = createMainWindow({
  isDev,
  preloadPath: path.join(__dirname, 'preload.cjs'),
  distIndex,
  isAppUrl,
  isQuitting: () => appIsQuitting,
  getSettings: settings.get,
})

// 缓存是播放旁路：必须在窗口加载前注册 IPC，索引恢复放到 ready 后与协议安装一起做。
audioCache = createAudioCache({
  getSettings: settings.get,
  onCached: rememberLocalAudioPath,
  onChanged: () => {
    const win = mainWindowApi?.get()
    if (win && !win.isDestroyed()) win.webContents.send('audio-cache-changed')
  },
})

lyricsApi = createLyricsWindowModule({
  getMainWindow: mainWindowApi.get,
  isMainContentSender: mainWindowApi.isMainContentSender,
  lyricsPreloadPath: path.join(__dirname, 'lyrics-preload.cjs'),
  lyricsHtmlPath: path.join(__dirname, 'desktop-lyrics.html'),
})

trayApi = createTrayModule({
  assetsDir,
  getMainWindow: mainWindowApi.get,
  createWindow: mainWindowApi.createWindow,
  getSettings: settings.get,
  updateTraySettings: settings.updateTraySettings,
  writeSettings: settings.write,
  flushPlaybackState,
  saveWindowState: mainWindowApi.saveWindowState,
  setQuitting: (v) => {
    appIsQuitting = !!v
  },
  isMainContentSender: mainWindowApi.isMainContentSender,
})

// IPC 注册：业务 store / 网络 / 窗口模块各自 register(ipcMain)，main 只做装配。
// 注册层先统一拒绝非主窗口/歌词窗的 invoke，再由各模块做自己的业务校验。
const isTrustedIpcSender =
  /** @type {(event: import("electron").IpcMainEvent | import("electron").IpcMainInvokeEvent, channel: string) => boolean} */ (
    (event, channel) =>
      mainWindowApi.isMainContentSender(event) ||
      (String(channel || '').startsWith('desktop-lyrics-') && lyricsApi.isLyricsSender(event))
  )
installIpcResultContract(ipcMain, { isTrustedSender: isTrustedIpcSender })

audioCache.register(ipcMain, {
  isMainContentSender: mainWindowApi.isMainContentSender,
  openDir: async (/** @type {string} */ dir) => {
    await shell.openPath(dir)
  },
})
/** @type {Map<string, {allow: boolean, until: number}>} */
const mediaCorsCache = new Map()
const MEDIA_CORS_CACHE_MAX = 200

// 逐跳校验并固定 DNS 解析结果，避免 fetch 自动跟随重定向时跳到内网。
/**
 * @param {string} url
 * @param {number} redirects
 */
async function probeMediaCors(url, redirects = 3) {
  const safe = await resolveSafeRemoteUrl(url)
  return new Promise((resolve) => {
    let settled = false
    const done = /** @type {(allow: boolean) => void} */ (
      (allow) => {
        if (settled) return
        settled = true
        resolve(allow)
      }
    )
    const mod = safe.url.protocol === 'http:' ? require('http') : require('https')
    let req
    try {
      req = mod.request(
        safe.url,
        {
          method: 'GET',
          headers: { Range: 'bytes=0-1' },
          lookup: pinnedLookup(safe.address, safe.family),
        },
        (res) => {
          const status = Number(res.statusCode) || 0
          if (status >= 300 && status < 400 && res.headers.location && redirects > 0) {
            let next = ''
            try {
              next = new URL(res.headers.location, safe.url).href
            } catch {
              next = ''
            }
            try {
              res.destroy()
            } catch {
              // 已关闭
            }
            if (!next) return done(false)
            void probeMediaCors(next, redirects - 1).then(done)
            return
          }
          const allow = !!String(res.headers['access-control-allow-origin'] || '').trim()
          try {
            res.destroy()
          } catch {
            // 已关闭
          }
          done(allow)
        },
      )
    } catch {
      done(false)
      return
    }
    req.setTimeout(4000, () => req.destroy(new Error('cors timeout')))
    req.on('error', () => done(false))
    req.end()
  })
}

ipcMain.handle('media-cors-check', async (event, { url } = {}) => {
  if (!mainWindowApi.isMainContentSender(event)) return { ok: false, allow: false }
  let target
  try {
    target = new URL(String(url || ''))
  } catch {
    return { ok: false, allow: false }
  }
  if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) {
    return { ok: false, allow: false }
  }
  if (isPrivateMediaHost(target.hostname)) return { ok: false, allow: false }
  const origin = target.origin
  const cached = mediaCorsCache.get(origin)
  if (cached && cached.until > Date.now()) return { ok: true, allow: cached.allow }
  let allow = false
  try {
    allow = await probeMediaCors(target.href)
    if (mediaCorsCache.size >= MEDIA_CORS_CACHE_MAX) {
      const oldest = mediaCorsCache.keys().next().value
      if (oldest) mediaCorsCache.delete(oldest)
    }
    mediaCorsCache.set(origin, { allow, until: Date.now() + 5 * 60 * 1000 })
    return { ok: true, allow }
  } catch {
    if (mediaCorsCache.size >= MEDIA_CORS_CACHE_MAX) {
      const oldest = mediaCorsCache.keys().next().value
      if (oldest) mediaCorsCache.delete(oldest)
    }
    mediaCorsCache.set(origin, { allow: false, until: Date.now() + 60 * 1000 })
    return { ok: false, allow: false }
  }
})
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
settings.register(ipcMain, { isMainContentSender: mainWindowApi.isMainContentSender })
registerPersistence(ipcMain, { isMainContentSender: mainWindowApi.isMainContentSender })
registerLibraryFiles(ipcMain, {
  getMainWindow: mainWindowApi.get,
  isMainContentSender: mainWindowApi.isMainContentSender,
  getDownloadDir: () => settings.get().downloads?.dir || '',
})
libraryWatch.register(ipcMain, {
  getMainWindow: mainWindowApi.get,
  isMainContentSender: mainWindowApi.isMainContentSender,
  getFolders: () => settings.get().libraryWatch?.folders || [],
})
registerDownloads(ipcMain, {
  isMainContentSender: mainWindowApi.isMainContentSender,
  getSettings: settings.get,
  getMainWindow: mainWindowApi.get,
})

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
ipcMain.handle('app-open-data-dir', async (event) => {
  if (!mainWindowApi.isMainContentSender(event)) return { ok: false }
  try {
    const dir = dataDir()
    const err = await shell.openPath(dir)
    return err ? { ok: false, msg: err } : { ok: true, dir }
  } catch (err) {
    return { ok: false, msg: errorText(err) || '打开数据目录失败' }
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
    return { ok: false, msg: errorText(err) || '备份失败' }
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
    return { ok: false, msg: '备份文件无法读取：' + errorText(err) }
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
    return { ok: false, msg: errorText(err) || '恢复失败' }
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
    return { ok: false, msg: errorText(err) || '缓存清理失败' }
  }
})
registerCoverProxy(ipcMain, { isMainContentSender: mainWindowApi.isMainContentSender })
mainWindowApi.registerWindowIpc(ipcMain)
lyricsApi.register(ipcMain)
trayApi.register(ipcMain)

// 搜索取消是跨音源的共享通道，先于各音源注册，保证改词/清空时能中止上一轮。
registerSearchCancel(ipcMain)
// 注册 QQ 音乐音源 / 扫码登录 / 网易云扫码登录 / 落雪聚合音源 / 汽水音乐扫码登录+音源 IPC
qqmusic.register(ipcMain)
login.register(ipcMain)
neteaseLogin.register(ipcMain)
neteaseSource.register(ipcMain)
lxsource.register(ipcMain, {
  getSourceSettings: () => settings.get().sources,
  getMainWindow: () => mainWindowApi?.get() || null,
})
qishuiLogin.register(ipcMain)
qishuiSource.register(ipcMain)
// 音质菜单每档的文件大小：要拿 qq / netease / lx 的播放地址，必须在三者注册之后
qualitySizes.register(ipcMain, { isMainContentSender: mainWindowApi.isMainContentSender })

app.on('child-process-gone', (_e, details) => {
  appendCrashLog('child-process-gone', JSON.stringify(details))
})
let renderCrashReloads = 0
/** @type {NodeJS.Timeout|null} */
let renderCrashReloadTimer = null
app.on('render-process-gone', (_e, wc, details) => {
  appendCrashLog('render-process-gone', JSON.stringify(details))
  // 主窗口渲染进程退出后自动重载；60 秒内连续崩溃最多 2 次，避免崩溃循环。
  if (details.reason === 'clean-exit' || appIsQuitting) return
  const win = mainWindowApi?.get()
  if (!win || win.isDestroyed() || wc !== win.webContents) return
  if (renderCrashReloads >= 2) {
    console.error('[星星Music] 渲染进程连续崩溃，停止自动恢复')
    return
  }
  renderCrashReloads += 1
  if (renderCrashReloadTimer) clearTimeout(renderCrashReloadTimer)
  renderCrashReloadTimer = setTimeout(() => {
    renderCrashReloadTimer = null
    renderCrashReloads = 0
  }, 60_000)
  setTimeout(() => {
    const w = mainWindowApi?.get()
    if (!w || w.isDestroyed() || appIsQuitting) return
    try {
      w.reload()
    } catch {}
  }, 800)
})

app.on('second-instance', () => {
  // 托盘模式下主窗口是 hidden（未销毁）：再次双击exe要把它显示出来，否则用户以为没反应。
  const win = mainWindowApi.get()
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore()
    if (!win.isVisible()) win.show()
    win.focus()
  } else if (!win) {
    mainWindowApi.createWindow()
  }
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('will-quit', () => {
  try {
    globalShortcut.unregisterAll()
  } catch {}
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) mainWindowApi.createWindow()
})

// 主窗口关闭时一并销毁歌词浮窗，确保 window-all-closed 触发、进程正常退出
let secureStoreFlushStarted = false
let secureStoreFlushDone = false
app.on('before-quit', (event) => {
  appIsQuitting = true
  if (secureStoreFlushDone) return
  // 第一次拦截后进入异步 flush；期间用户再次退出时只 preventDefault，不能因为「已经启动」就放行，否则窗口会在凭据落盘前被销毁。
  event.preventDefault()
  if (secureStoreFlushStarted) return
  secureStoreFlushStarted = true
  lyricsApi.stopHoverWatch()
  trayApi.unregisterMediaKeys()
  // 凭据/本地曲库/歌单写入是异步队列；退出前最多等 2s，避免刚登录/刚导入就退出丢数据。
  Promise.race([
    Promise.allSettled([
      secureStore.flush(),
      flushPlaybackState(),
      flushLocalLibrary(),
      flushPlaylists(),
      mainWindowApi.saveWindowState(),
    ]),
    new Promise((resolve) => setTimeout(resolve, 2000)),
  ])
    .then((results) => {
      if (!Array.isArray(results)) return
      for (const r of results) {
        if (r.status === 'rejected' || (r.value && r.value.ok === false)) {
          console.error('[星星Music] 退出前异步落盘失败:', r.reason?.message || r.value)
        }
      }
    })
    .catch((err) => {
      console.error('[星星Music] 退出前凭据落盘失败:', errorText(err))
    })
    .finally(() => {
      secureStoreFlushDone = true
      trayApi.destroy()
      const lw = lyricsApi.get()
      if (lw && !lw.isDestroyed()) lw.destroy()
      app.quit()
    })
})

app
  .whenReady()
  .then(async () => {
    await settings.load()
    // 把磁盘里的系统级偏好同步到 OS / 下载队列；失败只记日志，不能阻止启动。
    try {
      applyAutoLaunch(settings.get().system.autoLaunch)
    } catch {}
    setMaxConcurrentDownloads(settings.get().downloads?.concurrency)
    // 旧版明文 Cookie/会话升级为 safeStorage 加密（失败则保持原样，不影响登录）
    // Electron 45 起 safeStorage 的同步 API 已弃用，46 会移除；先异步解密到内存，后续同步 read 不受影响
    try {
      await secureStore.init([
        dataFile('qq-cookie.txt'),
        dataFile('netease-cookie.txt'),
        dataFile('qishui-session.json'),
      ])
    } catch {}
    installRefererOverride()
    installCsp(isDev)
    installPermissionPolicy()
    installAppProtocol(distDir)
    installLocalAudioProtocol(isAppUrl)
    // 自定义缓存目录在设置加载后才能确定；在 init 之前切目录，首次启动会把旧默认目录的索引与音频搬过去。
    const defaultCacheDir = path.join(dataDir(), 'cache', 'audio')
    const customCacheDir = settings.get().cache?.dir
    if (customCacheDir) {
      try {
        audioCache.setDir(customCacheDir, { migrateFrom: defaultCacheDir })
      } catch (err) {
        console.warn('[audio-cache] 切换缓存目录失败，回退默认目录:', errorText(err))
      }
    }
    // 恢复缓存索引，并把缓存文件重新登记到 local-audio 白名单；重启后命中缓存不依赖窗口。
    audioCache.applySettings(settings.get().cache)
    audioCache.init().catch((err) => {
      console.warn('[audio-cache] 初始化失败:', errorText(err))
    })
    wallpaper.register(() => mainWindowApi.get(), {
      isMainContentSender: mainWindowApi.isMainContentSender,
    })
    prepareSmokeLibrary()
    mainWindowApi.createWindow()
    if (process.env.XINGXING_SMOKE === '1') {
      const win = mainWindowApi.get()
      if (!win) {
        console.error('[smoke] main window missing')
        app.exit(2)
        return
      }
      const finish = async () => {
        try {
          // 启动 + 真实点歌 + 关窗/托盘验收：渲染根、preload、音频出口、托盘、本地媒体与 UI 点歌链路。
          const readBoot = () =>
            win.webContents.executeJavaScript(`(() => ({
              root: !!document.querySelector('#root')?.firstElementChild,
              preload: !!window.electronAPI,
              audio: !!document.querySelector('audio'),
            }))()`)
          let boot = await readBoot()
          // did-finish-load 只代表文档加载完，React 首帧可能晚一个 tick；最多等 2s。
          for (let i = 0; i < 20 && !(boot.root && boot.preload && boot.audio); i++) {
            await new Promise((resolve) => setTimeout(resolve, 100))
            boot = await readBoot()
          }
          if (!boot.root || !boot.preload || !boot.audio) {
            console.error('[smoke] renderer check failed:', boot)
            app.exit(3)
            return
          }
          if (!trayApi.isReady()) {
            console.error('[smoke] tray not ready')
            app.exit(4)
            return
          }
          let smokeWav = ''
          try {
            smokeWav = smokeFixture || writeSmokeWav()
            rememberLocalAudioPath(smokeWav)
            const media = await win.webContents.executeJavaScript(`(() => new Promise((resolve) => {
              // 用独立 audio 元素，避免和播放器恢复现场时的 play()/src 切换互相打断。
              const audio = new Audio()
              audio.preload = 'auto'
              document.body.appendChild(audio)
              let done = false
              const finish = (result) => {
                if (done) return
                done = true
                clearTimeout(timer)
                audio.removeEventListener('playing', onPlaying)
                audio.removeEventListener('error', onError)
                try {
                  audio.pause()
                  audio.removeAttribute('src')
                  audio.load()
                  audio.remove()
                } catch {}
                resolve(result)
              }
              const onPlaying = () => finish({
                ok: true,
                duration: Number.isFinite(audio.duration) ? audio.duration : 0,
              })
              const onError = () => finish({ ok: false, reason: audio.error?.code || 'error' })
              const timer = setTimeout(() => finish({ ok: false, reason: 'timeout' }), 5000)
              audio.addEventListener('playing', onPlaying, { once: true })
              audio.addEventListener('error', onError, { once: true })
              audio.addEventListener(
                'canplay',
                () => {
                  audio.play().catch((err) => finish({ ok: false, reason: String(err?.name || err) }))
                },
                { once: true },
              )
              audio.muted = true
              audio.volume = 0
              audio.src = 'local-audio:///' + encodeURIComponent(${JSON.stringify(smokeWav)})
              audio.load()
            }))()`)
            if (!media.ok) {
              console.error('[smoke] local audio check failed:', media)
              app.exit(5)
              return
            }
            console.log(`[smoke] local audio played: ${media.duration.toFixed(2)}s`)
          } finally {
            // 曲库夹具还要给下面的真实 UI 播放用；隔离数据目录由 smoke 脚本整体清理。
            if (smokeWav && !smokeFixture) {
              try {
                fs.unlinkSync(smokeWav)
              } catch {}
            }
          }
          // 真实播放器 UI：从本地曲库双击 Smoke Tone，验证队列/播放内核/音频元素整条链路。
          const uiPlay = await win.webContents.executeJavaScript(`(async () => {
            const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
            const waitFor = async (fn, timeout = 5000) => {
              const end = Date.now() + timeout
              while (Date.now() < end) {
                try {
                  const value = fn()
                  if (value) return value
                } catch {}
                await sleep(50)
              }
              return null
            }
            const nav = await waitFor(() =>
              document.querySelector('button[title="本地曲库"]') ||
              [...document.querySelectorAll('button')].find((el) => el.textContent.trim() === '本地曲库'),
            )
            if (!nav) return { ok: false, reason: 'library-nav' }
            nav.click()
            const row = await waitFor(() =>
              [...document.querySelectorAll('.track-row')].find((el) =>
                el.textContent.includes('Smoke Tone'),
              ),
            )
            if (!row) return { ok: false, reason: 'track-row' }
            row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))
            const audio = document.querySelector('audio')
            const playing = await waitFor(
              () =>
                audio &&
                audio.src.includes('local-audio') &&
                !audio.paused &&
                audio.currentTime > 0.05,
              6000,
            )
            return {
              ok: !!playing,
              reason: playing ? '' : 'playback',
              src: audio?.src || '',
              paused: audio?.paused ?? null,
              currentTime: audio?.currentTime ?? null,
              bar: document.querySelector('.playerbar')?.innerText || '',
            }
          })()`)
          if (!uiPlay.ok || !uiPlay.bar.includes('Smoke Tone')) {
            console.error('[smoke] player ui check failed:', uiPlay)
            app.exit(10)
            return
          }
          console.log(`[smoke] player ui played: ${uiPlay.currentTime?.toFixed(2)}s`)
          // 后面的关窗检查会隐藏窗口；先把播放器暂停，避免冒烟期间继续出声。
          await win.webContents.executeJavaScript(`(() => {
            const audio = document.querySelector('audio')
            if (audio && !audio.paused) audio.pause()
          })()`)

          // 关窗收进托盘：临时改内存设置，验证 close 事件确实 hide 而非销毁；不改盘。
          const closeAction = settings.get().closeAction
          settings.get().closeAction = 'tray'
          win.close()
          await new Promise((resolve) => setTimeout(resolve, 150))
          const hiddenByClose = !win.isDestroyed() && !win.isVisible()
          if (!win.isDestroyed()) win.show()
          settings.get().closeAction = closeAction
          trayApi.refreshMenu()
          if (!hiddenByClose) {
            console.error('[smoke] close-to-tray check failed')
            app.exit(6)
            return
          }
          console.log('[smoke] close-to-tray ok')

          // 托盘菜单：标签存在，且“显示 / 隐藏窗口”能真正切换可见性。
          const labels = trayApi.getMenuLabels()
          if (!labels.includes('显示 / 隐藏窗口') || !labels.includes('退出')) {
            console.error('[smoke] tray menu labels missing:', labels)
            app.exit(7)
            return
          }
          if (!trayApi.clickMenuLabel('显示 / 隐藏窗口')) {
            console.error('[smoke] tray menu click failed')
            app.exit(8)
            return
          }
          await new Promise((resolve) => setTimeout(resolve, 100))
          const hiddenByMenu = !win.isVisible()
          trayApi.clickMenuLabel('显示 / 隐藏窗口')
          await new Promise((resolve) => setTimeout(resolve, 100))
          if (!hiddenByMenu || !win.isVisible()) {
            console.error('[smoke] tray menu toggle failed')
            app.exit(9)
            return
          }
          console.log('[smoke] tray menu toggle ok')

          console.log('[smoke] renderer ready: root, preload, audio')
          console.log('[smoke] tray ready')
          setTimeout(() => app.exit(0), 300)
        } catch (err) {
          console.error('[smoke] renderer check error:', errorText(err))
          app.exit(3)
        }
      }
      if (win?.webContents) {
        if (win.webContents.isLoading()) win.webContents.once('did-finish-load', finish)
        else void finish()
      }
      setTimeout(() => {
        console.error('[smoke] main window load timeout')
        app.exit(2)
      }, 30000)
    }
    try {
      applyGlobalShortcuts(settings.get().system.globalShortcuts)
    } catch (err) {
      console.warn('[global-shortcut] 注册失败:', errorText(err))
    }
    // 曲库监听先恢复登记目录；首次扫描在窗口 ready 后由渲染层主动触发一次，避免窗口还没订阅事件就丢第一批文件。
    libraryWatch
      .applyFolders(settings.get().libraryWatch?.folders || [])
      .catch((err) => console.warn('[library-watch] 启动监听失败:', errorText(err)))
    // LX 引擎默认启用：后台确保 CCNET 运行副本与星海脚本存在（缺失时才复制/下载一次），不初始化引擎、不请求星海接口。
    lxsource
      .warmup()
      .then((result) => {
        if (process.env.XINGXING_LX_DEBUG === '1') console.info('[lx] engine warmup', result)
      })
      .catch((err) => console.warn('[lx] engine warmup failed:', errorText(err)))
    trayApi.createTray()
    trayApi.registerMediaKeys()
    setupAutoUpdate(() => mainWindowApi.get())
  })
  .catch((err) => {
    console.error('[startup] 主进程启动失败:', err instanceof Error ? err.stack || err.message : String(err))
    app.exit(1)
  })
