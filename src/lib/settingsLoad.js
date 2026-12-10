/**
 * 设置加载归一化
 *
 * 主进程 `getUISettings()` 返回的是「所有字段都可能缺失」的公开视图，且老版本
 * 可能只写了 `reduceTransparency` 没写 `liquidGlass`。这里把原始负载压成渲染层
 * 可直接使用的确定形状，让 useAppSettings 只负责 setState，不再重复做容错。
 */
import { DEFAULT_SHORTCUTS, normalizeShortcuts } from './shortcutKeys.js'
import {
  DEFAULT_DOWNLOAD_PREFS,
  DEFAULT_GLASS_LEVEL,
  DEFAULT_LIBRARY_WATCH,
  DEFAULT_PLAYBACK_PREFS,
  DEFAULT_SOURCE_PREFS,
  DEFAULT_SYSTEM_PREFS,
  normalizeLibraryWatch,
  normalizeSourcePrefs,
} from './settingsNormalize.js'

/** @typedef {import('../types/settings').UISettingsPayload} UISettingsPayload */
/** @typedef {import('../types/settings').PlaybackPrefs} PlaybackPrefs */
/** @typedef {import('../types/settings').DownloadPrefs} DownloadPrefs */
/** @typedef {import('../types/settings').SystemPrefs} SystemPrefs */
/** @typedef {import('../types/settings').SourcePrefs} SourcePrefs */
/** @typedef {import('../types/settings').LibraryWatch} LibraryWatch */
/** @typedef {Record<string, string>} Shortcuts */

/**
 * @typedef {Object} NormalizedUISettings
 * @property {'light' | 'dark' | 'system'} theme
 * @property {number} liquidGlass
 * @property {PlaybackPrefs} playback
 * @property {DownloadPrefs} downloads
 * @property {SystemPrefs} system
 * @property {SourcePrefs} sources
 * @property {LibraryWatch} libraryWatch
 * @property {Shortcuts} shortcuts
 * @property {boolean} mediaKeys
 * @property {boolean} reduceMotion
 */

/**
 * @param {UISettingsPayload | undefined | null} payload
 * @returns {NormalizedUISettings}
 */
export function normalizeUISettingsPayload(payload) {
  const s = payload || {}
  const levelValue = s.liquidGlass
  // 老版本只有 reduceTransparency 开关：开启等价于「最不透明」档位。
  const storedLevel =
    typeof levelValue === 'number' && Number.isFinite(levelValue)
      ? levelValue
      : s.reduceTransparency === true
        ? 1
        : DEFAULT_GLASS_LEVEL
  return {
    theme: s.theme === 'dark' || s.theme === 'system' ? s.theme : 'light',
    liquidGlass: Math.min(1, Math.max(0, storedLevel)),
    playback: /** @type {PlaybackPrefs} */ ({ ...DEFAULT_PLAYBACK_PREFS, ...(s.playback || {}) }),
    downloads: /** @type {DownloadPrefs} */ ({ ...DEFAULT_DOWNLOAD_PREFS, ...(s.downloads || {}) }),
    system: /** @type {SystemPrefs} */ ({ ...DEFAULT_SYSTEM_PREFS, ...(s.system || {}) }),
    sources: /** @type {SourcePrefs} */ (normalizeSourcePrefs(s.sources ?? DEFAULT_SOURCE_PREFS)),
    libraryWatch: /** @type {LibraryWatch} */ (
      normalizeLibraryWatch(s.libraryWatch ?? DEFAULT_LIBRARY_WATCH)
    ),
    shortcuts: /** @type {Shortcuts} */ (normalizeShortcuts(s.shortcuts ?? DEFAULT_SHORTCUTS)),
    mediaKeys: s.mediaKeys === true,
    reduceMotion: s.reduceMotion === true,
  }
}

/**
 * 把主题偏好解析成实际生效的明暗。`system` 交给系统决定，其余原样收敛。
 * 单独导出是为了让「跟随系统」能在单测里用假值直接验证，不依赖媒体查询。
 * @param {string} mode
 * @param {boolean} systemDark
 * @returns {'light' | 'dark'}
 */
export function resolveTheme(mode, systemDark) {
  if (mode === 'system') return systemDark ? 'dark' : 'light'
  return mode === 'dark' ? 'dark' : 'light'
}

/**
 * 把归一化后的界面偏好写回 DOM：主题、字号、玻璃档位、降低动效。
 * 字号单独传入：档位常量在 prefs.ts，而本文件属于纯 JS 类型层，不能引 .ts。
 * 拆成纯函数是为了让「读了设置却没反映到界面」这类问题能被单测直接盯住。
 * @param {NormalizedUISettings} settings
 * @param {number} fontScale
 * @param {boolean} [systemDark]
 */
export function applyUISettingsToDom(settings, fontScale, systemDark = false) {
  const root = document.documentElement
  // data-theme 只能是 light/dark：所有 CSS 分支都按这两个值写，落 'system' 会让整套配色失效。
  root.setAttribute('data-theme', resolveTheme(settings.theme, systemDark))
  root.setAttribute('data-reduce-motion', settings.reduceMotion ? 'true' : 'false')
  root.style.setProperty('--fs', String(fontScale))
  root.style.setProperty('--lg-level', String(settings.liquidGlass))
}
