import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import AppSidebar from '../../src/ui/AppSidebar.jsx'

vi.mock('../../src/components/Sidebar.jsx', () => ({
  default: (props) => (
    <aside
      data-testid="sidebar"
      data-lift={props.navLift}
      data-keyword={props.keyword}
      data-nav={props.nav}
      data-view={props.view}
      data-drag={Boolean(props.dragTrackRef)}
      data-playlists={props.myPlaylists?.length ?? 0}
      data-play-err={props.playErr}
      data-download-err={props.downloadErr}
    />
  ),
}))

describe('AppSidebar', () => {
  it('把分组 props 映射回 Sidebar 的平铺参数', () => {
    const dragTrackRef = { current: null }
    render(
      <AppSidebar
        chrome={{ navLift: 'lifted', onToast: vi.fn() }}
        search={{
          keyword: '周杰伦',
          setKeyword: vi.fn(),
          onSearch: vi.fn(),
          onClear: vi.fn(),
          searching: true,
          inputRef: { current: null },
        }}
        navigation={{ nav: 'library', view: 'main', selectNav: vi.fn() }}
        drag={{ trackRef: dragTrackRef, onDrop: vi.fn(), indexRef: { current: null } }}
        playlists={{ items: [{ id: 'p1' }, { id: 'p2' }], onAddToPlaylist: vi.fn() }}
        status={{
          statuses: {},
          toast: null,
          playErr: '播放失败',
          onRetryPlay: vi.fn(),
          downloadErr: '下载失败',
          onRetryDownload: vi.fn(),
        }}
      />,
    )

    const sidebar = screen.getByTestId('sidebar')
    expect(sidebar).toHaveAttribute('data-lift', 'lifted')
    expect(sidebar).toHaveAttribute('data-keyword', '周杰伦')
    expect(sidebar).toHaveAttribute('data-nav', 'library')
    expect(sidebar).toHaveAttribute('data-view', 'main')
    expect(sidebar).toHaveAttribute('data-drag', 'true')
    expect(sidebar).toHaveAttribute('data-playlists', '2')
    expect(sidebar).toHaveAttribute('data-play-err', '播放失败')
    expect(sidebar).toHaveAttribute('data-download-err', '下载失败')
  })
})
