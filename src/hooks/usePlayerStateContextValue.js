/*
 * PlayerStateContext 的值构造：当前曲、播放态、队列、批量选择与歌词展示态。
 *
 * 这一层只放「会随播放变化」的字段；动作统一放到 PlayerActionsContext。
 * 只触发动作的页面（下载页、音源页）不再因为播放进度或队列变化重渲染。
 */
import { useMemo } from 'react'

/**
 * @typedef {Object} PlayerStateContextArgs
 * @property {any} audioRef
 * @property {any} current
 * @property {boolean} isPlaying
 * @property {any[]} playlist
 * @property {Set<any>} queueSelected
 * @property {boolean} queueSelectMode
 * @property {number} lyricOffset
 * @property {any} lyricOverride
 * @property {any} lyricRef
 * @property {any[]} lyrics
 * @property {any} meta
 */

/** @param {PlayerStateContextArgs} args */
export default function usePlayerStateContextValue({
  audioRef,
  current,
  isPlaying,
  playlist,
  queueSelected,
  queueSelectMode,
  lyricOffset,
  lyricOverride,
  lyricRef,
  lyrics,
  meta,
}) {
  return useMemo(
    () => ({
      audioRef,
      current,
      isPlaying,
      playlist,
      queueSelected,
      queueSelectMode,
      lyricOffset,
      lyricOverride,
      lyricRef,
      lyrics,
      meta,
    }),
    [
      audioRef,
      current,
      isPlaying,
      playlist,
      queueSelected,
      queueSelectMode,
      lyricOffset,
      lyricOverride,
      lyricRef,
      lyrics,
      meta,
    ],
  )
}
