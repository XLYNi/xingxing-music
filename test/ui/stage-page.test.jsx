import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { LyricsContext, PlayerActionsContext, PlayerStateContext } from '../../src/ui/AppContexts.jsx'
import StagePage from '../../src/pages/StagePage.jsx'

vi.mock('../../src/ui/discSpin.js', () => ({
  createDiscSpin: () => ({ setPlaying: vi.fn(), stop: vi.fn() }),
}))

const lyrics = [
  { time: 0, text: '第一句', trans: 'first line' },
  { time: 5, text: '第二句' },
]

function renderStage({
  current = { source: 'qq', title: '歌名', artist: '歌手' },
  isPlaying = true,
  meta = { title: '歌名', artist: '歌手', image: '' },
  lyricOffset = 0,
  lyricOverride = null,
  currentLyricIndex = 0,
  lines = lyrics,
} = {}) {
  const audioRef = { current: { currentTime: 0 } }
  const actions = {
    closeStage: vi.fn(),
    setCurrentTime: vi.fn(),
    setLyricCandidates: vi.fn(),
    setLyricMsg: vi.fn(),
    setLyricSearchKw: vi.fn(),
    setShowLyricDialog: vi.fn(),
  }
  render(
    <PlayerStateContext.Provider
      value={{
        audioRef,
        current,
        isPlaying,
        meta,
      }}
    >
      <PlayerActionsContext.Provider value={actions}>
        <LyricsContext.Provider
          value={{
            currentLyricIndex,
            lyricOffset,
            lyricOverride,
            lyricRef: { current: null },
            lyrics: lines,
          }}
        >
          <StagePage />
        </LyricsContext.Provider>
      </PlayerActionsContext.Provider>
    </PlayerStateContext.Provider>,
  )
  return { actions, audioRef }
}

describe('StagePage', () => {
  it('无当前曲目时显示尚未播放、未知歌词与占位封面', () => {
    renderStage({ current: null, meta: { title: '', artist: '', image: '' }, lines: [] })
    expect(screen.getByText('尚未播放')).toBeInTheDocument()
    expect(screen.getByText('暂无歌词')).toBeInTheDocument()
    expect(screen.getByText('尚未播放')).toBeInTheDocument()
  })

  it('渲染平台徽章、播放态、标题歌手与当前歌词高亮', () => {
    renderStage({ currentLyricIndex: 1 })
    expect(screen.getByText('QQ 音乐')).toBeInTheDocument()
    expect(screen.getByText('正在播放')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '歌名' })).toBeInTheDocument()
    expect(screen.getByText('歌手')).toBeInTheDocument()
    const active = screen.getByRole('button', { name: /第二句/ })
    expect(active).toHaveAttribute('aria-current', 'true')
    expect(active).toHaveAttribute('tabindex', '-1')
    expect(screen.getByText('第一句')).toBeInTheDocument()
    expect(screen.getByText('first line')).toBeInTheDocument()
  })

  it('点击歌词行跳转到抵消偏移后的时间', () => {
    const { actions, audioRef } = renderStage({ lyricOffset: 2 })
    fireEvent.click(screen.getByRole('button', { name: /第二句/ }))
    expect(audioRef.current.currentTime).toBe(3)
    expect(actions.setCurrentTime).toHaveBeenCalledWith(3)
  })

  it('方向键在歌词间移动 roving tabindex 与焦点', () => {
    renderStage()
    const first = screen.getByRole('button', { name: /第一句/ })
    const second = screen.getByRole('button', { name: /第二句/ })
    first.focus()
    fireEvent.keyDown(first, { key: 'ArrowDown' })
    expect(second).toHaveFocus()
    expect(second).toHaveAttribute('tabindex', '0')
    expect(first).toHaveAttribute('tabindex', '-1')
  })

  it('换歌词带当前曲目搜索词并清空候选', () => {
    const { actions } = renderStage({ current: { source: 'netease', title: '夜曲', artist: '周杰伦' } })
    fireEvent.click(screen.getByRole('button', { name: '换歌词' }))
    expect(actions.setLyricMsg).toHaveBeenCalledWith('')
    expect(actions.setLyricSearchKw).toHaveBeenCalledWith('夜曲 周杰伦')
    expect(actions.setLyricCandidates).toHaveBeenCalledWith([])
    expect(actions.setShowLyricDialog).toHaveBeenCalledWith(true)
  })

  it('收起按钮与手动歌词标记可见', () => {
    const { actions } = renderStage({ lyricOverride: { label: '本地歌词' } })
    fireEvent.click(screen.getByRole('button', { name: /收起/ }))
    expect(actions.closeStage).toHaveBeenCalled()
    expect(screen.getByText('手动')).toHaveAttribute('title', '本地歌词')
  })
})
