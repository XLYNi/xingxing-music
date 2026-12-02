import { describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import useAppActionsValue from '../../src/hooks/useAppActionsValue.js'

const makeSetters = () => ({
  setToast: vi.fn(),
  setPlaylistDialog: vi.fn(),
  setAddToPlaylistFor: vi.fn(),
  setShowShortcuts: vi.fn(),
})

describe('useAppActionsValue', () => {
  it('setter 引用不变时复用同一个 value，避免动作消费者跟着父组件重渲染', () => {
    const setters = makeSetters()
    const { result, rerender } = renderHook((props) => useAppActionsValue(props), {
      initialProps: setters,
    })
    const first = result.current

    rerender(setters)

    expect(result.current).toBe(first)
    expect(Object.keys(result.current).sort()).toEqual([
      'setAddToPlaylistFor',
      'setPlaylistDialog',
      'setShowShortcuts',
      'setToast',
    ])
  })

  it('任一 setter 换引用时重新生成 value', () => {
    const setters = makeSetters()
    const { result, rerender } = renderHook((props) => useAppActionsValue(props), {
      initialProps: setters,
    })
    const first = result.current

    rerender({ ...setters, setToast: vi.fn() })

    expect(result.current).not.toBe(first)
  })
})
