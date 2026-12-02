import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ScenarioCard from '../../src/components/ScenarioCard.jsx'

beforeEach(() => {
  // 预览索引用随机数选曲；测试固定选第一首，断言才稳定。
  vi.spyOn(Math, 'random').mockReturnValue(0)
})

const tracks = [
  { key: 'kw:1', title: '晴天', artist: '周杰伦' },
  { key: 'kw:2', title: '七里香', artist: '周杰伦' },
]
const scenes = [
  { title: '猜你想听', desc: '为你挑选' },
  { title: '私人电台', desc: '越听越懂你' },
]

describe('ScenarioCard', () => {
  it('主操作是独立按钮，不存在按钮嵌套', () => {
    const onPlay = vi.fn()
    const { container } = render(
      <ScenarioCard tracks={tracks} scenes={scenes} listId="scene:test" onPlay={onPlay} />,
    )
    expect(container.querySelectorAll('button button')).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: /播放 晴天/ }))
    expect(onPlay).toHaveBeenCalledWith('scene:test', 0)
  })

  it('未入池时上下首只切换预览，不触发播放', () => {
    const onPlay = vi.fn()
    render(<ScenarioCard tracks={tracks} scenes={scenes} listId="scene:test" onPlay={onPlay} />)
    fireEvent.click(screen.getByRole('button', { name: '下一首' }))
    expect(screen.getByRole('button', { name: /播放 七里香/ })).toBeInTheDocument()
    expect(onPlay).not.toHaveBeenCalled()
  })

  it('空数组和 undefined 条目被过滤，不按空洞长度算索引', () => {
    render(
      <ScenarioCard
        tracks={[null, undefined, { key: 'kw:1', title: '晴天' }]}
        scenes={scenes}
        listId="scene:test"
        onPlay={vi.fn()}
      />,
    )
    expect(screen.getByRole('button', { name: /播放 晴天/ })).toBeInTheDocument()
  })
})
