import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  AppActionsContext,
  DownloadContext,
  ExploreContext,
  LibraryContext,
  NavigationContext,
  SearchContext,
  AccountContext,
} from '../../src/ui/AppContexts.jsx'
import PlayerProviders from './playerProviders.jsx'
import SourcePage from '../../src/pages/SourcePage.jsx'

// 只验证汽水「不感兴趣」的 toast 语义；卡片本身另有测试。
vi.mock('../../src/components/ScenarioCard.jsx', () => ({
  default: ({ label, onDislike }) => (
    <button type="button" onClick={() => onDislike?.({ mid: 'm1', artist: '测试歌手' })}>
      {label}
    </button>
  ),
}))

function renderPage(qishuiDislike) {
  const setToast = vi.fn()
  window.electronAPI = { sources: { qishui: { qishuiDislike } } }
  const player = {
    contextListsRef: { current: {} },
    current: null,
    isPlaying: false,
    nextTrack: vi.fn(),
    onTrackContext: vi.fn(),
    onTrackDouble: vi.fn(),
    onTrackPlay: vi.fn(),
    playAll: vi.fn(),
    prevTrack: vi.fn(),
    shuffleAll: vi.fn(),
    togglePlay: vi.fn(),
    onDragStartStable: vi.fn(),
    onDragEndStable: vi.fn(),
  }
  const library = {
    detailList: null,
    setDetailList: vi.fn(),
  }
  const search = {
    doSearch: vi.fn(),
    keyword: '',
    searchErr: '',
    searchResults: [],
    searching: false,
    setSearchErr: vi.fn(),
    setSearchResults: vi.fn(),
    setSearching: vi.fn(),
  }
  const explore = {
    discover: {},
    keyword: '',
    loadLxHot: vi.fn(),
    loadLxThemes: vi.fn(),
    lxHot: [],
    lxHotLoading: false,
    lxPlatform: '',
    lxThemes: [],
    lxThemesLoading: false,
    lxToplists: [],
    setLxPlatform: vi.fn(),
  }
  const navigation = { nav: 'qishui' }
  const account = {
    startLogin: vi.fn(),
    statuses: { qishui: { loggedIn: true, ready: true } },
  }
  const actions = {
    setToast,
    setPlaylistDialog: vi.fn(),
    setAddToPlaylistFor: vi.fn(),
    setShowShortcuts: vi.fn(),
  }
  render(
    <PlayerProviders player={player}>
      <LibraryContext.Provider value={library}>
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
      </LibraryContext.Provider>
    </PlayerProviders>,
  )
  return { setToast }
}

describe('SourcePage 汽水不感兴趣', () => {
  it('接口成功时提示已减少此类推荐', async () => {
    const qishuiDislike = vi.fn().mockResolvedValue({ ok: true })
    const { setToast } = renderPage(qishuiDislike)
    fireEvent.click(screen.getByRole('button', { name: '推荐流 · 汽水官方' }))
    await waitFor(() => expect(setToast).toHaveBeenCalledWith({ text: '已减少此类推荐' }))
    expect(qishuiDislike).toHaveBeenCalledWith('m1')
  })

  it('接口拒绝时提示重试，不把失败说成成功', async () => {
    const qishuiDislike = vi.fn().mockRejectedValue(new Error('network'))
    const { setToast } = renderPage(qishuiDislike)
    fireEvent.click(screen.getByRole('button', { name: '推荐流 · 汽水官方' }))
    await waitFor(() => expect(setToast).toHaveBeenCalledWith({ text: '操作失败，请重试' }))
  })
})
