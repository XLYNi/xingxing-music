import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import useAudioQualitySwitch from '../../src/hooks/useAudioQualitySwitch.js'

function setup({ currentSource = 'qq', quality = { qq: 'high' }, saved = { ok: true }, reload = true } = {}) {
  const audioQualityRef = { current: quality }
  const changeAudioQuality = vi.fn(async () => saved)
  const reloadCurrent = vi.fn(async () => reload)
  const setToast = vi.fn()
  const { result } = renderHook(() =>
    useAudioQualitySwitch({
      audioQualityRef,
      changeAudioQuality,
      current: { source: currentSource },
      reloadCurrent,
      setToast,
    }),
  )
  return { result, changeAudioQuality, reloadCurrent, setToast }
}

describe('useAudioQualitySwitch', () => {
  it('档位没变时不落盘、不重载', async () => {
    const { result, changeAudioQuality, reloadCurrent } = setup({ quality: { qq: 'high' } })

    await act(async () => result.current('qq', 'high'))

    expect(changeAudioQuality).not.toHaveBeenCalled()
    expect(reloadCurrent).not.toHaveBeenCalled()
  })

  it('保存失败时不重载、不提示已切换', async () => {
    const { result, changeAudioQuality, reloadCurrent, setToast } = setup({ saved: { ok: false } })

    await act(async () => result.current('qq', 'lossless'))

    expect(changeAudioQuality).toHaveBeenCalledWith('qq', 'lossless')
    expect(reloadCurrent).not.toHaveBeenCalled()
    expect(setToast).not.toHaveBeenCalled()
  })

  it('当前曲重载失败时回滚原档位并提示保留', async () => {
    const { result, changeAudioQuality, reloadCurrent, setToast } = setup({
      currentSource: 'qq',
      quality: { qq: 'high' },
      reload: false,
    })

    await act(async () => result.current('qq', 'lossless'))

    expect(changeAudioQuality).toHaveBeenNthCalledWith(1, 'qq', 'lossless')
    expect(reloadCurrent).toHaveBeenCalledWith(expect.objectContaining({ qq: 'lossless' }))
    expect(changeAudioQuality).toHaveBeenNthCalledWith(2, 'qq', 'high')
    expect(setToast).toHaveBeenCalledWith({ text: '当前歌曲无法切换到该音质，已保留原档位' })
  })

  it('非当前曲只保存设置并提示已保存', async () => {
    const { result, reloadCurrent, setToast } = setup({ currentSource: 'netease' })

    await act(async () => result.current('qq', 'lossless'))

    expect(reloadCurrent).not.toHaveBeenCalled()
    expect(setToast).toHaveBeenCalledWith({ text: '音质设置已保存' })
  })
})
