/*
 * 播放起播失败后的完整回滚。
 *
 * 从 usePlaybackKernel 的 play 状态机拆出，只处理“新曲彻底失败”后的音源、
 * 进度、索引、缓冲态、播放态与错误引用恢复；令牌失效时任何状态都不写回。
 */
/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../types/models').FailedTrack} FailedTrack */
/** @typedef {{
 *   audio: HTMLAudioElement,
 *   prevSrc: string,
 *   prevTime: number,
 *   prevDuration: number,
 *   prevPaused: boolean,
 *   prevIndex: number,
 *   crossfadeGhost: { fadeOut?: (durationMs: number) => void } | null,
 *   bufferingRef: { current: boolean },
 *   setIsBuffering: (value: boolean) => void,
 *   setCurrentIndex: (value: number) => void,
 *   setDuration: (value: number) => void,
 *   setCurrentTime: (value: number) => void,
 *   setIsPlaying: (value: boolean) => void,
 *   valid: () => boolean,
 *   cancelAudioFade: (audio: HTMLAudioElement) => void,
 *   failedTrackRef: { current: FailedTrack | null },
 *   track: Track,
 *   index: number,
 *   lastErr: unknown,
 *   setPlayErr: (value: string) => void,
 *   autoSkipFailedRef?: { current: boolean } | null,
 *   autoSkipChainRef?: { current: number } | null,
 *   playlistRef: { current: Track[] | null },
 *   nextTrackRef?: { current: ((options?: { natural?: boolean, autoSkip?: boolean }) => void) | null } | null,
 * }} RollbackArgs */

/** @param {RollbackArgs} args */
export async function rollbackFailedPlay({
  audio,
  prevSrc,
  prevTime,
  prevDuration,
  prevPaused,
  prevIndex,
  crossfadeGhost,
  bufferingRef,
  setIsBuffering,
  setCurrentIndex,
  setDuration,
  setCurrentTime,
  setIsPlaying,
  valid,
  cancelAudioFade,
  failedTrackRef,
  track,
  index,
  lastErr,
  setPlayErr,
  autoSkipFailedRef,
  autoSkipChainRef,
  playlistRef,
  nextTrackRef,
}) {
  // 新曲彻底失败时，旧曲影子必须立刻收掉；否则回滚后的主音源会和影子
  // 同时播放同一首旧歌，出现回声。
  cancelAudioFade(audio)
  crossfadeGhost?.fadeOut?.(0)
  // 彻底失败：完整回滚到切歌前——音源、进度、索引、缓冲态、播放态、时长
  bufferingRef.current = false
  setIsBuffering(false)
  let restored = false
  if (prevSrc) {
    try {
      audio.src = prevSrc
      restored = true
      if (Number.isFinite(prevTime) && prevTime > 0) {
        // 回滚监听也要认令牌：若期间用户已点了别的歌，不能把旧进度套到新曲上
        const dropRestore = () => audio.removeEventListener('loadedmetadata', restore)
        const restore = () => {
          dropRestore()
          audio.removeEventListener('error', dropRestore)
          if (!valid()) return
          try {
            audio.currentTime = prevTime
          } catch (_) {}
        }
        if (audio.readyState >= 1) restore()
        else {
          audio.addEventListener('loadedmetadata', restore)
          // 坏源永远不触发 loadedmetadata 时，error 也要把监听摘掉。
          audio.addEventListener('error', dropRestore, { once: true })
        }
      }
    } catch (_) {
      restored = false
    }
  } else {
    // 没有可回滚的旧源：必须把失败源撤掉，否则 togglePlay 会反复尝试同一个坏地址。
    try {
      audio.removeAttribute('src')
      audio.load()
    } catch (_) {}
  }
  // 回滚期间用户已经切了新歌：当前状态属于新 attempt，旧流程不得再写索引/失败引用/错误。
  if (!valid()) return
  setCurrentIndex(prevIndex)
  setDuration(prevDuration)
  // 回滚不是只把 audio.currentTime 写回去：状态里的进度也要回退，
  // 否则进度条/歌词会停在失败曲的 0 秒，和实际播放位置脱节。
  setCurrentTime(Number.isFinite(prevTime) && prevTime > 0 ? prevTime : 0)
  setIsPlaying(false)
  if (restored && !prevPaused) {
    // 回滚时先等 metadata 把进度 seek 回去，再 play，避免先漏出 0 秒开头。
    if (Number.isFinite(prevTime) && prevTime > 0 && audio.readyState < 1) {
      await new Promise((resolve) => {
        let done = false
        const finish = () => {
          if (done) return
          done = true
          audio.removeEventListener('loadedmetadata', finish)
          resolve(undefined)
        }
        audio.addEventListener('loadedmetadata', finish)
        setTimeout(finish, 1000)
      })
      if (!valid()) return
    }
    // 回滚前旧歌在播：恢复音源后继续播，否则用户会看到"回滚了但没声"
    try {
      await audio.play()
    } catch (_) {}
    if (!valid()) return
    setIsPlaying(!audio.paused)
  }
  if (!valid()) return
  failedTrackRef.current = { track, index }
  const errorText = lastErr instanceof Error ? lastErr.message : String(lastErr || '音频加载失败')
  setPlayErr('播放失败：' + errorText)
  // 自动跳过：只在这种“完整重试后仍失败”的终态触发，避开音频 error 的闪报。
  // 最多连续跳 3 首，否则整队列无源时会对每一首循环重试。
  const chainRef = autoSkipChainRef
  if (autoSkipFailedRef?.current && chainRef && (playlistRef.current?.length || 0) > 1) {
    if (chainRef.current >= 3) {
      chainRef.current = 0
    } else {
      chainRef.current += 1
      setTimeout(() => {
        if (!valid()) return
        nextTrackRef?.current?.({ autoSkip: true })
      }, 600)
    }
  }
}
