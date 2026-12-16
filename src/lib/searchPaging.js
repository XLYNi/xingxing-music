/*
 * 搜索结果的分页判定与跨页去重
 *
 * 纯函数，不碰 React 状态：同一平台的同一曲目只保留一次，
 * 并把「是否还有下一页」的判断从各音源不一致的返回形状里收口。
 * 各源单页上限并不都是 20：优先信接口给的 hasMore/total，缺省才退回
 * 「本页返回满一页」。只看 >=20 会把单页上限更小的源误判成没有更多。
 */
/** @typedef {import('../types/models').SearchTrack} SearchTrack */
/** @typedef {{ ok?: boolean, list?: SearchTrack[], hasMore?: boolean, total?: number, msg?: string, aborted?: boolean, __timeout?: boolean }} SearchResponse */

export const SEARCH_PAGE_SIZE = 20
export const SEARCH_MAX_PAGES = 8

// 搜索结果跨页去重用：同一平台同一曲目只在列表里出现一次。
/** @param {SearchTrack} item @returns {string} */
export function resultKey(item) {
  const source = item?.__source || ''
  const platform = item?.platform || ''
  const id = item?.mid || item?.id || item?.songmid || ''
  return `${source}|${platform}|${id || `${item?.title || ''}@${item?.artist || ''}`}`
}

/** @param {SearchTrack[]} list @returns {SearchTrack[]} */
export function mergeUnique(list) {
  /** @type {Set<string>} */
  const seen = new Set()
  /** @type {SearchTrack[]} */
  const out = []
  for (const item of list) {
    const key = resultKey(item)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(item)
  }
  return out
}

/** @param {SearchResponse} res @param {number} page @param {number} listLength @returns {boolean} */
export function hasNextPage(res, page, listLength) {
  if (typeof res?.hasMore === 'boolean') return res.hasMore
  // 空页说明已经到底，哪怕 total 还没取满（源提前截断或去重导致）。
  if (!(listLength > 0)) return false
  const total = Number(res?.total)
  // 各源按 (page-1)*SEARCH_PAGE_SIZE 作为 offset 取数，已覆盖条数 = 本页 offset + 本页实际返回数。
  if (Number.isFinite(total) && total >= 0) {
    const offset = Math.max(0, Math.floor(Number(page) || 1) - 1) * SEARCH_PAGE_SIZE
    return offset + listLength < total
  }
  return listLength >= SEARCH_PAGE_SIZE
}
