import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import usePlaylists from '../../src/hooks/usePlaylists.js'
import { ConfirmProvider } from '../../src/ui/ConfirmDialog.jsx'

const track = (n, key = `qq:${n}`) => ({ key, title: `第${n}首`, artist: 'A', source: 'qq' })
const wrapper = ({ children }) => <ConfirmProvider>{children}</ConfirmProvider>

function setup() {
  const setToast = vi.fn()
  const hook = renderHook(() => usePlaylists({ setToast }), { wrapper })
  return { ...hook, setToast }
}

describe('usePlaylists', () => {
  it('新建歌单：拒绝空名和默认名，成功后可改名、删除', () => {
    const { result, setToast } = setup()
    let created
    act(() => {
      expect(result.current.createPlaylist('   ')).toBeNull()
      expect(result.current.createPlaylist('我的喜欢')).toBeNull()
      created = result.current.createPlaylist('通勤')
    })
    expect(created?.name).toBe('通勤')
    expect(setToast).toHaveBeenCalledWith({ text: '「我的喜欢」是默认歌单，请换一个名字' })

    act(() => {
      result.current.renamePlaylist('default-liked', '不能改')
      result.current.renamePlaylist(created.id, '  夜路  ')
    })
    expect(result.current.myPlaylists.find((p) => p.id === created.id)?.name).toBe('夜路')

    act(() => result.current.deletePlaylist('default-liked'))
    expect(result.current.myPlaylists.some((p) => p.id === 'default-liked')).toBe(true)
    act(() => result.current.deletePlaylist(created.id))
    expect(result.current.myPlaylists.some((p) => p.id === created.id)).toBe(false)
  })

  it('加歌去重、红心切换与批量移除', () => {
    const { result } = setup()
    let id
    act(() => {
      id = result.current.createPlaylist('列表').id
    })
    act(() => result.current.addTracksToPlaylist(id, [track(1), track(2)]))
    expect(result.current.myPlaylists.find((p) => p.id === id)?.tracks).toHaveLength(2)

    act(() => result.current.addTracksToPlaylist(id, [track(2)]))
    expect(result.current.myPlaylists.find((p) => p.id === id)?.tracks).toHaveLength(2)

    act(() => result.current.toggleTrackInPlaylist(id, track(1)))
    expect(result.current.myPlaylists.find((p) => p.id === id)?.tracks).toHaveLength(1)
    act(() => result.current.toggleTrackInPlaylist(id, track(1)))
    expect(result.current.myPlaylists.find((p) => p.id === id)?.tracks).toHaveLength(2)

    let removed
    act(() => {
      removed = result.current.removeTracksFromPlaylist(id, [0, 'qq:1'])
    })
    expect(removed).toBe(2)
    expect(result.current.myPlaylists.find((p) => p.id === id)?.tracks).toHaveLength(0)
  })

  it('拖拽排序：移动有效下标，越界或同位置不动', () => {
    const { result } = setup()
    let id
    act(() => {
      id = result.current.createPlaylist('排序').id
      result.current.addTracksToPlaylist(id, [track(1), track(2), track(3)])
    })
    act(() => result.current.moveTrackInPlaylist(id, 0, 2))
    expect(result.current.myPlaylists.find((p) => p.id === id)?.tracks.map((t) => t.title)).toEqual([
      '第2首',
      '第3首',
      '第1首',
    ])
    act(() => result.current.moveTrackInPlaylist(id, 1, 1))
    act(() => result.current.moveTrackInPlaylist(id, -1, 2))
    act(() => result.current.moveTrackInPlaylist(id, 0, 9))
    expect(result.current.myPlaylists.find((p) => p.id === id)?.tracks).toHaveLength(3)
  })

  it('封面：超长拒绝，合法地址写入并可清除', () => {
    const { result } = setup()
    let id
    act(() => {
      id = result.current.createPlaylist('封面').id
    })
    let tooLong
    let missing
    let unsafe
    let valid
    let cleared
    act(() => {
      tooLong = result.current.setPlaylistCover(id, 'x'.repeat(1.6 * 1024 * 1024))
      missing = result.current.setPlaylistCover('missing', 'https://a/b.png')
      unsafe = result.current.setPlaylistCover(id, 'javascript:alert(1)')
      valid = result.current.setPlaylistCover(id, 'https://a/b.png')
      cleared = result.current.setPlaylistCover(id, '')
    })
    expect(tooLong).toBe(false)
    expect(missing).toBe(false)
    expect(unsafe).toBe(true)
    expect(valid).toBe(true)
    expect(cleared).toBe(true)
    expect(result.current.myPlaylists.find((p) => p.id === id)?.cover).toBe('')
  })

  it('导入歌单：重名加序号、按 baseKey 去重、跳过非法曲目', () => {
    const { result } = setup()
    act(() => result.current.createPlaylist('导入的歌单'))
    let imported
    act(() => {
      imported = result.current.importPlaylist({
        name: '导入的歌单',
        cover: 'https://a/b.png',
        tracks: [
          { key: 'list|qq:1', title: '一' },
          { key: 'other|qq:1', title: '重复' },
          { title: '没有 key' },
        ],
      })
    })
    expect(imported?.name).toBe('导入的歌单 (2)')
    expect(imported?.tracks).toHaveLength(1)
    expect(result.current.importPlaylist(null)).toBeNull()
  })
})
