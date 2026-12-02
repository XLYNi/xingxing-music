import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import useTrackContextMenu from '../../src/hooks/useTrackContextMenu.js'

const trackA = { key: 'a', title: 'A' }
const trackB = { key: 'b', title: 'B' }

function setup({ playlist = [trackA, trackB], currentIndex = 0, lists = {} } = {}) {
  const play = vi.fn()
  const playFromList = vi.fn()
  const setView = vi.fn()
  const setPlaylist = vi.fn()
  const setCurrentIndex = vi.fn()
  const setAddToPlaylistFor = vi.fn()
  const enqueueTracks = vi.fn()
  const downloadTrack = vi.fn()
  const removeFromQueue = vi.fn()
  const playlistRef = { current: playlist }
  const currentIndexRef = { current: currentIndex }
  const shuffleBagRef = { current: {} }
  const contextListsRef = { current: { queue: playlist, ...lists } }

  const { result } = renderHook(() =>
    useTrackContextMenu({
      play,
      playFromList,
      setView,
      playlistRef,
      currentIndexRef,
      shuffleBagRef,
      contextListsRef,
      setPlaylist,
      setCurrentIndex,
      setAddToPlaylistFor,
      enqueueTracks,
      downloadTrack,
      removeFromQueue,
      downloading: false,
      downloadProgress: {},
    }),
  )

  return {
    result,
    play,
    playFromList,
    setView,
    setPlaylist,
    setCurrentIndex,
    removeFromQueue,
    playlistRef,
    contextListsRef,
  }
}

describe('useTrackContextMenu', () => {
  it('按页面登记的列表点播，洗牌列表带上随机袋 key', () => {
    const local = [trackA, trackB]
    const { result, playFromList } = setup({ lists: { local, 'discover-rec': [trackB] } })

    act(() => result.current.onTrackPlay('local', 1))
    expect(playFromList).toHaveBeenCalledWith(local, 1, {
      random: false,
      bagKey: '',
      replaceQueue: true,
    })

    act(() => result.current.onTrackPlay('discover-rec', 0))
    expect(playFromList).toHaveBeenLastCalledWith([trackB], 0, {
      random: true,
      bagKey: 'discover-rec',
      replaceQueue: true,
    })
  })

  it('菜单动作执行时按 track.key 重新定位，列表重排后不会播错', () => {
    const { result, playFromList, contextListsRef, playlistRef } = setup()
    const reordered = [trackB, trackA]

    act(() => result.current.onTrackContext({ clientX: 10, clientY: 20 }, trackA, 0, 'queue'))
    playlistRef.current = reordered
    contextListsRef.current.queue = reordered

    act(() => result.current.contextMenu.onPlayNow({ track: trackA, listId: 'queue' }))

    expect(playFromList).toHaveBeenCalledWith(reordered, 1, {
      random: false,
      bagKey: '',
      replaceQueue: true,
    })
    expect(result.current.ctxMenu).toMatchObject({ track: trackA, listId: 'queue' })
  })

  it('双击非当前曲先切歌再进舞台；当前曲只进舞台', () => {
    const local = [trackA, trackB]
    const { result, playFromList, play, setView } = setup({ currentIndex: 0, lists: { local } })

    act(() => result.current.onTrackDouble(trackB, 1, 'local'))
    expect(playFromList).toHaveBeenCalledWith(local, 1, {
      random: false,
      bagKey: '',
      replaceQueue: true,
    })
    expect(setView).toHaveBeenCalledWith('stage')

    playFromList.mockClear()
    play.mockClear()
    setView.mockClear()
    act(() => result.current.onTrackDouble(trackA, 0, 'local'))
    expect(playFromList).not.toHaveBeenCalled()
    expect(play).not.toHaveBeenCalled()
    expect(setView).toHaveBeenCalledWith('stage')
  })
})
