const { app, BrowserWindow, ipcMain, dialog, session, shell, protocol, screen, Tray, Menu, nativeImage, globalShortcut, net } = require('electron')
const path = require('path')
const fs = require('fs')
const fsp = require('fs').promises
const { Readable } = require('stream')
const { dataFile } = require('./data-path.cjs')
const https = require('https')
const http = require('http')
const qqmusic = require('./qqmusic.cjs')
const login = require('./login.cjs')
const neteaseLogin = require('./netease-login.cjs')
const neteaseSource = require('./netease-source.cjs')
const lxsource = require('./lxsource.cjs')
const qishuiLogin = require('./qishui-login.cjs')
const qishuiSource = require('./qishui-source.cjs')

// P0-10 / S：兜底捕获未处理的 Promise 拒绝，避免第三方音源脚本异常导致进程告警/崩溃
process.on('unhandledRejection', (err) => {
  console.error('[星星music] 未处理的 Promise 拒绝:', err && (err.stack || err.message) || err)
})

const isDev = !app.isPackaged
/* 自定义协议要在 app ready 之前登记特权，否则 protocol.handle 拿到的 URL
   不会被当作标准 URL 解析，fetch/媒体元素的 Range 请求也走不通。 */
protocol.registerSchemesAsPrivileged([{
  scheme: 'local-audio',
  /* 不能设 standard:true：渲染层把整条 Windows 路径 encodeURIComponent 后拼在
     local-audio:/// 后面（%5C 是反斜杠），标准 URL 解析器会判成非法 URL，
     实测 new URL() 直接抛 Invalid URL、audio 变 error 4。保持不透明 scheme，
     媒体元素照旧能播，Range 仍由 protocol.handle 自己回。 */
  privileges: { secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
}])
// 状态文件一律原子写：先写 .tmp 再 rename，避免写到一半崩溃留下截断的 JSON
// （播放现场可达 600 KB+，直写有实打实的损坏窗口）
function writeFileAtomic(file, text) {
  const tmp = file + '.tmp'
  try {
    fs.writeFileSync(tmp, text, 'utf8')
    fs.renameSync(tmp, file)
    return true
  } catch (err) {
    try { fs.unlinkSync(tmp) } catch (_) {}
    console.error('[星星music] 状态文件写入失败:', file, err && err.message)
    return false
  }
}
let mainWindow
let appIsQuitting = false   // 托盘"退出"时置 true，让 window 'close' 事件不再拦截为隐藏
let tray = null             // 系统托盘
let trayPlaying = false     // 托盘菜单播放/暂停文案同步
let lastTrayTip = ''        // 最近一次设置的托盘提示（Electron Tray 没有 getToolTip）

// P2-08 / S-5：单实例锁——多开会共享同一份 Cookie/session 并互相覆盖，这里直接拒绝第二个实例
const gotLock = app.requestSingleInstanceLock()
// N-P2-12：未拿到锁必须立刻 return，否则第二个实例仍会继续注册 IPC / 协议 / 窗口，
// 与首个实例争抢同一份 Cookie/session，正是单实例锁要防的情况。
if (!gotLock) { app.quit(); return }
app.on('second-instance', () => {
  // 托盘模式下主窗口是 hidden（未销毁）：再次双击exe要把它显示出来，否则用户以为没反应。
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    if (!mainWindow.isVisible()) mainWindow.show()
    mainWindow.focus()
  } else if (!mainWindow) {
    createWindow()
  }
})

// ---------- 汽水 CDN 防盗链绕过 ----------
// 365yg.com / douyinpic.com 等字节 CDN 会校验 Referer：只放行 douyin 系来源，
// 从应用页面（http://localhost:5173 或 file://）发起的 audio/图片请求会因
// Referer 不匹配被 403，表现为 "Failed to load because no supported source was found"。
// 在请求发出前统一改写为 douyin 官方来源，dev / 打包环境都能正常播放。
const QISHUI_CDN_HOSTS = /365yg\.com|douyinpic\.com|byteimg\.com|bytedance\.com|ixigua\.com|snssdk\.com|zijieapi\.com|amemv\.com/
function installRefererOverride() {
  const ses = session.defaultSession
  if (!ses) return
  ses.webRequest.onBeforeSendHeaders(
    { urls: ['https://*/*', 'http://*/*'] },
    (details, callback) => {
      if (QISHUI_CDN_HOSTS.test(details.url)) {
        const headers = details.requestHeaders
        // 删除浏览器自动带上的 Origin / Referer，避免被 CDN 判为外部盗链
        for (const k of Object.keys(headers)) {
          const lk = k.toLowerCase()
          if (lk === 'referer' || lk === 'origin') delete headers[k]
        }
        headers['Referer'] = 'https://www.douyin.com/'
        callback({ requestHeaders: headers })
      } else {
        callback({ requestHeaders: details.requestHeaders })
      }
    }
  )
}

// ---------- 窗口状态记忆（大小 / 位置 / 最大化）----------
const WINDOW_STATE_FILE = dataFile('xx-window-state.json')
function readWindowState() {
  try {
    const s = JSON.parse(fs.readFileSync(WINDOW_STATE_FILE, 'utf8'))
    if (Number.isFinite(s.width) && Number.isFinite(s.height) && s.width >= 820 && s.height >= 560) return s
  } catch (_) {}
  return null
}
let windowStateSaveTimer = null
function saveWindowState() {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMinimized()) return
  try {
    const b = mainWindow.getBounds()
    writeFileAtomic(WINDOW_STATE_FILE, JSON.stringify({
      x: b.x, y: b.y, width: b.width, height: b.height, maximized: mainWindow.isMaximized(),
    }))
  } catch (err) { console.error('[星星music] 窗口状态写入失败:', err && err.message) }
}
function scheduleSaveWindowState() {
  clearTimeout(windowStateSaveTimer)
  windowStateSaveTimer = setTimeout(saveWindowState, 500)
}

// 注册 QQ 音乐音源 / 扫码登录 / 网易云扫码登录 / 落雪聚合音源 / 汽水音乐扫码登录+音源 IPC
qqmusic.register(ipcMain)
login.register(ipcMain)
neteaseLogin.register(ipcMain)
neteaseSource.register(ipcMain)
lxsource.register(ipcMain)
qishuiLogin.register(ipcMain)
qishuiSource.register(ipcMain)

function createWindow() {
  const saved = readWindowState()
  const winOpts = {
    width: saved?.width || 1080,
    height: saved?.height || 720,
    minWidth: 820,
    minHeight: 560,
    frame: false, // 无边框，由 React 自绘标题栏
    backgroundColor: themeBackground(appSettings.theme), // 跟着主题走，深色下不再闪白/漏浅角
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  }
  // 恢复位置前先确认仍在某块显示器可见区域内，避免换屏/拔外接屏后窗口跑到屏幕外找不着。
  if (Number.isFinite(saved?.x) && Number.isFinite(saved?.y)) {
    const inDisplay = screen.getAllDisplays().some((d) => {
      const a = d.workArea
      return saved.x >= a.x - 20 && saved.y >= a.y - 20 && saved.x < a.x + a.width && saved.y < a.y + a.height
    })
    if (inDisplay) { winOpts.x = saved.x; winOpts.y = saved.y }
  }
  mainWindow = new BrowserWindow(winOpts)
  if (saved?.maximized) mainWindow.maximize()

  // 窗口尺寸/位置变化时节流记忆（resize/move 由下方 close 兜底）
  mainWindow.on('resize', scheduleSaveWindowState)
  mainWindow.on('move', scheduleSaveWindowState)
  mainWindow.on('maximize', saveWindowState)
  mainWindow.on('unmaximize', saveWindowState)

  // P2-13：dev 下开发服务器没启动会白屏且无提示，这里给出明确的错误页与指引
  mainWindow.webContents.on('did-fail-load', (_e, errorCode, errorDesc, validatedURL) => {
    if (isDev && validatedURL.includes('127.0.0.1:5173')) {
      mainWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(
        '<body style="font-family:Microsoft YaHei,sans-serif;background:#f7f7f5;color:#333;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;text-align:center">' +
        '<div><h2>星星music</h2><p>未能连接开发服务器（' + errorCode + ' ' + errorDesc + '）</p>' +
        '<p>请改用 <code>npm start</code> 启动（会自动拉起 Vite），或先运行 <code>npm run dev</code> 再执行 <code>npm run electron</code>。</p></div></body>'
      ))
    }
  })
  if (isDev) {
    mainWindow.loadURL('http://127.0.0.1:5173')
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'))
  }

  // P2-10 / S-6：拦截外部导航与弹窗，只允许本地页面跳转到系统浏览器
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const allowed = isDev ? /^http:\/\/(localhost|127\.0\.0\.1):5173/.test(url) : url.startsWith('file://')
    if (!allowed) { event.preventDefault(); if (/^https?:\/\//i.test(url)) shell.openExternal(url) }
  })

  // 关窗行为：'tray' 时隐藏到托盘而非销毁，程序继续在后台播放。
  mainWindow.on('close', (e) => {
    if (appIsQuitting) return           // 托盘"退出"走正常销毁
    if (appSettings.closeAction === 'tray') {
      e.preventDefault()
      saveWindowState()
      mainWindow.hide()
    }
  })
  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

// P0-07 / P2-06 / S-4：本地音频用自定义协议按 Range 流式读取，
// 不再整文件读入主进程内存，也不再让渲染层传任意路径给 read-audio-file。
// 审查修复：只放行音频扩展名 —— 协议以前接受任意盘符路径，等于给渲染层一个"读任意文件"的口子。
const AUDIO_EXTS = new Set(['.mp3', '.m4a', '.flac', '.wav', '.ogg', '.aac', '.opus', '.wma', '.mp4', '.m4b', '.aiff', '.aif'])
const isAudioPath = (p) => AUDIO_EXTS.has(path.extname(String(p || '')).toLowerCase())

function installLocalAudioProtocol() {
  /* Electron 25 起 registerFileProtocol 已废弃（43 仍在但随时可能移除），
     改用 protocol.handle + 标准 Response。音频要能拖动定位，必须自己实现
     Range：Chromium 的媒体栈会先发 bytes=0- 试探，再按需发区间请求，
     一律回 200 整文件的话 seek 会退化成整段重下。 */
  const MIME = {
    '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.m4b': 'audio/mp4', '.mp4': 'audio/mp4',
    '.flac': 'audio/flac', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.opus': 'audio/ogg',
    '.aac': 'audio/aac', '.wma': 'audio/x-ms-wma', '.aiff': 'audio/aiff', '.aif': 'audio/aiff',
  }
  protocol.handle('local-audio', async (request) => {
    // 约定：渲染层用 encodeURIComponent 编码整条原始 Windows 路径后拼到 local-audio:/// 后。
    // 这里先去掉协议固定带的那个前导斜杠，再解码，避免把 UNC 的 \\ 当成多余斜杠抹掉。
    const raw = request.url.replace(/^local-audio:\/\//i, '').replace(/^\//, '')
    let rel
    try {
      rel = decodeURIComponent(raw)
    } catch (_) {
      // 旧格式 URL 含字面 %（如 "50% Off.mp3"）时 decodeURIComponent 抛
      // URIError，回退原始字符串，避免请求永不返回导致文件永久挂起。
      rel = raw
    }
    const file = path.normalize(rel)
    // 同时接受盘符绝对路径 (D:\...) 与 UNC/网络盘 (\\server\share\...)
    const isDrive = /^[A-Za-z]:[\\/]/.test(file)
    const isUnc = /^\\\\[^\\/]+[\\/][^\\/]+/.test(file)
    if (!isDrive && !isUnc) return new Response(null, { status: 403 })
    if (!isAudioPath(file)) return new Response(null, { status: 403 })

    let stat
    try {
      stat = await fsp.stat(file)
    } catch (_) {
      return new Response(null, { status: 404 })
    }
    if (!stat.isFile()) return new Response(null, { status: 404 })

    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream'
    const base = { 'Content-Type': type, 'Accept-Ranges': 'bytes' }
    const range = request.headers.get('range')
    const m = range && /^bytes=(\d*)-(\d*)$/.exec(range.trim())
    if (m && (m[1] || m[2])) {
      let start = m[1] ? Number(m[1]) : null
      let end = m[2] ? Number(m[2]) : null
      if (start == null) {                     // bytes=-N：末尾 N 字节
        const n = Math.min(end || 0, stat.size)
        start = Math.max(0, stat.size - n)
        end = stat.size - 1
      } else if (end == null || end >= stat.size) {
        end = stat.size - 1
      }
      if (start >= stat.size || start > end) {
        return new Response(null, { status: 416, headers: { ...base, 'Content-Range': `bytes */${stat.size}` } })
      }
      const stream = fs.createReadStream(file, { start, end })
      return new Response(Readable.toWeb(stream), {
        status: 206,
        headers: { ...base, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': String(end - start + 1) },
      })
    }
    return new Response(Readable.toWeb(fs.createReadStream(file)), {
      status: 200,
      headers: { ...base, 'Content-Length': String(stat.size) },
    })
  })
}

// P2-10 / S-6：给主窗口注入 CSP，限制脚本/连接来源
// 单一事实来源：与 index.html 的 meta 逐字一致（改一处必须同步另一处，见下方注释）
const CSP_POLICY =
  "default-src 'self'; " +
  "script-src 'self' 'unsafe-inline'; " +
  "style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob: https: http: file:; " +
  "media-src 'self' data: blob: local-audio: file: http: https:; " +
  "connect-src 'self' http: https: ws: wss:; " +
  "font-src 'self' data:; " +
  "object-src 'none'; base-uri 'self'; frame-src 'none'; worker-src 'self' blob:"
function installCsp() {
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    // M-16：只给主文档 HTML 注入 CSP。旧实现对所有响应（CDN 音频/JSON/图片）都加头，
    // 纯属无效开销且可能干扰第三方响应。index.html 已有 meta CSP，这里针对 dev 的 HTTP 文档补全。
    const ct = String((details.responseHeaders && (details.responseHeaders['content-type'] || details.responseHeaders['Content-Type']) || [''])[0])
    const isHtml = details.resourceType === 'mainFrame' || ct.includes('text/html')
    if (!isHtml) return callback({ responseHeaders: details.responseHeaders })
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        // media-src 必须同时放行 http / https：QQ 音乐 vkey 返回的 sip 是 http://aqqmusic.tc.qq.com，
        // 若只写 https 会覆盖 default-src 导致所有 QQ 音频被 CSP 拦截（表现为全部无法播放）。
        // 这份策略与 index.html 的 meta 逐字一致：多处策略按"交集"生效，header 再单独加
        // unsafe-eval 会被 meta 收回，只会制造"注释说一致、实际不一致"的假象。
        'Content-Security-Policy': [CSP_POLICY],
      },
    })
  })
}

/* 权限默认拒绝：这个播放器不需要摄像头/麦克风/定位/通知，任何页面（含远端音源）
   发起的权限请求一律不弹、不给。需要新增能力时在这里显式白名单，别放开默认。 */
function installPermissionPolicy() {
  const ses = session.defaultSession
  if (!ses) return
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
  ses.setPermissionCheckHandler(() => false)
}

app.whenReady().then(() => {
  installRefererOverride()
  installCsp()
  installPermissionPolicy()
  installLocalAudioProtocol()
  createWindow()
  createTray()
  registerMediaKeys()
})

// ---------- 系统集成：托盘 / 全局媒体键 / 任务栏缩略图 ----------
const ASSETS = path.join(__dirname, 'assets')
const TRAY_ICON = nativeImage.createFromPath(path.join(ASSETS, 'tray.png'))

// 关窗行为：'quit' 直接退出（默认，保持原状）| 'tray' 收进托盘。设置存磁盘。
const APP_SETTINGS_FILE = dataFile('xx-app-settings.json')
function readAppSettings() {
  try {
    const s = JSON.parse(fs.readFileSync(APP_SETTINGS_FILE, 'utf8'))
    return s && typeof s === 'object' ? s : {}
  } catch (_) { return {} }
}
function writeAppSettings(s) {
  writeFileAtomic(APP_SETTINGS_FILE, JSON.stringify(s))
}
let appSettings = readAppSettings()
if (appSettings.closeAction !== 'tray') appSettings.closeAction = 'quit'
// P2-11：主题（light/dark）与字号缩放（0.9/1/1.1/1.2）。读入时做白名单校验，防止坏值污染界面。
if (appSettings.theme !== 'dark' && appSettings.theme !== 'light') appSettings.theme = 'light'
if (![0.9, 1, 1.1, 1.2].includes(appSettings.fontScale)) appSettings.fontScale = 1
// 「降低透明度」：玻璃材质退化为实色（无障碍偏好，跨重启保持）
if (typeof appSettings.reduceTransparency !== 'boolean') appSettings.reduceTransparency = false

// 通知渲染层执行播放控制（托盘菜单 / 全局键 / 缩略图按钮共用一条通道）
function sendMediaCommand(action) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('media-command', action)
}

function createTray() {
  if (tray || process.platform === 'darwin') return
  try {
    tray = new Tray(TRAY_ICON.isEmpty() ? nativeImage.createFromDataURL('data:image/png;base64,iVBORw0KGgo=') : TRAY_ICON)
  } catch (_) { return }
  tray.setToolTip('星星music')
  refreshTrayMenu()
  refreshThumbar()   // 初始态也显示缩略图按钮，不必等第一次播放
  // 单击托盘图标：显示/隐藏主窗口
  tray.on('click', () => {
    if (!mainWindow || mainWindow.isDestroyed()) { createWindow(); return }
    if (mainWindow.isVisible()) { mainWindow.hide() }
    else { mainWindow.show(); mainWindow.focus() }
  })
}

function refreshTrayMenu() {
  if (!tray) return
  const tpl = [
    { label: '星星music', enabled: false },
    { type: 'separator' },
    { label: '显示 / 隐藏窗口', click: () => {
      if (!mainWindow || mainWindow.isDestroyed()) { createWindow(); return }
      if (mainWindow.isVisible()) mainWindow.hide()
      else { mainWindow.show(); mainWindow.focus() }
    } },
    { type: 'separator' },
    { label: '上一首', click: () => sendMediaCommand('prev') },
    { label: trayPlaying ? '暂停' : '播放', click: () => sendMediaCommand('toggle') },
    { label: '下一首', click: () => sendMediaCommand('next') },
    { type: 'separator' },
    { label: appSettings.closeAction === 'tray' ? '✓ 关窗收进托盘' : '关窗直接退出', click: () => {
      appSettings.closeAction = appSettings.closeAction === 'tray' ? 'quit' : 'tray'
      writeAppSettings(appSettings)
      refreshTrayMenu()
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('close-action-changed', appSettings.closeAction)
    } },
    { type: 'separator' },
    { label: '退出', click: () => quitApp() },
  ]
  try { tray.setContextMenu(Menu.buildFromTemplate(tpl)) } catch (_) {}
}

function quitApp() {
  appIsQuitting = true
  flushPlaybackState()
  saveWindowState()
  app.quit()
}

// 任务栏缩略图按钮（仅 Windows）
function refreshThumbar() {
  if (process.platform !== 'win32' || !mainWindow || mainWindow.isDestroyed()) return
  const icon = (name) => nativeImage.createFromPath(path.join(ASSETS, name + '.png'))
  try {
    mainWindow.setThumbarButtons([
      { tooltip: '上一首', icon: icon('prev'), click: () => sendMediaCommand('prev') },
      { tooltip: trayPlaying ? '暂停' : '播放', icon: icon(trayPlaying ? 'pause' : 'play'), click: () => sendMediaCommand('toggle') },
      { tooltip: '下一首', icon: icon('next'), click: () => sendMediaCommand('next') },
    ])
  } catch (err) { console.error('[星星music] 缩略图按钮设置失败:', err && err.message) }
}

// 全局媒体键：键盘播放/暂停、上一首、下一首。注册失败（被占用）时静默跳过。
function registerMediaKeys() {
  const bindings = [
    ['MediaPlayPause', 'toggle'],
    ['MediaTrackNext', 'next'],
    ['MediaTrackPrevious', 'prev'],
    ['MediaStop', 'pause'],
  ]
  for (const [accelerator, action] of bindings) {
    try {
      if (!globalShortcut.register(accelerator, () => sendMediaCommand(action))) {
        console.warn('[星星music] 媒体键被占用:', accelerator)
      }
    } catch (_) {}
  }
}

// 渲染层同步播放状态，用于托盘菜单/缩略图按钮的播放/暂停文案
ipcMain.on('media-state', (_e, state) => {
  const playing = !!state?.playing
  const title = String(state?.title || '')
  const tip = title ? `星星music · ${title}` : '星星music'
  if (playing === trayPlaying && lastTrayTip === tip) return
  trayPlaying = playing
  lastTrayTip = tip
  if (tray && !tray.isDestroyed()) tray.setToolTip(tip)
  refreshTrayMenu()
  refreshThumbar()
})
ipcMain.handle('get-close-action', async () => appSettings.closeAction)

/* 转场的折射底图。capturePage 在这台机器上偶发 UnknownVizError，
   所以带三次重试；三次都失败就返回 null —— 渲染层退回无折射的料面，
   转场照样能跑完，不会因为抓不到图就整段崩掉。 */
ipcMain.handle('stage-capture', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (!win) return null
  for (let i = 0; i < 3; i++) {
    try {
      const img = await win.webContents.capturePage()
      if (img && !img.isEmpty()) return img.toDataURL()
    } catch (err) {
      console.warn('[stage-capture] attempt', i + 1, 'failed:', err.message)
    }
    await new Promise((r) => setTimeout(r, 140))
  }
  return null
})
ipcMain.on('set-close-action', (_e, action) => {
  if (action !== 'tray' && action !== 'quit') return
  appSettings.closeAction = action
  writeAppSettings(appSettings)
  refreshTrayMenu()
})
// P2-11：主题 / 字号设置读写（与关窗行为共用 xx-app-settings.json）
ipcMain.handle('get-ui-settings', async () => ({ theme: appSettings.theme, fontScale: appSettings.fontScale, reduceTransparency: appSettings.reduceTransparency }))
// 窗口底色必须跟主题走：无边框窗口会在首帧、缩放、圆角处露出 backgroundColor，
// 固定用浅色 #f7f7f5 时深色主题就会闪白/漏出一块浅角。
function themeBackground(theme) {
  return theme === 'dark' ? '#191b28' : '#f7f7f5'
}
ipcMain.on('set-ui-settings', (_e, patch) => {
  if (!patch || typeof patch !== 'object') return
  if (patch.theme === 'dark' || patch.theme === 'light') {
    appSettings.theme = patch.theme
    try { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setBackgroundColor(themeBackground(patch.theme)) } catch (_) {}
    try { if (lyricsWindow && !lyricsWindow.isDestroyed()) lyricsWindow.setBackgroundColor('#00000000') } catch (_) {}
  }
  if ([0.9, 1, 1.1, 1.2].includes(patch.fontScale)) appSettings.fontScale = patch.fontScale
  if (typeof patch.reduceTransparency === 'boolean') appSettings.reduceTransparency = patch.reduceTransparency
  writeAppSettings(appSettings)
})

// ---------- 桌面歌词浮窗 ----------
const LYRICS_HANDLE_H = 22            // 顶部可拖动带高度（与 desktop-lyrics.html #handle 一致）
const LYRICS_POS_FILE = dataFile('lyrics-position.json')
let lyricsWindow = null
let lastLyricsData = null // P1-09：缓存最近一次歌词数据，窗口加载完成后补推，避免首帧空白
let lyricsHoverTimer = null // 主进程轮询穿透定时器
let lyricsInteractive = false // 当前是否处于"可交互"状态（命中顶部带）

function readLyricsPos() {
  try {
    const p = JSON.parse(fs.readFileSync(LYRICS_POS_FILE, 'utf8'))
    if (Number.isFinite(p.x) && Number.isFinite(p.y)) return p
  } catch (_) {}
  return null
}
let lyricsPosTimer = null
function writeLyricsPos() {
  if (!lyricsWindow || lyricsWindow.isDestroyed()) return
  const b = lyricsWindow.getBounds()
  writeFileAtomic(LYRICS_POS_FILE, JSON.stringify({ x: b.x, y: b.y }))
}
/* 'moved' 在拖动期间每帧都来，不能每帧写盘；200ms 合并一次，关闭前必须强制落一次
   （'close' 时窗口还活着，'closed' 时 getBounds 已经取不到）。 */
function saveLyricsPos(immediate) {
  if (immediate) {
    if (lyricsPosTimer) { clearTimeout(lyricsPosTimer); lyricsPosTimer = null }
    writeLyricsPos()
    return
  }
  if (lyricsPosTimer) return
  lyricsPosTimer = setTimeout(() => { lyricsPosTimer = null; writeLyricsPos() }, 200)
}

// L-01~L-03：桌面歌词"完全无法拖动"的修复——触发信号必须来自窗口之外。
// 穿透态下渲染层收不到 mousemove、拖动带是 -webkit-app-region:drag 也收不到 DOM 事件，
// 因此由主进程轮询鼠标屏幕坐标，命中顶部 22px 带时临时关闭穿透（可拖动/可点×），
// 移出则恢复穿透。drag 本身由 app-region 处理，已验证可用，无需改动。
function startLyricsHoverWatch() {
  stopLyricsHoverWatch()
  lyricsHoverTimer = setInterval(() => {
    if (!lyricsWindow || lyricsWindow.isDestroyed()) return stopLyricsHoverWatch()
    if (lyricsWindow.isMinimized()) return
    const b = lyricsWindow.getBounds()
    const pt = screen.getCursorScreenPoint()
    const inHandle = pt.x >= b.x && pt.x <= b.x + b.width && pt.y >= b.y && pt.y <= b.y + LYRICS_HANDLE_H
    if (inHandle !== lyricsInteractive) {
      lyricsInteractive = inHandle
      lyricsWindow.setIgnoreMouseEvents(!inHandle, { forward: true })
    }
  }, 80)
}
function stopLyricsHoverWatch() {
  if (lyricsHoverTimer) { clearInterval(lyricsHoverTimer); lyricsHoverTimer = null }
  lyricsInteractive = false
}

function createLyricsWindow() {
  if (lyricsWindow && !lyricsWindow.isDestroyed()) {
    lyricsWindow.show()
    startLyricsHoverWatch()
    return
  }
  // N16-05：默认落在主显示器工作区中上部（不贴边），并做 workArea 夹取，
  // 避免上次坐标来自已拔掉的副屏 / 负坐标导致歌词窗开到屏幕外找不着。
  const LYRICS_W = 560, LYRICS_H = 104
  const wa = screen.getPrimaryDisplay().workArea
  const saved = readLyricsPos()
  const rawX = Number.isFinite(saved?.x) ? saved.x : Math.round(wa.x + (wa.width - LYRICS_W) / 2)
  const rawY = Number.isFinite(saved?.y) ? saved.y : Math.round(wa.y + 80)
  const pos = {
    x: Math.min(Math.max(rawX, wa.x), wa.x + wa.width - LYRICS_W),
    y: Math.min(Math.max(rawY, wa.y), wa.y + wa.height - LYRICS_H),
  }
  lyricsWindow = new BrowserWindow({
    width: LYRICS_W,
    height: LYRICS_H,
    ...pos,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: true,
    minimizable: false,
    maximizable: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'lyrics-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  lyricsWindow.loadFile(path.join(__dirname, 'desktop-lyrics.html'))
  // P1-09：loadFile 是异步的，首次开启那一帧页面还没注册监听，直接在 open 时 send 会丢。
  // 等 did-finish-load 后把缓存数据补推一次，保证第一帧就有歌词。
  // 用 on 而不是 once：窗口重载（Ctrl+R / 崩溃恢复）后会再次触发，若不重推就是一片空白
  lyricsWindow.webContents.on('did-finish-load', () => {
    if (!lyricsWindow || lyricsWindow.isDestroyed()) return
    // N16-05：transparent+resizable+穿透切换的时序偶发把窗口高度压成一条（innerHeight 132 但窗口 ~37）。
    // 页面加载完成后显式校正内容尺寸，保证 128 CSS 高稳定生效。
    lyricsWindow.setContentSize(LYRICS_W, LYRICS_H)
    if (lastLyricsData) lyricsWindow.webContents.send('desktop-lyrics-data', lastLyricsData)
  })
  // 默认整窗穿透；命中顶部带由 startLyricsHoverWatch 轮询切换
  lyricsWindow.setIgnoreMouseEvents(true, { forward: true })
  lyricsWindow.setAlwaysOnTop(true, 'screen-saver')
  lyricsWindow.on('moved', () => saveLyricsPos())   // H-11：拖动期间合并写（200ms）
  lyricsWindow.on('close', () => saveLyricsPos(true)) // 关窗前窗口还活着，强制落一次
  lyricsWindow.on('closed', () => {
    stopLyricsHoverWatch()
    lyricsWindow = null
  })
  startLyricsHoverWatch()
}

ipcMain.on('desktop-lyrics-open', () => {
  createLyricsWindow()
})
ipcMain.on('desktop-lyrics-close', () => {
  // P0-03：必须 destroy 而非 hide——隐藏的窗口仍计入 window-all-closed，
  // 否则关掉主窗口后进程残留且无托盘入口，只能任务管理器结束。
  stopLyricsHoverWatch()
  if (lyricsWindow && !lyricsWindow.isDestroyed()) lyricsWindow.destroy()
  lyricsWindow = null
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('desktop-lyrics-hidden')
})
ipcMain.on('desktop-lyrics-update', (_e, data) => {
  lastLyricsData = data
  if (lyricsWindow && !lyricsWindow.isDestroyed()) {
    lyricsWindow.webContents.send('desktop-lyrics-data', data)
  }
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow()
})

// 窗口控制
ipcMain.on('window-minimize', () => mainWindow?.minimize())
ipcMain.on('window-maximize', () => {
  if (mainWindow?.isMaximized()) mainWindow.unmaximize()
  else mainWindow?.maximize()
})
ipcMain.on('window-close', () => mainWindow?.close())
// P0-03：主窗口关闭时一并销毁歌词浮窗，确保 window-all-closed 触发、进程正常退出
app.on('before-quit', () => {
  appIsQuitting = true
  flushPlaybackState()
  saveWindowState()
  stopLyricsHoverWatch()
  try { globalShortcut.unregisterAll() } catch (_) {}
  if (tray && !tray.isDestroyed()) tray.destroy()
  tray = null
  if (lyricsWindow && !lyricsWindow.isDestroyed()) lyricsWindow.destroy()
  lyricsWindow = null
})

// ---------- 续播状态持久化（队列 / 当前曲 / 进度 / 音量 / 播放模式）----------
// 用磁盘 JSON 而非 localStorage：加密/无痕场景下 localStorage 可能不可用，且文件便于跨实例读取。
const PLAYBACK_STATE_FILE = dataFile('xx-playback-state.json')
let playbackWriteTimer = null
let lastPlaybackState = null
function writePlaybackState(state) {
  writeFileAtomic(PLAYBACK_STATE_FILE, JSON.stringify(state))
}
ipcMain.handle('playback-state-load', async () => {
  try {
    const raw = await fsp.readFile(PLAYBACK_STATE_FILE, 'utf8')
    const data = JSON.parse(raw)
    return data && typeof data === 'object' ? data : null
  } catch (_) { return null }
})
ipcMain.handle('playback-state-save', async (_e, state) => {
  // 节流合并高频进度写入（渲染层进度每 250ms 变一次），800ms 内只落盘最后一次。
  lastPlaybackState = state
  clearTimeout(playbackWriteTimer)
  playbackWriteTimer = setTimeout(() => {
    writePlaybackState(state)
    playbackWriteTimer = null
  }, 800)
})
function flushPlaybackState() {
  if (playbackWriteTimer) {
    clearTimeout(playbackWriteTimer)
    playbackWriteTimer = null
    if (lastPlaybackState) writePlaybackState(lastPlaybackState)
  }
}

// ---------- 自建歌单持久化（整份 JSON，低频离散编辑）----------
const PLAYLISTS_FILE = dataFile('xx-playlists.json')
function writePlaylists(data) {
  writeFileAtomic(PLAYLISTS_FILE, JSON.stringify(data))
}
ipcMain.handle('playlists-load', async () => {
  try {
    const raw = await fsp.readFile(PLAYLISTS_FILE, 'utf8')
    const data = JSON.parse(raw)
    return Array.isArray(data) ? data : []
  } catch (_) { return [] }
})
ipcMain.handle('playlists-save', async (_e, data) => {
  if (!Array.isArray(data)) return
  writePlaylists(data)   // 歌单编辑是低频操作，直接写盘，无需节流
})

// N-P2-08：在系统文件管理器中显示已下载/本地文件
ipcMain.handle('reveal-in-folder', async (_e, filePath) => {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) return { ok: false }
  // 审查修复：只允许"确有其物"的路径，避免渲染层传任意路径把资源管理器当探测器
  try { if (!fs.existsSync(filePath)) return { ok: false } } catch (_) { return { ok: false } }
  try { shell.showItemInFolder(filePath); return { ok: true } } catch (_) { return { ok: false } }
})

// P2-13：选择并读取本地 .lrc / .txt 歌词文件（utf8，容错 BOM）
ipcMain.handle('open-lyric-file', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '选择本地歌词文件',
    properties: ['openFile'],
    filters: [{ name: '歌词文件', extensions: ['lrc', 'txt'] }],
  })
  if (result.canceled || !result.filePaths?.length) return { ok: false, canceled: true }
  const file = result.filePaths[0]
  try {
    let raw = await fsp.readFile(file, 'utf8')
    if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1) // 去 BOM
    return { ok: true, content: raw, name: path.basename(file) }
  } catch (err) {
    return { ok: false, msg: err?.message || '读取歌词失败' }
  }
})

// 选择本地音频文件
ipcMain.handle('open-audio-files', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '选择音乐文件',
    properties: ['openFile', 'multiSelections'],
    filters: [
      {
        name: '音频文件',
        extensions: ['mp3', 'wav', 'flac', 'm4a', 'aac', 'ogg', 'wma', 'opus'],
      },
    ],
  })
  if (result.canceled) return []
  return result.filePaths.map((filePath) => ({
    path: filePath,
    name: path.basename(filePath),
  }))
})

// 选择文件夹并递归读取音频文件
ipcMain.handle('open-audio-folder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '选择音乐文件夹',
    properties: ['openDirectory'],
  })
  if (result.canceled) return []
  const exts = new Set([
    '.mp3', '.wav', '.flac', '.m4a', '.aac', '.ogg', '.wma', '.opus',
  ])
  // P0-07：异步递归 + 深度上限 + realpath 去重防目录联接成环，避免大曲库同步阻塞主进程
  const found = []
  const MAX_DEPTH = 12
  const visited = new Set()
  const walk = async (dir, depth) => {
    if (depth > MAX_DEPTH) return
    let real
    try { real = await fsp.realpath(dir) } catch { return }
    if (visited.has(real)) return
    visited.add(real)
    let entries = []
    try { entries = await fsp.readdir(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) await walk(full, depth + 1)
      else if (exts.has(path.extname(entry.name).toLowerCase())) found.push({ path: full, name: entry.name })
    }
  }
  await walk(result.filePaths[0], 0)
  return found
})

// 兼容旧渲染层：保留整文件读取，但校验路径为绝对路径（S-4）并异步读取，避免同步阻塞
// 审查修复：加上音频扩展名白名单，避免这条老通道被当成"任意文件读取"用。
ipcMain.handle('read-audio-file', async (_event, filePath) => {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) throw new Error('非法文件路径')
  if (!isAudioPath(filePath)) throw new Error('不是音频文件')
  const data = await fsp.readFile(filePath)
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
})

// ---------- 液态玻璃：封面取回代理 ----------
// 音乐 CDN 的封面不返回 Access-Control-Allow-Origin，渲染进程里既不能当 WebGL 纹理，
// 也不能经 canvas 取像素。这里在主进程侧取一次，转成 data URL 交给渲染层使用（同源数据，
// 无跨域问题）。带内存缓存，避免拖动/切歌时重复下载。
const coverDataCache = new Map()
// 审查修复（SSRF）：渲染层传进来的 URL 会由主进程发起请求，落到内网就是一次任意内网探测。
// 这里直接按主机名字面拦掉回环/私网/链路本地；DNS 重绑定层面属于尽力而为。
const isPrivateHost = (hostname) => {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '')
  if (!h) return true
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h === '::1' || h === '::') return true
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (!m) return false
  const a = Number(m[1]); const b = Number(m[2])
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  return false
}
ipcMain.handle('image-data-url', async (_event, url) => {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return null
  try {
    if (isPrivateHost(new URL(url).hostname)) return null
  } catch { return null }
  if (coverDataCache.has(url)) return coverDataCache.get(url)
  try {
    // 不跟随重定向：首跳已校验过主机名，自动跟随会被 302 引到内网/本机地址（SSRF）
    const res = await net.fetch(url, { cache: 'force-cache', redirect: 'manual' })
    if (!res.ok || (res.status >= 300 && res.status < 400)) return null
    const type = (res.headers.get('content-type') || 'image/jpeg').split(';')[0]
    if (!type.startsWith('image/')) return null
    const buf = Buffer.from(await res.arrayBuffer())
    if (!buf.length || buf.length > 8 * 1024 * 1024) return null
    const dataUrl = `data:${type};base64,${buf.toString('base64')}`
    if (coverDataCache.size >= 32) coverDataCache.clear()
    coverDataCache.set(url, dataUrl)
    return dataUrl
  } catch {
    return null
  }
})

// ---------- U15：离线缓存——把在线曲目下载到本地曲库 ----------
// 按来源重新解析播放地址（带时效签名/登录态都在各音源模块内），再用正确的 Referer
// 跟随重定向下载到 userData/downloads，返回本地路径交给渲染层以本地曲目入列。
function safeFileName(name) {
  return String(name || 'audio').replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || 'audio'
}
function downloadTo(url, dest, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) return reject(new Error('重定向次数过多'))
    let u
    try { u = new URL(url) } catch (_) { return reject(new Error('无效的下载地址')) }
    const mod = u.protocol === 'https:' ? https : http
    const headers = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
    // 字节系 CDN 只放行 douyin 系 Referer；其余音源不带 Referer 反而更稳
    if (QISHUI_CDN_HOSTS.test(url)) headers.Referer = 'https://www.douyin.com/'
    const req = mod.get(u, { headers }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume()
        return downloadTo(new URL(res.headers.location, url).href, dest, redirects + 1).then(resolve, reject)
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('下载失败 HTTP ' + res.statusCode)) }
      // M-08：拦截"200 的 HTML 错误页"——不少音源防盗链会返回 200 text/html，
      // 旧逻辑照单全收存成 .m4a，用户得到打不开的假文件。
      const ct = String(res.headers['content-type'] || '').toLowerCase()
      if (ct.includes('text/html') || ct.includes('application/json')) {
        res.resume()
        return reject(new Error('下载地址返回了非音频内容（可能被防盗链拦截）'))
      }
      const expected = Number(res.headers['content-length'] || 0)
      const file = fsp.createWriteStream(dest)
      let received = 0
      let settled = false
      const fail = (e) => { if (settled) return; settled = true; file.destroy(); reject(e) }
      res.on('data', (chunk) => { received += chunk.length })
      res.on('aborted', () => fail(new Error('下载连接中断')))
      res.on('error', fail)
      file.on('finish', () => file.close(() => {
        if (settled) return
        settled = true
        // M-08：Content-Length 明示时校验完整性，防止半截文件被当成功入库
        if (expected > 0 && received < expected) return reject(new Error('下载不完整（' + received + '/' + expected + '）'))
        resolve({ finalUrl: u.href, contentType: ct })
      }))
      file.on('error', fail)
      res.pipe(file)
    })
    req.on('error', reject)
    req.setTimeout(30000, () => req.destroy(new Error('下载超时')))
  })
}
// N-P1-03：扩展名不能硬编码 .mp3——QQ/汽水实际多为 m4a。按最终下载地址路径、
// Content-Type、音源默认三级推断，避免下载后文件扩展名与实际编码不符。
function pickExt(finalUrl, contentType, source) {
  let ext = ''
  try {
    const m = new URL(finalUrl).pathname.match(/\.([a-zA-Z0-9]{2,5})$/)
    if (m) ext = '.' + m[1].toLowerCase()
  } catch (_) {}
  const known = ['.mp3', '.m4a', '.flac', '.wav', '.ogg', '.aac', '.opus', '.wma']
  if (!known.includes(ext)) {
    const ct = String(contentType || '').toLowerCase()
    if (ct.includes('flac')) ext = '.flac'
    else if (ct.includes('wav')) ext = '.wav'
    else if (ct.includes('ogg')) ext = '.ogg'
    else if (ct.includes('mp4') || ct.includes('m4a') || ct.includes('aac')) ext = '.m4a'
    else if (ct.includes('mpeg') || ct.includes('mp3')) ext = '.mp3'
    else ext = source === 'netease' ? '.mp3' : '.m4a'
  }
  return ext
}
ipcMain.handle('download-track', async (_event, track) => {
  if (!track || !track.source) throw new Error('曲目信息无效')
  let res
  if (track.source === 'qq') res = await qqmusic.getPlayUrl(track.mid)
  else if (track.source === 'netease') res = await neteaseSource.getPlayUrl(track.mid)
  else if (track.source === 'qishui') res = await qishuiSource.getPlayUrl(track)
  else if (track.source === 'lx') res = await lxsource.getPlayUrl(track)
  else throw new Error('该来源暂不支持下载')
  if (!res?.ok || !res.url) throw new Error(res?.msg || '无法获取下载地址')
  const dir = path.join(app.getPath('userData'), 'downloads')
  await fsp.mkdir(dir, { recursive: true })
  const base = safeFileName(track.title) + '-' + safeFileName(track.artist)
  const tmp = path.join(dir, base + '.part')
  let info
  try {
    info = await downloadTo(res.url, tmp)
  } catch (e) {
    // M-08：失败时删除 .part 残留，避免下载目录堆积半截文件
    try { await fsp.unlink(tmp) } catch (_) {}
    throw e
  }
  const ext = pickExt(info.finalUrl, info.contentType, track.source)
  /* 同名文件已存在时加序号，绝不覆盖用户之前的下载；序号全占满再退回时间戳。 */
  let dest = path.join(dir, base + ext)
  if (await fsp.stat(dest).catch(() => null)) {
    let moved = false
    for (let n = 2; n <= 99; n++) {
      const cand = path.join(dir, `${base} (${n})${ext}`)
      if (!(await fsp.stat(cand).catch(() => null))) { dest = cand; moved = true; break }
    }
    if (!moved) dest = path.join(dir, `${base}-${Date.now()}${ext}`)
  }
  await fsp.rename(tmp, dest)
  return { ok: true, path: dest, name: base + ext }
})

// 下载管理：列出已下载文件（排除 .part 残留）
ipcMain.handle('downloads-list', async () => {
  const dir = path.join(app.getPath('userData'), 'downloads')
  try {
    const names = await fsp.readdir(dir)
    const files = await Promise.all(names.filter((n) => !n.endsWith('.part')).map(async (n) => {
      try {
        const st = await fsp.stat(path.join(dir, n))
        if (!st.isFile()) return null
        return { name: n, path: path.join(dir, n), size: st.size, mtime: st.mtimeMs }
      } catch (_) { return null }
    }))
    return files.filter(Boolean).sort((a, b) => b.mtime - a.mtime)
  } catch (_) { return [] }
})
ipcMain.handle('downloads-open-dir', async () => {
  const dir = path.join(app.getPath('userData'), 'downloads')
  try {
    await fsp.mkdir(dir, { recursive: true })
    await shell.openPath(dir)
    return { ok: true }
  } catch (_) { return { ok: false } }
})
ipcMain.handle('downloads-delete', async (_e, filePath) => {
  const dir = path.join(app.getPath('userData'), 'downloads')
  if (typeof filePath !== 'string' || path.dirname(filePath) !== dir) return { ok: false }
  try { await fsp.unlink(filePath); return { ok: true } } catch (_) { return { ok: false } }
})



