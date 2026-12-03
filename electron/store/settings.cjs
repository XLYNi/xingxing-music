/* 应用设置：关窗行为、主题、字号、液态玻璃档位、各音源音质档位。存 userData/xx-app-settings.json；读入时按白名单收敛，坏值回落到默认。 */
const { writeFileAtomic } = require('../lib/atomic-write.cjs')
const { dataFile } = require('../data-path.cjs')
const trustedPaths = require('./trusted-paths.cjs')

const path = require('path')
const fsp = require('fs').promises

/**
 * @typedef {{ qq: string, netease: string, lx: string, qishui: string }} AudioQuality
 * @typedef {{ defaultMode: string, restoreSession: boolean, autoSkipFailed: boolean, fadeInMs: number, crossfadeMs: number, outputDevice: string }} PlaybackSettings
 * @typedef {{ dir: string, concurrency: number }} DownloadSettings
 * @typedef {{ enabled: boolean, limitGb: number, dir: string }} CacheSettings
 * @typedef {{ autoLaunch: boolean, minimizeToTray: boolean, globalShortcuts: boolean }} SystemSettings
 * @typedef {{ enabled: Record<string, boolean>, order: string[] }} SourceSettings
 * @typedef {{ folders: string[] }} LibraryWatchSettings
 * @typedef {{ fontLevel: number, scale: number, layout: string, palette: string, locked: boolean, pin: boolean, opacity: number, offset: number, configured: boolean }} LyricsSettings
 * @typedef {Record<string, string>} Shortcuts
 * @typedef {{ ok?: boolean, msg?: string }} ApplyResult
 * @typedef {object} AppSettings
 * @property {'quit' | 'tray'} closeAction
 * @property {'light' | 'dark'} theme
 * @property {number} fontScale
 * @property {number} liquidGlass
 * @property {boolean} mediaKeys
 * @property {boolean} reduceMotion
 * @property {AudioQuality} audioQuality
 * @property {PlaybackSettings} playback
 * @property {DownloadSettings} downloads
 * @property {CacheSettings} cache
 * @property {SystemSettings} system
 * @property {SourceSettings} sources
 * @property {LibraryWatchSettings} libraryWatch
 * @property {Shortcuts} shortcuts
 * @property {LyricsSettings} lyrics
 * @property {number} [schemaVersion]
 * @property {boolean} [reduceTransparency]
 */

/** @param {unknown} value @returns {Record<string, unknown>} */
function asRecord(value) {
  return value && typeof value === 'object' ? /** @type {Record<string, unknown>} */ (value) : {}
}

/** @param {unknown} err @returns {string} */
function errorMessage(err) {
  return err instanceof Error ? err.message : String(err)
}

const APP_SETTINGS_FILE = dataFile('xx-app-settings.json')
const APP_SETTINGS_SCHEMA = 4
/** @type {AudioQuality} */
const AUDIO_QUALITY_DEFAULT = { qq: 'standard', netease: 'exhigh', lx: 'standard', qishui: 'standard' }
const PLAY_MODES = ['order', 'loop', 'single', 'shuffle']
const FADE_STEPS = [0, 200, 500]
const CROSSFADE_STEPS = [0, 2000, 4000, 6000]
/** @type {PlaybackSettings} */
const PLAYBACK_DEFAULT = {
  defaultMode: 'order',
  restoreSession: true,
  autoSkipFailed: false,
  fadeInMs: 0,
  crossfadeMs: 0,
  outputDevice: '',
}
/** @type {DownloadSettings} */
const DOWNLOAD_DEFAULT = { dir: '', concurrency: 3 }
// 在线音乐缓存：默认开启，2GB 上限；0 不出现，关闭走 enabled 开关。
// dir 为空表示 userData/cache/audio；自定义目录必须来自主进程目录选择器。
/** @type {CacheSettings} */
const CACHE_DEFAULT = { enabled: true, limitGb: 2, dir: '' }
const CACHE_LIMIT_GB = [1, 2, 5, 10]
/** @type {SystemSettings} */
const SYSTEM_DEFAULT = { autoLaunch: false, minimizeToTray: false, globalShortcuts: false }
// 落雪聚合的平台开关与优先级：顺序决定“全部”搜索时哪家先出现，关闭的平台不再参与聚合搜索、榜单与主题歌单，但已播放/已下载的曲目不受影响。
const LX_PLATFORM_IDS = ['tx', 'wy', 'kw', 'kg']
/** @type {SourceSettings} */
const SOURCES_DEFAULT = {
  enabled: { tx: true, wy: true, kw: true, kg: true },
  order: [...LX_PLATFORM_IDS],
}
/** @type {LibraryWatchSettings} */
const LIBRARY_WATCH_DEFAULT = { folders: [] }
const LIBRARY_WATCH_LIMIT = 8
// 快捷键：与 src/lib/shortcutKeys.js 保持同一套规范写法；主进程只做白名单校验，不猜渲染层意图。Escape / Tab / Enter 属于界面导航键，不允许被改掉。
/** @type {Shortcuts} */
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

/** @param {unknown} value @returns {string | null} */
function sanitizeShortcut(value) {
  if (typeof value !== 'string') return null
  const parts = value.split('+').map((part) => part.trim())
  if (!parts.length || parts.some((part) => !part)) return null
  const code = parts[parts.length - 1]
  if (!code || !SHORTCUT_CODES.test(code)) return null
  const mods = parts.slice(0, -1)
  if (mods.some((mod) => !SHORTCUT_MODS.includes(mod))) return null
  if (new Set(mods).size !== mods.length) return null
  if (!mods.length && !SHORTCUT_NO_MOD.has(code)) return null
  return [...SHORTCUT_MODS.filter((mod) => mods.includes(mod)), code].join('+')
}

/** @param {unknown} input @returns {Shortcuts} */
function sanitizeShortcuts(input) {
  const src = asRecord(input)
  /** @type {Shortcuts} */
  const out = {}
  // 主进程同样做全局去重：两个动作不能绑同一个组合。冲突时后一个退回
  // 自己的默认键；默认键也被占用就留空，绝不产生第二个重复项。
  const used = new Set()
  for (const id of Object.keys(SHORTCUT_DEFAULT)) {
    let value = sanitizeShortcut(src[id])
    if (!value || used.has(value)) {
      const fallback = SHORTCUT_DEFAULT[id] || ''
      value = used.has(fallback) ? '' : fallback
    }
    out[id] = value
    if (value) used.add(value)
  }
  return out
}

/* 桌面歌词偏好：主窗设置页与歌词浮窗共用这一份，不再各存一份 localStorage。configured=false 表示升级前只存在歌词窗本地存储里，等浮窗首次打开时迁移一次。 */
/** @type {LyricsSettings} */
const LYRICS_DEFAULT = {
  fontLevel: 0,
  scale: 1,
  layout: 'double',
  palette: 'dusk',
  locked: false,
  pin: true,
  opacity: 1,
  offset: 0,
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

/** @param {unknown} input @returns {LyricsSettings} */
function sanitizeLyricsSettings(input) {
  const src = asRecord(input)
  /** @type {LyricsSettings} */
  const out = { ...LYRICS_DEFAULT }
  if (typeof src.fontLevel === 'number' && Number.isInteger(src.fontLevel)) {
    out.fontLevel = Math.max(-2, Math.min(4, src.fontLevel))
  }
  if (typeof src.scale === 'number' && Number.isFinite(src.scale)) {
    out.scale = Math.round(Math.min(LYRICS_MAX_SCALE, Math.max(LYRICS_MIN_SCALE, src.scale)) * 100) / 100
  }
  if (typeof src.layout === 'string' && LYRICS_LAYOUTS.includes(src.layout)) out.layout = src.layout
  if (typeof src.palette === 'string' && LYRICS_PALETTES.includes(src.palette)) out.palette = src.palette
  if (typeof src.locked === 'boolean') out.locked = src.locked
  if (typeof src.pin === 'boolean') out.pin = src.pin
  if (typeof src.opacity === 'number' && Number.isFinite(src.opacity)) {
    out.opacity = Math.min(1, Math.max(LYRICS_MIN_OPACITY, src.opacity))
  }
  if (typeof src.offset === 'number' && Number.isFinite(src.offset)) {
    // 与播放条/设置页统一：±30 秒，0.1 秒步进。
    out.offset = Math.round(Math.min(30, Math.max(-30, src.offset)) * 10) / 10
  }
  if (src.configured === true) out.configured = true
  return out
}
/** @type {Record<keyof AudioQuality, string[]>} */
const AUDIO_QUALITY_ALLOWED = {
  qq: ['standard', 'high', 'lossless'],
  netease: ['standard', 'higher', 'exhigh', 'lossless'],
  lx: ['standard', 'high', 'lossless'],
  qishui: ['standard', 'high'],
}

/** @param {unknown} input @returns {AudioQuality} */
function sanitizeAudioQuality(input) {
  const src = asRecord(input)
  /** @type {AudioQuality} */
  const out = { ...AUDIO_QUALITY_DEFAULT }
  for (const source of /** @type {(keyof AudioQuality)[]} */ (Object.keys(AUDIO_QUALITY_ALLOWED))) {
    const value = src[source]
    if (typeof value === 'string' && AUDIO_QUALITY_ALLOWED[source].includes(value)) out[source] = value
  }
  return out
}

/** @param {unknown} input @returns {PlaybackSettings} */
function sanitizePlaybackSettings(input) {
  const src = asRecord(input)
  /** @type {PlaybackSettings} */
  const out = { ...PLAYBACK_DEFAULT }
  if (typeof src.defaultMode === 'string' && PLAY_MODES.includes(src.defaultMode)) {
    out.defaultMode = src.defaultMode
  }
  if (typeof src.restoreSession === 'boolean') out.restoreSession = src.restoreSession
  if (typeof src.autoSkipFailed === 'boolean') out.autoSkipFailed = src.autoSkipFailed
  if (typeof src.fadeInMs === 'number' && FADE_STEPS.includes(src.fadeInMs)) out.fadeInMs = src.fadeInMs
  if (typeof src.crossfadeMs === 'number' && CROSSFADE_STEPS.includes(src.crossfadeMs)) {
    out.crossfadeMs = src.crossfadeMs
  }
  if (typeof src.outputDevice === 'string') out.outputDevice = src.outputDevice.slice(0, 200)
  return out
}

/**
 * @param {unknown} input
 * @param {{ requireApproved?: boolean }} [options]
 * @returns {DownloadSettings}
 */
function sanitizeDownloadSettings(input, { requireApproved = false } = {}) {
  const src = asRecord(input)
  /** @type {DownloadSettings} */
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
  if (typeof src.concurrency === 'number' && Number.isInteger(src.concurrency)) {
    if (src.concurrency >= 1 && src.concurrency <= 3) out.concurrency = src.concurrency
  }
  return out
}

/** @param {unknown} input @returns {SystemSettings} */
function sanitizeSystemSettings(input) {
  const src = asRecord(input)
  /** @type {SystemSettings} */
  const out = { ...SYSTEM_DEFAULT }
  if (typeof src.autoLaunch === 'boolean') out.autoLaunch = src.autoLaunch
  if (typeof src.minimizeToTray === 'boolean') out.minimizeToTray = src.minimizeToTray
  if (typeof src.globalShortcuts === 'boolean') out.globalShortcuts = src.globalShortcuts
  return out
}

/**
 * @param {unknown} input
 * @param {{ requireApproved?: boolean }} [options]
 * @returns {CacheSettings}
 */
function sanitizeCacheSettings(input, { requireApproved = false } = {}) {
  const src = asRecord(input)
  /** @type {CacheSettings} */
  const out = { ...CACHE_DEFAULT }
  if (typeof src.enabled === 'boolean') out.enabled = src.enabled
  if (typeof src.limitGb === 'number' && CACHE_LIMIT_GB.includes(src.limitGb)) out.limitGb = src.limitGb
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

/** @param {unknown} input @returns {SourceSettings} */
function sanitizeSourceSettings(input) {
  const src = asRecord(input)
  /** @type {SourceSettings} */
  const out = {
    enabled: { ...SOURCES_DEFAULT.enabled },
    order: [...SOURCES_DEFAULT.order],
  }
  const enabled = asRecord(src.enabled)
  if (src.enabled && typeof src.enabled === 'object') {
    for (const id of LX_PLATFORM_IDS) {
      if (typeof enabled[id] === 'boolean') out.enabled[id] = enabled[id]
    }
  }
  if (Array.isArray(src.order)) {
    const seen = new Set()
    /** @type {string[]} */
    const order = []
    for (const id of src.order) {
      if (typeof id !== 'string' || !LX_PLATFORM_IDS.includes(id) || seen.has(id)) continue
      seen.add(id)
      order.push(id)
    }
    for (const id of LX_PLATFORM_IDS) if (!seen.has(id)) order.push(id)
    out.order = order
  }
  return out
}

/**
 * @param {unknown} input
 * @param {{ requireApproved?: boolean }} [options]
 * @returns {LibraryWatchSettings}
 */
function sanitizeLibraryWatchSettings(input, { requireApproved = false } = {}) {
  const src = asRecord(input)
  /** @type {LibraryWatchSettings} */
  const out = { folders: [] }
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
/** @param {string} theme */
function themeBackground(theme) {
  return theme === 'dark' ? '#191b28' : '#f7f7f5'
}

// 持久化路径重新登记前必须确认“仍是可写目录”：配置文件被手改/备份导入注入的
// 任意绝对路径不能仅凭字符串合法就进入 trustedPaths。
/** @param {string} dir */
async function usableDirectory(dir) {
  const raw = String(dir || '').trim()
  if (!raw || !path.isAbsolute(raw)) return false
  try {
    const st = await fsp.stat(raw)
    if (!st.isDirectory()) return false
    await fsp.access(raw, require('fs').constants.W_OK)
    return true
  } catch {
    return false
  }
}

/**
 * @param {{
 *   getMainWindow: () => import('electron').BrowserWindow | null,
 *   getLyricsWindow: () => import('electron').BrowserWindow | null,
 *   onCloseActionChanged?: (action: 'quit' | 'tray') => void | Promise<void>,
 *   onMediaKeysChanged?: (enabled: boolean) => void | Promise<void>,
 *   onAutoLaunchChanged?: (enabled: boolean) => ApplyResult | void | Promise<ApplyResult | void>,
 *   onGlobalShortcutsChanged?: (enabled: boolean) => void | Promise<void>,
 *   onDownloadSettingsChanged?: (settings: DownloadSettings) => void | Promise<void>,
 *   onCacheSettingsChanged?: (settings: CacheSettings) => void | Promise<void>,
 *   onLibraryWatchChanged?: (folders: string[]) => void | Promise<void>,
 * }} options
 */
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
  /** @type {AppSettings} */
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

  /** @returns {void} */
  function writeAppSettings() {
    if (!writeFileAtomic(APP_SETTINGS_FILE, JSON.stringify(appSettings))) {
      throw new Error('设置文件写入失败')
    }
  }

  // 三个 UI 设置接口统一返回这一份 DTO，前端不需要猜哪个接口缺哪个字段。
  /** @returns {AppSettings} */
  function publicSettings() {
    return {
      closeAction: appSettings.closeAction,
      theme: appSettings.theme,
      fontScale: appSettings.fontScale,
      liquidGlass: appSettings.liquidGlass,
      mediaKeys: appSettings.mediaKeys,
      reduceMotion: appSettings.reduceMotion,
      audioQuality: appSettings.audioQuality,
      playback: appSettings.playback,
      downloads: appSettings.downloads,
      cache: appSettings.cache,
      system: appSettings.system,
      sources: appSettings.sources,
      libraryWatch: appSettings.libraryWatch,
      shortcuts: appSettings.shortcuts,
      lyrics: appSettings.lyrics,
      schemaVersion: appSettings.schemaVersion,
    }
  }

  // 模块加载期不再做同步磁盘读取；拿到用户配置后再校验/迁移一次。
  async function load() {
    /** @type {Record<string, unknown>} */
    let raw = {}
    const fsp = require('fs').promises
    try {
      const parsed = JSON.parse(await fsp.readFile(APP_SETTINGS_FILE, 'utf8'))
      if (parsed && typeof parsed === 'object') raw = /** @type {Record<string, unknown>} */ (parsed)
    } catch {}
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
    /** @type {Record<string, unknown>} */
    const cleanRaw = {}
    for (const key of allowedKeys)
      if (Object.prototype.hasOwnProperty.call(raw, key)) cleanRaw[key] = raw[key]
    appSettings = /** @type {AppSettings} */ ({
      ...appSettings,
      ...cleanRaw,
      schemaVersion: APP_SETTINGS_SCHEMA,
    })
    if (appSettings.closeAction !== 'tray') appSettings.closeAction = 'quit'
    appSettings.audioQuality = sanitizeAudioQuality(appSettings.audioQuality)
    appSettings.playback = sanitizePlaybackSettings(appSettings.playback)
    appSettings.downloads = sanitizeDownloadSettings(appSettings.downloads)
    appSettings.cache = sanitizeCacheSettings(appSettings.cache)
    appSettings.system = sanitizeSystemSettings(appSettings.system)
    appSettings.sources = sanitizeSourceSettings(appSettings.sources)
    appSettings.libraryWatch = sanitizeLibraryWatchSettings(appSettings.libraryWatch)
    // 重启后把已持久化的目录重新登记为“选择器确认过的目录”。
    // 只有磁盘上真实存在且可写的目录才登记；失效路径直接清掉，避免下次写盘失败。
    if (appSettings.downloads.dir) {
      if (await usableDirectory(appSettings.downloads.dir)) trustedPaths.approve(appSettings.downloads.dir)
      else appSettings.downloads.dir = ''
    }
    if (appSettings.cache.dir) {
      if (await usableDirectory(appSettings.cache.dir)) trustedPaths.approve(appSettings.cache.dir)
      else appSettings.cache.dir = ''
    }
    /** @type {string[]} */
    const watchFolders = []
    for (const folder of appSettings.libraryWatch.folders) {
      if (await usableDirectory(folder)) {
        trustedPaths.approve(folder)
        watchFolders.push(folder)
      }
    }
    appSettings.libraryWatch.folders = watchFolders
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

  /**
   * @param {import('electron').IpcMain} ipcMain
   * @param {{ isMainContentSender: (event: import('electron').IpcMainInvokeEvent) => boolean }} options
   */
  function register(ipcMain, { isMainContentSender }) {
    // 桌面歌词窗不是主内容窗，但它必须能读写自己那份偏好；两个窗口都放行，其余窗口仍由 main.cjs 的注册层统一拒绝。
    /** @param {import('electron').IpcMainInvokeEvent} event */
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

    ipcMain.handle('set-close-action', async (event, /** @type {{ action?: unknown }} */ { action } = {}) => {
      if (!isMainContentSender(event)) return { ok: false }
      if (action !== 'tray' && action !== 'quit') return { ok: false }
      const prevAction = appSettings.closeAction
      appSettings.closeAction = action
      try {
        writeAppSettings()
        await onCloseActionChanged?.(action)
        const win = getMainWindow()
        if (win && !win.isDestroyed()) win.webContents.send('close-action-changed', action)
        return { ok: true }
      } catch (/** @type {any} */ err) {
        // 写盘失败必须回滚内存值，否则界面提示失败但行为已变。
        appSettings.closeAction = prevAction
        console.error('[星星Music] 关窗行为写入失败:', errorMessage(err))
        return { ok: false, msg: '设置保存失败' }
      }
    })
    // 主题 / 字号设置读写（与关窗行为共用 xx-app-settings.json）
    ipcMain.handle('get-ui-settings', async () => publicSettings())
    ipcMain.handle(
      'set-ui-settings',
      async (event, /** @type {{ patch?: unknown }} */ { patch: patchRaw } = {}) => {
        if (!isMainContentSender(event)) return { ok: false }
        const patch = asRecord(patchRaw)
        const systemPatch = asRecord(patch.system)
        if (!patchRaw || typeof patchRaw !== 'object') return { ok: false }
        const prev = JSON.parse(JSON.stringify(appSettings))
        if (patch.theme === 'dark' || patch.theme === 'light') {
          appSettings.theme = patch.theme
          const win = getMainWindow()
          try {
            if (win && !win.isDestroyed()) win.setBackgroundColor(themeBackground(patch.theme))
          } catch {}
          const lw = getLyricsWindow()
          try {
            if (lw && !lw.isDestroyed()) lw.setBackgroundColor('#00000000')
          } catch {}
        }
        if (typeof patch.fontScale === 'number' && [0.9, 1, 1.1, 1.2].includes(patch.fontScale)) {
          appSettings.fontScale = patch.fontScale
        }
        if (typeof patch.liquidGlass === 'number' && Number.isFinite(patch.liquidGlass)) {
          appSettings.liquidGlass = Math.min(1, Math.max(0, patch.liquidGlass))
        }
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
        if (patch.lyrics && typeof patch.lyrics === 'object') {
          appSettings.lyrics = sanitizeLyricsSettings({ ...appSettings.lyrics, ...patch.lyrics })
        }
        try {
          // 先跑可能失败的运行时副作用，全部成功后再落盘；任何一步失败都回滚内存与已应用的副作用。
          if (typeof systemPatch.autoLaunch === 'boolean') {
            const applied = await onAutoLaunchChanged?.(appSettings.system.autoLaunch)
            if (applied && applied.ok === false) throw new Error(applied.msg || '开机自启设置失败')
          }
          if (patch.mediaKeys !== undefined) await onMediaKeysChanged?.(appSettings.mediaKeys)
          if (typeof systemPatch.globalShortcuts === 'boolean')
            await onGlobalShortcutsChanged?.(appSettings.system.globalShortcuts)
          if (patch.downloads) await onDownloadSettingsChanged?.(appSettings.downloads)
          if (patch.cache) await onCacheSettingsChanged?.(appSettings.cache)
          if (patch.libraryWatch) await onLibraryWatchChanged?.(appSettings.libraryWatch.folders)
          writeAppSettings()
          return {
            ok: true,
            settings: publicSettings(),
          }
        } catch (/** @type {any} */ err) {
          appSettings = prev
          // 磁盘可能已写成功（写盘之后的步骤才失败）；把旧值重新原子写回，避免重启后新值复活。
          try {
            writeAppSettings()
          } catch {}
          const win = getMainWindow()
          try {
            if (win && !win.isDestroyed()) win.setBackgroundColor(themeBackground(prev.theme))
          } catch {}
          // 内存与磁盘回滚后，系统注册项/监听器也要回到旧值。
          try {
            if (typeof systemPatch.autoLaunch === 'boolean')
              await onAutoLaunchChanged?.(prev.system.autoLaunch)
            if (patch.mediaKeys !== undefined) await onMediaKeysChanged?.(prev.mediaKeys)
            if (typeof systemPatch.globalShortcuts === 'boolean')
              await onGlobalShortcutsChanged?.(prev.system.globalShortcuts)
            if (patch.downloads) await onDownloadSettingsChanged?.(prev.downloads)
            if (patch.cache) await onCacheSettingsChanged?.(prev.cache)
            if (patch.libraryWatch) await onLibraryWatchChanged?.(prev.libraryWatch.folders)
          } catch {}
          console.error('[星星Music] UI 设置写入失败:', errorMessage(err))
          return { ok: false, msg: errorMessage(err) || '设置保存失败' }
        }
      },
    )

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
        // 与 set-ui-settings 同一事务边界：副作用先成功，再落盘；失败时恢复旧值与旧副作用。
        await onCloseActionChanged?.(appSettings.closeAction)
        await onMediaKeysChanged?.(appSettings.mediaKeys)
        const auto = await onAutoLaunchChanged?.(appSettings.system.autoLaunch)
        if (auto && auto.ok === false) throw new Error(auto.msg || '开机自启设置失败')
        await onGlobalShortcutsChanged?.(appSettings.system.globalShortcuts)
        await onDownloadSettingsChanged?.(appSettings.downloads)
        await onCacheSettingsChanged?.(appSettings.cache)
        await onLibraryWatchChanged?.(appSettings.libraryWatch.folders)
        writeAppSettings()
      } catch (/** @type {any} */ err) {
        appSettings = prev
        try {
          writeAppSettings()
        } catch {}
        try {
          await onCloseActionChanged?.(prev.closeAction)
          await onMediaKeysChanged?.(prev.mediaKeys)
          await onAutoLaunchChanged?.(prev.system.autoLaunch)
          await onGlobalShortcutsChanged?.(prev.system.globalShortcuts)
          await onDownloadSettingsChanged?.(prev.downloads)
          await onCacheSettingsChanged?.(prev.cache)
          await onLibraryWatchChanged?.(prev.libraryWatch.folders)
        } catch {}
        console.error('[星星Music] 重置设置写入失败:', errorMessage(err))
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
      } catch {}
      return { ok: true, settings: publicSettings() }
    })

    // 桌面歌词偏好：主窗设置页与浮窗共用。浮窗自己改（字号/排版/锁定）也走这里，落盘后再广播，两个界面不会各说各话。
    ipcMain.handle('desktop-lyrics-prefs-get', async (event) => {
      if (!isMainContentSender(event) && !isLyricsSender(event)) return { ok: false }
      return { ok: true, lyrics: appSettings.lyrics }
    })
    ipcMain.handle(
      'desktop-lyrics-prefs-set',
      async (event, /** @type {{ patch?: unknown }} */ { patch: patchRaw } = {}) => {
        if (!isMainContentSender(event) && !isLyricsSender(event)) return { ok: false }
        const patch = asRecord(patchRaw)
        if (!patchRaw || typeof patchRaw !== 'object') return { ok: false }
        const prev = appSettings.lyrics
        const next = sanitizeLyricsSettings({ ...prev, ...patch, configured: true })
        appSettings.lyrics = next
        try {
          writeAppSettings()
        } catch (/** @type {any} */ err) {
          appSettings.lyrics = prev
          console.error('[星星Music] 桌面歌词设置写入失败:', errorMessage(err))
          return { ok: false, msg: '设置保存失败' }
        }
        // 置顶是窗口属性，不只是偏好：写入时同步应用到浮窗，设置页开关能立即见效。
        if (patch.pin !== undefined) {
          const lw = getLyricsWindow()
          try {
            if (lw && !lw.isDestroyed()) lw.setAlwaysOnTop(next.pin, 'screen-saver')
          } catch {}
        }
        broadcastLyricsPrefs()
        return { ok: true, lyrics: next }
      },
    )
  }

  // 缓存目录只由主进程目录选择器写入；这里先登记为可信路径，再落盘。
  // 运行中的缓存实例仍指向旧目录，下次启动由 audioCache.setDir + migrateFrom 迁移。
  function setCacheDir(/** @type {string} */ dir) {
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
    } catch (/** @type {any} */ err) {
      appSettings.cache = prev
      return { ok: false, msg: errorMessage(err) || '设置保存失败' }
    }
    return { ok: true, cache: next }
  }

  function resetCacheDir() {
    const prev = appSettings.cache
    if (!prev.dir) return { ok: true, cache: prev }
    appSettings.cache = { ...prev, dir: '' }
    try {
      writeAppSettings()
    } catch (/** @type {any} */ err) {
      appSettings.cache = prev
      return { ok: false, msg: errorMessage(err) || '设置保存失败' }
    }
    return { ok: true, cache: appSettings.cache }
  }

  // 托盘菜单只改这两个系统级开关；统一走这里做类型校验、落盘、副作用与广播，
  // 不再让托盘直接改内存对象绕过设置模块。
  async function updateTraySettings(/** @type {{ mediaKeys?: boolean, closeAction?: string }} */ patch = {}) {
    const prev = appSettings
    let next = { ...prev }
    if (patch.mediaKeys !== undefined) next.mediaKeys = patch.mediaKeys === true
    if (patch.closeAction !== undefined) next.closeAction = patch.closeAction === 'tray' ? 'tray' : 'quit'
    appSettings = next
    try {
      await onMediaKeysChanged?.(next.mediaKeys)
      await onCloseActionChanged?.(next.closeAction)
      writeAppSettings()
    } catch (/** @type {any} */ err) {
      appSettings = prev
      try {
        await onMediaKeysChanged?.(prev.mediaKeys)
        await onCloseActionChanged?.(prev.closeAction)
      } catch {}
      return { ok: false, msg: errorMessage(err) || '设置保存失败' }
    }
    const win = getMainWindow()
    if (win && !win.isDestroyed()) {
      if (patch.mediaKeys !== undefined) win.webContents.send('media-keys-changed', next.mediaKeys)
      if (patch.closeAction !== undefined) win.webContents.send('close-action-changed', next.closeAction)
    }
    return { ok: true, settings: next }
  }

  return {
    register,
    load,
    get: () => appSettings,
    write: writeAppSettings,
    updateTraySettings,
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
