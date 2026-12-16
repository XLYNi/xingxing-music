/*
 * 预加载脚本：通过 contextBridge 暴露受控的 renderer API。
 * 只转发白名单 IPC 通道，不向页面暴露 Node 或 ipcRenderer 本体。
 */
const { contextBridge, ipcRenderer, webUtils } = require('electron')

// 同一 channel + 同一回调只注册一次；用引用计数让多个订阅者各自
// 清理时不会把别人的监听一起摘掉。返回的清理函数是幂等的。
const subscriptions = new Map()
/**
 * @template {unknown[]} Args
 * @param {string} channel
 * @param {(...args: Args) => void} cb
 * @returns {() => void}
 */
function subscribe(channel, cb) {
  if (typeof cb !== 'function') return () => {}
  let channelMap = subscriptions.get(channel)
  if (!channelMap) {
    channelMap = new Map()
    subscriptions.set(channel, channelMap)
  }
  const existing = channelMap.get(cb)
  if (existing) {
    existing.refs += 1
    let active = true
    return () => {
      if (!active) return
      active = false
      existing.refs -= 1
      if (existing.refs > 0) return
      ipcRenderer.removeListener(channel, existing.listener)
      channelMap.delete(cb)
      if (!channelMap.size && subscriptions.get(channel) === channelMap) subscriptions.delete(channel)
    }
  }
  /** @param {import('electron').IpcRendererEvent} _e @param {...unknown} args */
  const listener = (_e, ...args) => cb(.../** @type {Args} */ (args))
  const entry = { listener, refs: 1 }
  channelMap.set(cb, entry)
  ipcRenderer.on(channel, listener)
  let active = true
  return () => {
    if (!active) return
    active = false
    entry.refs -= 1
    if (entry.refs > 0) return
    ipcRenderer.removeListener(channel, listener)
    channelMap.delete(cb)
    if (!channelMap.size && subscriptions.get(channel) === channelMap) subscriptions.delete(channel)
  }
}

/*
 * 不再把 70 多个能力平铺到 window.electronAPI。主窗只拿到按用途分组的命名空间；删除文件、覆盖写盘、同步落盘这类高危能力
 * 单独收进 danger，便于后续按窗口裁剪与二次确认。渲染层需要的扁平视图由
 * src/lib/trackUtils.js 的 ElectronAPI 适配，调用点无需逐个改。
 */
/** @type {import('../src/types/electronApi').LibraryApi} */
const library = {
  openAudioFiles: () => ipcRenderer.invoke('open-audio-files'),
  // 拖放拿到的 File 对象没有真实路径，只有 preload 里的 webUtils 能换算。路径不经过渲染层回传，
  // 渲染层无法直接构造任意路径去换 local-audio 白名单（XSS 也拿不到任意本地音频）。
  parseAudioFiles: (files) => {
    const list = Array.isArray(files) ? files : []
    /** @type {string[]} */
    const paths = []
    for (const file of list.slice(0, 500)) {
      try {
        const filePath = webUtils.getPathForFile(file)
        if (filePath) paths.push(filePath)
      } catch {}
    }
    if (!paths.length) return Promise.resolve([])
    return ipcRenderer.invoke('parse-audio-paths', { paths })
  },
  imageDataUrl: (url) => ipcRenderer.invoke('image-data-url', { url }),
  openAudioFolder: () => ipcRenderer.invoke('open-audio-folder'),
  openLyricFile: () => ipcRenderer.invoke('open-lyric-file'),
  revealInFolder: (filePath) => ipcRenderer.invoke('reveal-in-folder', { filePath }),
  wallpaperPickDynamic: () => ipcRenderer.invoke('wallpaper-pick-dynamic'),
  wallpaperScanWe: (opts) => ipcRenderer.invoke('wallpaper-scan-we', { opts }),
  wallpaperPickWeFolder: () => ipcRenderer.invoke('wallpaper-pick-we-folder'),
  wallpaperPruneAssets: (activeIds) => ipcRenderer.invoke('wallpaper-prune-assets', { activeIds }),
  chooseLibraryWatchFolder: () => ipcRenderer.invoke('library-watch-choose'),
  retryLibraryWatch: (force) => ipcRenderer.invoke('library-watch-retry', { force }),
  onLibraryWatchFiles: (cb) => subscribe('library-watch-files', cb),
  onLibraryWatchStatus: (cb) => subscribe('library-watch-status', cb),
  onAudioScanProgress: (cb) => subscribe('audio-scan-progress', cb),
}

/** @type {import('../src/types/electronApi').DownloadsApi} */
const downloads = {
  downloadTrack: (track, quality, clientKey) =>
    ipcRenderer.invoke('download-track', { track, quality, clientKey }),
  cancelDownload: (id) => ipcRenderer.invoke('download-cancel', { id }),
  listDownloads: () => ipcRenderer.invoke('downloads-list'),
  openDownloadsDir: () => ipcRenderer.invoke('downloads-open-dir'),
  chooseDownloadsDir: () => ipcRenderer.invoke('downloads-choose-dir'),
  onDownloadProgress: (cb) => subscribe('download-progress', cb),
}

// 音乐缓存：渲染层只传曲目/音质/取流地址，目录和空间计算全在主进程。
/** @type {import('../src/types/electronApi').CacheApi} */
const cache = {
  getCachedAudio: (track, quality) => ipcRenderer.invoke('audio-cache-get', { track, quality }),
  putAudioCache: (track, quality, url) => ipcRenderer.invoke('audio-cache-put', { track, quality, url }),
  invalidateCachedAudio: (track, quality) => ipcRenderer.invoke('audio-cache-invalidate', { track, quality }),
  getAudioCacheInfo: () => ipcRenderer.invoke('audio-cache-info'),
  listAudioCache: (limit) => ipcRenderer.invoke('audio-cache-list', { limit }),
  removeCachedAudio: (key) => ipcRenderer.invoke('audio-cache-remove', { key }),
  clearAudioCache: () => ipcRenderer.invoke('audio-cache-clear'),
  openAudioCacheDir: () => ipcRenderer.invoke('audio-cache-open'),
  chooseAudioCacheDir: () => ipcRenderer.invoke('audio-cache-choose-dir'),
  resetAudioCacheDir: () => ipcRenderer.invoke('audio-cache-reset-dir'),
  onAudioCacheChanged: (cb) => subscribe('audio-cache-changed', cb),
}

// 媒体能力探测：主进程只看响应头，渲染层用它决定 Web Audio 是否安全接管在线源。
/** @type {import('../src/types/electronApi').MediaApi} */
const media = {
  checkMediaCors: (url) => ipcRenderer.invoke('media-cors-check', { url }),
}

/** @type {import('../src/types/electronApi').SearchNamespaceApi} */
const search = {
  // 只发不等结果：取消是控制信号，失败也不该阻塞渲染层。
  cancel: (sessionId) => ipcRenderer.send('search-cancel', { sessionId }),
}

/** @type {import('../src/types/electronApi').SourcesApi} */
const sources = {
  qq: {
    qqSearch: (keyword, page, count, sessionId) =>
      ipcRenderer.invoke('qq-search', { keyword, page, count, sessionId }),
    qqSuggest: (keyword) => ipcRenderer.invoke('qq-suggest', { keyword }),
    qqPlayUrl: (mid, quality) => ipcRenderer.invoke('qq-playurl', { mid, quality }),
    qqLyric: (mid) => ipcRenderer.invoke('qq-lyric', { mid }),
    qqQrc: (opts) => ipcRenderer.invoke('qq-qrc', { opts }),
    qqFavorite: (limit, start) => ipcRenderer.invoke('qq-favorite', { limit, start }),
    qqGuess: (pages, limit, startPage, excludeMids) =>
      ipcRenderer.invoke('qq-guess', { pages, limit, startPage, excludeMids }),
    qqRadioTrack: (pages, limit, startPage, excludeMids) =>
      ipcRenderer.invoke('qq-radio-track', { pages, limit, startPage, excludeMids }),
    qqHot: (limit) => ipcRenderer.invoke('qq-hot', { limit }),
  },
  netease: {
    neteaseQrCreate: () => ipcRenderer.invoke('netease-qr-create'),
    neteaseQrCheck: (sessionId) => ipcRenderer.invoke('netease-qr-check', { sessionId }),
    neteaseLogout: () => ipcRenderer.invoke('netease-logout'),
    neteaseStatus: () => ipcRenderer.invoke('netease-status'),
    neteaseSearch: (keyword, count, offset, sessionId) =>
      ipcRenderer.invoke('netease-search', { keyword, count, offset, sessionId }),
    neteaseSuggest: (keyword) => ipcRenderer.invoke('netease-suggest', { keyword }),
    neteasePlayUrl: (id, quality) => ipcRenderer.invoke('netease-playurl', { id, quality }),
    neteaseLyric: (id) => ipcRenderer.invoke('netease-lyric', { id }),
    neteaseFavorite: (limit) => ipcRenderer.invoke('netease-favorite', { limit }),
    neteaseHeartbeat: (count, seedId) => ipcRenderer.invoke('netease-heartbeat', { count, seedId }),
    neteaseRoaming: (pulls, excludeIds) => ipcRenderer.invoke('netease-roaming', { pulls, excludeIds }),
    neteaseRadar: () => ipcRenderer.invoke('netease-radar'),
  },
  qishui: {
    qishuiQrCreate: () => ipcRenderer.invoke('qishui-qr-create'),
    qishuiQrCheck: (sessionId) => ipcRenderer.invoke('qishui-qr-check', { sessionId }),
    qishuiLogout: () => ipcRenderer.invoke('qishui-logout'),
    qishuiStatus: () => ipcRenderer.invoke('qishui-status'),
    qishuiSearch: (keyword, count, offset, sessionId) =>
      ipcRenderer.invoke('qishui-search', { keyword, count, offset, sessionId }),
    qishuiSuggest: (keyword) => ipcRenderer.invoke('qishui-suggest', { keyword }),
    qishuiPlayUrl: (track, quality) => ipcRenderer.invoke('qishui-playurl', { track, quality }),
    qishuiLyric: (track) => ipcRenderer.invoke('qishui-lyric', { track }),
    qishuiLiked: () => ipcRenderer.invoke('qishui-liked'),
    qishuiRecent: (limit) => ipcRenderer.invoke('qishui-recent', { limit }),
    qishuiFeed: (playedMids, isFirst) => ipcRenderer.invoke('qishui-feed', { playedMids, isFirst }),
    qishuiSceneFeed: (playedMids, isFirst, sceneModeId) =>
      ipcRenderer.invoke('qishui-scene-feed', { playedMids, isFirst, sceneModeId }),
    qishuiDislike: (id) => ipcRenderer.invoke('qishui-dislike', { id }),
  },
  lx: {
    lxSearch: (keyword, platform, count, all, page, sessionId) =>
      ipcRenderer.invoke('lx-search', { keyword, platform, count, all, page, sessionId }),
    lxSuggest: (keyword) => ipcRenderer.invoke('lx-suggest', { keyword }),
    lxPlayUrl: (track, quality) => ipcRenderer.invoke('lx-playurl', { track, quality }),
    lxLyric: (track) => ipcRenderer.invoke('lx-lyric', { track }),
    lxToplist: () => ipcRenderer.invoke('lx-toplist'),
    // 首屏第二段：酷我搜索热度聚合榜，官方榜单渲染后再拉，不阻塞首卡
    lxToplistKw: () => ipcRenderer.invoke('lx-toplist', { group: 'kw' }),
    // 只读酷我快照：有快照时立刻补到 28 张，不必等主题歌单/热度推荐加载完
    lxToplistKwPeek: () => ipcRenderer.invoke('lx-toplist', { group: 'kw-peek' }),
    lxCheckUpdates: () => ipcRenderer.invoke('lx-check-updates'),
    lxListCustomEngines: () => ipcRenderer.invoke('lx-custom-engines-list'),
    lxImportCustomEngine: () => ipcRenderer.invoke('lx-custom-engine-import'),
    lxSetCustomEngineEnabled: (id, enabled) =>
      ipcRenderer.invoke('lx-custom-engine-set-enabled', { id, enabled }),
    lxRemoveCustomEngine: (id) => ipcRenderer.invoke('lx-custom-engine-remove', { id }),
  },
}

/** @type {import('../src/types/electronApi').AuthApi} */
const auth = {
  loginQrCreate: (type) => ipcRenderer.invoke('login-qr-create', { type }),
  loginQrCheck: (sessionId) => ipcRenderer.invoke('login-qr-check', { sessionId }),
  loginLogout: () => ipcRenderer.invoke('login-logout'),
  loginStatus: () => ipcRenderer.invoke('login-status'),
}

/** @type {import('../src/types/electronApi').PlaybackApi} */
const playback = {
  loadPlaybackState: () => ipcRenderer.invoke('playback-state-load'),
  savePlaybackState: (state) => ipcRenderer.invoke('playback-state-save', { state }),
  // 音质菜单每档的文件大小：主进程按档位取播放地址后 HEAD 一次，结果带缓存。
  // 只透传三个字段，别把整个 track 对象以外的杂物带进 IPC。
  audioQualitySizes: (payload) =>
    ipcRenderer.invoke('audio-quality-sizes', {
      source: payload?.source,
      track: payload?.track,
      qualities: payload?.qualities,
    }),
  sendMediaState: (state) => ipcRenderer.send('media-state', { state }),
  onMediaCommand: (cb) => subscribe('media-command', cb),
}

/** @type {import('../src/types/electronApi').LyricsNamespaceApi} */
const lyrics = {
  open: () => ipcRenderer.invoke('desktop-lyrics-open'),
  isOpen: () => ipcRenderer.invoke('desktop-lyrics-is-open'),
  close: () => ipcRenderer.invoke('desktop-lyrics-close'),
  update: (data) => ipcRenderer.send('desktop-lyrics-update', { data }),
  progress: (data) => ipcRenderer.send('desktop-lyrics-progress', { data }),
  // 审查修复：不要把 IPC event 透传给渲染层回调（event 上有 sender 等内部对象，结构化克隆也会让回调签名失真），只透传括号里给的参数。
  onHidden: (cb) => subscribe('desktop-lyrics-hidden', cb),
  onCommand: (cb) => subscribe('desktop-lyrics-command', cb),
  // 桌面歌词偏好：与浮窗共用主进程里的同一份设置，浮窗里改字号/锁定也会广播回这里。
  getSettings: () => ipcRenderer.invoke('desktop-lyrics-prefs-get'),
  setSettings: (patch) => ipcRenderer.invoke('desktop-lyrics-prefs-set', { patch }),
  onSettings: (cb) => subscribe('lyrics-settings-changed', cb),
}

/** @type {import('../src/types/electronApi').WindowRawApi} */
const windowApi = {
  minimize: () => ipcRenderer.send('window-minimize'),
  maximize: () => ipcRenderer.send('window-maximize'),
  isMaximized: () => ipcRenderer.invoke('window-is-maximized'),
  onMaximized: (cb) => subscribe('window-maximized', (/** @type {unknown} */ v) => cb(!!v)),
  close: () => ipcRenderer.send('window-close'),
}

/** @type {import('../src/types/electronApi').DataApi} */
const data = {
  loadPlaylists: () => ipcRenderer.invoke('playlists-load'),
  loadLocalLibrary: () => ipcRenderer.invoke('local-library-load'),
}

/** @type {import('../src/types/electronApi').SettingsApi} */
const settings = {
  getCloseAction: () => ipcRenderer.invoke('get-close-action'),
  setCloseAction: (action) => ipcRenderer.invoke('set-close-action', { action }),
  onCloseActionChanged: (cb) => subscribe('close-action-changed', cb),
  onMediaKeysChanged: (cb) => subscribe('media-keys-changed', cb),
  getUISettings: () => ipcRenderer.invoke('get-ui-settings'),
  setUISettings: (patch) => ipcRenderer.invoke('set-ui-settings', { patch }),
  resetUISettings: () => ipcRenderer.invoke('reset-ui-settings'),
  getAppInfo: () => ipcRenderer.invoke('app-get-info'),
  getAppUpdateStatus: () => ipcRenderer.invoke('app-get-update-status'),
  checkAppUpdate: () => ipcRenderer.invoke('app-check-update'),
  downloadAppUpdate: () => ipcRenderer.invoke('app-download-update'),
  installAppUpdate: () => ipcRenderer.invoke('app-install-update'),
  onAppUpdateStatus: (cb) => subscribe('app-update-status', cb),
  checkUpdateManifest: () => ipcRenderer.invoke('app-check-manifest'),
  openManualUpdate: () => ipcRenderer.invoke('app-open-manual-update'),
  openDataDir: () => ipcRenderer.invoke('app-open-data-dir'),
  exportBackup: () => ipcRenderer.invoke('app-export-backup'),
  importBackup: () => ipcRenderer.invoke('app-import-backup'),
  relaunch: () => ipcRenderer.invoke('app-relaunch'),
  onGlobalShortcut: (cb) => subscribe('global-shortcut', cb),
  clearAppCache: () => ipcRenderer.invoke('app-clear-cache'),
}

/* 高危写入：删除下载、整份歌单/曲库覆盖、关窗同步落盘。主进程侧各自已有路径与形状校验；这里先按命名空间隔离，后续可接二次确认。 */
/** @type {import('../src/types/electronApi').DangerApi} */
const danger = {
  deleteDownload: (filePath) => ipcRenderer.invoke('downloads-delete', { filePath }),
  savePlaylists: (payload) => ipcRenderer.invoke('playlists-save', { data: payload }),
  // beforeunload 里异步 invoke 来不及完成：与 playback-state-save-now 一样走同步通道，主进程只把最新歌单收进内存并让旧异步写让位。
  savePlaylistsNow: (payload) => ipcRenderer.sendSync('playlists-save-now', { data: payload }),
  saveLocalLibrary: (payload) => ipcRenderer.invoke('local-library-save', { data: payload }),
  savePlaybackStateNow: (state) => ipcRenderer.sendSync('playback-state-save-now', { state }),
}

contextBridge.exposeInMainWorld('electronAPI', {
  library,
  downloads,
  cache,
  media,
  sources,
  search,
  auth,
  playback,
  lyrics,
  window: windowApi,
  data,
  settings,
  danger,
})
