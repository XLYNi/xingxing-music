import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import usePlaybackKernel from '../../src/hooks/usePlaybackKernel.js'

const stubs = vi.hoisted(() => {
  const fn = () => vi.fn()
  const engine = vi.fn(() => ({
    play: fn(),
    bufferingTokenRef: { current: 0 },
    autoSkipChainRef: { current: 0 },
    resetShuffleBag: fn(),
  }))
  const requests = vi.fn(() => ({
    playAt: fn(),
    retryPlay: fn(),
    reloadCurrent: fn(),
    addAndPlay: fn(),
    playAll: fn(),
    shuffleAll: fn(),
    playFromList: fn(),
  }))
  const queue = vi.fn(() => ({
    resetCurrentAfterRemoval: fn(),
    removeFromQueue: fn(),
    clearQueue: fn(),
    removeSelectedFromQueue: fn(),
    moveTrackInQueue: fn(),
    onDragStartStable: fn(),
    onDragEndStable: fn(),
    onDropPlaylist: fn(),
    toggleQueueSelect: fn(),
    confirmRemoveFromQueue: fn(),
    enqueueTracks: fn(),
    onDropQueue: fn(),
    dropOnQueue: fn(),
  }))
  const nav = vi.fn(() => ({ nextTrack: fn(), prevTrack: fn() }))
  const toggle = vi.fn(() => ({ togglePlay: fn() }))
  return { engine, requests, queue, nav, toggle }
})

vi.mock('../../src/hooks/usePlaybackEngine.js', () => ({ default: stubs.engine }))
vi.mock('../../src/hooks/usePlaybackRequests.js', () => ({ default: stubs.requests }))
vi.mock('../../src/hooks/useQueueMutations.js', () => ({ default: stubs.queue }))
vi.mock('../../src/hooks/useTrackNavigation.js', () => ({ default: stubs.nav }))
vi.mock('../../src/hooks/usePlaybackToggle.js', () => ({ default: stubs.toggle }))

function args(overrides = {}) {
  const ref = (value) => ({ current: value })
  return {
    confirm: vi.fn(),
    audioRef: ref(null),
    playTokenRef: ref(0),
    failedTrackRef: ref(null),
    restoreSeekRef: ref(0),
    playlistRef: ref([]),
    currentIndexRef: ref(-1),
    bufferingRef: ref(false),
    playContextRef: ref({ list: [] }),
    contextListsRef: ref({}),
    shuffleBagRef: { key: '', order: [], pos: 0, signature: '', history: [] },
    audioGraphRef: ref(null),
    teardownEqRef: ref(null),
    dragIndexRef: ref(null),
    dragListIdRef: ref(null),
    dragTrackRef: ref(null),
    shuffle: false,
    playMode: 'order',
    audioQualityRef: ref({}),
    autoSkipFailedRef: ref(false),
    fadeInMsRef: ref(0),
    crossfadeMsRef: ref(0),
    nextTrackRef: ref(null),
    setPlaylist: vi.fn(),
    setCurrentIndex: vi.fn(),
    setIsPlaying: vi.fn(),
    setIsBuffering: vi.fn(),
    setCurrentTime: vi.fn(),
    setDuration: vi.fn(),
    setPlayErr: vi.fn(),
    setToast: vi.fn(),
    setHistory: vi.fn(),
    setPlayMode: vi.fn(),
    setQueueSelected: vi.fn(),
    setQueueSelectMode: vi.fn(),
    moveTrackInPlaylist: vi.fn(),
    ...overrides,
  }
}

describe('usePlaybackKernel', () => {
  it('按领域装配五个 hook，并透传关键依赖', () => {
    const a = args()
    const { result } = renderHook(() => usePlaybackKernel(a))
    expect(stubs.engine).toHaveBeenCalledWith(
      expect.objectContaining({
        audioRef: a.audioRef,
        shuffleBagRef: a.shuffleBagRef,
        autoSkipFailedRef: a.autoSkipFailedRef,
        nextTrackRef: a.nextTrackRef,
      }),
    )
    expect(stubs.requests).toHaveBeenCalledWith(
      expect.objectContaining({
        play: expect.any(Function),
        setToast: a.setToast,
        setPlayMode: a.setPlayMode,
      }),
    )
    expect(stubs.queue).toHaveBeenCalledWith(
      expect.objectContaining({
        confirm: a.confirm,
        setQueueSelected: a.setQueueSelected,
        moveTrackInPlaylist: a.moveTrackInPlaylist,
      }),
    )
    expect(stubs.nav).toHaveBeenCalledWith(expect.objectContaining({ playMode: 'order', shuffle: false }))
    expect(stubs.toggle).toHaveBeenCalledWith(
      expect.objectContaining({ setIsPlaying: a.setIsPlaying, playlistRef: a.playlistRef }),
    )
    expect(Object.keys(result.current).sort()).toEqual(
      [
        'addAndPlay',
        'clearQueue',
        'confirmRemoveFromQueue',
        'dropOnQueue',
        'enqueueTracks',
        'moveTrackInQueue',
        'moveTrackToSlot',
        'moveTracksToSlot',
        'nextTrack',
        'onDragEndStable',
        'onDragStartStable',
        'onDropPlaylist',
        'onDropQueue',
        'play',
        'playAll',
        'playAt',
        'playFromList',
        'prevTrack',
        'reloadCurrent',
        'removeFromQueue',
        'removeSelectedFromQueue',
        'resetCurrentAfterRemoval',
        'retryPlay',
        'shuffleAll',
        'togglePlay',
        'toggleQueueSelect',
      ].sort(),
    )
  })

  it('允许注入自定义 resolveUrl 三件套而不使用默认实现', () => {
    const resolveUrl = vi.fn()
    const invalidateResolvedUrl = vi.fn()
    const cacheResolvedAudio = vi.fn()
    renderHook(() => usePlaybackKernel(args({ resolveUrl, invalidateResolvedUrl, cacheResolvedAudio })))
    expect(stubs.engine).toHaveBeenLastCalledWith(
      expect.objectContaining({ resolveUrl, invalidateResolvedUrl, cacheResolvedAudio }),
    )
  })
})
