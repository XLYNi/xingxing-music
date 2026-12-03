/**
 * 播放淡入动画的取消入口。
 *
 * 淡入写在 audio 元素上（__xxFadeRaf），任何暂停、切歌失败、删除当前曲或
 * 用户拖音量都必须先取消，否则旧 RAF 会继续写 audio.volume，和用户操作打架。
 */
/** @typedef {HTMLAudioElement & { __xxFadeRaf?: number }} FadeAudio */
/** @param {FadeAudio | null | undefined} audio */
export function cancelAudioFade(audio) {
  if (!audio || !audio.__xxFadeRaf) return
  try {
    cancelAnimationFrame(audio.__xxFadeRaf)
  } catch (_) {}
  audio.__xxFadeRaf = 0
}

/*
 * 从 0 淡到目标音量。目标为 0 或时长为 0 时不动音量，返回 false。
 * isCurrent 用于切歌后停止旧元素的 RAF；now/requestFrame 可注入，便于测试。
 */
/**
 * @param {FadeAudio | null} audio
 * @param {{ targetVolume?: number, durationMs?: number, isCurrent?: () => boolean, now?: () => number, requestFrame?: (cb: FrameRequestCallback) => number }} [options]
 */
export function startAudioFade(
  audio,
  {
    targetVolume,
    durationMs,
    isCurrent = () => true,
    now = () => performance.now(),
    requestFrame = (cb) => requestAnimationFrame(cb),
  } = {},
) {
  const target = Number(targetVolume)
  const duration = Number(durationMs)
  if (!audio || !(duration > 0) || !(target > 0)) return false
  cancelAudioFade(audio)
  audio.volume = 0
  const started = now()
  const tick = (/** @type {number} */ frameNow) => {
    if (!isCurrent()) return
    const k = Math.min(1, (frameNow - started) / duration)
    audio.volume = Math.max(0, Math.min(1, target * k))
    if (k < 1) audio.__xxFadeRaf = requestFrame(tick)
    else audio.__xxFadeRaf = 0
  }
  audio.__xxFadeRaf = requestFrame(tick)
  return true
}
