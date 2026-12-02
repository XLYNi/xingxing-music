import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import useDownloadsDomain from '../../src/hooks/useDownloadsDomain.js'
import useDownloads from '../../src/hooks/useDownloads.js'
import useDownloadContextValue from '../../src/hooks/useDownloadContextValue.js'

vi.mock('../../src/hooks/useDownloads.js', () => ({ default: vi.fn() }))
vi.mock('../../src/hooks/useDownloadContextValue.js', () => ({ default: vi.fn() }))

describe('useDownloadsDomain', () => {
  it('把播放内核的 enqueueTracks 直接注入下载域，而不是留一个未接线的 ref', () => {
    const downloads = {
      downloads: [],
      downloadsLoading: false,
      refreshDownloads: vi.fn(),
      downloading: new Set(),
      downloadProgress: new Map(),
      downloadTasks: new Map(),
      downloadTrack: vi.fn(),
      downloadTracks: vi.fn(),
      cancelDownload: vi.fn(),
      downloadsTracks: [],
      downloadErr: '',
      retryDownload: vi.fn(),
    }
    const downloadContextValue = { downloads: [] }
    useDownloads.mockReturnValue(downloads)
    useDownloadContextValue.mockReturnValue(downloadContextValue)

    const appendToQueue = vi.fn()
    const { result } = renderHook(() =>
      useDownloadsDomain({
        audioQuality: { qq: 'high' },
        localLibraryRef: { current: [] },
        localLibraryLoadedRef: { current: true },
        persistLocalLibrary: vi.fn(),
        setToast: vi.fn(),
        appendToQueue,
      }),
    )

    expect(useDownloads).toHaveBeenCalledWith(
      expect.objectContaining({
        appendToQueue,
      }),
    )
    expect(useDownloads.mock.calls[0][0]).not.toHaveProperty('appendToQueueRef')
    expect(result.current.downloadContextValue).toBe(downloadContextValue)
  })
})
