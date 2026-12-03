/**
 * 歌词时间轴偏移的唯一单位与方向约定：
 * - 单位是秒；
 * - 正数 = 歌词提前（查找时间使用 time + offset）；
 * - 所有入口共用 ±30s 上限和 0.1s 步进，避免播放条、桌面歌词与设置页各写一套。
 */
export const LYRIC_OFFSET_LIMIT = 30
export const LYRIC_OFFSET_STEP = 0.5

/** @param {unknown} value */
export function clampLyricOffset(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return 0
  const rounded = Math.round(n * 10) / 10
  return Math.max(-LYRIC_OFFSET_LIMIT, Math.min(LYRIC_OFFSET_LIMIT, rounded))
}

/** @param {unknown} value @param {unknown} delta */
export function stepLyricOffset(value, delta) {
  return clampLyricOffset((Number(value) || 0) + (Number(delta) || 0))
}
