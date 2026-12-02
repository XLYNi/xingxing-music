import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import usePlaybackToggle from '../../src/hooks/usePlaybackToggle.js'

function setup({ audio = {}, playlist = [], currentIndex = 0, restoreSeek = 0 } = {}) {
  const play = vi.fn()
  const setIsPlaying = vi.fn()
  const { result } = renderHook(() =>
    usePlaybackToggle({
      play,
      audioRef: { current: audio },
      currentIndexRef: { current: currentIndex },
      playlistRef: { current: playlist },
      restoreSeekRef: { current: restoreSeek },
      setIsPlaying,
    }),
  )
  return { result, play, setIsPlaying, audio }
}

describe('usePlaybackToggle', () => {
  it('没有 audio.src 时从保存的索引和进度续播', () => {
    const { result, play } = setup({
      audio: { src: '' },
      playlist: [{ key: 'a' }, { key: 'b' }],
      currentIndex: 1,
      restoreSeek: 42,
    })

    act(() => result.current.togglePlay())

    expect(play).toHaveBeenCalledWith({ key: 'b' }, 1, { startAt: 42 })
  })

  it('没有 audio.src 且队列为空时保持不动', () => {
    const { result, play } = setup({ audio: { src: '' }, playlist: [] })

    act(() => result.current.togglePlay())

    expect(play).not.toHaveBeenCalled()
  })

  it('暂停态恢复成功后将 isPlaying 置为 true', async () => {
    const audio = { src: 'local-audio:///x.wav', paused: true, play: vi.fn(() => Promise.resolve()) }
    const { result, setIsPlaying } = setup({ audio })

    await act(async () => {
      result.current.togglePlay()
      await Promise.resolve()
    })

    expect(audio.play).toHaveBeenCalled()
    expect(setIsPlaying).toHaveBeenCalledWith(true)
  })

  it('播放态暂停并清掉淡入/交叉淡化', () => {
    const audio = { src: 'local-audio:///x.wav', paused: false, pause: vi.fn() }
    const { result, setIsPlaying } = setup({ audio })

    act(() => result.current.togglePlay())

    expect(audio.pause).toHaveBeenCalled()
    expect(setIsPlaying).toHaveBeenCalledWith(false)
  })

  it('暂停态恢复失败时从当前位置重取当前曲目', async () => {
    const audio = {
      src: 'https://example.com/x.mp3',
      paused: true,
      currentTime: 12.5,
      play: vi.fn(() => Promise.reject(new Error('expired'))),
    }
    const { result, play } = setup({
      audio,
      playlist: [{ key: 'a' }, { key: 'b' }],
      currentIndex: 1,
    })

    await act(async () => {
      result.current.togglePlay()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(play).toHaveBeenCalledWith({ key: 'b' }, 1, { startAt: 12.5 })
  })
})
