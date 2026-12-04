/* 系统集成：开机自启与系统级播放热键。开发态不碰启动项，热键只使用带修饰键的组合。 */
const { app, globalShortcut } = require('electron')
const { errorMessage } = require('./lib/errors.cjs')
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
    return { ok: false, msg: errorMessage(err) || '开机自启设置失败' }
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
 * @param {() => import('electron').BrowserWindow | null} getMainWindow
 */
function applyGlobalShortcuts(enabled, getMainWindow) {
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
        const win = getMainWindow()
        if (win && !win.isDestroyed()) win.webContents.send('global-shortcut', action)
      })
      if (!ok) failed.push(action)
    } catch {
      failed.push(action)
    }
  }
  return { ok: failed.length === 0, enabled: true, failed }
}
module.exports = { applyAutoLaunch, applyGlobalShortcuts }
