import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import useAppSettings from '../../src/hooks/useAppSettings.js'

function setup(payload = {}) {
  // setup.js 的 matchMedia 是 vi.fn()，restoreMocks 会在用例间抹掉实现；这里补稳定的窗口媒体查询。
  window.matchMedia = (query) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })
  const api = {
    openAudioFiles: vi.fn(),
    getCloseAction: vi.fn(async () => 'quit'),
    onCloseActionChanged: vi.fn(() => vi.fn()),
    onMediaKeysChanged: vi.fn(() => vi.fn()),
    getUISettings: vi.fn(async () => payload),
    setUISettings: vi.fn(async () => ({ ok: true })),
  }
  window.electronAPI = api
  const setToast = vi.fn()
  const args = {
    autoSkipFailedRef: { current: false },
    fadeInMsRef: { current: 0 },
    crossfadeMsRef: { current: 0 },
    restoredRef: { current: true },
    applyDefaultPlayMode: vi.fn(),
    setToast,
  }
  const hook = renderHook(() => useAppSettings(args))
  return { ...hook, api, setToast }
}

afterEach(() => {
  vi.useRealTimers()
  delete window.electronAPI
  document.documentElement.style.removeProperty('--lg-level')
})

describe('useAppSettings 持久化失败回滚', () => {
  it('音质保存返回 ok:false 或 reject 时回滚到上次档位并提示', async () => {
    const { result, api, setToast } = setup({ audioQuality: { qq: 'high' } })
    await waitFor(() => expect(result.current.settingsReady).toBe(true))
    expect(result.current.audioQuality.qq).toBe('high')

    api.setUISettings.mockResolvedValueOnce({ ok: false, msg: '磁盘只读' })
    let res
    await act(async () => {
      res = await result.current.changeAudioQuality('qq', 'lossless')
    })
    expect(res).toEqual({ ok: false, msg: '磁盘只读' })
    expect(result.current.audioQuality.qq).toBe('high')
    expect(setToast).toHaveBeenCalledWith({ text: '磁盘只读' })

    api.setUISettings.mockRejectedValueOnce(new Error('ipc failed'))
    await act(async () => {
      res = await result.current.changeAudioQuality('qq', 'lossless')
    })
    expect(res).toEqual({ ok: false })
    expect(result.current.audioQuality.qq).toBe('high')
    expect(setToast).toHaveBeenLastCalledWith({ text: '音质设置保存失败' })

    api.setUISettings.mockResolvedValueOnce({ ok: true })
    await act(async () => {
      res = await result.current.changeAudioQuality('qq', 'lossless')
    })
    expect(res).toEqual({ ok: true })
    expect(result.current.audioQuality.qq).toBe('lossless')
  })

  it('液态玻璃档位防抖落盘，保存失败回滚到上次确认档位和 DOM 变量', async () => {
    const { result, api, setToast } = setup({ liquidGlass: 0.5 })
    await waitFor(() => expect(result.current.settingsReady).toBe(true))
    expect(result.current.liquidGlass).toBe(0.5)
    vi.useFakeTimers()

    api.setUISettings.mockResolvedValueOnce({ ok: false, msg: '玻璃保存失败' })
    act(() => result.current.changeLiquidGlass(0.8))
    expect(result.current.liquidGlass).toBe(0.8)
    expect(document.documentElement.style.getPropertyValue('--lg-level')).toBe('0.8')
    expect(api.setUISettings).not.toHaveBeenCalled()

    await act(async () => {
      vi.advanceTimersByTime(160)
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(api.setUISettings).toHaveBeenCalledWith({ liquidGlass: 0.8 })
    expect(result.current.liquidGlass).toBe(0.5)
    expect(document.documentElement.style.getPropertyValue('--lg-level')).toBe('0.5')
    expect(setToast).toHaveBeenCalledWith({ text: '玻璃保存失败' })

    // 成功保存后成为新的“已确认档位”，下一次失败回滚到它。
    api.setUISettings.mockResolvedValueOnce({ ok: true })
    act(() => result.current.changeLiquidGlass(0.9))
    await act(async () => {
      vi.advanceTimersByTime(160)
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(result.current.liquidGlass).toBe(0.9)
    expect(api.setUISettings).toHaveBeenLastCalledWith({ liquidGlass: 0.9 })

    api.setUISettings.mockResolvedValueOnce({ ok: false })
    act(() => result.current.changeLiquidGlass(0.2))
    await act(async () => {
      vi.advanceTimersByTime(160)
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(result.current.liquidGlass).toBe(0.9)
    expect(setToast).toHaveBeenLastCalledWith({ text: '液态玻璃档位保存失败' })
  })

  it('防抖窗口内连续拖动只落最后一次，pagehide 时立即补写', async () => {
    const { result, api } = setup({ liquidGlass: 0.5 })
    await waitFor(() => expect(result.current.settingsReady).toBe(true))
    vi.useFakeTimers()

    act(() => {
      result.current.changeLiquidGlass(0.3)
      result.current.changeLiquidGlass(0.6)
    })
    await act(async () => {
      vi.advanceTimersByTime(160)
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(api.setUISettings).toHaveBeenCalledTimes(1)
    expect(api.setUISettings).toHaveBeenCalledWith({ liquidGlass: 0.6 })

    act(() => result.current.changeLiquidGlass(0.7))
    expect(api.setUISettings).toHaveBeenCalledTimes(1)
    act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })
    expect(api.setUISettings).toHaveBeenCalledTimes(2)
    expect(api.setUISettings).toHaveBeenLastCalledWith({ liquidGlass: 0.7 })
  })
})
