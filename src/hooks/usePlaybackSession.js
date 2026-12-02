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
    const off = ElectronAPI()?.onDesktopLyricsCommand?.((cmd) => {
      if (cmd === 'prev') prevTrack()
      else if (cmd === 'next') nextTrack()
      else if (cmd === 'toggle') togglePlay()
      else if (cmd === 'offset-back') setLyricOffset((v) => stepLyricOffset(v, -0.5))
      else if (cmd === 'offset-forward') setLyricOffset((v) => clampLyricOffset(stepLyricOffset(v, 0.5)))
    })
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
    const off = ElectronAPI()?.onGlobalShortcut?.((action) => {
      if (action === 'playPause') togglePlay()
      else if (action === 'next') nextTrack()
      else if (action === 'prev') prevTrack()
      else if (action === 'mute') setMuted((v) => !v)
    })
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
