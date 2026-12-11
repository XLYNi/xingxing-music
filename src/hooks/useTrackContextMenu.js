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

/** @typedef {import('react').MutableRefObject<Track[]>} PlaylistRef */
/** @typedef {import('react').MutableRefObject<number>} IndexRef */
/** @typedef {import('react').MutableRefObject<{ key: string, signature: string, order: number[], pos: number, history: number[] }>} ShuffleRef */
/** @typedef {import('react').MutableRefObject<Record<string, Track[]>>} ContextListsRef */
/** @typedef {import('../types/models').Track} Track */
/** @typedef {{ x: number, y: number, track: Track, index: number, listId: string }} CtxMenu */
/** @typedef {{ ctxId?: string, random?: boolean, bagKey?: string, replaceQueue?: boolean }} PlayContextOptions */
/**
 * @typedef {{
 *   play: (track: Track, index: number, options?: { startAt?: number }) => Promise<boolean | undefined>,
 *   playFromList: (list: Track[], index: number, options?: PlayContextOptions) => void,
 *   setView: import('react').Dispatch<import('react').SetStateAction<string>>,
 *   playlistRef: PlaylistRef,
 *   currentIndexRef: IndexRef,
 *   shuffleBagRef: ShuffleRef,
 *   contextListsRef: ContextListsRef,
 *   setPlaylist: import('react').Dispatch<import('react').SetStateAction<Track[]>>,
 *   setCurrentIndex: import('react').Dispatch<import('react').SetStateAction<number>>,
 *   setAddToPlaylistFor: import('react').Dispatch<import('react').SetStateAction<Track[] | null>>,
 *   enqueueTracks: (tracks: Track[]) => number,
 *   downloadTrack: (track: Track) => void,
 *   removeFromQueue: (index: number) => void,
 *   moveInQueue: (from: number, to: number) => void,
 *   downloading: Set<string>,
 *   downloadProgress: Map<string, number>,
 * }} TrackContextMenuArgs
 */

/** @param {TrackContextMenuArgs} args */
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
  moveInQueue,
  downloading,
  downloadProgress,
}) {
  const [ctxMenu, setCtxMenu] = useState(/** @type {CtxMenu | null} */ (null)) // { x, y, track, index, listId }
  const ctxMenuRef = useRef(/** @type {HTMLDivElement | null} */ (null))

  useEffect(() => {
    if (!ctxMenu) return
    const first = /** @type {HTMLElement | null} */ (
      ctxMenuRef.current?.querySelector('[role="menuitem"]:not(:disabled)')
    )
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
  /** @type {(listId: string, index: number) => void} */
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

  /** @type {(ctx: CtxMenu) => number} */
  const resolveCtxIndex = useCallback(
    (ctx) => {
      const list = ctx.listId === 'queue' ? playlistRef.current : contextListsRef.current[ctx.listId]
      if (!Array.isArray(list) || !ctx.track) return -1
      return list.findIndex((/** @type {Track} */ t) => baseKey(t.key) === baseKey(ctx.track.key))
    },
    [contextListsRef, playlistRef],
  )

  // 下一首播放——把曲目插到当前播放项紧后面；已在队列则移动到该位置。
  /** @type {(track: Track | null | undefined) => void} */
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

  /** @type {(e: { clientX: number, clientY: number }, track: Track, index: number, listId: string) => void} */
  const onTrackContext = useCallback((e, track, index, listId) => {
    setCtxMenu({ x: e.clientX, y: e.clientY, track, index, listId })
  }, [])

  // 双击/右键详情——先把这首切为当前播放曲，再进舞台页。
  /** @type {(track: Track, index?: number, listId?: string) => void} */
  const playThenStage = useCallback(
    (track, index, listId) => {
      const cur = playlistRef.current[currentIndexRef.current]
      if (!cur || baseKey(cur.key) !== baseKey(track?.key || '')) {
        if (listId != null && index != null) onTrackPlay(listId, index)
        else if (track) void play(track, currentIndexRef.current >= 0 ? currentIndexRef.current : 0)
      }
      setView('stage')
    },
    [currentIndexRef, onTrackPlay, play, playlistRef, setView],
  )

  /** @type {(menu: CtxMenu) => void} */
  const onPlayNow = useCallback(
    (menu) => {
      const i = resolveCtxIndex(menu)
      if (i >= 0) onTrackPlay(menu.listId, i)
      else if (menu.track) void play(menu.track, currentIndexRef.current >= 0 ? currentIndexRef.current : 0)
    },
    [currentIndexRef, onTrackPlay, play, resolveCtxIndex],
  )
  /** @type {(menu: CtxMenu) => void} */
  const onShowDetails = useCallback(
    (menu) => {
      const i = resolveCtxIndex(menu)
      playThenStage(menu.track, i >= 0 ? i : undefined, menu.listId)
    },
    [playThenStage, resolveCtxIndex],
  )
  /** @type {(menu: CtxMenu) => void} */
  const onRemoveFromQueue = useCallback(
    (menu) => {
      const i = resolveCtxIndex(menu)
      if (i >= 0) removeFromQueue(i)
    },
    [removeFromQueue, resolveCtxIndex],
  )

  // 队列排序的菜单入口：把右键那一行按 key 重新定位后挪一格或置顶。
  // 边界不在这里拦——moveTrackInQueue 会判越界直接返回，菜单只管发意图。
  /** @type {(menu: CtxMenu, dir: 'up' | 'down' | 'top') => void} */
  const onMoveInQueue = useCallback(
    (menu, dir) => {
      const i = resolveCtxIndex(menu)
      if (i < 0) return
      if (dir === 'top') moveInQueue(i, 0)
      else if (dir === 'up') moveInQueue(i, i - 1)
      else moveInQueue(i, i + 1)
    },
    [moveInQueue, resolveCtxIndex],
  )

  const contextMenu = useMemo(
    () => ({
      menu: ctxMenu,
      menuRef: ctxMenuRef,
      onClose: () => setCtxMenu(null),
      onPlayNow,
      onPlayNext: playNext,
      onEnqueue: (/** @type {Track} */ track) => enqueueTracks([track]),
      onAddToPlaylist: (/** @type {Track} */ track) => setAddToPlaylistFor([track]),
      onShowDetails,
      onDownload: downloadTrack,
      onRemoveFromQueue,
      onMoveInQueue,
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
      onMoveInQueue,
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
