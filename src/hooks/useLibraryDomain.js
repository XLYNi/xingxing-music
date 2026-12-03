/*
 * 资料库集合：本地曲库、自建歌单、歌单弹层与「我的喜欢」派生。
 *
 * 曲库动作（导入/删除/去重）依赖播放内核，仍在 App 之后接线；这里只负责
 * 集合的读盘、CRUD、弹层状态与红心派生，避免组合根同时展开三套状态。
 */
import { useCallback, useMemo } from 'react'
import { baseKey } from '../lib/trackUtils.js'
import useLocalLibrary from './useLocalLibrary.js'
import usePlaylists from './usePlaylists.js'
import usePlaylistDialogs from './usePlaylistDialogs.js'

/** @typedef {import('../types/models').Track} Track */

/** @param {{ setToast: (toast: { text: string }) => void }} args */
export default function useLibraryDomain({ setToast }) {
  const { localLibrary, localLibraryRef, localLibraryLoadedRef, persistLocalLibrary } = useLocalLibrary({
    setToast,
  })
  const {
    myPlaylists,
    createPlaylist,
    renamePlaylist,
    deletePlaylist,
    addTracksToPlaylist,
    removeTrackFromPlaylist,
    removeTracksFromPlaylist,
    moveTrackInPlaylist,
    toggleTrackInPlaylist,
    setPlaylistCover,
    importPlaylist,
  } = usePlaylists({ setToast })
  const dialogs = usePlaylistDialogs({
    createPlaylist,
    renamePlaylist,
    addTracksToPlaylist,
    setToast,
  })

  // 播放条红心只对固定的「我的喜欢」生效：默认歌单永远存在，但磁盘恢复期间仍以 isDefault 为准。
  const likedPlaylist = useMemo(
    () => myPlaylists.find((p) => p.isDefault) || myPlaylists[0] || null,
    [myPlaylists],
  )
  const likedKeys = useMemo(
    () => new Set((likedPlaylist?.tracks || []).map((t) => baseKey(t.key))),
    [likedPlaylist],
  )
  const toggleTrackLike = useCallback(
    (/** @type {Track} */ track) => {
      if (!track?.key || !likedPlaylist) return
      toggleTrackInPlaylist(likedPlaylist.id, track)
    },
    [likedPlaylist, toggleTrackInPlaylist],
  )
  const likedContextValue = useMemo(
    () => ({ likedKeys, toggleTrack: toggleTrackLike }),
    [likedKeys, toggleTrackLike],
  )

  return {
    localLibrary,
    localLibraryRef,
    localLibraryLoadedRef,
    persistLocalLibrary,
    myPlaylists,
    deletePlaylist,
    addTracksToPlaylist,
    removeTrackFromPlaylist,
    removeTracksFromPlaylist,
    moveTrackInPlaylist,
    setPlaylistCover,
    importPlaylist,
    likedKeys,
    toggleTrackLike,
    likedContextValue,
    ...dialogs,
  }
}
