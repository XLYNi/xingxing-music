/*
 * App 的音乐域装配
 *
 * 下载、音质切换、本地曲库动作、搜索、发现页、无限流、歌词与右键菜单。
 * 这些域只依赖播放内核与资料库的既有状态，App 不再逐个接线。
 */
import { useCallback } from 'react'
import {
  playlistRef,
  currentIndexRef,
  setPlaybackPlaylist as setPlaylist,
  setPlaybackIndex as setCurrentIndex,
} from '../lib/playbackStore.js'
import _usePlayerDomain from './usePlayerDomain.js'
import _useAppSettings from './useAppSettings.js'
import _useLibraryDomain from './useLibraryDomain.js'
import _useAppRefs from './useAppRefs.js'
import _usePlaybackUiState from './usePlaybackUiState.js'
import _useLyricsPreferences from './useLyricsPreferences.js'
import _useLoginSession from './useLoginSession.js'
import useDownloadsDomain from './useDownloadsDomain.js'
import useAudioQualitySwitch from './useAudioQualitySwitch.js'
import useLocalLibraryActions from './useLocalLibraryActions.js'
import useSearchDomain from './useSearchDomain.js'
import useDiscoverDomain from './useDiscoverDomain.js'
import useEndlessFeed from './useEndlessFeed.js'
import useLyrics from './useLyrics.js'
import useTrackContextMenu from './useTrackContextMenu.js'

/**
 * @param {{
 *   player: ReturnType<typeof _usePlayerDomain>,
 *   settings: ReturnType<typeof _useAppSettings>,
 *   library: ReturnType<typeof _useLibraryDomain>,
 *   refs: ReturnType<typeof _useAppRefs>,
 *   ui: ReturnType<typeof _usePlaybackUiState>,
 *   lyricsPrefs: ReturnType<typeof _useLyricsPreferences>,
 *   session: ReturnType<typeof _useLoginSession>,
 *   playlist: import('../types/models').Track[],
 *   nav: string,
 *   view: string,
 *   setNav: import('react').Dispatch<import('react').SetStateAction<string>>,
 *   setView: import('react').Dispatch<import('react').SetStateAction<string>>,
 *   setDetailList: import('react').Dispatch<import('react').SetStateAction<import('../types/models').DetailList | null>>,
 *   showLyricDialog: boolean,
 *   setShowLyricDialog: import('react').Dispatch<import('react').SetStateAction<boolean>>,
 *   setToast: import('react').Dispatch<import('react').SetStateAction<import('../types/settings').ToastMessage | null>>,
 * }} args
 */
export default function useAppMusicDomains({
  player,
  settings,
  library,
  refs,
  ui,
  lyricsPrefs,
  session,
  playlist,
  nav,
  view,
  setNav,
  setView,
  setDetailList,
  showLyricDialog,
  setShowLyricDialog,
  setToast,
}) {
  const { audioQuality, audioQualityRef, changeAudioQuality } = settings
  const { current, reloadCurrent, enqueueTracks, removeFromQueue, moveTrackInQueue } = player
  const { localLibrary, localLibraryRef, localLibraryLoadedRef, persistLocalLibrary, setAddToPlaylistFor } =
    library
  const { importBusyRef, playContextRef, contextListsRef, shuffleBagRef, lyricRef } = refs
  const { isPlaying } = ui
  const { lyricOffset, desktopLyrics } = lyricsPrefs
  const { statuses } = session

  // 下载领域状态、任务机与 DownloadContext 值统一由 useDownloadsDomain 持有；
  // 下载完成后的入队直接交给内核的 enqueueTracks，不再直写 playbackStore。
  const {
    refreshDownloads,
    downloading,
    downloadProgress,
    downloadTrack,
    downloadsTracks,
    downloadErr,
    retryDownload,
    downloadContextValue,
  } = useDownloadsDomain({
    audioQuality,
    localLibraryRef,
    localLibraryLoadedRef,
    persistLocalLibrary,
    setToast,
    appendToQueue: enqueueTracks,
  })

  // 音质设置落盘之外，当前曲目若正好来自同一声源，就按新档位重新取流。
  const changeAudioQualityNow = useAudioQualitySwitch({
    audioQualityRef,
    changeAudioQuality,
    current,
    reloadCurrent,
    setToast,
  })

  // ---------- 本地曲库动作（hooks/useLocalLibraryActions.js） ----------
  const localActions = useLocalLibraryActions({
    localLibrary,
    localLibraryRef,
    localLibraryLoadedRef,
    persistLocalLibrary,
    importBusyRef,
    setToast,
    addAndPlay: player.addAndPlay,
    contextListsRef,
    playContextRef,
    playlistRef,
    currentIndexRef,
    shuffleBagRef,
    setPlaylist,
    setCurrentIndex,
    resetCurrentAfterRemoval: player.resetCurrentAfterRemoval,
  })

  // ---------- 搜索（hooks/useSearchDomain.js） ----------
  const searchDomain = useSearchDomain({ statuses, localLibrary, setNav, setView })
  const { keyword, lxPlatform, setLxPlatform, searchRows, selectSource, searchContextValue } = searchDomain
  const selectNav = useCallback(
    (/** @type {string} */ key) => {
      setNav(key)
      setView('browse')
      setDetailList(null)
      // 所有导航项统一清空搜索态/错误态，切到网易云不会残留全源搜索结果挡住卡片。
      if (key === 'qq' || key === 'lx' || key === 'netease' || key === 'qishui') {
        selectSource(key)
      }
      if (key === 'downloads') void refreshDownloads()
    },
    [refreshDownloads, selectSource, setDetailList, setNav, setView],
  )

  // ---------- 发现页（hooks/useDiscoverDomain.js） ----------
  const { discover, setDiscover, exploreContextValue } = useDiscoverDomain({
    nav,
    view,
    statuses,
    keyword,
    lxPlatform,
    setLxPlatform,
  })

  // ---------- QQ 电台/雷达无限流：播到队尾自动续拉新歌（hooks/useEndlessFeed.js） ----------
  useEndlessFeed({
    current,
    playlist,
    playContextRef,
    shuffleBagRef,
    enqueueTracks,
    setDiscover,
    discover,
  })

  // ---------- 歌词（hooks/useLyrics.js） ----------
  const lyricsDomain = useLyrics({
    current,
    lyricOffset,
    view,
    lyricRef,
    desktopLyrics,
    isPlaying,
    showLyricDialog,
    setShowLyricDialog,
  })

  // 列表播放、右键菜单与菜单动作统一由 useTrackContextMenu 持有。
  const menu = useTrackContextMenu({
    play: player.play,
    playFromList: player.playFromList,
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
    moveInQueue: moveTrackInQueue,
    downloading,
    downloadProgress,
  })
  const { ctxMenu, setCtxMenu } = menu

  return {
    refreshDownloads,
    downloading,
    downloadProgress,
    downloadsTracks,
    downloadErr,
    retryDownload,
    downloadContextValue,
    changeAudioQualityNow,
    localActions,
    searchDomain,
    searchRows,
    searchContextValue,
    selectNav,
    discover,
    setDiscover,
    exploreContextValue,
    lyricsDomain,
    menu,
    ctxMenu,
    setCtxMenu,
  }
}
