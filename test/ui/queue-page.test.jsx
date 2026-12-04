import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { AppActionsContext } from '../../src/ui/AppContexts.jsx'
import PlayerProviders from './playerProviders.jsx'
import QueuePage from '../../src/pages/QueuePage.jsx'

vi.mock('../../src/components/VirtualTrackList.jsx', () => ({
  default: ({ tracks, renderRow }) => (
    <div role="list">
      {tracks.map((track, i) => renderRow(track, i, { tabIndex: i === 0 ? 0 : -1, onNavigate: vi.fn() }))}
    </div>
  ),
}))

const { confirm } = vi.hoisted(() => ({ confirm: vi.fn() }))
vi.mock('../../src/ui/ConfirmDialog.jsx', () => ({ useConfirm: () => confirm }))

const tracks = [
  { key: 'qq:a', title: '第一首', artist: '歌手' },
  { key: 'qq:b', title: '第二首', artist: '歌手' },
]

function Harness({
  initialMode = false,
  initialSelected = [],
  playlist = tracks,
  actions = {},
  onAddToPlaylist = vi.fn(),
}) {
  const [queueSelectMode, setQueueSelectMode] = useState(initialMode)
  const [queueSelected, setQueueSelected] = useState(() => new Set(initialSelected))
  const player = {
    current: tracks[0],
    isPlaying: false,
    playlist,
    queueSelectMode,
    queueSelected,
    setQueueSelectMode,
    setQueueSelected,
    toggleQueueSelect: (/** @type {number} */ i) =>
      setQueueSelected((prev) => {
        const next = new Set(prev)
        if (next.has(i)) next.delete(i)
        else next.add(i)
        return next
      }),
    clearQueue: vi.fn(),
    confirmRemoveFromQueue: vi.fn(),
    onDragEndStable: vi.fn(),
    onDragStartStable: vi.fn(),
    onDropQueue: vi.fn(),
    onTrackContext: vi.fn(),
    onTrackDouble: vi.fn(),
    onTrackPlay: vi.fn(),
    removeSelectedFromQueue: vi.fn(),
    ...actions,
  }
  const setAddToPlaylistFor = onAddToPlaylist
  return (
    <PlayerProviders player={player}>
      <AppActionsContext.Provider value={{ setAddToPlaylistFor }}>
        <QueuePage />
      </AppActionsContext.Provider>
    </PlayerProviders>
  )
}

describe('QueuePage', () => {
  it('批量选择后按实例下标删除所选，而不是按曲目 key 一起删', async () => {
    confirm.mockResolvedValue(true)
    const removeSelectedFromQueue = vi.fn()
    render(<Harness actions={{ removeSelectedFromQueue }} />)
    fireEvent.click(screen.getByRole('button', { name: '批量管理' }))
    fireEvent.click(screen.getByRole('listitem', { name: '未选择，选择 第二首' }))
    fireEvent.click(screen.getByRole('button', { name: /删除所选/ }))
    await Promise.resolve()
    expect(removeSelectedFromQueue).toHaveBeenCalledWith([1])
  })

  it('选择后存成歌单只带选中的曲目，并退出管理模式', () => {
    const addToPlaylist = vi.fn()
    render(<Harness onAddToPlaylist={addToPlaylist} />)
    fireEvent.click(screen.getByRole('button', { name: '批量管理' }))
    fireEvent.click(screen.getByRole('listitem', { name: '未选择，选择 第一首' }))
    fireEvent.click(screen.getByRole('button', { name: '存成歌单' }))
    expect(addToPlaylist).toHaveBeenCalledWith([tracks[0]])
    expect(screen.queryByRole('button', { name: '退出管理' })).not.toBeInTheDocument()
  })

  it('全选后取消全选，按钮文案跟随选择状态', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: '批量管理' }))
    fireEvent.click(screen.getByRole('button', { name: '全选' }))
    expect(screen.getByRole('button', { name: '取消全选' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '删除所选 (2)' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: '取消全选' }))
    expect(screen.getByRole('button', { name: '全选' })).toBeInTheDocument()
  })

  it('清空队列要确认，取消时不清空', async () => {
    confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    const clearQueue = vi.fn()
    render(<Harness actions={{ clearQueue }} />)
    fireEvent.click(screen.getByRole('button', { name: '清空队列' }))
    await Promise.resolve()
    expect(clearQueue).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '清空队列' }))
    await Promise.resolve()
    expect(clearQueue).toHaveBeenCalledTimes(1)
  })

  it('空队列显示空态，不渲染批量按钮', () => {
    render(<Harness playlist={[]} />)
    expect(screen.getByText('队列是空的')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '批量管理' })).not.toBeInTheDocument()
  })
})
