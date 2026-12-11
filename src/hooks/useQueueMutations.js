/*
 * 队列编辑域：删除、清空、排序、拖拽、批量选择与纯入队。
 *
 * 只改队列、播放上下文与选择集；真正起播仍由播放内核负责。
 * 当前曲被删时的统一收尾也放在这里，保证单删/批量删/清空不会各写一份。
 */
import { useCallback } from 'react'
import { baseKey, queueSignature } from '../lib/trackUtils.js'
import {
  appendUniqueTracks,
  insertUniqueAt,
  removeIndex as removeQueueIndex,
  removeIndexes as removeQueueIndexes,
  moveItem as moveQueueItem,
  moveToSlot as moveQueueToSlot,
  moveManyToSlot as moveQueueManyToSlot,
  adjustSelectedIndexes,
} from '../lib/queueOps.js'
import { appendShuffleBag } from '../lib/shuffleBag.js'
import { cancelCrossfade } from '../lib/crossfade.js'
import { cancelAudioFade } from '../lib/audioFade.js'

/** @template T @typedef {import('react').MutableRefObject<T>} MutableRef */
/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../types/models').FailedTrack} FailedTrack */
/** @typedef {import('../types/settings').ConfirmFn} ConfirmFn */
/** @typedef {{ list: Track[], id?: string, ctxId?: string, bagKey?: string, random?: boolean }} PlayContext */
/** @typedef {{ key: string, order: number[], pos: number, signature: string, history: number[] }} ShuffleBag */
/**
 * @typedef {{
 *   confirm: ConfirmFn,
 *   audioRef: import('react').RefObject<HTMLAudioElement | null>,
 *   playTokenRef: MutableRef<number>,
 *   failedTrackRef: MutableRef<FailedTrack | null>,
 *   restoreSeekRef: MutableRef<number>,
 *   bufferingRef: MutableRef<boolean>,
 *   bufferingTokenRef: MutableRef<number>,
 *   autoSkipChainRef: MutableRef<number>,
 *   playlistRef: MutableRef<Track[]>,
 *   currentIndexRef: MutableRef<number>,
 *   playContextRef: MutableRef<PlayContext>,
 *   shuffleBagRef: ShuffleBag,
 *   dragIndexRef: MutableRef<number | null>,
 *   dragListIdRef: MutableRef<string | null>,
 *   dragTrackRef: MutableRef<Track | null>,
 *   resetShuffleBag: () => void,
 *   setPlaylist: import('react').Dispatch<import('react').SetStateAction<Track[]>>,
 *   setCurrentIndex: import('react').Dispatch<import('react').SetStateAction<number>>,
 *   setIsPlaying: import('react').Dispatch<import('react').SetStateAction<boolean>>,
 *   setIsBuffering: import('react').Dispatch<import('react').SetStateAction<boolean>>,
 *   setCurrentTime: (value: number) => void,
 *   setDuration: import('react').Dispatch<import('react').SetStateAction<number>>,
 *   setPlayErr: import('react').Dispatch<import('react').SetStateAction<string>>,
 *   setQueueSelected: import('react').Dispatch<import('react').SetStateAction<Set<number>>>,
 *   setQueueSelectMode: import('react').Dispatch<import('react').SetStateAction<boolean>>,
 *   moveTrackInPlaylist: (id: string, from: number, to: number) => void,
 *   setToast: (msg: { text: string, action?: { label: string, onClick: () => void } }) => void,
 * }} QueueMutationArgs
 */

/** @param {QueueMutationArgs} args */
export default function useQueueMutations({
  confirm,
  audioRef,
  playTokenRef,
  failedTrackRef,
  restoreSeekRef,
  bufferingRef,
  bufferingTokenRef,
  autoSkipChainRef,
  playlistRef,
  currentIndexRef,
  playContextRef,
  // 注意：这是洗牌袋对象本身（App 传 shuffleBagRef.current），不是 React ref。
  shuffleBagRef,
  dragIndexRef,
  dragListIdRef,
  dragTrackRef,
  resetShuffleBag,
  setPlaylist,
  setCurrentIndex,
  setIsPlaying,
  setIsBuffering,
  setCurrentTime,
  setDuration,
  setPlayErr,
  setQueueSelected,
  setQueueSelectMode,
  moveTrackInPlaylist,
  setToast,
}) {
  // 删掉"正在播放的那一首"的统一收尾：作废令牌、收回缓冲、停音源、索引归 -1、进度归零。
  // 单曲删、批量删、本地库删三个入口共用这一份收尾。
  // 若缺少统一处理，删当前曲后可能停在「取流中」，或索引与进度未复位。
  const resetCurrentAfterRemoval = useCallback(() => {
    ++playTokenRef.current
    bufferingRef.current = false
    bufferingTokenRef.current = 0
    setIsBuffering(false)
    if (audioRef.current) {
      cancelCrossfade(audioRef.current)
      cancelAudioFade(audioRef.current)
      audioRef.current.pause()
      // 用 removeAttribute + load 而不是只写 src=''：避免部分浏览器把空 src
      // 当成一次真实加载失败，触发 onError 的“播放失败”错误态。
      try {
        audioRef.current.removeAttribute('src')
        audioRef.current.load()
      } catch (_) {}
    }
    failedTrackRef.current = null
    setPlayErr('')
    setCurrentIndex(-1)
    setIsPlaying(false)
    setCurrentTime(0)
    setDuration(0)
    restoreSeekRef.current = 0 // 删当前曲时一并清断点，防止残留断点套到下一首
    resetShuffleBag()
  }, [
    audioRef,
    bufferingRef,
    bufferingTokenRef,
    failedTrackRef,
    playTokenRef,
    resetShuffleBag,
    restoreSeekRef,
    setCurrentIndex,
    setCurrentTime,
    setDuration,
    setIsBuffering,
    setIsPlaying,
    setPlayErr,
  ])

  // 删除队列项时同步播放上下文。队列与上下文可能已经分叉（enqueue / playNext
  // 只动队列），因此不能拿队列下标直接删上下文，而要按歌曲 key 找到同一首再删。
  /** @type {(track: Track) => void} */
  const dropCtxTrack = useCallback(
    (track) => {
      const ctx = playContextRef.current
      if (!ctx?.list?.length || !track?.key) return
      const k = baseKey(track.key)
      const at = ctx.list.findIndex((/** @type {Track} */ t) => baseKey(t.key) === k)
      if (at < 0) return
      playContextRef.current = { ...ctx, list: [...ctx.list.slice(0, at), ...ctx.list.slice(at + 1)] }
    },
    [playContextRef],
  )

  // 从队列移除指定曲目；正在播放的那首被移除时暂停并归零
  /** @type {(i: number) => void} */
  const removeFromQueue = useCallback(
    (i) => {
      const result = removeQueueIndex(playlistRef.current, i)
      if (!result.changed) return
      const cur = currentIndexRef.current
      const removed = result.removed
      setPlaylist(result.list)
      // 选择集用的是“实例下标”：删中间一项后，后面的选中项要整体前移一位。
      // 旧实现按 removed.key 删除，和实例下标的语义不一致，会留下越界/错位选择。
      setQueueSelected((prev) => adjustSelectedIndexes(prev, [i]))
      // 同步播放上下文，避免 next / prev 按旧快照切到已删除的曲目。
      if (removed) dropCtxTrack(removed)
      resetShuffleBag()
      if (i === cur) {
        resetCurrentAfterRemoval()
      } else if (cur >= 0 && i < cur) {
        setCurrentIndex(currentIndexRef.current - 1)
      }
    },
    [
      resetCurrentAfterRemoval,
      dropCtxTrack,
      playlistRef,
      setPlaylist,
      currentIndexRef,
      resetShuffleBag,
      setCurrentIndex,
      setQueueSelected,
    ],
  )

  // 清空队列必须连播放上下文、索引、audio.src 一起清，否则空态按播放还能续播旧歌
  const clearQueue = useCallback(() => {
    ++playTokenRef.current
    if (audioRef.current) {
      cancelCrossfade(audioRef.current)
      cancelAudioFade(audioRef.current)
      audioRef.current.pause()
      try {
        audioRef.current.removeAttribute('src')
        audioRef.current.load()
      } catch (_) {}
    }
    setPlaylist([])
    playContextRef.current = { list: [], ctxId: '', id: '', random: false, bagKey: '' }
    failedTrackRef.current = null
    setPlayErr('')
    resetShuffleBag()
    setCurrentIndex(-1)
    setIsPlaying(false)
    setIsBuffering(false)
    bufferingRef.current = false
    bufferingTokenRef.current = 0
    setCurrentTime(0)
    setDuration(0)
    setQueueSelected(new Set())
    autoSkipChainRef.current = 0
    restoreSeekRef.current = 0 // 清空队列时一并清断点
  }, [
    audioRef,
    bufferingRef,
    bufferingTokenRef,
    failedTrackRef,
    playContextRef,
    playTokenRef,
    resetShuffleBag,
    restoreSeekRef,
    autoSkipChainRef,
    setCurrentIndex,
    setCurrentTime,
    setDuration,
    setIsBuffering,
    setIsPlaying,
    setPlayErr,
    setPlaylist,
    setQueueSelected,
  ])

  // 队列批量删除：按“实例下标”选中，重复曲目只删被选中的那一行。
  // 删除后按移除前后的数量重定位当前项，不依赖会漂移的 key。
  /** @type {(indexes: number[] | null | undefined) => void} */
  const removeSelectedFromQueue = useCallback(
    (indexes) => {
      const list = playlistRef.current
      const del = new Set(
        (Array.isArray(indexes) ? indexes : [])
          .map((i) => Number(i))
          .filter((i) => Number.isInteger(i) && i >= 0 && i < list.length),
      )
      if (!del.size) return
      const cur = currentIndexRef.current
      const curTrack = cur >= 0 ? list[cur] : null
      const curRemoved = del.has(cur)
      const beforeCur = [...del].filter((i) => i < cur).length
      const result = removeQueueIndexes(list, [...del])
      const next = result.list
      setPlaylist(next)
      // 批量删同样同步上下文：队列下标与上下文下标一旦分叉就会删错
      result.removed.forEach(dropCtxTrack)
      resetShuffleBag()
      if (curRemoved || !curTrack) {
        resetCurrentAfterRemoval()
      } else {
        const ci = cur - beforeCur
        if (ci >= 0 && ci < next.length && next[ci] === curTrack) setCurrentIndex(ci)
        else {
          const found = next.findIndex((t) => t === curTrack)
          if (found >= 0) setCurrentIndex(found)
          else resetCurrentAfterRemoval()
        }
      }
      setQueueSelected(new Set())
      setQueueSelectMode(false)
    },
    [
      resetCurrentAfterRemoval,
      dropCtxTrack,
      playlistRef,
      setPlaylist,
      currentIndexRef,
      resetShuffleBag,
      setCurrentIndex,
      setQueueSelected,
      setQueueSelectMode,
    ],
  )

  // 排序类操作给一条可撤销的提示：拖动/右键挪错位置后不必再手动拖回来。
  // 撤销按"曲目对象引用"重新定位当前曲，避免顺序变了以后按旧下标取到别的歌。
  /** @type {(before: Track[], text: string) => void} */
  const offerUndo = useCallback(
    (before, text) => {
      setToast({
        text,
        action: {
          label: '撤销',
          onClick: () => {
            const cur = currentIndexRef.current
            const curTrack = cur >= 0 ? playlistRef.current[cur] : null
            setPlaylist(before)
            resetShuffleBag()
            if (curTrack) {
              const at = before.indexOf(curTrack)
              if (at >= 0) setCurrentIndex(at)
            }
          },
        },
      })
    },
    [currentIndexRef, playlistRef, resetShuffleBag, setCurrentIndex, setPlaylist, setToast],
  )

  // 队列拖拽排序：移动曲目并同步当前播放索引、上下文列表
  /** @type {(from: number, to: number) => void} */
  const moveTrackInQueue = useCallback(
    (from, to) => {
      const before = playlistRef.current
      const result = moveQueueItem(before, from, to)
      if (!result.moved) return
      setPlaylist(result.list)
      offerUndo(before, '已调整顺序')
      // 队列只负责播放顺序，不把上下文列表覆盖成队列顺序。
      // 长度相同但顺序错配会串歌，也会让来源列表失去原貌。
      resetShuffleBag()
      const cur = currentIndexRef.current
      let ci = cur
      if (cur === from) ci = to
      else if (from < cur && to >= cur) ci = cur - 1
      else if (from > cur && to <= cur) ci = cur + 1
      if (ci !== cur) setCurrentIndex(ci)
    },
    [currentIndexRef, offerUndo, playlistRef, resetShuffleBag, setCurrentIndex, setPlaylist],
  )

  // 拖动排序：按"插入空隙"移动，落点就是拖动时画出来的那条线。
  // 与 moveTrackInQueue 的差别见 lib/queueOps.moveToSlot：那个是替换下标，会让目标行整体后移。
  /** @type {(from: number, insertAt: number) => number | null} */
  const moveTrackToSlot = useCallback(
    (from, insertAt) => {
      const before = playlistRef.current
      const result = moveQueueToSlot(before, from, insertAt)
      if (!result.moved) return null
      setPlaylist(result.list)
      offerUndo(before, `已移动到第 ${result.index + 1} 位`)
      resetShuffleBag()
      const cur = currentIndexRef.current
      if (cur != null && cur >= 0) {
        const dest = result.index
        let ci = cur
        if (cur === from) ci = dest
        else if (from < cur && dest >= cur) ci = cur - 1
        else if (from > cur && dest <= cur) ci = cur + 1
        if (ci !== cur) setCurrentIndex(ci)
      }
      return result.index
    },
    [currentIndexRef, offerUndo, playlistRef, resetShuffleBag, setCurrentIndex, setPlaylist],
  )

  // 多选批量拖动：整块搬到目标空隙，块内顺序保持不动。
  // 返回被搬走的曲目在新队列里的下标（按升序），供队列页把选择集跟过去。
  /** @type {(fromIndexes: number[], insertAt: number) => number[] | null} */
  const moveTracksToSlot = useCallback(
    (fromIndexes, insertAt) => {
      const before = playlistRef.current
      const result = moveQueueManyToSlot(before, fromIndexes, insertAt)
      if (!result.moved) return null
      const curTrack = currentIndexRef.current >= 0 ? before[currentIndexRef.current] : null
      setPlaylist(result.list)
      resetShuffleBag()
      if (curTrack) {
        const at = result.list.indexOf(curTrack)
        if (at >= 0) setCurrentIndex(at)
      }
      offerUndo(before, `已移动 ${result.indexes.length} 首`)
      return result.indexes
    },
    [currentIndexRef, offerUndo, playlistRef, resetShuffleBag, setCurrentIndex, setPlaylist],
  )

  // 稳定的拖拽/批量选择回调，供 TrackRow memo 比较器按引用判断，避免每次 App 重渲染都重建
  // 跨列表拖拽（批 6）：dragstart 同时记下曲目本体与来源列表，拖到别处才知道"拖来的是谁、从哪来"
  /** @type {(_e: unknown, idx: number, track: Track | null, listId?: string) => void} */
  const onDragStartStable = useCallback(
    (_e, idx, track, listId) => {
      dragIndexRef.current = idx
      dragTrackRef.current = track || null
      // 源页面不传 listId 时必须清掉上一次的归属，否则从歌单拖过一次后
      // 再拖搜索结果会把旧歌单当成源，落点变成随机挪动歌单曲目。
      dragListIdRef.current = listId || null
    },
    [dragIndexRef, dragListIdRef, dragTrackRef],
  )
  /** @type {() => void} */
  const onDragEndStable = useCallback(() => {
    dragIndexRef.current = null
    dragListIdRef.current = null
    dragTrackRef.current = null
  }, [dragIndexRef, dragListIdRef, dragTrackRef])
  // onDropQueue 见下方 enqueueTracks 之后（跨列表入队要用到它）
  /** @type {(_e: unknown, idx: number) => void} */
  const onDropPlaylist = useCallback(
    (_e, idx) => {
      const from = dragIndexRef.current
      const listId = dragListIdRef.current
      dragIndexRef.current = null
      if (from !== null && listId) moveTrackInPlaylist(listId, from, idx)
    },
    [moveTrackInPlaylist, dragIndexRef, dragListIdRef],
  )
  /** @type {(index: number) => void} */
  const toggleQueueSelect = useCallback(
    (index) =>
      setQueueSelected((prev) => {
        if (!Number.isInteger(index) || index < 0) return prev
        const next = new Set(prev)
        if (next.has(index)) next.delete(index)
        else next.add(index)
        return next
      }),
    [setQueueSelected],
  )
  // 单行删除加二次确认，降低误触成本（批量删除走独立入口，不受影响）
  /** @type {(idx: number) => Promise<void>} */
  const confirmRemoveFromQueue = useCallback(
    async (idx) => {
      const t = playlistRef.current[idx]
      if (
        t &&
        (await confirm({
          title: '从队列移除？',
          message: `「${t.title}」将从当前播放队列移除。`,
          confirmText: '移除',
          danger: true,
        }))
      ) {
        // 确认框期间队列可能已被别处增删/排序，不能继续用点击时的 idx。
        const key = baseKey(t.key)
        const at = playlistRef.current.findIndex((/** @type {Track} */ x) => baseKey(x.key) === key)
        if (at >= 0) removeFromQueue(at)
      }
    },
    [removeFromQueue, playlistRef, confirm],
  )

  // 纯入队——去重追加到队尾，绝不切歌。右键「加入队尾」用它，与文案一致。
  /** @type {(tracks: Track[]) => number} */
  const enqueueTracks = useCallback(
    (tracks) => {
      const oldList = playlistRef.current
      const result = appendUniqueTracks(oldList, tracks)
      if (!result.fresh.length) return 0
      setPlaylist(result.list)
      // 入队只是尾部追加，已有下标不变；把新增曲目追加进洗牌袋即可，不能每次清空袋子，
      // 否则“猜你想听”/随机播放会丢掉已经走过的序列。
      // 追加后必须同步内容指纹，否则 nextTrack 会认为队列变了而重建，追加的序列白做。
      const appended = appendShuffleBag(shuffleBagRef, {
        oldLength: oldList.length,
        oldSignature: queueSignature(oldList),
        freshCount: result.fresh.length,
        nextSignature: queueSignature(result.list),
      })
      if (!appended) resetShuffleBag()
      return result.fresh.length
    },
    [playlistRef, resetShuffleBag, setPlaylist, shuffleBagRef],
  )

  // 跨列表拖拽。队列页行落点有两种语义——
  // 同队列内拖动 = 排序；从别的列表拖来 = 插到该行位置（纯入队、不切歌）。
  // 两者都必须带着"当前播放索引"一起走，否则拖完当前曲会莫名跳到别首。
  // 事件只是拖放的信封，触摸路径传 null：动作只依赖 dragstart 记下的那几个 ref。
  /** @type {(_e: unknown, idx: number, edge?: 'before' | 'after') => number | null} */
  const onDropQueue = useCallback(
    (_e, idx, edge) => {
      const from = dragIndexRef.current
      const srcList = dragListIdRef.current
      const tr = dragTrackRef.current
      dragIndexRef.current = null
      dragTrackRef.current = null
      // 插到这一行的上半区 = 插在它前面；下半区 = 插在它后面
      const slot = Number.isInteger(idx) ? idx + (edge === 'after' ? 1 : 0) : -1
      if (srcList && srcList !== 'queue' && tr) {
        if (slot < 0) return null
        const result = insertUniqueAt(playlistRef.current, tr, slot)
        if (!result.inserted) {
          // 以前这里直接 return，界面上就是"拖了没反应"——重复项必须说一句
          if (result.exists) setToast({ text: '这首歌已经在队列里了' })
          return null
        }
        setPlaylist(result.list)
        resetShuffleBag()
        const cur = currentIndexRef.current
        if (cur != null && result.at <= cur) {
          setCurrentIndex(cur + 1)
        }
        return result.at
      }
      if (from !== null && slot >= 0) return moveTrackToSlot(from, slot)
      return null
    },
    [
      moveTrackToSlot,
      dragIndexRef,
      dragListIdRef,
      dragTrackRef,
      playlistRef,
      setPlaylist,
      resetShuffleBag,
      currentIndexRef,
      setCurrentIndex,
      setToast,
    ],
  )

  // 侧栏「播放队列」落点：纯入队到队尾，绝不切歌（与右键「加入队尾」同口径）
  /** @type {() => number} */
  const dropOnQueue = useCallback(() => {
    const tr = dragTrackRef.current
    const srcList = dragListIdRef.current
    dragTrackRef.current = null
    dragIndexRef.current = null
    if (!tr || srcList === 'queue') return 0
    const added = enqueueTracks([tr])
    // 侧栏落点过去也是静默失败，和行内一样补一句
    if (!added) setToast({ text: '这首歌已经在队列里了' })
    return added
  }, [enqueueTracks, dragTrackRef, dragIndexRef, dragListIdRef, setToast])

  return {
    resetCurrentAfterRemoval,
    removeFromQueue,
    clearQueue,
    removeSelectedFromQueue,
    moveTrackInQueue,
    moveTrackToSlot,
    moveTracksToSlot,
    onDragStartStable,
    onDragEndStable,
    onDropPlaylist,
    toggleQueueSelect,
    confirmRemoveFromQueue,
    enqueueTracks,
    onDropQueue,
    dropOnQueue,
  }
}
