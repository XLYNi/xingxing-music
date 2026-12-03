import { createContext, useContext } from 'react'
import { baseKey } from '../lib/trackUtils.js'

/* 歌曲行的红心状态只在「我的喜欢」这一份歌单里维护。页面不需要逐层传 props，TrackRow 直接从上下文读当前集合与切换动作。 */
export const LikedContext = createContext(
  /** @type {{ likedKeys: Set<string> | null, toggleTrack: ((track: any) => void) | null }} */ ({
    likedKeys: null,
    toggleTrack: null,
  }),
)

/** @param {any} track */
export function useTrackLike(track) {
  const { likedKeys, toggleTrack } = useContext(LikedContext)
  const liked = !!(track?.key && likedKeys?.has(baseKey(track.key)))
  /** @param {any} event */
  const toggle = (event) => {
    event?.stopPropagation?.()
    event?.preventDefault?.()
    if (track?.key) toggleTrack?.(track)
  }
  return { liked, toggle }
}
