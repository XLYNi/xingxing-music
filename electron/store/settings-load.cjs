/* 应用设置 · 读盘与白名单迁移。加载期不做同步读，拿到用户配置后再统一收敛。 */
const fsp = require('fs').promises
const { errorMessage, isEnoent } = require('../lib/errors.cjs')
const trustedPaths = require('./trusted-paths.cjs')
const {
  APP_SETTINGS_FILE,
  APP_SETTINGS_SCHEMA,
  sanitizeAudioQuality,
  sanitizeCacheSettings,
  sanitizeDownloadSettings,
  sanitizeLibraryWatchSettings,
  sanitizeLyricsSettings,
  sanitizePlaybackSettings,
  sanitizeShortcuts,
  sanitizeSourceSettings,
  sanitizeSystemSettings,
  usableDirectory,
} = require('./settings-sanitize.cjs')

/** @typedef {import('./settings-sanitize.cjs').AppSettings} AppSettings */

const ALLOWED_KEYS = [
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

/**
 * 设置文件读不出来或不是合法对象时先留一份 `.corrupt-<时间戳>` 原件，再回落默认值。
 * 后续任何一次设置写盘都会覆盖主文件，不备份就再也找不回用户原来的主题/快捷键/音源偏好。
 * @param {string} reason
 */
async function backupCorruptSettings(reason) {
  const backup = APP_SETTINGS_FILE + '.corrupt-' + Date.now()
  try {
    await fsp.copyFile(APP_SETTINGS_FILE, backup)
    console.error(`[settings] 设置文件损坏，已备份到 ${backup} 并回落默认设置：${reason}`)
  } catch (err) {
    console.error(`[settings] 设置文件损坏且备份失败，已回落默认设置：${reason} / ${errorMessage(err)}`)
  }
}

/**
 * 读取设置文件并返回收敛后的完整对象；调用方用返回值替换内存态。
 * @param {AppSettings} current
 * @returns {Promise<AppSettings>}
 */
async function loadAppSettings(current) {
  /** @type {Record<string, unknown>} */
  let raw = {}
  /** @type {string | null} */
  let text = null
  try {
    text = await fsp.readFile(APP_SETTINGS_FILE, 'utf8')
  } catch (err) {
    // 首次运行没有设置文件属正常情况；其他读取失败按损坏处理，避免静默丢配置。
    if (!isEnoent(err)) await backupCorruptSettings(errorMessage(err))
  }
  if (text != null) {
    try {
      const parsed = JSON.parse(text)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        raw = /** @type {Record<string, unknown>} */ (parsed)
      } else {
        await backupCorruptSettings('设置文件根节点不是对象')
      }
    } catch (err) {
      await backupCorruptSettings(errorMessage(err, 'JSON 解析失败'))
    }
  }
  // 设置文件只收白名单键；未知键不进入内存，也不回写，避免 schema 漂移。
  /** @type {Record<string, unknown>} */
  const cleanRaw = {}
  for (const key of ALLOWED_KEYS) if (Object.prototype.hasOwnProperty.call(raw, key)) cleanRaw[key] = raw[key]
  /** @type {AppSettings} */
  let next = /** @type {AppSettings} */ ({
    ...current,
    ...cleanRaw,
    schemaVersion: APP_SETTINGS_SCHEMA,
  })
  if (next.closeAction !== 'tray') next.closeAction = 'quit'
  next.audioQuality = sanitizeAudioQuality(next.audioQuality)
  next.playback = sanitizePlaybackSettings(next.playback)
  next.downloads = sanitizeDownloadSettings(next.downloads)
  next.cache = sanitizeCacheSettings(next.cache)
  next.system = sanitizeSystemSettings(next.system)
  next.sources = sanitizeSourceSettings(next.sources)
  next.libraryWatch = sanitizeLibraryWatchSettings(next.libraryWatch)
  // 重启后把已持久化的目录重新登记为“选择器确认过的目录”。
  // 只有磁盘上真实存在且可写的目录才登记；失效路径直接清掉，避免下次写盘失败。
  if (next.downloads.dir) {
    if (await usableDirectory(next.downloads.dir)) trustedPaths.approve(next.downloads.dir)
    else next.downloads.dir = ''
  }
  if (next.cache.dir) {
    if (await usableDirectory(next.cache.dir)) trustedPaths.approve(next.cache.dir)
    else next.cache.dir = ''
  }
  /** @type {string[]} */
  const watchFolders = []
  for (const folder of next.libraryWatch.folders) {
    if (await usableDirectory(folder)) {
      trustedPaths.approve(folder)
      watchFolders.push(folder)
    }
  }
  next.libraryWatch.folders = watchFolders
  next.shortcuts = sanitizeShortcuts(next.shortcuts)
  if (next.reduceMotion !== true) next.reduceMotion = false
  // 主题（light/dark/system）与字号缩放（0.9/1/1.1/1.2）。读入时做白名单校验，防止坏值污染界面。
  if (next.mediaKeys !== true) next.mediaKeys = false
  if (next.theme !== 'dark' && next.theme !== 'light' && next.theme !== 'system') next.theme = 'light'
  if (![0.9, 1, 1.1, 1.2].includes(next.fontScale)) next.fontScale = 1
  // 「Liquid Glass」：连续档位 0–1（0 最清澈、.5 默认、1 最着色）。
  // 旧版的 reduceTransparency 是二值实色面，读盘时迁移一次：true → 1，false → 默认。
  if (typeof next.liquidGlass !== 'number' || !Number.isFinite(next.liquidGlass)) {
    next.liquidGlass = next.reduceTransparency === true ? 1 : 0.5
  }
  next.liquidGlass = Math.min(1, Math.max(0, next.liquidGlass))
  next.lyrics = sanitizeLyricsSettings(next.lyrics)
  delete next.reduceTransparency
  return next
}

module.exports = { loadAppSettings }
