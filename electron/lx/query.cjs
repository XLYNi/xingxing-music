/**
 * 搜索词清洗
 *
 * 去掉标题里的括号补充说明与 HTML 空格，再拼成“歌手 + 歌名”。
 * 取流兜底和歌词兜底共用同一套口径，避免同一首歌在两个链路里搜出不同结果。
 * @param {string} title
 * @param {string} artist
 */
function cleanQuery(title, artist) {
  const clean = String(title || '')
    .replace(/&nbsp;/g, ' ')
    .replace(/[（(]([^）)]*)[）)]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return [artist, clean].filter(Boolean).join(' ')
}

module.exports = { cleanQuery }
