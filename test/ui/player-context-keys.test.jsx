import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import usePlayerStateContextValue from '../../src/hooks/usePlayerStateContextValue.js'
import usePlayerActionsContextValue from '../../src/hooks/usePlayerActionsContextValue.js'
import useQueueContextValue from '../../src/hooks/useQueueContextValue.js'
import useQueueSelectionContextValue from '../../src/hooks/useQueueSelectionContextValue.js'
import {
  LYRICS_KEYS,
  PLAYER_ACTION_KEYS,
  PLAYER_STATE_KEYS,
  QUEUE_KEYS,
  QUEUE_SELECTION_KEYS,
} from '../../src/hooks/playerContextKeys.js'

describe('Player Context 字段清单', () => {
  it('PlayerStateContext 值对象与共享 key 清单一致', () => {
    const state = Object.fromEntries(PLAYER_STATE_KEYS.map((key) => [key, key]))
    const { result } = renderHook(() => usePlayerStateContextValue(state))

    expect(Object.keys(result.current).sort()).toEqual([...PLAYER_STATE_KEYS].sort())
  })

  it('PlayerStateContext 只保留播放核心 4 键', () => {
    expect(PLAYER_STATE_KEYS).toEqual(['audioRef', 'current', 'isPlaying', 'meta'])
  })

  it('QueueContext 值对象与共享 key 清单一致', () => {
    const { result } = renderHook(() => useQueueContextValue({ playlist: [] }))
    expect(Object.keys(result.current).sort()).toEqual([...QUEUE_KEYS].sort())
  })

  it('QueueSelectionContext 值对象与共享 key 清单一致', () => {
    const value = Object.fromEntries(QUEUE_SELECTION_KEYS.map((key) => [key, vi.fn()]))
    const { result } = renderHook(() => useQueueSelectionContextValue(value))
    expect(Object.keys(result.current).sort()).toEqual([...QUEUE_SELECTION_KEYS].sort())
  })

  it('LyricsContext 的 key 清单覆盖行号与展示态', () => {
    expect(LYRICS_KEYS).toEqual(['lyrics', 'lyricOffset', 'lyricOverride', 'lyricRef', 'currentLyricIndex'])
  })

  it('PlayerActionsContext 值对象与共享 key 清单一致', () => {
    const actions = Object.fromEntries(PLAYER_ACTION_KEYS.map((key) => [key, vi.fn()]))
    const { result } = renderHook(() => usePlayerActionsContextValue(actions))

    expect(Object.keys(result.current).sort()).toEqual([...PLAYER_ACTION_KEYS].sort())
  })
})
