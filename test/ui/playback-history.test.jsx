import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import usePlaybackHistory from '../../src/hooks/usePlaybackHistory.js'

describe('usePlaybackHistory', () => {
  beforeEach(() => localStorage.clear())

  it('写入历史并同步到 HistoryContext', () => {
    const setToast = vi.fn()
    const { result } = renderHook(() => usePlaybackHistory({ setToast }))

    act(() => result.current.setHistory([{ key: 'a' }, { key: 'b' }]))

    expect(result.current.history).toHaveLength(2)
    expect(result.current.historyContextValue.history).toHaveLength(2)
  })

  it('清空历史并提示', () => {
    const setToast = vi.fn()
    const { result } = renderHook(() => usePlaybackHistory({ setToast }))

    act(() => result.current.setHistory([{ key: 'a' }]))
    act(() => result.current.clearPlaybackHistory())

    expect(result.current.history).toEqual([])
    expect(setToast).toHaveBeenCalledWith({ text: '最近播放已清空' })
  })
})
