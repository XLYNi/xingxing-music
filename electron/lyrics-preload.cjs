const { contextBridge, ipcRenderer } = require('electron')

/** @typedef {{ width?: number, height?: number, contentTop?: number }} LyricsSize */
/** @typedef {{ locked?: boolean, menuOpen?: boolean }} InteractionState */
/** @typedef {(data: unknown) => void} LyricsListener */

// 桌面歌词浮窗的安全 API
contextBridge.exposeInMainWorld('lyricsAPI', {
  // 返回取消订阅函数，避免监听器只注册不移除
  /** @param {LyricsListener} cb */
  onData: (cb) => {
    /** @param {import('electron').IpcRendererEvent} _e @param {unknown} data */
    const handler = (_e, data) => cb(data)
    ipcRenderer.on('desktop-lyrics-data', handler)
    return () => ipcRenderer.removeListener('desktop-lyrics-data', handler)
  },
  // 逐行进度：主进程 4 Hz 推送，只带 { index, progress }，不重复发整份歌词
  /** @param {LyricsListener} cb */
  onProgress: (cb) => {
    /** @param {import('electron').IpcRendererEvent} _e @param {unknown} data */
    const handler = (_e, data) => cb(data)
    ipcRenderer.on('desktop-lyrics-progress', handler)
    return () => ipcRenderer.removeListener('desktop-lyrics-progress', handler)
  },
  // 主进程轮询鼠标位置：over 控制条浮出，interactive 控制点击穿透
  /** @param {LyricsListener} cb */
  onHover: (cb) => {
    /** @param {import('electron').IpcRendererEvent} _e @param {unknown} data */
    const handler = (_e, data) => cb(data)
    ipcRenderer.on('desktop-lyrics-hover', handler)
    return () => ipcRenderer.removeListener('desktop-lyrics-hover', handler)
  },
  // 锁定/菜单状态要报给主进程做点击穿透命中，不能只留在页面里
  /** @param {InteractionState} state */
  setInteractionState: (state) =>
    ipcRenderer.send('desktop-lyrics-interaction', {
      locked: !!(state && state.locked),
      menuOpen: !!(state && state.menuOpen),
    }),
  /** @param {boolean} on */
  setPin: (on) => ipcRenderer.send('desktop-lyrics-pin', { on: !!on }),
  // 顶部拖动带：按下/松手只通知主进程，窗口位置由主进程跟随系统光标移动
  dragStart: () => ipcRenderer.send('desktop-lyrics-drag-start'),
  dragEnd: () => ipcRenderer.send('desktop-lyrics-drag-end'),
  // 尺寸按内容实测回报；宽高一起给，主进程负责夹工作区。旧调用只传数字时按高度处理。
  // contentTop 是歌词块（.pair / .empty）在窗口内的顶部偏移：锁定时顶部要给解锁胶囊留白，
  // 这个值会从 14 跳到 40；主进程拿它当“文字屏幕位置”的锚，切锁定就不会把字推下去。
  /** @param {number | LyricsSize} size */
  fit: (size) =>
    ipcRenderer.send(
      'desktop-lyrics-fit',
      typeof size === 'number'
        ? { height: size }
        : {
            width: size && size.width,
            height: size && size.height,
            contentTop: size && size.contentTop,
          },
    ),
  /** @param {string} cmd */
  command: (cmd) => ipcRenderer.send('desktop-lyrics-command', { cmd }),
  close: () => ipcRenderer.invoke('desktop-lyrics-close'),
  // 桌面歌词偏好与主窗设置页共用一份（存主进程 xx-app-settings.json）。
  getSettings: () => ipcRenderer.invoke('desktop-lyrics-prefs-get'),
  /** @param {Record<string, unknown>} patch */
  setSettings: (patch) => ipcRenderer.invoke('desktop-lyrics-prefs-set', { patch }),
  /** @param {LyricsListener} cb */
  onSettings: (cb) => {
    /** @param {import('electron').IpcRendererEvent} _e @param {unknown} prefs */
    const handler = (_e, prefs) => cb(prefs)
    ipcRenderer.on('desktop-lyrics-settings', handler)
    return () => ipcRenderer.removeListener('desktop-lyrics-settings', handler)
  },
})
