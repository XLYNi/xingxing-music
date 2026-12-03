/*
 * LibraryContext 的值构造：本地曲库、歌单与详情列表。
 *
 * 这里只做「值对象的稳定化」——状态与动作仍由 App 注入，
 * 页面通过 useLibrary() 读取。下载、最近播放、搜索与发现流已拆到独立 Context。
 */
import { useMemo } from 'react'

/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../types/models').Playlist} Playlist */
/** @typedef {import('../types/models').DetailList} DetailList */

/**
 * @typedef {Object} LibraryContextArgs
 * @property {Track[]} localLibrary
 * @property {import('react').MutableRefObject<Track[]>} localLibraryRef
 * @property {(folder: boolean, options?: { play?: boolean }) => Promise<void>} importTracks
 * @property {(target: Track | string, skipConfirm?: boolean) => Promise<void>} removeFromLibrary
 * @property {(targets: unknown[]) => number} removeLocalTracksByKeys
 * @property {() => void} dedupeLibrary
 * @property {Playlist[]} myPlaylists
 * @property {(id: string, tracks: Track[]) => void} addTracksToPlaylist
 * @property {(id: string) => void} deletePlaylist
 * @property {(id: string, target: string | number) => Promise<boolean>} removeTrackFromPlaylist
 * @property {(id: string, targets: (string | number)[]) => number} removeTracksFromPlaylist
 * @property {(id: string, cover: unknown) => boolean} setPlaylistCover
 * @property {(raw: unknown) => Playlist | null} importPlaylist
 * @property {DetailList | null} detailList
 * @property {import('react').Dispatch<import('react').SetStateAction<DetailList | null>>} setDetailList
 * @property {(value: string) => void} setPlaylistName
 */

/** @param {LibraryContextArgs} args */
export default function useLibraryContextValue({
  localLibrary,
  localLibraryRef,
  importTracks,
  removeFromLibrary,
  removeLocalTracksByKeys,
  dedupeLibrary,
  myPlaylists,
  addTracksToPlaylist,
  deletePlaylist,
  removeTrackFromPlaylist,
  removeTracksFromPlaylist,
  setPlaylistCover,
  importPlaylist,
  detailList,
  setDetailList,
  setPlaylistName,
}) {
  return useMemo(
    () => ({
      localLibrary,
      localLibraryRef,
      importTracks,
      removeFromLibrary,
      removeLocalTracksByKeys,
      dedupeLibrary,
      myPlaylists,
      addTracksToPlaylist,
      deletePlaylist,
      removeTrackFromPlaylist,
      removeTracksFromPlaylist,
      setPlaylistCover,
      importPlaylist,
      detailList,
      setDetailList,
      setPlaylistName,
    }),
    [
      localLibrary,
      localLibraryRef,
      importTracks,
      removeFromLibrary,
      removeLocalTracksByKeys,
      dedupeLibrary,
      myPlaylists,
      addTracksToPlaylist,
      deletePlaylist,
      removeTrackFromPlaylist,
      removeTracksFromPlaylist,
      setPlaylistCover,
      importPlaylist,
      detailList,
      setDetailList,
      setPlaylistName,
    ],
  )
}
