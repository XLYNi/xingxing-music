import { fireEvent, render, screen } from '@testing-library/react'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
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

/** 滚到页面底部：真正滚动的是 .lx-home，内层 .track-list 只铺行 */
function scrollToEnd() {
  const home = screen.getByRole('list', { name: '歌曲列表' }).closest('.lx-home')
  if (!home) throw new Error('找不到 .lx-home 滚动容器')
  fireEvent.scroll(home, { target: { scrollTop: 600 } })
}

describe('落雪热度推荐分批上屏', () => {
  // jsdom 里 scrollHeight / clientHeight 恒为 0，会让「内容不足一屏就补一次」的兜底逻辑
  // 在挂载时直接触发，把分批行为测没。固定成可滚动的高矮，让断言只反映滚动触发的追加。
  beforeAll(() => {
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => 1000 })
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 400 })
  })
  afterAll(() => {
    // @ts-expect-error 删掉自定义 getter，恢复 jsdom 默认行为
    delete HTMLElement.prototype.scrollHeight
    // @ts-expect-error 同上
    delete HTMLElement.prototype.clientHeight
  })

  it('首屏只挂一屏行数，滚到底再追加一批', () => {
    renderSection({ hotTracks: makeTracks(120) })

    expect(screen.getAllByRole('listitem')).toHaveLength(24)
    scrollToEnd()
    expect(screen.getAllByRole('listitem')).toHaveLength(84)
    scrollToEnd()
    expect(screen.getAllByRole('listitem')).toHaveLength(120)
  })

  it('全部上屏后继续滚动不再追加', () => {
    renderSection({ hotTracks: makeTracks(30) })

    expect(screen.getAllByRole('listitem')).toHaveLength(24)
    scrollToEnd()
    expect(screen.getAllByRole('listitem')).toHaveLength(30)
    scrollToEnd()
    expect(screen.getAllByRole('listitem')).toHaveLength(30)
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

    scrollToEnd()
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
