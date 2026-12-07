/*
 * 试听片段时钟。
 *
 * 汽水只下发副歌片段时，媒体文件的时间轴从 0 开始，而它对应整首歌的
 * clipStartMs 处。歌词行号与逐字进度都要按整首歌的时间轴算，否则整段错位。
 *
 * 只有 preview 文件需要这个偏移：拿到整首音频时播放器会直接 seek 到片段起点，
 * 媒体时间本身就是歌曲时间。写入点只有播放装载处，读取方是歌词与桌面歌词。
 */

let clipOffsetSec = 0

/** 媒体 0 秒对应的歌曲秒数；非试听片段恒为 0。 */
export function getClipOffset() {
  return clipOffsetSec
}

/**
 * @param {{ clipStartMs?: number, preview?: boolean } | null | undefined} stream
 */
export function setClipOffset(stream) {
  const ms = Number(stream?.clipStartMs) || 0
  clipOffsetSec = stream?.preview && ms > 0 ? ms / 1000 : 0
}
