/*
 * 播放前的音频输出准备。
 *
 * 均衡器接管音频元素后，在线源必须带 CORS 才能出声；主进程先只读响应头探测，
 * 不支持就拆掉 EQ，并让调用方换用 React 重新挂载后的干净 audio 元素。
 * 本地源不需要 CORS，直接清掉 crossorigin 即可。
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
