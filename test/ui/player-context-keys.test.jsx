import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import usePlayerStateContextValue from '../../src/hooks/usePlayerStateContextValue.js'
import usePlayerActionsContextValue from '../../src/hooks/usePlayerActionsContextValue.js'
import { PLAYER_ACTION_KEYS, PLAYER_STATE_KEYS } from '../../src/hooks/playerContextKeys.js'

describe('Player Context 字段清单', () => {
  it('PlayerStateContext 值对象与共享 key 清单一致', () => {
    const state = Object.fromEntries(PLAYER_STATE_KEYS.map((key) => [key, key]))
    const { result } = renderHook(() => usePlayerStateContextValue(state))

    expect(Object.keys(result.current).sort()).toEqual([...PLAYER_STATE_KEYS].sort())
  })

  it('PlayerActionsContext 值对象与共享 key 清单一致', () => {
    const actions = Object.fromEntries(PLAYER_ACTION_KEYS.map((key) => [key, vi.fn()]))
    const { result } = renderHook(() => usePlayerActionsContextValue(actions))

    expect(Object.keys(result.current).sort()).toEqual([...PLAYER_ACTION_KEYS].sort())
  })
})
