import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import LxHomeSection from '../../src/pages/LxHomeSection.jsx'

/** 造一首可被 TrackRow 渲染的最小在线曲目 */
function makeTracks(count) {
  return Array.from({ length: count }, (_, i) => ({
    key: `wy:${i + 1}`,
    title: `曲目 ${i + 1}`,
    artist: '歌手',
    platform: 'wy',
    source: 'lx',
    image: '',
  }))
}

function renderSection({ hotTracks = makeTracks(120) } = {}) {
  const props = {
    shownBoards: [],
    lxBoardCards: [],
    lxToplists: [],
    lxUpdatedAt: Date.now(),
    lxRefreshing: false,
    refreshLx: vi.fn(),
    lxPlatform: null,
    lxThemes: [],
    lxThemesLoading: false,
    loadLxThemes: vi.fn(),
    shownThemes: [],
    lxThemeCards: [],
    lxHot: hotTracks,
    hotTracks,
    lxHotLoading: false,
    loadLxHot: vi.fn(),
    current: null,
    isPlaying: false,
    onTrackPlay: vi.fn(),
    onTrackContext: vi.fn(),
    onTrackDouble: vi.fn(),
    onDragStartStable: vi.fn(),
    onDragEndStable: vi.fn(),
  }
  render(<LxHomeSection {...props} />)
  return props
}

describe('落雪热度推荐分批上屏', () => {
  it('首屏只挂一屏行数，其余靠「加载更多」追加', () => {
    renderSection({ hotTracks: makeTracks(120) })

    expect(screen.getAllByRole('listitem')).toHaveLength(24)
    const more = screen.getByRole('button', { name: /加载更多（剩 96 首）/ })
    fireEvent.click(more)
    expect(screen.getAllByRole('listitem')).toHaveLength(84)
    expect(screen.getByRole('button', { name: /加载更多（剩 36 首）/ })).toBeTruthy()
  })

  it('全部上屏后按钮消失', () => {
    renderSection({ hotTracks: makeTracks(30) })

    expect(screen.getAllByRole('listitem')).toHaveLength(24)
    fireEvent.click(screen.getByRole('button', { name: /加载更多/ }))
    expect(screen.getAllByRole('listitem')).toHaveLength(30)
    expect(screen.queryByRole('button', { name: /加载更多/ })).toBeNull()
  })

  it('切平台导致列表换新数组时回到第一批', () => {
    const first = makeTracks(120)
    const { rerender } = render(
      <LxHomeSection
        shownBoards={[]}
        lxBoardCards={[]}
        lxToplists={[]}
        lxUpdatedAt={0}
        lxRefreshing={false}
        refreshLx={vi.fn()}
        lxPlatform={null}
        lxThemes={[]}
        lxThemesLoading={false}
        loadLxThemes={vi.fn()}
        shownThemes={[]}
        lxThemeCards={[]}
        lxHot={first}
        hotTracks={first}
        lxHotLoading={false}
        loadLxHot={vi.fn()}
        current={null}
        isPlaying={false}
        onTrackPlay={vi.fn()}
        onTrackContext={vi.fn()}
        onTrackDouble={vi.fn()}
        onDragStartStable={vi.fn()}
        onDragEndStable={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /加载更多/ }))
    expect(screen.getAllByRole('listitem')).toHaveLength(84)

    const next = makeTracks(60)
    rerender(
      <LxHomeSection
        shownBoards={[]}
        lxBoardCards={[]}
        lxToplists={[]}
        lxUpdatedAt={0}
        lxRefreshing={false}
        refreshLx={vi.fn()}
        lxPlatform="wy"
        lxThemes={[]}
        lxThemesLoading={false}
        loadLxThemes={vi.fn()}
        shownThemes={[]}
        lxThemeCards={[]}
        lxHot={next}
        hotTracks={next}
        lxHotLoading={false}
        loadLxHot={vi.fn()}
        current={null}
        isPlaying={false}
        onTrackPlay={vi.fn()}
        onTrackContext={vi.fn()}
        onTrackDouble={vi.fn()}
        onDragStartStable={vi.fn()}
        onDragEndStable={vi.fn()}
      />,
    )
    expect(screen.getAllByRole('listitem')).toHaveLength(24)
  })
})
