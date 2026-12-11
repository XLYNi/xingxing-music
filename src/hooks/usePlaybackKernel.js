/*
 * 播放内核：起播状态机（外移到 lib/playbackPlay.js）与四个领域 hook 的装配层。
 *
 * 依赖全部通过参数显式注入（ref 与 setter 由 App 传入），便于测试与复用。
 * 队列与当前索引以 lib/playbackStore.js 为唯一来源。
 */
import useQueueMutations from './useQueueMutations.js'
import usePlaybackRequests from './usePlaybackRequests.js'
import useTrackNavigation from './useTrackNavigation.js'
import usePlaybackToggle from './usePlaybackToggle.js'
import usePlaybackEngine from './usePlaybackEngine.js'
import {
  resolveUrl as resolveUrlDefault,
  invalidateResolvedUrl as invalidateResolvedUrlDefault,
  cacheResolvedAudio as cacheResolvedAudioDefault,
} from '../lib/resolveUrl.js'

/** @template T @typedef {{ current: T }} MutableRef */
/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../types/models').FailedTrack} FailedTrack */
/** @typedef {Record<string, string>} AudioQuality */
/** @typedef {{ preview?: boolean, clipStartMs?: number }} CacheWriteOptions */
/** @typedef {{ url: string, quality?: string, preview?: boolean, clipStartMs?: number, cached?: boolean }} CachedStream */
/** @typedef {{ key: string, order: number[], pos: number, signature: string, history: number[] }} ShuffleBag */
/** @typedef {{ list: Track[], id?: string, ctxId?: string, bagKey?: string, random?: boolean }} PlayContext */
/**
 * @typedef {{
 *   confirm: import('../types/settings').ConfirmFn,
 *   resolveUrl?: (track: Track, audioQuality?: AudioQuality, attempt?: number) => Promise<CachedStream>,
 *   invalidateResolvedUrl?: (track: Track | null) => void,
 *   cacheResolvedAudio?: (
 *     track: Track,
 *     quality: string | undefined,
 *     url: string,
 *     options?: CacheWriteOptions,
 *   ) => void,
 *   audioRef: MutableRef<HTMLAudioElement | null>,
 *   playTokenRef: MutableRef<number>,
 *   failedTrackRef: MutableRef<FailedTrack | null>,
 *   restoreSeekRef: MutableRef<number>,
 *   playlistRef: MutableRef<Track[]>,
 *   currentIndexRef: MutableRef<number>,
 *   bufferingRef: MutableRef<boolean>,
 *   playContextRef: MutableRef<PlayContext>,
 *   contextListsRef: MutableRef<Record<string, Track[]>>,
 *   shuffleBagRef: ShuffleBag,
 *   audioGraphRef: MutableRef<unknown>,
 *   teardownEqRef: MutableRef<((restore: boolean) => void) | null>,
 *   dragIndexRef: MutableRef<number | null>,
 *   dragListIdRef: MutableRef<string | null>,
 *   dragTrackRef: MutableRef<Track | null>,
 *   shuffle: boolean,
 *   playMode: string,
 *   audioQualityRef: MutableRef<AudioQuality>,
 *   autoSkipFailedRef: MutableRef<boolean>,
 *   fadeInMsRef: MutableRef<number>,
 *   crossfadeMsRef: MutableRef<number>,
 *   nextTrackRef: MutableRef<((options?: { natural?: boolean, autoSkip?: boolean }) => void) | null>,
 *   setPlaylist: import('react').Dispatch<import('react').SetStateAction<Track[]>>,
 *   setCurrentIndex: import('react').Dispatch<import('react').SetStateAction<number>>,
 *   setIsPlaying: import('react').Dispatch<import('react').SetStateAction<boolean>>,
 *   setIsBuffering: import('react').Dispatch<import('react').SetStateAction<boolean>>,
 *   setCurrentTime: (value: number) => void,
 *   setDuration: import('react').Dispatch<import('react').SetStateAction<number>>,
 *   setPlayErr: import('react').Dispatch<import('react').SetStateAction<string>>,
 *   setToast: import('react').Dispatch<import('react').SetStateAction<import('../types/settings').ToastMessage | null>>,
 *   setHistory: import('react').Dispatch<import('react').SetStateAction<Track[]>>,
 *   setPlayMode: import('react').Dispatch<import('react').SetStateAction<string>>,
 *   setQueueSelected: import('react').Dispatch<import('react').SetStateAction<Set<number>>>,
 *   setQueueSelectMode: import('react').Dispatch<import('react').SetStateAction<boolean>>,
 *   moveTrackInPlaylist: (id: string, from: number, to: number) => void,
 * }} PlaybackKernelArgs
 */

/** @param {PlaybackKernelArgs} args */
export default function usePlaybackKernel({
  confirm,
  resolveUrl = resolveUrlDefault,
  invalidateResolvedUrl = invalidateResolvedUrlDefault,
  cacheResolvedAudio = cacheResolvedAudioDefault,
  audioRef,
  playTokenRef,
  failedTrackRef,
  restoreSeekRef,
  playlistRef,
  currentIndexRef,
  bufferingRef,
  playContextRef,
  contextListsRef,
  // 注意：这是洗牌袋对象本身（App 传 shuffleBagRef.current），不是 React ref。
  shuffleBagRef,
  audioGraphRef,
  teardownEqRef,
  dragIndexRef,
  dragListIdRef,
  dragTrackRef,
  shuffle,
  playMode,
  audioQualityRef,
  autoSkipFailedRef,
  fadeInMsRef,
  crossfadeMsRef,
  nextTrackRef,
  setPlaylist,
  setCurrentIndex,
  setIsPlaying,
  setIsBuffering,
  setCurrentTime,
  setDuration,
  setPlayErr,
  setToast,
  setHistory,
  setPlayMode,
  setQueueSelected,
  setQueueSelectMode,
  moveTrackInPlaylist,
}) {
  const { play, bufferingTokenRef, autoSkipChainRef, resetShuffleBag } = usePlaybackEngine({
    resolveUrl,
    invalidateResolvedUrl,
    cacheResolvedAudio,
    audioRef,
    playTokenRef,
    failedTrackRef,
    restoreSeekRef,
    playlistRef,
    currentIndexRef,
    bufferingRef,
    shuffleBagRef,
    audioGraphRef,
    teardownEqRef,
    audioQualityRef,
    autoSkipFailedRef,
    fadeInMsRef,
    crossfadeMsRef,
    nextTrackRef,
    setCurrentIndex,
    setIsPlaying,
    setIsBuffering,
    setCurrentTime,
    setDuration,
    setPlayErr,
    setToast,
    setHistory,
  })
  // 播放请求入口：点歌、重试、实时切音质、入队并播、播放全部、从来源列表起播。
  // 这些函数只解释用户意图，真正的解析/装载/提交/回滚仍由上面的 play 完成。
  const { playAt, retryPlay, reloadCurrent, addAndPlay, playAll, shuffleAll, playFromList } =
    usePlaybackRequests({
      play,
      setToast,
      audioRef,
      currentIndexRef,
      failedTrackRef,
      playlistRef,
      playContextRef,
      shuffleBagRef,
      resetShuffleBag,
      setPlaylist,
      setPlayMode,
    })

  // 队列编辑域：删除/清空/排序/拖拽/选择/入队全部交给独立 hook，
  // 内核只保留起播、切歌、播放请求与模式联动。
  const {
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
  } = useQueueMutations({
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
  })

  const { nextTrack, prevTrack } = useTrackNavigation({
    play,
    playMode,
    shuffle,
    audioRef,
    currentIndexRef,
    playContextRef,
    playlistRef,
    setIsPlaying,
    shuffleBagRef,
  })

  const { togglePlay } = usePlaybackToggle({
    play,
    audioRef,
    currentIndexRef,
    playlistRef,
    restoreSeekRef,
    setIsPlaying,
  })

  return {
    play,
    playAt,
    retryPlay,
    reloadCurrent,
    resetCurrentAfterRemoval,
    removeFromQueue,
    clearQueue,
    removeSelectedFromQueue,
    moveTrackInQueue,
    moveTrackToSlot,
    moveTracksToSlot,
    onDragStartStable,
    onDragEndStable,
    onDropQueue,
    onDropPlaylist,
    dropOnQueue,
    toggleQueueSelect,
    confirmRemoveFromQueue,
    enqueueTracks,
    addAndPlay,
    playAll,
    shuffleAll,
    playFromList,
    nextTrack,
    prevTrack,
    togglePlay,
  }
}
