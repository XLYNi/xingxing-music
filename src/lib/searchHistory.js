/*
 * 搜索历史（localStorage 由 App 统一落盘）
 *
 * 只做「最新在前、去重、最多 12 条」的数组变换。
 * React 严格模式会双调用 updater，写 localStorage 是副作用，不能放在这里。
 */
export const MAX_SEARCH_HISTORY = 12

/** @param {string[]} prev @param {string} kw @returns {string[]} */
export function addHistoryEntry(prev, kw) {
  return [kw, ...prev.filter((x) => x !== kw)].slice(0, MAX_SEARCH_HISTORY)
}
