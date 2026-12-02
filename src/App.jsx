/**
 * 应用根组件
 *
 * 组装全局状态、播放内核、资料库与界面上下文，并按导航渲染页面。
 * 页面通过三个 Context 读取数据；播放、歌词、搜索等重逻辑分别放在 hooks 中。
 */
import { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo, memo } from 'react'
import Icon from './ui/Icon.jsx'
import Wall from './ui/Wall.jsx'
import ErrorBoundary from './ui/ErrorBoundary.jsx'
import { LikedContext } from './ui/LikedContext.jsx'
import { PlayerContext, LibraryContext, UIContext } from './ui/AppContexts.jsx'
import {
  ElectronAPI,
  createShuffleBag,
  PLATFORM,
  SOURCE_NAME,
  SOURCE_FILTER_ORDER,
  baseKey,
  onImgError,
} from './lib/trackUtils.js'
import { SHUFFLE_LIST_IDS } from './lib/scenes.js'
import { toOnlineTrack } from './lib/trackParse.js'
import { normalizeAudioQuality } from './lib/audioQuality.ts'
import { publishTime } from './lib/timeStore.ts'
import {
  usePlaybackSnapshot,
  playlistRef,
  currentIndexRef,
  setPlaybackPlaylist as setPlaylist,
  setPlaybackIndex as setCurrentIndex,
} from './lib/playbackStore.js'
import PlayerBar from './components/PlayerBar.jsx'
import AccountCard from './components/AccountCard.jsx'
import WindowControls from './components/WindowControls.jsx'
import StageLayer from './components/StageLayer.jsx'
import PlayerSettingsPopover from './components/PlayerSettingsPopover.jsx'
import TrackContextMenu from './components/TrackContextMenu.jsx'
import { useConfirm } from './ui/ConfirmDialog.jsx'
import {
  LoginDialog,
  ShortcutsDialog,
  LyricDialog,
  PlaylistDialog,
  AddPlaylistDialog,
  LiveWallDialog,
} from './components/Dialogs.jsx'
import usePlayerSettingsMorph from './hooks/usePlayerSettingsMorph.js'
import usePlaybackRestore from './hooks/usePlaybackRestore.js'
import usePlaybackKernel from './hooks/usePlaybackKernel.js'
import useAutoCrossfade from './hooks/useAutoCrossfade.js'
import useEqualizer from './hooks/useEqualizer.js'
import useSearch from './hooks/useSearch.js'
import useAudioEvents from './hooks/useAudioEvents.js'
import useSystemMedia from './hooks/useSystemMedia.js'
import useLyrics from './hooks/useLyrics.js'
import useStageMorph from './hooks/useStageMorph.js'
import useWallpaper from './hooks/useWallpaper.js'
import useLoginSession from './hooks/useLoginSession.js'
import useLocalLibraryActions from './hooks/useLocalLibraryActions.js'
import useDiscoverFeeds from './hooks/useDiscoverFeeds.js'
import { loadDiscoverCache, saveDiscoverCache } from './lib/discoverCache.js'
import useEndlessFeed from './hooks/useEndlessFeed.js'
import useLxExplore from './hooks/useLxExplore.js'
import useAppShortcuts from './hooks/useAppShortcuts.js'
import useOverlayExclusivity from './hooks/useOverlayExclusivity.js'
import useModalFocus from './hooks/useModalFocus.js'
import useLocalLibrary from './hooks/useLocalLibrary.js'
import useDownloads from './hooks/useDownloads.js'
import useLocalStorageList from './hooks/useLocalStorageList.js'
import usePlaylists from './hooks/usePlaylists.js'
import useAppSettings from './hooks/useAppSettings.js'
import PlaylistPage from './pages/PlaylistPage.jsx'
import DownloadsPage from './pages/DownloadsPage.jsx'
import SearchPage from './pages/SearchPage.jsx'
import SettingsPage from './pages/SettingsPage.jsx'
import LibraryPage from './pages/LibraryPage.jsx'
import QueuePage from './pages/QueuePage.jsx'
import HistoryPage from './pages/HistoryPage.jsx'
import SourcePage from './pages/SourcePage.jsx'
import StagePage from './pages/StagePage.jsx'
import AccountPage from './pages/AccountPage.jsx'
import Sidebar from './components/Sidebar.jsx'

// 页面通过三个 Context 读取数据。memo 之后，App 因播放进度等状态重渲染时，
// 未订阅对应 Context 的页面不会跟着重渲染。
const AccountPageMemo = memo(AccountPage)
const LibraryPageMemo = memo(LibraryPage)
const PlaylistPageMemo = memo(PlaylistPage)
const QueuePageMemo = memo(QueuePage)
const HistoryPageMemo = memo(HistoryPage)
const DownloadsPageMemo = memo(DownloadsPage)
const SettingsPageMemo = memo(SettingsPage)
const SearchPageMemo = memo(SearchPage)
const SourcePageMemo = memo(SourcePage)
const StagePageMemo = memo(StagePage)

// 导航到页面组件的映射表，替代 renderContent 的长 else-if 链。
const PAGE_BY_NAV = {
  account: AccountPageMemo,
  library: LibraryPageMemo,
  playlist: PlaylistPageMemo,
  queue: QueuePageMemo,
  history: HistoryPageMemo,
  downloads: DownloadsPageMemo,
  settings: SettingsPageMemo,
  all: SearchPageMemo,
  lx: SourcePageMemo,
  qq: SourcePageMemo,
  netease: SourcePageMemo,
  qishui: SourcePageMemo,
}

// 播放条采用 CSS 表面 + SVG 位移图实现真实折射，而非 WebGL 自绘玻璃。
export default function App() {
  const audioRef = useRef(null)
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
  const searchInputRef = useRef(null)
  const importBusyRef = useRef(false) // 导入选择器只允许一个在途，防止连点重复批次
  const teardownEqRef = useRef(null) // 下方 teardownEq 的转发引用，规避 useCallback 依赖 TDZ
  // 当前播放来源列表：从哪个列表点歌，上一首/下一首就在那个列表里切
  const playContextRef = useRef({ list: [], id: '' })
  // 各页面渲染时登记自己的曲目列表，供点击回调按 ctxId 取用
  const contextListsRef = useRef({})

  // 播放历史（最近 100 首，localStorage 持久化，重启后仍保留）
  const [history, setHistory] = useLocalStorageList('xx-history', { limit: 100 })
  const [isPlaying, setIsPlaying] = useState(false)
  const [isBuffering, setIsBuffering] = useState(false) // 取流/缓冲中提示，避免"点了没反应"
  const [toast, setToast] = useState(null) // { text, action?:{label,onClick} }
  // info/成功提示走 toast，红色 playErr 只留给真错误
  // 提前到下载 hook 之前声明，useDownloads 才能在下载失败时写进来。
  const [playErr, setPlayErr] = useState('')
  /*
   * currentTime 由 lib/timeStore.js 的模块级值承载，避免 App 以 4 Hz 频率重渲染。
   * 写入入口是 publishTime；读取方是进度条（ProgressBar，useSyncExternalStore）
   * 和歌词（useLyrics 内部订阅）。
   */
  const [duration, setDuration] = useState(0)
  const [volume, setVolume] = useState(0.8)
  const volumeRef = useRef(volume)
  // 音量在入口处一次夹紧，避免额外的纠正 effect。
  // 滑杆拖动阶段只写 ref/audio，松手才提交 state。
  const changeVolume = useCallback(
    (value) => {
      const n = Number(value)
      const v = Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0.8
      volumeRef.current = v
      setVolume(v)
      if (audioRef.current) audioRef.current.volume = v
    },
    [audioRef],
  )
  const [muted, setMuted] = useState(false)
  /* 键盘改音量时给读屏播一句"音量 65%"（滑杆本身有 aria-valuetext，但↑↓是全局快捷键，焦点不在滑杆上，读屏拿不到任何反馈） */
  const [volHint, setVolHint] = useState('')
  // 播放模式四态（唯一真相源）：order 顺序播完即停 | loop 列表循环 | single 单曲循环 | shuffle 随机。
  // 旧的 shuffle/repeat 两个布尔同时开时语义含糊，这里统一为单选；下方派生常量保留旧引用兼容。
  const [playMode, setPlayMode] = useState('order')
  const shuffle = playMode === 'shuffle'
  const repeat = playMode === 'single'
  const [playbackRate, setPlaybackRate] = useState(1) // 倍速
  // 倍速在滑杆入口夹到 0.5–2.0；续播值已在 usePlaybackRestore 中夹紧，
  // 两条入口都不产生额外的 setState 提交。
  const changePlaybackRate = useCallback((value) => {
    const v = Number(value)
    setPlaybackRate(Number.isFinite(v) ? Math.min(2, Math.max(0.5, v)) : 1)
  }, [])
  const [sleepMinutes, setSleepMinutes] = useState(0) // 睡眠定时：0=关闭，>0=分钟
  /* 快捷键 / 换歌词条件渲染弹层的焦点容器（见 hooks/useModalFocus.js）；登录层的焦点在 useLoginSession 内。 */
  const shortcutsRef = useRef(null)
  const lyricDialogRef = useRef(null)
  // 洗牌袋按 App 实例创建，不共享模块级单例。
  const shuffleBagRef = useRef(createShuffleBag())
  /* 歌单命名与加入歌单两个条件渲染弹层，各自绑定焦点陷阱 ref。 */
  const playlistDialogRef = useRef(null)
  const addPlaylistRef = useRef(null)
  const liveWallDialogRef = useRef(null)
  /* 焦点 hook 的调用要在相关 state / ref 都声明之后，统一放在 App 后半段（见 showLyricDialog 之后） */
  const [showShortcuts, setShowShortcuts] = useState(false) // 快捷键说明弹层
  const [isMaximized, setIsMaximized] = useState(false)
  useEffect(() => {
    const api = ElectronAPI()
    api
      ?.isMaximized?.()
      .then((v) => setIsMaximized(!!v))
      .catch(() => {})
    return api?.onWindowMaximized?.((v) => setIsMaximized(!!v))
  }, [])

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

  const [ctxMenu, setCtxMenu] = useState(null) // 右键菜单 { x, y, track, index, listId }（上移供键盘 effect 依赖）
  const ctxMenuRef = useRef(null)
  useEffect(() => {
    if (!ctxMenu) return
    const first = ctxMenuRef.current?.querySelector('[role="menuitem"]:not(:disabled)')
    first?.focus?.()
  }, [ctxMenu])
  // 菜单渲染后测量真实宽高并夹回视口，不使用固定尺寸估算。
  useLayoutEffect(() => {
    if (!ctxMenu) return
    const el = ctxMenuRef.current
    if (!el) return
    const w = el.offsetWidth
    const h = el.offsetHeight
    const maxLeft = Math.max(8, window.innerWidth - w - 8)
    const maxTop = Math.max(8, window.innerHeight - h - 8)
    el.style.left = `${Math.max(8, Math.min(ctxMenu.x, maxLeft))}px`
    el.style.top = `${Math.max(8, Math.min(ctxMenu.y, maxTop))}px`
  }, [ctxMenu])
  const [eqOn, setEqOn] = useState(false) // 均衡器开关
  const [eqBands, setEqBands] = useState({ low: 0, mid: 0, high: 0 }) // 均衡器三段增益（dB）
  const sleepEndRef = useRef(0) // 定时结束时间戳
  const audioGraphRef = useRef(null) // 均衡器 Web Audio 图
  const [audioEpoch, setAudioEpoch] = useState(0) // EQ 拆线后重建 audio 元素，解除 Web Audio 永久接管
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
  const searchTokenRef = useRef(0) // 搜索令牌，让过期结果无法覆盖最新结果

  // 本地曲库独立持久化；读盘/迁移/损坏保护统一在 hook 内。
  const { localLibrary, localLibraryRef, localLibraryLoadedRef, persistLocalLibrary } = useLocalLibrary({
    setToast,
  })

  // 自建歌单的读盘/慢 IPC 合并/损坏保护/CRUD 统一在 hook 内，App 只消费状态与动作。
  const {
    myPlaylists,
    createPlaylist,
    renamePlaylist,
    deletePlaylist,
    addTracksToPlaylist,
    removeTrackFromPlaylist,
    removeTracksFromPlaylist,
    moveTrackInPlaylist,
    toggleTrackInPlaylist,
    setPlaylistCover,
    importPlaylist,
  } = usePlaylists({ setToast })
  const [playlistDialog, setPlaylistDialog] = useState(null) // { mode:'create'|'rename', id?, name }
  const [playlistName, setPlaylistName] = useState('')
  const [addToPlaylistFor, setAddToPlaylistFor] = useState(null) // 右键「加入歌单」时存 track(s)
  // 拖拽索引用 ref 承载，让 TrackRow 的拖拽回调引用稳定（memo 比较器才能生效）
  const dragIndexRef = useRef(null) // 拖拽起点索引
  const dragListIdRef = useRef(null) // 拖拽所属歌单 id（自建歌单拖拽用）
  const dragTrackRef = useRef(null) // 被拖起的曲目本体，供跨列表落点读取
  const [queueSelectMode, setQueueSelectMode] = useState(false) // 队列批量管理模式
  const [queueSelected, setQueueSelected] = useState(new Set()) // 选中的队列曲目 key
  // 队列选择已按曲目 key 存储，队列增删/排序时只裁掉已消失的 key，不静默退出批量管理；否则用户刚选好就被一次插入打断。
  useEffect(() => {
    const valid = new Set(playlist.map((t) => t.key).filter(Boolean))
    setQueueSelected((prev) => {
      if (!prev.size) return prev
      const next = new Set([...prev].filter((k) => valid.has(k)))
      return next.size === prev.size ? prev : next
    })
  }, [playlist])
  // 下载领域状态与任务机由 hooks/useDownloads.js 管理。
  const {
    downloads,
    downloadsLoading,
    refreshDownloads,
    downloading,
    downloadProgress,
    downloadTasks,
    downloadTrack,
    downloadTracks,
    cancelDownload,
    downloadsTracks,
  } = useDownloads({
    audioQuality,
    localLibraryRef,
    localLibraryLoadedRef,
    persistLocalLibrary,
    shuffleBagRef,
    setToast,
    setPlayErr,
  })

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
  const [source, setSource] = useState('qq') // 搜索使用的音源：qq | lx
  const [lxPlatform, setLxPlatform] = useState('')
  const [allFilter, setAllFilter] = useState('') // 全源搜索结果的来源筛选
  const [keyword, setKeyword] = useState('')
  const [searchResults, setSearchResults] = useState([])
  const [searching, setSearching] = useState(false)
  const [searchErr, setSearchErr] = useState('')
  const [searchNotice, setSearchNotice] = useState('') // 部分音源无结果时的温和提示（非错误）
  const [searchSort, setSearchSort] = useState('default') // default | durationAsc | durationDesc
  const [searchHistory, setSearchHistory] = useLocalStorageList('xx-search-history')
  // info/成功提示走独立通道，红色 playErr 只留给真错误；下载成功带路径与打开入口。
  // toast 状态已提到顶部（useAudioEvents 等 hook 需要 setToast，不能晚于调用声明）。
  // QQ 音乐发现页：我的收藏 / 猜你想听 / 热歌榜
  const [discover, setDiscover] = useState(() => ({
    favorite: null,
    recommend: null,
    radio: null,
    hot: null,
    neteaseFavorite: null,
    neteaseHeartbeat: null,
    neteaseRoaming: null,
    neteaseRadar: null,
    qishuiLiked: null,
    qishuiRecent: null,
    qishuiFeed: null,
    qishuiScene: null,
    // 首屏先用上次的快照把卡片画出来（只含内容流，不含私人歌单），真实请求回来后由 useDiscoverFeeds 覆盖；没有缓存时保持 null → 骨架。
    ...loadDiscoverCache(),
  }))
  // 入口卡片下钻打开的列表：null 或 { kind, title, sub, total }
  const [detailList, setDetailList] = useState(null)
  // 落雪聚合页：榜单、主题歌单、热度推荐与按需加载（hooks/useLxExplore.js）
  const {
    lxHot,
    lxToplists,
    setLxToplists,
    lxThemes,
    lxHotLoading,
    lxThemesLoading,
    loadLxThemes,
    loadLxHot,
  } = useLxExplore()

  const [lyricOffset, setLyricOffset] = useState(0) // 歌词时间轴偏移（秒），修正 LRC 常见 0.2–1s 偏差
  const [desktopLyrics, setDesktopLyrics] = useState(false) // 桌面歌词浮窗开关
  /*
   * 桌面歌词偏好：浮窗与设置页读写主进程里的同一份，任一侧改动都会广播过来。fontLevel -2..4；scale 0.7–2（整体缩放：字号/行距/留白/控制条等比）；layout
   * double|center|single；palette dusk|sakura|moon；opacity 0.35–1。
   */
  const [lyricsPrefs, setLyricsPrefs] = useState({
    fontLevel: 0,
    scale: 1,
    layout: 'double',
    palette: 'dusk',
    locked: false,
    pin: true,
    opacity: 1,
  })
  const lyricsPrefsRef = useRef(lyricsPrefs)
  useEffect(() => {
    const api = ElectronAPI()
    let alive = true
    api
      ?.desktopLyricsGetSettings?.()
      .then((r) => {
        if (!alive || !r || r.ok === false || !r.lyrics) return
        lyricsPrefsRef.current = { ...lyricsPrefsRef.current, ...r.lyrics }
        setLyricsPrefs(lyricsPrefsRef.current)
      })
      .catch(() => {})
    const off = api?.onDesktopLyricsSettings?.((p) => {
      if (!p || typeof p !== 'object') return
      lyricsPrefsRef.current = { ...lyricsPrefsRef.current, ...p }
      setLyricsPrefs(lyricsPrefsRef.current)
    })
    return () => {
      alive = false
      off?.()
    }
  }, [])
  const changeLyricsPrefs = useCallback(
    (patch) => {
      if (!patch || typeof patch !== 'object') return Promise.resolve({ ok: true })
      const prev = lyricsPrefsRef.current
      const next = { ...prev, ...patch }
      lyricsPrefsRef.current = next
      setLyricsPrefs(next)
      return Promise.resolve(ElectronAPI()?.desktopLyricsSetSettings?.(patch))
        .then((r) => {
          if (r && r.ok === false) {
            lyricsPrefsRef.current = prev
            setLyricsPrefs(prev)
            setToast({ text: r.msg || '桌面歌词设置保存失败' })
            return r
          }
          if (r?.lyrics) {
            lyricsPrefsRef.current = { ...lyricsPrefsRef.current, ...r.lyrics }
            setLyricsPrefs(lyricsPrefsRef.current)
          }
          return r
        })
        .catch(() => {
          lyricsPrefsRef.current = prev
          setLyricsPrefs(prev)
          setToast({ text: '桌面歌词设置保存失败' })
          return { ok: false }
        })
    },
    [setToast],
  )
  // 设置页的「显示桌面歌词」开关：和播放条上的「词」按钮走同一对 IPC，只按主进程回执改状态。
  const toggleDesktopLyrics = useCallback(async (show) => {
    const api = ElectronAPI()
    if (!api?.desktopLyricsOpen || !api?.desktopLyricsClose) return
    try {
      if (show) {
        const ok = await api.desktopLyricsOpen()
        if (ok === true) setDesktopLyrics(true)
      } else {
        const ok = await api.desktopLyricsClose()
        if (ok === true) setDesktopLyrics(false)
      }
    } catch (_) {
      /* 主进程窗口已销毁时保持原状态，由 onHidden 事件兜底 */
    }
  }, [])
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
  // 播放条红心只对固定的「我的喜欢」生效：默认歌单永远存在，但磁盘恢复期间仍以 isDefault 为准。
  const likedPlaylist = useMemo(
    () => myPlaylists.find((p) => p.isDefault) || myPlaylists[0] || null,
    [myPlaylists],
  )
  const likedKeys = useMemo(
    () => new Set((likedPlaylist?.tracks || []).map((t) => baseKey(t.key))),
    [likedPlaylist],
  )
  const toggleTrackLike = useCallback(
    (track) => {
      if (!track?.key || !likedPlaylist) return
      toggleTrackInPlaylist(likedPlaylist.id, track)
    },
    [likedPlaylist, toggleTrackInPlaylist],
  )
  const likedContextValue = useMemo(
    () => ({ likedKeys, toggleTrack: toggleTrackLike }),
    [likedKeys, toggleTrackLike],
  )
  const currentLiked = useMemo(
    () => !!(current?.key && likedKeys.has(baseKey(current.key))),
    [current, likedKeys],
  )
  const toggleCurrentLike = useCallback(() => {
    if (!current?.key || !likedPlaylist) return
    toggleTrackInPlaylist(likedPlaylist.id, current)
  }, [current, likedPlaylist, toggleTrackInPlaylist])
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

  useEffect(() => {
    if (!toast) return
    const id = setTimeout(() => setToast(null), 6000)
    return () => clearTimeout(id)
  }, [toast])
  // ErrorBoundary 只能接渲染树里的异常；事件回调/异步 Promise 抛错会直接进
  // window，这里转成一条可见的失败提示，至少不让用户面对“点了没反应”的静默失败。
  useEffect(() => {
    const messageOf = (err) => {
      const text = typeof err === 'string' ? err : err?.message || String(err || '')
      return text.slice(0, 160)
    }
    const onError = (event) => {
      if (!event?.error) return
      console.error('[window.error]', event.error)
      setToast({ text: '操作出错：' + messageOf(event.error) })
    }
    const onRejection = (event) => {
      console.error('[unhandledrejection]', event.reason)
      setToast({ text: '操作出错：' + messageOf(event.reason) })
    }
    window.addEventListener('error', onError)
    window.addEventListener('unhandledrejection', onRejection)
    return () => {
      window.removeEventListener('error', onError)
      window.removeEventListener('unhandledrejection', onRejection)
    }
  }, [setToast])

  useEffect(() => {
    const api = ElectronAPI()
    const off = api?.onDesktopLyricsHidden?.(() => setDesktopLyrics(false))
    return () => off?.()
  }, [])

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

  /*
   * 拖动音量时只写 audio 元素和 ref，不让每个 pointermove 都 setState
   * 触发整棵 App 树重渲染；松手才提交一次状态并落盘。
   */
  const previewVolume = (v) => {
    if (!Number.isFinite(v)) return
    const n = Math.min(1, Math.max(0, v))
    volumeRef.current = n
    if (audioRef.current) audioRef.current.volume = n
  }

  // ---------- 续播 ----------
  // 恢复 / 落盘 / 节流 / 退出兜底已整块搬到 usePlaybackRestore（hooks/usePlaybackRestore.js）。
  // 落盘时机全在 hook 内部（播放态变化、每 15s、卸载 flush），App 不需要再持有 persistPlayback。
  usePlaybackRestore({
    audioRef,
    playlistRef,
    currentIndexRef,
    restoreSeekRef,
    playContextRef,
    restoredRef,
    shuffleBagRef: shuffleBagRef.current,
    volume,
    muted,
    playMode,
    playbackRate,
    lyricOffset,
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
    setLyricOffset,
    setCurrentTime: publishTime,
  })

  // ---------- 播放内核（hooks/usePlaybackKernel.js） ----------
  // 确认框由 App 注入，播放内核只保留纯 JS 依赖，便于 Node 侧直接测试状态机。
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
    shuffleBagRef: shuffleBagRef.current,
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

  // 音质设置落盘之外，当前曲目若正好来自同一声源，就按新档位重新取流。
  // 进度与播放/暂停态由内核的 preserveProgress / autoplay 分支保持。
  const changeAudioQualityNow = useCallback(
    async (source, value) => {
      if (audioQualityRef.current?.[source] === value) return
      const previousValue = audioQualityRef.current?.[source]
      const saved = await changeAudioQuality(source, value)
      // 保存失败时不要继续重载并提示“已切换”：用户会以为新档位已生效。
      if (saved && saved.ok === false) return
      const next = normalizeAudioQuality({ ...audioQualityRef.current, [source]: value })
      if (current?.source === source) {
        const ok = await reloadCurrent(next)
        if (!ok) {
          // 当前曲无法按新档位取流时回滚设置，避免控制栏显示 FLAC、实际仍在播 320k。
          await changeAudioQuality(source, previousValue)
          setToast({ text: '当前歌曲无法切换到该音质，已保留原档位' })
          return
        }
        setToast({ text: '音质已切换，正在重载当前歌曲' })
      } else {
        setToast({ text: '音质设置已保存' })
      }
    },
    [audioQualityRef, changeAudioQuality, current?.source, reloadCurrent, setToast],
  )

  // 桌面歌词窗的上一首/播放/下一首、歌词提前/延后命令。浮窗不持有播放状态，只转发到这里执行。
  useEffect(() => {
    const off = ElectronAPI()?.onDesktopLyricsCommand?.((cmd) => {
      if (cmd === 'prev') prevTrack()
      else if (cmd === 'next') nextTrack()
      else if (cmd === 'toggle') togglePlay()
      else if (cmd === 'offset-back') setLyricOffset((v) => Math.round((v - 0.5) * 10) / 10)
      else if (cmd === 'offset-forward') setLyricOffset((v) => Math.round((v + 0.5) * 10) / 10)
    })
    return () => off?.()
  }, [nextTrack, prevTrack, togglePlay, setLyricOffset])

  // ---------- 本地曲库动作（hooks/useLocalLibraryActions.js） ----------
  const { importTracks, removeFromLibrary, dedupeLibrary } = useLocalLibraryActions({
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

  // ---------- 搜索（hooks/useSearch.js） ----------
  const {
    doSearch,
    clearSearchHistory,
    handleGlobalSearch,
    runSearchFromHistory,
    loadMoreSearch,
    searchingMore,
    searchHasMore,
  } = useSearch({
    source,
    lxPlatform,
    keyword,
    statuses,
    searchTokenRef,
    setSearching,
    setSearchErr,
    setSearchResults,
    setSearchNotice,
    setNav,
    setView,
    setAllFilter,
    setKeyword,
    setSearchHistory,
  })
  const clearPlaybackHistory = useCallback(() => {
    setHistory([])
    setToast({ text: '最近播放已清空' })
  }, [setHistory, setToast])
  const selectNav = useCallback(
    (key) => {
      setNav(key)
      setView('browse')
      setDetailList(null)
      // 所有导航项统一清空搜索态/错误态，切到网易云不会残留全源搜索结果挡住卡片
      if (key === 'qq' || key === 'lx' || key === 'netease' || key === 'qishui') {
        setSource(key)
        setSearchResults([])
        setSearchErr('')
        setSearchNotice('')
        // 切页会让进行中的搜索令牌失效；必须同时收回“搜索中”，否则迟到的请求全部早退，SourcePage 会永久停在“搜索中…”。
        searchTokenRef.current++ // 让进行中的搜索失效，切页后旧结果不得回填
        setSearching(false)
      }
      if (key === 'downloads') refreshDownloads()
    },
    [refreshDownloads],
  )

  // ---------- 发现页自动加载（hooks/useDiscoverFeeds.js） ----------
  useDiscoverFeeds({ nav, view, statuses, setDiscover, setLxToplists })

  /*
   * 落雪页默认加载主题歌单与热度推荐，等官方榜单先落地（lxToplists != null）
   * 再发，避免首屏卡片被并发队列挤后。离开落雪页时复位，下次进入只补尚未
   * 加载成功的分区。
   */
  const lxAutoSectionsRef = useRef(false)
  useEffect(() => {
    if (nav !== 'lx' || view !== 'browse') {
      lxAutoSectionsRef.current = false
      return
    }
    if (lxToplists == null || lxAutoSectionsRef.current) return
    lxAutoSectionsRef.current = true
    if (lxThemes == null) loadLxThemes()
    if (lxHot == null) loadLxHot()
  }, [nav, view, lxToplists, lxThemes, lxHot, loadLxThemes, loadLxHot])

  /* 酷我聚合榜排在主题歌单/热度推荐之后，避免 100 个搜索请求与默认加载抢并发；
     已存在的 kw-* 榜（切页回来或上次已追加）不重复拉取。 */
  const lxKwReqRef = useRef(false)
  useEffect(() => {
    if (nav !== 'lx' || view !== 'browse') {
      lxKwReqRef.current = false
      return
    }
    if (lxToplists == null || lxThemes == null || lxHot == null) return
    if (lxThemesLoading || lxHotLoading) return
    if (lxKwReqRef.current) return
    if (lxToplists.some((b) => String(b?.id || '').startsWith('kw-'))) return
    lxKwReqRef.current = true
    const api = ElectronAPI()
    ;(async () => {
      // 主题歌单刚打完四平台搜索，酷我可能还在限流窗口；隔 1.2s 再发聚合榜，减少空页。
      await new Promise((resolve) => setTimeout(resolve, 1200))
      let extra = []
      try {
        if (typeof api?.lxToplistKw === 'function') {
          const res = await api.lxToplistKw()
          extra = res?.ok && Array.isArray(res.boards) ? res.boards : []
        }
      } catch {
        extra = []
      }
      if (extra.length) {
        // 追加在末尾、按 id 去重：官方榜单已渲染，酷我卡片只会在下方补进来。
        setLxToplists((prev) => {
          const base = Array.isArray(prev) ? prev : []
          const seen = new Set(base.map((b) => b?.id))
          const add = extra.filter((b) => b && !seen.has(b.id))
          return add.length ? [...base, ...add] : base
        })
      }
    })()
  }, [nav, view, lxToplists, lxThemes, lxHot, lxThemesLoading, lxHotLoading, setLxToplists])

  // 发现页快照写盘：下次冷启动先用它画卡片（写盘本身 debounce 400ms，不参与渲染）
  useEffect(() => {
    saveDiscoverCache(discover)
  }, [discover])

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

  // ---------- 音频事件（hooks/useAudioEvents.js） ----------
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
    repeat,
    playMode,
    nextTrack,
    setIsPlaying,
    setCurrentTime: publishTime,
    setDuration,
    setSleepMinutes,
    setIsBuffering,
    setPlayErr,
    setToast,
  })

  // ---------- 均衡器（hooks/useEqualizer.js） ----------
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
  }, [teardownEq])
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
  // 系统级热键由主进程 globalShortcut 触发；只在设置里打开时注册，动作与窗口内快捷键一致。
  useEffect(() => {
    const off = ElectronAPI()?.onGlobalShortcut?.((action) => {
      if (action === 'playPause') togglePlay()
      else if (action === 'next') nextTrack()
      else if (action === 'prev') prevTrack()
      else if (action === 'mute') setMuted((v) => !v)
    })
    return () => off?.()
  }, [togglePlay, nextTrack, prevTrack, setMuted])

  // ---------- 系统集成（hooks/useSystemMedia.js） ----------
  useSystemMedia({ audioRef, audioEpoch, isPlaying, current, togglePlay, nextTrack, prevTrack, setIsPlaying })

  const seek = (val) => {
    // 自绘滑杆（LiquidSlider）直接给数值；旧的原生 range 事件仍兼容
    const t = typeof val === 'number' ? val : Number(val?.target?.value)
    if (!Number.isFinite(t) || !audioRef.current) return
    const duration = Number.isFinite(audioRef.current.duration) ? audioRef.current.duration : t
    const at = Math.max(0, Math.min(duration, t))
    audioRef.current.currentTime = at
    /* 拖动期间 timeupdate 被 seekingRef 挡住，这里必须主动推一次，否则进度条停在拖动前的位置 */
    publishTime(at)
  }

  const meta = useMemo(
    () =>
      current
        ? { title: current.title || '未知曲目', artist: current.artist || '未知歌手', image: current.image }
        : { title: '尚未播放', artist: '选择一首音乐开始', image: null },
    [current],
  )

  // 稳定的点击回调：按 listId 取该页面登记的列表，从 index 首开始播放
  const onTrackPlay = useCallback(
    (listId, index) => {
      const isShuffle = SHUFFLE_LIST_IDS.includes(listId)
      playFromList(contextListsRef.current[listId], index, {
        random: isShuffle,
        bagKey: isShuffle ? listId : '',
        replaceQueue: true,
      })
    },
    [playFromList],
  )

  // 右键菜单打开后列表可能被重排/删除；动作执行时按 track.key 重新定位，不能继续用打开菜单时存下的 index，否则会删错歌/播错歌。
  const resolveCtxIndex = useCallback((ctx) => {
    const list = ctx.listId === 'queue' ? playlistRef.current : contextListsRef.current[ctx.listId]
    if (!Array.isArray(list) || !ctx.track) return -1
    return list.findIndex((t) => baseKey(t.key) === baseKey(ctx.track.key))
  }, [])

  // 下一首播放——把曲目插到当前播放项的紧后面；已在队列则移动到该位置
  const playNext = useCallback((track) => {
    if (!track) return
    const list = playlistRef.current
    const ci = currentIndexRef.current
    const dup = list.findIndex((t) => baseKey(t.key) === baseKey(track.key))
    let next
    if (dup >= 0) {
      next = list.filter((_, i) => i !== dup)
      // 移除后当前项的索引：若删的是当前项之前的，当前索引前移一位
      let insertAt = ci >= 0 ? (dup < ci ? ci : ci + 1) : next.length
      if (dup === ci) insertAt = ci // 当前项自己：留在原位（等价于不动）
      next.splice(Math.min(insertAt, next.length), 0, track)
      // 删掉当前项之前的曲目后，currentIndex 必须同步前移，否则"正在播放"高亮与 audio 实际曲目错位一位。
      if (ci >= 0 && dup < ci) {
        const newCi = ci - 1
        setCurrentIndex(newCi)
      }
    } else {
      next = [...list]
      // 没有当前曲时，插到队首；否则插到当前曲紧后面。
      const at = ci >= 0 ? ci + 1 : 0
      next.splice(at, 0, track)
    }
    setPlaylist(next)
    // 队列顺序变化后，旧洗牌袋下标失效。
    shuffleBagRef.current.key = ''
    shuffleBagRef.current.order = []
    shuffleBagRef.current.pos = -1
  }, [])

  // 右键菜单：记录坐标与曲目上下文
  const onTrackContext = useCallback((e, track, index, listId) => {
    setCtxMenu({ x: e.clientX, y: e.clientY, track, index, listId })
  }, [])
  // 双击/右键详情——先把这首切为当前播放曲，再进舞台页
  // 否则舞台渲染的是 current（另一首），出现"点了 A 却看到 B"。
  const playThenStage = useCallback(
    (track, index, listId) => {
      const cur = playlistRef.current[currentIndexRef.current]
      if (!cur || baseKey(cur.key) !== baseKey(track?.key || '')) {
        if (listId != null && index != null) onTrackPlay(listId, index)
        else if (track) play(track, currentIndexRef.current >= 0 ? currentIndexRef.current : 0)
      }
      setView('stage')
    },
    [onTrackPlay, play],
  )
  const onTrackDouble = playThenStage

  // 账号卡组件类型固定在模块作用域，状态与动作由 buildPageProps 透传给账号页。

  // ---------- 搜索结果派生数据（useMemo） ----------
  // 搜索页每次渲染都会 map 全量结果再 sort；按输入缓存，输入不变就复用，
  // 避免播放进度触发重渲染时重复计算。
  // 本地曲库参与顶部搜索：关键词非空时按标题/歌手/专辑过滤，排在在线结果前面。
  // 本地曲目本身带 source: 'local'，来源筛选栏可直接切到「本地曲库」。
  const localSearchPool = useMemo(() => {
    const q = String(keyword || '')
      .trim()
      .toLowerCase()
    if (!q) return []
    return localLibrary
      .filter((t) => `${t.title || ''} ${t.artist || ''} ${t.album || ''}`.toLowerCase().includes(q))
      .slice(0, 200)
  }, [localLibrary, keyword])
  const searchPool = useMemo(
    () => [
      ...localSearchPool,
      ...searchResults.map((item) => toOnlineTrack(item, item.__source)).filter(Boolean),
    ],
    [localSearchPool, searchResults],
  )
  const searchRows = useMemo(() => {
    // 按来源筛选：'' 全部；'lx' 落雪聚合（全部落雪免费源）；其余只含该平台官方源（不混入落雪版本）
    let tracks = allFilter ? searchPool.filter((t) => t.source === allFilter) : searchPool
    // 默认保持搜索相关性（平台轮转顺序）；时长排序时无时长者沉底
    if (searchSort !== 'default') {
      tracks = [...tracks].sort((a, b) => {
        const da = Number(a.duration) || 0,
          db = Number(b.duration) || 0
        if (!da && !db) return 0
        if (!da) return 1
        if (!db) return -1
        return searchSort === 'durationAsc' ? da - db : db - da
      })
    }
    return tracks
  }, [searchPool, allFilter, searchSort])
  // 只显示本次结果里实际有的来源，按固定顺序
  const searchSources = useMemo(
    () => SOURCE_FILTER_ORDER.filter((s) => searchPool.some((t) => t.source === s)),
    [searchPool],
  )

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
  // 页面通过 usePlayer / useLibrary / useUI 按需读取。
  const playerContextValue = useMemo(
    () => ({
      audioRef,
      current,
      isPlaying,
      playlist,
      detailList,
      queueSelected,
      queueSelectMode,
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
      currentLyricIndex,
      lyricOffset,
      lyricOverride,
      lyricRef,
      lyrics,
      meta,
      setCurrentTime: publishTime,
      setLyricCandidates,
      setLyricMsg,
      setLyricSearchKw,
      setShowLyricDialog,
    }),
    [
      audioRef,
      current,
      isPlaying,
      playlist,
      detailList,
      queueSelected,
      queueSelectMode,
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
      currentLyricIndex,
      lyricOffset,
      lyricOverride,
      lyricRef,
      lyrics,
      meta,
      setLyricCandidates,
      setLyricMsg,
      setLyricSearchKw,
      setShowLyricDialog,
    ],
  )

  const libraryContextValue = useMemo(
    () => ({
      localLibrary,
      localLibraryRef,
      importTracks,
      removeFromLibrary,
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
      history,
      setHistory,
      downloads,
      downloadsLoading,
      downloadTasks,
      downloadTrack,
      downloadTracks,
      cancelDownload,
      refreshDownloads,
      downloadsTracks,
      allFilter,
      setAllFilter,
      searchSort,
      setSearchSort,
      searchRows,
      searchErr,
      searchHistory,
      searchNotice,
      searching,
      searchSources,
      searchResults,
      clearSearchHistory,
      runSearchFromHistory,
      doSearch,
      loadMoreSearch,
      searchingMore,
      searchHasMore,
      setSearching,
      setSearchResults,
      setSearchErr,
      discover,
      keyword,
      lxHot,
      lxHotLoading,
      lxPlatform,
      lxThemes,
      lxThemesLoading,
      lxToplists,
      loadLxHot,
      loadLxThemes,
      setLxPlatform,
    }),
    [
      localLibrary,
      localLibraryRef,
      importTracks,
      removeFromLibrary,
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
      history,
      setHistory,
      downloads,
      downloadsLoading,
      downloadTasks,
      downloadTrack,
      downloadTracks,
      cancelDownload,
      refreshDownloads,
      downloadsTracks,
      allFilter,
      setAllFilter,
      searchSort,
      setSearchSort,
      searchRows,
      searchErr,
      searchHistory,
      searchNotice,
      searching,
      searchSources,
      searchResults,
      clearSearchHistory,
      runSearchFromHistory,
      doSearch,
      loadMoreSearch,
      searchingMore,
      searchHasMore,
      setSearching,
      setSearchResults,
      setSearchErr,
      discover,
      keyword,
      lxHot,
      lxHotLoading,
      lxPlatform,
      lxThemes,
      lxThemesLoading,
      lxToplists,
      loadLxHot,
      loadLxThemes,
      setLxPlatform,
    ],
  )

  const uiContextValue = useMemo(
    () => ({
      AccountCard,
      statuses,
      startLogin,
      doLogout,
      nav,
      selectNav,
      setView,
      setToast,
      audioQuality,
      changeAudioQuality: changeAudioQualityNow,
      changeCloseAction,
      changeFontScale,
      changeLiquidGlass,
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
      setPlaylistDialog,
      setAddToPlaylistFor,
      desktopLyrics,
      toggleDesktopLyrics,
      lyricsPrefs,
      changeLyricsPrefs,
      lyricOffset,
      setLyricOffset,
      playbackPrefs,
      changePlaybackPrefs,
      downloadPrefs,
      changeDownloadPrefs,
      systemPrefs,
      changeSystemPrefs,
      sourcePrefs,
      changeSourcePrefs,
      libraryWatch,
      changeLibraryWatch,
      shortcutsPrefs,
      changeShortcuts,
      mediaKeys,
      changeMediaKeys,
      reduceMotion,
      changeReduceMotion,
      setShowShortcuts,
      clearSearchHistory,
      clearPlaybackHistory,
    }),
    [
      statuses,
      startLogin,
      doLogout,
      nav,
      selectNav,
      setView,
      setToast,
      audioQuality,
      changeAudioQualityNow,
      changeCloseAction,
      changeFontScale,
      changeLiquidGlass,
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
      setPlaylistDialog,
      setAddToPlaylistFor,
      desktopLyrics,
      toggleDesktopLyrics,
      lyricsPrefs,
      changeLyricsPrefs,
      lyricOffset,
      setLyricOffset,
      playbackPrefs,
      changePlaybackPrefs,
      downloadPrefs,
      changeDownloadPrefs,
      systemPrefs,
      changeSystemPrefs,
      sourcePrefs,
      changeSourcePrefs,
      libraryWatch,
      changeLibraryWatch,
      shortcutsPrefs,
      changeShortcuts,
      mediaKeys,
      changeMediaKeys,
      reduceMotion,
      changeReduceMotion,
      setShowShortcuts,
      clearSearchHistory,
      clearPlaybackHistory,
    ],
  )

  // 页面一律按元素渲染（<X />），不得写成 X：按函数直接调用会让页面的 hook 计入 App 的 hook 链，且是条件调用，一旦某页加了
  // useState/useEffect，切页就会报 "Rendered more hooks than during the previous render"。
  const renderContent = () => {
    // 路由用组件表，避免长 else-if 链；未知 nav 回落到账号页。
    const Page = PAGE_BY_NAV[nav] || AccountPageMemo
    // 页面级边界：某页数据形状坏了只崩这一页，侧栏/播放条/其他页仍可用
    return (
      <ErrorBoundary key={nav} compact>
        <Page />
      </ErrorBoundary>
    )
  }

  // ---------- 正在播放：全屏浮层 ----------
  // 几何、转场与关闭手势已拆到 useStageMorph；这里只保留页面入口。
  const renderStage = () => <StagePageMemo />

  // 图标统一使用 ui/Icon.jsx 的线性 SVG（三元组第二项为图标名）。
  // HIG 的「栏体最小化」在桌面采用弱化版：内容滚动时栏微微下压、亮度收敛，
  // 停稳 0.9s 回弹；不隐藏，否则桌面侧栏会消失到无法使用。
  const [navLift, setNavLift] = useState(false)
  const navLiftTimer = useRef(0)
  useEffect(() => {
    const el = document.querySelector('.content')
    if (!el) return
    const onScroll = (e) => {
      const top = e.target.scrollTop || 0
      clearTimeout(navLiftTimer.current)
      if (top > 6) {
        setNavLift(true)
        navLiftTimer.current = setTimeout(() => setNavLift(false), 900)
      } else setNavLift(false)
    }
    // scroll 不冒泡：用捕获阶段接住内容区里任意一层滚动容器
    el.addEventListener('scroll', onScroll, true)
    return () => {
      el.removeEventListener('scroll', onScroll, true)
      clearTimeout(navLiftTimer.current)
    }
  }, [])

  /*
   * 内容区切换的入场（M6 弹簧判据里的"可中断 + 同帧响应"）。不用 CSS transition/animation —— 它们抓不住当前屏幕值，连点两次会从头重放；这里用指数收敛：从当前值起算、目标恒为
   * 0/1，任何一次新切换都能就地转向。位移 6px、透明度 .72→1，约 160ms 收敛。整页不会消失，只是"进来时有来处"。
   */
  const pageContentRef = useRef(null)
  const pageAnim = useRef({ y: 0, o: 1, raf: 0 })
  const pageNavPrev = useRef(null)
  useEffect(() => {
    const el = pageContentRef.current
    if (!el) return
    if (pageNavPrev.current === null) {
      pageNavPrev.current = nav
      return
    }
    if (pageNavPrev.current === nav) return
    pageNavPrev.current = nav
    const a = pageAnim.current
    cancelAnimationFrame(a.raf)
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduce) {
      a.y = 0
      a.o = 1
      el.style.transform = ''
      el.style.opacity = ''
      el.style.willChange = ''
      return
    }
    /* 上一轮已经收敛干净 → 注入起始值；否则沿用当前值继续收敛（就是"可中断"） */
    if (a.y < 0.5 && a.o > 0.99) {
      a.y = 6
      a.o = 0.72
    }
    el.style.willChange = 'transform, opacity'
    /* 固定 160ms 的 easeOutCubic：按"距起点的绝对时间"算进度，而不是逐帧衰减。逐帧衰减会被切换那一帧的长 dt 一次吃掉（实测 28ms 就到位，看不出来）。 */
    const startY = a.y
    const startO = a.o
    const t0 = performance.now()
    const step = (now) => {
      const p = Math.min(1, (now - t0) / 160)
      const e = 1 - Math.pow(1 - p, 3)
      a.y = startY * (1 - e)
      a.o = startO + (1 - startO) * e
      if (p >= 1) {
        a.y = 0
        a.o = 1
        el.style.transform = ''
        el.style.opacity = ''
        el.style.willChange = ''
        return
      }
      el.style.transform = `translate3d(0, ${a.y.toFixed(2)}px, 0)`
      el.style.opacity = a.o.toFixed(3)
      a.raf = requestAnimationFrame(step)
    }
    a.raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(a.raf)
  }, [nav])

  /* 歌单弹层只有一个提交入口：Enter 与「确定」都走它，避免两份逻辑漂移 */
  const submitPlaylistDialog = () => {
    if (!playlistDialog) return
    const name = String(playlistName || '').trim()
    if (!name) {
      // 空名时保留弹层并提示原因。
      setToast({ text: '歌单名称不能为空' })
      return
    }
    if (playlistDialog.mode === 'create') {
      const p = createPlaylist(name)
      // 从「加入歌单 → 新建歌单」进来的目标曲目，必须落到刚建好的歌单里
      if (p && Array.isArray(addToPlaylistFor) && addToPlaylistFor.length) {
        addTracksToPlaylist(p.id, addToPlaylistFor)
        setAddToPlaylistFor(null)
      }
    } else {
      renamePlaylist(playlistDialog.id, name)
    }
    setPlaylistDialog(null)
    setPlaylistName('')
  }

  return (
    <LikedContext.Provider value={likedContextValue}>
      <PlayerContext.Provider value={playerContextValue}>
        <LibraryContext.Provider value={libraryContextValue}>
          <UIContext.Provider value={uiContextValue}>
            {/* 窗口按钮放在 .app 外面：舞台页是全屏 fixed 层，放在 .app/.titlebar 里
                会被拖拽区排除出命中测试，导致右上角三个按钮点不动。固定在 #root 下即可。 */}
            <WindowControls isMaximized={isMaximized} />
            <div className="app">
              {/* 液态玻璃：壁纸由 shader 画，玻璃面板采样同一函数做折射 */}
              <Wall dark={theme === 'dark'} />
              <div className="bg-texture" />

              <header className="titlebar">
                {/* 拖拽热区只铺到窗口按钮左边，保留整条标题栏可拖动，
            同时不再让拖拽区盖住右上角的三个 real DOM 按钮。 */}
                <div className="titlebar-drag" aria-hidden="true" />
                <div className="titlebar-brand">
                  <span className="brand-star">
                    <Icon name="sparkle" size={16} />
                  </span>
                  <span className="brand-name">
                    星星<span className="brand-music">Music</span>
                  </span>
                </div>
              </header>

              <div className="body">
                <Sidebar
                  navLift={navLift}
                  keyword={keyword}
                  setKeyword={setKeyword}
                  handleGlobalSearch={handleGlobalSearch}
                  searching={searching}
                  searchInputRef={searchInputRef}
                  nav={nav}
                  view={view}
                  selectNav={selectNav}
                  dragTrackRef={dragTrackRef}
                  dropOnQueue={dropOnQueue}
                  setToast={setToast}
                  dragIndexRef={dragIndexRef}
                  myPlaylists={myPlaylists}
                  setAddToPlaylistFor={setAddToPlaylistFor}
                  statuses={statuses}
                  toast={toast}
                  playErr={playErr}
                  retryPlay={retryPlay}
                />

                <main
                  className={
                    'content' +
                    (nav === 'qq' || nav === 'lx' || nav === 'netease' || nav === 'qishui'
                      ? ' source-transition-host'
                      : '')
                  }
                  ref={pageContentRef}
                >
                  {renderContent()}
                </main>
              </div>

              {/* 影 / 鼓包 / 边 / 面板是一个整体，统一由一个条件挂在同一提交里，
                  避免四段各自卸载时动画和 role=dialog 的生命周期不同步。 */}
              <StageLayer
                open={view === 'stage'}
                stageOriginStyle={stageOriginStyle}
                shSheetRef={shSheetRef}
                blobWrapRef={blobWrapRef}
                blobRef={blobRef}
                rimRef={rimRef}
                archRimRef={archRimRef}
                sRimRef={sRimRef}
                stageClosing={stageClosing}
                sheetRef={sheetRef}
                onStageWheel={onStageWheel}
                onStageTouchStart={onStageTouchStart}
                onStageTouchEnd={onStageTouchEnd}
              >
                {view === 'stage' ? renderStage() : null}
              </StageLayer>

              {/* 播放条已拆到 components/PlayerBar.jsx，绑定通过 props 传入。 */}
              <PlayerBar
                current={current}
                toggleStage={toggleStage}
                view={view}
                nextUp={nextUp}
                meta={meta}
                onImgError={onImgError}
                isBuffering={isBuffering}
                liked={currentLiked}
                onToggleLike={toggleCurrentLike}
                prevTrack={prevTrack}
                togglePlay={togglePlay}
                isPlaying={isPlaying}
                nextTrack={nextTrack}
                duration={duration}
                seekingRef={seekingRef}
                seek={seek}
                playMode={playMode}
                setPlayMode={setPlayMode}
                audioQuality={audioQuality}
                onChangeQuality={changeAudioQualityNow}
                muted={muted}
                setMuted={setMuted}
                volume={volume}
                setVolume={changeVolume}
                onVolumePreview={previewVolume}
                lyricOffset={lyricOffset}
                setLyricOffset={setLyricOffset}
                desktopLyrics={desktopLyrics}
                setDesktopLyrics={setDesktopLyrics}
                showPlayerSettings={showPlayerSettings}
                openPlayerSettings={openPlayerSettings}
                closePlayerSettings={closePlayerSettings}
                psBtnRef={psBtnRef}
                barRef={playerBarRef}
                volHint={volHint}
              />

              {showLogin && (
                <LoginDialog
                  loginRef={loginRef}
                  closeLogin={closeLogin}
                  loginPlatform={loginPlatform}
                  qrimg={qrimg}
                  qrStatus={qrStatus}
                  qrMsg={qrMsg}
                  startLogin={startLogin}
                  platforms={PLATFORM}
                />
              )}

              {/* 播放设置弹层——倍速 / 睡眠定时 / 均衡器 */}
              <PlayerSettingsPopover
                open={showPlayerSettings}
                close={closePlayerSettings}
                playbackRate={playbackRate}
                changePlaybackRate={changePlaybackRate}
                sleepMinutes={sleepMinutes}
                setSleepMinutes={setSleepMinutes}
                sleepEndRef={sleepEndRef}
                eqOn={eqOn}
                toggleEq={toggleEq}
                eqBands={eqBands}
                setEqGain={setEqGain}
                psBlobRef={psBlobRef}
                psBlobBodyRef={psBlobBodyRef}
                psRimBaseRef={psRimBaseRef}
                psRimRef={psRimRef}
                psDropRef={psDropRef}
                psPopRef={psPopRef}
              />

              {/* 动态壁纸弹层：本地视频/实况图与 Wallpaper Engine 工程共用 */}
              {liveDialog && (
                <LiveWallDialog
                  liveDialogRef={liveWallDialogRef}
                  liveDialog={liveDialog}
                  liveBusy={liveBusy}
                  onClose={() => setLiveDialog(null)}
                  onPickLocal={chooseLocalLive}
                  onScanWe={loadWeProjects}
                  onPickFolder={chooseWeFolder}
                  onApply={applyWeProject}
                  currentLive={wall.live}
                />
              )}

              {/* 快捷键说明弹层 */}
              {showShortcuts && (
                <ShortcutsDialog
                  shortcutsRef={shortcutsRef}
                  shortcuts={shortcutsPrefs}
                  onClose={() => setShowShortcuts(false)}
                />
              )}

              {/* 换歌词弹层——手动搜索歌词 / 加载本地 .lrc */}
              {showLyricDialog && (
                <LyricDialog
                  lyricDialogRef={lyricDialogRef}
                  onClose={() => setShowLyricDialog(false)}
                  lyricSearchKw={lyricSearchKw}
                  setLyricSearchKw={setLyricSearchKw}
                  searchLyricCandidates={searchLyricCandidates}
                  lyricSearching={lyricSearching}
                  loadLocalLyric={loadLocalLyric}
                  lyricMsg={lyricMsg}
                  lyricCandidates={lyricCandidates}
                  applyLyricCandidate={applyLyricCandidate}
                  sourceName={SOURCE_NAME}
                  lyricOverride={lyricOverride}
                  resetLyricOverride={resetLyricOverride}
                />
              )}

              {/* 歌单命名弹层：新建 / 改名 */}
              {playlistDialog && (
                <PlaylistDialog
                  playlistDialog={playlistDialog}
                  playlistDialogRef={playlistDialogRef}
                  onClose={() => setPlaylistDialog(null)}
                  playlistName={playlistName}
                  setPlaylistName={setPlaylistName}
                  onSubmit={submitPlaylistDialog}
                />
              )}

              {/* 加入歌单弹层：选择一个自建歌单。新建歌单打开时先隐藏本层但保留载荷，
          避免两个 ModalMask / 两个焦点陷阱同时存在。 */}
              {addToPlaylistFor && !playlistDialog && (
                <AddPlaylistDialog
                  addToPlaylistFor={addToPlaylistFor}
                  addPlaylistRef={addPlaylistRef}
                  onClose={() => setAddToPlaylistFor(null)}
                  myPlaylists={myPlaylists}
                  addTracksToPlaylist={addTracksToPlaylist}
                  onCreatePlaylist={() => {
                    // 不能在这里清 addToPlaylistFor：新歌单建好后 submitPlaylistDialog 还要用它
                    setPlaylistDialog({ mode: 'create' })
                    setPlaylistName('')
                  }}
                />
              )}

              {/* 歌曲右键菜单——下一首播放 / 加入队尾 / 查看详情 / 移出队列 */}
              <TrackContextMenu
                menu={ctxMenu}
                menuRef={ctxMenuRef}
                onClose={() => setCtxMenu(null)}
                onPlayNow={(menu) => {
                  const i = resolveCtxIndex(menu)
                  if (i >= 0) onTrackPlay(menu.listId, i)
                  else if (menu.track)
                    play(menu.track, currentIndexRef.current >= 0 ? currentIndexRef.current : 0)
                }}
                onPlayNext={playNext}
                onEnqueue={(track) => enqueueTracks([track])}
                onAddToPlaylist={(track) => setAddToPlaylistFor([track])}
                onShowDetails={(menu) => {
                  const i = resolveCtxIndex(menu)
                  playThenStage(menu.track, i >= 0 ? i : undefined, menu.listId)
                }}
                onDownload={downloadTrack}
                onRemoveFromQueue={(menu) => {
                  const i = resolveCtxIndex(menu)
                  if (i >= 0) removeFromQueue(i)
                }}
                downloading={downloading}
                downloadProgress={downloadProgress}
              />

              {/* key 随 EQ 拆线递增，React 卸载旧元素挂载全新元素，彻底解除 Web Audio 接管 */}
              {/* eslint-disable-next-line jsx-a11y/media-has-caption -- 音乐播放器没有字幕轨，也不需要 */}
              <audio key={audioEpoch} ref={audioRef} preload="metadata" />
            </div>
          </UIContext.Provider>
        </LibraryContext.Provider>
      </PlayerContext.Provider>
    </LikedContext.Provider>
  )
}
