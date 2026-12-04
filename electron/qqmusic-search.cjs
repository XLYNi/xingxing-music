/* QQ 音乐搜索：client_search_cp 直查，返回前端统一曲目结构。 */
const { request } = require('./qqmusic-client.cjs')

/** @typedef {import('./qqmusic-types.cjs').QqSearchResponse} QqSearchResponse */
/** @typedef {import('./qqmusic-types.cjs').QqMappedTrack} QqMappedTrack */
// 搜索歌曲：返回 [{ mid, title, artist, album, duration, image }]
/**
 * @param {string} keyword
 * @param {number} [page]
 * @param {number} [count]
 * @param {AbortSignal | null} [signal]
 * @returns {Promise<QqMappedTrack[]>}
 */
async function search(keyword, page = 1, count = 20, signal) {
  const url =
    'https://c.y.qq.com/soso/fcgi-bin/client_search_cp?w=' +
    encodeURIComponent(keyword) +
    `&format=json&n=${count}&p=${page}`
  const json = /** @type {QqSearchResponse} */ (await request(url, { signal }))
  const list = json?.data?.song?.list || []
  return list.map((s) => ({
    mid: s.songmid,
    songid: s.songid,
    title: s.songname,
    artist: Array.isArray(s.singer) ? s.singer.map((x) => x.name || '').join(' / ') : '',
    album: s.albumname,
    duration: s.interval || 0,
    // albummid 为空时不能拼 URL：会拼出 T002R300x300M000.jpg 这种空 mid 地址，必然 404
    image: s.albummid
      ? `https://y.qq.com/music/photo_new/T002R300x300M000${s.albummid}.jpg?max_age=2592000`
      : '',
  }))
}

module.exports = { search }
