import { memo, useMemo, useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  AppActionsContext,
  DownloadContext,
  ExploreContext,
  HistoryContext,
  LibraryContext,
  NavigationContext,
  SearchContext,
  SettingsContext,
  AppearanceContext,
  AccountContext,
  PlayerStateContext,
  PlayerActionsContext,
  LyricsContext,
  QueueContext,
  QueueSelectionContext,
  useAccount,
  useAppearance,
  usePlayerState,
  usePlayerActions,
  useQueue,
  useQueueSelection,
  useLyricsContext,
  useAppActions,
  useDownload,
  useExplore,
  useHistory,
  useLibrary,
  useNavigation,
  useSearch,
  useSettings,
} from '../../src/ui/AppContexts.jsx'
import useAppActionsValue from '../../src/hooks/useAppActionsValue.js'

// 页面层已经用 memo 包过，Context 是绕过 memo 的主要通道：这里用最小
// Provider + 计数器复现「外观变化但动作页不该重渲染」的场景。
const stableSetters = {
  setToast: vi.fn(),
  setPlaylistDialog: vi.fn(),
  setAddToPlaylistFor: vi.fn(),
  setShowShortcuts: vi.fn(),
}

let actionRenders = 0
let appearanceRenders = 0

const ActionsPage = memo(function ActionsPage() {
  actionRenders += 1
  const { setToast } = useAppActions()
  return (
    <button type="button" onClick={() => setToast({ text: 'ok' })}>
      action
    </button>
  )
})

function AppearancePage() {
  appearanceRenders += 1
  const { theme } = useAppearance()
  return <span>{theme}</span>
}

function Tree({ theme }) {
  const actions = useAppActionsValue(stableSetters)
  return (
    <AppActionsContext.Provider value={actions}>
      <ActionsPage />
      <AppearanceContext.Provider value={{ theme }}>
        <AppearancePage />
      </AppearanceContext.Provider>
    </AppActionsContext.Provider>
  )
}

describe('Context 渲染边界', () => {
  it('AppearanceContext 变化时，只消费 AppActions 的页面不重渲染', () => {
    actionRenders = 0
    appearanceRenders = 0
    const { rerender } = render(<Tree theme="light" />)
    expect(actionRenders).toBe(1)
    expect(appearanceRenders).toBe(1)
    expect(screen.getByText('light')).toBeInTheDocument()

    rerender(<Tree theme="dark" />)

    expect(screen.getByText('dark')).toBeInTheDocument()
    expect(appearanceRenders).toBe(2)
    expect(actionRenders).toBe(1)
  })
})

const libraryValue = { localLibrary: [{ key: 'local:a' }] }
const downloadActions = {
  downloadTrack: vi.fn(),
  downloadTracks: vi.fn(),
  cancelDownload: vi.fn(),
  refreshDownloads: vi.fn(),
}
const clearPlaybackHistory = vi.fn()

let downloadRenders = 0
let historyRenders = 0
let libraryRenders = 0

const DownloadPage = memo(function DownloadPage() {
  downloadRenders += 1
  const { downloads } = useDownload()
  return <span>downloads:{downloads.length}</span>
})

const HistoryPage = memo(function HistoryPage() {
  historyRenders += 1
  const { history } = useHistory()
  return <span>history:{history.length}</span>
})

const LibraryPage = memo(function LibraryPage() {
  libraryRenders += 1
  const { localLibrary } = useLibrary()
  return <span>library:{localLibrary.length}</span>
})

function DomainTree() {
  const [downloads, setDownloads] = useState([])
  const [history, setHistory] = useState([])
  const downloadValue = useMemo(
    () => ({
      ...downloadActions,
      downloads,
      downloadsLoading: false,
      downloadTasks: new Map(),
      downloadsTracks: [],
    }),
    [downloads],
  )
  const historyValue = useMemo(() => ({ history, setHistory, clearPlaybackHistory }), [history])
  return (
    <LibraryContext.Provider value={libraryValue}>
      <DownloadContext.Provider value={downloadValue}>
        <HistoryContext.Provider value={historyValue}>
          <DownloadPage />
          <HistoryPage />
          <LibraryPage />
          <button type="button" onClick={() => setDownloads([{ path: 'a' }])}>
            bump download
          </button>
          <button type="button" onClick={() => setHistory([{ key: 'local:a' }])}>
            bump history
          </button>
        </HistoryContext.Provider>
      </DownloadContext.Provider>
    </LibraryContext.Provider>
  )
}

describe('下载与播放历史的渲染边界', () => {
  it('下载/历史更新时，只重渲染各自的消费者，资料库页面保持不动', () => {
    downloadRenders = 0
    historyRenders = 0
    libraryRenders = 0
    render(<DomainTree />)
    expect(downloadRenders).toBe(1)
    expect(historyRenders).toBe(1)
    expect(libraryRenders).toBe(1)

    fireEvent.click(screen.getByText('bump download'))
    expect(screen.getByText('downloads:1')).toBeInTheDocument()
    expect(downloadRenders).toBe(2)
    expect(historyRenders).toBe(1)
    expect(libraryRenders).toBe(1)

    fireEvent.click(screen.getByText('bump history'))
    expect(screen.getByText('history:1')).toBeInTheDocument()
    expect(historyRenders).toBe(2)
    expect(downloadRenders).toBe(2)
    expect(libraryRenders).toBe(1)
  })
})

let searchRenders = 0
let exploreRenders = 0
let searchLibraryRenders = 0

const SearchProbe = memo(function SearchProbe() {
  searchRenders += 1
  const { searchRows } = useSearch()
  return <span>search:{searchRows.length}</span>
})

const ExploreProbe = memo(function ExploreProbe() {
  exploreRenders += 1
  const { lxPlatform } = useExplore()
  return <span>platform:{lxPlatform}</span>
})

const SearchLibraryProbe = memo(function SearchLibraryProbe() {
  searchLibraryRenders += 1
  const { localLibrary } = useLibrary()
  return <span>search-library:{localLibrary.length}</span>
})

function SearchTree() {
  const [rows, setRows] = useState([])
  const [platform, setPlatform] = useState('')
  const searchValue = useMemo(() => ({ searchRows: rows }), [rows])
  const exploreValue = useMemo(() => ({ lxPlatform: platform }), [platform])
  return (
    <LibraryContext.Provider value={libraryValue}>
      <SearchContext.Provider value={searchValue}>
        <ExploreContext.Provider value={exploreValue}>
          <SearchProbe />
          <ExploreProbe />
          <SearchLibraryProbe />
          <button type="button" onClick={() => setRows([{ key: 'qq:1' }])}>
            bump search
          </button>
          <button type="button" onClick={() => setPlatform('netease')}>
            bump platform
          </button>
        </ExploreContext.Provider>
      </SearchContext.Provider>
    </LibraryContext.Provider>
  )
}

describe('搜索与发现的渲染边界', () => {
  it('搜索输入只影响搜索消费者，切换落雪平台不重渲染搜索页', () => {
    searchRenders = 0
    exploreRenders = 0
    searchLibraryRenders = 0
    render(<SearchTree />)
    expect(searchRenders).toBe(1)
    expect(exploreRenders).toBe(1)
    expect(searchLibraryRenders).toBe(1)

    fireEvent.click(screen.getByText('bump search'))
    expect(screen.getByText('search:1')).toBeInTheDocument()
    expect(searchRenders).toBe(2)
    expect(exploreRenders).toBe(1)
    expect(searchLibraryRenders).toBe(1)

    fireEvent.click(screen.getByText('bump platform'))
    expect(screen.getByText('platform:netease')).toBeInTheDocument()
    expect(exploreRenders).toBe(2)
    expect(searchRenders).toBe(2)
    expect(searchLibraryRenders).toBe(1)
  })
})

let navigationRenders = 0
let navigationLibraryRenders = 0

const NavigationProbe = memo(function NavigationProbe() {
  navigationRenders += 1
  const { nav } = useNavigation()
  return <span>nav:{nav}</span>
})

const NavigationLibraryProbe = memo(function NavigationLibraryProbe() {
  navigationLibraryRenders += 1
  const { localLibrary } = useLibrary()
  return <span>nav-library:{localLibrary.length}</span>
})

function NavigationTree() {
  const [nav, setNav] = useState('library')
  const navigationValue = useMemo(() => ({ nav }), [nav])
  return (
    <LibraryContext.Provider value={libraryValue}>
      <NavigationContext.Provider value={navigationValue}>
        <NavigationProbe />
        <NavigationLibraryProbe />
        <button type="button" onClick={() => setNav('settings')}>
          bump nav
        </button>
      </NavigationContext.Provider>
    </LibraryContext.Provider>
  )
}

describe('导航的渲染边界', () => {
  it('切页只重渲染导航消费者，资料库页面保持不动', () => {
    navigationRenders = 0
    navigationLibraryRenders = 0
    render(<NavigationTree />)
    expect(navigationRenders).toBe(1)
    expect(navigationLibraryRenders).toBe(1)

    fireEvent.click(screen.getByText('bump nav'))
    expect(screen.getByText('nav:settings')).toBeInTheDocument()
    expect(navigationRenders).toBe(2)
    expect(navigationLibraryRenders).toBe(1)
  })
})

let detailNavigationRenders = 0
let detailLibraryRenders = 0

const DetailProbe = memo(function DetailProbe() {
  detailNavigationRenders += 1
  const { detailList } = useNavigation()
  return <span>detail:{detailList?.kind || 'none'}</span>
})

const DetailLibraryProbe = memo(function DetailLibraryProbe() {
  detailLibraryRenders += 1
  const { localLibrary } = useLibrary()
  return <span>detail-library:{localLibrary.length}</span>
})

function DetailTree() {
  const [detailList, setDetailList] = useState(null)
  const navigationValue = useMemo(() => ({ nav: 'lx', detailList, setDetailList }), [detailList])
  return (
    <LibraryContext.Provider value={libraryValue}>
      <NavigationContext.Provider value={navigationValue}>
        <DetailProbe />
        <DetailLibraryProbe />
        <button type="button" onClick={() => setDetailList({ kind: 'favorite', title: '我喜欢' })}>
          bump detail
        </button>
      </NavigationContext.Provider>
    </LibraryContext.Provider>
  )
}

// detailList 曾经挂在 LibraryContext 上，任何下钻都会把下载/搜索/曲库消费者一起带着重渲染。
describe('入口下钻的渲染边界', () => {
  it('detailList 变化只重渲染导航消费者，资料库页面保持不动', () => {
    detailNavigationRenders = 0
    detailLibraryRenders = 0
    render(<DetailTree />)
    expect(detailNavigationRenders).toBe(1)
    expect(detailLibraryRenders).toBe(1)

    fireEvent.click(screen.getByText('bump detail'))
    expect(screen.getByText('detail:favorite')).toBeInTheDocument()
    expect(detailNavigationRenders).toBe(2)
    expect(detailLibraryRenders).toBe(1)
  })
})

let settingsRenders = 0
let settingsAppearanceRenders = 0

const SettingsProbe = memo(function SettingsProbe() {
  settingsRenders += 1
  const { playbackPrefs } = useSettings()
  return <span>fade:{playbackPrefs.fadeInMs}</span>
})

const SettingsAppearanceProbe = memo(function SettingsAppearanceProbe() {
  settingsAppearanceRenders += 1
  const { theme } = useAppearance()
  return <span>theme:{theme}</span>
})

function SettingsTree() {
  const [fadeInMs, setFadeInMs] = useState(0)
  const settingsValue = useMemo(() => ({ playbackPrefs: { fadeInMs } }), [fadeInMs])
  const appearanceValue = useMemo(() => ({ theme: 'dark' }), [])
  return (
    <SettingsContext.Provider value={settingsValue}>
      <AppearanceContext.Provider value={appearanceValue}>
        <SettingsProbe />
        <SettingsAppearanceProbe />
        <button type="button" onClick={() => setFadeInMs(300)}>
          bump settings
        </button>
      </AppearanceContext.Provider>
    </SettingsContext.Provider>
  )
}

describe('设置的渲染边界', () => {
  it('播放偏好变化只重渲染设置消费者，外观消费者保持不动', () => {
    settingsRenders = 0
    settingsAppearanceRenders = 0
    render(<SettingsTree />)
    expect(settingsRenders).toBe(1)
    expect(settingsAppearanceRenders).toBe(1)

    fireEvent.click(screen.getByText('bump settings'))
    expect(screen.getByText('fade:300')).toBeInTheDocument()
    expect(settingsRenders).toBe(2)
    expect(settingsAppearanceRenders).toBe(1)
  })
})

let accountRenders = 0
let accountAppearanceRenders = 0

const AccountProbe = memo(function AccountProbe() {
  accountRenders += 1
  const { statuses } = useAccount()
  return <span>qq:{statuses.qq.loggedIn ? 'in' : 'out'}</span>
})

const AccountAppearanceProbe = memo(function AccountAppearanceProbe() {
  accountAppearanceRenders += 1
  const { theme } = useAppearance()
  return <span>theme:{theme}</span>
})

function AccountTree() {
  const [loggedIn, setLoggedIn] = useState(false)
  const accountValue = useMemo(() => ({ statuses: { qq: { loggedIn } } }), [loggedIn])
  const appearanceValue = useMemo(() => ({ theme: 'dark' }), [])
  return (
    <AppearanceContext.Provider value={appearanceValue}>
      <AccountContext.Provider value={accountValue}>
        <AccountProbe />
        <AccountAppearanceProbe />
        <button type="button" onClick={() => setLoggedIn(true)}>
          bump account
        </button>
      </AccountContext.Provider>
    </AppearanceContext.Provider>
  )
}

describe('账号的渲染边界', () => {
  it('登录态变化只重渲染账号消费者，外观消费者保持不动', () => {
    accountRenders = 0
    accountAppearanceRenders = 0
    render(<AccountTree />)
    expect(accountRenders).toBe(1)
    expect(accountAppearanceRenders).toBe(1)

    fireEvent.click(screen.getByText('bump account'))
    expect(screen.getByText('qq:in')).toBeInTheDocument()
    expect(accountRenders).toBe(2)
    expect(accountAppearanceRenders).toBe(1)
  })
})

let playerStateRenders = 0
let playerActionRenders = 0

const PlayerStateProbe = memo(function PlayerStateProbe() {
  playerStateRenders += 1
  const { current } = usePlayerState()
  return <span>track:{current?.title || 'none'}</span>
})

const PlayerActionProbe = memo(function PlayerActionProbe() {
  playerActionRenders += 1
  const { playAll } = usePlayerActions()
  return (
    <button type="button" onClick={() => playAll([])}>
      play-all
    </button>
  )
})

function PlayerTree() {
  const [current, setCurrent] = useState(null)
  const stateValue = useMemo(() => ({ current }), [current])
  const actionsValue = useMemo(() => ({ playAll: vi.fn() }), [])
  return (
    <PlayerStateContext.Provider value={stateValue}>
      <PlayerActionsContext.Provider value={actionsValue}>
        <PlayerStateProbe />
        <PlayerActionProbe />
        <button type="button" onClick={() => setCurrent({ title: '晴天' })}>
          bump track
        </button>
      </PlayerActionsContext.Provider>
    </PlayerStateContext.Provider>
  )
}

describe('播放状态的渲染边界', () => {
  it('当前曲变化只重渲染状态消费者，只取动作的页面保持不动', () => {
    playerStateRenders = 0
    playerActionRenders = 0
    render(<PlayerTree />)
    expect(playerStateRenders).toBe(1)
    expect(playerActionRenders).toBe(1)

    fireEvent.click(screen.getByText('bump track'))
    expect(screen.getByText('track:晴天')).toBeInTheDocument()
    expect(playerStateRenders).toBe(2)
    expect(playerActionRenders).toBe(1)
  })
})

/* S2：队列勾选与歌词行号都是高频写入，各自成层后不应波及只订阅别的 Context 的页面。 */
let selectionProbeRenders = 0
let selectionLibraryRenders = 0

const SelectionProbe = memo(function SelectionProbe() {
  selectionProbeRenders += 1
  const { queueSelected } = useQueueSelection()
  return <span>selected:{queueSelected.size}</span>
})

const SelectionLibraryProbe = memo(function SelectionLibraryProbe() {
  selectionLibraryRenders += 1
  const { localLibrary } = useLibrary()
  return <span>selection-library:{localLibrary.length}</span>
})

function QueueSelectionTree() {
  const [queueSelected, setQueueSelected] = useState(() => new Set())
  const value = useMemo(
    () => ({
      queueSelected,
      queueSelectMode: true,
      toggleQueueSelect: () => {},
      setQueueSelected,
      setQueueSelectMode: () => {},
    }),
    [queueSelected],
  )
  return (
    <LibraryContext.Provider value={libraryValue}>
      <QueueSelectionContext.Provider value={value}>
        <SelectionProbe />
        <SelectionLibraryProbe />
        <button type="button" onClick={() => setQueueSelected(new Set([0]))}>
          bump selection
        </button>
      </QueueSelectionContext.Provider>
    </LibraryContext.Provider>
  )
}

describe('队列选择的渲染边界', () => {
  it('勾选队列只重渲染选择消费者，资料库页面保持不动', () => {
    selectionProbeRenders = 0
    selectionLibraryRenders = 0
    render(<QueueSelectionTree />)
    expect(selectionProbeRenders).toBe(1)
    expect(selectionLibraryRenders).toBe(1)

    fireEvent.click(screen.getByText('bump selection'))
    expect(screen.getByText('selected:1')).toBeInTheDocument()
    expect(selectionProbeRenders).toBe(2)
    expect(selectionLibraryRenders).toBe(1)
  })
})

let lyricLinesRenders = 0
let lyricQueueRenders = 0

const LyricLinesProbe = memo(function LyricLinesProbe() {
  lyricLinesRenders += 1
  const { lyrics } = useLyricsContext()
  return <span>lines:{lyrics.length}</span>
})

const LyricQueueProbe = memo(function LyricQueueProbe() {
  lyricQueueRenders += 1
  const { playlist } = useQueue()
  return <span>lyric-queue:{playlist.length}</span>
})

const lyricQueueValue = { playlist: [{ key: 'qq:a' }] }

function LyricsTree() {
  const [lines, setLines] = useState([{ time: 0, text: 'a' }])
  const value = useMemo(
    () => ({
      lyrics: lines,
      lyricOffset: 0,
      lyricOverride: null,
      lyricRef: { current: null },
      currentLyricIndex: 0,
    }),
    [lines],
  )
  return (
    <QueueContext.Provider value={lyricQueueValue}>
      <LyricsContext.Provider value={value}>
        <LyricLinesProbe />
        <LyricQueueProbe />
        <button
          type="button"
          onClick={() =>
            setLines([
              { time: 0, text: 'a' },
              { time: 1, text: 'b' },
            ])
          }
        >
          bump lyrics
        </button>
      </LyricsContext.Provider>
    </QueueContext.Provider>
  )
}

describe('歌词的渲染边界', () => {
  it('歌词行变化只重渲染歌词消费者，队列页面保持不动', () => {
    lyricLinesRenders = 0
    lyricQueueRenders = 0
    render(<LyricsTree />)
    expect(lyricLinesRenders).toBe(1)
    expect(lyricQueueRenders).toBe(1)

    fireEvent.click(screen.getByText('bump lyrics'))
    expect(screen.getByText('lines:2')).toBeInTheDocument()
    expect(lyricLinesRenders).toBe(2)
    expect(lyricQueueRenders).toBe(1)
  })
})
