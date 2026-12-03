/**
 * 应用设置的默认值与规范化
 *
 * 设置从主进程读回时可能来自旧版本或被手工改坏。这里把结构收敛到当前 schema：
 * 未知字段丢弃、枚举值回退到默认、数组顺序去重并补齐全部平台。
 */

// Liquid Glass 的中间档就是视觉默认；向左更清澈，向右更着色。
export const DEFAULT_GLASS_LEVEL = 0.5

export const DEFAULT_PLAYBACK_PREFS = {
  defaultMode: 'order',
  restoreSession: true,
  autoSkipFailed: false,
  fadeInMs: 0,
  crossfadeMs: 0,
  outputDevice: '',
}

export const DEFAULT_DOWNLOAD_PREFS = { dir: '', concurrency: 3 }
export const CACHE_LIMIT_GB = [1, 2, 5, 10]
export const DEFAULT_CACHE_PREFS = { enabled: true, limitGb: 2, dir: '' }
export const DEFAULT_SYSTEM_PREFS = {
  autoLaunch: false,
  minimizeToTray: false,
  globalShortcuts: false,
}

export const SOURCE_PLATFORM_IDS = ['tx', 'wy', 'kw', 'kg']

export const DEFAULT_SOURCE_PREFS = {
  enabled: { tx: true, wy: true, kw: true, kg: true },
  order: [...SOURCE_PLATFORM_IDS],
}

export const DEFAULT_LIBRARY_WATCH = { folders: [] }

/** @param {unknown} input */
export function normalizeSourcePrefs(input) {
  const src = /** @type {Record<string, unknown>} */ (input && typeof input === 'object' ? input : {})
  /** @type {Record<string, boolean>} */
  const enabled = { ...DEFAULT_SOURCE_PREFS.enabled }
  if (src.enabled && typeof src.enabled === 'object') {
    const srcEnabled = /** @type {Record<string, unknown>} */ (src.enabled)
    for (const id of SOURCE_PLATFORM_IDS) {
      const value = srcEnabled[id]
      if (typeof value === 'boolean') enabled[id] = value
    }
  }
  /** @type {string[]} */
  const order = []
  if (Array.isArray(src.order)) {
    for (const id of src.order) {
      if (typeof id === 'string' && SOURCE_PLATFORM_IDS.includes(id) && !order.includes(id)) order.push(id)
    }
  }
  for (const id of SOURCE_PLATFORM_IDS) if (!order.includes(id)) order.push(id)
  return { enabled, order }
}

/** @param {unknown} input */
export function normalizeLibraryWatch(input) {
  const src = /** @type {Record<string, unknown>} */ (input && typeof input === 'object' ? input : {})
  const folders = Array.isArray(src.folders)
    ? src.folders.filter((f) => typeof f === 'string' && f.trim()).slice(0, 8)
    : []
  return { folders }
}

/** @param {unknown} input */
export function normalizeCachePrefs(input) {
  const src = /** @type {Record<string, unknown>} */ (input && typeof input === 'object' ? input : {})
  const limit = Number(src.limitGb)
  const limitGb = CACHE_LIMIT_GB.includes(limit) ? limit : DEFAULT_CACHE_PREFS.limitGb
  return {
    enabled: typeof src.enabled === 'boolean' ? src.enabled : DEFAULT_CACHE_PREFS.enabled,
    limitGb,
    dir: typeof src.dir === 'string' ? src.dir : '',
  }
}
