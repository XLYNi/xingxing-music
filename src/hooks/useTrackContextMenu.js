/*
 * 曲目右键菜单与列表播放动作。
 *
 * 菜单打开后列表可能被重排/删除，所以所有动作都在执行时按 track.key 重新定位，
 * 不能继续用打开菜单时缓存的 index；双击/右键详情还要先把该曲切为 current，
 * 否则舞台页会渲染成另一首。
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { baseKey } from '../lib/trackUtils.js'
import { queuePlayNext } from '../lib/queueOps.js'
import { resetShuffleBag } from '../lib/shuffleBag.js'
import { SHUFFLE_LIST_IDS } from '../lib/scenes.js'

export default function useTrackContextMenu({
  play,
  playFromList,
  setView,
  playlistRef,
  currentIndexRef,
  shuffleBagRef,
  contextListsRef,
  setPlaylist,
  setCurrentIndex,
  setAddToPlaylistFor,
  enqueueTracks,
  downloadTrack,
  removeFromQueue,
  downloading,
  downloadProgress,
}) {
  const [ctxMenu, setCtxMenu] = useState(null) // { x, y, track, index, listId }
  const ctxMenuRef = useRef(null)

  useEffect(() => {
    if (!ctxMenu) return
    const first = ctxMenuRef.current?.querySelector('[role="menuitem"]:not(:disabled)')
    first?.focus()
  }, [ctxMenu])

  useLayoutEffect(() => {
    if (!ctxMenu) return
    const el = ctxMenuRef.current
    if (!el) return
    const maxLeft = window.innerWidth - el.offsetWidth - 8
    const maxTop = window.innerHeight - el.offsetHeight - 8
    el.style.left = `${Math.max(8, Math.min(ctxMenu.x, maxLeft))}px`
    el.style.top = `${Math.max(8, Math.min(ctxMenu.y, maxTop))}px`
  }, [ctxMenu])

  // 稳定的点击回调：按 listId 取该页面登记的列表，从 index 首开始播放。
  const onTrackPlay = useCallback(
    (listId, index) => {
      const isShuffle = SHUFFLE_LIST_IDS.includes(listId)
      playFromList(contextListsRef.current[listId], index, {
        random: isShuffle,
        bagKey: isShuffle ? listId : '',
        replaceQueue: true,
      })
    },
    [playFromList, contextListsRef],
  )

  const resolveCtxIndex = useCallback(
    (ctx) => {
      const list = ctx.listId === 'queue' ? playlistRef.current : contextListsRef.current[ctx.listId]
      if (!Array.isArray(list) || !ctx.track) return -1
      return list.findIndex((t) => baseKey(t.key) === baseKey(ctx.track.key))
    },
    [contextListsRef, playlistRef],
  )

  // 下一首播放——把曲目插到当前播放项紧后面；已在队列则移动到该位置。
  const playNext = useCallback(
    (track) => {
      if (!track) return
      const ci = currentIndexRef.current
      const result = queuePlayNext(playlistRef.current, track, ci)
      if (!result.changed) return
      setPlaylist(result.list)
      // 队列顺序变化后，旧洗牌袋下标/历史失效。
      resetShuffleBag(shuffleBagRef.current)
      if (result.currentIndex !== ci) setCurrentIndex(result.currentIndex)
    },
    [currentIndexRef, playlistRef, setCurrentIndex, setPlaylist, shuffleBagRef],
  )

  const onTrackContext = useCallback((e, track, index, listId) => {
    setCtxMenu({ x: e.clientX, y: e.clientY, track, index, listId })
  }, [])

  // 双击/右键详情——先把这首切为当前播放曲，再进舞台页。
  const playThenStage = useCallback(
    (track, index, listId) => {
      const cur = playlistRef.current[currentIndexRef.current]
      if (!cur || baseKey(cur.key) !== baseKey(track?.key || '')) {
        if (listId != null && index != null) onTrackPlay(listId, index)
        else if (track) play(track, currentIndexRef.current >= 0 ? currentIndexRef.current : 0)
      }
      setView('stage')
    },
    [currentIndexRef, onTrackPlay, play, playlistRef, setView],
  )

  const onPlayNow = useCallback(
    (menu) => {
      const i = resolveCtxIndex(menu)
      if (i >= 0) onTrackPlay(menu.listId, i)
      else if (menu.track) play(menu.track, currentIndexRef.current >= 0 ? currentIndexRef.current : 0)
    },
    [currentIndexRef, onTrackPlay, play, resolveCtxIndex],
  )
  const onShowDetails = useCallback(
    (menu) => {
      const i = resolveCtxIndex(menu)
      playThenStage(menu.track, i >= 0 ? i : undefined, menu.listId)
    },
    [playThenStage, resolveCtxIndex],
  )
  const onRemoveFromQueue = useCallback(
    (menu) => {
      const i = resolveCtxIndex(menu)
      if (i >= 0) removeFromQueue(i)
    },
    [removeFromQueue, resolveCtxIndex],
  )

  const contextMenu = useMemo(
    () => ({
      menu: ctxMenu,
      menuRef: ctxMenuRef,
      onClose: () => setCtxMenu(null),
      onPlayNow,
      onPlayNext: playNext,
      onEnqueue: (track) => enqueueTracks([track]),
      onAddToPlaylist: (track) => setAddToPlaylistFor([track]),
      onShowDetails,
      onDownload: downloadTrack,
      onRemoveFromQueue,
      downloading,
      downloadProgress,
    }),
    [
      ctxMenu,
      onPlayNow,
      playNext,
      enqueueTracks,
      setAddToPlaylistFor,
      onShowDetails,
      downloadTrack,
      onRemoveFromQueue,
      downloading,
      downloadProgress,
    ],
  )

  return {
    ctxMenu,
    setCtxMenu,
    ctxMenuRef,
    onTrackPlay,
    onTrackContext,
    onTrackDouble: playThenStage,
    playThenStage,
    playNext,
    resolveCtxIndex,
    contextMenu,
  }
}
