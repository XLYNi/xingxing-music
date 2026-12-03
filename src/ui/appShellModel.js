/**
 * AppShell 的完整 props 装配
 *
 * 根组件只把领域对象交进来，这里按外壳的四块（侧栏 / 播放区 / 浮层 / 音频）
 * 组装 props，根组件里不再堆三段对象字面量。
 */
import { buildPlaybackProps, buildSidebarProps, buildOverlayProps } from './shellModel.js'

const SOURCE_NAVS = ['qq', 'lx', 'netease', 'qishui']

/** @typedef {import('react').Dispatch<import('react').SetStateAction<boolean>>} BoolSetter */
/** @typedef {import('react').RefObject<HTMLDivElement | null>} DivRef */

/**
 * @param {{
 *   contexts: {
 *     appActions: import('../types/contexts').AppActionsValue,
 *     playerState: import('../types/contexts').PlayerStateValue,
 *     playerActions: import('../types/contexts').PlayerActionsValue,
 *     lyrics: import('../types/contexts').LyricsValue,
 *     library: import('../types/contexts').LibraryValue,
 *     download: import('../types/contexts').DownloadValue,
 *     history: import('../types/contexts').HistoryValue,
 *     search: import('../types/contexts').SearchValue,
 *     explore: import('../types/contexts').ExploreValue,
 *     navigation: import('../types/contexts').NavigationValue,
 *     settings: import('../types/contexts').SettingsValue,
 *     appearance: import('../types/contexts').AppearanceValue,
 *     account: import('../types/contexts').AccountValue,
 *   },
 *   liked: import('../types/contexts').LikedValue,
 *   refs: ReturnType<typeof import('../hooks/useAppRefs.js').default>,
 *   chrome: {
 *     nav: string,
 *     view: string,
 *     navLift: boolean,
 *     pageContentRef: DivRef,
 *     isMaximized: boolean,
 *     theme: string,
 *     selectNav: (key: string) => void,
 *   },
 *   player: ReturnType<typeof import('../hooks/usePlayerDomain.js').default>,
 *   ui: ReturnType<typeof import('../hooks/usePlaybackUiState.js').default>,
 *   settings: ReturnType<typeof import('../hooks/useAppSettings.js').default>,
 *   quality: ReturnType<typeof import('../hooks/useAudioQualitySwitch.js').default>,
 *   prefs: ReturnType<typeof import('../hooks/useLyricsPreferences.js').default>,
 *   lyrics: ReturnType<typeof import('../hooks/useLyrics.js').default>,
 *   library: ReturnType<typeof import('../hooks/useLibraryDomain.js').default>,
 *   search: ReturnType<typeof import('../hooks/useSearchDomain.js').default>,
 *   menu: ReturnType<typeof import('../hooks/useTrackContextMenu.js').default>,
 *   wallpaper: ReturnType<typeof import('../hooks/useWallpaper.js').default>,
 *   stage: ReturnType<typeof import('../hooks/useStageMorph.js').default>,
 *   playerSettings: ReturnType<typeof import('../hooks/usePlayerSettingsMorph.js').default>,
 *   login: ReturnType<typeof import('../hooks/useLoginSession.js').default>,
 *   notices: {
 *     toast: import('../types/settings').ToastMessage | null,
 *     playErr: string | null,
 *     downloadErr: string | null,
 *     retryPlay: () => void,
 *     retryDownload: () => void,
 *     setToast: import('react').Dispatch<
 *       import('react').SetStateAction<import('../types/settings').ToastMessage | null>
 *     >,
 *     setShowShortcuts: BoolSetter,
 *     setShowLyricDialog: BoolSetter,
 *     setPlaylistDialog: ReturnType<
 *       typeof import('../hooks/useLibraryDomain.js').default
 *     >['setPlaylistDialog'],
 *     setAddToPlaylistFor: ReturnType<
 *       typeof import('../hooks/useLibraryDomain.js').default
 *     >['setAddToPlaylistFor'],
 *     showShortcuts: boolean,
 *     shortcutsRef: DivRef,
 *     showLyricDialog: boolean,
 *     lyricDialogRef: DivRef,
 *     liveWallDialogRef: DivRef,
 *   },
 *   audio: { epoch: number, audioRef: import('react').RefObject<HTMLAudioElement | null> },
 * }} parts
 */
export default function buildAppShellProps({
  contexts,
  liked,
  refs,
  chrome,
  player,
  ui,
  settings,
  quality,
  prefs,
  lyrics,
  library,
  search,
  menu,
  wallpaper,
  stage,
  playerSettings,
  login,
  notices,
  audio,
}) {
  const { nav, view, navLift, pageContentRef, isMaximized, theme, selectNav } = chrome
  const { searchInputRef, dragTrackRef, dragIndexRef, seekingRef } = refs
  const {
    current,
    nextUp,
    meta,
    currentLiked,
    toggleCurrentLike,
    prevTrack,
    togglePlay,
    nextTrack,
    seek,
    toggleEq,
    setEqGain,
    dropOnQueue,
  } = player
  const { audioQuality, shortcutsPrefs } = settings
  const { lyricOffset, setLyricOffset, desktopLyrics, setDesktopLyrics } = prefs
  const {
    lyricMsg,
    lyricSearching,
    lyricCandidates,
    lyricSearchKw,
    setLyricSearchKw,
    loadLocalLyric,
    searchLyricCandidates,
    applyLyricCandidate,
    lyricOverride,
    resetLyricOverride,
  } = lyrics
  const {
    myPlaylists,
    addTracksToPlaylist,
    setPlaylistDialog,
    setAddToPlaylistFor,
    playlistDialog,
    playlistDialogRef,
    playlistName,
    setPlaylistName,
    submitPlaylistDialog,
    addToPlaylistFor,
    addPlaylistRef,
    openCreatePlaylist,
  } = library
  const { keyword, setKeyword, handleGlobalSearch, clearGlobalSearch, searching } = search
  const { statuses } = login

  const contentClassName = 'content' + (SOURCE_NAVS.includes(nav) ? ' source-transition-host' : '')

  return {
    ...contexts,
    liked,
    frame: { isMaximized, theme, contentClassName, contentRef: pageContentRef },
    sidebar: buildSidebarProps({
      navLift,
      onToast: notices.setToast,
      keyword,
      setKeyword,
      onSearch: handleGlobalSearch,
      onClear: clearGlobalSearch,
      searching,
      inputRef: searchInputRef,
      nav,
      view,
      selectNav,
      dragTrackRef,
      dragIndexRef,
      onDrop: dropOnQueue,
      playlists: myPlaylists,
      onAddToPlaylist: setAddToPlaylistFor,
      statuses,
      toast: notices.toast,
      playErr: notices.playErr ?? undefined,
      onRetryPlay: notices.retryPlay,
      downloadErr: notices.downloadErr ?? undefined,
      onRetryDownload: notices.retryDownload,
    }),
    playback: buildPlaybackProps({
      view,
      stageMorph: stage,
      playbackUi: ui,
      playerSettingsMorph: playerSettings,
      loginSession: login,
      current,
      nextUp,
      meta,
      currentLiked,
      toggleCurrentLike,
      prevTrack,
      togglePlay,
      nextTrack,
      changeAudioQualityNow: quality,
      seek,
      seekingRef,
      audioQuality,
      lyricOffset,
      setLyricOffset,
      desktopLyrics,
      setDesktopLyrics,
      toggleEq,
      setEqGain,
    }),
    overlays: buildOverlayProps({
      wallpaper,
      liveWallDialogRef: notices.liveWallDialogRef,
      showShortcuts: notices.showShortcuts,
      shortcutsRef: notices.shortcutsRef,
      shortcutsPrefs,
      closeShortcuts: () => notices.setShowShortcuts(false),
      showLyricDialog: notices.showLyricDialog,
      lyricDialogRef: notices.lyricDialogRef,
      closeLyricDialog: () => notices.setShowLyricDialog(false),
      lyricSearchKw,
      setLyricSearchKw,
      searchLyricCandidates,
      lyricSearching,
      loadLocalLyric,
      lyricMsg,
      lyricCandidates,
      applyLyricCandidate,
      lyricOverride,
      resetLyricOverride,
      playlistDialog,
      playlistDialogRef,
      closePlaylistDialog: () => setPlaylistDialog(null),
      playlistName,
      setPlaylistName,
      submitPlaylistDialog,
      addToPlaylistFor,
      addPlaylistRef,
      closeAddToPlaylist: () => setAddToPlaylistFor(null),
      myPlaylists,
      addTracksToPlaylist,
      openCreatePlaylist,
      contextMenu: menu.contextMenu,
    }),
    audio,
  }
}
