import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  AccountContext,
  AppActionsContext,
  DownloadContext,
  ExploreContext,
  NavigationContext,
  SearchContext,
} from '../../src/ui/AppContexts.jsx'
import PlayerProviders from './playerProviders.jsx'
import SourcePage from '../../src/pages/SourcePage.jsx'

// 只锁定平台切换的行为：首页原地切平台不能被当成「关闭详情」去跑整页转场。
// 榜单/主题卡片另有测试，这里用占位组件替掉整块首页内容。
vi.mock('../../src/pages/LxHomeSection.jsx', () => ({
  default: () => <div data-testid="lx-home" />,
}))
// 搜索结果态只需验证「有没有重搜」，列表行本身用占位，避免为一行 mock 整条 track 形状。
vi.mock('../../src/components/TrackRow.jsx', () => ({
  default: () => <div data-testid="track-row" />,
}))

function renderLxPage({ detailList = null, keyword = '', searchResults = [] } = {}) {
  const setLxPlatform = vi.fn()
  const setDetailList = vi.fn()
  const setSearchResults = vi.fn()
  window.electronAPI = {}
  const player = {
    contextListsRef: { current: {} },
    current: null,
    isPlaying: false,
    nextTrack: vi.fn(),
    onTrackContext: vi.fn(),
    onTrackDouble: vi.fn(),
    onTrackPlay: vi.fn(),
    prevTrack: vi.fn(),
    togglePlay: vi.fn(),
    onDragStartStable: vi.fn(),
    onDragEndStable: vi.fn(),
  }
  const search = {
    doSearch: vi.fn(),
    keyword,
    searchErr: '',
    searchResults,
    searching: false,
    setSearchErr: vi.fn(),
    setSearchResults,
    setSearching: vi.fn(),
  }
  const explore = {
    discover: {},
    loadLxHot: vi.fn(),
    loadLxThemes: vi.fn(),
    lxHot: [],
    lxHotLoading: false,
    lxPlatform: '',
    lxRefreshing: false,
    lxThemes: [],
    lxThemesLoading: false,
    lxToplists: [],
    lxUpdatedAt: 0,
    refreshLx: vi.fn(),
    setLxPlatform,
  }
  const navigation = { nav: 'lx', detailList, setDetailList }
  const account = { startLogin: vi.fn(), statuses: {} }
  const actions = {
    setToast: vi.fn(),
    setPlaylistDialog: vi.fn(),
    setAddToPlaylistFor: vi.fn(),
    setShowShortcuts: vi.fn(),
  }
  render(
    <PlayerProviders player={player}>
      <SearchContext.Provider value={search}>
        <ExploreContext.Provider value={explore}>
          <NavigationContext.Provider value={navigation}>
            <AppActionsContext.Provider value={actions}>
              <DownloadContext.Provider value={{ downloadTracks: vi.fn() }}>
                <AccountContext.Provider value={account}>
                  <SourcePage />
                </AccountContext.Provider>
              </DownloadContext.Provider>
            </AppActionsContext.Provider>
          </NavigationContext.Provider>
        </ExploreContext.Provider>
      </SearchContext.Provider>
    </PlayerProviders>,
  )
  return { doSearch: search.doSearch, setLxPlatform, setDetailList, setSearchResults }
}

describe('SourcePage 落雪平台切换', () => {
  it('首页切平台只改平台，不触发关闭详情的转场', () => {
    const { setLxPlatform, setDetailList, setSearchResults } = renderLxPage()
    fireEvent.click(screen.getByRole('button', { name: 'QQ' }))
    expect(setLxPlatform).toHaveBeenCalledWith('tx')
    expect(setDetailList).not.toHaveBeenCalled()
    // 没有搜索词时清空结果，避免旧平台的列表残留在新平台视图里
    expect(setSearchResults).toHaveBeenCalledWith([])
  })

  it('搜索框有残留词但只在看榜单：切平台不重搜', () => {
    const { doSearch, setLxPlatform, setSearchResults } = renderLxPage({ keyword: '晴天' })
    fireEvent.click(screen.getByRole('button', { name: 'QQ' }))
    expect(setLxPlatform).toHaveBeenCalledWith('tx')
    // 残留词 ≠ 搜索态：这里必须只清结果、不发起搜索
    expect(doSearch).not.toHaveBeenCalled()
    expect(setSearchResults).toHaveBeenCalledWith([])
  })

  it('确实在看搜索结果：切平台按新平台重搜', () => {
    const { doSearch, setSearchResults } = renderLxPage({
      keyword: '晴天',
      searchResults: [{ key: 'lx:1', name: '晴天' }],
    })
    fireEvent.click(screen.getByRole('button', { name: 'QQ' }))
    expect(doSearch).toHaveBeenCalledWith('晴天', 'lx', 'tx')
    expect(setSearchResults).not.toHaveBeenCalled()
  })
})
