import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  AppActionsContext,
  DownloadContext,
  LibraryContext,
  NavigationContext,
} from '../../src/ui/AppContexts.jsx'
import PlayerProviders from './playerProviders.jsx'
import PlaylistPage from '../../src/pages/PlaylistPage.jsx'

const confirmMock = vi.hoisted(() => vi.fn())

vi.mock('../../src/ui/ConfirmDialog.jsx', () => ({
  useConfirm: () => confirmMock,
}))

vi.mock('../../src/components/VirtualTrackList.jsx', () => ({
  default: ({ tracks, renderRow }) => (
    <div role="list">{tracks.map((track, i) => renderRow(track, i, { tabIndex: -1 }))}</div>
  ),
}))

const tracks = [
  { key: 'dup', title: '晴天', artist: '周杰伦', album: '叶惠美', duration: 269 },
  { key: 'b', title: '七里香', artist: '周杰伦', album: '七里香', duration: 299 },
  { key: 'dup', title: '晴天 (Live)', artist: '周杰伦', album: '叶惠美', duration: 270 },
]

function renderPage() {
  const removeTracksFromPlaylist = vi.fn(() => 1)
  const setToast = vi.fn()
  const player = {
    contextListsRef: { current: {} },
    current: null,
    dragIndexRef: { current: null },
    dragListIdRef: { current: '' },
    dragTrackRef: { current: null },
    isPlaying: false,
    onDragEndStable: vi.fn(),
    onDropPlaylist: vi.fn(),
    onTrackContext: vi.fn(),
    onTrackDouble: vi.fn(),
    onTrackPlay: vi.fn(),
    playAll: vi.fn(),
    shuffleAll: vi.fn(),
  }
  const library = {
    addTracksToPlaylist: vi.fn(),
    deletePlaylist: vi.fn(),
    myPlaylists: [{ id: 'p1', name: '测试歌单', isDefault: true, tracks }],
    removeTrackFromPlaylist: vi.fn(),
    removeTracksFromPlaylist,
    setPlaylistName: vi.fn(),
    setPlaylistCover: vi.fn(),
    importPlaylist: vi.fn(),
  }
  const navigation = { nav: 'playlist', detailList: null, setDetailList: vi.fn() }
  const actions = {
    setToast,
    setPlaylistDialog: vi.fn(),
    setAddToPlaylistFor: vi.fn(),
    setShowShortcuts: vi.fn(),
  }
  render(
    <PlayerProviders player={player}>
      <LibraryContext.Provider value={library}>
        <NavigationContext.Provider value={navigation}>
          <AppActionsContext.Provider value={actions}>
            <DownloadContext.Provider value={{ downloadTracks: vi.fn() }}>
              <PlaylistPage />
            </DownloadContext.Provider>
          </AppActionsContext.Provider>
        </NavigationContext.Provider>
      </LibraryContext.Provider>
    </PlayerProviders>,
  )
  return { removeTracksFromPlaylist, setToast }
}

describe('PlaylistPage', () => {
  it('重复 key 时按“每首是否命中”判断全选，不拿 Set 大小和曲目数比较', () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: '批量管理' }))
    fireEvent.click(screen.getByRole('button', { name: '全选' }))
    expect(screen.getByRole('button', { name: '取消全选' })).toBeInTheDocument()
  })

  it('移除所选时传 key 集合，不传确认前的旧下标', async () => {
    confirmMock.mockResolvedValue(true)
    const { removeTracksFromPlaylist, setToast } = renderPage()
    fireEvent.click(screen.getByRole('button', { name: '批量管理' }))
    fireEvent.click(screen.getByRole('button', { name: /未选择，选择 七里香/ }))
    fireEvent.click(screen.getByRole('button', { name: /移除所选（1）/ }))
    await waitFor(() => expect(removeTracksFromPlaylist).toHaveBeenCalledWith('p1', ['b']))
    expect(setToast).toHaveBeenCalledWith({ text: '已移除 1 首歌曲' })
  })
})
