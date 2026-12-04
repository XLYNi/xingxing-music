import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  AppActionsContext,
  DownloadContext,
  LibraryContext,
  NavigationContext,
} from '../../src/ui/AppContexts.jsx'
import PlayerProviders from './playerProviders.jsx'
import DownloadsPage from '../../src/pages/DownloadsPage.jsx'

vi.mock('../../src/components/VirtualTrackList.jsx', () => ({
  default: ({ tracks, renderRow }) => (
    <div role="list">
      {tracks.map((track, i) => renderRow(track, i, { tabIndex: i === 0 ? 0 : -1, setSize: tracks.length }))}
    </div>
  ),
}))

const { confirm } = vi.hoisted(() => ({ confirm: vi.fn() }))
vi.mock('../../src/ui/ConfirmDialog.jsx', () => ({ useConfirm: () => confirm }))

const files = [
  { path: 'C:\\Music\\a.mp3', name: 'a.mp3', size: 2 * 1024 * 1024, mtime: 1700000000000 },
  { path: 'C:\\Music\\b.flac', name: 'b.flac', size: 3 * 1024 * 1024, mtime: 1700000000001 },
]

function setElectron(overrides = {}) {
  const api = {
    openAudioFiles: () => [],
    deleteDownload: vi.fn(async () => ({ ok: true })),
    revealInFolder: vi.fn(),
    openDownloadsDir: vi.fn(),
    ...overrides,
  }
  window.electronAPI = api
  return api
}

function renderPage({
  downloads = files,
  downloadsLoading = false,
  downloadTasks = new Map(),
  downloadsTracks = [],
  removeLocalTracksByKeys = vi.fn(),
  refreshDownloads = vi.fn(),
  setToast = vi.fn(),
  selectNav = vi.fn(),
  setView = vi.fn(),
  playFromList = vi.fn(),
} = {}) {
  const player = {
    playAll: vi.fn(),
    playFromList,
    shuffleAll: vi.fn(),
  }
  render(
    <PlayerProviders player={player}>
      <DownloadContext.Provider
        value={{
          downloads,
          downloadsLoading,
          downloadTasks,
          cancelDownload: vi.fn(),
          downloadsTracks,
          refreshDownloads,
          downloadTracks: vi.fn(),
        }}
      >
        <LibraryContext.Provider value={{ removeLocalTracksByKeys }}>
          <NavigationContext.Provider value={{ selectNav, setView }}>
            <AppActionsContext.Provider value={{ setToast }}>
              <DownloadsPage />
            </AppActionsContext.Provider>
          </NavigationContext.Provider>
        </LibraryContext.Provider>
      </DownloadContext.Provider>
    </PlayerProviders>,
  )
  return { refreshDownloads, setToast, selectNav, setView, playFromList, removeLocalTracksByKeys }
}

describe('DownloadsPage', () => {
  it('渲染总大小、进行中任务与排队/进度状态', () => {
    setElectron()
    const tasks = new Map([
      ['t1', { id: 't1', title: '正在下', artist: '歌手', state: 'queued', progress: 0 }],
      ['t2', { id: 't2', title: '下到一半', artist: '', state: 'running', progress: 50 }],
    ])
    renderPage({ downloadTasks: tasks })
    expect(screen.getByText(/2 个已下载文件 · 5.0 MB/)).toBeInTheDocument()
    expect(screen.getByText('排队中')).toBeInTheDocument()
    expect(screen.getByText('50%')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: '进行中的下载' })).toBeInTheDocument()
  })

  it('点击行播放全部下载曲目，并带上替换队列标记', () => {
    setElectron()
    const downloadsTracks = [{ key: 'local:C:\\Music\\a.mp3', title: 'a' }]
    const { playFromList } = renderPage({ downloadsTracks })
    fireEvent.click(screen.getByRole('listitem', { name: '播放 a.mp3' }))
    expect(playFromList).toHaveBeenCalledWith(downloadsTracks, 0, { replaceQueue: true })
  })

  it('批量选择后删除文件，按路径一次清曲库并刷新列表', async () => {
    confirm.mockResolvedValue(true)
    const api = setElectron()
    const removeLocalTracksByKeys = vi.fn()
    const refreshDownloads = vi.fn()
    const setToast = vi.fn()
    renderPage({ removeLocalTracksByKeys, refreshDownloads, setToast })
    fireEvent.click(screen.getByRole('button', { name: '批量管理' }))
    fireEvent.click(screen.getByRole('checkbox', { name: '选择 a.mp3' }))
    fireEvent.click(screen.getByRole('button', { name: /删除所选/ }))
    await waitFor(() => expect(api.deleteDownload).toHaveBeenCalledWith('C:\\Music\\a.mp3'))
    expect(removeLocalTracksByKeys).toHaveBeenCalledWith(['local:C:\\Music\\a.mp3'])
    expect(refreshDownloads).toHaveBeenCalledTimes(1)
    expect(setToast).toHaveBeenCalledWith({ text: '已删除 1 个下载文件' })
  })

  it('单文件删除失败时保留曲库并提示原因', async () => {
    confirm.mockResolvedValue(true)
    setElectron({ deleteDownload: vi.fn(async () => ({ ok: false, msg: '文件被占用' })) })
    const removeLocalTracksByKeys = vi.fn()
    const setToast = vi.fn()
    renderPage({ removeLocalTracksByKeys, setToast })
    fireEvent.click(screen.getAllByRole('button', { name: '删除文件' })[0])
    await waitFor(() => expect(setToast).toHaveBeenCalledWith({ text: '文件被占用' }))
    expect(removeLocalTracksByKeys).not.toHaveBeenCalled()
  })

  it('空列表显示空态并可跳去搜索', () => {
    setElectron()
    const { selectNav } = renderPage({ downloads: [] })
    expect(screen.getByText('还没有下载')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '⌕ 去搜索歌曲' }))
    expect(selectNav).toHaveBeenCalledWith('lx')
  })
})
