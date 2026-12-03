/* 系统托盘、任务栏缩略图按钮、全局媒体键。主窗口只通过 getter 访问；托盘菜单与设置模块的回写通过 main 里注入的回调衔接。 */
const { app, Menu, Tray, nativeImage, globalShortcut } = require('electron')
const path = require('path')

/**
 * @typedef {{ mediaKeys?: boolean, closeAction?: string }} TraySettingsPatch
 * @typedef {{
 *   assetsDir: string,
 *   getMainWindow: () => import('electron').BrowserWindow | null,
 *   createWindow: () => void,
 *   getSettings: () => { mediaKeys?: boolean, closeAction?: string },
 *   updateTraySettings?: (patch: TraySettingsPatch) => { ok?: boolean, msg?: string } | void | Promise<{ ok?: boolean, msg?: string } | void>,
 *   writeSettings: () => void,
 *   flushPlaybackState: () => void,
 *   saveWindowState: () => void,
 *   setQuitting: (value: boolean) => void,
 *   isMainContentSender: (event: import('electron').IpcMainEvent) => boolean,
 * }} TrayModuleOptions
 */
/** @param {TrayModuleOptions} options */
function createTrayModule({
  assetsDir,
  getMainWindow,
  createWindow,
  getSettings,
  updateTraySettings,
  writeSettings,
  flushPlaybackState,
  saveWindowState,
  setQuitting,
  isMainContentSender,
}) {
  const TRAY_ICON = nativeImage.createFromPath(path.join(assetsDir, 'tray@2x.png'))
  /** @type {import('electron').Tray | null} */
  let tray = null
  let trayPlaying = false // 托盘菜单播放/暂停文案同步
  let lastTrayTip = '' // 最近一次设置的托盘提示（Electron Tray 没有 getToolTip）
  /** @type {import('electron').MenuItemConstructorOptions[]} */
  let lastMenuTemplate = []
  /** @type {Set<string>} */
  const registeredMediaKeys = new Set()
  /** @type {Map<string, import('electron').NativeImage>} */
  const thumbIconCache = new Map()

  // 通知渲染层执行播放控制（托盘菜单 / 全局键 / 缩略图按钮共用一条通道）
  function sendMediaCommand(/** @type {string} */ action) {
    const win = getMainWindow()
    if (win && !win.isDestroyed()) win.webContents.send('media-command', action)
  }

  function thumbIcon(/** @type {string} */ name) {
    let icon = thumbIconCache.get(name)
    if (!icon) {
      icon = nativeImage.createFromPath(path.join(assetsDir, name + '.png'))
      thumbIconCache.set(name, icon)
    }
    return icon
  }

  function refreshThumbar() {
    const win = getMainWindow()
    if (process.platform !== 'win32' || !win || win.isDestroyed()) return
    const icon = thumbIcon
    try {
      win.setThumbarButtons([
        { tooltip: '上一首', icon: icon('prev'), click: () => sendMediaCommand('prev') },
        {
          tooltip: trayPlaying ? '暂停' : '播放',
          icon: icon(trayPlaying ? 'pause' : 'play'),
          click: () => sendMediaCommand('toggle'),
        },
        { tooltip: '下一首', icon: icon('next'), click: () => sendMediaCommand('next') },
      ])
    } catch (/** @type {any} */ err) {
      console.error('[星星Music] 缩略图按钮设置失败:', err instanceof Error ? err.message : String(err))
    }
  }

  // 全局媒体键：键盘播放/暂停、上一首、下一首。注册失败（被占用）时静默跳过。
  function unregisterMediaKeys() {
    // 只注销自己注册的媒体键，绝不 unregisterAll 清掉同进程其它模块的快捷键。
    for (const key of registeredMediaKeys) {
      try {
        globalShortcut.unregister(key)
      } catch {}
    }
    registeredMediaKeys.clear()
  }

  function registerMediaKeys() {
    // 全局媒体键是"抢占式"的：注册后系统里其它播放器的播放/暂停也会被转给本应用。
    // 默认关闭，仅在用户在托盘菜单里显式开启后注册（持久化到 appSettings.mediaKeys）。
    unregisterMediaKeys()
    if (getSettings().mediaKeys !== true) return
    /** @type {[string, string][]} */
    const bindings = [
      ['MediaPlayPause', 'toggle'],
      ['MediaTrackNext', 'next'],
      ['MediaTrackPrevious', 'prev'],
      ['MediaStop', 'pause'],
    ]
    for (const [accelerator, action] of bindings) {
      try {
        if (globalShortcut.register(accelerator, () => sendMediaCommand(action)))
          registeredMediaKeys.add(accelerator)
        else console.warn('[星星Music] 媒体键被占用:', accelerator)
      } catch {}
    }
  }

  function persistSettings() {
    try {
      writeSettings()
    } catch (/** @type {any} */ err) {
      console.error('[星星Music] 托盘设置写入失败:', err instanceof Error ? err.message : String(err))
    }
  }

  // 托盘不能直接改 settings 对象：统一交给设置模块校验、落盘、执行副作用并广播，
  // 否则设置页会读到旧值，媒体键也不会重新注册。
  function applyTrayPatch(/** @type {TraySettingsPatch} */ patch) {
    const fallback = () => {
      const settings = getSettings()
      if (patch.mediaKeys !== undefined) settings.mediaKeys = patch.mediaKeys
      if (patch.closeAction !== undefined) settings.closeAction = patch.closeAction
      persistSettings()
      registerMediaKeys()
      const win = getMainWindow()
      if (win && !win.isDestroyed()) {
        if (patch.mediaKeys !== undefined) win.webContents.send('media-keys-changed', settings.mediaKeys)
        if (patch.closeAction !== undefined)
          win.webContents.send('close-action-changed', settings.closeAction)
      }
      refreshMenu()
    }
    if (typeof updateTraySettings !== 'function') {
      fallback()
      return
    }
    Promise.resolve(updateTraySettings(patch))
      .then((/** @type {{ ok?: boolean, msg?: string } | void } */ res) => {
        // 写盘/副作用失败时恢复菜单勾选，不能显示“已开启”而实际没生效。
        refreshMenu()
        if (res && res.ok === false) console.error('[星星Music] 托盘设置保存失败:', res.msg)
      })
      .catch((err) => {
        refreshMenu()
        console.error('[星星Music] 托盘设置保存失败:', err instanceof Error ? err.message : String(err))
      })
  }

  function refreshMenu() {
    if (!tray) return
    const settings = getSettings()
    /** @type {import('electron').MenuItemConstructorOptions[]} */
    const tpl = [
      { label: '星星Music', enabled: false },
      { type: 'separator' },
      {
        label: '显示 / 隐藏窗口',
        click: () => {
          const win = getMainWindow()
          if (!win || win.isDestroyed()) {
            createWindow()
            return
          }
          if (win.isVisible()) win.hide()
          else {
            win.show()
            win.focus()
          }
        },
      },
      { type: 'separator' },
      { label: '上一首', click: () => sendMediaCommand('prev') },
      { label: trayPlaying ? '暂停' : '播放', click: () => sendMediaCommand('toggle') },
      { label: '下一首', click: () => sendMediaCommand('next') },
      { type: 'separator' },
      {
        label: (settings.mediaKeys === true ? '✓ ' : '') + '接管系统媒体键',
        click: () => {
          applyTrayPatch({ mediaKeys: settings.mediaKeys !== true })
        },
      },
      { type: 'separator' },
      // 两个互斥单选，别用一个"点一下切换"的标签：标签写「直接退出」时点下去却是收进托盘
      {
        label: '关窗收进托盘',
        type: 'radio',
        checked: settings.closeAction === 'tray',
        click: () => {
          applyTrayPatch({ closeAction: 'tray' })
        },
      },
      {
        label: '关窗直接退出',
        type: 'radio',
        checked: settings.closeAction !== 'tray',
        click: () => {
          applyTrayPatch({ closeAction: 'quit' })
        },
      },
      { type: 'separator' },
      { label: '退出', click: () => quitApp() },
    ]
    try {
      lastMenuTemplate = tpl
      tray.setContextMenu(Menu.buildFromTemplate(tpl))
    } catch {}
  }

  function quitApp() {
    setQuitting(true)
    flushPlaybackState()
    saveWindowState()
    app.quit()
  }

  function createTray() {
    if (tray || process.platform === 'darwin') return
    // 图标缺失时不要塞 8 字节无效 PNG 硬建托盘，直接放弃并留日志。
    if (TRAY_ICON.isEmpty()) {
      console.warn('[星星Music] 托盘图标缺失，跳过托盘创建')
      return
    }
    try {
      tray = new Tray(TRAY_ICON)
    } catch (/** @type {any} */ err) {
      console.error('[星星Music] 托盘创建失败:', err instanceof Error ? err.message : String(err))
      tray = null
      return
    }
    tray.setToolTip('星星Music')
    refreshMenu()
    refreshThumbar() // 初始态也显示缩略图按钮，不必等第一次播放
    // 单击托盘图标：显示/隐藏主窗口
    tray.on('click', () => {
      const win = getMainWindow()
      if (!win || win.isDestroyed()) {
        createWindow()
        return
      }
      if (win.isVisible()) {
        win.hide()
      } else {
        win.show()
        win.focus()
      }
    })
  }

  function register(/** @type {import('electron').IpcMain} */ ipcMain) {
    // 渲染层同步播放状态，用于托盘菜单/缩略图按钮的播放/暂停文案
    ipcMain.on('media-state', (event, payload) => {
      const state =
        payload && typeof payload === 'object'
          ? /** @type {{ state?: { playing?: boolean, title?: string } }} */ (payload).state
          : null
      if (!isMainContentSender(event)) return
      const playing = !!state?.playing
      const title = String(state?.title || '')
      const tip = title ? `星星Music · ${title}` : '星星Music'
      const playingChanged = playing !== trayPlaying
      if (!playingChanged && lastTrayTip === tip) return
      trayPlaying = playing
      lastTrayTip = tip
      if (tray && !tray.isDestroyed()) tray.setToolTip(tip)
      // 托盘菜单与任务栏按钮只随"播放/暂停"变；换歌只更新 tooltip，不再每次重建原生菜单。
      if (playingChanged) {
        refreshMenu()
        refreshThumbar()
      }
    })
  }

  function isReady() {
    return !!tray && !tray.isDestroyed()
  }

  // 冒烟只读入口：不把原生 Menu/Tray 对象暴露给渲染层，只给标签与受控点击。
  function getMenuLabels() {
    return lastMenuTemplate.map((item) => item.label).filter(Boolean)
  }

  function clickMenuLabel(/** @type {string} */ label) {
    const item = lastMenuTemplate.find((entry) => entry.label === label)
    if (!item || typeof item.click !== 'function') return false
    const click = /** @type {() => void} */ (/** @type {unknown} */ (item.click))
    click()
    return true
  }

  function destroy() {
    unregisterMediaKeys()
    if (tray && !tray.isDestroyed()) tray.destroy()
    tray = null
  }

  return {
    register,
    createTray,
    refreshMenu,
    refreshThumbar,
    registerMediaKeys,
    unregisterMediaKeys,
    quitApp,
    isReady,
    getMenuLabels,
    clickMenuLabel,
    destroy,
  }
}

module.exports = { createTrayModule }
