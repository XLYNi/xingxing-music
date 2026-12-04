import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AccountContext, AppActionsContext, LibraryContext } from '../../src/ui/AppContexts.jsx'
import AccountPage from '../../src/pages/AccountPage.jsx'

const { confirm } = vi.hoisted(() => ({ confirm: vi.fn() }))
vi.mock('../../src/ui/ConfirmDialog.jsx', () => ({ useConfirm: () => confirm }))

const tracks = [
  { mid: 'm1', title: '第一首', artist: '甲', image: 'https://img/1.jpg' },
  { mid: 'm2', title: '第二首', artist: '乙', image: 'https://img/2.jpg' },
]

function setElectron(overrides = {}) {
  const api = {
    openAudioFiles: () => [],
    qqFavorite: vi.fn(async () => ({ ok: true, list: tracks, total: tracks.length })),
    neteaseFavorite: vi.fn(async () => ({ ok: true, list: tracks, total: tracks.length })),
    qishuiLiked: vi.fn(async () => ({ ok: true, list: tracks, total: tracks.length })),
    ...overrides,
  }
  window.electronAPI = api
  return api
}

function renderPage({
  statuses = {
    qq: { loggedIn: true, label: '绿钻' },
    netease: { loggedIn: false },
    qishui: { unknown: true },
  },
  startLogin = vi.fn(),
  doLogout = vi.fn(async () => ({ ok: true })),
  importPlaylist = vi.fn(),
  setToast = vi.fn(),
} = {}) {
  render(
    <AccountContext.Provider value={{ statuses, startLogin, doLogout }}>
      <LibraryContext.Provider value={{ importPlaylist }}>
        <AppActionsContext.Provider value={{ setToast }}>
          <AccountPage />
        </AppActionsContext.Provider>
      </LibraryContext.Provider>
    </AccountContext.Provider>,
  )
  return { startLogin, doLogout, importPlaylist, setToast }
}

describe('AccountPage', () => {
  it('渲染三平台登录态：已登录、未登录、登录态未知', () => {
    setElectron()
    renderPage()
    expect(screen.getByText('已登录 · 绿钻')).toBeInTheDocument()
    expect(screen.getByText('未登录')).toBeInTheDocument()
    expect(screen.getByText('登录态未知（网络不可用）')).toBeInTheDocument()
  })

  it('扫码登录传平台标识，退出登录确认后调用并处理失败', async () => {
    confirm.mockResolvedValue(true)
    setElectron()
    const doLogout = vi.fn(async () => ({ ok: false, msg: '平台拒绝' }))
    const { startLogin, setToast } = renderPage({ doLogout })
    fireEvent.click(screen.getAllByRole('button', { name: '扫码登录' })[0])
    expect(startLogin).toHaveBeenCalledWith('netease')
    fireEvent.click(screen.getByRole('button', { name: '退出' }))
    await waitFor(() => expect(doLogout).toHaveBeenCalledWith('qq'))
    expect(setToast).toHaveBeenCalledWith({ text: '平台拒绝' })
  })

  it('QQ 收藏同步按平台标识转换并生成新歌单', async () => {
    setElectron()
    const { importPlaylist, setToast } = renderPage()
    fireEvent.click(screen.getByRole('button', { name: '同步QQ 音乐' }))
    await waitFor(() => expect(importPlaylist).toHaveBeenCalled())
    const playlist = importPlaylist.mock.calls[0][0]
    expect(playlist.name).toBe('QQ 音乐 · 我喜欢')
    expect(playlist.tracks.map((t) => t.key)).toEqual(['qq:m1', 'qq:m2'])
    expect(setToast).toHaveBeenCalledWith({ text: '已同步 2 首到新歌单' })
  })

  it('网易云同步失败时提示平台原因，不建歌单', async () => {
    setElectron({ neteaseFavorite: vi.fn(async () => ({ ok: false, msg: '未登录' })) })
    const { importPlaylist, setToast } = renderPage()
    fireEvent.click(screen.getByRole('button', { name: '同步网易云音乐' }))
    await waitFor(() => expect(setToast).toHaveBeenCalledWith({ text: '未登录' }))
    expect(importPlaylist).not.toHaveBeenCalled()
  })

  it('汽水喜欢为空时提示没有可同步歌曲', async () => {
    setElectron({ qishuiLiked: vi.fn(async () => ({ ok: true, list: [] })) })
    const { importPlaylist, setToast } = renderPage()
    fireEvent.click(screen.getByRole('button', { name: '同步汽水音乐' }))
    await waitFor(() =>
      expect(setToast).toHaveBeenCalledWith({ text: '汽水音乐「我喜欢」里没有可同步的歌曲' }),
    )
    expect(importPlaylist).not.toHaveBeenCalled()
  })

  it('同步抛异常时把错误文本带进提示', async () => {
    setElectron({ qishuiLiked: vi.fn(async () => Promise.reject(new Error('网络断开'))) })
    const { setToast } = renderPage()
    fireEvent.click(screen.getByRole('button', { name: '同步汽水音乐' }))
    await waitFor(() => expect(setToast).toHaveBeenCalledWith({ text: '同步失败：网络断开' }))
  })
})
