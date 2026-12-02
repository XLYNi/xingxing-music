/* 应用设置：关窗行为、主题、字号、液态玻璃档位、各音源音质档位。存 userData/xx-app-settings.json；读入时按白名单收敛，坏值回落到默认。 */
const { writeFileAtomic } = require('../lib/atomic-write.cjs')
const { dataFile } = require('../data-path.cjs')
const trustedPaths = require('./trusted-paths.cjs')

const path = require('path')
const APP_SETTINGS_FILE = dataFile('xx-app-settings.json')
const APP_SETTINGS_SCHEMA = 4
const AUDIO_QUALITY_DEFAULT = { qq: 'standard', netease: 'exhigh', lx: 'standard', qishui: 'standard' }
const PLAY_MODES = ['order', 'loop', 'single', 'shuffle']
const FADE_STEPS = [0, 200, 500]
const CROSSFADE_STEPS = [0, 2000, 4000, 6000]
const PLAYBACK_DEFAULT = {
  defaultMode: 'order',
  restoreSession: true,
  autoSkipFailed: false,
  fadeInMs: 0,
  crossfadeMs: 0,
  outputDevice: '',
}
const DOWNLOAD_DEFAULT = { dir: '', concurrency: 3 }
// 在线音乐缓存：默认开启，2GB 上限；0 不出现，关闭走 enabled 开关。
// dir 为空表示 userData/cache/audio；自定义目录必须来自主进程目录选择器。
const CACHE_DEFAULT = { enabled: true, limitGb: 2, dir: '' }
const CACHE_LIMIT_GB = [1, 2, 5, 10]
const SYSTEM_DEFAULT = { autoLaunch: false, minimizeToTray: false, globalShortcuts: false }
// 落雪聚合的平台开关与优先级：顺序决定“全部”搜索时哪家先出现，关闭的平台不再参与聚合搜索、榜单与主题歌单，但已播放/已下载的曲目不受影响。
const LX_PLATFORM_IDS = ['tx', 'wy', 'kw', 'kg']
const SOURCES_DEFAULT = {
  enabled: { tx: true, wy: true, kw: true, kg: true },
  order: [...LX_PLATFORM_IDS],
}
const LIBRARY_WATCH_DEFAULT = { folders: [] }
const LIBRARY_WATCH_LIMIT = 8
// 快捷键：与 src/lib/shortcutKeys.js 保持同一套规范写法；主进程只做白名单校验，不猜渲染层意图。Escape / Tab / Enter 属于界面导航键，不允许被改掉。
const SHORTCUT_DEFAULT = {
  playPause: 'Space',
  next: 'ArrowRight',
  prev: 'ArrowLeft',
  volumeUp: 'ArrowUp',
  volumeDown: 'ArrowDown',
  mute: 'KeyM',
  seekForward: 'Shift+ArrowRight',
  seekBack: 'Shift+ArrowLeft',
  focusSearch: 'Control+KeyF',
  focusSearchAlt: 'Slash',
  openSettings: 'Control+Comma',
  showShortcuts: 'Shift+Slash',
}
const SHORTCUT_CODES =
  /^(?:Key[A-Z]|Digit[0-9]|F(?:[1-9]|1[0-2])|Space|Arrow(?:Up|Down|Left|Right)|Comma|Period|Slash|Semicolon|Quote|BracketLeft|BracketRight|Minus|Equal|Backquote|Home|End|PageUp|PageDown|Insert|Delete)$/
const SHORTCUT_MODS = ['Control', 'Alt', 'Shift', 'Meta']
const SHORTCUT_NO_MOD = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyM', 'Slash'])

function sanitizeShortcut(value) {
  if (typeof value !== 'string') return null
  const parts = value.split('+').map((part) => part.trim())
  if (!parts.length || parts.some((part) => !part)) return null
  const code = parts[parts.length - 1]
  if (!SHORTCUT_CODES.test(code)) return null
  const mods = parts.slice(0, -1)
  if (mods.some((mod) => !SHORTCUT_MODS.includes(mod))) return null
  if (new Set(mods).size !== mods.length) return null
  if (!mods.length && !SHORTCUT_NO_MOD.has(code)) return null
  return [...SHORTCUT_MODS.filter((mod) => mods.includes(mod)), code].join('+')
}

function sanitizeShortcuts(input) {
  const src = input && typeof input === 'object' ? input : {}
  const out = { ...SHORTCUT_DEFAULT }
  for (const id of Object.keys(SHORTCUT_DEFAULT)) {
    const value = sanitizeShortcut(src[id])
    if (value) out[id] = value
  }
  return out
}

/* 桌面歌词偏好：主窗设置页与歌词浮窗共用这一份，不再各存一份 localStorage。configured=false 表示升级前只存在歌词窗本地存储里，等浮窗首次打开时迁移一次。 */
const LYRICS_DEFAULT = {
  fontLevel: 0,
  scale: 1,
  layout: 'double',
  palette: 'dusk',
  locked: false,
  pin: true,
  opacity: 1,
  configured: false,
}
const LYRICS_LAYOUTS = ['double', 'center', 'single']
const LYRICS_PALETTES = ['dusk', 'sakura', 'moon']
// 文字不透明度下限：再低就只剩描边，桌面上一片糊。
const LYRICS_MIN_OPACITY = 0.35
// 整体缩放：字号、行距、留白、控制条一起等比变，窗口继续按缩放后的文字贴合。
// 下限留 70%（再小桌面上看不清），上限 200%（再大一句歌词就顶满整块屏幕）。
const LYRICS_MIN_SCALE = 0.7
const LYRICS_MAX_SCALE = 2

function sanitizeLyricsSettings(input) {
  const src = input && typeof input === 'object' ? input : {}
  const out = { ...LYRICS_DEFAULT }
  if (Number.isInteger(src.fontLevel)) out.fontLevel = Math.max(-2, Math.min(4, src.fontLevel))
  if (Number.isFinite(src.scale)) {
    out.scale = Math.round(Math.min(LYRICS_MAX_SCALE, Math.max(LYRICS_MIN_SCALE, src.scale)) * 100) / 100
  }
  if (LYRICS_LAYOUTS.includes(src.layout)) out.layout = src.layout
  if (LYRICS_PALETTES.includes(src.palette)) out.palette = src.palette
  if (typeof src.locked === 'boolean') out.locked = src.locked
  if (typeof src.pin === 'boolean') out.pin = src.pin
  if (Number.isFinite(src.opacity)) {
    out.opacity = Math.min(1, Math.max(LYRICS_MIN_OPACITY, src.opacity))
  }
  if (src.configured === true) out.configured = true
  return out
}
const AUDIO_QUALITY_ALLOWED = {
  qq: ['standard', 'high', 'lossless'],
  netease: ['standard', 'higher', 'exhigh', 'lossless'],
  lx: ['standard', 'high', 'lossless'],
  qishui: ['standard', 'high'],
}

function sanitizeAudioQuality(input) {
  const src = input && typeof input === 'object' ? input : {}
  const out = { ...AUDIO_QUALITY_DEFAULT }
  for (const source of Object.keys(AUDIO_QUALITY_ALLOWED)) {
    if (AUDIO_QUALITY_ALLOWED[source].includes(src[source])) out[source] = src[source]
  }
  return out
}

function sanitizePlaybackSettings(input) {
  const src = input && typeof input === 'object' ? input : {}
  const out = { ...PLAYBACK_DEFAULT }
  if (PLAY_MODES.includes(src.defaultMode)) out.defaultMode = src.defaultMode
  if (typeof src.restoreSession === 'boolean') out.restoreSession = src.restoreSession
  if (typeof src.autoSkipFailed === 'boolean') out.autoSkipFailed = src.autoSkipFailed
  if (FADE_STEPS.includes(src.fadeInMs)) out.fadeInMs = src.fadeInMs
  if (CROSSFADE_STEPS.includes(src.crossfadeMs)) out.crossfadeMs = src.crossfadeMs
  if (typeof src.outputDevice === 'string') out.outputDevice = src.outputDevice.slice(0, 200)
  return out
}

function sanitizeDownloadSettings(input, { requireApproved = false } = {}) {
  const src = input && typeof input === 'object' ? input : {}
  const out = { ...DOWNLOAD_DEFAULT }
  if (typeof src.dir === 'string') {
    const dir = src.dir.trim().replace(/\0/g, '')
    // 只接受绝对路径；相对路径会随启动目录漂移，不能作为下载落点。
    // set-ui-settings 走 requireApproved：目录必须来自主进程目录选择器。
    if (
      dir &&
      dir.length <= 1024 &&
      path.isAbsolute(dir) &&
      (!requireApproved || trustedPaths.isApproved(dir))
    )
      out.dir = dir
  }
  if (Number.isInteger(src.concurrency) && src.concurrency >= 1 && src.concurrency <= 3) {
    out.concurrency = src.concurrency
  }
  return out
}

function sanitizeSystemSettings(input) {
  const src = input && typeof input === 'object' ? input : {}
  const out = { ...SYSTEM_DEFAULT }
  if (typeof src.autoLaunch === 'boolean') out.autoLaunch = src.autoLaunch
  if (typeof src.minimizeToTray === 'boolean') out.minimizeToTray = src.minimizeToTray
  if (typeof src.globalShortcuts === 'boolean') out.globalShortcuts = src.globalShortcuts
  return out
}

function sanitizeCacheSettings(input, { requireApproved = false } = {}) {
  const src = input && typeof input === 'object' ? input : {}
  const out = { ...CACHE_DEFAULT }
  if (typeof src.enabled === 'boolean') out.enabled = src.enabled
  if (CACHE_LIMIT_GB.includes(src.limitGb)) out.limitGb = src.limitGb
  if (typeof src.dir === 'string') {
    const dir = src.dir.trim().replace(/\0/g, '')
    // 和下载目录同一条边界：只接受绝对路径，且必须由主进程目录选择器确认。
    if (
      dir &&
      dir.length <= 1024 &&
      path.isAbsolute(dir) &&
      (!requireApproved || trustedPaths.isApproved(dir))
    )
      out.dir = dir
  }
  return out
}

function sanitizeSourceSettings(input) {
  const src = input && typeof input === 'object' ? input : {}
  const out = {
    enabled: { ...SOURCES_DEFAULT.enabled },
    order: [...SOURCES_DEFAULT.order],
  }
  if (src.enabled && typeof src.enabled === 'object') {
    for (const id of LX_PLATFORM_IDS) {
      if (typeof src.enabled[id] === 'boolean') out.enabled[id] = src.enabled[id]
    }
  }
  if (Array.isArray(src.order)) {
    const seen = new Set()
    const order = []
    for (const id of src.order) {
      if (!LX_PLATFORM_IDS.includes(id) || seen.has(id)) continue
      seen.add(id)
      order.push(id)
    }
    for (const id of LX_PLATFORM_IDS) if (!seen.has(id)) order.push(id)
    out.order = order
  }
  return out
}

function sanitizeLibraryWatchSettings(input, { requireApproved = false } = {}) {
  const src = input && typeof input === 'object' ? input : {}
  const out = { ...LIBRARY_WATCH_DEFAULT, folders: [] }
  if (!Array.isArray(src.folders)) return out
  const seen = new Set()
  for (const raw of src.folders) {
    if (typeof raw !== 'string') continue
    const folder = raw.trim().replace(/\0/g, '')
    if (
      !folder ||
      folder.length > 1024 ||
      !path.isAbsolute(folder) ||
      (requireApproved && !trustedPaths.isApproved(folder))
    )
      continue
    const normalized = path.normalize(folder)
    const key = process.platform === 'win32' ? normalized.toLowerCase() : normalized
    if (seen.has(key)) continue
    seen.add(key)
    out.folders.push(normalized)
    if (out.folders.length >= LIBRARY_WATCH_LIMIT) break
  }
  return out
}

// 窗口底色必须跟主题走：无边框窗口会在首帧、缩放、圆角处露出 backgroundColor，固定用浅色 #f7f7f5 时深色主题就会闪白/漏出一块浅角。
function themeBackground(theme) {
  return theme === 'dark' ? '#191b28' : '#f7f7f5'
}

function createSettings({
  getMainWindow,
  getLyricsWindow,
  onCloseActionChanged,
  onMediaKeysChanged,
  onAutoLaunchChanged,
  onGlobalShortcutsChanged,
  onDownloadSettingsChanged,
  onCacheSettingsChanged,
  onLibraryWatchChanged,
}) {
  let appSettings = {
    closeAction: 'quit',
    theme: 'light',
    fontScale: 1,
    liquidGlass: 0.5,
    mediaKeys: false,
    reduceMotion: false,
    audioQuality: { ...AUDIO_QUALITY_DEFAULT },
    playback: { ...PLAYBACK_DEFAULT },
    downloads: { ...DOWNLOAD_DEFAULT },
    cache: { ...CACHE_DEFAULT },
    system: { ...SYSTEM_DEFAULT },
    sources: sanitizeSourceSettings(SOURCES_DEFAULT),
    libraryWatch: sanitizeLibraryWatchSettings(LIBRARY_WATCH_DEFAULT),
    shortcuts: { ...SHORTCUT_DEFAULT },
    lyrics: { ...LYRICS_DEFAULT },
  }

  function writeAppSettings() {
    if (!writeFileAtomic(APP_SETTINGS_FILE, JSON.stringify(appSettings))) {
      throw new Error('设置文件写入失败')
    }
  }

  // 模块加载期不再做同步磁盘读取；拿到用户配置后再校验/迁移一次。
  async function load() {
    let raw = {}
    const fsp = require('fs').promises
    try {
      const parsed = JSON.parse(await fsp.readFile(APP_SETTINGS_FILE, 'utf8'))
      if (parsed && typeof parsed === 'object') raw = parsed
    } catch (_) {}
    // 设置文件只收白名单键；未知键不进入内存，也不回写，避免 schema 漂移。
    const allowedKeys = [
      'closeAction',
      'theme',
      'fontScale',
      'liquidGlass',
      'mediaKeys',
      'reduceMotion',
      'audioQuality',
      'playback',
      'downloads',
      'cache',
      'system',
      'sources',
      'libraryWatch',
      'shortcuts',
      'reduceTransparency',
      'lyrics',
      'schemaVersion',
    ]
    const cleanRaw = {}
    for (const key of allowedKeys)
      if (Object.prototype.hasOwnProperty.call(raw, key)) cleanRaw[key] = raw[key]
    appSettings = { ...appSettings, ...cleanRaw, schemaVersion: APP_SETTINGS_SCHEMA }
    if (appSettings.closeAction !== 'tray') appSettings.closeAction = 'quit'
    appSettings.audioQuality = sanitizeAudioQuality(appSettings.audioQuality)
    appSettings.playback = sanitizePlaybackSettings(appSettings.playback)
    appSettings.downloads = sanitizeDownloadSettings(appSettings.downloads)
    appSettings.cache = sanitizeCacheSettings(appSettings.cache)
    appSettings.system = sanitizeSystemSettings(appSettings.system)
    appSettings.sources = sanitizeSourceSettings(appSettings.sources)
    appSettings.libraryWatch = sanitizeLibraryWatchSettings(appSettings.libraryWatch)
    // 重启后把已持久化的目录重新登记为“选择器确认过的目录”
    // 只登记磁盘上已有的合法绝对路径，渲染层仍不能注入新的任意路径。
    if (appSettings.downloads.dir) trustedPaths.approve(appSettings.downloads.dir)
    if (appSettings.cache.dir) trustedPaths.approve(appSettings.cache.dir)
    for (const folder of appSettings.libraryWatch.folders) trustedPaths.approve(folder)
    appSettings.shortcuts = sanitizeShortcuts(appSettings.shortcuts)
    if (appSettings.reduceMotion !== true) appSettings.reduceMotion = false
    // 主题（light/dark）与字号缩放（0.9/1/1.1/1.2）。读入时做白名单校验，防止坏值污染界面。
    if (appSettings.mediaKeys !== true) appSettings.mediaKeys = false
    if (appSettings.theme !== 'dark' && appSettings.theme !== 'light') appSettings.theme = 'light'
    if (![0.9, 1, 1.1, 1.2].includes(appSettings.fontScale)) appSettings.fontScale = 1
    // 「Liquid Glass」：连续档位 0–1（0 最清澈、.5 默认、1 最着色）。
    // 旧版的 reduceTransparency 是二值实色面，读盘时迁移一次：true → 1，false → 默认。
    if (typeof appSettings.liquidGlass !== 'number' || !Number.isFinite(appSettings.liquidGlass)) {
      appSettings.liquidGlass = appSettings.reduceTransparency === true ? 1 : 0.5
    }
    appSettings.liquidGlass = Math.min(1, Math.max(0, appSettings.liquidGlass))
    appSettings.lyrics = sanitizeLyricsSettings(appSettings.lyrics)
    delete appSettings.reduceTransparency
  }

  function register(ipcMain, { isMainContentSender }) {
    // 桌面歌词窗不是主内容窗，但它必须能读写自己那份偏好；两个窗口都放行，其余窗口仍由 main.cjs 的注册层统一拒绝。
    const isLyricsSender = (event) => {
      const lw = getLyricsWindow()
      return !!lw && !lw.isDestroyed() && event?.sender === lw.webContents
    }

    function broadcastLyricsPrefs() {
      const mw = getMainWindow()
      if (mw && !mw.isDestroyed()) mw.webContents.send('lyrics-settings-changed', appSettings.lyrics)
      const lw = getLyricsWindow()
      if (lw && !lw.isDestroyed()) lw.webContents.send('desktop-lyrics-settings', appSettings.lyrics)
    }

    ipcMain.handle('get-close-action', async () => appSettings.closeAction)

    ipcMain.handle('set-close-action', async (event, { action } = {}) => {
      if (!isMainContentSender(event)) return { ok: false }
      if (action !== 'tray' && action !== 'quit') return { ok: false }
      const prevAction = appSettings.closeAction
      appSettings.closeAction = action
      try {
        writeAppSettings()
        onCloseActionChanged(action)
        const win = getMainWindow()
        if (win && !win.isDestroyed()) win.webContents.send('close-action-changed', action)
        return { ok: true }
      } catch (err) {
        // 写盘失败必须回滚内存值，否则界面提示失败但行为已变。
        appSettings.closeAction = prevAction
        console.error('[星星Music] 关窗行为写入失败:', err && err.message)
        return { ok: false, msg: '设置保存失败' }
      }
    })
    // 主题 / 字号设置读写（与关窗行为共用 xx-app-settings.json）
    ipcMain.handle('get-ui-settings', async () => ({
      theme: appSettings.theme,
      fontScale: appSettings.fontScale,
      liquidGlass: appSettings.liquidGlass,
      audioQuality: appSettings.audioQuality,
      mediaKeys: appSettings.mediaKeys,
      reduceMotion: appSettings.reduceMotion,
      playback: appSettings.playback,
      downloads: appSettings.downloads,
      cache: appSettings.cache,
      system: appSettings.system,
      sources: appSettings.sources,
      libraryWatch: appSettings.libraryWatch,
      shortcuts: appSettings.shortcuts,
    }))
    ipcMain.handle('set-ui-settings', async (event, { patch } = {}) => {
      if (!isMainContentSender(event)) return { ok: false }
      if (!patch || typeof patch !== 'object') return { ok: false }
      const prev = JSON.parse(JSON.stringify(appSettings))
      if (patch.theme === 'dark' || patch.theme === 'light') {
        appSettings.theme = patch.theme
        const win = getMainWindow()
        try {
          if (win && !win.isDestroyed()) win.setBackgroundColor(themeBackground(patch.theme))
        } catch (_) {}
        const lw = getLyricsWindow()
        try {
          if (lw && !lw.isDestroyed()) lw.setBackgroundColor('#00000000')
        } catch (_) {}
      }
      if ([0.9, 1, 1.1, 1.2].includes(patch.fontScale)) appSettings.fontScale = patch.fontScale
      if (Number.isFinite(patch.liquidGlass))
        appSettings.liquidGlass = Math.min(1, Math.max(0, patch.liquidGlass))
      if (typeof patch.reduceMotion === 'boolean') appSettings.reduceMotion = patch.reduceMotion
      if (typeof patch.mediaKeys === 'boolean') appSettings.mediaKeys = patch.mediaKeys
      if (patch.audioQuality && typeof patch.audioQuality === 'object') {
        // 部分 patch 只传一个音源时，未传的源必须保留原值，不能被重置成默认档。
        appSettings.audioQuality = sanitizeAudioQuality({
          ...appSettings.audioQuality,
          ...patch.audioQuality,
        })
      }
      if (patch.playback && typeof patch.playback === 'object') {
        appSettings.playback = sanitizePlaybackSettings({ ...appSettings.playback, ...patch.playback })
      }
      if (patch.downloads && typeof patch.downloads === 'object') {
        appSettings.downloads = sanitizeDownloadSettings(
          { ...appSettings.downloads, ...patch.downloads },
          { requireApproved: true },
        )
      }
      if (patch.cache && typeof patch.cache === 'object') {
        appSettings.cache = sanitizeCacheSettings(
          { ...appSettings.cache, ...patch.cache },
          { requireApproved: true },
        )
      }
      if (patch.system && typeof patch.system === 'object') {
        appSettings.system = sanitizeSystemSettings({ ...appSettings.system, ...patch.system })
      }
      if (patch.sources && typeof patch.sources === 'object') {
        appSettings.sources = sanitizeSourceSettings({ ...appSettings.sources, ...patch.sources })
      }
      if (patch.libraryWatch && typeof patch.libraryWatch === 'object') {
        appSettings.libraryWatch = sanitizeLibraryWatchSettings(
          {
            ...appSettings.libraryWatch,
            ...patch.libraryWatch,
          },
          { requireApproved: true },
        )
      }
      if (patch.shortcuts && typeof patch.shortcuts === 'object') {
        appSettings.shortcuts = sanitizeShortcuts({ ...appSettings.shortcuts, ...patch.shortcuts })
      }
      try {
        // 开机自启属于系统注册项，写入失败时连同设置一起回滚。
        if (patch.system && typeof patch.system.autoLaunch === 'boolean') {
          const applied = onAutoLaunchChanged?.(appSettings.system.autoLaunch)
          if (applied && applied.ok === false) throw new Error(applied.msg || '开机自启设置失败')
        }
        writeAppSettings()
        if (patch.mediaKeys !== undefined) onMediaKeysChanged?.(appSettings.mediaKeys)
        if (patch.system && typeof patch.system.globalShortcuts === 'boolean')
          onGlobalShortcutsChanged?.(appSettings.system.globalShortcuts)
        if (patch.downloads) onDownloadSettingsChanged?.(appSettings.downloads)
        if (patch.cache) onCacheSettingsChanged?.(appSettings.cache)
        if (patch.libraryWatch) onLibraryWatchChanged?.(appSettings.libraryWatch.folders)
        return {
          ok: true,
          settings: {
            playback: appSettings.playback,
            downloads: appSettings.downloads,
            cache: appSettings.cache,
            system: appSettings.system,
            sources: appSettings.sources,
            libraryWatch: appSettings.libraryWatch,
            shortcuts: appSettings.shortcuts,
          },
        }
      } catch (err) {
        appSettings = prev
        const win = getMainWindow()
        try {
          if (win && !win.isDestroyed()) win.setBackgroundColor(themeBackground(prev.theme))
        } catch (_) {}
        // 内存回滚后，系统注册项也要回到旧值。
        if (patch.system && typeof patch.system.autoLaunch === 'boolean') {
          try {
            onAutoLaunchChanged?.(prev.system.autoLaunch)
          } catch (_) {}
        }
        console.error('[星星Music] UI 设置写入失败:', err && err.message)
        return { ok: false, msg: err?.message || '设置保存失败' }
      }
    })

    // 恢复默认设置：只重置偏好，不动播放现场、歌单、曲库与下载文件。
    ipcMain.handle('reset-ui-settings', async (event) => {
      if (!isMainContentSender(event)) return { ok: false }
      const prev = JSON.parse(JSON.stringify(appSettings))
      appSettings = {
        ...appSettings,
        closeAction: 'quit',
        theme: 'light',
        fontScale: 1,
        liquidGlass: 0.5,
        mediaKeys: false,
        reduceMotion: false,
        audioQuality: { ...AUDIO_QUALITY_DEFAULT },
        playback: { ...PLAYBACK_DEFAULT },
        downloads: { ...DOWNLOAD_DEFAULT },
        cache: { ...CACHE_DEFAULT },
        system: { ...SYSTEM_DEFAULT },
        sources: sanitizeSourceSettings(SOURCES_DEFAULT),
        libraryWatch: sanitizeLibraryWatchSettings(LIBRARY_WATCH_DEFAULT),
        shortcuts: { ...SHORTCUT_DEFAULT },
        lyrics: { ...LYRICS_DEFAULT },
        schemaVersion: APP_SETTINGS_SCHEMA,
      }
      try {
        writeAppSettings()
      } catch (err) {
        appSettings = prev
        console.error('[星星Music] 重置设置写入失败:', err && err.message)
        return { ok: false, msg: '设置保存失败' }
      }
      try {
        const win = getMainWindow()
        if (win && !win.isDestroyed()) win.setBackgroundColor(themeBackground(appSettings.theme))
        const lw = getLyricsWindow()
        if (lw && !lw.isDestroyed()) {
          lw.setAlwaysOnTop(appSettings.lyrics.pin, 'screen-saver')
          lw.webContents.send('desktop-lyrics-settings', appSettings.lyrics)
        }
      } catch (_) {}
      try {
        onCloseActionChanged?.(appSettings.closeAction)
        onMediaKeysChanged?.(appSettings.mediaKeys)
        onAutoLaunchChanged?.(appSettings.system.autoLaunch)
        onDownloadSettingsChanged?.(appSettings.downloads)
        onCacheSettingsChanged?.(appSettings.cache)
        onLibraryWatchChanged?.(appSettings.libraryWatch.folders)
      } catch (_) {}
      return { ok: true, settings: appSettings }
    })

    // 桌面歌词偏好：主窗设置页与浮窗共用。浮窗自己改（字号/排版/锁定）也走这里，落盘后再广播，两个界面不会各说各话。
    ipcMain.handle('desktop-lyrics-prefs-get', async (event) => {
      if (!isMainContentSender(event) && !isLyricsSender(event)) return { ok: false }
      return { ok: true, lyrics: appSettings.lyrics }
    })
    ipcMain.handle('desktop-lyrics-prefs-set', async (event, { patch } = {}) => {
      if (!isMainContentSender(event) && !isLyricsSender(event)) return { ok: false }
      if (!patch || typeof patch !== 'object') return { ok: false }
      const prev = appSettings.lyrics
      const next = sanitizeLyricsSettings({ ...prev, ...patch, configured: true })
      appSettings.lyrics = next
      try {
        writeAppSettings()
      } catch (err) {
        appSettings.lyrics = prev
        console.error('[星星Music] 桌面歌词设置写入失败:', err && err.message)
        return { ok: false, msg: '设置保存失败' }
      }
      // 置顶是窗口属性，不只是偏好：写入时同步应用到浮窗，设置页开关能立即见效。
      if (patch.pin !== undefined) {
        const lw = getLyricsWindow()
        try {
          if (lw && !lw.isDestroyed()) lw.setAlwaysOnTop(next.pin, 'screen-saver')
        } catch (_) {}
      }
      broadcastLyricsPrefs()
      return { ok: true, lyrics: next }
    })
  }

  // 缓存目录只由主进程目录选择器写入；这里先登记为可信路径，再落盘。
  // 运行中的缓存实例仍指向旧目录，下次启动由 audioCache.setDir + migrateFrom 迁移。
  function setCacheDir(dir) {
    const raw = String(dir || '')
      .trim()
      .replace(/\0/g, '')
    if (!raw || !path.isAbsolute(raw)) return { ok: false, msg: '缓存目录无效' }
    trustedPaths.approve(raw)
    const prev = appSettings.cache
    const next = sanitizeCacheSettings({ ...prev, dir: raw }, { requireApproved: true })
    if (!next.dir) return { ok: false, msg: '缓存目录未通过校验' }
    if (next.dir === prev.dir) return { ok: true, cache: next }
    appSettings.cache = next
    try {
      writeAppSettings()
    } catch (err) {
      appSettings.cache = prev
      return { ok: false, msg: err?.message || '设置保存失败' }
    }
    return { ok: true, cache: next }
  }

  function resetCacheDir() {
    const prev = appSettings.cache
    if (!prev.dir) return { ok: true, cache: prev }
    appSettings.cache = { ...prev, dir: '' }
    try {
      writeAppSettings()
    } catch (err) {
      appSettings.cache = prev
      return { ok: false, msg: err?.message || '设置保存失败' }
    }
    return { ok: true, cache: appSettings.cache }
  }

  return {
    register,
    load,
    get: () => appSettings,
    write: writeAppSettings,
    setCacheDir,
    resetCacheDir,
    themeBackground,
  }
}

module.exports = {
  createSettings,
  sanitizeAudioQuality,
  sanitizeLyricsSettings,
  sanitizePlaybackSettings,
  sanitizeDownloadSettings,
  sanitizeCacheSettings,
  sanitizeSystemSettings,
  sanitizeSourceSettings,
  sanitizeLibraryWatchSettings,
  sanitizeShortcuts,
  LX_PLATFORM_IDS,
  themeBackground,
}
