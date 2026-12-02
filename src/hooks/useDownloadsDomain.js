/*
 * 下载域：下载列表、任务机、进度与 DownloadContext 值。
 *
 * 下载完成后的入队必须走播放内核，不能直接改 playbackStore；内核在本 hook
 * 之后才创建，所以用 appendToQueueRef 延迟注入，避免绕过随机袋/上下文维护。
 */
import { useRef } from 'react'
import useDownloads from './useDownloads.js'
import useDownloadContextValue from './useDownloadContextValue.js'

export default function useDownloadsDomain({
  audioQuality,
  localLibraryRef,
  localLibraryLoadedRef,
  persistLocalLibrary,
  shuffleBagRef,
  setToast,
}) {
  const appendToQueueRef = useRef(null)
  const downloads = useDownloads({
    audioQuality,
    localLibraryRef,
    localLibraryLoadedRef,
    persistLocalLibrary,
    shuffleBagRef,
    setToast,
    appendToQueueRef,
  })

  const downloadContextValue = useDownloadContextValue({
    downloads: downloads.downloads,
    downloadsLoading: downloads.downloadsLoading,
    downloadTasks: downloads.downloadTasks,
    downloadTrack: downloads.downloadTrack,
    downloadTracks: downloads.downloadTracks,
    cancelDownload: downloads.cancelDownload,
    refreshDownloads: downloads.refreshDownloads,
    downloadsTracks: downloads.downloadsTracks,
  })

  return {
    downloads: downloads.downloads,
    downloadsLoading: downloads.downloadsLoading,
    refreshDownloads: downloads.refreshDownloads,
    downloading: downloads.downloading,
    downloadProgress: downloads.downloadProgress,
    downloadTasks: downloads.downloadTasks,
    downloadTrack: downloads.downloadTrack,
    downloadTracks: downloads.downloadTracks,
    cancelDownload: downloads.cancelDownload,
    downloadsTracks: downloads.downloadsTracks,
    downloadErr: downloads.downloadErr,
    retryDownload: downloads.retryDownload,
    downloadContextValue,
  }
}
