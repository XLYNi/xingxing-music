const { contextBridge, ipcRenderer } = require('electron')

// 桌面歌词浮窗的安全 API
contextBridge.exposeInMainWorld('lyricsAPI', {
  // P2-07：返回取消订阅函数，避免监听器只注册不移除
  onData: (cb) => {
    const handler = (_e, data) => cb(data)
    ipcRenderer.on('desktop-lyrics-data', handler)
    return () => ipcRenderer.removeListener('desktop-lyrics-data', handler)
  },
  close: () => ipcRenderer.send('desktop-lyrics-close'),
})
