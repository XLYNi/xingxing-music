/*
 * 落雪音源 · 平台偏好
 *
 * 主进程注册 IPC 时注入设置读取函数；搜索、榜单和 IPC 都通过这里拿当前启用平台，
 * 避免每个模块各自解释一份设置结构。
 */
const SOURCE_PLATFORM_IDS = ['tx', 'wy', 'kw', 'kg']
/** @typedef {{ enabled?: Record<string, boolean>, order?: string[] }} SourceSettings */
/** @type {null | (() => SourceSettings | null | undefined)} */
let readSourceSettings = null

/** @param {unknown} fn */
function configureSourceSettings(fn) {
  readSourceSettings = typeof fn === 'function' ? /** @type {() => SourceSettings | null | undefined} */ (fn) : null
}

function getSourcePrefs() {
  /** @type {SourceSettings | null | undefined} */
  let raw = null
  try {
    raw = readSourceSettings?.()
  } catch {}
  /** @type {Record<string, boolean>} */
  const enabled = {}
  for (const id of SOURCE_PLATFORM_IDS) {
    enabled[id] = raw?.enabled && typeof raw.enabled[id] === 'boolean' ? raw.enabled[id] : true
  }
  /** @type {string[]} */
  const order = []
  if (Array.isArray(raw?.order)) {
    for (const id of raw.order) {
      if (SOURCE_PLATFORM_IDS.includes(id) && !order.includes(id)) order.push(id)
    }
  }
  for (const id of SOURCE_PLATFORM_IDS) if (!order.includes(id)) order.push(id)
  return { enabled, order }
}
/** @param {unknown} boards */
function filterBoardsBySources(boards) {
  const prefs = getSourcePrefs()
  return (Array.isArray(boards) ? boards : []).filter(
    (b) => b && prefs.enabled[String(b.platform || '')],
  )
}

module.exports = {
  SOURCE_PLATFORM_IDS,
  configureSourceSettings,
  filterBoardsBySources,
  getSourcePrefs,
}
