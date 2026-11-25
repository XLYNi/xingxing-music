/* 曲目解析：LRC 解析与"原始条目 → 播放器曲目"归一化。
   拆分第 5 步：从 App.jsx 搬出的纯函数，无副作用。 */
import { parseName } from './trackUtils.js'

export function parseLrc(lrc) {
  if (!lrc) return []
  const tagRegex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g
  const result = []
  for (const line of lrc.split(/\r?\n/)) {
    const tags = [...line.matchAll(tagRegex)]
    if (!tags.length) continue
    const text = line.replace(tagRegex, '').trim()
    if (!text) continue
    for (const m of tags) {
      const frac = m[3] ? parseInt(m[3].padEnd(3, '0'), 10) / 1000 : 0
      result.push({ time: parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + frac, text })
    }
  }
  return result.sort((a, b) => a.time - b.time)
}

export const toLocalTrack = (f) => ({ key: 'local:' + f.path, source: 'local', ...parseName(f.name), path: f.path })

// G-03：清洗搜索标题脏数据——HTML 实体未解码、结尾多余右括号、装饰性 ♪ 前缀
export const cleanTitle = (s) => String(s == null ? '' : s)
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/^[♪♫]\s*/, '')
  .replace(/\){2,}$/, ')')
  .trim()

export const toOnlineTrack = (item, source) => {
  // 跨平台搜索结果都带 __source，必须优先用它判定来源；否则在落雪页搜到的汽水歌会被
  // 用当前页 nav 强行打成落雪源，导致播放接口错配。卡片曲目无 __source 时回退到 source 参数。
  const src = item.__source || source
  const title = cleanTitle(item.title)
  if (src === 'lx') {
    return { key: 'lx:' + item.platform + ':' + (item.mid || title), source: 'lx', title, artist: item.artist, image: item.image, duration: item.duration, platform: item.platform, musicInfo: item.musicInfo }
  }
  if (src === 'netease') {
    return { key: 'netease:' + item.mid, source: 'netease', title, artist: item.artist, image: item.image, duration: item.duration, mid: item.mid }
  }
  if (src === 'qishui') {
    return { key: 'qishui:' + item.mid, source: 'qishui', title, artist: item.artist, image: item.image, duration: item.duration, mid: item.mid }
  }
  return { key: 'qq:' + item.mid, source: 'qq', title, artist: item.artist, image: item.image, duration: item.duration, mid: item.mid }
}
