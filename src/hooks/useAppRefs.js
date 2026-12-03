/**
 * 播放内核与界面共用的一组长期引用
 *
 * 这些 ref 的生命周期等于应用本身，既被播放会话（play/next/回滚）读写，也被
 * 界面回调（搜索框、导入、拖拽、列表上下文）读写。它们放进独立 hook 只为让
 * App.jsx 专注编排，语义上仍然是"一整个应用共用的一袋可变槽位"，不要在这里
 * 加派生状态——需要重渲染的东西不属于 ref。
 *
 * @typedef {import('../types/models').Track[]} TrackList
 * @typedef {{ list: TrackList, id: string }} PlayContext
 * @typedef {Record<string, TrackList>} ContextLists
 */
import { useCallback, useRef } from 'react'
import { createShuffleBag } from '../lib/trackUtils.js'

export default function useAppRefs() {
  const audioRef = useRef(
    /** @type {(HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }) | null} */ (null),
  )
  const playTokenRef = useRef(0) // 切歌令牌，让过期的异步播放结果失效
  const failedTrackRef = useRef(null) // 播放失败时记住目标曲目，供"重试"按钮复用
  // 自动跳过 / 淡入 / 下一首转发：内核里的 play 比 nextTrack 先定义，只能走 ref。
  const autoSkipFailedRef = useRef(false)
  const fadeInMsRef = useRef(0)
  const crossfadeMsRef = useRef(0)
  const nextTrackRef = useRef(null)
  const restoredRef = useRef(false) // 续播恢复未完成前不落盘，避免空状态覆盖已保存的进度
  const restoreSeekRef = useRef(0) // 恢复出的断点进度，供用户按播放键时从此处续上
  // 起播缓冲期：让 timeupdate 不把"旧曲目残留进度"写回 UI，避免标题已切、进度乱跳
  const bufferingRef = useRef(false)
  const lyricRef = useRef(null)
  const seekingRef = useRef(false)
  const searchInputRef = useRef(/** @type {HTMLInputElement | null} */ (null))
  const focusSearch = useCallback(() => searchInputRef.current?.focus(), [])
  const importBusyRef = useRef(false) // 导入选择器只允许一个在途，防止连点重复批次
  const teardownEqRef = useRef(null) // 播放会话内 teardownEq 的转发引用，规避 useCallback 依赖 TDZ
  // 当前播放来源列表：从哪个列表点歌，上一首/下一首就在那个列表里切
  const playContextRef = useRef(/** @type {PlayContext} */ ({ list: [], id: '' }))
  // 各页面渲染时登记自己的曲目列表，供点击回调按 ctxId 取用
  const contextListsRef = useRef(/** @type {ContextLists} */ ({}))
  const shuffleBagRef = useRef(createShuffleBag())
  // 拖拽：起点索引、所属歌单 id、被拖起的曲目本体（跨列表落点读取）
  const dragIndexRef = useRef(null)
  const dragListIdRef = useRef(null)
  const dragTrackRef = useRef(null)

  return {
    audioRef,
    playTokenRef,
    failedTrackRef,
    autoSkipFailedRef,
    fadeInMsRef,
    crossfadeMsRef,
    nextTrackRef,
    restoredRef,
    restoreSeekRef,
    bufferingRef,
    lyricRef,
    seekingRef,
    searchInputRef,
    focusSearch,
    importBusyRef,
    teardownEqRef,
    playContextRef,
    contextListsRef,
    shuffleBagRef,
    dragIndexRef,
    dragListIdRef,
    dragTrackRef,
  }
}
