import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import usePlaybackToggle from '../../src/hooks/usePlaybackToggle.js'

function setup({ audio = null, playlist = [{ key: 'qq:1' }, { key: 'qq:2' }], currentIndex = 1 } = {}) {
  const play = vi.fn(async () => true)
  const audioRef = { current: audio }
  const currentIndexRef = { current: currentIndex }
  const playlistRef = { current: playlist }
  const restoreSeekRef = { current: 7 }
  const setIsPlaying = vi.fn()
  const { result } = renderHook(() =>
    usePlaybackToggle({ play, audioRef, currentIndexRef, playlistRef, restoreSeekRef, setIsPlaying }),
  )
  return { result, play, audioRef, currentIndexRef, playlistRef, restoreSeekRef, setIsPlaying }
}

describe('usePlaybackToggle', () => {
  it('没有 audio 时从保存的索引与断点续播', () => {
    const h = setup()
    h.result.current.togglePlay()
    expect(h.play).toHaveBeenCalledWith({ key: 'qq:2' }, 1, { startAt: 7 })
  })

  it('没有 audio 且索引无效时从第一首续播', () => {
    const h = setup({ currentIndex: -1 })
    h.result.current.togglePlay()
    expect(h.play).toHaveBeenCalledWith({ key: 'qq:1' }, 0, { startAt: 7 })
  })

  it('暂停态续播成功后置为播放中', async () => {
    const audio = { src: 'blob:x', paused: true, currentTime: 3, play: vi.fn(async () => {}) }
    const h = setup({ audio })
    await act(async () => h.result.current.togglePlay())
    expect(audio.play).toHaveBeenCalled()
    expect(h.setIsPlaying).toHaveBeenCalledWith(true)
  })

  it('续播失败时重新解析当前曲并从当前位置重试', async () => {
    const audio = {
      src: 'blob:x',
      paused: true,
      currentTime: 4,
      play: vi.fn(async () => Promise.reject(new Error('expired'))),
    }
    const h = setup({ audio })
    await act(async () => h.result.current.togglePlay())
    expect(h.play).toHaveBeenCalledWith({ key: 'qq:2' }, 1, { startAt: 4 })
    expect(h.setIsPlaying).not.toHaveBeenCalledWith(true)
  })

  it('播放中点击暂停并清播放态', () => {
    const audio = { src: 'blob:x', paused: false, pause: vi.fn() }
    const h = setup({ audio })
    h.result.current.togglePlay()
    expect(audio.pause).toHaveBeenCalled()
    expect(h.setIsPlaying).toHaveBeenCalledWith(false)
  })
})
