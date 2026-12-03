import { useEffect, useRef } from 'react'
import { shouldAutoCrossfade } from '../lib/crossfade.js'

/*
 * 自然播完前的自动交叉淡化。
 * 只负责在窗口内触发一次 nextTrack；真正的旧曲尾音与淡出仍由播放内核的
 * 影子音频完成。单曲循环、顺序播放最后一首交给原有结束逻辑。
 */
/**
 * @typedef {Object} AutoCrossfadeArgs
 * @property {{ current: HTMLAudioElement | null }} audioRef
 * @property {{ current: unknown }} audioGraphRef
 * @property {number} audioEpoch
 * @property {number} [crossfadeMs]
 * @property {import('../types/models').Track[]} playlist
 * @property {number} currentIndex
 * @property {string} playMode
 * @property {(args: { natural: boolean }) => void} nextTrack
 */

/** @param {AutoCrossfadeArgs} args */
export default function useAutoCrossfade({
  audioRef,
  audioGraphRef,
  audioEpoch,
  crossfadeMs,
  playlist,
  currentIndex,
  playMode,
  nextTrack,
}) {
  const firedRef = useRef('')
  useEffect(() => {
    const audio = audioRef.current
    const ms = Number(crossfadeMs) || 0
    if (!audio || ms <= 0) return undefined
    const tick = () => {
      if (audio.paused) return
      // 均衡器接管后不会再建影子音频，提前切歌只会把尾奏掐掉，直接交给自然结束。
      if (audioGraphRef?.current) return
      if (
        !shouldAutoCrossfade({
          duration: audio.duration,
          currentTime: audio.currentTime,
          crossfadeMs: ms,
          playlistLength: playlist?.length || 0,
          currentIndex,
          playMode,
        })
      )
        return
      const sig = `${currentIndex}|${audio.currentSrc || audio.src}`
      if (firedRef.current === sig) return
      firedRef.current = sig
      nextTrack({ natural: true })
    }
    audio.addEventListener('timeupdate', tick)
    audio.addEventListener('durationchange', tick)
    return () => {
      audio.removeEventListener('timeupdate', tick)
      audio.removeEventListener('durationchange', tick)
    }
  }, [audioRef, audioGraphRef, audioEpoch, crossfadeMs, playlist, currentIndex, playMode, nextTrack])
}
