/*
 * LibraryContext 的值构造：本地曲库、歌单与详情列表。
 *
 * 这里只做「值对象的稳定化」——状态与动作仍由 App 注入，
 * 页面通过 useLibrary() 读取。下载、最近播放、搜索与发现流已拆到独立 Context。
 */
import { useMemo } from 'react'

/**
 * @typedef {Object} LibraryContextArgs
 * @property {any[]} localLibrary
 * @property {{ current: any[] }} localLibraryRef
 * @property {(...args: any[]) => any} importTracks
 * @property {(...args: any[]) => any} removeFromLibrary
 * @property {(...args: any[]) => any} removeLocalTracksByKeys
 * @property {(...args: any[]) => any} dedupeLibrary
 * @property {any[]} myPlaylists
 * @property {(...args: any[]) => any} addTracksToPlaylist
 * @property {(...args: any[]) => any} deletePlaylist
 * @property {(...args: any[]) => any} removeTrackFromPlaylist
 * @property {(...args: any[]) => any} removeTracksFromPlaylist
 * @property {(...args: any[]) => any} setPlaylistCover
 * @property {(...args: any[]) => any} importPlaylist
 * @property {any} detailList
 * @property {(value: any) => void} setDetailList
 * @property {(...args: any[]) => any} setPlaylistName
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
