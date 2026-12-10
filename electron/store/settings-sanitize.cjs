/* 应用设置：默认值、白名单收敛与目录校验。所有外部输入都在这里收口，坏值回落默认。 */
const path = require('path')
const fsp = require('fs').promises
const { dataFile } = require('../data-path.cjs')
const trustedPaths = require('./trusted-paths.cjs')
const { asRecord } = require('../lib/as-record.cjs')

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
 * @typedef {object} AppSettings
 * @property {'quit' | 'tray'} closeAction
 * @property {'light' | 'dark' | 'system'} theme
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
// 「跟随系统」不能把字面量 system 直接拿去比色，必须由调用方把当前系统明暗传进来，否则永远落到浅色分支。
/**
 * @param {string} theme
 * @param {boolean} [systemDark]
 */
function themeBackground(theme, systemDark = false) {
  const resolved = theme === 'system' ? (systemDark ? 'dark' : 'light') : theme
  return resolved === 'dark' ? '#191b28' : '#f7f7f5'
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

module.exports = {
  APP_SETTINGS_FILE,
  APP_SETTINGS_SCHEMA,
  AUDIO_QUALITY_DEFAULT,
  CACHE_DEFAULT,
  DOWNLOAD_DEFAULT,
  LIBRARY_WATCH_DEFAULT,
  LYRICS_DEFAULT,
  PLAYBACK_DEFAULT,
  SHORTCUT_DEFAULT,
  SOURCES_DEFAULT,
  SYSTEM_DEFAULT,
  LX_PLATFORM_IDS,
  sanitizeAudioQuality,
  sanitizeCacheSettings,
  sanitizeDownloadSettings,
  sanitizeLibraryWatchSettings,
  sanitizeLyricsSettings,
  sanitizePlaybackSettings,
  sanitizeShortcuts,
  sanitizeSourceSettings,
  sanitizeSystemSettings,
  themeBackground,
  usableDirectory,
}
