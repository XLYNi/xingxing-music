/* 曲目解析：LRC 解析与"原始条目 → 播放器曲目"归一化。无副作用。 */
import { parseName } from './trackUtils.js'

/** @typedef {import('../types/electronApi').LocalAudioFile} LocalAudioFile */
/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../types/models').TrackAlt} TrackAlt */
/** @typedef {{ __source?: string, platform?: string, mid?: string, id?: string, songmid?: string, title?: string, artist?: string, image?: string | null, duration?: number, musicInfo?: Record<string, unknown>, [field: string]: unknown }} OnlineTrackRaw */

/**
 * 热度榜把同一首歌在四个平台合并成一条。播放时主源可能无版权/无音源，
 * 这里把其余平台条目收成 alts，交给播放层按顺序回退。
 * @param {OnlineTrackRaw} item
 * @returns {TrackAlt[]}
 */
function lxAlts(item) {
  const variants = /** @type {Record<string, { item?: OnlineTrackRaw }> | undefined} */ (item.heatVariants)
  if (!variants || typeof variants !== 'object') return []
  /** @type {TrackAlt[]} */
  const alts = []
  /** @type {Set<string>} */
  const seen = new Set()
  for (const [platform, variant] of Object.entries(variants)) {
    const raw = variant?.item
    if (!raw || typeof raw !== 'object') continue
    const altPlatform = raw.platform || platform
    if (altPlatform === item.platform) continue
    const mid = raw.mid || raw.id || raw.songmid
    if (!altPlatform || !mid) continue
    const key = altPlatform + ':' + mid
    if (seen.has(key)) continue
    seen.add(key)
    alts.push({
      platform: altPlatform,
      mid,
      title: cleanTitle(raw.title),
      artist: cleanTitle(raw.artist),
      duration: raw.duration,
      musicInfo: raw.musicInfo,
    })
  }
  return alts
}

/** @param {string} lrc */
export function parseLrc(lrc) {
  if (!lrc) return []
  // 时间标签只保留两种无歧义格式：
  //   [mm:ss]、[mm:ss.xx]、[mm:ss:xx]（冒号后是实现约定的百分秒，不是小时）
  //   [hh:mm:ss.xx]（四段且最后一段用小数点，用于超过 1 小时的曲目）
  // 三段的 [00:12:34] 按 LRC 常见写法解析为 12.34 秒；只有带小时标记的
  // 四段 [01:02:03.500] 才按 1 小时 2 分 3.5 秒处理。
  const tagRegex = /\[(\d{1,2}):(\d{2}):(\d{2})\.(\d{1,3})\]|\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g
  const result = []
  for (const line of lrc.split(/\r?\n/)) {
    const tags = [...line.matchAll(tagRegex)]
    if (!tags.length) continue
    const text = line.replace(tagRegex, '').trim()
    if (!text) continue
    for (const m of tags) {
      let hour, min, sec, frac
      if (m[1] !== undefined) {
        hour = parseInt(m[1], 10)
        min = parseInt(m[2], 10)
        sec = parseInt(m[3], 10)
        frac = m[4] ? parseInt(m[4].padEnd(3, '0').slice(0, 3), 10) / 1000 : 0
      } else {
        hour = 0
        min = parseInt(m[5], 10)
        sec = parseInt(m[6], 10)
        frac = m[7] ? parseInt(m[7].padEnd(3, '0').slice(0, 3), 10) / 1000 : 0
      }
      // 秒必须落在 0–59，[00:99.00] 这类坏标签直接丢弃，不能当成 99 秒。
      if (!Number.isFinite(min) || !Number.isFinite(sec) || sec > 59) continue
      result.push({ time: hour * 3600 + min * 60 + sec + frac, text })
    }
  }
  return result.sort((a, b) => a.time - b.time)
}

// 本地曲目：优先用主进程解析出的标签；旧调用方只传 { path, name } 时退回文件名解析。
// key 仍然是 `local:<path>`，不要因为加了元数据字段改变播放/去重口径。
/** @param {LocalAudioFile} f */
export const toLocalTrack = (f) => {
  const fallback = parseName(f.name || f.path || '')
  const title = cleanTitle(f.title) || fallback.title || '未知曲目'
  const artist = String(f.artist || '').trim() || fallback.artist || '未知歌手'
  return {
    key: 'local:' + f.path,
    source: 'local',
    title,
    artist,
    path: f.path,
    album: f.album || '',
    duration: Number(f.duration) || 0,
    artists: Array.isArray(f.artists) ? f.artists : [],
    year: f.year,
    trackNo: f.trackNo,
    discNo: f.discNo,
    codec: f.codec || '',
    pinyin: f.pinyin || '',
    pinyinInitials: f.pinyinInitials || '',
  }
}

// 清洗搜索标题脏数据——HTML 实体未解码、结尾多余右括号、装饰性 ♪ 前缀
/** @param {unknown} s */
export const cleanTitle = (s) =>
  String(s == null ? '' : s)
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/^[♪♫]\s*/, '')
    .replace(/\){2,}$/, ')')
    .trim()

/** @param {OnlineTrackRaw} item @param {string} source */
export const toOnlineTrack = (item, source) => {
  if (!item || typeof item !== 'object') return null
  // 跨平台搜索结果都带 __source，必须优先用它判定来源；否则在落雪页搜到的汽水歌会被
  // 用当前页 nav 强行打成落雪源，导致播放接口错配。卡片曲目无 __source 时回退到 source 参数。
  const src = item.__source || source
  const title = cleanTitle(item.title)
  // 歌手也走清洗/去空白，列表与详情不会出现首尾空格或 HTML 实体。
  const artist = cleanTitle(item.artist)
  const id = item.mid || item.id || item.songmid || ''
  // 平台偶发返回没有 mid 的条目：仍保留可展示行，key 用标题与歌手兜底。
  // 播放解析会明确失败，不会生成 `qq:undefined` 这类无法追踪的 key。
  const fallbackId = (title || '') + '@' + (artist || '')
  if (src === 'lx') {
    const alts = lxAlts(item)
    return {
      key: 'lx:' + (item.platform || '') + ':' + (id || fallbackId),
      source: 'lx',
      title,
      artist,
      image: item.image,
      duration: item.duration,
      platform: item.platform,
      mid: id,
      musicInfo: item.musicInfo,
      ...(alts.length ? { alts } : {}),
    }
  }
  if (src === 'netease') {
    return {
      key: 'netease:' + (id || fallbackId),
      source: 'netease',
      title,
      artist,
      image: item.image,
      duration: item.duration,
      mid: id,
    }
  }
  if (src === 'qishui') {
    return {
      key: 'qishui:' + (id || fallbackId),
      source: 'qishui',
      title,
      artist,
      image: item.image,
      duration: item.duration,
      mid: id,
    }
  }
  return {
    key: 'qq:' + (id || fallbackId),
    source: 'qq',
    title,
    artist,
    image: item.image,
    duration: item.duration,
    mid: id,
  }
}
