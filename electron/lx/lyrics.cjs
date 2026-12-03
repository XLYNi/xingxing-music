/*
 * 落雪音源 · 歌词
 *
 * 腾讯、网易走官方歌词接口；酷我/酷狗原生接口失效或返回加密内容，
 * 统一用“歌名 + 歌手”搜索 QQ 曲库兜底。
 */
const qqmusic = require('../qqmusic.cjs')
const { requestAsync } = require('./http-client.cjs')
const { cleanQuery } = require('./query.cjs')
const { errorMessage } = require('../lib/errors.cjs')

// ---------- 取歌词 ----------
// 腾讯：直接复用 QQ 官方歌词接口；网易：官方歌词接口
// 酷我 / 酷狗：原生接口失效或返回加密内容，统一用「歌名+歌手」搜索 QQ 库兜底。
/**
 * @param {string} id
 */
async function neteaseLyricById(id) {
  const { body } = await requestAsync(
    'https://music.163.com/api/song/lyric?id=' + encodeURIComponent(id) + '&lv=-1&kv=-1&tv=-1&yv=1',
    { headers: { Referer: 'https://music.163.com/' }, timeout: 12000 },
  )
  if (!body?.lrc?.lyric) return null
  return { lyric: body.lrc.lyric, trans: body.tlyric?.lyric || '', yrc: body.yrc?.lyric || '' }
}

/**
 * @param {string} title
 * @param {string} artist
 */
/**
 * @param {string} title
 * @param {string} artist
 */
async function searchLyricFallback(title, artist) {
  const q = cleanQuery(title, artist)
  if (!q) return null
  const list = await qqmusic.search(q, 1, 5)
  const hit = list?.[0]
  if (!hit?.mid) return null
  const lyric = await qqmusic.getLyric(hit.mid)
  return lyric?.lyric ? lyric : null
}

/** @typedef {{ platform?: string, mid?: string|number, title?: string, artist?: string, musicInfo?: { name?: string, singer?: string, songmid?: string|number, id?: string|number } }} LyricTrack */

/**
 * @param {LyricTrack} track
 */
async function getLyric(track) {
  const platform = track.platform || 'tx'
  const info = track.musicInfo || {}
  // 腾讯：mid 即 songmid
  if (platform === 'tx') {
    const mid = info.songmid || info.id || track.mid
    if (mid) {
      try {
        const lyric = await qqmusic.getLyric(String(mid))
        if (lyric?.lyric) return { ok: true, ...lyric }
      } catch {
        /* 回落兜底 */
      }
    }
  }
  // 网易：音乐 id
  if (platform === 'wy') {
    const id = info.id || track.mid
    if (id) {
      try {
        const lyric = await neteaseLyricById(String(id))
        if (lyric) return { ok: true, ...lyric }
      } catch {
        /* 回落兜底 */
      }
    }
  }
  // 酷我 / 酷狗 及上述失败情况：按歌名+歌手兜底
  try {
    const lyric = await searchLyricFallback(String(track.title || info.name || ''), String(track.artist || info.singer || ''))
    if (lyric) return { ok: true, ...lyric }
  } catch (e) {
    return { ok: false, msg: errorMessage(e, '未找到歌词') }
  }
  return { ok: false, msg: '未找到歌词' }
}

module.exports = { getLyric }
