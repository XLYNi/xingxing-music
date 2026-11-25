const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('electronAPI', {
  // 转场用的背景纹理：一次抓整窗，给 GL 层当折射底图。失败返回 null，调用方退回无折射。
  captureStage: () => ipcRenderer.invoke('stage-capture'),
  openAudioFiles: () => ipcRenderer.invoke('open-audio-files'),
  // 封面 → data URL（主进程代理，绕开渲染进程的跨域限制，供 WebGL 当纹理用）
  imageDataUrl: (url) => ipcRenderer.invoke('image-data-url', url),
  openAudioFolder: () => ipcRenderer.invoke('open-audio-folder'),
  readAudioFile: (filePath) => ipcRenderer.invoke('read-audio-file', filePath),
  downloadTrack: (track) => ipcRenderer.invoke('download-track', track),
  revealInFolder: (filePath) => ipcRenderer.invoke('reveal-in-folder', filePath),
  openLyricFile: () => ipcRenderer.invoke('open-lyric-file'),
  qqSearch: (keyword, page, count) =>
    ipcRenderer.invoke('qq-search', { keyword, page, count }),
  qqPlayUrl: (mid) => ipcRenderer.invoke('qq-playurl', mid),
  qqLyric: (mid) => ipcRenderer.invoke('qq-lyric', mid),
  qqFavorite: (limit) => ipcRenderer.invoke('qq-favorite', limit),
  qqRecommend: (limit) => ipcRenderer.invoke('qq-recommend', limit),
  qqGuess: (pages, limit) => ipcRenderer.invoke('qq-guess', pages, limit),
  qqRadioTrack: (pages, limit) => ipcRenderer.invoke('qq-radio-track', pages, limit),
  qqHot: (limit) => ipcRenderer.invoke('qq-hot', limit),
  qqHasCookie: () => ipcRenderer.invoke('qq-has-cookie'),
  qqReloadCookie: () => ipcRenderer.invoke('qq-reload-cookie'),
  loginQrCreate: (type) => ipcRenderer.invoke('login-qr-create', type),
  loginQrCheck: () => ipcRenderer.invoke('login-qr-check'),
  loginLogout: () => ipcRenderer.invoke('login-logout'),
  loginStatus: () => ipcRenderer.invoke('login-status'),
  neteaseQrCreate: () => ipcRenderer.invoke('netease-qr-create'),
  neteaseQrCheck: () => ipcRenderer.invoke('netease-qr-check'),
  neteaseLogout: () => ipcRenderer.invoke('netease-logout'),
  neteaseStatus: () => ipcRenderer.invoke('netease-status'),
  neteaseSearch: (keyword, count) => ipcRenderer.invoke('netease-search', keyword, count),
  neteasePlayUrl: (id) => ipcRenderer.invoke('netease-playurl', id),
  neteaseLyric: (id) => ipcRenderer.invoke('netease-lyric', id),
  neteaseFavorite: (limit) => ipcRenderer.invoke('netease-favorite', limit),
  neteaseHeartbeat: (count) => ipcRenderer.invoke('netease-heartbeat', count),
  neteaseRoaming: (pulls) => ipcRenderer.invoke('netease-roaming', pulls),
  neteaseRadar: () => ipcRenderer.invoke('netease-radar'),
  qishuiQrCreate: () => ipcRenderer.invoke('qishui-qr-create'),
  qishuiQrCheck: () => ipcRenderer.invoke('qishui-qr-check'),
  qishuiLogout: () => ipcRenderer.invoke('qishui-logout'),
  qishuiStatus: () => ipcRenderer.invoke('qishui-status'),
  qishuiSearch: (keyword, count) => ipcRenderer.invoke('qishui-search', { keyword, count }),
  qishuiPlayUrl: (track) => ipcRenderer.invoke('qishui-playurl', track),
  qishuiLyric: (track) => ipcRenderer.invoke('qishui-lyric', track),
  qishuiLiked: () => ipcRenderer.invoke('qishui-liked'),
  qishuiRecent: (limit) => ipcRenderer.invoke('qishui-recent', limit),
  qishuiFeed: (pages) => ipcRenderer.invoke('qishui-feed', pages),
  qishuiSceneFeed: (count) => ipcRenderer.invoke('qishui-scene-feed', count),
  lxSearch: (keyword, platform, count, all) => ipcRenderer.invoke('lx-search', { keyword, platform, count, all }),
  lxPlayUrl: (track) => ipcRenderer.invoke('lx-playurl', track),
  lxLyric: (track) => ipcRenderer.invoke('lx-lyric', track),
  lxPlatforms: () => ipcRenderer.invoke('lx-platforms'),
  lxToplist: () => ipcRenderer.invoke('lx-toplist'),
  desktopLyricsOpen: () => ipcRenderer.send('desktop-lyrics-open'),
  desktopLyricsClose: () => ipcRenderer.send('desktop-lyrics-close'),
  desktopLyricsUpdate: (data) => ipcRenderer.send('desktop-lyrics-update', data),
  // P2-07：返回取消订阅函数
  // 审查修复：不要把 IPC event 透传给渲染层回调（event 上有 sender 等内部对象，
  // 结构化克隆也会让回调签名失真），只透传括号里给的参数。
  onDesktopLyricsHidden: (cb) => {
    const listener = (_e, ...args) => cb(...args)
    ipcRenderer.on('desktop-lyrics-hidden', listener)
    return () => ipcRenderer.removeListener('desktop-lyrics-hidden', listener)
  },
  minimize: () => ipcRenderer.send('window-minimize'),
  maximize: () => ipcRenderer.send('window-maximize'),
  close: () => ipcRenderer.send('window-close'),
  // 续播：队列/进度/音量/播放模式持久化
  loadPlaybackState: () => ipcRenderer.invoke('playback-state-load'),
  savePlaybackState: (state) => ipcRenderer.invoke('playback-state-save', state),
  // 自建歌单
  loadPlaylists: () => ipcRenderer.invoke('playlists-load'),
  savePlaylists: (data) => ipcRenderer.invoke('playlists-save', data),
  // 下载管理
  listDownloads: () => ipcRenderer.invoke('downloads-list'),
  openDownloadsDir: () => ipcRenderer.invoke('downloads-open-dir'),
  deleteDownload: (filePath) => ipcRenderer.invoke('downloads-delete', filePath),
  // 系统集成：托盘/媒体键/缩略图按钮 → 渲染层控制与状态同步
  sendMediaState: (state) => ipcRenderer.send('media-state', state),
  onMediaCommand: (cb) => {
    const fn = (_e, action) => cb(action)
    ipcRenderer.on('media-command', fn)
    return () => ipcRenderer.removeListener('media-command', fn)
  },
  getCloseAction: () => ipcRenderer.invoke('get-close-action'),
  setCloseAction: (action) => ipcRenderer.send('set-close-action', action),
  onCloseActionChanged: (cb) => {
    const fn = (_e, action) => cb(action)
    ipcRenderer.on('close-action-changed', fn)
    return () => ipcRenderer.removeListener('close-action-changed', fn)
  },
  // P2-11：主题 / 字号
  getUISettings: () => ipcRenderer.invoke('get-ui-settings'),
  setUISettings: (patch) => ipcRenderer.send('set-ui-settings', patch),
})
