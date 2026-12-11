/*
 * 把触摸拖拽引擎接到业务函数上。
 *
 * 引擎只负责"拿起 / 找落点 / 松手"，具体动作仍走已有的队列函数（排序、入队、加歌单），
 * 所以鼠标拖放和触摸拖放不会各有一套队列语义。
 */
import { useEffect } from 'react'
import { playlistRef } from '../lib/playbackStore.js'
import { setTouchDragHandlers } from '../ui/touchDrag.js'

/**
 * @param {{
 *   player: ReturnType<typeof import('./usePlayerDomain.js').default>,
 *   refs: ReturnType<typeof import('./useAppRefs.js').default>,
 *   setAddToPlaylistFor: import('react').Dispatch<import('react').SetStateAction<import('../types/models').Track[] | null>>,
 *   setToast: (toast: import('../types/settings').ToastMessage) => void,
 * }} args
 */
export default function useTouchDragBridge({ player, refs, setAddToPlaylistFor, setToast }) {
  const { onDragStartStable, onDragEndStable, onDropQueue, dropOnQueue } = player
  const { dragTrackRef } = refs
  useEffect(() => {
    setTouchDragHandlers({
      start: (index, track, listId) => onDragStartStable(null, index, track, listId),
      end: onDragEndStable,
      dropRow: (index, edge) => onDropQueue(null, index, edge),
      // 拖到队列空白处 = 插到队尾
      dropQueueEnd: () => onDropQueue(null, playlistRef.current.length),
      enqueue: () => {
        const added = dropOnQueue()
        if (added) setToast({ text: `已加入队列 ${added} 首` })
      },
      addToPlaylist: () => {
        const track = dragTrackRef.current
        if (track) setAddToPlaylistFor([track])
      },
    })
    return () => setTouchDragHandlers(null)
  }, [
    dragTrackRef,
    dropOnQueue,
    onDragEndStable,
    onDragStartStable,
    onDropQueue,
    setAddToPlaylistFor,
    setToast,
  ])
}
