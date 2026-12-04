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
  it('多选态通过 aria-label 暴露，不往 listitem 上塞不支持的 aria-selected', () => {
    const { container } = renderRow({ selectMode: true, selected: true })
    const row = screen.getByRole('listitem')
    expect(row).not.toHaveAttribute('aria-selected')
    expect(row).toHaveAttribute('aria-label', '已选择，取消选择 晴天')
    expect(container.querySelector('button button')).toBeNull()
  })

  it('聚焦行会通知虚拟列表当前索引并接管 roving tabindex', () => {
    const { props } = renderRow()
    const row = screen.getByRole('listitem')
    expect(row).toHaveAttribute('tabindex', '-1')
    fireEvent.focus(row)
    expect(row).toHaveAttribute('tabindex', '0')
    expect(props.onRowFocus).toHaveBeenCalledWith(2)
  })

  it('回车播放当前行，删除按钮点击不冒泡成播放', () => {
    const { props } = renderRow({ onRemove: vi.fn(), removeLabel: '移除' })
    const row = screen.getByRole('listitem')
    fireEvent.keyDown(row, { key: 'Enter' })
    expect(props.onPlay).toHaveBeenCalledWith('test', 2)
    fireEvent.click(screen.getByRole('button', { name: '移除' }))
    expect(props.onRemove).toHaveBeenCalledTimes(1)
    expect(props.onPlay).toHaveBeenCalledTimes(1)
  })
})
