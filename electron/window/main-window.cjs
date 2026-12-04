/* 主窗口：窗口状态记忆、创建、外链/导航白名单、窗口控制 IPC。窗口对象只存在本模块；其它模块通过 getMainWindow/isMainContentSender 访问。 */
const { BrowserWindow, screen, shell } = require('electron')
const path = require('path')
const fs = require('fs')
const { dataFile } = require('../data-path.cjs')
const { writeFileAtomicAsync } = require('../lib/atomic-write.cjs')
const { themeBackground } = require('../store/settings.cjs')
const { errorMessage } = require('../lib/errors.cjs')

/* 外部链接只放行到已知音源官网；不再对任意 https 调 shell.openExternal。应用内本身没有 window.open 的入口，这里收紧不会影响现有交互。 */
const EXTERNAL_HOSTS = ['music.163.com', 'y.qq.com', 'music.qq.com', 'kuwo.cn', 'kugou.com', 'douyin.com']

// Windows 任务栏/Alt-Tab 用多尺寸 ICO，其他平台用 PNG。
const APP_ICON = path.join(__dirname, '..', 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png')

function isAllowedExternalUrl(/** @type {string} */ raw) {
  let u
  try {
    u = new URL(raw)
  } catch {
    return false
  }
  if (u.protocol !== 'https:') return false
  // 带 username/password 的 URL 可能伪装目标站点，一律拒绝
  if (u.username || u.password) return false
  const host = u.hostname.toLowerCase()
  return EXTERNAL_HOSTS.some((h) => host === h || host.endsWith('.' + h))
}

/**
 * @param {{
 *   isDev: boolean,
 *   preloadPath: string,
 *   distIndex: string,
 *   isAppUrl: (url: string) => boolean,
 *   isQuitting: () => boolean,
 *   getSettings: () => { theme: string, closeAction: string, system?: { minimizeToTray?: boolean } },
 * }} options
 */
/**
 * @param {{
 *   isDev: boolean,
 *   preloadPath: string,
 *   distIndex: string,
 *   isAppUrl: (url: string) => boolean,
 *   isQuitting: () => boolean,
 *   getSettings: () => { theme: string, closeAction: string, system?: { minimizeToTray?: boolean } },
 * }} options
 */
function createMainWindow({ isDev, preloadPath, distIndex, isAppUrl, isQuitting, getSettings }) {
  const WINDOW_STATE_FILE = dataFile('xx-window-state.json')
  /** @type {import('electron').BrowserWindow | null} */
  let mainWindow = null
  let windowCreating = false
  /** @type {NodeJS.Timeout | null} */
  let windowStateSaveTimer = null
  let windowStateVersion = 0
  /** @type {Promise<unknown>} */
  let windowStateWriteChain = Promise.resolve()

  /** @returns {{ x?: number, y?: number, width?: number, height?: number, maximized?: boolean } | null} */
  function readWindowState() {
    try {
      const s =
        /** @type {{ x?: number, y?: number, width?: number, height?: number, maximized?: boolean }} */ (
          JSON.parse(fs.readFileSync(WINDOW_STATE_FILE, 'utf8'))
        )
      const width = s.width
      const height = s.height
      if (Number.isFinite(width) && Number.isFinite(height) && Number(width) >= 820 && Number(height) >= 560)
        return s
    } catch {}
    return null
  }

  // resize/move 已在下方 debounce；真正的写盘也走异步队列，不再在拖拽/缩放时同步 fsync。版本号让旧快照在 rename 前主动让位，否则 500ms
  // 内连续两次保存可能由较慢的旧写覆盖新写。
  function saveWindowState() {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMinimized()) return windowStateWriteChain
    try {
      const b = mainWindow.getBounds()
      const text = JSON.stringify({
        x: b.x,
        y: b.y,
        width: b.width,
        height: b.height,
        maximized: mainWindow.isMaximized(),
      })
      const version = ++windowStateVersion
      windowStateWriteChain = windowStateWriteChain
        .catch(() => {})
        .then(() =>
          writeFileAtomicAsync(WINDOW_STATE_FILE, text, { canCommit: () => version === windowStateVersion }),
        )
        .catch((err) => {
          console.error('[星星Music] 窗口状态写入失败:', errorMessage(err))
          return false
        })
      return windowStateWriteChain
    } catch (err) {
      console.error('[星星Music] 窗口状态写入失败:', errorMessage(err))
      return Promise.resolve(false)
    }
  }

  function scheduleSaveWindowState() {
    if (windowStateSaveTimer) clearTimeout(windowStateSaveTimer)
    // 窗口关闭时清掉待执行定时器，避免销毁后还跑一次状态读取。
    windowStateSaveTimer = setTimeout(() => {
      windowStateSaveTimer = null
      void saveWindowState()
    }, 500)
  }

  function openExternalSafe(/** @type {string} */ raw) {
    if (!isAllowedExternalUrl(raw)) return
    try {
      Promise.resolve(shell.openExternal(raw)).catch(() => {})
    } catch {}
  }

  function createWindow() {
    // second-instance / 托盘点击可能并发进来，已有窗口只聚焦，不重复创建。
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.show()
      mainWindow.focus()
      return
    }
    if (windowCreating) return
    windowCreating = true
    try {
      const saved = readWindowState()
      /** @type {import('electron').BrowserWindowConstructorOptions} */
      const winOpts = {
        width: saved?.width || 1080,
        height: saved?.height || 720,
        minWidth: 820,
        minHeight: 560,
        frame: false, // 无边框，由 React 自绘标题栏
        icon: APP_ICON,
        backgroundColor: themeBackground(getSettings().theme), // 跟着主题走，深色下不再闪白/漏浅角
        webPreferences: {
          preload: preloadPath,
          contextIsolation: true,
          nodeIntegration: false,
          // 渲染进程关进 OS 沙箱：preload 只用到 electron 的 ipcRenderer/contextBridge，沙箱下照常工作；即使渲染层被 XSS，也拿不到 Node 的
          // fs/child_process。
          sandbox: true,
        },
      }
      // 恢复位置前先确认仍在某块显示器可见区域内，避免换屏/拔外接屏后窗口跑到屏幕外找不着。
      if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
        const sx = Number(saved.x)
        const sy = Number(saved.y)
        const inDisplay = screen.getAllDisplays().some((d) => {
          const a = d.workArea
          return sx >= a.x - 20 && sy >= a.y - 20 && sx < a.x + a.width && sy < a.y + a.height
        })
        if (inDisplay) {
          winOpts.x = sx
          winOpts.y = sy
        }
      }
      mainWindow = new BrowserWindow(winOpts)
      const win = mainWindow
      if (saved?.maximized) win.maximize()

      // 窗口尺寸/位置变化时节流记忆（resize/move 由下方 close 兜底）
      win.on('resize', scheduleSaveWindowState)
      win.on('move', scheduleSaveWindowState)
      win.on('maximize', () => {
        void saveWindowState()
        try {
          win.webContents.send('window-maximized', true)
        } catch {}
      })
      win.on('unmaximize', () => {
        void saveWindowState()
        try {
          win.webContents.send('window-maximized', false)
        } catch {}
      })

      // dev 下开发服务器没启动会白屏且无提示，这里给出明确的错误页与指引。
      // 只处理“真的连不上”：ERR_ABORTED(-3) 是 reload/HMR 打断上一次加载的正常结果，
      // 若一并接管，刷新渲染层会把自己跳成 data: 页（URL 丢掉 5173，CDP 巡检随即失联）。
      const devConnectErrors = new Set([-102, -105, -106, -118])
      win.webContents.on('did-fail-load', (_e, errorCode, errorDesc, validatedURL, isMainFrame) => {
        if (!isDev || isMainFrame === false) return
        if (!String(validatedURL || '').includes('127.0.0.1:5173')) return
        if (!devConnectErrors.has(errorCode)) return
        void win.loadURL(
          'data:text/html;charset=utf-8,' +
            encodeURIComponent(
              '<body style="font-family:Microsoft YaHei,sans-serif;background:#f7f7f5;color:#333;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;text-align:center">' +
                '<div><h2>星星Music</h2><p>未能连接开发服务器（' +
                errorCode +
                ' ' +
                errorDesc +
                '）</p>' +
                '<p>请改用 <code>npm start</code> 启动（会自动拉起 Vite），或先运行 <code>npm run dev</code> 再执行 <code>npm run electron</code>。</p></div></body>',
            ),
        )
      })
      if (isDev) {
        void win.loadURL('http://127.0.0.1:5173')
      } else {
        // 生产走 app:// 标准协议：file:// 的 null origin 会拦截 Vite 的 ES module 与 CSS。
        void win.loadURL(distIndex)
      }

      // 拦截外部导航与弹窗，只允许本地页面跳转到系统浏览器
      win.webContents.setWindowOpenHandler(({ url }) => {
        // 渲染层能 window.open 任意地址时，至少不允许 file:/javascript:/data: 与非加密 http
        openExternalSafe(url)
        return { action: 'deny' }
      })
      win.webContents.on('will-navigate', (event, url) => {
        // 只允许应用自己的入口文档；外部音源官网交给系统浏览器。
        if (isAppUrl(url)) return
        event.preventDefault()
        openExternalSafe(url)
      })

      // 关窗行为：'tray' 时隐藏到托盘而非销毁，程序继续在后台播放。
      win.on('close', (e) => {
        if (isQuitting()) return // 托盘"退出"走正常销毁
        if (getSettings().closeAction === 'tray') {
          e.preventDefault()
          void saveWindowState()
          win.hide()
        }
      })
      win.on('closed', () => {
        if (windowStateSaveTimer) clearTimeout(windowStateSaveTimer)
        windowStateSaveTimer = null
        mainWindow = null
      })
    } catch (err) {
      mainWindow = null
      throw err
    } finally {
      windowCreating = false
    }
  }

  // IPC 写状态通道只接受本应用自己的窗口：WebContents 相等比较不可伪造。
  // 再校验发送方必须是主 frame 且仍停在应用入口文档，挡掉同进程里的
  // 子 frame、被导航到第三方的页面以及未来新增的隐藏窗口。
  /** @param {import('electron').IpcMainEvent | import('electron').IpcMainInvokeEvent} event */
  function isMainContentSender(event) {
    const win = mainWindow
    if (!win || win.isDestroyed()) return false
    if (event?.sender !== win.webContents) return false
    const frame = event.senderFrame
    if (!frame || frame !== event.sender.mainFrame) return false
    try {
      return isAppUrl(frame.url)
    } catch {
      return false
    }
  }

  /** @param {import('electron').IpcMain} ipcMain */
  function registerWindowIpc(ipcMain) {
    const getWindow = () => {
      const w = mainWindow
      return w && !w.isDestroyed() ? w : null
    }
    ipcMain.on('window-minimize', (event) => {
      const win = getWindow()
      if (!win || !isMainContentSender(event)) return
      // 最小化到托盘：保留后台播放，和关窗收进托盘是两套独立开关。
      if (getSettings().system?.minimizeToTray === true) {
        void saveWindowState()
        win.hide()
      } else {
        win.minimize()
      }
    })
    ipcMain.on('window-maximize', (event) => {
      const win = getWindow()
      if (!win || !isMainContentSender(event)) return
      if (win.isMaximized()) win.unmaximize()
      else win.maximize()
    })
    ipcMain.on('window-close', (event) => {
      const win = getWindow()
      if (win && isMainContentSender(event)) win.close()
    })
    ipcMain.handle('window-is-maximized', () => !!getWindow()?.isMaximized())
  }

  return {
    createWindow,
    saveWindowState,
    scheduleSaveWindowState,
    isMainContentSender,
    registerWindowIpc,
    get: () => mainWindow,
  }
}

module.exports = { createMainWindow }
