import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DownloadContext } from '../../src/ui/AppContexts.jsx'
import PlayAllButtons from '../../src/components/PlayAllButtons.jsx'

describe('PlayAllButtons', () => {
  it('下载全部走 DownloadContext，不再依赖 LibraryContext', () => {
    const downloadTracks = vi.fn()
    const tracks = [{ key: 'qq:1', source: 'qq', title: '晴天' }]

    render(
      <DownloadContext.Provider value={{ downloadTracks }}>
        <PlayAllButtons tracks={tracks} onPlayAll={vi.fn()} onShuffleAll={vi.fn()} />
      </DownloadContext.Provider>,
    )

    fireEvent.click(screen.getByRole('button', { name: /下载全部/ }))
    expect(downloadTracks).toHaveBeenCalledWith(tracks)
  })
})
