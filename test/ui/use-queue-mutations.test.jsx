import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import useQueueMutations from '../../src/hooks/useQueueMutations.js'

const track = (n, source = 'qq') => ({ key: `${source}:${n}`, title: `第${n}首`, source })

function setup({
  playlist = [track(1), track(2), track(3)],
  currentIndex = 0,
  audio = null,
  confirm = vi.fn(),
} = {}) {
  const playlistRef = { current: playlist }
  const currentIndexRef = { current: currentIndex }
  const playTokenRef = { current: 0 }
  const failedTrackRef = { current: { key: 'qq:2' } }
  const restoreSeekRef = { current: 12 }
  const bufferingRef = { current: true }
  const bufferingTokenRef = { current: 3 }
  const autoSkipChainRef = { current: 2 }
  const playContextRef = { current: { list: [...playlist], id: 'ctx' } }
  const shuffleBagRef = { key: '', order: [], pos: 0, signature: '', history: [] }
  const dragIndexRef = { current: null }
  const dragListIdRef = { current: null }
  const dragTrackRef = { current: null }
  const resetShuffleBag = vi.fn()
  const setPlaylist = vi.fn((v) => {
    playlistRef.current = typeof v === 'function' ? v(playlistRef.current) : v
  })
  const setCurrentIndex = vi.fn((v) => {
    currentIndexRef.current = typeof v === 'function' ? v(currentIndexRef.current) : v
  })
  const setIsPlaying = vi.fn()
  const setIsBuffering = vi.fn()
  const setCurrentTime = vi.fn()
  const setDuration = vi.fn()
  const setPlayErr = vi.fn()
  const setQueueSelected = vi.fn()
  const setQueueSelectMode = vi.fn()
  const moveTrackInPlaylist = vi.fn()
  const setToast = vi.fn()
  const audioRef = { current: audio }
  const result = renderHook(() =>
    useQueueMutations({
      confirm,
      audioRef,
      playTokenRef,
      failedTrackRef,
      restoreSeekRef,
      bufferingRef,
      bufferingTokenRef,
      autoSkipChainRef,
      playlistRef,
      currentIndexRef,
      playContextRef,
      shuffleBagRef,
      dragIndexRef,
      dragListIdRef,
      dragTrackRef,
      resetShuffleBag,
      setPlaylist,
      setCurrentIndex,
      setIsPlaying,
      setIsBuffering,
      setCurrentTime,
      setDuration,
      setPlayErr,
      setQueueSelected,
      setQueueSelectMode,
      moveTrackInPlaylist,
      setToast,
    }),
  )
  return {
    ...result,
    playlistRef,
    currentIndexRef,
    playTokenRef,
    failedTrackRef,
    restoreSeekRef,
    bufferingRef,
    bufferingTokenRef,
    autoSkipChainRef,
    playContextRef,
    shuffleBagRef,
    dragIndexRef,
    dragListIdRef,
    dragTrackRef,
    resetShuffleBag,
    setPlaylist,
    setCurrentIndex,
    setIsPlaying,
    setIsBuffering,
    setCurrentTime,
    setDuration,
    setPlayErr,
    setQueueSelected,
    setQueueSelectMode,
    moveTrackInPlaylist,
    playlist,
  }
}

describe('useQueueMutations', () => {
  it('删除非当前项时同步上下文、保留索引并重排选择集', () => {
    const h = setup({ currentIndex: 1 })
    h.result.current.removeFromQueue(0)
    expect(h.playlistRef.current.map((t) => t.key)).toEqual(['qq:2', 'qq:3'])
    expect(h.playContextRef.current.list.map((t) => t.key)).toEqual(['qq:2', 'qq:3'])
    expect(h.setCurrentIndex).toHaveBeenCalledWith(0)
    expect(h.setQueueSelected).toHaveBeenCalled()
    expect(h.resetShuffleBag).toHaveBeenCalled()
  })

  it('删除当前项走统一收尾：停音频、清错误和进度、索引归零', () => {
    const audio = { pause: vi.fn(), removeAttribute: vi.fn(), load: vi.fn() }
    const h = setup({ currentIndex: 1, audio })
    h.result.current.removeFromQueue(1)
    expect(audio.pause).toHaveBeenCalled()
    expect(audio.removeAttribute).toHaveBeenCalledWith('src')
    expect(audio.load).toHaveBeenCalled()
    expect(h.currentIndexRef.current).toBe(-1)
    expect(h.setIsPlaying).toHaveBeenCalledWith(false)
    expect(h.setCurrentTime).toHaveBeenCalledWith(0)
    expect(h.setDuration).toHaveBeenCalledWith(0)
    expect(h.setPlayErr).toHaveBeenCalledWith('')
    expect(h.restoreSeekRef.current).toBe(0)
    expect(h.playTokenRef.current).toBe(1)
  })

  it('清空队列连上下文和播放态一起清', () => {
    const audio = { pause: vi.fn(), removeAttribute: vi.fn(), load: vi.fn() }
    const h = setup({ audio, currentIndex: 2 })
    h.result.current.clearQueue()
    expect(h.playlistRef.current).toEqual([])
    expect(h.playContextRef.current).toEqual({ list: [], ctxId: '', id: '', random: false, bagKey: '' })
    expect(h.currentIndexRef.current).toBe(-1)
    expect(h.setQueueSelected).toHaveBeenCalledWith(new Set())
    expect(h.autoSkipChainRef.current).toBe(0)
    expect(h.playTokenRef.current).toBe(1)
    expect(h.setIsBuffering).toHaveBeenCalledWith(false)
  })

  it('批量删除按实例下标删并重定位当前项', () => {
    const h = setup({ currentIndex: 1 })
    h.result.current.removeSelectedFromQueue([0, 2])
    expect(h.playlistRef.current.map((t) => t.key)).toEqual(['qq:2'])
    expect(h.currentIndexRef.current).toBe(0)
    expect(h.setQueueSelectMode).toHaveBeenCalledWith(false)
  })

  it('批量删除包含当前项时停止播放', () => {
    const h = setup({ currentIndex: 1 })
    h.result.current.removeSelectedFromQueue([1])
    expect(h.currentIndexRef.current).toBe(-1)
    expect(h.setIsPlaying).toHaveBeenCalledWith(false)
  })

  it('队列内移动跟随当前播放索引', () => {
    const h = setup({ currentIndex: 0 })
    h.result.current.moveTrackInQueue(0, 2)
    expect(h.playlistRef.current.map((t) => t.key)).toEqual(['qq:2', 'qq:3', 'qq:1'])
    expect(h.currentIndexRef.current).toBe(2)
  })

  it('跨列表插入到当前项之前时当前索引后移', () => {
    const h = setup({ currentIndex: 1 })
    h.result.current.onDragStartStable(null, 0, track(9, 'lx'), 'library')
    h.result.current.onDropQueue(null, 0)
    expect(h.playlistRef.current[0].key).toBe('lx:9')
    expect(h.currentIndexRef.current).toBe(2)
  })

  it('拖拽入队到队尾只追加不切歌，重复曲目不重复', () => {
    const h = setup({ currentIndex: 0 })
    h.result.current.onDragStartStable(null, 0, track(9), 'library')
    expect(h.result.current.dropOnQueue()).toBe(1)
    h.result.current.onDragStartStable(null, 0, track(9), 'library')
    expect(h.result.current.dropOnQueue()).toBe(0)
    expect(h.currentIndexRef.current).toBe(0)
  })

  it('选择切换、确认删除都按最新队列重新定位', async () => {
    const confirm = vi.fn(async () => true)
    const h = setup({ confirm })
    h.result.current.toggleQueueSelect(1)
    h.result.current.toggleQueueSelect(1)
    h.result.current.toggleQueueSelect(-1)
    expect(h.setQueueSelected).toHaveBeenCalledTimes(3)
    await h.result.current.confirmRemoveFromQueue(0)
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ title: '从队列移除？' }))
    expect(h.playlistRef.current.map((t) => t.key)).toEqual(['qq:2', 'qq:3'])
  })

  it('拖拽开始与结束清空来源标记，歌单落点转发移动', () => {
    const h = setup()
    h.result.current.onDragStartStable(null, 2, track(1), 'playlist-1')
    h.result.current.onDropPlaylist(null, 0)
    expect(h.moveTrackInPlaylist).toHaveBeenCalledWith('playlist-1', 2, 0)
    expect(h.dragIndexRef.current).toBeNull()
    h.result.current.onDragStartStable(null, 1, track(2), undefined)
    h.result.current.onDragEndStable()
    expect(h.dragListIdRef.current).toBeNull()
  })
})
