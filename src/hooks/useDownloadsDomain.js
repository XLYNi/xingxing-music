/*
 * 下载域：下载列表、任务机、进度与 DownloadContext 值。
 *
 * 下载完成后的入队必须走播放内核，不能直接改 playbackStore。App 在播放
 * 会话建立后把内核的 enqueueTracks 显式注入，避免绕过随机袋/上下文维护。
 */
import useDownloads from './useDownloads.js'
import useDownloadContextValue from './useDownloadContextValue.js'

/**
 * @typedef {Object} DownloadsDomainArgs
 * @property {Record<string, any>} audioQuality
 * @property {{ current: any[] }} localLibraryRef
 * @property {{ current: boolean }} localLibraryLoadedRef
 * @property {(next: any) => any} persistLocalLibrary
 * @property {(toast: { text: string }) => void} setToast
 * @property {(tracks: any[]) => void} appendToQueue
 */

/** @param {DownloadsDomainArgs} args */
export default function useDownloadsDomain({
  audioQuality,
  localLibraryRef,
  localLibraryLoadedRef,
  persistLocalLibrary,
  setToast,
  appendToQueue,
}) {
  const downloads = useDownloads({
    audioQuality,
    localLibraryRef,
    localLibraryLoadedRef,
    persistLocalLibrary,
    setToast,
    appendToQueue,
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
