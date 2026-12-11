/**
 * 应用外壳所需的全部 Context 值
 *
 * App 只负责持有各领域 hook，把领域对象交给这里组装成 13 份 Context 值，
 * 免得根组件被上百行参数搬运占满。这里不做业务判断，只做取名字与打包。
 */
import { useMemo } from 'react'
import usePlayerStateContextValue from './usePlayerStateContextValue.js'
import usePlayerActionsContextValue from './usePlayerActionsContextValue.js'
import useLibraryContextValue from './useLibraryContextValue.js'
import useQueueContextValue from './useQueueContextValue.js'
import useQueueSelectionContextValue from './useQueueSelectionContextValue.js'
import useNavigationContextValue from './useNavigationContextValue.js'
import useSettingsContextValue from './useSettingsContextValue.js'
import useAppearanceContextValue from './useAppearanceContextValue.js'
import useAccountContextValue from './useAccountContextValue.js'
import useAppActionsValue from './useAppActionsValue.js'

/** @typedef {import('react').Dispatch<import('react').SetStateAction<boolean>>} BoolSetter */
/** @typedef {import('react').Dispatch<import('react').SetStateAction<import('../types/models').DetailList | null>>} DetailSetter */

/**
 * @param {{
 *   refs: ReturnType<typeof import('./useAppRefs.js').default>,
 *   snap: ReturnType<typeof import('../lib/playbackStore.js').usePlaybackSnapshot>,
 *   ui: ReturnType<typeof import('./usePlaybackUiState.js').default>,
 *   player: ReturnType<typeof import('./usePlayerDomain.js').default>,
 *   menu: ReturnType<typeof import('./useTrackContextMenu.js').default>,
 *   lyrics: ReturnType<typeof import('./useLyrics.js').default>,
 *   prefs: ReturnType<typeof import('./useLyricsPreferences.js').default>,
 *   nav: {
 *     nav: string,
 *     view: string,
 *     setView: (view: string) => void,
 *     selectNav: (key: string) => void,
 *     focusSearch: () => void,
 *     closeStage: () => void,
 *   },
 *   library: ReturnType<typeof import('./useLibraryDomain.js').default>,
 *   localActions: ReturnType<typeof import('./useLocalLibraryActions.js').default>,
 *   detail: {
 *     detailList: import('../types/models').DetailList | null,
 *     setDetailList: DetailSetter,
 *   },
 *   settings: ReturnType<typeof import('./useAppSettings.js').default>,
 *   appearance: ReturnType<typeof import('./useWallpaper.js').default>,
 *   account: ReturnType<typeof import('./useLoginSession.js').default>,
 *   extras: {
 *     setToast: (toast: import('../types/settings').ToastMessage) => void,
 *     setShowShortcuts: BoolSetter,
 *     setShowLyricDialog: BoolSetter,
 *     setPlaylistName: (name: string) => void,
 *     changeAudioQualityNow: ReturnType<typeof import('./useAudioQualitySwitch.js').default>,
 *     publishTime: (seconds: number) => void,
 *     downloadContextValue: ReturnType<
 *       typeof import('./useDownloadsDomain.js').default
 *     >['downloadContextValue'],
 *     historyContextValue: ReturnType<
 *       typeof import('./usePlaybackHistory.js').default
 *     >['historyContextValue'],
 *     searchContextValue: ReturnType<typeof import('./useSearchDomain.js').default>['searchContextValue'],
 *     exploreContextValue: ReturnType<typeof import('./useDiscoverDomain.js').default>['exploreContextValue'],
 *   },
 * }} args
 */
export default function useAppContextValues({
  refs,
  snap,
  ui,
  player,
  menu,
  lyrics,
  prefs,
  nav,
  library,
  localActions,
  detail,
  settings,
  appearance,
  account,
  extras,
}) {
  const { audioRef, contextListsRef, dragIndexRef, dragListIdRef, dragTrackRef, lyricRef } = refs
  const { playlist } = snap
  const { isPlaying, queueSelected, queueSelectMode, setQueueSelected, setQueueSelectMode } = ui
  const { current, meta } = player
  const {
    lyricOverride,
    lyrics: lyricLines,
    currentLyricIndex,
    setLyricMsg,
    setLyricSearchKw,
    setLyricCandidates,
  } = lyrics
  const { lyricOffset } = prefs
  const {
    playAll,
    shuffleAll,
    playFromList,
    nextTrack,
    prevTrack,
    togglePlay,
    clearQueue,
    confirmRemoveFromQueue,
    removeSelectedFromQueue,
    moveTracksToSlot,
    toggleQueueSelect,
    onDragStartStable,
    onDragEndStable,
    onDropQueue,
    onDropPlaylist,
  } = player
  const { onTrackPlay, onTrackDouble, onTrackContext } = menu
  const { nav: activeNav, setView, selectNav, focusSearch, closeStage } = nav

  const playerStateContextValue = usePlayerStateContextValue({
    audioRef,
    current,
    isPlaying,
    meta,
  })

  // 队列与批量选择各自成层：勾选队列不再让歌词/资料库消费者跟着重渲染。
  const queueContextValue = useQueueContextValue({ playlist })
  const queueSelectionContextValue = useQueueSelectionContextValue({
    queueSelected,
    queueSelectMode,
    toggleQueueSelect,
    setQueueSelected,
    setQueueSelectMode,
  })

  const playerActionsContextValue = usePlayerActionsContextValue({
    onTrackPlay,
    onTrackDouble,
    onTrackContext,
    onDragStartStable,
    onDragEndStable,
    onDropQueue,
    onDropPlaylist,
    contextListsRef,
    dragIndexRef,
    dragListIdRef,
    dragTrackRef,
    playAll,
    shuffleAll,
    playFromList,
    nextTrack,
    prevTrack,
    togglePlay,
    clearQueue,
    confirmRemoveFromQueue,
    removeSelectedFromQueue,
    moveTracksToSlot,
    toggleQueueSelect,
    setQueueSelected,
    setQueueSelectMode,
    closeStage,
    setCurrentTime: extras.publishTime,
    setLyricCandidates,
    setLyricMsg,
    setLyricSearchKw,
    setShowLyricDialog: extras.setShowLyricDialog,
  })

  // 歌词行号每秒变化，连同歌词正文/偏移/覆盖/容器 ref 一起单独成层：
  // 只有 StagePage 等真正读歌词的组件重渲染，不再带着 PlayerStateContext 的消费者更新。
  const lyricsContextValue = useMemo(
    () => ({ lyrics: lyricLines, lyricOffset, lyricOverride, lyricRef, currentLyricIndex }),
    [lyricLines, lyricOffset, lyricOverride, lyricRef, currentLyricIndex],
  )

  const {
    localLibrary,
    localLibraryRef,
    myPlaylists,
    addTracksToPlaylist,
    deletePlaylist,
    removeTrackFromPlaylist,
    removeTracksFromPlaylist,
    setPlaylistCover,
    importPlaylist,
  } = library
  const { importTracks, removeFromLibrary, removeLocalTracksByKeys, dedupeLibrary } = localActions

  const libraryContextValue = useLibraryContextValue({
    localLibrary,
    localLibraryRef,
    importTracks,
    removeFromLibrary,
    removeLocalTracksByKeys,
    dedupeLibrary,
    myPlaylists,
    addTracksToPlaylist,
    deletePlaylist,
    removeTrackFromPlaylist,
    removeTracksFromPlaylist,
    setPlaylistCover,
    importPlaylist,
    setPlaylistName: extras.setPlaylistName,
  })

  const navigationContextValue = useNavigationContextValue({
    nav: activeNav,
    selectNav,
    focusSearch,
    setView,
    detailList: detail.detailList,
    setDetailList: detail.setDetailList,
  })

  const {
    audioQuality,
    changeDownloadPrefs,
    changeLibraryWatch,
    changeMediaKeys,
    changePlaybackPrefs,
    changeShortcuts,
    changeSourcePrefs,
    changeSystemPrefs,
    downloadPrefs,
    libraryWatch,
    mediaKeys,
    playbackPrefs,
    shortcutsPrefs,
    sourcePrefs,
    systemPrefs,
  } = settings
  const { desktopLyrics, lyricsPrefs, changeLyricsPrefs, toggleDesktopLyrics, setLyricOffset } = prefs

  const settingsContextValue = useSettingsContextValue({
    audioQuality,
    changeAudioQualityNow: extras.changeAudioQualityNow,
    changeDownloadPrefs,
    changeLibraryWatch,
    changeLyricsPrefs,
    changeMediaKeys,
    changePlaybackPrefs,
    changeShortcuts,
    changeSourcePrefs,
    changeSystemPrefs,
    desktopLyrics,
    downloadPrefs,
    libraryWatch,
    lyricOffset,
    lyricsPrefs,
    mediaKeys,
    playbackPrefs,
    shortcutsPrefs,
    sourcePrefs,
    systemPrefs,
    setLyricOffset,
    toggleDesktopLyrics,
  })

  const appActionsContextValue = useAppActionsValue({
    setToast: extras.setToast,
    setPlaylistDialog: library.setPlaylistDialog,
    setAddToPlaylistFor: library.setAddToPlaylistFor,
    setShowShortcuts: extras.setShowShortcuts,
  })

  const { wall, wallInputRef, pickWall, resetWall, chooseWallPreset, openLiveWall, changeWallVeil } =
    appearance
  const {
    changeCloseAction,
    changeFontScale,
    changeLiquidGlass,
    changeReduceMotion,
    changeTheme,
    closeAction,
    fontScale,
    liquidGlass,
    reduceMotion,
    theme,
    themeMode,
  } = settings

  const appearanceContextValue = useAppearanceContextValue({
    changeCloseAction,
    changeFontScale,
    changeLiquidGlass,
    changeReduceMotion,
    changeTheme,
    changeWallVeil,
    chooseWallPreset,
    closeAction,
    fontScale,
    liquidGlass,
    openLiveWall,
    pickWall,
    resetWall,
    theme,
    themeMode,
    wall,
    wallInputRef,
    reduceMotion,
  })

  const accountContextValue = useAccountContextValue({
    statuses: account.statuses,
    startLogin: account.startLogin,
    doLogout: account.doLogout,
  })

  return {
    playerState: playerStateContextValue,
    playerActions: playerActionsContextValue,
    queue: queueContextValue,
    queueSelection: queueSelectionContextValue,
    lyrics: lyricsContextValue,
    library: libraryContextValue,
    navigation: navigationContextValue,
    settings: settingsContextValue,
    appActions: appActionsContextValue,
    appearance: appearanceContextValue,
    account: accountContextValue,
    download: extras.downloadContextValue,
    history: extras.historyContextValue,
    search: extras.searchContextValue,
    explore: extras.exploreContextValue,
  }
}
