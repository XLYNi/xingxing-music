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
  // G-04：鼠标是否落在顶部交互带；true=穿透下层，false=接收点击（拖动/关闭）
  setIgnoreMouse: (ignore) => ipcRenderer.send('lyrics-ignore-mouse', ignore),
})
