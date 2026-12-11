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

  it('拖动悬停按上下半区画插入线，松手把同一方向交给落点', () => {
    const onDrop = vi.fn()
    renderRow({ onDrop })
    const row = screen.getByRole('listitem')
    // jsdom 没有布局，行高与位置得自己给，否则取中点的判定永远是 NaN
    row.getBoundingClientRect = () =>
      /** @type {DOMRect} */ ({
        top: 0,
        bottom: 50,
        height: 50,
        left: 0,
        right: 400,
        width: 400,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      })

    // jsdom 的 DragEvent 不带 clientY，必须自己派发原生 MouseEvent（React 监听的是原生 dragover）
    const fireDragOver = (clientY) =>
      fireEvent(row, new MouseEvent('dragover', { bubbles: true, cancelable: true, clientY }))

    fireDragOver(40)
    expect(row.className).toContain('is-drop-after')
    fireDragOver(10)
    expect(row.className).toContain('is-drop-before')

    // 线画在上方，落点也必须说"插到这一行前面"
    fireEvent(row, new MouseEvent('drop', { bubbles: true, cancelable: true, clientY: 10 }))
    expect(onDrop).toHaveBeenCalledWith(expect.anything(), 2, 'before')
    expect(row.className).not.toContain('is-drop')
  })
})
