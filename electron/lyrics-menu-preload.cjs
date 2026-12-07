const { contextBridge, ipcRenderer } = require('electron')

/** @typedef {(prefs: unknown) => void} SettingsListener */

// 桌面歌词设置菜单浮窗的安全 API：只读写桌面歌词偏好、量尺寸、关自己。
contextBridge.exposeInMainWorld('lyricsMenuAPI', {
  getSettings: () => ipcRenderer.invoke('desktop-lyrics-prefs-get'),
  /** @param {Record<string, unknown>} patch */
  setSettings: (patch) => ipcRenderer.invoke('desktop-lyrics-prefs-set', { patch }),
  /** @param {SettingsListener} cb */
  onSettings: (cb) => {
    /** @param {import('electron').IpcRendererEvent} _e @param {unknown} prefs */
    const handler = (_e, prefs) => cb(prefs)
    ipcRenderer.on('desktop-lyrics-settings', handler)
    return () => ipcRenderer.removeListener('desktop-lyrics-settings', handler)
  },
  /** @param {{ width: number, height: number }} size */
  fit: (size) => ipcRenderer.send('desktop-lyrics-menu-fit', { width: size.width, height: size.height }),
  close: () => ipcRenderer.send('desktop-lyrics-menu-close'),
  closeLyrics: () => ipcRenderer.send('desktop-lyrics-menu-close-lyrics'),
})
