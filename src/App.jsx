/**
 * 应用根组件
 *
 * 组装全局状态、播放内核、资料库与界面上下文，由 AppShell 渲染页面外壳。
 * 页面通过按领域拆分的 Context 读取数据；播放、歌词、搜索等重逻辑分别放在 hooks 中。
 */
import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import AppShell from './ui/AppShell.jsx'
import { createShuffleBag, baseKey } from './lib/trackUtils.js'
import { publishTime } from './lib/timeStore.ts'
import {
  usePlaybackSnapshot,
  playlistRef,
  currentIndexRef,
  setPlaybackPlaylist as setPlaylist,
  setPlaybackIndex as setCurrentIndex,
} from './lib/playbackStore.js'
import usePlayerSettingsMorph from './hooks/usePlayerSettingsMorph.js'
import usePlaybackSession from './hooks/usePlaybackSession.js'
import useAudioQualitySwitch from './hooks/useAudioQualitySwitch.js'
import useTrackContextMenu from './hooks/useTrackContextMenu.js'
import useSearchDomain from './hooks/useSearchDomain.js'
import useLyrics from './hooks/useLyrics.js'
import useLyricsPreferences from './hooks/useLyricsPreferences.js'
import useStageMorph from './hooks/useStageMorph.js'
import useWallpaper from './hooks/useWallpaper.js'
import useLoginSession from './hooks/useLoginSession.js'
import useLocalLibraryActions from './hooks/useLocalLibraryActions.js'
import useDiscoverDomain from './hooks/useDiscoverDomain.js'
import useAppChrome from './hooks/useAppChrome.js'
import usePlayerStateContextValue from './hooks/usePlayerStateContextValue.js'
import usePlayerActionsContextValue from './hooks/usePlayerActionsContextValue.js'
import useLibraryContextValue from './hooks/useLibraryContextValue.js'
import useNavigationContextValue from './hooks/useNavigationContextValue.js'
import useSettingsContextValue from './hooks/useSettingsContextValue.js'
import useAppearanceContextValue from './hooks/useAppearanceContextValue.js'
import useAccountContextValue from './hooks/useAccountContextValue.js'
import useAppActionsValue from './hooks/useAppActionsValue.js'
import useEndlessFeed from './hooks/useEndlessFeed.js'
import useAppShortcuts from './hooks/useAppShortcuts.js'
import useAppNotifications from './hooks/useAppNotifications.js'
import useOverlayExclusivity from './hooks/useOverlayExclusivity.js'
import useModalFocus from './hooks/useModalFocus.js'
import useWindowMaximized from './hooks/useWindowMaximized.js'
import useLibraryDomain from './hooks/useLibraryDomain.js'
import useDownloadsDomain from './hooks/useDownloadsDomain.js'
import usePlaybackHistory from './hooks/usePlaybackHistory.js'
import usePlaybackUiState from './hooks/usePlaybackUiState.js'
import useAppSettings from './hooks/useAppSettings.js'

/**
 * 各页面登记的曲目列表：local / queue / history / all / downloads 是已知键，
 * 自定义来源页还可能按动态 id 追加，所以保留索引签名。
 * @typedef {Record<string, import('./types/models').Track[]>} ContextLists
 */

// 播放条采用 CSS 表面 + SVG 位移图实现真实折射，而非 WebGL 自绘玻璃。
export default function App() {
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
  // 队列与当前索引以 lib/playbackStore.js 为唯一来源。
  const { playlist, currentIndex } = usePlaybackSnapshot()
  // 起播缓冲期：让 timeupdate 不把"旧曲目残留进度"写回 UI，避免标题已切、进度乱跳
  const bufferingRef = useRef(false)
  const lyricRef = useRef(null)
  const seekingRef = useRef(false)
  const searchInputRef = useRef(/** @type {HTMLInputElement | null} */ (null))
  const focusSearch = useCallback(() => searchInputRef.current?.focus(), [])
  const importBusyRef = useRef(false) // 导入选择器只允许一个在途，防止连点重复批次
  const teardownEqRef = useRef(null) // 播放会话内 teardownEq 的转发引用，规避 useCallback 依赖 TDZ
  // 当前播放来源列表：从哪个列表点歌，上一首/下一首就在那个列表里切
  const playContextRef = useRef({ list: [], id: '' })
  // 各页面渲染时登记自己的曲目列表，供点击回调按 ctxId 取用
  const contextListsRef = useRef(/** @type {ContextLists} */ ({}))

  // 播放历史（最近 100 首，localStorage 持久化，重启后仍保留）
  const { toast, setToast, playErr, setPlayErr } = useAppNotifications()
  const { history, setHistory, historyContextValue } = usePlaybackHistory({ setToast })
  /*
   * currentTime 由 lib/timeStore.js 的模块级值承载，避免 App 以 4 Hz 频率重渲染。
   * 写入入口是 publishTime；读取方是进度条（ProgressBar，useSyncExternalStore）
   * 和歌词（useLyrics 内部订阅）。
   */
  const {
    isPlaying,
    setIsPlaying,
    isBuffering,
    setIsBuffering,
    duration,
    setDuration,
    volume,
    volumeRef,
    changeVolume,
    previewVolume,
    muted,
    setMuted,
    volHint,
    setVolHint,
    playMode,
    setPlayMode,
    playbackRate,
    setPlaybackRate,
    changePlaybackRate,
    sleepMinutes,
    setSleepMinutes,
    sleepEndRef,
    eqOn,
    setEqOn,
    eqBands,
    setEqBands,
    audioGraphRef,
    audioEpoch,
    setAudioEpoch,
    queueSelectMode,
    setQueueSelectMode,
    queueSelected,
    setQueueSelected,
  } = usePlaybackUiState({ audioRef, playlist })
  /* 快捷键 / 换歌词条件渲染弹层的焦点容器（见 hooks/useModalFocus.js）；登录层的焦点在 useLoginSession 内。 */
  const shortcutsRef = useRef(null)
  const lyricDialogRef = useRef(null)
  // 洗牌袋按 App 实例创建，不共享模块级单例。
  const shuffleBagRef = useRef(createShuffleBag())
  const liveWallDialogRef = useRef(null)
  /* 焦点 hook 的调用要在相关 state / ref 都声明之后，统一放在 App 后半段（见 showLyricDialog 之后） */
  const [showShortcuts, setShowShortcuts] = useState(false) // 快捷键说明弹层
  const isMaximized = useWindowMaximized()

  // 主题、音质、播放/下载/系统/音源偏好与关窗行为统一由设置 hook 持有。
  const {
    audioQuality,
    audioQualityRef,
    changeAudioQuality,
    changeCloseAction,
    changeDownloadPrefs,
    changeFontScale,
    changeLibraryWatch,
    changeLiquidGlass,
    changeMediaKeys,
    changePlaybackPrefs,
    changeReduceMotion,
    changeShortcuts,
    changeSourcePrefs,
    changeSystemPrefs,
    changeTheme,
    closeAction,
    downloadPrefs,
    fontScale,
    libraryWatch,
    liquidGlass,
    mediaKeys,
    playbackPrefs,
    reduceMotion,
    settingsReady,
    shortcutsPrefs,
    sourcePrefs,
    systemPrefs,
    theme,
  } = useAppSettings({
    autoSkipFailedRef,
    fadeInMsRef,
    crossfadeMsRef,
    restoredRef,
    applyDefaultPlayMode: setPlayMode,
    setToast,
  })

  // 输出设备：Chromium 的 setSinkId 在切换音频元素（EQ 重建）后要重新应用。
  // 整窗壁纸与动态壁纸弹层已拆到 useWallpaper；这里只消费状态与动作。
  const {
    wall,
    wallInputRef,
    pickWall,
    resetWall,
    chooseWallPreset,
    changeWallVeil,
    liveDialog,
    setLiveDialog,
    liveBusy,
    openLiveWall,
    chooseLocalLive,
    loadWeProjects,
    chooseWeFolder,
    applyWeProject,
  } = useWallpaper({ theme, setToast })

  // 输出设备：Chromium 的 setSinkId 在切换音频元素（EQ 重建）后要重新应用。
  useEffect(() => {
    const audio = audioRef.current
    if (!audio?.setSinkId) return
    const id = playbackPrefs.outputDevice || ''
    try {
      const p = audio.setSinkId(id)
      if (p?.catch) p.catch(() => setToast({ text: '输出设备切换失败，已使用系统默认设备' }))
    } catch (_) {
      setToast({ text: '当前系统不支持切换输出设备' })
    }
  }, [audioEpoch, playbackPrefs.outputDevice, setToast])

  // 本地曲库、自建歌单、歌单弹层与「我的喜欢」派生统一由 useLibraryDomain 持有。
  const {
    localLibrary,
    localLibraryRef,
    localLibraryLoadedRef,
    persistLocalLibrary,
    myPlaylists,
    deletePlaylist,
    addTracksToPlaylist,
    removeTrackFromPlaylist,
    removeTracksFromPlaylist,
    moveTrackInPlaylist,
    setPlaylistCover,
    importPlaylist,
    likedKeys,
    toggleTrackLike,
    likedContextValue,
    playlistDialog,
    setPlaylistDialog,
    playlistName,
    setPlaylistName,
    addToPlaylistFor,
    setAddToPlaylistFor,
    playlistDialogRef,
    addPlaylistRef,
    submitPlaylistDialog,
    openCreatePlaylist,
  } = useLibraryDomain({ setToast })
  // 拖拽索引用 ref 承载，让 TrackRow 的拖拽回调引用稳定（memo 比较器才能生效）
  const dragIndexRef = useRef(null) // 拖拽起点索引
  const dragListIdRef = useRef(null) // 拖拽所属歌单 id（自建歌单拖拽用）
  const dragTrackRef = useRef(null) // 被拖起的曲目本体，供跨列表落点读取

  const [nav, setNav] = useState('library') // library | queue | qq | netease | lx | account
  const [view, setView] = useState('browse') // browse | stage
  // 舞台形变要用到 view/setView，且 closeStageRef 会被下方全局快捷键 effect 读取
  // 必须在这里初始化，不能等到 JSX 前再声明，否则渲染期读 ref 会撞 TDZ。
  const {
    stageClosing,
    closeStage,
    closeStageRef,
    toggleStage,
    stageOriginStyle,
    playerBarRef,
    sheetRef,
    blobWrapRef,
    blobRef,
    rimRef,
    sRimRef,
    archRimRef,
    shSheetRef,
    onStageWheel,
    onStageTouchStart,
    onStageTouchEnd,
  } = useStageMorph({ view, setView })
  // 播放设置弹层需要播放条的 ref 做几何基准，等舞台 hook 建好后再初始化。
  const {
    showPlayerSettings,
    openPlayerSettings,
    closePlayerSettings,
    psBtnRef,
    psPopRef,
    psBlobRef,
    psBlobBodyRef,
    psRimRef,
    psRimBaseRef,
    psDropRef,
  } = usePlayerSettingsMorph(playerBarRef)
  // 搜索状态、请求、分页、派生结果与 SearchContext 值统一由 useSearchDomain 持有。
  // 入口卡片下钻打开的列表：null 或 { kind, title, sub, total }
  const [detailList, setDetailList] = useState(
    /** @type {import('./types/models').DetailList | null} */ (null),
  )

  // 歌词偏移、桌面歌词开关与浮窗偏好统一由 useLyricsPreferences 持有。
  const {
    lyricOffset,
    setLyricOffset,
    desktopLyrics,
    setDesktopLyrics,
    lyricsPrefs,
    changeLyricsPrefs,
    toggleDesktopLyrics,
  } = useLyricsPreferences({ setToast })
  // 手动歌词覆盖（本地 .lrc / 手动换源）。{ key, lines, label }，只对 key 匹配曲目生效。
  const [showLyricDialog, setShowLyricDialog] = useState(false)

  /* 四个弹层的焦点：打开送进面板、Tab 在面板内循环、关闭还焦到打开它的按钮。必须放在四个 state 之后 —— 它们分散在 83 / 330 / 547 / 553 行。 */
  useModalFocus(showPlayerSettings, psPopRef)
  useModalFocus(showShortcuts, shortcutsRef)
  // 登录会话（状态、扫码轮询、退出）整体拆到 hook；内部自带登录弹层焦点。
  const {
    loginRef,
    statuses,
    loginPlatform,
    showLogin,
    qrimg,
    qrStatus,
    qrMsg,
    startLogin,
    closeLogin,
    doLogout,
  } = useLoginSession()
  useModalFocus(showLyricDialog, lyricDialogRef)
  useModalFocus(!!liveDialog, liveWallDialogRef)
  useModalFocus(!!playlistDialog, playlistDialogRef)
  /*
   * 新建歌单是「加入歌单」的下级弹层：同时只允许一个焦点陷阱。新建层打开时先停掉加入层的 trap，取消后再恢复，避免两个 hook 同时
   * 改背景 inert / 抢焦点。载荷 addToPlaylistFor 仍保留。
   */
  useModalFocus(!!addToPlaylistFor && !playlistDialog, addPlaylistRef)

  const current = currentIndex >= 0 ? playlist[currentIndex] : null
  const currentLiked = useMemo(
    () => !!(current?.key && likedKeys.has(baseKey(current.key))),
    [current, likedKeys],
  )
  const toggleCurrentLike = useCallback(() => {
    if (!current?.key) return
    toggleTrackLike(current)
  }, [current, toggleTrackLike])
  // 下一首预告（纯派生，不切歌）。单曲循环显示本曲、随机显示提示、顺序播完即停显示结束。
  const nextUp = (() => {
    if (!current || playlist.length < 1) return null
    if (playMode === 'single') return { track: current, label: '单曲循环' }
    if (playMode === 'shuffle') return { track: null, label: '随机播放' }
    if (playMode === 'order' && currentIndex === playlist.length - 1)
      return { track: null, label: '播完即停' }
    const t = playlist[(currentIndex + 1) % playlist.length]
    return t && t !== current ? { track: t, label: '下一首' } : null
  })()

  // ---------- 播放会话：续播、内核、音频事件、EQ、系统媒体 ----------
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
    toggleEq,
    setEqGain,
    seek,
  } = usePlaybackSession({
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
  })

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
  const { importTracks, removeFromLibrary, removeLocalTracksByKeys, dedupeLibrary } = useLocalLibraryActions({
    localLibrary,
    localLibraryRef,
    localLibraryLoadedRef,
    persistLocalLibrary,
    importBusyRef,
    setToast,
    addAndPlay,
    contextListsRef,
    playContextRef,
    playlistRef,
    currentIndexRef,
    shuffleBagRef,
    setPlaylist,
    setCurrentIndex,
    resetCurrentAfterRemoval,
  })

  // ---------- 搜索（hooks/useSearchDomain.js） ----------
  const {
    lxPlatform,
    setLxPlatform,
    keyword,
    setKeyword,
    searching,
    searchRows,
    handleGlobalSearch,
    clearGlobalSearch,
    selectSource,
    searchContextValue,
  } = useSearchDomain({ statuses, localLibrary, setNav, setView })
  const selectNav = useCallback(
    (/** @type {string} */ key) => {
      setNav(key)
      setView('browse')
      setDetailList(null)
      // 所有导航项统一清空搜索态/错误态，切到网易云不会残留全源搜索结果挡住卡片。
      if (key === 'qq' || key === 'lx' || key === 'netease' || key === 'qishui') {
        selectSource(key)
      }
      if (key === 'downloads') refreshDownloads()
    },
    [refreshDownloads, selectSource],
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
  const {
    lyrics,
    lyricOverride,
    lyricMsg,
    lyricSearching,
    lyricCandidates,
    lyricSearchKw,
    setLyricMsg,
    setLyricSearchKw,
    setLyricCandidates,
    loadLocalLyric,
    searchLyricCandidates,
    applyLyricCandidate,
    resetLyricOverride,
    currentLyricIndex,
  } = useLyrics({
    current,
    lyricOffset,
    view,
    lyricRef,
    desktopLyrics,
    isPlaying,
    showLyricDialog,
    setShowLyricDialog,
    theme,
  })

  const meta = useMemo(
    () =>
      current
        ? { title: current.title || '未知曲目', artist: current.artist || '未知歌手', image: current.image }
        : { title: '尚未播放', artist: '选择一首音乐开始', image: null },
    [current],
  )

  // 列表播放、右键菜单与菜单动作统一由 useTrackContextMenu 持有。
  const { ctxMenu, setCtxMenu, onTrackPlay, onTrackContext, onTrackDouble, contextMenu } =
    useTrackContextMenu({
      play,
      playFromList,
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
      downloading,
      downloadProgress,
    })

  // 浮层互斥与 Esc 关闭顺序统一在 useOverlayExclusivity。
  const { overlayOpen, closeTopOverlay } = useOverlayExclusivity({
    showLogin,
    closeLogin,
    showPlayerSettings,
    closePlayerSettings,
    showShortcuts,
    setShowShortcuts,
    showLyricDialog,
    setShowLyricDialog,
    liveDialog,
    liveBusy,
    setLiveDialog,
    playlistDialog,
    setPlaylistDialog,
    addToPlaylistFor,
    setAddToPlaylistFor,
    ctxMenu,
    setCtxMenu,
  })

  // ---------- 全局键盘快捷键（hooks/useAppShortcuts.js） ----------
  useAppShortcuts({
    audioRef,
    volumeRef,
    searchInputRef,
    closeStageRef,
    selectNav,
    togglePlay,
    nextTrack,
    prevTrack,
    setVolume: changeVolume,
    setMuted,
    setVolHint,
    view,
    overlayOpen,
    closeTopOverlay,
    showShortcuts,
    setShowShortcuts,
    shortcuts: shortcutsPrefs,
  })

  // 账号卡组件类型固定在模块作用域，状态与动作由 buildPageProps 透传给账号页。

  /*
   * 静态列表源由 App 统一登记到 contextListsRef，避免每个页面各写一份 effect。
   * SourcePage / PlaylistPage 的动态列表（当前音源、当前歌单）仍由页面在数据
   * 变化时登记，因为 App 不持有它们的完整数据。
   */
  useEffect(() => {
    const ref = contextListsRef.current
    ref.local = localLibrary
    ref.queue = playlist
    ref.history = history
    ref.all = searchRows
    ref.downloads = downloadsTracks
  }, [localLibrary, playlist, history, searchRows, downloadsTracks, contextListsRef])

  // ---------- 内容区 ----------
  // 页面 JSX 已拆到 src/pages/*.jsx；这里按职责组装三份上下文值。
  // App 只负责把播放、资料库、界面三条依赖线接到页面树上，
  // 页面通过 usePlayerState / usePlayerActions / useLibrary / useAccount 按需读取。
  const playerStateContextValue = usePlayerStateContextValue({
    audioRef,
    current,
    isPlaying,
    playlist,
    queueSelected,
    queueSelectMode,
    lyricOffset,
    lyricOverride,
    lyricRef,
    lyrics,
    meta,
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
    toggleQueueSelect,
    setQueueSelected,
    setQueueSelectMode,
    closeStage,
    setCurrentTime: publishTime,
    setLyricCandidates,
    setLyricMsg,
    setLyricSearchKw,
    setShowLyricDialog,
  })

  // 歌词行号每秒变化，单独成上下文：只有 StagePage 等真正读歌词的组件重渲染，
  // 不再带着 PlayerStateContext 的全部消费者一起更新。
  const lyricsContextValue = useMemo(() => ({ currentLyricIndex }), [currentLyricIndex])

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
    detailList,
    setDetailList,
    setPlaylistName,
  })

  const navigationContextValue = useNavigationContextValue({
    nav,
    selectNav,
    focusSearch,
    setView,
  })

  const settingsContextValue = useSettingsContextValue({
    audioQuality,
    changeAudioQualityNow,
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
    setToast,
    setPlaylistDialog,
    setAddToPlaylistFor,
    setShowShortcuts,
  })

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
    wall,
    wallInputRef,
    reduceMotion,
  })

  const accountContextValue = useAccountContextValue({
    statuses,
    startLogin,
    doLogout,
  })

  // 页面一律按元素渲染（<X />），不得写成 X：按函数直接调用会让页面的 hook 计入 App 的 hook 链，且是条件调用，一旦某页加了
  // useState/useEffect，切页就会报 "Rendered more hooks than during the previous render"。
  const { navLift, pageContentRef } = useAppChrome(nav)

  const contentClassName =
    'content' +
    (nav === 'qq' || nav === 'lx' || nav === 'netease' || nav === 'qishui' ? ' source-transition-host' : '')
  return (
    <AppShell
      liked={likedContextValue}
      appActions={appActionsContextValue}
      playerState={playerStateContextValue}
      playerActions={playerActionsContextValue}
      lyrics={lyricsContextValue}
      library={libraryContextValue}
      download={downloadContextValue}
      history={historyContextValue}
      search={searchContextValue}
      explore={exploreContextValue}
      navigation={navigationContextValue}
      settings={settingsContextValue}
      appearance={appearanceContextValue}
      account={accountContextValue}
      frame={{ isMaximized, theme, contentClassName, contentRef: pageContentRef }}
      sidebar={{
        chrome: { navLift, onToast: setToast },
        search: {
          keyword,
          setKeyword,
          onSearch: handleGlobalSearch,
          onClear: clearGlobalSearch,
          searching,
          inputRef: searchInputRef,
        },
        navigation: { nav, view, selectNav },
        drag: { trackRef: dragTrackRef, onDrop: dropOnQueue, indexRef: dragIndexRef },
        playlists: { items: myPlaylists, onAddToPlaylist: setAddToPlaylistFor },
        status: {
          statuses,
          toast,
          playErr,
          onRetryPlay: retryPlay,
          downloadErr,
          onRetryDownload: retryDownload,
        },
      }}
      playback={{
        stage: {
          open: view === 'stage',
          stageOriginStyle,
          shSheetRef,
          blobWrapRef,
          blobRef,
          rimRef,
          archRimRef,
          sRimRef,
          stageClosing,
          sheetRef,
          onStageWheel,
          onStageTouchStart,
          onStageTouchEnd,
        },
        playerBar: {
          track: {
            current,
            nextUp,
            meta,
            isBuffering,
            liked: currentLiked,
            onToggleLike: toggleCurrentLike,
          },
          transport: {
            view,
            toggleStage,
            prevTrack,
            togglePlay,
            isPlaying,
            nextTrack,
            duration,
            seekingRef,
            seek,
          },
          playbackMode: {
            playMode,
            setPlayMode,
            audioQuality,
            onChangeQuality: changeAudioQualityNow,
          },
          volumeControl: {
            muted,
            setMuted,
            volume,
            setVolume: changeVolume,
            onVolumePreview: previewVolume,
            volHint,
          },
          lyrics: { lyricOffset, setLyricOffset, desktopLyrics, setDesktopLyrics },
          settings: {
            showPlayerSettings,
            openPlayerSettings,
            closePlayerSettings,
            psBtnRef,
          },
          barRef: playerBarRef,
        },
        login: {
          show: showLogin,
          loginRef,
          closeLogin,
          loginPlatform,
          qrimg,
          qrStatus,
          qrMsg,
          startLogin,
        },
        settings: {
          open: showPlayerSettings,
          close: closePlayerSettings,
          playbackRate,
          changePlaybackRate,
          sleepMinutes,
          setSleepMinutes,
          sleepEndRef,
          eqOn,
          toggleEq,
          eqBands,
          setEqGain,
          psBlobRef,
          psBlobBodyRef,
          psRimBaseRef,
          psRimRef,
          psDropRef,
          psPopRef,
        },
      }}
      overlays={{
        liveWall: {
          dialog: liveDialog,
          dialogRef: liveWallDialogRef,
          busy: liveBusy,
          onClose: () => setLiveDialog(null),
          onPickLocal: chooseLocalLive,
          onScanWe: loadWeProjects,
          onPickFolder: chooseWeFolder,
          onApply: applyWeProject,
          current: wall.live,
        },
        shortcuts: {
          open: showShortcuts,
          dialogRef: shortcutsRef,
          prefs: shortcutsPrefs,
          onClose: () => setShowShortcuts(false),
        },
        lyricDialog: {
          open: showLyricDialog,
          dialogRef: lyricDialogRef,
          onClose: () => setShowLyricDialog(false),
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
          onCloseDialog: () => setPlaylistDialog(null),
          name: playlistName,
          setName: setPlaylistName,
          onSubmit: submitPlaylistDialog,
          addTarget: addToPlaylistFor,
          addRef: addPlaylistRef,
          onCloseAdd: () => setAddToPlaylistFor(null),
          myPlaylists,
          onAddTracks: addTracksToPlaylist,
          onCreate: openCreatePlaylist,
        },
        contextMenu,
      }}
      audio={{ epoch: audioEpoch, audioRef }}
    />
  )
}
