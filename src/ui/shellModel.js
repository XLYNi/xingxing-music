/*
 * 外壳 props 组装层：App 只负责提供领域对象与回调，这里只负责按 AppShell 的分组口径装箱。
 *
 * 三组返回值都直接声明为目标组件的 props 类型，任何一侧改字段都会在类型门报错，
 * 因此这里只是「形状适配」，不承载业务判断。
 */

/** @typedef {import('react').ComponentProps<typeof import('./AppShell.jsx').default>} AppShellProps */
/** @typedef {AppShellProps['playback']} PlaybackGroup */
/** @typedef {AppShellProps['sidebar']} SidebarGroup */
/** @typedef {Omit<import('react').ComponentProps<typeof import('./AppOverlays.jsx').default>, 'audio'>} OverlayGroup */

// PlaybackArea 的子分组是可选字段，取索引类型前先剥掉 undefined。
/** @typedef {NonNullable<PlaybackGroup['playerBar']['track']>} TrackGroup */
/** @typedef {NonNullable<PlaybackGroup['playerBar']['transport']>} TransportGroup */
/** @typedef {NonNullable<PlaybackGroup['playerBar']['playbackMode']>} ModeGroup */
/** @typedef {NonNullable<PlaybackGroup['playerBar']['lyrics']>} LyricsGroup */
/** @typedef {NonNullable<PlaybackGroup['settings']>} PlayerSettingsGroup */

/** @typedef {ReturnType<typeof import('../hooks/useStageMorph.js').default>} StageMorph */
/** @typedef {ReturnType<typeof import('../hooks/usePlaybackUiState.js').default>} PlaybackUi */
/** @typedef {ReturnType<typeof import('../hooks/usePlayerSettingsMorph.js').default>} PlayerSettingsMorph */
/** @typedef {ReturnType<typeof import('../hooks/useLoginSession.js').default>} LoginSession */
/** @typedef {ReturnType<typeof import('../hooks/useWallpaper.js').default>} Wallpaper */

/**
 * 播放区：舞台形变、播放条五段、登录层与播放器设置层。
 *
 * @param {Object} args
 * @param {string} args.view
 * @param {StageMorph} args.stageMorph
 * @param {PlaybackUi} args.playbackUi
 * @param {PlayerSettingsMorph} args.playerSettingsMorph
 * @param {LoginSession} args.loginSession
 * @param {TrackGroup['current']} args.current
 * @param {TrackGroup['nextUp']} args.nextUp
 * @param {TrackGroup['meta']} args.meta
 * @param {boolean} args.currentLiked
 * @param {() => void} args.toggleCurrentLike
 * @param {() => void} args.prevTrack
 * @param {() => void} args.togglePlay
 * @param {() => void} args.nextTrack
 * @param {ModeGroup['onChangeQuality']} args.changeAudioQualityNow
 * @param {TransportGroup['seek']} args.seek
 * @param {TransportGroup['seekingRef']} args.seekingRef
 * @param {ModeGroup['audioQuality']} args.audioQuality
 * @param {LyricsGroup['lyricOffset']} args.lyricOffset
 * @param {LyricsGroup['setLyricOffset']} args.setLyricOffset
 * @param {LyricsGroup['desktopLyrics']} args.desktopLyrics
 * @param {LyricsGroup['setDesktopLyrics']} args.setDesktopLyrics
 * @param {PlayerSettingsGroup['toggleEq']} args.toggleEq
 * @param {PlayerSettingsGroup['setEqGain']} args.setEqGain
 * @returns {PlaybackGroup}
 */
export function buildPlaybackProps({
  view,
  stageMorph,
  playbackUi,
  playerSettingsMorph,
  loginSession,
  current,
  nextUp,
  meta,
  currentLiked,
  toggleCurrentLike,
  prevTrack,
  togglePlay,
  nextTrack,
  changeAudioQualityNow,
  seek,
  seekingRef,
  audioQuality,
  lyricOffset,
  setLyricOffset,
  desktopLyrics,
  setDesktopLyrics,
  toggleEq,
  setEqGain,
}) {
  return {
    stage: {
      open: view === 'stage',
      stageOriginStyle: stageMorph.stageOriginStyle,
      shSheetRef: stageMorph.shSheetRef,
      blobWrapRef: stageMorph.blobWrapRef,
      blobRef: stageMorph.blobRef,
      rimRef: stageMorph.rimRef,
      archRimRef: stageMorph.archRimRef,
      sRimRef: stageMorph.sRimRef,
      stageClosing: stageMorph.stageClosing,
      sheetRef: stageMorph.sheetRef,
      onStageWheel: stageMorph.onStageWheel,
      onStageTouchStart: stageMorph.onStageTouchStart,
      onStageTouchEnd: stageMorph.onStageTouchEnd,
    },
    playerBar: {
      track: {
        current,
        nextUp,
        meta,
        isBuffering: playbackUi.isBuffering,
        liked: currentLiked,
        onToggleLike: toggleCurrentLike,
      },
      transport: {
        view,
        toggleStage: stageMorph.toggleStage,
        prevTrack,
        togglePlay,
        isPlaying: playbackUi.isPlaying,
        nextTrack,
        duration: playbackUi.duration,
        seekingRef,
        seek,
      },
      playbackMode: {
        playMode: playbackUi.playMode,
        setPlayMode: playbackUi.setPlayMode,
        audioQuality,
        onChangeQuality: changeAudioQualityNow,
      },
      volumeControl: {
        muted: playbackUi.muted,
        setMuted: playbackUi.setMuted,
        volume: playbackUi.volume,
        setVolume: playbackUi.changeVolume,
        onVolumePreview: playbackUi.previewVolume,
        volHint: playbackUi.volHint,
      },
      lyrics: {
        lyricOffset,
        setLyricOffset,
        desktopLyrics,
        setDesktopLyrics,
      },
      settings: {
        showPlayerSettings: playerSettingsMorph.showPlayerSettings,
        openPlayerSettings: playerSettingsMorph.openPlayerSettings,
        closePlayerSettings: playerSettingsMorph.closePlayerSettings,
        psBtnRef: playerSettingsMorph.psBtnRef,
      },
      barRef: stageMorph.playerBarRef,
    },
    login: {
      show: loginSession.showLogin,
      loginRef: loginSession.loginRef,
      closeLogin: loginSession.closeLogin,
      loginPlatform: loginSession.loginPlatform,
      qrimg: loginSession.qrimg,
      qrStatus: loginSession.qrStatus,
      qrMsg: loginSession.qrMsg,
      startLogin: loginSession.startLogin,
    },
    settings: {
      open: playerSettingsMorph.showPlayerSettings,
      close: playerSettingsMorph.closePlayerSettings,
      playbackRate: playbackUi.playbackRate,
      changePlaybackRate: playbackUi.changePlaybackRate,
      sleepMinutes: playbackUi.sleepMinutes,
      setSleepMinutes: playbackUi.setSleepMinutes,
      sleepEndRef: playbackUi.sleepEndRef,
      eqOn: playbackUi.eqOn,
      toggleEq,
      eqBands: playbackUi.eqBands,
      setEqGain,
      psBlobRef: playerSettingsMorph.psBlobRef,
      psBlobBodyRef: playerSettingsMorph.psBlobBodyRef,
      psRimBaseRef: playerSettingsMorph.psRimBaseRef,
      psRimRef: playerSettingsMorph.psRimRef,
      psDropRef: playerSettingsMorph.psDropRef,
      psPopRef: playerSettingsMorph.psPopRef,
    },
  }
}

/**
 * 侧栏：导航、搜索、拖拽投放、歌单入口与底部状态条。
 *
 * @param {Object} args
 * @param {SidebarGroup['chrome']['navLift']} args.navLift
 * @param {SidebarGroup['chrome']['onToast']} args.onToast
 * @param {SidebarGroup['search']['keyword']} args.keyword
 * @param {SidebarGroup['search']['setKeyword']} args.setKeyword
 * @param {SidebarGroup['search']['onSearch']} args.onSearch
 * @param {SidebarGroup['search']['onClear']} args.onClear
 * @param {SidebarGroup['search']['searching']} args.searching
 * @param {SidebarGroup['search']['inputRef']} args.inputRef
 * @param {SidebarGroup['navigation']['nav']} args.nav
 * @param {SidebarGroup['navigation']['view']} args.view
 * @param {SidebarGroup['navigation']['selectNav']} args.selectNav
 * @param {SidebarGroup['drag']['trackRef']} args.dragTrackRef
 * @param {SidebarGroup['drag']['indexRef']} args.dragIndexRef
 * @param {SidebarGroup['drag']['onDrop']} args.onDrop
 * @param {SidebarGroup['playlists']['items']} args.playlists
 * @param {SidebarGroup['playlists']['onAddToPlaylist']} args.onAddToPlaylist
 * @param {SidebarGroup['status']['statuses']} args.statuses
 * @param {SidebarGroup['status']['toast']} args.toast
 * @param {SidebarGroup['status']['playErr']} args.playErr
 * @param {SidebarGroup['status']['onRetryPlay']} args.onRetryPlay
 * @param {SidebarGroup['status']['downloadErr']} args.downloadErr
 * @param {SidebarGroup['status']['onRetryDownload']} args.onRetryDownload
 * @returns {SidebarGroup}
 */
export function buildSidebarProps({
  navLift,
  onToast,
  keyword,
  setKeyword,
  onSearch,
  onClear,
  searching,
  inputRef,
  nav,
  view,
  selectNav,
  dragTrackRef,
  dragIndexRef,
  onDrop,
  playlists,
  onAddToPlaylist,
  statuses,
  toast,
  playErr,
  onRetryPlay,
  downloadErr,
  onRetryDownload,
}) {
  return {
    chrome: { navLift, onToast },
    search: { keyword, setKeyword, onSearch, onClear, searching, inputRef },
    navigation: { nav, view, selectNav },
    drag: { trackRef: dragTrackRef, onDrop, indexRef: dragIndexRef },
    playlists: { items: playlists, onAddToPlaylist },
    status: { statuses, toast, playErr, onRetryPlay, downloadErr, onRetryDownload },
  }
}

/**
 * 浮层：动态壁纸、快捷键、歌词匹配、歌单弹层与右键菜单。
 *
 * @param {Object} args
 * @param {Wallpaper} args.wallpaper
 * @param {OverlayGroup['liveWall']['dialogRef']} args.liveWallDialogRef
 * @param {OverlayGroup['shortcuts']['open']} args.showShortcuts
 * @param {OverlayGroup['shortcuts']['dialogRef']} args.shortcutsRef
 * @param {OverlayGroup['shortcuts']['prefs']} args.shortcutsPrefs
 * @param {() => void} args.closeShortcuts
 * @param {OverlayGroup['lyricDialog']['open']} args.showLyricDialog
 * @param {OverlayGroup['lyricDialog']['dialogRef']} args.lyricDialogRef
 * @param {() => void} args.closeLyricDialog
 * @param {OverlayGroup['lyricDialog']['keyword']} args.lyricSearchKw
 * @param {OverlayGroup['lyricDialog']['setKeyword']} args.setLyricSearchKw
 * @param {OverlayGroup['lyricDialog']['onSearch']} args.searchLyricCandidates
 * @param {OverlayGroup['lyricDialog']['searching']} args.lyricSearching
 * @param {OverlayGroup['lyricDialog']['onLoadLocal']} args.loadLocalLyric
 * @param {OverlayGroup['lyricDialog']['message']} args.lyricMsg
 * @param {OverlayGroup['lyricDialog']['candidates']} args.lyricCandidates
 * @param {OverlayGroup['lyricDialog']['onApply']} args.applyLyricCandidate
 * @param {OverlayGroup['lyricDialog']['override']} args.lyricOverride
 * @param {OverlayGroup['lyricDialog']['onResetOverride']} args.resetLyricOverride
 * @param {OverlayGroup['playlistDialogs']['dialog']} args.playlistDialog
 * @param {OverlayGroup['playlistDialogs']['dialogRef']} args.playlistDialogRef
 * @param {() => void} args.closePlaylistDialog
 * @param {OverlayGroup['playlistDialogs']['name']} args.playlistName
 * @param {OverlayGroup['playlistDialogs']['setName']} args.setPlaylistName
 * @param {OverlayGroup['playlistDialogs']['onSubmit']} args.submitPlaylistDialog
 * @param {OverlayGroup['playlistDialogs']['addTarget']} args.addToPlaylistFor
 * @param {OverlayGroup['playlistDialogs']['addRef']} args.addPlaylistRef
 * @param {() => void} args.closeAddToPlaylist
 * @param {OverlayGroup['playlistDialogs']['myPlaylists']} args.myPlaylists
 * @param {OverlayGroup['playlistDialogs']['onAddTracks']} args.addTracksToPlaylist
 * @param {OverlayGroup['playlistDialogs']['onCreate']} args.openCreatePlaylist
 * @param {OverlayGroup['contextMenu']} args.contextMenu
 * @returns {OverlayGroup}
 */
export function buildOverlayProps({
  wallpaper,
  liveWallDialogRef,
  showShortcuts,
  shortcutsRef,
  shortcutsPrefs,
  closeShortcuts,
  showLyricDialog,
  lyricDialogRef,
  closeLyricDialog,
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
  closePlaylistDialog,
  playlistName,
  setPlaylistName,
  submitPlaylistDialog,
  addToPlaylistFor,
  addPlaylistRef,
  closeAddToPlaylist,
  myPlaylists,
  addTracksToPlaylist,
  openCreatePlaylist,
  contextMenu,
}) {
  return {
    liveWall: {
      dialog: wallpaper.liveDialog,
      dialogRef: liveWallDialogRef,
      busy: wallpaper.liveBusy,
      onClose: () => wallpaper.setLiveDialog(null),
      onPickLocal: wallpaper.chooseLocalLive,
      onScanWe: wallpaper.loadWeProjects,
      onPickFolder: wallpaper.chooseWeFolder,
      onApply: wallpaper.applyWeProject,
      current: wallpaper.wall.live,
    },
    shortcuts: {
      open: showShortcuts,
      dialogRef: shortcutsRef,
      prefs: shortcutsPrefs,
      onClose: closeShortcuts,
    },
    lyricDialog: {
      open: showLyricDialog,
      dialogRef: lyricDialogRef,
      onClose: closeLyricDialog,
      keyword: lyricSearchKw,
      setKeyword: setLyricSearchKw,
      onSearch: searchLyricCandidates,
      searching: lyricSearching,
      onLoadLocal: loadLocalLyric,
      message: lyricMsg,
      candidates: lyricCandidates,
      onApply: applyLyricCandidate,
      override: lyricOverride,
      onResetOverride: resetLyricOverride,
    },
    playlistDialogs: {
      dialog: playlistDialog,
      dialogRef: playlistDialogRef,
      onCloseDialog: closePlaylistDialog,
      name: playlistName,
      setName: setPlaylistName,
      onSubmit: submitPlaylistDialog,
      addTarget: addToPlaylistFor,
      addRef: addPlaylistRef,
      onCloseAdd: closeAddToPlaylist,
      myPlaylists,
      onAddTracks: addTracksToPlaylist,
      onCreate: openCreatePlaylist,
    },
    contextMenu,
  }
}
