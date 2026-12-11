/*
 * 播放会话编排：续播恢复、播放内核、交叉淡化、音频事件、均衡器、
 * 系统媒体与桌面歌词命令的唯一接线处。
 *
 * 这是纯 React 编排层：播放状态机仍在 usePlaybackKernel，取流/提交/回滚仍在
 * lib 纯模块；App 只传入同一个 audio 元素、队列 ref 与状态 setter。
 */
import { useCallback, useEffect } from 'react'
import { ElectronAPI } from '../lib/trackUtils.js'
import { clampLyricOffset, stepLyricOffset } from '../lib/lyricsOffset.js'
import { publishTime } from '../lib/timeStore.ts'
import { useConfirm } from '../ui/ConfirmDialog.jsx'
import usePlaybackRestore from './usePlaybackRestore.js'
import usePlaybackKernel from './usePlaybackKernel.js'
import useAutoCrossfade from './useAutoCrossfade.js'
import useAudioEvents from './useAudioEvents.js'
import useEqualizer from './useEqualizer.js'
import useSystemMedia from './useSystemMedia.js'

/** @template T @typedef {import('react').MutableRefObject<T>} MutableRef */
/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../types/models').FailedTrack} FailedTrack */
/** @typedef {import('../types/settings').ToastMessage} ToastMessage */
/** @typedef {{ list: Track[], id?: string, ctxId?: string, bagKey?: string, random?: boolean }} PlayContext */
/** @typedef {{ key: string, order: number[], pos: number, signature: string, history: number[] }} ShuffleBag */
/** @typedef {{ ctx: AudioContext, src: MediaElementAudioSourceNode, low: BiquadFilterNode | null, mid: BiquadFilterNode | null, high: BiquadFilterNode | null }} AudioGraph */
/** @typedef {{ low: number, mid: number, high: number }} EqBands */
/**
 * @typedef {{
 *   audioRef: import('react').RefObject<HTMLAudioElement | null>,
 *   playTokenRef: MutableRef<number>,
 *   failedTrackRef: MutableRef<FailedTrack | null>,
 *   restoreSeekRef: MutableRef<number>,
 *   restoredRef: MutableRef<boolean>,
 *   bufferingRef: MutableRef<boolean>,
 *   seekingRef: MutableRef<boolean>,
 *   sleepEndRef: MutableRef<number>,
 *   playContextRef: MutableRef<PlayContext>,
 *   contextListsRef: MutableRef<Record<string, Track[]>>,
 *   shuffleBag: ShuffleBag,
 *   audioGraphRef: MutableRef<AudioGraph | null>,
 *   teardownEqRef: MutableRef<((restore: boolean) => void) | null>,
 *   dragIndexRef: MutableRef<number | null>,
 *   dragListIdRef: MutableRef<string | null>,
 *   dragTrackRef: MutableRef<Track | null>,
 *   autoSkipFailedRef: MutableRef<boolean>,
 *   fadeInMsRef: MutableRef<number>,
 *   crossfadeMsRef: MutableRef<number>,
 *   nextTrackRef: MutableRef<((options?: { natural?: boolean, autoSkip?: boolean }) => void) | null>,
 *   playlistRef: MutableRef<Track[]>,
 *   currentIndexRef: MutableRef<number>,
 *   playlist: Track[],
 *   currentIndex: number,
 *   current: Track | null,
 *   isPlaying: boolean,
 *   volume: number,
 *   muted: boolean,
 *   playMode: string,
 *   playbackRate: number,
 *   sleepMinutes: number,
 *   audioEpoch: number,
 *   settingsReady: boolean,
 *   playbackPrefs: { restoreSession?: boolean, defaultMode?: string, crossfadeMs?: number },
 *   audioQualityRef: MutableRef<Record<string, string>>,
 *   changeVolume: (value: number) => void,
 *   moveTrackInPlaylist: (id: string, from: number, to: number) => void,
 *   setPlaylist: import('react').Dispatch<import('react').SetStateAction<Track[]>>,
 *   setCurrentIndex: import('react').Dispatch<import('react').SetStateAction<number>>,
 *   setIsPlaying: import('react').Dispatch<import('react').SetStateAction<boolean>>,
 *   setIsBuffering: import('react').Dispatch<import('react').SetStateAction<boolean>>,
 *   setDuration: import('react').Dispatch<import('react').SetStateAction<number>>,
 *   setPlayErr: import('react').Dispatch<import('react').SetStateAction<string>>,
 *   setToast: import('react').Dispatch<import('react').SetStateAction<ToastMessage | null>>,
 *   setHistory: import('react').Dispatch<import('react').SetStateAction<Track[]>>,
 *   setPlayMode: import('react').Dispatch<import('react').SetStateAction<string>>,
 *   setPlaybackRate: import('react').Dispatch<import('react').SetStateAction<number>>,
 *   setQueueSelected: import('react').Dispatch<import('react').SetStateAction<Set<number>>>,
 *   setQueueSelectMode: import('react').Dispatch<import('react').SetStateAction<boolean>>,
 *   setSleepMinutes: import('react').Dispatch<import('react').SetStateAction<number>>,
 *   setAudioEpoch: import('react').Dispatch<import('react').SetStateAction<number>>,
 *   setEqBands: import('react').Dispatch<import('react').SetStateAction<EqBands>>,
 *   setEqOn: import('react').Dispatch<import('react').SetStateAction<boolean>>,
 *   setMuted: import('react').Dispatch<import('react').SetStateAction<boolean>>,
 *   setLyricOffset: import('react').Dispatch<import('react').SetStateAction<number>>,
 * }} PlaybackSessionArgs
 */

/** @param {PlaybackSessionArgs} args */
export default function usePlaybackSession({
  audioRef,
  playTokenRef,
  failedTrackRef,
  restoreSeekRef,
  restoredRef,
  bufferingRef,
  seekingRef,
  sleepEndRef,
  playContextRef,
  contextListsRef,
  shuffleBag, // 洗牌袋对象本身，不是 React ref
  audioGraphRef,
  teardownEqRef,
  dragIndexRef,
  dragListIdRef,
  dragTrackRef,
  autoSkipFailedRef,
  fadeInMsRef,
  crossfadeMsRef,
  nextTrackRef,
  playlistRef,
  currentIndexRef,
  playlist,
  currentIndex,
  current,
  isPlaying,
  volume,
  muted,
  playMode,
  playbackRate,
  sleepMinutes,
  audioEpoch,
  settingsReady,
  playbackPrefs,
  audioQualityRef,
  changeVolume,
  moveTrackInPlaylist,
  setPlaylist,
  setCurrentIndex,
  setIsPlaying,
  setIsBuffering,
  setDuration,
  setPlayErr,
  setToast,
  setHistory,
  setPlayMode,
  setPlaybackRate,
  setQueueSelected,
  setQueueSelectMode,
  setSleepMinutes,
  setAudioEpoch,
  setEqBands,
  setEqOn,
  setMuted,
  setLyricOffset,
}) {
  // ---------- 续播 ----------
  // 恢复 / 落盘 / 节流 / 退出兜底先于内核执行，恢复出的 seek 由内核在首次播放时接住。
  usePlaybackRestore({
    audioRef,
    playlistRef,
    currentIndexRef,
    restoreSeekRef,
    playContextRef,
    restoredRef,
    shuffleBagRef: shuffleBag,
    volume,
    muted,
    playMode,
    playbackRate,
    playlist,
    currentIndex,
    isPlaying,
    audioEpoch,
    settingsReady,
    restoreSession: playbackPrefs.restoreSession,
    defaultPlayMode: playbackPrefs.defaultMode,
    setPlaylist,
    setCurrentIndex,
    setVolume: changeVolume,
    setMuted,
    setPlayMode,
    setPlaybackRate,
    setCurrentTime: publishTime,
  })

  // ---------- 播放内核 ----------
  // 确认框由这里注入，内核保持纯 JS 依赖，便于 Node 侧直接测试状态机。
  const confirm = useConfirm()
  const {
    play,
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
  } = usePlaybackKernel({
    confirm,
    audioRef,
    playTokenRef,
    failedTrackRef,
    restoreSeekRef,
    playlistRef,
    currentIndexRef,
    bufferingRef,
    playContextRef,
    contextListsRef,
    shuffleBagRef: shuffleBag,
    audioGraphRef,
    teardownEqRef,
    dragIndexRef,
    dragListIdRef,
    dragTrackRef,
    shuffle: playMode === 'shuffle',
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
    setCurrentTime: publishTime,
    setDuration,
    setPlayErr,
    setToast,
    setHistory,
    setPlayMode,
    setQueueSelected,
    setQueueSelectMode,
    moveTrackInPlaylist,
  })
  // 自动跳过失败曲目时，内核需要调用“下一首”，但 nextTrack 在 play 之后才定义。
  nextTrackRef.current = nextTrack

  // 自然播完前进入交叉淡化窗口时提前切歌；单曲循环和顺序播放最后一首不抢结束逻辑。
  useAutoCrossfade({
    audioRef,
    audioGraphRef,
    audioEpoch,
    crossfadeMs: playbackPrefs.crossfadeMs,
    playlist,
    currentIndex,
    playMode,
    nextTrack,
  })

  // 桌面歌词窗的上一首/播放/下一首、歌词提前/延后命令。浮窗不持有播放状态，只转发到这里执行。
  useEffect(() => {
    const off = ElectronAPI()?.onDesktopLyricsCommand?.(
      /** @param {string} cmd */
      (cmd) => {
        if (cmd === 'prev') prevTrack()
        else if (cmd === 'next') nextTrack()
        else if (cmd === 'toggle') togglePlay()
        else if (cmd === 'offset-back')
          setLyricOffset(
            /** @param {number} v */
            (v) => stepLyricOffset(v, -0.5),
          )
        else if (cmd === 'offset-forward')
          setLyricOffset(
            /** @param {number} v */
            (v) => clampLyricOffset(stepLyricOffset(v, 0.5)),
          )
      },
    )
    return () => off?.()
  }, [nextTrack, prevTrack, togglePlay, setLyricOffset])

  // ---------- 音频事件 ----------
  useAudioEvents({
    audioRef,
    bufferingRef,
    seekingRef,
    sleepEndRef,
    volume,
    muted,
    playbackRate,
    sleepMinutes,
    audioEpoch,
    repeat: playMode === 'single',
    playMode,
    nextTrack,
    setIsPlaying,
    setCurrentTime: publishTime,
    setDuration,
    setSleepMinutes,
    setIsBuffering,
    setPlayErr,
    setToast,
    failedTrackRef,
    currentTrack: current,
    currentIndex,
  })

  // ---------- 均衡器 ----------
  const { teardownEq, toggleEq, setEqGain } = useEqualizer({
    audioRef,
    audioGraphRef,
    setEqBands,
    setEqOn,
    setPlayErr,
    setToast,
    setAudioEpoch,
  })
  // 供内核在切在线源前拆线；用 effect 同步，避免渲染期写 ref。
  useEffect(() => {
    teardownEqRef.current = teardownEq
  }, [teardownEq, teardownEqRef])

  // 系统级热键由主进程 globalShortcut 触发；动作与窗口内快捷键一致。
  useEffect(() => {
    const off = ElectronAPI()?.onGlobalShortcut?.(
      /** @param {string} action */
      (action) => {
        if (action === 'playPause') togglePlay()
        else if (action === 'next') nextTrack()
        else if (action === 'prev') prevTrack()
        else if (action === 'mute')
          setMuted(
            /** @param {boolean} v */
            (v) => !v,
          )
      },
    )
    return () => off?.()
  }, [togglePlay, nextTrack, prevTrack, setMuted])

  // ---------- 系统集成 ----------
  useSystemMedia({
    audioRef,
    audioEpoch,
    isPlaying,
    current,
    togglePlay,
    nextTrack,
    prevTrack,
    setIsPlaying,
  })

  const seek = useCallback(
    /** @param {number | { target?: { value?: string } }} val */
    (val) => {
      const t = typeof val === 'number' ? val : Number(val?.target?.value)
      if (!Number.isFinite(t) || !audioRef.current) return
      const duration = Number.isFinite(audioRef.current.duration) ? audioRef.current.duration : t
      const at = Math.max(0, Math.min(duration, t))
      audioRef.current.currentTime = at
      /* 拖动期间 timeupdate 被 seekingRef 挡住，这里必须主动推一次，否则进度条停在拖动前的位置 */
      publishTime(at)
    },
    [audioRef],
  )

  return {
    play,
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
    toggleEq,
    setEqGain,
    seek,
  }
}
