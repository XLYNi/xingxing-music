/*
 * PlayerStateContext 的值构造：当前曲、播放态、队列、批量选择与歌词展示态。
 *
 * 这一层只放「会随播放变化」的字段；动作统一放到 PlayerActionsContext。
 * 只触发动作的页面（下载页、音源页）不再因为播放进度或队列变化重渲染。
 */
import { useMemo } from 'react'

/**
 * @typedef {import('../types/models').Track} Track
 * @typedef {{ time: number, end?: number, text: string, trans?: string, chars?: unknown[] }} LyricLine
 * @typedef {{ key: string, lines: LyricLine[], label?: string }} LyricOverride
 */

/**
 * @typedef {Object} PlayerStateContextArgs
 * @property {import('react').RefObject<HTMLAudioElement | null>} audioRef
 * @property {Track | null} current
 * @property {boolean} isPlaying
 * @property {Track[]} playlist
 * @property {Set<number>} queueSelected
 * @property {boolean} queueSelectMode
 * @property {number} lyricOffset
 * @property {LyricOverride | null} lyricOverride
 * @property {import('react').RefObject<HTMLDivElement | null>} lyricRef
 * @property {LyricLine[]} lyrics
 * @property {{ title: string, artist: string, image?: string | null }} meta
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
