/*
 * 播放前的音频输出准备。
 *
 * 均衡器接管音频元素后，在线源必须带 CORS 才能出声；主进程先只读响应头探测，
 * 不支持就拆掉 EQ，并让调用方换用 React 重新挂载后的干净 audio 元素。
 * 本地源不需要 CORS，直接清掉 crossorigin 即可。
 */
/**
 * @param {HTMLAudioElement | null} audio
 * @param {{ url?: string, isLocal?: boolean, eqActive?: boolean, canUseWebAudio?: (url?: string) => Promise<boolean> | boolean, getAudio?: () => HTMLAudioElement | null, teardownEq?: (restore?: boolean) => void, onEqUnsupported?: () => void, isStale?: () => boolean }} [options]
 */
export async function prepareAudioOutput(
  audio,
  {
    url,
    isLocal = false,
    eqActive = false,
    canUseWebAudio,
    getAudio = () => audio,
    teardownEq,
    onEqUnsupported,
    isStale = () => false,
  } = {},
) {
  if (!audio || !eqActive) return audio
  // EQ 已接管却没有探测函数时保持原元素，不能用未定义函数去 await。
  if (typeof canUseWebAudio !== 'function') return audio
  const localMedia = isLocal || /^(local-audio|blob|file|data):/i.test(String(url || ''))
  if (localMedia) {
    audio.removeAttribute('crossorigin')
    return audio
  }
  const eqSafe = await canUseWebAudio(url)
  if (isStale()) return null
  if (!eqSafe) {
    teardownEq?.(false)
    onEqUnsupported?.()
    return getAudio() || null
  }
  audio.crossOrigin = 'anonymous'
  return audio
}
