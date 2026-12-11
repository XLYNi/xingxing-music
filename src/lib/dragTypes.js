/*
 * 拖拽载荷类型。
 *
 * HTML5 拖放里判断"拖的是不是我们自己的曲目"只能看 dataTransfer.types：
 * 从资源管理器拖进来的文件、从网页拖来的文字都不该被列表当成歌曲落点。
 */
export const TRACK_MIME = 'application/x-xingxing-track'

/**
 * @param {DataTransfer | null | undefined} dataTransfer
 * @returns {boolean}
 */
export function hasTrackPayload(dataTransfer) {
  const types = dataTransfer?.types
  if (!types) return false
  for (const type of types) if (type === TRACK_MIME) return true
  return false
}

/**
 * @param {DataTransfer | null | undefined} dataTransfer
 * @returns {boolean}
 */
export function hasFiles(dataTransfer) {
  const types = dataTransfer?.types
  if (!types) return false
  for (const type of types) if (type === 'Files') return true
  return false
}
