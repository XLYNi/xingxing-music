import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SearchContext } from '../../src/ui/AppContexts.jsx'
import PlayerProviders from './playerProviders.jsx'
import SearchPage from '../../src/pages/SearchPage.jsx'

vi.mock('../../src/components/PlayAllButtons.jsx', () => ({
  default: () => null,
}))

vi.mock('../../src/components/VirtualTrackList.jsx', () => ({
  default: ({ tracks }) => (
    <div>
      {tracks.map((track) => (
        <div key={track.key}>{track.title}</div>
      ))}
    </div>
  ),
}))

describe('SearchPage', () => {
  it('只从 SearchContext 读取结果与历史，不再依赖 LibraryContext', () => {
    const runSearchFromHistory = vi.fn()
    const clearSearchHistory = vi.fn()
    const player = {
      current: null,
      isPlaying: false,
      onTrackContext: vi.fn(),
      onTrackDouble: vi.fn(),
      onTrackPlay: vi.fn(),
      playAll: vi.fn(),
      shuffleAll: vi.fn(),
      onDragStartStable: vi.fn(),
      onDragEndStable: vi.fn(),
    }
    const search = {
      allFilter: '',
      clearSearchHistory,
      doSearch: vi.fn(),
      keyword: '晴天',
      loadMoreSearch: vi.fn(),
      runSearchFromHistory,
      searchErr: '',
      searchHasMore: false,
      searchHistory: ['晴天'],
      searchNotice: '',
      searchResults: [],
      searchRows: [
        { key: 'qq:1', title: '晴天' },
        { key: 'netease:2', title: '七里香' },
      ],
      searchSort: 'default',
      searchSources: ['qq', 'netease'],
      searching: false,
      searchingMore: false,
      setAllFilter: vi.fn(),
      setSearchErr: vi.fn(),
      setSearchResults: vi.fn(),
      setSearchSort: vi.fn(),
      setSearching: vi.fn(),
    }

    render(
      <PlayerProviders player={player}>
        <SearchContext.Provider value={search}>
          <SearchPage />
        </SearchContext.Provider>
      </PlayerProviders>,
    )

    expect(screen.getByText('全源搜索 · 共 2 首')).toBeInTheDocument()
    expect(screen.getAllByText('晴天').length).toBeGreaterThan(0)
    expect(screen.getByText('七里香')).toBeInTheDocument()

    fireEvent.click(screen.getByTitle('搜索「晴天」'))
    expect(runSearchFromHistory).toHaveBeenCalledWith('晴天')

    fireEvent.click(screen.getByTitle('清空搜索历史'))
    expect(clearSearchHistory).toHaveBeenCalled()
  })
})
