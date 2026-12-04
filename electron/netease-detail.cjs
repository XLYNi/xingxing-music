/* 网易云音源 · 按 id 批量取歌曲详情，供搜索补封面与收藏分页复用。 */
const { post } = require('./netease-http.cjs')

/**
 * @typedef {{
 *   id?: string | number,
 *   name?: string,
 *   album?: { name?: string, picUrl?: string, blurPicUrl?: string },
 *   al?: { name?: string, picUrl?: string, blurPicUrl?: string },
 *   artists?: Array<string | { name?: string }>,
 *   ar?: Array<string | { name?: string }>,
 *   singer?: Array<string | { name?: string }>,
 *   picUrl?: string,
 *   duration?: number,
 *   dt?: number,
 *   interval?: number,
 * }} NeteaseSong
 */

// 按 id 批量取歌曲详情（每次 limit 个，规避过长）
/**
 * @param {Array<string | number>} ids
 * @param {{ failedPages?: number } | null} [stats]
 * @param {AbortSignal | null} [signal]
 * @returns {Promise<NeteaseSong[]>}
 */
async function getSongsByIds(ids, stats = null, signal) {
  /** @type {NeteaseSong[]} */
  const out = []
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500)
    try {
      const j = await post(
        '/weapi/v3/song/detail',
        {
          c: JSON.stringify(chunk.map((id) => ({ id }))),
        },
        signal,
      )
      out.push(.../** @type {NeteaseSong[]} */ (/** @type {unknown} */ (j.songs || [])))
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') throw err
      // 记录失败批次，调用方（收藏）需要据此标记 partial。
      if (stats) stats.failedPages = (stats.failedPages || 0) + 1
    }
  }
  return out
}

module.exports = { getSongsByIds }
