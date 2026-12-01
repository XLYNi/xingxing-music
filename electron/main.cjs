/*
 * Electron 主进程入口。
 *
 * 负责应用生命周期、窗口创建、IPC 注册与安全策略安装；
 * 业务逻辑按领域拆到 login / *-source / store / net 等模块。
 */
const { app, BrowserWindow, ipcMain, session } = require('electron')
const path = require('path')
const fs = require('node:fs')
// 在 require 任何业务模块之前固定最终数据目录，
// 保证所有模块看到同一个路径。
// 显示名改为「星星Music」后，Electron 默认 userData 会随 productName 变化；
// 显式锚定旧目录，升级安装不丢现有设置、歌单和登录态。
try {
  app.setPath('userData', path.join(app.getPath('appData'), 'xingxing-music'))
} catch (err) {
  console.warn('[星星Music] 无法固定 userData 路径:', err && err.message)
}
try {
  const base = app.getPath('userData')
  process.env.XINGXING_DATA_DIR = app.isPackaged ? base : path.join(base, 'dev-data')
} catch (err) {
  console.warn('[星星Music] 无法解析 userData，持久化将使用系统临时目录:', err && err.message)
}
const { dataFile, dataDir } = require('./data-path.cjs')
const { installCrashLogging, appendCrashLog } = require('./lib/crash-log.cjs')
const { installIpcResultContract } = require('./lib/ipc-result.cjs')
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
const { setupAutoUpdate, checkForUpdatesNow, getUpdateStatus } = require('./auto-update.cjs')

const { createSettings } = require('./store/settings.cjs')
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
const { registerSchemePrivileges, installAppProtocol, installLocalAudioProtocol } = require('./net/protocols.cjs')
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
const packagedDistDir = path.join(process.resourcesPath, 'app.asar.unpacked', 'dist')
// asarUnpack 会把渲染层静态站点放到 app.asar.unpacked；生产用 app:// 标准协议加载，
// 避免 file:// 的 null origin 拦截 ES module / CSS 的 CORS 请求。
const distDir =
  app.isPackaged && fs.existsSync(packagedDistDir) ? packagedDistDir : path.join(__dirname, '../dist')
const distIndex = app.isPackaged ? appUrl : path.join(__dirname, '../dist/index.html')
const isAppUrl = createAppUrlGuard({ isDev, distIndex, appUrl: app.isPackaged ? appUrl : '' })
const assetsDir = path.join(__dirname, 'assets')

// 单实例锁——多开会共享同一份 Cookie/session 并互相覆盖，这里直接拒绝第二个实例
const gotLock = app.requestSingleInstanceLock()
// 未拿到锁必须立刻 return，否则第二个实例仍会继续注册 IPC / 协议 / 窗口，与首个实例争抢同一份 Cookie/session，正是单实例锁要防的情况。
if (!gotLock) {
  app.quit()
  return
}

let appIsQuitting = false
let mainWindowApi = null
let lyricsApi = null
let trayApi = null

// 自定义协议要在 app ready 之前登记特权，否则 protocol.handle 拿到的 URL
// 不会被当作标准 URL 解析，fetch/媒体元素的 Range 请求也走不通。
registerSchemePrivileges()

// 开机自启只在安装包里有意义；开发态调用会把 electron.exe 写进启动项，不能这么做。
function applyAutoLaunch(enabled) {
  if (!app.isPackaged) return { ok: true, pending: true, msg: '打包安装后生效' }
  try {
    app.setLoginItemSettings({ openAtLogin: !!enabled })
    const actual = app.getLoginItemSettings().openAtLogin === true
    if (actual !== !!enabled) return { ok: false, msg: '系统未接受开机自启设置' }
    return { ok: true }
  } catch (err) {
    return { ok: false, msg: err?.message || '开机自启设置失败' }
  }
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
  onDownloadSettingsChanged: (downloads) => setMaxConcurrentDownloads(downloads?.concurrency),
  onLibraryWatchChanged: (folders) => libraryWatch.applyFolders(folders),
})

mainWindowApi = createMainWindow({
  isDev,
  preloadPath: path.join(__dirname, 'preload.cjs'),
  distIndex,
  isAppUrl,
  isQuitting: () => appIsQuitting,
  getSettings: settings.get,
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
const isTrustedIpcSender = (event, channel) =>
  mainWindowApi.isMainContentSender(event) ||
  (String(channel || '').startsWith('desktop-lyrics-') && lyricsApi.isLyricsSender(event))
installIpcResultContract(ipcMain, { isTrustedSender: isTrustedIpcSender })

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
ipcMain.handle('app-check-update', async (event) => {
  if (!mainWindowApi.isMainContentSender(event)) return { ok: false }
  return checkForUpdatesNow()
})
ipcMain.handle('app-clear-cache', async (event) => {
  if (!mainWindowApi.isMainContentSender(event)) return { ok: false }
  try {
    const before = await session.defaultSession.getCacheSize()
    await session.defaultSession.clearCache()
    try {
      await session.defaultSession.clearCodeCaches({})
    } catch (_) {}
    const after = await session.defaultSession.getCacheSize()
    return { ok: true, before, after }
  } catch (err) {
    return { ok: false, msg: err?.message || '缓存清理失败' }
  }
})
registerCoverProxy(ipcMain)
mainWindowApi.registerWindowIpc(ipcMain)
lyricsApi.register(ipcMain)
trayApi.register(ipcMain)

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
qualitySizes.register(ipcMain)

app.on('child-process-gone', (_e, details) => {
  appendCrashLog('child-process-gone', JSON.stringify(details))
})
let renderCrashReloads = 0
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
    } catch (_) {}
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
      console.error('[星星Music] 退出前凭据落盘失败:', err && err.message ? err.message : err)
    })
    .finally(() => {
      secureStoreFlushDone = true
      trayApi.destroy()
      const lw = lyricsApi.get()
      if (lw && !lw.isDestroyed()) lw.destroy()
      app.quit()
    })
})

app.whenReady().then(async () => {
  await settings.load()
  // 把磁盘里的系统级偏好同步到 OS / 下载队列；失败只记日志，不能阻止启动。
  try {
    applyAutoLaunch(settings.get().system.autoLaunch)
  } catch (_) {}
  setMaxConcurrentDownloads(settings.get().downloads?.concurrency)
  // 旧版明文 Cookie/会话升级为 safeStorage 加密（失败则保持原样，不影响登录）
  // Electron 45 起 safeStorage 的同步 API 已弃用，46 会移除；先异步解密到内存，后续同步 read 不受影响
  try {
    await secureStore.init([
      dataFile('qq-cookie.txt'),
      dataFile('netease-cookie.txt'),
      dataFile('qishui-session.json'),
    ])
  } catch (_) {}
  installRefererOverride()
  installCsp(isDev)
  installPermissionPolicy()
  installAppProtocol(distDir)
  installLocalAudioProtocol(isAppUrl)
  wallpaper.register(() => mainWindowApi.get())
  mainWindowApi.createWindow()
  // 曲库监听先恢复登记目录；首次扫描在窗口 ready 后由渲染层主动触发一次，避免窗口还没订阅事件就丢第一批文件。
  libraryWatch
    .applyFolders(settings.get().libraryWatch?.folders || [])
    .catch((err) => console.warn('[library-watch] 启动监听失败:', err?.message || err))
  // LX 引擎默认启用：后台确保 CCNET 运行副本与星海脚本存在（缺失时才复制/下载一次），不初始化引擎、不请求星海接口。
  lxsource.warmup().then((result) => {
    if (process.env.XINGXING_LX_DEBUG === '1') console.info('[lx] engine warmup', result)
  })
  trayApi.createTray()
  trayApi.registerMediaKeys()
  setupAutoUpdate()
})
