import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  AppActionsContext,
  DownloadContext,
  HistoryContext,
  NavigationContext,
} from '../../src/ui/AppContexts.jsx'
import PlayerProviders from './playerProviders.jsx'
import HistoryPage from '../../src/pages/HistoryPage.jsx'

const confirmMock = vi.hoisted(() => vi.fn())

vi.mock('../../src/ui/ConfirmDialog.jsx', () => ({
  useConfirm: () => confirmMock,
}))

vi.mock('../../src/components/TrackRow.jsx', () => ({
  default: ({ track }) => <div role="listitem">{track.title}</div>,
}))

describe('HistoryPage', () => {
  it('从 HistoryContext 取最近播放，确认后清空并提示', async () => {
    confirmMock.mockResolvedValue(true)
    const setHistory = vi.fn()
    const setToast = vi.fn()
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
    const history = [{ key: 'local:a', title: '晴天', artist: '周杰伦', album: '叶惠美', duration: 269 }]

    render(
      <PlayerProviders player={player}>
        <HistoryContext.Provider value={{ history, setHistory, clearPlaybackHistory: vi.fn() }}>
          <NavigationContext.Provider value={{ focusSearch: vi.fn() }}>
            <AppActionsContext.Provider
              value={{
                setToast,
                setPlaylistDialog: vi.fn(),
                setAddToPlaylistFor: vi.fn(),
                setShowShortcuts: vi.fn(),
              }}
            >
              <DownloadContext.Provider value={{ downloadTracks: vi.fn() }}>
                <HistoryPage />
              </DownloadContext.Provider>
            </AppActionsContext.Provider>
          </NavigationContext.Provider>
        </HistoryContext.Provider>
      </PlayerProviders>,
    )

    expect(screen.getByText('最近播放')).toBeInTheDocument()
    expect(screen.getByRole('listitem')).toHaveTextContent('晴天')

    fireEvent.click(screen.getByRole('button', { name: '清空历史' }))

    await waitFor(() => expect(setHistory).toHaveBeenCalledWith([]))
    expect(setToast).toHaveBeenCalledWith({ text: '已清空播放历史' })
  })
})
