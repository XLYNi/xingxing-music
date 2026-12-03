/**
 * 播放领域装配
 *
 * 把「引用袋 + 界面状态 + 设置 + 资料库/搜索/下载/历史」接到 usePlaybackSession，
 * 再补上播放条要用的派生（当前曲目、是否已喜欢、下一首预告、媒体元信息）和两条与
 * 播放强绑定的副作用（输出设备重放、静态列表登记）。App 只拿一个 player 对象，
 * 会话那五十多个依赖不再摊在根组件里。
 *
 * 入参刻意用 Pick 而不是整份领域对象：调用点只交出真正会被读到的字段，
 * 多要一个字段就得改类型，防止这层悄悄膨胀成第二个 App。
 *
 * @typedef {ReturnType<typeof import('./useAppRefs.js').default>} AppRefs
 * @typedef {ReturnType<typeof import('./usePlaybackUiState.js').default>} PlaybackUi
 * @typedef {ReturnType<typeof import('./useAppSettings.js').default>} AppSettings
 * @typedef {ReturnType<typeof import('./useLibraryDomain.js').default>} LibraryDomain
 * @typedef {ReturnType<typeof import('./useAppNotifications.js').default>} AppNotices
 * @typedef {ReturnType<typeof import('./usePlaybackHistory.js').default>} PlaybackHistory
 * @typedef {ReturnType<typeof import('./useLyricsPreferences.js').default>} LyricsPreferences
 * @typedef {import('../types/models').Track} Track
 */
import { useCallback, useEffect, useMemo } from 'react'
import { baseKey } from '../lib/trackUtils.js'
import { currentIndexRef, playlistRef, setPlaybackIndex, setPlaybackPlaylist } from '../lib/playbackStore.js'
import usePlaybackSession from './usePlaybackSession.js'

/** @param {{
 *   refs: AppRefs,
 *   ui: PlaybackUi,
 *   settings: Pick<AppSettings, 'audioQualityRef' | 'playbackPrefs' | 'settingsReady'>,
 *   notices: Pick<AppNotices, 'setToast' | 'setPlayErr'>,
 *   library: Pick<LibraryDomain, 'likedKeys' | 'localLibrary' | 'moveTrackInPlaylist' | 'toggleTrackLike'>,
 *   history: Pick<PlaybackHistory, 'history' | 'setHistory'>,
 *   lyricsPrefs: Pick<LyricsPreferences, 'setLyricOffset'>,
 *   playlist: Track[],
 *   currentIndex: number,
 * }} args */
export default function usePlayerDomain({
  refs,
  ui,
  settings,
  notices,
  library,
  history,
  lyricsPrefs,
  playlist,
  currentIndex,
}) {
  const { audioRef, playTokenRef, failedTrackRef, restoreSeekRef, restoredRef, bufferingRef } = refs
  const { seekingRef, playContextRef, contextListsRef, shuffleBagRef, teardownEqRef } = refs
  const { dragIndexRef, dragListIdRef, dragTrackRef } = refs
  const { autoSkipFailedRef, fadeInMsRef, crossfadeMsRef, nextTrackRef } = refs
  const { setToast, setPlayErr } = notices
  const { setHistory } = history
  const { setLyricOffset } = lyricsPrefs
  const { audioQualityRef, playbackPrefs, settingsReady } = settings
  const {
    isPlaying,
    setIsPlaying,
    setIsBuffering,
    setDuration,
    volume,
    muted,
    playMode,
    playbackRate,
    sleepMinutes,
    sleepEndRef,
    setEqBands,
    setEqOn,
    audioGraphRef,
    audioEpoch,
    setAudioEpoch,
    queueSelected,
    setQueueSelected,
    queueSelectMode,
    setQueueSelectMode,
    setPlayMode,
    setPlaybackRate,
    setSleepMinutes,
    setMuted,
    changeVolume,
  } = ui

  const current = currentIndex >= 0 ? playlist[currentIndex] : null
  const currentLiked = useMemo(
    () => !!(current?.key && library.likedKeys.has(baseKey(current.key))),
    [current, library.likedKeys],
  )
  const toggleCurrentLike = useCallback(() => {
    if (!current?.key) return
    library.toggleTrackLike(current)
  }, [current, library])

  // 下一首预告（纯派生，不切歌）。单曲循环显示本曲、随机显示提示、顺序播完即停显示结束。
  const nextUp = useMemo(() => {
    if (!current || playlist.length < 1) return null
    if (playMode === 'single') return { track: current, label: '单曲循环' }
    if (playMode === 'shuffle') return { track: null, label: '随机播放' }
    if (playMode === 'order' && currentIndex === playlist.length - 1) {
      return { track: null, label: '播完即停' }
    }
    const t = playlist[(currentIndex + 1) % playlist.length]
    return t && t !== current ? { track: t, label: '下一首' } : null
  }, [current, currentIndex, playMode, playlist])

  const meta = useMemo(
    () =>
      current
        ? {
            title: current.title || '未知曲目',
            artist: current.artist || '未知歌手',
            image: current.image,
          }
        : { title: '尚未播放', artist: '选择一首音乐开始', image: null },
    [current],
  )

  // 输出设备：Chromium 的 setSinkId 在切换音频元素（EQ 重建）后要重新应用。
  useEffect(() => {
    const audio = audioRef.current
    if (!audio?.setSinkId) return
    const id = playbackPrefs.outputDevice || ''
    try {
      const p = audio.setSinkId(id)
      if (p?.catch) {
        p.catch(() => setToast({ text: '输出设备切换失败，已使用系统默认设备' }))
      }
    } catch (_) {
      setToast({ text: '当前系统不支持切换输出设备' })
    }
  }, [audioEpoch, playbackPrefs.outputDevice, setToast, audioRef])

  /*
   * 静态列表的 local / queue / history 三项由这里登记；all（搜索结果）与
   * downloads（下载列表）依赖下游领域，仍由 App 在拿到它们后登记，避免
   * 与本 hook 形成循环依赖。
   */
  useEffect(() => {
    const map = contextListsRef.current
    map.local = library.localLibrary
    map.queue = playlist
    map.history = history.history
  }, [library.localLibrary, playlist, history.history, contextListsRef])

  const session = usePlaybackSession({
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
    shuffleBag: shuffleBagRef.current,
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
    moveTrackInPlaylist: library.moveTrackInPlaylist,
    setPlaylist: setPlaybackPlaylist,
    setCurrentIndex: setPlaybackIndex,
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
  })

  return {
    ...session,
    current,
    currentLiked,
    toggleCurrentLike,
    nextUp,
    meta,
    playlist,
    queueSelected,
    queueSelectMode,
  }
}
