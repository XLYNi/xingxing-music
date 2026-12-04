import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import TrackRow from '../../src/components/TrackRow.jsx'

const track = {
  key: 'kw:1',
  title: '晴天',
  artist: '周杰伦',
  album: '叶惠美',
  duration: 269,
  image: '',
}

function renderRow(overrides = {}) {
  const props = {
    track,
    index: 2,
    active: false,
    isPlaying: false,
    onPlay: vi.fn(),
    listId: 'test',
    onRowFocus: vi.fn(),
    setSize: 10,
    ...overrides,
  }
  const view = render(
    <div role="list">
      <TrackRow {...props} />
    </div>,
  )
  return { ...view, props }
}

describe('TrackRow', () => {
  it('多选态通过行内原生按钮的 aria-label 暴露，不往 listitem 上塞不支持的 aria-selected', () => {
    const { container } = renderRow({ selectMode: true, selected: true })
    const row = screen.getByRole('listitem')
    expect(row).not.toHaveAttribute('aria-selected')
    expect(screen.getByRole('button', { name: '已选择，取消选择 晴天' })).toBeTruthy()
    expect(container.querySelector('button button')).toBeNull()
  })

  it('聚焦行内按钮会通知虚拟列表当前索引并接管 roving tabindex', () => {
    const { props } = renderRow()
    const hit = screen.getByRole('button', { name: '播放 晴天' })
    expect(hit).toHaveAttribute('tabindex', '-1')
    fireEvent.focus(hit)
    expect(hit).toHaveAttribute('tabindex', '0')
    expect(props.onRowFocus).toHaveBeenCalledWith(2)
  })

  it('点击行播放，删除按钮点击不冒泡成播放', () => {
    const { props } = renderRow({ onRemove: vi.fn(), removeLabel: '移除' })
    fireEvent.click(screen.getByRole('button', { name: '播放 晴天' }))
    expect(props.onPlay).toHaveBeenCalledWith('test', 2)
    fireEvent.click(screen.getByRole('button', { name: '移除' }))
    expect(props.onRemove).toHaveBeenCalledTimes(1)
    expect(props.onPlay).toHaveBeenCalledTimes(1)
  })
})
