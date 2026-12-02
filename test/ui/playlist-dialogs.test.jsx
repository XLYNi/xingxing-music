import { describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import usePlaylistDialogs from '../../src/hooks/usePlaylistDialogs.js'

const setup = () => {
  const createPlaylist = vi.fn(() => ({ id: 'new-list' }))
  const renamePlaylist = vi.fn()
  const addTracksToPlaylist = vi.fn()
  const setToast = vi.fn()
  const { result } = renderHook(() =>
    usePlaylistDialogs({ createPlaylist, renamePlaylist, addTracksToPlaylist, setToast }),
  )
  return { result, createPlaylist, renamePlaylist, addTracksToPlaylist, setToast }
}

describe('usePlaylistDialogs', () => {
  it('空名称只提示，不关闭弹层', () => {
    const { result, setToast, createPlaylist } = setup()
    act(() => result.current.setPlaylistDialog({ mode: 'create' }))

    act(() => result.current.submitPlaylistDialog())

    expect(setToast).toHaveBeenCalledWith({ text: '歌单名称不能为空' })
    expect(result.current.playlistDialog).toEqual({ mode: 'create' })
    expect(createPlaylist).not.toHaveBeenCalled()
  })

  it('新建歌单后把待加入曲目落到新歌单，并清空目标', () => {
    const { result, createPlaylist, addTracksToPlaylist } = setup()
    const tracks = [{ key: 'local:a' }]
    act(() => {
      result.current.setPlaylistDialog({ mode: 'create' })
      result.current.setPlaylistName('通勤')
      result.current.setAddToPlaylistFor(tracks)
    })

    act(() => result.current.submitPlaylistDialog())

    expect(createPlaylist).toHaveBeenCalledWith('通勤')
    expect(addTracksToPlaylist).toHaveBeenCalledWith('new-list', tracks)
    expect(result.current.addToPlaylistFor).toBeNull()
    expect(result.current.playlistDialog).toBeNull()
    expect(result.current.playlistName).toBe('')
  })

  it('改名走 renamePlaylist，不触碰加入目标', () => {
    const { result, renamePlaylist, addTracksToPlaylist } = setup()
    act(() => {
      result.current.setPlaylistDialog({ mode: 'rename', id: 'p1' })
      result.current.setPlaylistName('夜间')
      result.current.setAddToPlaylistFor([{ key: 'local:b' }])
    })

    act(() => result.current.submitPlaylistDialog())

    expect(renamePlaylist).toHaveBeenCalledWith('p1', '夜间')
    expect(addTracksToPlaylist).not.toHaveBeenCalled()
    expect(result.current.playlistDialog).toBeNull()
  })
})
