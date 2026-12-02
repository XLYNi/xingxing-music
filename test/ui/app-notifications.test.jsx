import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import useAppNotifications from '../../src/hooks/useAppNotifications.js'

describe('useAppNotifications', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('toast 六秒后自动消失', () => {
    const { result } = renderHook(() => useAppNotifications())

    act(() => result.current.setToast({ text: '已保存' }))
    expect(result.current.toast).toEqual({ text: '已保存' })

    act(() => vi.advanceTimersByTime(6000))
    expect(result.current.toast).toBeNull()
  })

  it('window error 转为可见提示', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result } = renderHook(() => useAppNotifications())

    const event = new Event('error')
    Object.defineProperty(event, 'error', { value: new Error('boom') })
    act(() => window.dispatchEvent(event))

    expect(result.current.toast).toEqual({ text: '操作出错：boom' })
  })
})
