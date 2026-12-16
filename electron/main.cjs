/*
 * Electron 主进程入口。
 *
 * 负责应用生命周期、窗口创建、IPC 注册与安全策略安装；
 * 业务逻辑按领域拆到 login / *-source / store / net 等模块。
 */
const { errorMessage } = require('./lib/errors.cjs')
const { app, BrowserWindow, ipcMain, shell, globalShortcut, nativeTheme } = require('electron')
const fs = require('fs')
const path = require('path')
// 在 require 任何业务模块之前固定最终数据目录，
// 保证所有模块看到同一个路径。
// 显示名改为「星星Music」后，Electron 默认 userData 会随 productName 变化；
// 显式锚定旧目录，升级安装不丢现有设置、歌单和登录态。
try {
  const explicitDataDir = String(process.env.XINGXING_DATA_DIR || '').trim()
  // 测试/可视化巡检会指定隔离数据目录；userData 一并隔离，避免与正在运行的正式版争抢单实例锁。
  const userDataDir = explicitDataDir
    ? path.join(path.resolve(explicitDataDir), 'electron-user-data')
    : path.join(app.getPath('appData'), 'xingxing-music')
  if (explicitDataDir) fs.mkdirSync(userDataDir, { recursive: true })
  app.setPath('userData', userDataDir)
} catch (err) {
  console.warn('[星星Music] 无法固定 userData 路径:', errorMessage(err))
}
try {
  const base = app.getPath('userData')
  // 冒烟/测试可显式指定隔离数据目录；正常启动仍锚定旧 dev-data。
  if (!process.env.XINGXING_DATA_DIR) {
    process.env.XINGXING_DATA_DIR = app.isPackaged ? base : path.join(base, 'dev-data')
  }
} catch (err) {
  console.warn('[星星Music] 无法解析 userData，持久化将使用系统临时目录:', errorMessage(err))
}
const { dataFile, dataDir } = require('./data-path.cjs')
const { installCrashLogging, appendCrashLog } = require('./lib/crash-log.cjs')
const { installIpcResultContract } = require('./lib/ipc-result.cjs')
const { registerSearchCancel } = require('./lib/search-session.cjs')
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
const { setupAutoUpdate } = require('./auto-update.cjs')
const { applyAutoLaunch, applyGlobalShortcuts } = require('./system-integrations.cjs')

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
const { register: registerDownloads, setMaxConcurrentDownloads } = require('./store/downloads.cjs')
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
const { registerAppIpc } = require('./app-ipc.cjs')
const { registerMediaCors } = require('./media-cors.cjs')
const { registerAudioCacheDirIpc } = require('./audio-cache-dir-ipc.cjs')
const { prepareSmokeLibrary, runSmokeCheck } = require('./smoke-runner.cjs')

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

// 自定义协议要在 app ready 之前登记特权，否则 protocol.handle 拿到的 URL
// 不会被当作标准 URL 解析，fetch/媒体元素的 Range 请求也走不通。
registerSchemePrivileges()

const settings = createSettings({
  getMainWindow: () => mainWindowApi?.get() || null,
  getLyricsWindow: () => lyricsApi?.get() || null,
  getLyricsMenuWindow: () => lyricsApi?.getMenu() || null,
  onCloseActionChanged: () => trayApi?.refreshMenu(),
  onMediaKeysChanged: () => {
    trayApi?.registerMediaKeys()
    trayApi?.refreshMenu()
  },
  onAutoLaunchChanged: applyAutoLaunch,
  onGlobalShortcutsChanged: (enabled) => {
    applyGlobalShortcuts(enabled, () => mainWindowApi?.get() || null)
  },
  onDownloadSettingsChanged: (downloads) => setMaxConcurrentDownloads(downloads?.concurrency),
  onCacheSettingsChanged: (cache) => audioCache?.applySettings(cache),
  onLibraryWatchChanged: async (folders) => {
    await libraryWatch.applyFolders(folders)
  },
  // 主题设为「跟随系统」时，窗口底色按系统当前明暗解析。
  getSystemDark: () => nativeTheme.shouldUseDarkColors,
})

mainWindowApi = createMainWindow({
  isDev,
  preloadPath: path.join(__dirname, 'preload.cjs'),
  distIndex,
  isAppUrl,
  isQuitting: () => appIsQuitting,
  getSettings: settings.get,
})

// 系统明暗切换（Windows 设置里改深色/浅色、定时切换）时，只有「跟随系统」需要跟。
// 渲染层的 CSS 由 matchMedia 自行响应；这里补的是无边框窗口的底色，否则圆角与首帧会露出旧色。
nativeTheme.on('updated', () => {
  if (settings.get().theme !== 'system') return
  const win = mainWindowApi?.get()
  if (!win || win.isDestroyed()) return
  try {
    win.setBackgroundColor(settings.themeBackground('system', nativeTheme.shouldUseDarkColors))
  } catch {}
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
  lyricsMenuPreloadPath: path.join(__dirname, 'lyrics-menu-preload.cjs'),
  lyricsMenuHtmlPath: path.join(__dirname, 'desktop-lyrics-menu.html'),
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
registerAppIpc(ipcMain, { mainWindowApi, settings })
registerMediaCors(ipcMain, { mainWindowApi })
registerAudioCacheDirIpc(ipcMain, { mainWindowApi, audioCache, settings })

registerCoverProxy(ipcMain, { isMainContentSender: mainWindowApi.isMainContentSender })
mainWindowApi.registerWindowIpc(ipcMain)
lyricsApi.register(ipcMain)
trayApi.register(ipcMain)

// 搜索取消是跨音源的共享通道，先于各音源注册，保证改词/清空时能中止上一轮。
registerSearchCancel(ipcMain, { isMainContentSender: mainWindowApi.isMainContentSender })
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
      console.error('[星星Music] 退出前凭据落盘失败:', errorMessage(err))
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
    installAppProtocol(distDir, __dirname)
    installLocalAudioProtocol(isAppUrl)
    // 自定义缓存目录在设置加载后才能确定；在 init 之前切目录，首次启动会把旧默认目录的索引与音频搬过去。
    const defaultCacheDir = path.join(dataDir(), 'cache', 'audio')
    const customCacheDir = settings.get().cache?.dir
    if (customCacheDir) {
      try {
        audioCache.setDir(customCacheDir, { migrateFrom: defaultCacheDir })
      } catch (err) {
        console.warn('[audio-cache] 切换缓存目录失败，回退默认目录:', errorMessage(err))
      }
    }
    // 恢复缓存索引，并把缓存文件重新登记到 local-audio 白名单；重启后命中缓存不依赖窗口。
    audioCache.applySettings(settings.get().cache)
    audioCache.init().catch((err) => {
      console.warn('[audio-cache] 初始化失败:', errorMessage(err))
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
      void runSmokeCheck({ app, win, settings, trayApi })
    }
    try {
      applyGlobalShortcuts(settings.get().system.globalShortcuts, () => mainWindowApi.get())
    } catch (err) {
      console.warn('[global-shortcut] 注册失败:', errorMessage(err))
    }
    // 曲库监听先恢复登记目录；首次扫描在窗口 ready 后由渲染层主动触发一次，避免窗口还没订阅事件就丢第一批文件。
    libraryWatch
      .applyFolders(settings.get().libraryWatch?.folders || [])
      .catch((err) => console.warn('[library-watch] 启动监听失败:', errorMessage(err)))
    // LX 引擎默认启用：后台确保 CCNET 运行副本与星海脚本存在（缺失时才复制/下载一次），不初始化引擎、不请求星海接口。
    lxsource
      .warmup()
      .then((result) => {
        if (process.env.XINGXING_LX_DEBUG === '1') console.info('[lx] engine warmup', result)
      })
      .catch((err) => console.warn('[lx] engine warmup failed:', errorMessage(err)))
    trayApi.createTray()
    trayApi.registerMediaKeys()
    setupAutoUpdate(() => mainWindowApi.get())
  })
  .catch((err) => {
    console.error('[startup] 主进程启动失败:', err instanceof Error ? err.stack || err.message : String(err))
    app.exit(1)
  })
