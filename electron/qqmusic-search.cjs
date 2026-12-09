/* QQ 音乐搜索：client_search_cp 直查 + smartbox 输入联想，返回前端统一曲目结构/联想词。 */
const { request, requestOnce } = require('./qqmusic-client.cjs')

/** @typedef {import('./qqmusic-types.cjs').QqSearchResponse} QqSearchResponse */
/** @typedef {import('./qqmusic-types.cjs').QqMappedTrack} QqMappedTrack */
/** @typedef {{ word: string, type: 'song'|'singer'|'album'|'mv', sub: string }} QqSuggestItem */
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

/*
 * 输入联想走 smartbox：一次请求同时带回单曲/歌手/专辑/MV 四类实体。
 * 它只给实体名，不给 "xxx dj / 0.8x" 这类查询补全；联想词的职责是"把用户带到正确的搜索词"，
 * 实体名已经够用，也多一层"点一下就是一首确定的歌"的确定性。
 */
const SUGGEST_URL =
  'https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg?format=json&g_tk=5381' +
  '&inCharset=utf-8&outCharset=utf-8&platform=yqq.json&needNewCode=0&key='

/**
 * smartbox 响应 → 联想词。去重、单曲优先；空词/超长词直接丢弃。
 * 纯函数，单测直接喂 fixture，不经过网络。
 * @param {unknown} json
 * @returns {QqSuggestItem[]}
 */
function mapSuggest(json) {
  const data = /** @type {{ data?: Record<string, { itemlist?: unknown[] }> }} */ (json)?.data || {}
  /** @type {QqSuggestItem[]} */
  const out = []
  const seen = /** @type {Set<string>} */ (new Set())
  /** @param {unknown} word @param {QqSuggestItem['type']} type @param {unknown} sub */
  const add = (word, type, sub) => {
    const w = String(word || '').trim()
    if (!w || w.length > 40 || seen.has(w)) return
    seen.add(w)
    out.push({ word: w, type, sub: String(sub || '').trim() })
  }
  /** @param {unknown} bucket */
  const items = (bucket) => {
    const list = /** @type {{ itemlist?: unknown[] }} */ (bucket)?.itemlist
    return Array.isArray(list) ? list : []
  }
  /** @param {unknown} it @param {string} key */
  const value = (it, key) =>
    it && typeof it === 'object' ? /** @type {Record<string, unknown>} */ (it)[key] : ''
  for (const it of items(data.song)) add(value(it, 'name'), 'song', value(it, 'singer'))
  for (const it of items(data.singer)) add(value(it, 'name'), 'singer', '歌手')
  for (const it of items(data.album)) add(value(it, 'name'), 'album', value(it, 'singer'))
  for (const it of items(data.mv)) add(value(it, 'name'), 'mv', value(it, 'singer'))
  return out.slice(0, 8)
}

/**
 * 搜索联想。高频短请求，不走 withSourceRetry：失败就让下拉空着，比多等一轮重试好。
 * @param {string} keyword
 * @param {AbortSignal | null} [signal]
 * @returns {Promise<QqSuggestItem[]>}
 */
async function suggest(keyword, signal) {
  const kw = String(keyword || '').trim()
  if (!kw || kw.length > 40) return []
  const json = await requestOnce(SUGGEST_URL + encodeURIComponent(kw), { signal })
  return mapSuggest(json)
}

module.exports = { search, suggest, mapSuggest }
