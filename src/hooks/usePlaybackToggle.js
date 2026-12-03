/*
 * 播放/暂停切换：恢复现场、暂停续播失败重取、播放中暂停并清理淡入/交叉淡化。
 *
 * 从 usePlaybackKernel 拆出；只处理已有 audio 的播放态切换，
 * 不负责首次解析与完整播放状态机。
 */
import { useCallback } from 'react'
import { cancelCrossfade } from '../lib/crossfade.js'
import { cancelAudioFade } from '../lib/audioFade.js'

/** @typedef {import('../types/models').Track} Track */
/**
 * @typedef {{
 *   play: (track: Track, index: number, options?: { startAt?: number }) => Promise<boolean | undefined>,
 *   audioRef: import('react').RefObject<HTMLAudioElement | null>,
 *   currentIndexRef: import('react').MutableRefObject<number>,
 *   playlistRef: import('react').MutableRefObject<Track[]>,
 *   restoreSeekRef: import('react').MutableRefObject<number>,
 *   setIsPlaying: import('react').Dispatch<import('react').SetStateAction<boolean>>,
 * }} PlaybackToggleArgs
 */

/** @param {PlaybackToggleArgs} args */
export default function usePlaybackToggle({
  play,
  audioRef,
  currentIndexRef,
  playlistRef,
  restoreSeekRef,
  setIsPlaying,
}) {
  const togglePlay = useCallback(() => {
    const audio = audioRef.current
    if (!audio || !audio.src) {
      // 续播：恢复后 audio 尚未解析，从保存的曲目索引与进度起播
      if (playlistRef.current.length) {
        const i = currentIndexRef.current >= 0 ? currentIndexRef.current : 0
        const t = playlistRef.current[i]
        if (t) void play(t, i, { startAt: restoreSeekRef.current })
      }
      return
    }
    if (audio.paused) {
      audio
        .play()
        .then(() => setIsPlaying(true))
        .catch(() => {
          // 暂停态续播失败（多为签名地址失效）：重新解析并从当前位置重试当前曲目
          const t = playlistRef.current[currentIndexRef.current]
          if (t)
            void play(t, currentIndexRef.current, {
              startAt: Number.isFinite(audio.currentTime) ? audio.currentTime : restoreSeekRef.current,
            })
        })
    } else {
      cancelCrossfade(audio)
      cancelAudioFade(audio)
      audio.pause()
      setIsPlaying(false)
    }
  }, [play, audioRef, currentIndexRef, playlistRef, restoreSeekRef, setIsPlaying])

  return { togglePlay }
}
