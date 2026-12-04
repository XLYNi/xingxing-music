/**
 * 歌词候选归并与来源标记。
 *
 * 三个平台的搜索返回结构不同，但候选必须记住自己属于哪首歌（__trackKey）：
 * 换歌后点旧候选不能把旧歌歌词套到新曲。这里只做纯数据归并，不发请求。
 *
 * @typedef {import('../types/models').Track} Track
 * @typedef {{ key: string, lines: Array<{ time: number, end?: number, text: string, trans?: string, chars?: Array<{ text: string, start: number, dur: number }> }>, label?: string }} LyricOverride
 * @typedef {Track & { __source: 'qq' | 'netease' | 'lx', __trackKey?: string }} LyricCandidate
 */

/**
 * @param {{ ok?: boolean, list?: Track[] } | null | undefined} result
 * @param {number} limit
 * @returns {Track[]}
 */
function take(result, limit) {
  return result?.ok && Array.isArray(result.list) ? result.list.slice(0, limit) : []
}

/**
 * 把三个平台的搜索结果合成一个带来源的候选列表。顺序固定为 QQ、网易云、落雪，
 * 与界面上的分组顺序一致；空结果不占位。
 * @param {{ qq?: { ok?: boolean, list?: Track[] } | null, ne?: { ok?: boolean, list?: Track[] } | null, lx?: { ok?: boolean, list?: Track[] } | null }} results
 * @param {string | undefined} trackKey
 * @returns {LyricCandidate[]}
 */
export function collectLyricCandidates(results, trackKey) {
  /** @type {LyricCandidate[]} */
  const list = []
  for (const track of take(results.qq, 6)) {
    list.push({ ...track, __source: 'qq', __trackKey: trackKey })
  }
  for (const track of take(results.ne, 6)) {
    list.push({ ...track, __source: 'netease', __trackKey: trackKey })
  }
  for (const track of take(results.lx, 8)) {
    list.push({ ...track, __source: 'lx', __trackKey: trackKey })
  }
  return list
}
