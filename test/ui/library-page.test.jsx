import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DownloadContext, LibraryContext } from '../../src/ui/AppContexts.jsx'
import PlayerProviders from './playerProviders.jsx'
import LibraryPage from '../../src/pages/LibraryPage.jsx'

// 只验证页面把“哪一行”的稳定 key 交给删除函数；虚拟列表本身另有测试。
vi.mock('../../src/components/VirtualTrackList.jsx', () => ({
  default: ({ tracks, renderRow }) => (
    <div role="list">{tracks.map((track, i) => renderRow(track, i, { tabIndex: -1 }))}</div>
  ),
}))

const tracks = [
  {
    key: 'local:C:\\Music\\晴天.flac',
    title: '晴天',
    artist: '周杰伦',
    album: '叶惠美',
    duration: 269,
    path: 'C:\\Music\\晴天.flac',
  },
  {
    key: 'local:C:\\Music\\七里香.flac',
    title: '七里香',
    artist: '周杰伦',
    album: '七里香',
    duration: 299,
    path: 'C:\\Music\\七里香.flac',
  },
]

function renderPage() {
  const removeFromLibrary = vi.fn()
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
  const library = {
    localLibrary: tracks,
    dedupeLibrary: vi.fn(),
    importTracks: vi.fn(),
    removeFromLibrary,
  }
  render(
    <PlayerProviders player={player}>
      <LibraryContext.Provider value={library}>
        <DownloadContext.Provider value={{ downloadTracks: vi.fn() }}>
          <LibraryPage />
        </DownloadContext.Provider>
      </LibraryContext.Provider>
    </PlayerProviders>,
  )
  return { removeFromLibrary }
}

describe('LibraryPage', () => {
  it('删除第二行时传第二首的稳定 key，而不是渲染下标', () => {
    const { removeFromLibrary } = renderPage()
    const removeButtons = screen.getAllByRole('button', { name: '从曲库移除' })
    expect(removeButtons).toHaveLength(2)
    fireEvent.click(removeButtons[1])
    expect(removeFromLibrary).toHaveBeenCalledTimes(1)
    expect(removeFromLibrary).toHaveBeenCalledWith('local:C:\\Music\\七里香.flac')
  })

  it('搜索过滤后删除仍按曲目 key，不把过滤后的下标当原数组下标', () => {
    const { removeFromLibrary } = renderPage()
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索本地曲库' }), {
      target: { value: '七里香' },
    })
    const removeButtons = screen.getAllByRole('button', { name: '从曲库移除' })
    expect(removeButtons).toHaveLength(1)
    fireEvent.click(removeButtons[0])
    expect(removeFromLibrary).toHaveBeenCalledWith('local:C:\\Music\\七里香.flac')
  })
})
