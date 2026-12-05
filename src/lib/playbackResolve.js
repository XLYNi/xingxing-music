/*
 * 播放内核的可测试纯决策：
 * - 哪些取流错误不值得重试；
 * - 一首歌最多尝试几次；
 * - 播放令牌是否仍属于当前起播。
 * 音频副作用仍留在 usePlaybackKernel，避免把 DOM/定时器搬进测试。
 */
import { errorText } from './errorText.js'
import { getSource } from './sources/index.js'

// 音源明确回复“没有可播地址/无版权/未登录”时，重试不会改变结果，只会把
// 一次失败拖成 10 秒以上。只对媒体失败、超时、坏 CDN 节点继续换地址重试。
const DEFINITIVE_RESOLVE_ERROR =
  /暂无可播放音源|无版权|需要登录|请先登录|不支持平台|缺少文件路径|缺少可用|落雪聚合只接受完整音频|试听片段/

/** @param {unknown} error */
export function isDefinitiveResolveError(error) {
  const message = errorText(error)
  return DEFINITIVE_RESOLVE_ERROR.test(message)
}

/** @param {import('../types/models').Track | null | undefined} track */
export function isLocalTrack(track) {
  return track?.source === 'local' || (!track?.source && Boolean(track?.path))
}

/** @param {import('../types/models').Track | null | undefined} track */
export function resolveAttemptLimit(track) {
  if (isLocalTrack(track)) return 2
  // 「最多试几次」是源策略（汽水 7 次、其余 5 次、本地 2 次），由适配器的 attemptLimit 声明。
  return getSource(track?.source)?.attemptLimit ?? 5
}

/** @param {{ current: number }} ref */
export function takePlayToken(ref) {
  return ++ref.current
}

/** @param {{ current: number }} ref @param {number} token */
export function isPlayTokenCurrent(ref, token) {
  return token === ref.current
}
