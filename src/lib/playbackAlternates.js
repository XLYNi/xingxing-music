/*
 * 落雪同曲跨平台回退：把 track.alts 还原成可交给取流器的独立 Track。
 *
 * 为什么不在 resolveUrl 里直接循环：
 * 主进程的取流器本身已经有自定义源/酷狗同曲/备用源的多层兜底，每个平台再展开
 * 一轮会把一次失败拖成十几秒。这里只在“主源明确无版权/无音源”的终态后，
 * 由播放状态机逐个尝试；每个 alt 只走一次正常取流链路，失败就换下一个。
 */
/** @typedef {import('../types/models').Track} Track */

/** @param {Track | null | undefined} track @returns {Track[]} */
export function alternateTracks(track) {
  if (!track || track.source !== 'lx' || !Array.isArray(track.alts)) return []
  /** @type {Track[]} */
  const out = []
  /** @type {Set<string>} */
  const seen = new Set([String(track.platform || '') + ':' + String(track.mid || '')])
  for (const alt of track.alts) {
    const platform = String(alt?.platform || '')
    const mid = String(alt?.mid || alt?.id || '')
    if (!platform || !mid) continue
    const key = platform + ':' + mid
    if (seen.has(key)) continue
    seen.add(key)
    // 复制一份主曲目再换平台字段：标题/歌手/时长用于主进程判断是否完整音频，
    // alts 必须摘掉，否则 IPC 里会递归带上整组候选。
    const base = { ...track }
    delete base.alts
    out.push({
      ...base,
      key: 'lx:' + platform + ':' + mid,
      platform,
      mid,
      title: alt?.title || track.title,
      artist: alt?.artist || track.artist,
      duration: alt?.duration || track.duration,
      musicInfo: alt?.musicInfo,
    })
  }
  return out
}
