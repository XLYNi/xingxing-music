/*
 * PlayerStateContext 的值构造：当前曲、播放态与展示元信息。
 *
 * 这一层只放「会随播放变化」的字段；队列、批量选择、歌词展示态已各自成层
 * （QueueContext / QueueSelectionContext / LyricsContext），动作统一在 PlayerActionsContext。
 * 只触发动作的页面（下载页、音源页）不再因为播放进度、队列或歌词变化重渲染。
 */
import { useMemo } from 'react'

/** @typedef {import('../types/models').Track} Track */

/**
 * @typedef {Object} PlayerStateContextArgs
 * @property {import('react').RefObject<HTMLAudioElement | null>} audioRef
 * @property {Track | null} current
 * @property {boolean} isPlaying
 * @property {{ title: string, artist: string, image?: string | null }} meta
 */

/** @param {PlayerStateContextArgs} args */
export default function usePlayerStateContextValue({ audioRef, current, isPlaying, meta }) {
  return useMemo(() => ({ audioRef, current, isPlaying, meta }), [audioRef, current, isPlaying, meta])
}
