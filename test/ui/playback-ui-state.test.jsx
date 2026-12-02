import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import usePlaybackUiState from '../../src/hooks/usePlaybackUiState.js'

function setup(playlist = ['a', 'b', 'c']) {
  const audio = { volume: 0.8 }
  const audioRef = { current: audio }
  const view = renderHook(({ list }) => usePlaybackUiState({ audioRef, playlist: list }), {
    initialProps: { list: playlist },
  })
  return { ...view, audio }
}

describe('usePlaybackUiState', () => {
  it('音量入口夹紧并写 audio 元素', () => {
    const { result, audio } = setup()

    act(() => result.current.changeVolume(1.7))
    expect(result.current.volume).toBe(1)
    expect(result.current.volumeRef.current).toBe(1)
    expect(audio.volume).toBe(1)

    act(() => result.current.changeVolume(-1))
    expect(result.current.volume).toBe(0)
    expect(audio.volume).toBe(0)
  })

  it('预览音量只写 ref 与 audio，不提交 state', () => {
    const { result, audio } = setup()

    act(() => result.current.previewVolume(0.35))

    expect(result.current.volume).toBe(0.8)
    expect(result.current.volumeRef.current).toBe(0.35)
    expect(audio.volume).toBe(0.35)
  })

  it('倍速夹到 0.5–2.0，队列缩短后裁掉越界选择', () => {
    const { result, rerender } = setup()

    act(() => result.current.changePlaybackRate(3))
    expect(result.current.playbackRate).toBe(2)
    act(() => result.current.changePlaybackRate(0.1))
    expect(result.current.playbackRate).toBe(0.5)

    act(() => result.current.setQueueSelected(new Set([0, 2])))
    rerender({ list: ['a'] })
    expect([...result.current.queueSelected]).toEqual([0])
  })
})
