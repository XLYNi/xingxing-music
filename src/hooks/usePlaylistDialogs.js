/*
 * 歌单命名与「加入歌单」弹层的唯一状态源。
 *
 * 两个弹层共享 addToPlaylistFor：新建歌单成功后，刚创建的 id 要接住这批曲目。
 * 提交逻辑只保留一份，Enter 与「确定」不会各写一套。
 */
import { useCallback, useRef, useState } from 'react'

/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../types/models').Playlist} Playlist */

/**
 * @typedef {Object} PlaylistDialogsArgs
 * @property {(name: string) => Playlist | null} createPlaylist
 * @property {(id: string, name: string) => void} renamePlaylist
 * @property {(id: string, tracks: Track[]) => void} addTracksToPlaylist
 * @property {(toast: { text: string }) => void} setToast
 */

/** @param {PlaylistDialogsArgs} args */
export default function usePlaylistDialogs({
  createPlaylist,
  renamePlaylist,
  addTracksToPlaylist,
  setToast,
}) {
  const [playlistDialog, setPlaylistDialog] = useState(
    /** @type {{ mode: 'create' | 'rename', id?: string, name?: string } | null} */ (null),
  ) // { mode:'create'|'rename', id?, name }
  const [playlistName, setPlaylistName] = useState('')
  const [addToPlaylistFor, setAddToPlaylistFor] = useState(/** @type {Track[] | null} */ (null)) // 右键「加入歌单」时存 track(s)
  const playlistDialogRef = useRef(/** @type {HTMLDivElement | null} */ (null))
  const addPlaylistRef = useRef(/** @type {HTMLDivElement | null} */ (null))

  const submitPlaylistDialog = useCallback(() => {
    if (!playlistDialog) return
    const name = String(playlistName || '').trim()
    if (!name) {
      // 空名时保留弹层并提示原因。
      setToast({ text: '歌单名称不能为空' })
      return
    }
    if (playlistDialog.mode === 'create') {
      const p = createPlaylist(name)
      // 从「加入歌单 → 新建歌单」进来的目标曲目，必须落到刚建好的歌单里
      if (p && Array.isArray(addToPlaylistFor) && addToPlaylistFor.length) {
        addTracksToPlaylist(p.id, addToPlaylistFor)
        setAddToPlaylistFor(null)
      }
    } else {
      renamePlaylist(String(playlistDialog.id || ''), name)
    }
    setPlaylistDialog(null)
    setPlaylistName('')
  }, [
    addToPlaylistFor,
    addTracksToPlaylist,
    createPlaylist,
    playlistDialog,
    playlistName,
    renamePlaylist,
    setToast,
  ])

  const openCreatePlaylist = useCallback(() => {
    // 不能在这里清 addToPlaylistFor：新歌单建好后 submitPlaylistDialog 还要用它
    setPlaylistDialog({ mode: 'create' })
    setPlaylistName('')
  }, [])

  return {
    playlistDialog,
    setPlaylistDialog,
    playlistName,
    setPlaylistName,
    addToPlaylistFor,
    setAddToPlaylistFor,
    playlistDialogRef,
    addPlaylistRef,
    submitPlaylistDialog,
    openCreatePlaylist,
  }
}
