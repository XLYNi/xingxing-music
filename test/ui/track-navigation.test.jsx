import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import useTrackNavigation from '../../src/hooks/useTrackNavigation.js'

function setup({ playlist = [], currentIndex = 0, playMode = 'loop', shuffle = false, audio = {} } = {}) {
  const playlistRef = { current: playlist }
  const currentIndexRef = { current: currentIndex }
  const playContextRef = { current: {} }
  const audioRef = { current: audio }
  const shuffleBagRef = {}
  const play = vi.fn()
  const setIsPlaying = vi.fn()
  const { result } = renderHook(() =>
    useTrackNavigation({
      play,
      playMode,
      shuffle,
      audioRef,
      currentIndexRef,
      playContextRef,
      playlistRef,
      setIsPlaying,
      shuffleBagRef,
    }),
  )
  return { result, play, setIsPlaying, audio }
}

describe('useTrackNavigation', () => {
  it('顺序模式自然播到最后一首时停止，不循环回第一首', () => {
    const audio = { pause: vi.fn(), currentTime: 9 }
    const { result, play, setIsPlaying } = setup({
      playlist: [{ key: 'a' }, { key: 'b' }],
      currentIndex: 1,
      playMode: 'order',
      audio,
    })

    act(() => result.current.nextTrack({ natural: true }))

    expect(play).not.toHaveBeenCalled()
    expect(audio.pause).toHaveBeenCalled()
    expect(audio.currentTime).toBe(0)
    expect(setIsPlaying).toHaveBeenCalledWith(false)
  })

  it('顺序模式手动下一首仍可循环', () => {
    const { result, play } = setup({
      playlist: [{ key: 'a' }, { key: 'b' }],
      currentIndex: 1,
      playMode: 'order',
    })

    act(() => result.current.nextTrack())

    expect(play).toHaveBeenCalledWith({ key: 'a' }, 0)
  })

  it('上一首在队首时从队尾进入', () => {
    const { result, play } = setup({
      playlist: [{ key: 'a' }, { key: 'b' }, { key: 'c' }],
      currentIndex: 0,
    })

    act(() => result.current.prevTrack())

    expect(play).toHaveBeenCalledWith({ key: 'c' }, 2)
  })

  it('当前索引失效时下一首从队首开始', () => {
    const { result, play } = setup({
      playlist: [{ key: 'a' }, { key: 'b' }],
      currentIndex: -1,
    })

    act(() => result.current.nextTrack())

    expect(play).toHaveBeenCalledWith({ key: 'a' }, 0)
  })
})
